import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Wrench } from 'lucide-react'

import { haKeys, setNodeMaintenance, useHaManagerStatus, useHaStatus } from '@/api/ha'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { runTask } from '@/components/tasks/tracker'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'

import { ARMED_LABEL, maintenanceChoice, maintenanceError, parseHaStatus } from './logic'
import { Chip, Notice } from './ui'

/**
 * Enable or disable the HA maintenance mode of a node (PUT
 * /nodes/{node}/maintenance, pve-manager 9.2.33+). Shows whether maintenance
 * is requested and whether the request still waits for the CRM
 * (pve-ha-manager 5.2.7+), and the CLI's reasons when it is refused.
 */
export function MaintenanceDialog({ node, open, onOpenChange }: { node: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const status = useHaStatus()
  const manager = useHaManagerStatus()
  const overview = useMemo(() => parseHaStatus(status.data ?? [], manager.data), [status.data, manager.data])
  const lrm = overview.lrms.find((l) => l.node === node)
  const [busy, setBusy] = useState<'enable' | 'disable' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setError(null)
  }
  const choice = maintenanceChoice(status.isPending ? undefined : lrm, overview.armed, busy !== null)
  const disarmed = overview.armed === 'disarming' || overview.armed === 'disarmed'

  const request = async (mode: 'enable' | 'disable') => {
    setBusy(mode)
    setError(null)
    try {
      await runTask(setNodeMaintenance(node, mode), {
        title: `${mode === 'enable' ? '进入' : '结束'} ${node} 的维护模式`,
        syncSuccessMessage: `已请求${mode === 'enable' ? '进入' : '结束'} ${node} 的维护模式`,
        invalidate: [],
      })
      // A status read that starts after the request tells whether the CRM still has it queued.
      await qc.refetchQueries({ queryKey: haKeys.all() })
    } catch (e) {
      setError(maintenanceError(errorMessage(e)))
    } finally {
      setBusy(null)
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => busy === null && onOpenChange(o)}
      dismissible={busy === null}
      title={`${node} 的 HA 维护模式`}
      description="维护模式下 HA 把这个节点上的资源迁到其他节点，并且不再把资源放到这里，直到结束维护。"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy !== null}>
            关闭
          </Button>
          {lrm?.maintenanceRequested ?? lrm?.maintenance ? (
            <Button onClick={() => void request('disable')} disabled={!!choice.disable || busy !== null} title={choice.disable ?? undefined}>
              {busy === 'disable' ? <Loader2 className="animate-spin" /> : <Check />}
              结束维护
            </Button>
          ) : (
            <Button onClick={() => void request('enable')} disabled={!!choice.enable || busy !== null} title={choice.enable ?? undefined}>
              {busy === 'enable' ? <Loader2 className="animate-spin" /> : <Wrench />}
              进入维护
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-3 text-sm">
        {status.isPending ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> 正在读取 HA 状态…
          </div>
        ) : status.isError ? (
          <Notice tone="error">无法读取 HA 状态：{errorMessage(status.error)}</Notice>
        ) : !lrm ? (
          <Notice>这个节点还没有被 HA 跟踪：集群里没有 HA 资源时不需要维护模式。</Notice>
        ) : (
          <dl className="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-2" data-testid="ha-maintenance-state">
            <dt className="text-muted-foreground">LRM</dt>
            <dd>
              <Chip tone={lrm.tone}>{lrm.label}</Chip>
            </dd>
            <dt className="text-muted-foreground">维护请求</dt>
            <dd>
              {lrm.maintenanceRequested === undefined ? (lrm.maintenance ? '已进入维护' : '无') : lrm.maintenanceRequested ? '已请求' : '未请求'}
              {lrm.maintenanceQueued && (
                <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" aria-hidden /> 等待 CRM 处理
                </span>
              )}
            </dd>
            <dt className="text-muted-foreground">HA</dt>
            <dd>
              <Chip tone={ARMED_LABEL[overview.armed].tone}>{ARMED_LABEL[overview.armed].label}</Chip>
            </dd>
          </dl>
        )}
        {lrm && (lrm.maintenanceRequested ?? lrm.maintenance) && disarmed && (
          <p className="text-xs text-muted-foreground">结束维护后，HA 重新启用时会把资源迁回 {node}。</p>
        )}
        {lrm && choice.enable && !(lrm.maintenanceRequested ?? lrm.maintenance) && <p className="text-xs text-muted-foreground">{choice.enable}</p>}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ResponsiveDialog>
  )
}
