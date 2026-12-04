// The paths of one LUN on every node (PVE.window.SANLunState): "Paths by
// Node" of the datacenter view, and the end of the guided setup, where nodes
// that have not reported the new storage's LUN yet show as pending for a
// minute before they count as missing.

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { useSanStatus } from '@/api/san'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { Button } from '@/components/ui/button'

import { lunReportLabel, lunStateAdvice, lunStateRows, pathDetail, type SetupType } from './model'
import { Notice, StateBadge } from './ui'

const PENDING_MS = 60_000

export interface LunStateTarget {
  wwid: string
  name?: string | undefined
  nvme?: boolean
  /** Set at the end of the setup: the storage that was added. */
  storage?: string | undefined
  /** Its node restriction. */
  nodes?: string | undefined
  kind?: SetupType | undefined
}

export function LunStateDialog({ target, onClose }: { target: LunStateTarget | null; onClose: () => void }) {
  const open = !!target
  const status = useSanStatus({ enabled: open, refetchInterval: 3_000 })
  const [pendingUntil, setPendingUntil] = useState(0)
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!target?.storage) {
      setPendingUntil(0)
      return
    }
    const until = Date.now() + PENDING_MS
    setPendingUntil(until)
    // re-render once the window ends so pending rows switch to missing
    const t = setTimeout(() => setTick((n) => n + 1), PENDING_MS + 50)
    return () => clearTimeout(t)
  }, [target])

  if (!target) return null
  const nvme = !!target.nvme
  const rows = lunStateRows(status.data, target.wwid, target.nodes)
  const pending = Date.now() < pendingUntil
  const title = target.storage
    ? `存储 ${target.storage}：${nvme ? '命名空间' : 'LUN'}状态`
    : `${nvme ? '命名空间' : 'LUN'} ${target.name || target.wwid}：各节点路径`

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      size="md"
      footer={
        <Button onClick={onClose} className="pointer-coarse:h-11">
          关闭
        </Button>
      }
    >
      <div className="grid gap-3">
        {target.storage && status.data && (
          <Notice tone={rows.some((r) => r.state === 'missing') && !pending ? 'warn' : 'ok'}>
            {lunStateAdvice(rows, { storage: target.storage, pending, kind: target.kind ?? (nvme ? 'nvmeof' : 'iscsi') })}
          </Notice>
        )}
        {!target.storage && <p className="font-mono text-xs break-all text-muted-foreground select-all">{target.wwid}</p>}
        {status.isPending ? (
          <LoadingRows rows={3} />
        ) : status.isError ? (
          <ErrorState error={status.error} onRetry={() => void status.refetch()} compact />
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{nvme ? '还没有节点报告这个命名空间。' : '还没有节点报告这个 LUN。'}</p>
        ) : (
          <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset" aria-label="各节点状态">
            {rows.map((r) => {
              const waiting = r.state === 'missing' && pending
              const detail = pathDetail(r)
              return (
                <li key={r.node} className="flex min-h-12 items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.node}</span>
                  <span className="grid justify-items-end text-sm">
                    {waiting ? (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground" title="节点还没有报告；SAN 视图会显示为“缺失”。">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden /> 等待中
                      </span>
                    ) : (
                      <StateBadge label={lunReportLabel(r)} title={detail} />
                    )}
                    {detail && !waiting && <span className="text-[11px] text-muted-foreground">{detail}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </ResponsiveDialog>
  )
}
