import { useSearchParams } from 'react-router'
import { Cable, HardDrive, Network, type LucideIcon } from 'lucide-react'

import { usePveFeature } from '@/api/pve-features'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { NodeTabProps } from '@/features/node/types'

import { NodeIscsiView } from './NodeIscsiView'
import { NodeLunsView } from './NodeLunsView'
import { NodeNvmeofView } from './NodeNvmeofView'
import { FeatureGate } from './ui'

type ViewId = 'luns' | 'iscsi' | 'nvmeof'

const VIEWS: readonly { id: ViewId; label: string; icon: LucideIcon }[] = [
  { id: 'luns', label: 'LUN', icon: HardDrive },
  { id: 'iscsi', label: 'iSCSI', icon: Network },
  { id: 'nvmeof', label: 'NVMe-oF', icon: Cable },
]

/**
 * Node → SAN (pve-manager ≥ 9.2.36): the node's SAN LUNs, iSCSI sessions
 * and (≥ 9.2.38) NVMe over Fabrics controllers. The sub-view is kept in ?view=.
 */
export default function NodeSanTab({ node }: NodeTabProps) {
  const [params, setParams] = useSearchParams()
  const nvmeof = usePveFeature('nvmeof', node)
  const views = VIEWS.filter((v) => v.id !== 'nvmeof' || nvmeof !== 'unsupported')
  const view: ViewId = views.find((v) => v.id === params.get('view'))?.id ?? 'luns'
  const select = (id: ViewId) => {
    const next = new URLSearchParams(params)
    if (id === 'luns') next.delete('view')
    else next.set('view', id)
    setParams(next, { replace: true })
  }

  return (
    <FeatureGate feature="san" node={node} what="节点的 SAN 视图">
      <div className="grid gap-(--row-gap)">
        <div className="-mx-4 overflow-x-auto scrollbar-none px-4 sm:mx-0 sm:px-0">
          <ToggleGroup
            type="single"
            variant="outline"
            value={view}
            onValueChange={(v) => v && select(v as ViewId)}
            aria-label="SAN 视图"
            className="w-max min-w-full sm:min-w-0"
          >
            {views.map((v) => (
              <ToggleGroupItem key={v.id} value={v.id} className="h-10 flex-1 gap-1.5 px-3 text-xs sm:flex-none sm:text-sm pointer-coarse:h-11">
                <v.icon aria-hidden className="max-[400px]:hidden" />
                {v.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {view === 'luns' && <NodeLunsView node={node} />}
        {view === 'iscsi' && <NodeIscsiView node={node} />}
        {view === 'nvmeof' && <NodeNvmeofView node={node} />}
      </div>
    </FeatureGate>
  )
}
