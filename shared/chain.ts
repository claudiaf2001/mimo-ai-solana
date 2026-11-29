import type { Active } from './types.ts'

// The contract between the app and the on-chain routes in
// /Users/Shared/momo/.claude/worktrees/mimo-onchain/server/chain/routes.ts (mounted at /api/chain).

/**
 * The words a wallet signs to prove it belongs to a signed-in user. The app signs them with the
 * embedded wallet; the server checks the signature and gives back a wallet ticket (server/auth.ts).
 * Both sides build the same text from the same three values.
 */
export const linkMessage = (userId: string, wallet: string, issued: string) => `mimo: link this wallet to my account\nuser: ${userId}\nwallet: ${wallet}\nissued: ${issued}`

/** Points for sharing. The same for any review or story, whatever it says. */
export const POINTS = { review: 20, story: 10 } as const

export type ReviewKind = 'review' | 'story'

export interface ChainInfo {
  /** live: the program, the mint and the sponsor key are set. off: points stay on this device. */
  status: 'live' | 'off'
  cluster: 'devnet' | 'mainnet-beta' | 'localnet'
  programId: string
  mint?: string
  sponsor?: string
  /** The sponsor's SOL balance. Every fee and every rent is paid from it. */
  sponsorSol?: number
  /** dynamic: Dynamic.xyz sign-in. dev: a local test wallet (only on localhost with MIMO_DEV_AUTH=1). */
  auth: 'dynamic' | 'dev' | 'off'
  firecrawl: 'live' | 'sample'
  note?: string
}

/** The signed-in wallet, read from chain. */
export interface ChainMe {
  wallet: string
  points: number
  reviews: number
  stories: number
  treats: number
  earned: number
  spent: number
  /** Shop item ids the wallet owns (cosmetics only). */
  owned: string[]
}

export interface ProductSource {
  url: string
  title: string
}

/** The ingredient list Firecrawl read from a web page, and the actives momo found in it. */
export interface ProductIngredients {
  list: string[]
  actives: Active[]
  source: ProductSource
}

/** POST /api/products/lookup: is the product real, and what is in it. */
export interface ProductLookup {
  check: ProductCheck
  ingredients?: ProductIngredients
}

/**
 * How momo checked that the product is real.
 * catalog: momo knows the formula. verified: Firecrawl found it on the web.
 * unverified: nothing found yet. sample: no Firecrawl key, so the check was skipped.
 */
export interface ProductCheck {
  status: 'catalog' | 'verified' | 'unverified' | 'sample' | 'error'
  query: string
  sources: ProductSource[]
  ms: number
  note?: string
}

export interface ReviewMintRequest {
  kind: ReviewKind
  productId?: string
  brand: string
  name: string
  /** 1 to 5. It goes into the review hash only. Points never depend on it. */
  rating?: number
  text: string
}

export interface ReviewMintResult {
  minted: boolean
  points: number
  /** Why nothing was minted, in words for the user. */
  reason?: string
  check: ProductCheck
  /** The product id written on chain. */
  productId: string
  /** sha256 of the review content, hex. With the nonce, it proves later that the text was not edited. */
  hash?: string
  nonce?: string
  signature?: string
  balance?: number
}

export interface BuyPrepareResult {
  /** A base64 v0 transaction. The sponsor is the fee payer and signs after the user. */
  tx: string
  itemId: string
  price: number
}

export interface BuySubmitResult {
  signature: string
  itemId: string
  balance: number
}

export const explorerTx = (signature: string, cluster: ChainInfo['cluster'] = 'devnet') =>
  `https://explorer.solana.com/tx/${signature}${cluster === 'mainnet-beta' ? '' : `?cluster=${cluster === 'localnet' ? 'custom' : cluster}`}`

export const explorerAddress = (address: string, cluster: ChainInfo['cluster'] = 'devnet') =>
  `https://explorer.solana.com/address/${address}${cluster === 'mainnet-beta' ? '' : `?cluster=${cluster === 'localnet' ? 'custom' : cluster}`}`
