// Datacenter → SAN (PVE.dc.SANView): the multipath state of every node with
// its initiator name and host NQN, and the LUNs that Proxmox VE manages or
// has a storage on, with their state on each node. Edits the multipath
// entries and the array overrides, and starts the guided shared-LVM setups.

import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ChevronDown, ChevronRight, Database, Pencil, Plus, Route, Search, Settings2, Trash2 } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { usePveFeature } from '@/api/pve-features'
import { removeMultipathEntry, sanKeys, useSanStatus, type SanClusterLun } from '@/api/san'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { formatBytes, formatDateTime } from '@/lib/format'
import { nodePath } from '@/lib/resources'
import { cn } from '@/lib/utils'

import { LunStateDialog, type LunStateTarget } from './LunStateDialog'
import { MultipathEntryDialog, type EntryDialogMode } from './MultipathEntryDialog'
import { OverridesDialog } from './OverridesDialog'
import {
  MULTIPATH_COLUMN_HINT,
  SETUP_LABEL,
  clusterLunMultipathKind,
  clusterLunSearchText,
  filterLuns,
  identityList,
  lunDisplayName,
  lunNodeLines,
  lunStateGroups,
  multipathText,
  sanNodeRows,
  setupBlocker,
  stateLabel,
  truthy,
  type SanNodeRow,
  type SetupType,
} from './model'
import { CopyButton, Fact, RefreshButton, SearchInput, Section, StateBadge, useSanAccess } from './ui'

export const SAN_BASE = '/datacenter/san'

export function SanStatusView() {
  const access = useSanAccess()
  const navigate = useNavigate()
  const status = useSanStatus()
  const nvmeof = usePveFeature('nvmeof')
  const nodes = useMemo(() => sanNodeRows(status.data), [status.data])
  const [query, setQuery] = useState('')
  const luns = useMemo(
    () => filterLuns(status.data?.luns ?? [], query, clusterLunSearchText).sort((a, b) => lunDisplayName(a).localeCompare(lunDisplayName(b))),
    [status.data, query],
  )
  const [openWwid, setOpenWwid] = useState<string | null>(null)
  const openLun = status.data?.luns.find((l) => l.wwid === openWwid) ?? null
  const [entry, setEntry] = useState<EntryDialogMode | null>(null)
  const [overrides, setOverrides] = useState(false)
  const [paths, setPaths] = useState<LunStateTarget | null>(null)
  const caps = { allocate: access.allocate, audit: access.storageAudit, sysModify: access.sysModify }
  const setupTypes: SetupType[] = nvmeof === 'unsupported' ? ['iscsi', 'fc'] : ['iscsi', 'fc', 'nvmeof']
  const anySetup = setupTypes.some((t) => !setupBlocker(t, caps))
  const otherMaps = nodes.some((n) => n['other-maps'])

  return (
    <div className="grid min-w-0 gap-(--section-gap)">
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button disabled={!anySetup} title={anySetup ? undefined : (setupBlocker('iscsi', caps) ?? undefined)} className="pointer-coarse:h-11">
              <Database /> 添加共享 LVM <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-80">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">在 SAN LUN 上创建卷组，作为所有节点共享的 LVM 存储</DropdownMenuLabel>
            {setupTypes.map((t) => {
              const blocked = setupBlocker(t, caps)
              return (
                <DropdownMenuItem key={t} disabled={!!blocked} onSelect={() => navigate(`${SAN_BASE}/setup/${t}`)} className="min-h-11 flex-col items-start gap-0">
                  <span>{SETUP_LABEL[t]}</span>
                  {blocked && <span className="text-xs text-muted-foreground">{blocked}</span>}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" disabled={!access.sysAudit} onClick={() => setOverrides(true)} className="pointer-coarse:h-11">
          <Settings2 /> 多路径覆盖设置
        </Button>
        <span className="flex-1" />
        <RefreshButton onClick={() => void status.refetch()} busy={status.isFetching} />
      </div>

      {status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : (
        <>
          <Section
            title="节点"
            count={status.data ? nodes.length : undefined}
            flush
            actions={
              <div className="flex items-center gap-1">
                <CopyButton text={identityList(nodes, 'iscsi-initiator-name')} label="复制所有发起端名称" success="已复制发起端名称" />
                <span className="hidden text-xs text-muted-foreground sm:inline">发起端</span>
                <CopyButton text={identityList(nodes, 'nvme-host-nqn')} label="复制所有主机 NQN" success="已复制主机 NQN" />
                <span className="hidden text-xs text-muted-foreground sm:inline">NQN</span>
              </div>
            }
          >
            {status.isPending ? (
              <LoadingRows rows={2} className="p-3" />
            ) : nodes.length === 0 ? (
              <EmptyState title="没有节点报告" />
            ) : (
              <ul className="divide-y divide-border/60" aria-label="节点">
                {nodes.map((n) => (
                  <li key={n.node}>
                    <NodeRow row={n} showOtherMaps={otherMaps} />
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            title="LUN"
            count={status.data ? status.data.luns.length : undefined}
            flush
            actions={
              access.sysModify && (
                <Button variant="ghost" onClick={() => setEntry({ kind: 'create' })} className="pointer-coarse:h-11">
                  <Plus /> 添加多路径条目
                </Button>
              )
            }
          >
            <div className="border-b border-border/60 p-3">
              <SearchInput value={query} onChange={setQuery} placeholder="名称、WWID、存储" />
            </div>
            {status.isPending ? (
              <LoadingRows rows={3} className="p-3" />
            ) : luns.length === 0 ? (
              <EmptyState icon={Search} title={query ? '没有匹配的 LUN' : '没有受管理的 LUN'} description={query ? undefined : '这里列出 Proxmox VE 管理或其上有存储的 LUN。'} />
            ) : (
              <ul className="divide-y divide-border/60" aria-label="LUN">
                {luns.map((l) => (
                  <li key={l.wwid}>
                    <LunRow lun={l} onOpen={() => setOpenWwid(l.wwid)} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <ClusterLunDialog
        lun={openLun}
        onClose={() => setOpenWwid(null)}
        canModify={access.sysModify}
        canEdit={access.sysModify && access.sysAudit}
        onEntry={(mode) => {
          setOpenWwid(null)
          setEntry(mode)
        }}
        onPaths={(lun) => {
          setOpenWwid(null)
          setPaths({ wwid: lun.wwid, name: lun.name, nvme: truthy(lun.native) })
        }}
      />
      {entry && <MultipathEntryDialog open={!!entry} onOpenChange={(o) => !o && setEntry(null)} mode={entry} />}
      <OverridesDialog open={overrides} onOpenChange={setOverrides} canWrite={access.sysModify} />
      <LunStateDialog target={paths} onClose={() => setPaths(null)} />
    </div>
  )
}

function NodeRow({ row: n, showOtherMaps }: { row: SanNodeRow; showOtherMaps: boolean }) {
  const messages = [n.error, n['apply-error']].filter(Boolean)
  return (
    <Link
      to={nodePath(n.node, 'san')}
      className="group flex min-h-14 items-start gap-3 px-4 py-2.5 outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] paper:hover:bg-secondary/50"
      aria-label={`${n.node} 的 SAN`}
    >
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex flex-wrap items-center gap-x-3">
          <span className="text-sm font-medium">{n.node}</span>
          <span className="text-xs">
            <span className="text-muted-foreground">多路径设置 </span>
            <StateBadge label={stateLabel(n.state)} className="align-middle" />
          </span>
          {showOtherMaps && n['other-maps'] && (
            <span className="text-xs text-muted-foreground" title="LUN 列表没有列出的映射，它们仍可能在使用中，例如被存储插件使用。">
              其他映射 {n['other-maps']}
            </span>
          )}
          {n.time && <span className="text-xs text-muted-foreground">报告于 {formatDateTime(n.time)}</span>}
        </div>
        {messages.map((m) => (
          <div key={m} className="text-xs break-words text-warning-strong">
            {m}
          </div>
        ))}
        <div className="grid gap-x-4 text-xs sm:grid-cols-2">
          <span className="min-w-0 break-all">
            <span className="text-muted-foreground">iSCSI </span>
            {n.iscsiMissing ? <span className="text-muted-foreground">未安装 open-iscsi</span> : <span className="font-mono">{n['iscsi-initiator-name'] || '—'}</span>}
          </span>
          <span className="min-w-0 break-all">
            <span className="text-muted-foreground">NQN </span>
            <span className="font-mono">{n['nvme-host-nqn'] || '—'}</span>
          </span>
        </div>
      </div>
      <ChevronRight className="mt-1 size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  )
}

function StateGroups({ lun }: { lun: SanClusterLun }) {
  const groups = lunStateGroups(lun)
  if (!groups.length) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {groups.map((g) => (
        <span key={`${g.text}-${g.nodes?.join()}`} className="inline-flex items-center gap-1">
          <StateBadge label={g} />
          {g.nodes && <span className="text-muted-foreground">（{g.nodes.join(', ')}）</span>}
        </span>
      ))}
    </span>
  )
}

const LUN_COLS = 'lg:grid-cols-[minmax(10rem,1.5fr)_minmax(9rem,1.3fr)_minmax(7rem,1fr)_minmax(6rem,0.8fr)_5.5rem_1rem]'

function LunRow({ lun, onOpen }: { lun: SanClusterLun; onOpen: () => void }) {
  const kind = clusterLunMultipathKind(lun)
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'group grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] paper:hover:bg-secondary/50 lg:gap-3',
        LUN_COLS,
      )}
    >
      <div className="min-w-0">
        <div className="truncate font-mono text-[13px] font-medium">{lunDisplayName(lun)}</div>
        <div className="grid gap-0.5 text-xs lg:hidden">
          <StateGroups lun={lun} />
          <span className="text-muted-foreground">
            {multipathText(kind, lun['multipath-storage'])}
            {lun['used-by-storage'] && ` · ${lun['used-by-storage']}`}
          </span>
        </div>
      </div>
      <span className="hidden text-xs lg:block">
        <StateGroups lun={lun} />
      </span>
      <span className="hidden truncate text-xs text-muted-foreground lg:block">{multipathText(kind, lun['multipath-storage'])}</span>
      <span className="hidden truncate text-xs lg:block">{lun['used-by-storage'] ?? ''}</span>
      <span className="justify-self-end text-xs text-muted-foreground tabular lg:text-[13px] lg:text-foreground">{formatBytes(lun.size)}</span>
      <ChevronRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
    </button>
  )
}

function ClusterLunDialog({
  lun,
  onClose,
  canModify,
  canEdit,
  onEntry,
  onPaths,
}: {
  lun: SanClusterLun | null
  onClose: () => void
  canModify: boolean
  canEdit: boolean
  onEntry: (mode: EntryDialogMode) => void
  onPaths: (lun: SanClusterLun) => void
}) {
  const qc = useQueryClient()
  const [last, setLast] = useState<SanClusterLun | null>(null)
  if (lun && lun !== last) setLast(lun)
  const shown = lun ?? last
  const [removing, setRemoving] = useState<SanClusterLun | null>(null)
  const explicit = shown ? truthy(shown.explicit) : false
  const native = shown ? truthy(shown.native) : false
  const kind = shown ? clusterLunMultipathKind(shown) : 'unmanaged'

  return (
    <>
      <ResponsiveDialog
        open={!!lun}
        onOpenChange={(o) => !o && onClose()}
        title={shown ? lunDisplayName(shown) : ''}
        description={native ? 'NVMe 命名空间' : 'SAN LUN'}
        size="lg"
        footer={
          shown && (
            <>
              <Button variant="outline" onClick={() => onPaths(shown)} className="pointer-coarse:h-11">
                <Route /> 各节点路径
              </Button>
              {canModify && !explicit && !native && (
                <Button variant="outline" onClick={() => onEntry({ kind: 'create', wwid: shown.wwid })} className="pointer-coarse:h-11">
                  <Plus /> 添加条目
                </Button>
              )}
              {canEdit && explicit && (
                <Button variant="outline" onClick={() => onEntry({ kind: 'edit', wwid: shown.wwid })} className="pointer-coarse:h-11">
                  <Pencil /> 编辑条目
                </Button>
              )}
              {canModify && explicit && (
                <Button
                  variant="destructive"
                  onClick={() => {
                    setRemoving(shown)
                    onClose()
                  }}
                  className="pointer-coarse:h-11"
                >
                  <Trash2 /> 删除条目
                </Button>
              )}
            </>
          )
        }
      >
        {shown && (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Fact label="多路径">
                <span title={MULTIPATH_COLUMN_HINT}>{multipathText(kind, shown['multipath-storage'])}</span>
              </Fact>
              <Fact label="使用者">{shown['used-by-storage'] || '—'}</Fact>
              <Fact label="大小">{formatBytes(shown.size)}</Fact>
              <Fact label="WWID" mono className="col-span-2 sm:col-span-3">
                <span className="select-all">{shown.wwid}</span>
              </Fact>
            </div>
            <section aria-label="各节点状态" className="grid gap-2">
              <h3 className="text-sm font-medium">各节点状态</h3>
              {lunNodeLines(shown).length === 0 ? (
                <p className="text-sm text-muted-foreground">还没有节点报告。</p>
              ) : (
                <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset">
                  {lunNodeLines(shown).map((line) => (
                    <li key={line.node} className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm">
                      <span className="min-w-0 flex-1 truncate">{line.node}</span>
                      <span className="grid justify-items-end">
                        <StateBadge label={line.label} />
                        {line.detail && <span className="text-[11px] text-muted-foreground">{line.detail}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </ResponsiveDialog>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`删除 ${removing ? lunDisplayName(removing) : ''} 的多路径条目？`}
        description="已有的多路径映射不会被移除，节点的允许列表也保持不变。"
        confirmLabel="删除"
        destructive
        onConfirm={async () => {
          if (!removing) return
          await removeMultipathEntry(removing.wwid)
          toast.success('已删除多路径条目')
          await qc.invalidateQueries({ queryKey: sanKeys.status() })
        }}
      />
    </>
  )
}
