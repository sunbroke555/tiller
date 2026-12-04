// Node → SAN → NVMe-oF (PVE.node.NVMeOFControllerList): the host NQN and
// the fabric controllers; a controller can be disconnected, which PVE
// refuses (the task fails) if a namespace in use would lose its last path.

import { useMemo, useState } from 'react'
import { Search, Unlink } from 'lucide-react'
import { toast } from 'sonner'

import { disconnectNvmeofController, sanKeys, useNvmeofControllers, useNvmeofStatus, type NvmeofController } from '@/api/san'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { GlassCard } from '@/components/GlassCard'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { runTask } from '@/components/tasks/tracker'
import { Button } from '@/components/ui/button'

import { controllerTransportLabel, stateLabel, truthy } from './model'
import { CopyButton, Notice, RefreshButton, StateBadge, useSanAccess } from './ui'

export function NodeNvmeofView({ node }: { node: string }) {
  const access = useSanAccess()
  const status = useNvmeofStatus(node)
  // the controllers come from sysfs, which needs neither nvme-cli nor a host identity
  const controllers = useNvmeofControllers(node, !!status.data)
  const supported = status.data ? truthy(status.data.supported) : false
  const warning = status.data ? (supported ? status.data.error : '这个节点没有安装 nvme-cli。') : undefined
  const rows = useMemo(
    () => [...(controllers.data ?? [])].sort((a, b) => a.subsysnqn.localeCompare(b.subsysnqn) || a.portal.localeCompare(b.portal)),
    [controllers.data],
  )
  const [disconnect, setDisconnect] = useState<NvmeofController | null>(null)
  const hostNqn = status.data?.['host-nqn'] ?? ''
  const refresh = () => {
    void status.refetch()
    void controllers.refetch()
  }

  return (
    <div className="grid gap-2">
      <div className="flex min-h-11 items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-medium">
          NVMe over Fabrics 控制器{controllers.data && <span className="ml-1.5 text-muted-foreground tabular">{controllers.data.length}</span>}
        </h2>
        <RefreshButton onClick={refresh} busy={status.isFetching || controllers.isFetching} />
      </div>
      <GlassCard className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">主机 NQN（Host NQN）</div>
          <div className="font-mono text-[13px] break-all select-all">{status.isPending ? '…' : hostNqn || '—'}</div>
        </div>
        <CopyButton text={hostNqn} label="复制主机 NQN" />
      </GlassCard>
      {warning && <Notice tone="warn">{warning}</Notice>}
      {status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : (
        <GlassCard flush className="overflow-hidden">
          {status.isPending || controllers.isPending ? (
            <LoadingRows rows={3} className="p-3" />
          ) : controllers.isError ? (
            <ErrorState error={controllers.error} onRetry={() => void controllers.refetch()} compact />
          ) : rows.length === 0 ? (
            <EmptyState icon={Search} title="没有 NVMe over Fabrics 控制器" />
          ) : (
            <ul className="divide-y divide-border/60" aria-label="控制器">
              {rows.map((c) => (
                <li key={c.controller} className="flex min-h-14 items-center gap-3 px-(--card-p) py-(--row-py)">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-mono text-[13px] font-medium">{c.controller}</span>
                      <span className="font-mono text-xs text-muted-foreground">{c.portal}</span>
                      <StateBadge label={stateLabel(c.state)} className="text-xs" />
                    </div>
                    <div className="truncate font-mono text-xs text-muted-foreground" title={c.subsysnqn}>
                      {c.subsysnqn}
                    </div>
                    <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>{controllerTransportLabel(c.transport)}</span>
                      <span title="子系统中使用 NVMe 原生多路径的命名空间">命名空间 {c.namespaces}</span>
                      {c['used-by-storage'] && <span>存储 {c['used-by-storage']}</span>}
                    </div>
                  </div>
                  {access.sysModify && supported && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setDisconnect(c)}
                      aria-label={`断开 ${c.controller}`}
                      title="断开"
                      className="shrink-0 text-muted-foreground hover:text-destructive pointer-coarse:size-11"
                    >
                      <Unlink />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </GlassCard>
      )}
      <ConfirmDialog
        open={!!disconnect}
        onOpenChange={(o) => !o && setDisconnect(null)}
        title={`断开控制器 ${disconnect?.controller ?? ''}？`}
        description={
          <>
            断开它与门户 <span className="font-mono">{disconnect?.portal}</span> 的连接。仍然列出这个门户的存储会重新连接。如果某个在用的命名空间会因此失去最后一条可用路径，PVE 会拒绝断开。
          </>
        }
        confirmLabel="断开"
        destructive
        onConfirm={() => {
          if (!disconnect) return
          return runTask(disconnectNvmeofController(node, disconnect), {
            title: `断开 NVMe 控制器 ${disconnect.controller}`,
            node,
            invalidate: [sanKeys.node(node), sanKeys.status()],
            // refused when a namespace in use would lose its last usable path
            onError: (outcome) => toast.error(`未能断开 ${disconnect.controller}：${outcome.exitstatus ?? '任务失败'}`),
          })
        }}
      />
    </div>
  )
}
