import type { VersionedTransaction } from '@solana/web3.js'
import { createStore, useStore } from '@/lib/store'

// Who is signed in. Two ways to sign in, behind one small adapter:
// - Dynamic.xyz (VITE_DYNAMIC_ENVIRONMENT_ID is set): email or social sign-in, with an embedded
//   Solana wallet. See /Users/Shared/momo/.claude/worktrees/mimo-onchain/src/lib/auth/dynamic-auth.tsx.
// - A local test wallet (no Dynamic id, development only): a keypair kept in this browser.
//   See /Users/Shared/momo/.claude/worktrees/mimo-onchain/src/lib/auth/dev-wallet.ts.
// The rest of the app reads only this file.

export const DYNAMIC_ENV = ((import.meta.env.VITE_DYNAMIC_ENVIRONMENT_ID as string | undefined) ?? '').trim() || undefined
/** The local test wallet works in development, or in a build made with VITE_MIMO_DEV_AUTH=1. */
export const DEV_WALLET = !DYNAMIC_ENV && (import.meta.env.DEV || import.meta.env.VITE_MIMO_DEV_AUTH === '1')
/** With no sign-in at all (a build with neither), the app opens as before, with no gate. */
export const AUTH_ON = !!DYNAMIC_ENV || DEV_WALLET

export interface SessionUser {
  /** The Dynamic user id, or dev:<address>. The user's memory is kept under this id. */
  id: string
  /** The Solana address that earns and spends points. */
  wallet: string
  email?: string
  name?: string
}

export interface Session {
  /** loading: the sign-in SDK is starting, or the new wallet is being made. */
  status: 'loading' | 'signed-out' | 'signed-in'
  user?: SessionUser
  via?: 'dynamic' | 'dev'
  note?: string
  /** Sign-in started but cannot finish (for example, the wallet could not be made). Shown to the user, with a retry. */
  error?: string
}

export interface AuthAdapter {
  via: 'dynamic' | 'dev'
  signIn: () => void
  signOut: () => Promise<void>
  /** The bearer token for the server (the Dynamic JWT, or dev:<address>). */
  token: () => Promise<string | undefined>
  /** The user signs. The sponsor is the fee payer and signs after, on the server. */
  signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>
  /** Tries the failed step again (for example, making the wallet). */
  retry?: () => void
  /** Proof that the wallet belongs to this user (server/auth.ts), sent as X-Mimo-Wallet-Ticket. */
  walletTicket?: () => string | undefined
  /** Signs the link message again and gets a new ticket. */
  relinkWallet?: () => Promise<void>
}

export const sessionStore = createStore<Session>(null, { status: DYNAMIC_ENV || DEV_WALLET ? 'loading' : 'signed-out', note: DYNAMIC_ENV || DEV_WALLET ? undefined : 'sign-in is not set up' })

/** The sign-in dialog (Dynamic email code). */
export const authUiStore = createStore<{ open: boolean }>(null, { open: false })

// A hint that this browser was signed in last time. While sign-in starts, it shows a splash
// instead of the landing page, so a returning user does not see the landing page flash.
const HINT = 'mimo.session-hint'
export function hadSession() {
  try {
    return localStorage.getItem(HINT) === '1'
  } catch {
    return false
  }
}
sessionStore.subscribe(() => {
  const { status } = sessionStore.get()
  try {
    if (status === 'signed-in') localStorage.setItem(HINT, '1')
    else if (status === 'signed-out') localStorage.removeItem(HINT)
  } catch {
    // No storage: the landing page may show for a moment.
  }
})

let adapter: AuthAdapter | undefined
export const setAdapter = (a: AuthAdapter | undefined) => {
  adapter = a
}

export const signIn = () => adapter?.signIn()
export const signOut = () => adapter?.signOut() ?? Promise.resolve()
export const authToken = () => adapter?.token() ?? Promise.resolve(undefined)
export const signTransaction = (tx: VersionedTransaction) => (adapter ? adapter.signTransaction(tx) : Promise.reject(new Error('Sign in first.')))
export const canSignIn = () => !!adapter
export const retrySignIn = () => adapter?.retry?.()
export const walletTicket = () => adapter?.walletTicket?.()
export const relinkWallet = () => adapter?.relinkWallet?.() ?? Promise.resolve()

export const useSession = () => useStore(sessionStore, (s) => s)
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
