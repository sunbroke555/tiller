import { useState, type ReactNode } from 'react'
import { Copy, Fingerprint } from 'lucide-react'
import { toast } from 'sonner'

import type { GuestConfig } from '@/api/guest-core'
import { usePveFeature } from '@/api/pve-features'
import type { GuestType } from '@/api/types'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

import { parseGuestMeta, pendingIdentityText } from './identity'

interface GuestIdentityButtonProps {
  node: string
  type: GuestType
  /** uid from status/current or /cluster/resources (PVE 9.2.33+). */
  uid: string | undefined
  config: GuestConfig | undefined
}

/**
 * Info button in the status card header (official PVE.panel.GuestIdentityTool):
 * hovering shows the unique ID, a click/tap opens the details (unique ID with
 * copy, registration and creation time, creation QEMU version). Hidden while
 * neither the guest's node nor the cluster keeps guest identities.
 */
export function GuestIdentityButton({ node, type, uid, config }: GuestIdentityButtonProps) {
  const [open, setOpen] = useState(false)
  const nodeSupport = usePveFeature('guestIdentity', node)
  const clusterSupport = usePveFeature('guestIdentity')
  const meta = parseGuestMeta(config?.meta)
  const id = uid || meta.uid
  if (!id && nodeSupport !== 'supported' && clusterSupport !== 'supported') return null

  const label = id ? `客户机标识（${id}）` : '客户机标识'
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        className="-mr-2 size-8 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
      >
        <Fingerprint className="size-4" aria-hidden />
      </Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title="客户机标识" size="sm">
        <IdentityDetails type={type} uid={id} config={config} nodeTooOld={nodeSupport === 'unsupported'} />
      </ResponsiveDialog>
    </>
  )
}

function IdentityDetails({
  type,
  uid,
  config,
  nodeTooOld,
}: {
  type: GuestType
  uid: string | undefined
  config: GuestConfig | undefined
  nodeTooOld: boolean
}) {
  const meta = parseGuestMeta(config?.meta)
  const copy = () => {
    if (!uid) return
    void navigator.clipboard?.writeText(uid).then(
      () => toast.success('已复制唯一 ID'),
      () => toast.error('无法复制'),
    )
  }
  return (
    <dl className="grid gap-4 text-sm">
      <div className="min-w-0">
        <dt className="mb-1 text-xs text-muted-foreground">唯一 ID</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <span className={cn('min-w-0 flex-1 break-all', uid ? 'font-mono tabular' : 'text-muted-foreground/60')}>
            {uid ?? pendingIdentityText(nodeTooOld)}
          </span>
          {uid && (
            <Button type="button" variant="outline" size="sm" onClick={copy} className="shrink-0 gap-1.5 pointer-coarse:h-11">
              <Copy className="size-3.5" aria-hidden />
              复制
            </Button>
          )}
        </dd>
        <p className="mt-1.5 text-xs text-muted-foreground">
          VMID 可能被重新使用，恢复或跨集群迁移也会换 VMID；唯一 ID 用来认出同一台{type === 'qemu' ? '虚拟机' : '容器'}。
        </p>
      </div>
      {meta.registered !== undefined && (
        <Row label="注册时间" hint="客户机在本集群登记的时间（创建、恢复到新 VMID 或从其他集群迁入）。">
          {formatDateTime(meta.registered)}
        </Row>
      )}
      {meta.created !== undefined && <Row label="创建时间">{formatDateTime(meta.created)}</Row>}
      {meta.creationQemu && <Row label="创建时的 QEMU 版本">{meta.creationQemu}</Row>}
    </dl>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1 text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular">{children}</dd>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
