import { AiError, effectiveMode, type AiEngine, type AiMode, type AiRequest, type AiResult, type AiStatus, type DeviceModel } from '@shared/ai.ts'
import { appCheckDebugToken, CLOUD_MODEL, firebaseConfig, recaptchaSiteKey } from './config.ts'

// Web engine: the Firebase JS SDK (firebase/ai) with hybrid inference.
//
// On-device: Gemini Nano through Chrome's Prompt API. Chrome on a desktop computer, version 139 or later.
// In cloud:  Gemini through Firebase AI Logic (Gemini Developer API), protected by App Check.
//
// The SDK itself falls back between the two. This file adds the config, App Check,
// the status of the on-device model, and momo's request shape.
//
// Network use: one request for each generate() call that runs in the cloud. An on-device
// answer makes no network request. App Check gets a token only when a cloud request needs one
// (auto refresh is off), so an open page that does nothing makes no requests.

type Sdk = typeof import('firebase/ai')
type Model = ReturnType<Sdk['getGenerativeModel']>

/** Chrome's Prompt API. It is missing in other browsers and in the Tauri web views. */
interface PromptApi {
  availability(options?: unknown): Promise<DeviceModel>
}
const promptApi = () => (globalThis as { LanguageModel?: PromptApi }).LanguageModel

let loading: Promise<{ sdk: Sdk; ai: ReturnType<Sdk['getAI']>; appCheck: boolean }> | undefined

/** Loads the Firebase SDK on first use, so the app does not download it when Firebase is not configured. */
function load() {
  return (loading ??= (async () => {
    const config = firebaseConfig()
    if (!config) throw new AiError('not_configured', 'the VITE_FIREBASE_* values are missing, see /Users/Shared/momo/.env.app.example')
    const [{ initializeApp }, check, sdk] = await Promise.all([import('firebase/app'), import('firebase/app-check'), import('firebase/ai')])
    const app = initializeApp(config)

    const debug = appCheckDebugToken()
    const siteKey = recaptchaSiteKey()
    if (debug) (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = debug === 'true' ? true : debug
    if (siteKey || debug) {
      check.initializeAppCheck(app, {
        // With a debug token the SDK does not use the provider, but it still requires one.
        provider: siteKey
          ? new check.ReCaptchaEnterpriseProvider(siteKey)
          : new check.CustomProvider({ getToken: () => Promise.reject(new Error('App Check: no reCAPTCHA site key is set')) }),
        // Off on purpose: a token is fetched when a cloud request needs one, never on a timer.
        isTokenAutoRefreshEnabled: false,
      })
    }
    return { sdk, ai: sdk.getAI(app, { backend: new sdk.GoogleAIBackend() }), appCheck: !!(siteKey || debug) }
  })().catch((err) => {
    // Let a later call try again, for example after the config is fixed in development.
    loading = undefined
    throw err
  }))
}

// One model object for each different setup. momo has a small, fixed set of tasks, so this stays small.
const models = new Map<string, Model>()

function modelFor(sdk: Sdk, ai: ReturnType<Sdk['getAI']>, req: Pick<AiRequest, 'system' | 'schema' | 'maxOutputTokens'>, mode: AiMode): Model {
  const key = JSON.stringify([mode, req.system ?? '', req.schema ?? null, req.maxOutputTokens ?? null])
  let model = models.get(key)
  if (!model) {
    model = sdk.getGenerativeModel(ai, {
      mode,
      inCloudParams: {
        model: CLOUD_MODEL,
        systemInstruction: req.system,
        generationConfig: {
          ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
          ...(req.schema ? { responseMimeType: 'application/json', responseJsonSchema: req.schema } : {}),
        },
      },
      onDeviceParams: {
        createOptions: req.system ? { initialPrompts: [{ role: 'system', content: [{ type: 'text', value: req.system }] }] } : undefined,
        promptOptions: req.schema ? { responseConstraint: req.schema } : undefined,
      },
    })
    models.set(key, model)
  }
  return model
}

async function deviceModel(): Promise<{ device: DeviceModel; reason?: string }> {
  const api = promptApi()
  if (!api) return { device: 'unavailable', reason: 'This browser has no Prompt API. On-device answers need Chrome 139 or later on a desktop computer.' }
  try {
    const device = await api.availability()
    return { device, reason: device === 'unavailable' ? 'The browser reports that Gemini Nano cannot run here: it is not Chrome on a desktop computer, or the computer has too little storage, memory or GPU.' : undefined }
  } catch (err) {
    return { device: 'unavailable', reason: `Chrome's Prompt API failed: ${(err as Error).message}` }
  }
}

export const webEngine: AiEngine = {
  platform: 'web',

  async status(): Promise<AiStatus> {
    const model = await deviceModel()
    const configured = !!firebaseConfig()
    const reasons = [
      !configured && 'Firebase is not configured: the VITE_FIREBASE_* values are missing.',
      configured && !recaptchaSiteKey() && !appCheckDebugToken() && 'App Check is not set up, so cloud requests will be refused: set VITE_FIREBASE_RECAPTCHA_SITE_KEY, or VITE_FIREBASE_APPCHECK_DEBUG_TOKEN in development.',
      model.reason,
    ].filter(Boolean)
    return { platform: 'web', configured, device: model.device, reason: reasons.length ? reasons.join(' ') : undefined }
  },

  async prepare(onProgress) {
    const before = await deviceModel()
    if (before.device === 'unavailable') return before.device
    const { sdk, ai } = await load()
    // Chrome starts the download only after a user action, so call prepare() from a click or tap handler.
    // When the model is already there, this only makes it ready, and it ends at once.
    await modelFor(sdk, ai, {}, 'prefer_on_device').initializeDeviceModel(onProgress)
    return (await deviceModel()).device
  },

  async generate(req: AiRequest): Promise<AiResult> {
    const t0 = performance.now()
    const { sdk, ai } = await load()
    const mode = effectiveMode(req, 'web')
    const model = modelFor(sdk, ai, req, mode)
    const input = req.image ? [req.prompt, { type: 'inlineData' as const, inlineData: { mimeType: req.image.mimeType, data: req.image.data } }] : req.prompt
    try {
      let text = ''
      let source: AiResult['source'] | undefined
      if (req.onText) {
        const { stream, response } = await model.generateContentStream(input)
        for await (const chunk of stream) {
          text += chunk.text()
          req.onText(text)
        }
        source = (await response).inferenceSource
      } else {
        const { response } = await model.generateContent(input)
        text = response.text()
        source = response.inferenceSource
      }
      const from = source ?? (mode === 'only_on_device' ? 'on_device' : 'in_cloud')
      return { text, source: from, model: from === 'on_device' ? 'gemini-nano' : CLOUD_MODEL, ms: Math.round(performance.now() - t0) }
    } catch (err) {
      if (err instanceof AiError) throw err
      throw new AiError(mode === 'only_on_device' ? 'on_device_unavailable' : 'failed', (err as Error).message)
    }
  },
}
