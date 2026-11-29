import type { BuyPrepareResult, BuySubmitResult, ChainInfo, ChainMe, ReviewMintRequest, ReviewMintResult } from '@shared/chain.ts'
import { authToken, relinkWallet, sessionStore, signTransaction, walletTicket } from '@/lib/auth/session'
import { createStore, useStore } from '@/lib/store'

// The app side of points on Solana. The server routes are in
// /Users/Shared/momo/.claude/worktrees/mimo-onchain/server/chain/routes.ts (/api/chain).
// The server mints (it attests the review); the user signs only to spend, and the sponsor pays every fee.

const BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/$/, '')

export interface ChainState {
  info?: ChainInfo
  me?: ChainMe
}
export const chainStore = createStore<ChainState>(null, {})
export const useChain = <T,>(selector: (s: ChainState) => T) => useStore(chainStore, selector)

/** True when points live on chain for this user: signed in, and the server's chain is live. */
export const chainLive = () => sessionStore.get().status === 'signed-in' && chainStore.get().info?.status === 'live'

export class ChainRequestError extends Error {}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, relinked = false): Promise<T> {
  const token = await authToken()
  const wallet = sessionStore.get().user?.wallet
  const ticket = walletTicket()
  const res = await fetch(`${BASE}/api/chain${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(wallet ? { 'X-Mimo-Wallet': wallet } : {}),
      ...(ticket ? { 'X-Mimo-Wallet-Ticket': ticket } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string }
  // The server does not know this wallet yet (or the ticket expired): link it once, then try again.
  if (res.status === 401 && data.code === 'NEED_WALLET_LINK' && !relinked) {
    await relinkWallet()
    return call(method, path, body, true)
  }
  if (!res.ok && !(data as { reason?: string }).reason) throw new ChainRequestError(data.error ?? `${path} failed (${res.status})`)
  return data
}

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))

export const chainApi = {
  status: () => call<ChainInfo>('GET', '/status'),
  me: () => call<{ viewer: { id: string; wallet: string }; chain: ChainMe | null }>('GET', '/me'),
  review: (req: ReviewMintRequest) => call<ReviewMintResult>('POST', '/review', req),
  /** The server builds the purchase, the user's wallet signs it, the server co-signs as sponsor and sends it. */
  async buy(itemId: string): Promise<BuySubmitResult> {
    const p = await call<BuyPrepareResult>('POST', '/buy/prepare', { itemId })
    const { VersionedTransaction } = await import('@solana/web3.js')
    const signed = await signTransaction(VersionedTransaction.deserialize(fromBase64(p.tx)))
    return call<BuySubmitResult>('POST', '/buy/submit', { tx: toBase64(signed.serialize()) })
  },
}

/** Reads the chain status once per visit. */
export async function loadChainInfo(): Promise<ChainInfo | undefined> {
  const have = chainStore.get().info
  if (have) return have
  const info = await chainApi.status().catch(() => undefined)
  if (info) chainStore.set({ info })
  return info
}
