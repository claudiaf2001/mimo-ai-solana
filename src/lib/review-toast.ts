import { toast } from 'sonner'
import { explorerTx, type ProductCheck, type ReviewMintResult } from '@shared/chain.ts'
import { chainLive, chainStore } from '@/lib/chain'
import { POINTS } from '@/lib/memory'

// What the user sees after sharing a review: how momo checked the product, and the points.

const CHECKED: Record<ProductCheck['status'], string> = {
  catalog: 'momo knows this product',
  verified: 'Firecrawl found it on the web',
  sample: 'web check skipped (no Firecrawl key)',
  unverified: 'not found on the web yet',
  error: 'the web check did not answer',
}

export function checkLine(c: ProductCheck) {
  const first = c.sources[0]
  return first ? `${CHECKED[c.status]}: ${first.title}` : CHECKED[c.status]
}

export const openTx = (signature: string) => window.open(explorerTx(signature, chainStore.get().info?.cluster), '_blank', 'noopener')

const HUNGRY = { description: 'Feed momo a snack in the shop, or come back tomorrow for free talks.' }

/** Runs the share and keeps one toast up to date: checking, then minted or kept (or momo is hungry). */
export async function shareWithToast(run: () => Promise<ReviewMintResult | 'local' | 'hungry' | undefined>) {
  if (!chainLive()) {
    const r = await run()
    if (r === 'local') toast.success(`Thank you. +${POINTS.review} points`)
    if (r === 'hungry') toast('momo is too hungry for a review', HUNGRY)
    return
  }
  const id = toast.loading('Checking the product…', { description: 'momo looks in its catalog, then on the web with Firecrawl' })
  const r = await run()
  if (r === 'hungry') return toast('momo is too hungry for a review', { id, ...HUNGRY })
  if (!r || r === 'local') return toast.error('Your review is saved, but the server could not be reached.', { id, description: undefined })
  if (r.minted)
    return toast.success(`+${r.points} points on chain`, {
      id,
      description: checkLine(r.check),
      action: r.signature ? { label: 'View', onClick: () => openTx(r.signature!) } : undefined,
    })
  return toast('Review saved, no points yet', { id, description: r.reason })
}
