// Integration test of the mimo-points program and the server's chain helpers, on a local validator.
// Start it first, then set it up (from /Users/Shared/momo/.claude/worktrees/mimo-onchain):
//   npm run chain:local                                   (keep it running)
//   solana airdrop 10 <deploy key> -u localhost; solana airdrop 10 <sponsor key> -u localhost
//   SOLANA_CLUSTER=localnet npm run chain:setup
//   npm run test:chain
// The test is skipped when no validator answers on 127.0.0.1:8899.

import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { before, describe, it } from 'node:test'
import { TOKEN_2022_PROGRAM_ID, createTransferCheckedInstruction } from '@solana/spl-token'
import { Connection, Keypair, Transaction, VersionedTransaction, sendAndConfirmTransaction } from '@solana/web3.js'

process.env.SOLANA_CLUSTER = 'localnet'
process.env.MIMO_SPONSOR_KEYPAIR ??= `${homedir()}/.config/solana/mimo-sponsor-devnet.json`
delete process.env.SOLANA_RPC_URL
delete process.env.MIMO_PROGRAM_ID
delete process.env.MIMO_POINTS_MINT

const up = await new Connection('http://127.0.0.1:8899')
  .getVersion()
  .then(() => true)
  .catch(() => false)

const s = await import('./solana.ts')

const hashOf = (text: string) => createHash('sha256').update(text).update(randomBytes(8)).digest()

describe('mimo-points on a local validator', { skip: !up && 'no local validator on 127.0.0.1:8899' }, () => {
  const user = Keypair.generate()
  let c: NonNullable<ReturnType<typeof s.chain>>

  before(() => {
    const got = s.chain()
    assert.ok(got, 'the chain is not configured: run SOLANA_CLUSTER=localnet npm run chain:setup')
    c = got
  })

  const review = (amount = 20, kind: 'review' | 'story' = 'review', to = user.publicKey) =>
    s.mintForReview(c, { user: to, hash: hashOf(`${kind}${amount}`), productId: 'cerave-hydrating-cleanser', kind, amount })
  const points = async () => (await s.readMe(c, user.publicKey, ['peach'])).points

  /** The user signs the prepared purchase, as the Dynamic wallet would. */
  async function buy(itemId: string, consumable: boolean) {
    const b64 = await s.preparePurchase(c, user.publicKey, { id: itemId, consumable })
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'))
    tx.sign([user])
    return s.submitPurchase(c, user.publicKey, Buffer.from(tx.serialize()).toString('base64'))
  }

  it('mints points for a review, and the new wallet needs no SOL', async () => {
    assert.ok(await review())
    assert.equal(await c.connection.getBalance(user.publicKey), 0)
    const me = await s.readMe(c, user.publicKey, ['peach'])
    assert.deepEqual([me.points, me.reviews, me.stories, me.earned, me.owned], [20, 1, 0, 20, []])
  })

  it('never mints twice for the same review hash', async () => {
    const hash = hashOf('twice')
    await s.mintForReview(c, { user: user.publicKey, hash, productId: 'p', kind: 'story', amount: 10 })
    await assert.rejects(s.mintForReview(c, { user: user.publicKey, hash, productId: 'p', kind: 'story', amount: 10 }))
    const me = await s.readMe(c, user.publicKey, [])
    assert.deepEqual([me.points, me.stories], [30, 1])
  })

  it('refuses an award above the on-chain limit', async () => {
    await assert.rejects(review(101))
    assert.equal(await points(), 30)
  })

  it('refuses a mint signed by a key that is not the config authority', async () => {
    const other = Keypair.generate()
    await c.connection.confirmTransaction(await c.connection.requestAirdrop(other.publicKey, 1e9), 'confirmed')
    await assert.rejects(s.mintForReview({ ...c, sponsor: other }, { user: user.publicKey, hash: hashOf('fake'), productId: 'p', kind: 'review', amount: 20 }))
    assert.equal(await points(), 30)
  })

  it('says "not enough points" before the user signs anything', async () => {
    await assert.rejects(s.preparePurchase(c, user.publicKey, { id: 'boba', consumable: true }), { message: 'Not enough points yet.' })
  })

  it('burns the price of a treat; the sponsor pays the fee', async () => {
    await review()
    await review()
    await review() // 90
    const { itemId, signature } = await buy('boba', true)
    assert.equal(itemId, 'boba')
    assert.ok(signature)
    const me = await s.readMe(c, user.publicKey, [])
    assert.deepEqual([me.points, me.treats, me.spent], [50, 1, 40])
    assert.equal(await c.connection.getBalance(user.publicKey), 0)
  })

  it('co-signs only a purchase the server built', async () => {
    const b64 = await s.preparePurchase(c, user.publicKey, { id: 'mochi-snack', consumable: true })
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'))
    tx.sign([user])
    const signed = Buffer.from(tx.serialize()).toString('base64')
    // Another wallet cannot submit it. The user can, once; a replay is refused.
    await assert.rejects(s.submitPurchase(c, Keypair.generate().publicKey, signed), { message: 'This purchase expired. Try again.' })
    assert.ok((await s.submitPurchase(c, user.publicKey, signed)).signature)
    await assert.rejects(s.submitPurchase(c, user.publicKey, signed), { message: 'This purchase expired. Try again.' })
    // A transaction the server never built is refused, even when the user signed it.
    const own = new VersionedTransaction(tx.message)
    own.message.recentBlockhash = (await c.connection.getLatestBlockhash()).blockhash
    own.sign([user])
    await assert.rejects(s.submitPurchase(c, user.publicKey, Buffer.from(own.serialize()).toString('base64')), { message: 'This purchase expired. Try again.' })
    assert.equal(await points(), 20)
  })

  it('points cannot be sent to another wallet (NonTransferable)', async () => {
    const friend = Keypair.generate()
    await review(20, 'review', friend.publicKey) // makes the friend's points account
    const ix = createTransferCheckedInstruction(s.pointsAccount(c, user.publicKey), c.mint, s.pointsAccount(c, friend.publicKey), user.publicKey, 10, 0, [], TOKEN_2022_PROGRAM_ID)
    const tx = new Transaction().add(ix)
    tx.feePayer = c.sponsor.publicKey
    await assert.rejects(sendAndConfirmTransaction(c.connection, tx, [c.sponsor, user]))
    assert.equal(await points(), 20)
  })

  it('a cosmetic is bought once and owned', async () => {
    await assert.rejects(s.preparePurchase(c, user.publicKey, { id: 'peach', consumable: false }), { message: 'Not enough points yet.' })
    for (let i = 0; i < 7; i++) await review() // 160
    await buy('peach', false)
    const me = await s.readMe(c, user.publicKey, ['peach', 'mint'])
    assert.deepEqual([me.points, me.owned, me.spent], [10, ['peach'], 220])
    await assert.rejects(s.preparePurchase(c, user.publicKey, { id: 'peach', consumable: false }), { message: 'You own this already.' })
  })

  it('a treat id cannot be bought as a cosmetic, and an unknown item is refused', async () => {
    await review(100)
    await assert.rejects(s.preparePurchase(c, user.publicKey, { id: 'boba', consumable: false }), { message: 'This item cannot be bought this way.' })
    await assert.rejects(s.preparePurchase(c, user.publicKey, { id: 'no-such-item', consumable: true }))
  })
})
