import { useState } from 'react'
import { RefreshCw, Sparkles, X } from 'lucide-react'

import { uiVersionChanged, useNodeVersion } from '@/api/node-summary'
import { usePveFeature } from '@/api/pve-features'
import { useClusterStatus } from '@/api/queries'
import type { ClusterStatusEntry } from '@/api/types'
import { Button } from '@/components/ui/button'

const POLL = 2 * 60_000

/** The node answering Tiller's API requests (cluster status `local`). */
export function localNode(entries: readonly ClusterStatusEntry[] | undefined): string | undefined {
  return entries?.find((e) => e.type === 'node' && Number(e.local) === 1)?.name
}

/**
 * "PVE 已升级" notice (pve-manager 9.2.37+): polls the `ui-version` of the
 * node Tiller talks to, like the official top bar does, and once it differs
 * from the first one seen suggests reloading, as cached data and the pages'
 * assumptions may no longer fit the updated backend.
 */
export function PveUpgradeNotice() {
  const local = localNode(useClusterStatus().data)
  const support = usePveFeature('uiVersion', local)
  const version = useNodeVersion(local ?? '', { enabled: !!local && support === 'supported', refetchInterval: POLL, staleTime: 0 })
  const current = version.data?.['ui-version']
  const [first, setFirst] = useState<string | undefined>(undefined)
  const [dismissed, setDismissed] = useState<string | undefined>(undefined)
  if (current && !first) setFirst(current)

  if (!uiVersionChanged(first, current) || dismissed === current) return null
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-50 flex justify-center px-4">
      <div className="surface-strong pointer-events-auto flex items-center gap-1 rounded-full py-1 pr-1 pl-3.5 text-xs font-medium" data-testid="pve-upgrade-notice">
        <Sparkles className="size-3.5 shrink-0 text-brand-strong paper:text-foreground" aria-hidden />
        <span className="mx-1">PVE 已升级到 {version.data?.version}，建议刷新</span>
        <Button size="sm" className="h-8 rounded-full pointer-coarse:h-11" onClick={() => window.location.reload()}>
          <RefreshCw /> 刷新
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 rounded-full text-muted-foreground pointer-coarse:size-11"
          aria-label="关闭提示"
          onClick={() => setDismissed(current)}
        >
          <X />
        </Button>
      </div>
    </div>
  )
}
