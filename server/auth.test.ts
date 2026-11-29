// The server's check of Dynamic tokens. The JWKS is mocked: no network.
import assert from 'node:assert/strict'
import { createPrivateKey, sign } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { Keypair } from '@solana/web3.js'
import type { Context } from 'hono'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { linkMessage } from '../shared/chain.ts'

const ENV = '6295aa73-1824-459a-88df-da0d30e77cd2'
process.env.DYNAMIC_ENVIRONMENT_ID = ENV
const { finalScope, freshLink, readTicket, solanaWallets, verifyWalletSignature, viewerOf, walletTicket } = await import('./auth.ts')

const realFetch = globalThis.fetch
const wallet = Keypair.generate().publicKey.toBase58()
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwksUrl = ''

before(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256', use: 'sig' }
  globalThis.fetch = (async (url: string | URL) => {
    jwksUrl = String(url)
    return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
after(() => {
  globalThis.fetch = realFetch
})

const token = (claims: Record<string, unknown>) =>
  new SignJWT({ environment_id: ENV, scope: 'user:basic', verified_credentials: [{ address: wallet, chain: 'solana', format: 'blockchain' }], email: 'a@b.co', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setSubject('user-1')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)

const ctx = (auth: string, extra: Record<string, string> = {}) => ({ req: { header: (h: string) => ({ authorization: auth, ...extra })[h.toLowerCase()] } }) as unknown as Context

describe('Dynamic token check', () => {
  it('accepts a signed token, takes the Solana wallet, and fetches keys from app.dynamicauth.com', async () => {
    const v = await viewerOf(ctx(`Bearer ${await token({})}`))
    assert.deepEqual(v, { id: 'user-1', wallet, email: 'a@b.co', via: 'dynamic' })
    assert.equal(jwksUrl, `https://app.dynamicauth.com/api/v0/sdk/${ENV}/.well-known/jwks`)
  })

  it('refuses unfinished sign-ins, other environments, and tokens with no Solana wallet', async () => {
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ scope: 'user:basic requiresAdditionalAuth' })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ scope: 'device:register' })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ environment_id: 'other' })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ verified_credentials: [{ address: '0x1234567890abcdef1234567890abcdef12345678', chain: 'eip155', format: 'blockchain' }] })}`)), undefined)
  })

  it('refuses a token signed by another key, and a dev token when dev sign-in is off', async () => {
    const other = await generateKeyPair('RS256')
    const forged = await new SignJWT({ environment_id: ENV, scope: 'user:basic', verified_credentials: [{ address: wallet }] })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setSubject('user-1')
      .setExpirationTime('5m')
      .sign(other.privateKey)
    assert.equal(await viewerOf(ctx(`Bearer ${forged}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer dev:${wallet}`)), undefined)
  })

  it('picks the wallet the app asks for, only when the token lists it', async () => {
    const second = Keypair.generate().publicKey.toBase58()
    const t = await token({ verified_credentials: [{ address: wallet, chain: 'solana' }, { address: second, chain: 'solana' }] })
    assert.equal((await viewerOf(ctx(`Bearer ${t}`, { 'x-mimo-wallet': second })))?.wallet, second)
    assert.equal((await viewerOf(ctx(`Bearer ${t}`, { 'x-mimo-wallet': Keypair.generate().publicKey.toBase58() })))?.wallet, wallet)
  })

  it('reads scopes and wallets the way the docs describe them', () => {
    assert.equal(finalScope({ scope: 'user:basic' }), true)
    assert.equal(finalScope({ scope: 'userDataForm' }), false)
    assert.equal(finalScope({}), true)
    assert.deepEqual(solanaWallets({ verified_credentials: [{ address: wallet }, { address: 'not-a-key', chain: 'solana' }] }), [wallet])
  })
})

describe('wallet link (the wallet proves itself; the server gives a ticket)', () => {
  // A Solana keypair, and the same key in a form Node can sign with.
  const kp = Keypair.generate()
  const address = kp.publicKey.toBase58()
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(kp.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' })
  const issued = new Date().toISOString()
  const message = linkMessage('user-1', address, issued)
  const sig = sign(null, Buffer.from(message, 'utf8'), privateKey)
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const toBase58 = (b: Buffer) => {
    let n = BigInt(`0x${b.toString('hex')}`)
    let out = ''
    while (n > 0n) {
      out = B58[Number(n % 58n)] + out
      n /= 58n
    }
    for (const byte of b) {
      if (byte !== 0) break
      out = `1${out}`
    }
    return out
  }

  it('accepts the wallet signature in base58, hex and base64', () => {
    assert.equal(verifyWalletSignature(address, message, toBase58(sig)), true)
    assert.equal(verifyWalletSignature(address, message, sig.toString('hex')), true)
    assert.equal(verifyWalletSignature(address, message, sig.toString('base64')), true)
  })

  it('refuses another message, another wallet, or a broken signature', () => {
    assert.equal(verifyWalletSignature(address, linkMessage('user-2', address, issued), sig.toString('hex')), false)
    assert.equal(verifyWalletSignature(Keypair.generate().publicKey.toBase58(), message, sig.toString('hex')), false)
    assert.equal(verifyWalletSignature(address, message, 'not-a-signature'), false)
  })

  it('a ticket names the wallet for its own user only, until it expires', () => {
    const t = walletTicket('user-1', address)
    assert.equal(readTicket(t, 'user-1'), address)
    assert.equal(readTicket(t, 'user-2'), undefined)
    assert.equal(readTicket(t, 'user-1', Date.now() + 31 * 86_400_000), undefined)
    const [body] = t.split('.')
    assert.equal(readTicket(`${body}.AAAA`, 'user-1'), undefined)
  })

  it('a link request must be fresh', () => {
    assert.equal(freshLink(issued), true)
    assert.equal(freshLink(new Date(Date.now() - 11 * 60_000).toISOString()), false)
    assert.equal(freshLink('yesterday'), false)
  })

  it('the server takes the wallet from the ticket when the token has none', async () => {
    const t = await token({ verified_credentials: [] })
    assert.equal((await viewerOf(ctx(`Bearer ${t}`, { 'x-mimo-wallet-ticket': walletTicket('user-1', address) })))?.wallet, address)
    assert.equal(await viewerOf(ctx(`Bearer ${t}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${t}`, { 'x-mimo-wallet-ticket': walletTicket('user-2', address) })), undefined)
  })
})
