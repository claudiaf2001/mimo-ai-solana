import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import anchor from '@coral-xyz/anchor'
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from '@solana/web3.js'
import type { ChainInfo, ChainMe } from '../../shared/chain.ts'
import type { MimoPoints } from './mimo_points-idl.ts'

// The mimo-points program (/Users/Shared/momo/.claude/worktrees/mimo-onchain/chain/programs/mimo-points)
// as the server sees it. The sponsor key signs every transaction as the fee payer, so users need no SOL.
// It is also the config authority: it attests reviews (mint) and edits the shop catalog.
//
// Cost: no timers, no polling. Each request makes a fixed, small number of RPC calls (counted at each function).

const { BN, Program } = anchor

interface Deployment {
  cluster: ChainInfo['cluster']
  programId: string
  mint?: string
}

/** Written by /Users/Shared/momo/.claude/worktrees/mimo-onchain/scripts/chain-setup.ts, one file per cluster. Public addresses only. */
const deployFile = (cluster: string) => new URL(`../../solana/deployment.${cluster}.json`, import.meta.url)
const clusterOf = () => (process.env.SOLANA_CLUSTER as ChainInfo['cluster'] | undefined) ?? 'devnet'
const IDL_FILE = new URL('./mimo_points.json', import.meta.url)

const KIND = { review: 0, story: 1 } as const

export interface Chain {
  connection: Connection
  program: anchor.Program<MimoPoints>
  sponsor: Keypair
  programId: PublicKey
  mint: PublicKey
  config: PublicKey
  cluster: ChainInfo['cluster']
}

function readDeployment(): Partial<Deployment> {
  const file = deployFile(clusterOf())
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Deployment) : {}
  } catch {
    return {}
  }
}

/** MIMO_SPONSOR_SECRET (a JSON byte array, for hosts like Railway) or MIMO_SPONSOR_KEYPAIR (a keypair file path). */
function readSponsor(): Keypair | undefined {
  const secret = process.env.MIMO_SPONSOR_SECRET?.trim()
  const file = process.env.MIMO_SPONSOR_KEYPAIR?.trim().replace(/^~(?=\/)/, homedir())
  try {
    const raw = secret || (file && existsSync(file) ? readFileSync(file, 'utf8') : '')
    return raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[])) : undefined
  } catch (err) {
    console.warn('[chain] the sponsor key could not be read:', (err as Error).message)
    return undefined
  }
}

function rpcUrl(cluster: ChainInfo['cluster']) {
  if (process.env.SOLANA_RPC_URL) return process.env.SOLANA_RPC_URL
  return cluster === 'localnet' ? 'http://127.0.0.1:8899' : cluster === 'mainnet-beta' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com'
}

let cached: Chain | null | undefined

/** The chain, or null when the program, the mint or the sponsor key is missing (points then stay on the device). */
export function chain(): Chain | null {
  if (cached !== undefined) return cached
  const d = readDeployment()
  const cluster = clusterOf()
  const programId = process.env.MIMO_PROGRAM_ID ?? d.programId
  const mint = process.env.MIMO_POINTS_MINT ?? d.mint
  const sponsor = readSponsor()
  if (!programId || !mint || !sponsor) {
    cached = null
    return cached
  }
  const connection = new Connection(rpcUrl(cluster), 'confirmed')
  // The program id can differ from the one in the IDL (another deploy), so the IDL takes the configured one.
  const idl = { ...(JSON.parse(readFileSync(IDL_FILE, 'utf8')) as MimoPoints), address: programId } as unknown as MimoPoints
  // The provider only lends the connection. The server signs every transaction itself.
  const wallet = {
    publicKey: sponsor.publicKey,
    signTransaction: async <T,>(tx: T) => tx,
    signAllTransactions: async <T,>(txs: T[]) => txs,
  }
  const program = new Program<MimoPoints>(idl, new anchor.AnchorProvider(connection, wallet as unknown as anchor.Wallet, { commitment: 'confirmed' }))
  const pid = new PublicKey(programId)
  cached = { connection, program, sponsor, programId: pid, mint: new PublicKey(mint), config: PublicKey.findProgramAddressSync([Buffer.from('config')], pid)[0], cluster }
  return cached
}

/** For tests: forget the cached chain so the next call reads the environment again. */
export function resetChain() {
  cached = undefined
}

// --- Addresses -----------------------------------------------------------------

const pda = (c: Chain, seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, c.programId)[0]
export const memberPda = (c: Chain, user: PublicKey) => pda(c, [Buffer.from('member'), user.toBuffer()])
export const reviewPda = (c: Chain, hash: Uint8Array) => pda(c, [Buffer.from('review'), hash])
export const itemPda = (c: Chain, id: string) => pda(c, [Buffer.from('item'), Buffer.from(id)])
export const ownedPda = (c: Chain, user: PublicKey, id: string) => pda(c, [Buffer.from('owned'), user.toBuffer(), Buffer.from(id)])
export const pointsAccount = (c: Chain, user: PublicKey) => getAssociatedTokenAddressSync(c.mint, user, false, TOKEN_2022_PROGRAM_ID)

export function toKey(address: string): PublicKey | undefined {
  try {
    return new PublicKey(address)
  } catch {
    return undefined
  }
}

// --- Reads -----------------------------------------------------------------------

/** Status for GET /api/chain/status. One RPC call (the sponsor balance). */
export async function chainInfo(): Promise<Omit<ChainInfo, 'auth' | 'firecrawl'>> {
  const c = chain()
  const d = readDeployment()
  if (!c) {
    const missing = [!(process.env.MIMO_PROGRAM_ID ?? d.programId) && 'program id', !(process.env.MIMO_POINTS_MINT ?? d.mint) && 'mint', !readSponsor() && 'sponsor key'].filter(Boolean)
    return { status: 'off', cluster: clusterOf(), programId: d.programId ?? '', note: `missing: ${missing.join(', ')}` }
  }
  const lamports = await c.connection.getBalance(c.sponsor.publicKey).catch(() => undefined)
  return {
    status: 'live',
    cluster: c.cluster,
    programId: c.programId.toBase58(),
    mint: c.mint.toBase58(),
    sponsor: c.sponsor.publicKey.toBase58(),
    sponsorSol: lamports === undefined ? undefined : lamports / LAMPORTS_PER_SOL,
  }
}

/** A Token-2022 account keeps the amount at byte 64 (after the mint and the owner). */
const amountOf = (data: Buffer | undefined) => (data && data.length >= 72 ? Number(data.readBigUInt64LE(64)) : 0)

/** The wallet's points, counters and owned cosmetics. One RPC call (getMultipleAccountsInfo). */
export async function readMe(c: Chain, user: PublicKey, cosmeticIds: string[]): Promise<ChainMe> {
  const keys = [pointsAccount(c, user), memberPda(c, user), ...cosmeticIds.map((id) => ownedPda(c, user, id))]
  const infos = await c.connection.getMultipleAccountsInfo(keys)
  const member = infos[1] ? c.program.coder.accounts.decode<{ reviews: number; stories: number; treats: number; earned: anchor.BN; spent: anchor.BN }>('member', infos[1].data) : undefined
  return {
    wallet: user.toBase58(),
    points: amountOf(infos[0]?.data),
    reviews: member?.reviews ?? 0,
    stories: member?.stories ?? 0,
    treats: member?.treats ?? 0,
    earned: member ? member.earned.toNumber() : 0,
    spent: member ? member.spent.toNumber() : 0,
    owned: cosmeticIds.filter((_, i) => !!infos[i + 2]),
  }
}

/** The points balance only. One RPC call. */
export async function balanceOf(c: Chain, user: PublicKey): Promise<number> {
  const info = await c.connection.getAccountInfo(pointsAccount(c, user))
  return amountOf(info?.data)
}

// --- Writes ----------------------------------------------------------------------

/** Signs with the given keys and sends. Three RPC calls: blockhash, send, confirm. */
async function send(c: Chain, instructions: TransactionInstruction[], signers: Keypair[]): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await c.connection.getLatestBlockhash('confirmed')
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: c.sponsor.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message())
  tx.sign(signers)
  const signature = await c.connection.sendRawTransaction(tx.serialize(), { maxRetries: 3 })
  const res = await c.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed')
  if (res.value.err) throw new ChainError(`the transaction failed: ${JSON.stringify(res.value.err)}`)
  return signature
}

/** Records a valid review and mints its points. The sponsor signs alone; the user signs nothing. */
export async function mintForReview(c: Chain, a: { user: PublicKey; hash: Buffer; productId: string; kind: keyof typeof KIND; amount: number }): Promise<string> {
  const ix = await c.program.methods
    .recordReview([...a.hash], a.productId, KIND[a.kind], new BN(a.amount))
    .accountsStrict({
      authority: c.sponsor.publicKey,
      config: c.config,
      mint: c.mint,
      user: a.user,
      member: memberPda(c, a.user),
      review: reviewPda(c, a.hash),
      userPoints: pointsAccount(c, a.user),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction()
  return send(c, [ix], [c.sponsor])
}

/** Adds or updates one shop item on chain. Used by the setup script. */
export async function setItemIx(c: Chain, item: { id: string; price: number; consumable: boolean; active?: boolean }) {
  return c.program.methods
    .setItem(item.id, new BN(item.price), item.consumable, item.active ?? true)
    .accountsStrict({ authority: c.sponsor.publicKey, config: c.config, item: itemPda(c, item.id), systemProgram: SystemProgram.programId })
    .instruction()
}

export class ChainError extends Error {}

// Anchor custom errors start at 6000, in the order of MimoError in the program.
const PROGRAM_ERRORS = ['BadMint', 'NotAdmin', 'NotAuthority', 'BadId', 'BadKind', 'BadAmount', 'ItemOff', 'WrongKind', 'NotEnoughPoints', 'Overflow']
const SAY: Record<string, string> = {
  NotEnoughPoints: 'Not enough points yet.',
  ItemOff: 'This item is not for sale now.',
  WrongKind: 'This item cannot be bought this way.',
  AccountNotInitialized: 'This item is not in the shop on chain yet.',
  owned: 'You own this already.',
}

/** Turns simulation logs into one line for the user. */
export function explainLogs(logs: string[] | null | undefined, err: unknown): string {
  const text = (logs ?? []).join('\n')
  if (/already in use/.test(text)) return SAY.owned
  const anchorName = /Error Code: (\w+)/.exec(text)?.[1]
  if (anchorName && SAY[anchorName]) return SAY[anchorName]
  const custom = /"Custom":(\d+)/.exec(JSON.stringify(err))?.[1]
  const name = custom ? PROGRAM_ERRORS[Number(custom) - 6000] : undefined
  if (name && SAY[name]) return SAY[name]
  return anchorName ?? name ?? 'The transaction would fail.'
}

// --- Shop: the user signs, the sponsor pays ---------------------------------------

interface Pending {
  wallet: string
  itemId: string
  expires: number
  lastValidBlockHeight: number
}

/** Transactions the server built and the user may sign. Keyed by the message bytes, so only these can be co-signed. */
const pending = new Map<string, Pending>()
const PENDING_MAX = 500
const PENDING_MS = 90_000

const messageKey = (tx: VersionedTransaction) => Buffer.from(tx.message.serialize()).toString('base64')

/**
 * Builds a purchase for the user to sign. The sponsor is the fee payer and signs last, in submitPurchase.
 * Two RPC calls: blockhash, simulate. The simulation finds "not enough points" before the user signs.
 */
export async function preparePurchase(c: Chain, user: PublicKey, item: { id: string; consumable: boolean }): Promise<string> {
  const common = {
    user,
    config: c.config,
    mint: c.mint,
    item: itemPda(c, item.id),
    member: memberPda(c, user),
    userPoints: pointsAccount(c, user),
    tokenProgram: TOKEN_2022_PROGRAM_ID,
  }
  const ix = item.consumable
    ? await c.program.methods.buyTreat(item.id).accountsStrict(common).instruction()
    : await c.program.methods
        .buyItem(item.id)
        .accountsStrict({ ...common, payer: c.sponsor.publicKey, owned: ownedPda(c, user, item.id), systemProgram: SystemProgram.programId })
        .instruction()
  const { blockhash, lastValidBlockHeight } = await c.connection.getLatestBlockhash('confirmed')
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: c.sponsor.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message())
  const sim = await c.connection.simulateTransaction(tx, { sigVerify: false })
  if (sim.value.err) throw new ChainError(explainLogs(sim.value.logs, sim.value.err))

  const now = Date.now()
  for (const [k, p] of pending) if (p.expires < now) pending.delete(k)
  if (pending.size >= PENDING_MAX) pending.delete(pending.keys().next().value!)
  pending.set(messageKey(tx), { wallet: user.toBase58(), itemId: item.id, expires: now + PENDING_MS, lastValidBlockHeight })
  return Buffer.from(tx.serialize()).toString('base64')
}

/** Adds the sponsor's signature to a purchase the server built and the user signed, and sends it. Two RPC calls. */
export async function submitPurchase(c: Chain, user: PublicKey, signedBase64: string): Promise<{ signature: string; itemId: string }> {
  let tx: VersionedTransaction
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(signedBase64, 'base64'))
  } catch {
    throw new ChainError('The signed transaction could not be read.')
  }
  const key = messageKey(tx)
  const p = pending.get(key)
  if (!p || p.wallet !== user.toBase58() || p.expires < Date.now()) throw new ChainError('This purchase expired. Try again.')
  pending.delete(key)
  tx.sign([c.sponsor])
  const signature = await c.connection.sendRawTransaction(tx.serialize(), { maxRetries: 3 })
  const res = await c.connection.confirmTransaction({ signature, blockhash: tx.message.recentBlockhash, lastValidBlockHeight: p.lastValidBlockHeight }, 'confirmed')
  if (res.value.err) throw new ChainError(`the purchase failed: ${JSON.stringify(res.value.err)}`)
  return { signature, itemId: p.itemId }
}
