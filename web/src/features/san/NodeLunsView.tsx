// Node → SAN → LUN (PVE.node.SANLunList): the SAN LUNs of the node with
// their paths, state, multipath management, users, target and LUN number.
// Tap a LUN for its paths; enable multipath for an FC LUN, or wipe a LUN no
// storage uses.

import { useMemo, useState } from 'react'
import { ChevronRight, Eraser, Route, Search } from 'lucide-react'

import { useSanLuns, type SanLun } from '@/api/san'
import { EmptyState } from '@/components/EmptyState'
import { GlassCard } from '@/components/GlassCard'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

import { LunWipeDialog } from './LunWipeDialog'
import { MultipathEntryDialog, type EntryDialogMode } from './MultipathEntryDialog'
import {
  MULTIPATH_COLUMN_HINT,
  canEnableMultipath,
  filterLuns,
  lunDisplayName,
  lunNumber,
  lunReportLabel,
  lunSearchText,
  lunTarget,
  multipathText,
  pathColumns,
  pathDetail,
  transportLabel,
  usageText,
  wipeDisabledReason,
} from './model'
import { Fact, RefreshButton, SearchInput, StateBadge, useSanAccess } from './ui'

const COLS = 'lg:grid-cols-[minmax(10rem,1.6fr)_6rem_minmax(7rem,1fr)_minmax(7rem,1fr)_5.5rem_5.5rem_1rem]'

export function NodeLunsView({ node }: { node: string }) {
  const luns = useSanLuns(node)
  const [query, setQuery] = useState('')
  const rows = useMemo(
    () => filterLuns(luns.data ?? [], query, lunSearchText).sort((a, b) => lunDisplayName(a).localeCompare(lunDisplayName(b))),
    [luns.data, query],
  )
  const [openWwid, setOpenWwid] = useState<string | null>(null)
  // follow the row across reloads, so the actions use its current state
  const selected = luns.data?.find((r) => r.wwid === openWwid) ?? null

  return (
    <div className="grid gap-2">
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-medium">
          LUN{luns.data && <span className="ml-1.5 text-muted-foreground tabular">{luns.data.length}</span>}
        </h2>
        <SearchInput value={query} onChange={setQuery} placeholder="名称、WWID、存储、路径" className="w-full sm:w-64" />
        <RefreshButton onClick={() => void luns.refetch()} busy={luns.isFetching} />
      </div>
      <GlassCard flush className="overflow-hidden">
        {luns.isPending ? (
          <LoadingRows rows={3} className="p-3" />
        ) : luns.isError ? (
          <ErrorState error={luns.error} onRetry={() => void luns.refetch()} compact />
        ) : rows.length === 0 ? (
          <EmptyState icon={Search} title={query ? '没有匹配的 LUN' : '没有找到 LUN'} description={query ? undefined : '检查连接和阵列上的访问权限。'} />
        ) : (
          <>
            <div aria-hidden className={cn('hidden gap-3 border-b border-border/60 px-(--card-p) py-2 text-xs text-muted-foreground lg:grid', COLS)}>
              <span>名称</span>
              <span>状态</span>
              <span title={MULTIPATH_COLUMN_HINT}>多路径</span>
              <span>使用者</span>
              <span className="text-right">大小</span>
              <span>传输</span>
              <span />
            </div>
            <ul className="divide-y divide-border/60" aria-label="LUN">
              {rows.map((r) => (
                <li key={r.wwid}>
                  <LunRow lun={r} onOpen={() => setOpenWwid(r.wwid)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </GlassCard>
      <LunDetailDialog node={node} lun={selected} onClose={() => setOpenWwid(null)} />
    </div>
  )
}

function LunRow({ lun, onOpen }: { lun: SanLun; onOpen: () => void }) {
  const state = lunReportLabel(lun, lun.multipath === 'none')
  const used = usageText(lun)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${lunDisplayName(lun)}，${used}`}
      className={cn(
        'group grid min-h-14 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-(--card-p) py-(--row-py) text-left outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] paper:hover:bg-secondary/50 lg:gap-3',
        COLS,
      )}
    >
      <div className="min-w-0">
        <div className="truncate font-mono text-[13px] font-medium">{lunDisplayName(lun)}</div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground lg:hidden">
          <StateBadge label={state} title={pathDetail(lun)} />
          <span>{multipathText(lun.multipath, lun['multipath-storage'])}</span>
          <span className="truncate">{used}</span>
          <span>{transportLabel(lun.transport)}</span>
        </div>
      </div>
      <span className="hidden text-xs lg:block">
        <StateBadge label={state} title={pathDetail(lun)} />
      </span>
      <span className="hidden truncate text-xs text-muted-foreground lg:block">{multipathText(lun.multipath, lun['multipath-storage'])}</span>
      <span className="hidden truncate text-xs lg:block">{used}</span>
      <span className="justify-self-end text-xs text-muted-foreground tabular lg:text-[13px] lg:text-foreground">{formatBytes(lun.size)}</span>
      <span className="hidden text-xs text-muted-foreground lg:block">{transportLabel(lun.transport)}</span>
      <ChevronRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
    </button>
  )
}

function LunDetailDialog({ node, lun, onClose }: { node: string; lun: SanLun | null; onClose: () => void }) {
  const access = useSanAccess()
  const [entry, setEntry] = useState<EntryDialogMode | null>(null)
  const [wipe, setWipe] = useState<SanLun | null>(null)
  const [last, setLast] = useState<SanLun | null>(null)
  if (lun && lun !== last) setLast(lun)
  const shown = lun ?? last
  const paths = shown?.['path-list'] ?? []
  const columns = pathColumns(paths)
  const wipeBlocked = shown ? wipeDisabledReason(shown, access.isRoot) : null
  const number = shown ? lunNumber(shown) : undefined

  return (
    <>
      <ResponsiveDialog
        open={!!lun}
        onOpenChange={(o) => !o && onClose()}
        title={shown ? lunDisplayName(shown) : ''}
        description={shown?.multipath === 'native' ? 'NVMe 命名空间' : 'SAN LUN'}
        size="lg"
        footer={
          shown && (
            <>
              {access.sysModify && canEnableMultipath(shown) && (
                <Button variant="outline" onClick={() => {
                  setEntry({ kind: 'create', wwid: shown.wwid, node })
                  onClose()
                }} className="pointer-coarse:h-11">
                  <Route /> 启用多路径
                </Button>
              )}
              <Button
                variant="destructive"
                disabled={!!wipeBlocked}
                title={wipeBlocked ?? undefined}
                onClick={() => {
                  setWipe(shown)
                  onClose()
                }}
                className="pointer-coarse:h-11"
              >
                <Eraser /> 擦除
              </Button>
            </>
          )
        }
      >
        {shown && (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Fact label="状态">
                <StateBadge label={lunReportLabel(shown, shown.multipath === 'none')} />
                {pathDetail(shown) && <div className="text-[11px] text-muted-foreground">{pathDetail(shown)}</div>}
              </Fact>
              <Fact label="多路径">{multipathText(shown.multipath, shown['multipath-storage']) || '—'}</Fact>
              <Fact label="使用者">{usageText(shown) || '—'}</Fact>
              <Fact label="大小">{formatBytes(shown.size)}</Fact>
              <Fact label="传输">{transportLabel(shown.transport) || '—'}</Fact>
              <Fact label={shown['nvme-subsystem'] ? 'NSID' : 'LUN 编号'}>{number ?? '—'}</Fact>
              <Fact label="WWID" mono className="col-span-2 sm:col-span-3">
                <span className="select-all">{shown.wwid}</span>
              </Fact>
              {lunTarget(shown) && (
                <Fact label={shown['nvme-subsystem'] ? '子系统' : 'Target'} mono className="col-span-2 sm:col-span-3">
                  {lunTarget(shown)}
                </Fact>
              )}
              <Fact label="设备" mono>
                {shown.devpath}
              </Fact>
              {shown['by-id'] && (
                <Fact label="by-id" mono className="col-span-1 sm:col-span-2">
                  {shown['by-id']}
                </Fact>
              )}
              {(shown.vendor || shown.model) && <Fact label="厂商 / 型号">{[shown.vendor, shown.model].filter(Boolean).join(' ')}</Fact>}
              {shown.serial && (
                <Fact label="序列号" mono>
                  {shown.serial}
                </Fact>
              )}
            </div>
            <section aria-label="路径" className="grid gap-2">
              <h3 className="text-sm font-medium">
                路径 <span className="text-muted-foreground tabular">{paths.length}</span>
              </h3>
              {paths.length === 0 ? (
                <p className="text-sm text-muted-foreground">没有报告路径。</p>
              ) : (
                <div className="overflow-x-auto rounded-xl ring-1 ring-border/60 ring-inset">
                  <table className="w-full text-left text-xs">
                    <thead className="text-muted-foreground">
                      <tr>
                        {columns.map(([key, label]) => (
                          <th key={key} scope="col" className="px-3 py-2 font-normal whitespace-nowrap">
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {paths.map((path, i) => (
                        <tr key={`${path.device}-${i}`}>
                          {columns.map(([key]) => (
                            <td key={key} className="px-3 py-2 font-mono whitespace-nowrap">
                              {(path as unknown as Record<string, string | undefined>)[key] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </ResponsiveDialog>
      {entry && <MultipathEntryDialog open={!!entry} onOpenChange={(o) => !o && setEntry(null)} mode={entry} />}
      <LunWipeDialog
        node={node}
        lun={wipe}
        onClose={() => {
          setWipe(null)
        }}
      />
    </>
  )
}
