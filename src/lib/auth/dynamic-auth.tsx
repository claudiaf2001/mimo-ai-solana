import { Buffer } from 'buffer'
import { useEffect, useState, type FormEvent } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  completeDeviceRegistration,
  completeSocialRedirect,
  createDynamicClient,
  detectDeviceRegistrationRedirect,
  detectSocialRedirectUrl,
  getDeviceRegistrationTokenFromUrl,
  getWalletAccounts,
  isDeviceRegistrationRequired,
  logout,
  refreshAuth,
  sendEmailOTP,
  signInWithSocialRedirect,
  signMessage,
  verifyOTP,
} from '@dynamic-labs-sdk/client'
import { createWaasWalletAccounts } from '@dynamic-labs-sdk/client/waas'
import { DynamicProvider, useGetWalletAccounts, useInitStatus, useOnEvent, useUser } from '@dynamic-labs-sdk/react-hooks'
import { isSolanaWalletAccount, signTransaction } from '@dynamic-labs-sdk/solana'
import { addWaasSolanaExtension } from '@dynamic-labs-sdk/solana/waas'
import type { VersionedTransaction } from '@solana/web3.js'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { linkMessage } from '@shared/chain.ts'
import { DYNAMIC_ENV, authUiStore, sessionStore, setAdapter, type AuthAdapter } from '@/lib/auth/session'
import { useStore } from '@/lib/store'

// Sign-in with the Dynamic JavaScript SDK (headless): Google, or an email code. Then a Solana embedded (WaaS) wallet.
// This module loads only when VITE_DYNAMIC_ENVIRONMENT_ID is set, in its own chunk, beside the app:
// the landing page does not wait for it.
//
// Dynamic Console, required: Chains & Networks > Solana on; Embedded Wallets > Solana on;
// Log in & User Profile > email and/or Google on; Security > Allowed CORS Origin lists this origin (or is empty).

// The Solana libraries expect Node's Buffer in the browser.
const g = globalThis as { Buffer?: typeof Buffer }
g.Buffer ??= Buffer

// One client for the whole app. The extension is registered before any component renders.
const dynamicClient = createDynamicClient({
  environmentId: DYNAMIC_ENV!,
  metadata: { name: 'Mimo', universalLink: window.location.origin },
})
addWaasSolanaExtension()

const queryClient = new QueryClient()

/** Making a wallet can wait on Dynamic's key service. After this, the user sees an error and a retry. */
const WALLET_TIMEOUT_MS = 60_000

const solanaAccount = () => getWalletAccounts().find(isSolanaWalletAccount)

// The parts of the environment's project settings that mimo reads. The SDK caches them after init.
interface Settings {
  chains?: { name: string; enabled: boolean }[]
  providers?: { provider: string; enabledAt?: unknown }[]
  sdk?: {
    embeddedWallets?: { chainConfigurations?: { name: string; enabled: boolean }[] }
    socialSignIn?: { providers?: { provider: string; enabled?: boolean }[] }
  }
}
const settings = () => dynamicClient.projectSettings as Settings | null

/** A Console setting that stops mimo from working, in words for the person who owns the Console. */
function setupProblem(): string | undefined {
  const p = settings()
  if (!p) return undefined
  if (p.chains?.some((c) => c.name === 'solana' && !c.enabled)) return 'Solana is off for this app. In the Dynamic Console, turn on Chains & Networks > Solana.'
  if (p.sdk?.embeddedWallets?.chainConfigurations?.some((c) => c.name === 'SOL' && !c.enabled))
    return 'Solana embedded wallets are off. In the Dynamic Console, turn on Solana under Embedded Wallets.'
  return undefined
}

/** True when Google sign-in is on in the Dynamic Console. */
function googleOn(): boolean {
  const p = settings()
  return !!(p?.providers?.some((x) => x.provider === 'google' && x.enabledAt) || p?.sdk?.socialSignIn?.providers?.some((x) => x.provider === 'google' && x.enabled !== false))
}

/** True when the JWT lists this wallet (the server takes the wallet from the token). */
function tokenHasWallet(token: string, wallet: string) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))) as { verified_credentials?: { address?: string }[] }
    return (payload.verified_credentials ?? []).some((c) => c.address === wallet)
  } catch {
    return true
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms)
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    )
  })
}

let creating: Promise<void> | undefined
/**
 * Makes the user's Solana embedded wallet, once. Only Solana: mimo's points live there, and a wallet
 * for another chain (for example EVM, when it is the Console's main embedded chain) would need that
 * chain's extension and fail with NoWalletProviderFoundError. Then the token is refreshed, so it lists the wallet.
 */
function ensureWallet(): Promise<void> {
  if (creating) return creating
  if (solanaAccount()) return Promise.resolve()
  const problem = setupProblem()
  if (problem) return Promise.reject(new Error(problem))
  creating = withTimeout(createWaasWalletAccounts({ chains: ['SOL'] }), WALLET_TIMEOUT_MS, 'Making the wallet took too long.')
    .then(() => refreshAuth().then(
      () => undefined,
      () => undefined,
    ))
    .finally(() => {
      creating = undefined
    })
  return creating
}

let retryWallet: (() => void) | undefined

// --- The wallet proves itself to the server ---------------------------------
// Dynamic's tokens from this SDK list no wallet, so the server cannot see which wallet is the user's.
// The wallet signs linkMessage once; the server checks it and answers with a ticket (30 days),
// which goes with every points call. See /Users/Shared/momo/.claude/worktrees/mimo-onchain/server/auth.ts.

const BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/$/, '')
const TICKET_KEY = 'mimo.wallet-ticket.v1'
const TICKET_DAYS = 29

function storedTicket(user: string, wallet: string): string | undefined {
  try {
    const t = JSON.parse(localStorage.getItem(TICKET_KEY) ?? 'null') as { user: string; wallet: string; ticket: string; until: number } | null
    return t && t.user === user && t.wallet === wallet && t.until > Date.now() ? t.ticket : undefined
  } catch {
    return undefined
  }
}

let linking: Promise<void> | undefined
/** Signs the link message with the embedded wallet and keeps the server's ticket. One at a time. */
function linkWallet(user: string): Promise<void> {
  if (linking) return linking
  linking = (async () => {
    const account = solanaAccount()
    if (!account) throw new Error('No Solana wallet yet.')
    const issued = new Date().toISOString()
    const { signature } = await signMessage({ walletAccount: account, message: linkMessage(user, account.address, issued) })
    const token = dynamicClient.token
    const res = await fetch(`${BASE}/api/auth/link-wallet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ wallet: account.address, issued, signature }),
    })
    const body = (await res.json().catch(() => ({}))) as { ticket?: string; error?: string }
    if (!res.ok || !body.ticket) throw new Error(body.error ?? `The server did not link the wallet (${res.status}).`)
    try {
      localStorage.setItem(TICKET_KEY, JSON.stringify({ user, wallet: account.address, ticket: body.ticket, until: Date.now() + TICKET_DAYS * 86_400_000 }))
    } catch {
      // Storage blocked: the wallet links again on the next visit.
    }
  })().finally(() => {
    linking = undefined
  })
  return linking
}

const adapter: AuthAdapter = {
  via: 'dynamic',
  signIn: () => authUiStore.set({ open: true }),
  signOut: () => logout(),
  retry: () => retryWallet?.(),
  walletTicket() {
    const user = dynamicClient.user?.id
    const wallet = solanaAccount()?.address
    return user && wallet ? storedTicket(user, wallet) : undefined
  },
  async relinkWallet() {
    const user = dynamicClient.user?.id
    if (!user) return
    try {
      localStorage.removeItem(TICKET_KEY)
    } catch {
      // Nothing stored.
    }
    await linkWallet(user)
  },
  async token() {
    const wallet = solanaAccount()?.address
    if (dynamicClient.token && wallet && !tokenHasWallet(dynamicClient.token, wallet)) await refreshAuth().catch(() => undefined)
    return dynamicClient.token ?? undefined
  },
  async signTransaction(tx: VersionedTransaction) {
    const walletAccount = solanaAccount()
    if (!walletAccount) throw new Error('No Solana wallet yet. Try again in a moment.')
    const { signedTransaction } = await signTransaction({ transaction: tx, walletAccount })
    return signedTransaction as VersionedTransaction
  },
}

const say = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.')

/** Keeps the app's session in step with Dynamic. */
function Bridge() {
  const { data: initStatus } = useInitStatus()
  const { data: user } = useUser()
  const { data: accounts = [] } = useGetWalletAccounts()
  const [error, setError] = useState<string>()
  const [linked, setLinked] = useState(0)

  const makeWallet = () =>
    void ensureWallet().then(
      () => setError(undefined),
      (err) => setError(`Your wallet could not be made. ${say(err)}`),
    )

  useEffect(() => {
    setAdapter(adapter)
    return () => setAdapter(undefined)
  }, [])

  useEffect(() => {
    retryWallet = () => {
      setError(undefined)
      makeWallet()
    }
    return () => {
      retryWallet = undefined
    }
  })

  useOnEvent({
    event: 'userChanged',
    listener: ({ user: u }) => {
      if (u) makeWallet()
    },
  })

  // A session restored on load may still miss its wallet (for example, the tab closed during sign-up).
  useEffect(() => {
    if (initStatus === 'finished' && user) makeWallet()
  }, [initStatus, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Links that come back to the app: Google sign-in, and device registration (only when on in the Console).
  useEffect(() => {
    if (initStatus !== 'finished') return
    const url = new URL(window.location.href)
    const clean = () => window.history.replaceState(null, '', url.pathname)
    if (detectDeviceRegistrationRedirect({ url: url.href })) {
      void completeDeviceRegistration({ deviceToken: getDeviceRegistrationTokenFromUrl({ url: url.href }) })
        .catch(() => undefined)
        .finally(clean)
      return
    }
    void detectSocialRedirectUrl({ url }).then((back) => {
      if (!back) return
      completeSocialRedirect({ url })
        .catch((err) => setError(`Google sign-in did not finish. ${say(err)}`))
        .finally(clean)
    })
  }, [initStatus])

  useEffect(() => {
    if (initStatus === 'failed') return sessionStore.set({ status: 'signed-out', user: undefined, error: 'Sign-in could not start. Reload the page.' })
    if (initStatus !== 'finished') return sessionStore.set({ status: 'loading' })
    if (!user) return sessionStore.set({ status: 'signed-out', user: undefined, via: undefined, note: undefined, error })
    if (isDeviceRegistrationRequired(user)) return sessionStore.set({ status: 'loading', note: 'confirm this device with the link in your email', error: undefined })
    const sol = accounts.find(isSolanaWalletAccount)
    if (!sol) return sessionStore.set({ status: 'loading', note: 'making your wallet', error })
    // The wallet proves itself once, so the server can mint to it. After an error, the landing page offers a retry.
    if (!storedTicket(user.id, sol.address)) {
      sessionStore.set({ status: 'loading', note: 'linking your wallet', error })
      if (!error)
        linkWallet(user.id).then(
          () => setLinked((n) => n + 1),
          (err) => setError(`Your wallet could not be linked. ${say(err)}`),
        )
      return
    }
    sessionStore.set({
      status: 'signed-in',
      via: 'dynamic',
      note: undefined,
      error: undefined,
      user: { id: user.id, wallet: sol.address, email: user.email ?? undefined, name: user.firstName || user.username || user.alias || undefined },
    })
  }, [initStatus, user, accounts, error, linked])

  return <SignInDialog />
}

/** Google first, then an email code. Dynamic makes the Solana wallet after; the user needs no crypto. */
function SignInDialog() {
  const open = useStore(authUiStore, (s) => s.open)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [otp, setOtp] = useState<Awaited<ReturnType<typeof sendEmailOTP>>>()
  const [busy, setBusy] = useState<'google' | 'email' | 'code'>()
  const [error, setError] = useState<string>()
  const google = googleOn()

  const close = () => {
    authUiStore.set({ open: false })
    setOtp(undefined)
    setCode('')
    setError(undefined)
  }

  async function withGoogle() {
    setBusy('google')
    setError(undefined)
    try {
      // The page leaves for Google and comes back to the app's front page, where Bridge finishes the sign-in.
      await signInWithSocialRedirect({ provider: 'google', redirectUrl: `${window.location.origin}/` })
    } catch (err) {
      setError(say(err))
      setBusy(undefined)
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    if (!email.trim() || busy) return
    setBusy('email')
    setError(undefined)
    try {
      setOtp(await sendEmailOTP({ email: email.trim() }))
    } catch (err) {
      setError(say(err))
    } finally {
      setBusy(undefined)
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    if (!otp || !code.trim() || busy) return
    setBusy('code')
    setError(undefined)
    try {
      await verifyOTP({ otpVerification: otp, verificationToken: code.trim() })
      close()
    } catch (err) {
      setError(say(err))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl">Sign in to mimo</DialogTitle>
          <DialogDescription>{otp ? `Type the 6-digit code we sent to ${email.trim()}.` : 'Your wallet is made for you. You need no crypto.'}</DialogDescription>
        </DialogHeader>
        {!otp && google && (
          <>
            <Button type="button" variant="outline" className="w-full" onClick={() => void withGoogle()} disabled={!!busy}>
              {busy === 'google' ? <Loader2 className="animate-spin" /> : <GoogleMark />} Continue with Google
            </Button>
            <p className="text-center text-xs text-muted-foreground">or with your email</p>
          </>
        )}
        {!otp ? (
          <form onSubmit={send} className="space-y-3">
            <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Email" autoFocus={!google} />
            <Button type="submit" variant={google ? 'secondary' : 'default'} className="w-full" disabled={!!busy || !email.trim()}>
              {busy === 'email' && <Loader2 className="animate-spin" />} Send code
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              aria-label="Code from the email"
              autoFocus
              className="text-center font-mono text-lg tracking-[0.4em]"
            />
            <Button type="submit" className="w-full" disabled={!!busy || code.length < 6}>
              {busy === 'code' && <Loader2 className="animate-spin" />} Sign in
            </Button>
            <button type="button" onClick={() => (setOtp(undefined), setCode(''), setError(undefined))} className="w-full text-center text-xs text-muted-foreground hover:text-foreground">
              Use another email
            </button>
          </form>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  )
}

/** The Google "G", in Google's four colors. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  )
}

/** Mounted beside the app. The app itself reads only /Users/Shared/momo/.claude/worktrees/mimo-onchain/src/lib/auth/session.ts. */
export default function DynamicAuth() {
  return (
    <QueryClientProvider client={queryClient}>
      <DynamicProvider client={dynamicClient}>
        <Bridge />
      </DynamicProvider>
    </QueryClientProvider>
  )
}
