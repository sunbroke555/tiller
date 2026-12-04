// Node → SAN → iSCSI (PVE.node.ISCSITargetTree): the initiator name, and the
// targets with their portals (sessions) and the LUN devices of each session.

import { useMemo, useState } from 'react'
import { HardDrive, Search, Target } from 'lucide-react'

import { useIscsiStatus, useIscsiTargets } from '@/api/san'
import { EmptyState } from '@/components/EmptyState'
import { GlassCard } from '@/components/GlassCard'
import { ErrorState, LoadingRows } from '@/components/QueryState'

import { groupIscsiSessions, stateLabel, truthy } from './model'
import { CopyButton, Notice, RefreshButton, SearchInput, StateBadge } from './ui'

export function NodeIscsiView({ node }: { node: string }) {
  const status = useIscsiStatus(node)
  const supported = status.data ? truthy(status.data.supported) : undefined
  const targets = useIscsiTargets(node, supported === true)
  const [query, setQuery] = useState('')
  const groups = useMemo(() => groupIscsiSessions(targets.data ?? [], query), [targets.data, query])
  // a name left over from a removed but not purged open-iscsi is of no use
  const initiator = supported ? (status.data?.['initiator-name'] ?? '') : ''
  const refresh = () => {
    void status.refetch()
    if (supported) void targets.refetch()
  }

  return (
    <div className="grid gap-2">
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-medium">iSCSI</h2>
        <SearchInput value={query} onChange={setQuery} placeholder="Target、门户、存储" className="w-full sm:w-64" />
        <RefreshButton onClick={refresh} busy={status.isFetching || targets.isFetching} />
      </div>
      <GlassCard className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">发起端名称（Initiator Name）</div>
          <div className="font-mono text-[13px] break-all select-all">{status.isPending ? '…' : initiator || '—'}</div>
          {status.data?.['initiator-alias'] && supported && <div className="text-xs text-muted-foreground">别名 {status.data['initiator-alias']}</div>}
        </div>
        <CopyButton text={initiator} label="复制发起端名称" />
      </GlassCard>
      {status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : supported === false ? (
        <Notice tone="warn">这个节点没有安装 open-iscsi。</Notice>
      ) : (
        <GlassCard flush className="overflow-hidden">
          {status.isPending || targets.isPending ? (
            <LoadingRows rows={3} className="p-3" />
          ) : targets.isError ? (
            <ErrorState error={targets.error} onRetry={() => void targets.refetch()} compact />
          ) : groups.length === 0 ? (
            <EmptyState icon={Search} title={query ? '没有匹配的 target' : '没有找到 iSCSI target'} />
          ) : (
            <ul className="divide-y divide-border/60" aria-label="iSCSI target">
              {groups.map((g) => (
                <li key={g.target} className="px-(--card-p) py-3">
                  <div className="flex items-center gap-2">
                    <Target className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 font-mono text-[13px] font-medium break-all">{g.target}</span>
                  </div>
                  <ul className="mt-2 grid gap-2 pl-6">
                    {g.sessions.map((s) => (
                      <li key={s.portal} className="rounded-xl bg-foreground/[0.03] px-3 py-2 ring-1 ring-border/60 ring-inset paper:bg-secondary/50">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                          <span className="font-mono text-[13px]">{s.portal}</span>
                          <StateBadge label={stateLabel(s.state)} title={s['kernel-state']} />
                          {s['session-id'] !== undefined && <span className="text-xs text-muted-foreground">会话 {s['session-id']}</span>}
                          {s['used-by-storage'] && <span className="text-xs text-muted-foreground">存储 {s['used-by-storage']}</span>}
                        </div>
                        {s.devices.length > 0 && (
                          <ul className="mt-1.5 grid gap-1">
                            {s.devices.map((d) => (
                              <li key={d.devpath} className="flex items-center gap-2 text-xs">
                                <HardDrive className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                                <span className="font-mono">{d.devpath}</span>
                                <span className="text-muted-foreground">LUN {d.lun}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </GlassCard>
      )}
    </div>
  )
}
