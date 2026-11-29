import { useState } from 'react'
import { toast } from 'sonner'
import { shopItem } from '@shared/shop.ts'
import { chainLive } from '@/lib/chain'
import { openTx } from '@/lib/review-toast'
import { purchase } from '@/state/momo'

/** One purchase at a time, with one toast that follows it. */
export function useBuy() {
  const [busy, setBusy] = useState<string>()
  async function buy(id: string, done: string): Promise<boolean> {
    if (busy) return false
    setBusy(id)
    const live = chainLive()
    const tid = live ? toast.loading(`Buying the ${shopItem(id)?.name.toLowerCase() ?? 'item'}…`, { description: 'Your wallet signs; mimo pays the network fee' }) : undefined
    const r = await purchase(id)
    setBusy(undefined)
    if (!r.ok) {
      toast.error(r.error, { id: tid, description: undefined })
      return false
    }
    const sig = r.signature
    toast.success(done, { id: tid, description: live ? 'Points burned on Solana' : undefined, action: sig ? { label: 'View', onClick: () => openTx(sig) } : undefined })
    return true
  }
  return { busy, buy }
}

