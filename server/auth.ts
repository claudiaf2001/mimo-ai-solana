import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import { PublicKey } from '@solana/web3.js'
import type { ChainInfo } from '../shared/chain.ts'

// Who is calling. The app signs in with Dynamic.xyz and sends the Dynamic JWT as a bearer token.
// The server checks the signature against the environment's public keys (fetched once, then cached
// by jose). The user's Solana wallet comes from the token's verified credentials when Dynamic puts
// them there. The JavaScript SDK's tokens carry none (seen on 2026-11-29), so the wallet also proves
// itself once: it signs linkMessage (shared/chain.ts), the server checks the signature and gives back
// a wallet ticket, and the app sends that ticket with each call (header X-Mimo-Wallet-Ticket).
//
// Local test mode: with MIMO_DEV_AUTH=1, outside production, a call from this machine may send
// "Bearer dev:<solana address>". The app uses this with a test wallet kept in the browser.

export interface Viewer {
  /** The Dynamic user id (sub), or dev:<address>. Personal data is kept under this id. */
  id: string
  /** The Solana address that earns and spends points. */
  wallet: string
  email?: string
  via: 'dynamic' | 'dev'
}

const envId = () => process.env.DYNAMIC_ENVIRONMENT_ID?.trim() || undefined
const devAuth = () => process.env.MIMO_DEV_AUTH === '1' && process.env.NODE_ENV !== 'production'

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined
let jwksFor: string | undefined
function keySet(id: string) {
  if (!jwks || jwksFor !== id) {
    jwks = createRemoteJWKSet(new URL(`https://app.dynamicauth.com/api/v0/sdk/${id}/.well-known/jwks`))
    jwksFor = id
  }
  return jwks
}

export function authMode(): ChainInfo['auth'] {
  return envId() ? 'dynamic' : devAuth() ? 'dev' : 'off'
}

// --- Wallet tickets --------------------------------------------------------------

/** HMAC key for wallet tickets. MIMO_SESSION_SECRET in .env; without it, a new key for each server start (tickets then last one run). */
let fallbackSecret: Buffer | undefined
const ticketKey = () => process.env.MIMO_SESSION_SECRET?.trim() || (fallbackSecret ??= randomBytes(32)).toString('hex')
const TICKET_DAYS = 30
const LINK_WINDOW_MS = 10 * 60 * 1000

const b64url = (b: Buffer) => b.toString('base64url')
const mac = (body: string) => createHmac('sha256', ticketKey()).update(body).digest()

/** A ticket that says: this wallet belongs to this user, until it expires. */
export function walletTicket(userId: string, wallet: string, now = Date.now()): string {
  const body = b64url(Buffer.from(JSON.stringify({ u: userId, w: wallet, e: now + TICKET_DAYS * 86_400_000 })))
  return `${body}.${b64url(mac(body))}`
}

/** The wallet in a ticket, when the ticket is genuine, not expired, and for this user. */
export function readTicket(ticket: string, userId: string, now = Date.now()): string | undefined {
  const [body, sig] = ticket.split('.')
  if (!body || !sig) return undefined
  const want = mac(body)
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: string; w?: string; e?: number }
    return t.u === userId && typeof t.w === 'string' && typeof t.e === 'number' && t.e > now && isAddress(t.w) ? t.w : undefined
  } catch {
    return undefined
  }
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function fromBase58(s: string): Buffer | undefined {
  let n = 0n
  for (const ch of s) {
    const i = B58.indexOf(ch)
    if (i < 0) return undefined
    n = n * 58n + BigInt(i)
  }
  const bytes: number[] = []
  while (n > 0n) {
    bytes.unshift(Number(n % 256n))
    n /= 256n
  }
  for (const ch of s) {
    if (ch !== '1') break
    bytes.unshift(0)
  }
  return Buffer.from(bytes)
}

/** A 64-byte signature in base58 (Solana's usual form), hex, or base64. */
function signatureBytes(s: string): Buffer | undefined {
  const t = s.trim()
  const tries = [/^[0-9a-f]{128}$/i.test(t) ? Buffer.from(t, 'hex') : undefined, fromBase58(t), Buffer.from(t, 'base64')]
  return tries.find((b) => b?.length === 64)
}

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex')

/** True when `signature` is the wallet's ed25519 signature of `message` (UTF-8). */
export function verifyWalletSignature(wallet: string, message: string, signature: string): boolean {
  const sig = signatureBytes(signature)
  if (!sig || !isAddress(wallet)) return false
  try {
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, new PublicKey(wallet).toBuffer()]), format: 'der', type: 'spki' })
    return verify(null, Buffer.from(message, 'utf8'), key, sig)
  } catch {
    return false
  }
}

/** A link request is fresh when it was signed in the last ten minutes. */
export const freshLink = (issued: string, now = Date.now()) => {
  const t = Date.parse(issued)
  return Number.isFinite(t) && Math.abs(now - t) < LINK_WINDOW_MS
}

function isAddress(s: string) {
  try {
    return PublicKey.isOnCurve(new PublicKey(s).toBytes())
  } catch {
    return false
  }
}

function isLoopback(c: Context) {
  try {
    const a = getConnInfo(c).remote.address ?? ''
    return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
  } catch {
    return false
  }
}

interface Credential {
  address?: string
  chain?: string
  format?: string
}

/**
 * The Solana addresses in a Dynamic token, in the order Dynamic lists them.
 * The docs do not fix the chain name for Solana, so an entry counts when its address is a valid Solana key
 * and its chain, if given, is not another chain (EVM addresses never parse as Solana keys).
 */
export function solanaWallets(payload: JWTPayload): string[] {
  const list = Array.isArray(payload.verified_credentials) ? (payload.verified_credentials as Credential[]) : []
  return list
    .filter((v) => typeof v.address === 'string' && (!v.format || v.format === 'blockchain') && (!v.chain || /^(sol|solana|svm)$/i.test(v.chain)))
    .map((v) => v.address!)
    .filter(isAddress)
}

/** Token scopes that mean the sign-in is not finished (second factor, a form, or device registration). */
const NOT_FINAL = ['requiresAdditionalAuth', 'userDataForm', 'device:register']

/** True when the token's scope (a space-separated string) is a finished sign-in. */
export function finalScope(payload: JWTPayload): boolean {
  const scopes = [payload.scope, payload.scopes].flat().filter((s): s is string => typeof s === 'string').join(' ').split(/\s+/).filter(Boolean)
  if (scopes.some((s) => NOT_FINAL.includes(s))) return false
  // Dynamic's docs ask backends to require user:basic. A token without any scope claim is accepted.
  return !scopes.length || scopes.includes('user:basic')
}

/** A verified sign-in. wallet is missing when the token lists no Solana wallet. */
export interface Session extends Omit<Viewer, 'wallet'> {
  wallet?: string
}

/** The signed-in caller, with or without a Solana wallet. Undefined when there is no valid sign-in. */
export async function sessionOf(c: Context): Promise<Session | undefined> {
  const header = c.req.header('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return undefined

  if (token.startsWith('dev:')) {
    const wallet = token.slice(4)
    if (!devAuth() || !isLoopback(c) || !isAddress(wallet)) return undefined
    return { id: `dev:${wallet}`, wallet, via: 'dev' }
  }

  const id = envId()
  if (!id) return undefined
  try {
    const { payload } = await jwtVerify(token, keySet(id), { algorithms: ['RS256'] })
    if (payload.environment_id !== undefined && payload.environment_id !== id) {
      console.warn('[auth] token from another Dynamic environment')
      return undefined
    }
    if (!finalScope(payload)) {
      console.warn(`[auth] sign-in not finished (scope: ${String(payload.scope ?? payload.scopes ?? 'none')})`)
      return undefined
    }
    if (!payload.sub) return undefined
    const wallets = solanaWallets(payload)
    const want = c.req.header('x-mimo-wallet')
    const ticket = c.req.header('x-mimo-wallet-ticket')
    const wallet = (want && wallets.includes(want) ? want : wallets[0]) ?? (ticket ? readTicket(ticket, payload.sub) : undefined)
    if (!wallet && ticket) console.warn('[auth] wallet ticket refused (wrong user, expired, or another server key)')
    return { id: payload.sub, wallet, email: typeof payload.email === 'string' ? payload.email : undefined, via: 'dynamic' }
  } catch (err) {
    console.warn('[auth] token rejected:', (err as Error).message)
    return undefined
  }
}

/** The caller with a Solana wallet, or undefined (no token, invalid token, or no Solana wallet in it). */
export async function viewerOf(c: Context): Promise<Viewer | undefined> {
  const s = await sessionOf(c)
  return s?.wallet ? { ...s, wallet: s.wallet } : undefined
}
