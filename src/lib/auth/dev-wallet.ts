import { sessionStore, type AuthAdapter } from '@/lib/auth/session'

// A local test wallet for development, when no Dynamic environment id is set.
// The keypair lives in this browser's localStorage. It holds no SOL and needs none:
// the sponsor pays every fee. The server accepts it only from this machine, with MIMO_DEV_AUTH=1.
// Never use it for real value.

const KEY = 'mimo.dev-wallet.v1'
const ON = 'mimo.dev-session'

async function keypair(create: boolean) {
  const { Keypair } = await import('@solana/web3.js')
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]))
  } catch {
    // A broken entry: make a new wallet below.
  }
  if (!create) return undefined
  const k = Keypair.generate()
  try {
    localStorage.setItem(KEY, JSON.stringify([...k.secretKey]))
  } catch {
    // Not saved: the wallet lasts for this visit only.
  }
  return k
}

function signedIn(address: string) {
  sessionStore.set({ status: 'signed-in', via: 'dev', note: undefined, user: { id: `dev:${address}`, wallet: address, name: 'Test wallet' } })
}

export function devAdapter(): AuthAdapter {
  return {
    via: 'dev',
    signIn: () =>
      void keypair(true).then((k) => {
        if (!k) return
        try {
          localStorage.setItem(ON, '1')
        } catch {
          // The session lasts for this visit only.
        }
        signedIn(k.publicKey.toBase58())
      }),
    signOut: async () => {
      try {
        localStorage.removeItem(ON)
      } catch {
        // Nothing saved.
      }
      sessionStore.set({ status: 'signed-out', user: undefined, via: undefined })
    },
    token: async () => {
      const u = sessionStore.get().user
      return u ? `dev:${u.wallet}` : undefined
    },
    signTransaction: async (tx) => {
      const k = await keypair(false)
      if (!k) throw new Error('The test wallet is missing. Sign in again.')
      tx.sign([k])
      return tx
    },
  }
}

/** Restores the test session from the last visit. */
export async function restoreDevSession() {
  let on = false
  try {
    on = localStorage.getItem(ON) === '1'
  } catch {
    on = false
  }
  const k = on ? await keypair(false) : undefined
  if (k) signedIn(k.publicKey.toBase58())
  else sessionStore.set({ status: 'signed-out', user: undefined, via: undefined })
}
