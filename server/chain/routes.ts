import { createHash, randomBytes } from 'node:crypto'
import { Hono, type Context, type Next } from 'hono'
import { POINTS, type BuyPrepareResult, type BuySubmitResult, type ChainInfo, type ChainMe, type ReviewMintRequest, type ReviewMintResult } from '../../shared/chain.ts'
import { SHOP, shopItem } from '../../shared/shop.ts'
import { authMode, sessionOf, type Viewer } from '../auth.ts'
import { catalogProduct, checkProduct, firecrawlKey, isValidProduct } from '../firecrawl.ts'
import { ChainError, balanceOf, chain, chainInfo, mintForReview, preparePurchase, readMe, submitPurchase, toKey } from './solana.ts'

// /api/chain: points on Solana.
//   GET  /status        program, mint, sponsor balance, auth and Firecrawl mode (no sign-in)
//   GET  /me            the signed-in user and their wallet's points and owned items
//   POST /review        check the product (catalog or Firecrawl), then mint the points for a review or story
//   POST /buy/prepare   build a purchase for the user to sign (the sponsor pays the fee)
//   POST /buy/submit    co-sign the signed purchase as the sponsor, and send it
//
// Cost: no timers and no database. RPC calls per request are counted in /Users/Shared/momo/.claude/worktrees/mimo-onchain/server/chain/solana.ts.

type Env = { Variables: { viewer: Viewer } }
export const chainRoutes = new Hono<Env>()

const COSMETICS = SHOP.filter((i) => i.kind !== 'treat').map((i) => i.id)
const MAX_TEXT = 400

async function signedIn(c: Context<Env>, next: Next) {
  const s = await sessionOf(c)
  if (!s) return c.json({ error: 'sign in first' }, 401)
  // Signed in, but the wallet has not proved itself yet: the app links it (POST /api/auth/link-wallet) and tries again.
  if (!s.wallet) return c.json({ error: 'link your wallet first', code: 'NEED_WALLET_LINK' }, 401)
  c.set('viewer', { ...s, wallet: s.wallet })
  await next()
}

function liveChain(c: Context) {
  const ch = chain()
  if (!ch) c.status(503)
  return ch
}

// --- Limits, kept in memory for the day, per user. They stop one account from draining the sponsor. ---

/** Point rewards per account per day, reviews and stories together. It bounds what the sponsor pays for one account. */
const DAILY_MINTS = 10
const used = new Map<string, { day: string; review: number; story: number; products: Set<string> }>()

function usage(userId: string) {
  const day = new Date().toISOString().slice(0, 10)
  let u = used.get(userId)
  if (!u || u.day !== day) {
    if (used.size > 5000) used.clear()
    u = { day, review: 0, story: 0, products: new Set() }
    used.set(userId, u)
  }
  return u
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)

/** sha256 of the review content. With the nonce, it proves later that the text was not edited. */
export function reviewHash(r: { kind: string; productId: string; rating?: number; text: string; nonce: string }) {
  return createHash('sha256').update(['mimo.review.v1', r.kind, r.productId, String(r.rating ?? ''), r.text, r.nonce].join('\n')).digest()
}

chainRoutes.get('/status', async (c) => c.json<ChainInfo>({ ...(await chainInfo()), auth: authMode(), firecrawl: firecrawlKey() ? 'live' : 'sample' }))

chainRoutes.get('/me', signedIn, async (c) => {
  const v = c.get('viewer')
  const ch = chain()
  const me: ChainMe | null = ch ? await readMe(ch, toKey(v.wallet)!, COSMETICS) : null
  return c.json({ viewer: { id: v.id, wallet: v.wallet, email: v.email, via: v.via }, chain: me })
})

chainRoutes.post('/review', signedIn, async (c) => {
  const v = c.get('viewer')
  const body = (await c.req.json().catch(() => ({}))) as Partial<ReviewMintRequest>
  const kind = body.kind === 'story' ? 'story' : 'review'
  const brand = String(body.brand ?? '').trim().slice(0, 60)
  const name = String(body.name ?? '').trim().slice(0, 80)
  const text = String(body.text ?? '').trim().slice(0, MAX_TEXT)
  const rating = Number.isInteger(body.rating) && body.rating! >= 1 && body.rating! <= 5 ? body.rating : undefined
  if (!name) return c.json({ error: 'the product name is required' }, 400)
  // A review needs a few real words. What the words say does not matter.
  if (text.split(/\s+/).filter(Boolean).length < 3) return c.json({ error: 'a review needs at least three words' }, 400)

  const known = catalogProduct({ productId: body.productId, brand, name })
  const productId = known?.id ?? slug(`${brand} ${name}`)
  const u = usage(v.id)
  const productKey = `${kind}:${productId}`
  const refuse = (reason: string, check = { status: 'sample' as const, query: '', sources: [], ms: 0 }) => c.json<ReviewMintResult>({ minted: false, points: 0, reason, check, productId })
  if (u.review + u.story >= DAILY_MINTS) return refuse(`That is ${DAILY_MINTS} rewards today. momo saves the next ones for tomorrow.`)
  if (u.products.has(productKey)) return refuse('You shared about this product today already. One per product per day earns points.')

  const check = await checkProduct({ productId: known?.id, brand, name })
  if (!isValidProduct(check)) {
    const reason = check.status === 'error' ? 'momo could not check this product right now. Try again later.' : 'momo could not find this product on the web yet, so no points for now. Your review is kept.'
    return c.json<ReviewMintResult>({ minted: false, points: 0, reason, check, productId })
  }

  const ch = liveChain(c)
  if (!ch) return c.json<ReviewMintResult>({ minted: false, points: 0, reason: 'Points on chain are off on this server.', check, productId })
  const user = toKey(v.wallet)!
  const nonce = randomBytes(16).toString('hex')
  const hash = reviewHash({ kind, productId, rating, text, nonce })
  const amount = POINTS[kind]
  // Count the use before the send, so two fast taps cannot both mint.
  u[kind] += 1
  u.products.add(productKey)
  try {
    const signature = await mintForReview(ch, { user, hash, productId, kind, amount })
    const balance = await balanceOf(ch, user).catch(() => undefined)
    return c.json<ReviewMintResult>({ minted: true, points: amount, check, productId, hash: hash.toString('hex'), nonce, signature, balance })
  } catch (err) {
    u[kind] -= 1
    u.products.delete(productKey)
    console.warn('[chain.review]', (err as Error).message)
    return c.json<ReviewMintResult>({ minted: false, points: 0, reason: 'The mint did not go through. Try again in a moment.', check, productId }, 502)
  }
})

chainRoutes.post('/buy/prepare', signedIn, async (c) => {
  const v = c.get('viewer')
  const { itemId } = (await c.req.json().catch(() => ({}))) as { itemId?: string }
  const item = itemId ? shopItem(itemId) : undefined
  if (!item) return c.json({ error: 'unknown item' }, 404)
  const ch = liveChain(c)
  if (!ch) return c.json({ error: 'points on chain are off on this server' })
  try {
    const tx = await preparePurchase(ch, toKey(v.wallet)!, { id: item.id, consumable: item.kind === 'treat' })
    return c.json<BuyPrepareResult>({ tx, itemId: item.id, price: item.price })
  } catch (err) {
    if (err instanceof ChainError) return c.json({ error: err.message }, 409)
    console.warn('[chain.buy.prepare]', (err as Error).message)
    return c.json({ error: 'the purchase could not be prepared' }, 502)
  }
})

chainRoutes.post('/buy/submit', signedIn, async (c) => {
  const v = c.get('viewer')
  const { tx } = (await c.req.json().catch(() => ({}))) as { tx?: string }
  if (!tx || tx.length > 4000) return c.json({ error: 'a signed transaction is required' }, 400)
  const ch = liveChain(c)
  if (!ch) return c.json({ error: 'points on chain are off on this server' })
  try {
    const user = toKey(v.wallet)!
    const { signature, itemId } = await submitPurchase(ch, user, tx)
    const balance = await balanceOf(ch, user).catch(() => 0)
    return c.json<BuySubmitResult>({ signature, itemId, balance })
  } catch (err) {
    if (err instanceof ChainError) return c.json({ error: err.message }, 409)
    console.warn('[chain.buy.submit]', (err as Error).message)
    return c.json({ error: 'the purchase did not go through' }, 502)
  }
})
