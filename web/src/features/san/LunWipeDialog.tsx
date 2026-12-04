// Wipe a SAN LUN no storage uses (PVE.window.SANLunWipe): the checks before
// the wipe only see this cluster's storages and this node's users, so the
// user confirms that no other host (and, with a third-party storage plugin
// configured, no plugin) uses it, and types the LUN's ID.

import { useEffect, useId, useState } from 'react'

import { wipeDisk } from '@/api/node-disks'
import { sanKeys, useSanStorages, type SanLun } from '@/api/san'
import { FormDialog } from '@/components/form'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { runTask } from '@/components/tasks/tracker'
import { formatBytes } from '@/lib/format'

import { hasExternalPluginStorage, lunDisplayName, usageText, wipeConfirmText } from './model'
import { CopyButton, Fact, Notice } from './ui'

export function LunWipeDialog({ node, lun, onClose }: { node: string; lun: SanLun | null; onClose: () => void }) {
  const open = !!lun
  // GET /storage also lists disabled storages, which the resource list leaves out
  const storages = useSanStorages(open)
  const external = hasExternalPluginStorage(storages.data)
  const [confirmed, setConfirmed] = useState(false)
  const [typed, setTyped] = useState('')
  const checkId = useId()
  const inputId = useId()

  useEffect(() => {
    setConfirmed(false)
    setTyped('')
  }, [lun?.wwid])
  // a plugin storage showing up later must be confirmed again
  useEffect(() => setConfirmed(false), [external])

  if (!lun) return null
  const nvme = lun.multipath === 'native'
  const name = lunDisplayName(lun)
  const what = nvme ? '命名空间' : 'LUN'

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`擦除${what}`}
      destructive
      submitLabel="擦除"
      submitDisabled={!confirmed || typed.trim() !== name || !lun['by-id']}
      onSubmit={() =>
        runTask(wipeDisk(node, lun['by-id']!), {
          title: `擦除${what} ${name}`,
          node,
          invalidate: [sanKeys.luns(node), sanKeys.status()],
        })
      }
    >
      <div className="grid gap-4">
        <Notice tone="err">
          用节点 {node} 擦除{what} <span className="font-mono break-all">{name}</span>？{what}上的所有数据都会丢失，对所有访问它的主机都是如此！
        </Notice>
        <div className="grid grid-cols-2 gap-2">
          <Fact label="使用者">{usageText(lun)}</Fact>
          <Fact label="大小">{formatBytes(lun.size)}</Fact>
        </div>
        <label htmlFor={checkId} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <Checkbox id={checkId} checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
          <span>{wipeConfirmText({ external, nvme })}</span>
        </label>
        <div className="grid gap-2">
          <label htmlFor={inputId} className="block text-sm leading-relaxed text-muted-foreground">
            请输入 ID 以确认（<span className="font-mono font-medium break-all text-foreground select-all">{name}</span>）
          </label>
          <div className="flex items-center gap-1">
            <Input
              id={inputId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="font-mono"
            />
            <CopyButton text={name} label="复制 ID" />
          </div>
          {typed && typed.trim() !== name && <p className="text-xs text-destructive">ID 不匹配。</p>}
        </div>
      </div>
    </FormDialog>
  )
}
