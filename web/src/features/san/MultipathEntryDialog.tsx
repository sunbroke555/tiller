// Add or edit an explicit multipath entry (PVE.dc.MultipathWwidEdit).

import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { addMultipathEntry, sanKeys, updateMultipathEntry, useMultipathEntry, useSanLuns } from '@/api/san'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { FieldInput, FormDialog, FormField, FormRow, NodeSelect, NumberInput, SelectField } from '@/components/form'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  EMPTY_ENTRY,
  entryEligible,
  entryErrors,
  entryFormFrom,
  entryParams,
  lunDisplayName,
  multipathText,
  transportLabel,
  validateWwid,
  type EntryForm,
} from './model'
import { NodeChips, Notice } from './ui'

export type EntryDialogMode = { kind: 'create'; wwid?: string | undefined; node?: string | undefined } | { kind: 'edit'; wwid: string }

type RetryChoice = '' | 'queue' | 'fail' | 'count'

const RETRY_OPTIONS: { value: Exclude<RetryChoice, ''>; label: string }[] = [
  { value: 'queue', label: '排队 I/O（queue）' },
  { value: 'fail', label: '让 I/O 失败（fail）' },
  { value: 'count', label: '重试指定次数' },
]

export function MultipathEntryDialog({
  open,
  onOpenChange,
  mode,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: EntryDialogMode
}) {
  const qc = useQueryClient()
  const create = mode.kind === 'create'
  const entry = useMultipathEntry(open && !create ? mode.wwid : null)
  const [form, setForm] = useState<EntryForm>(EMPTY_ENTRY)
  const [scanNode, setScanNode] = useState<string | undefined>(create ? mode.node : undefined)
  const [touched, setTouched] = useState(false)

  // (Re)initialise on open and once the edited entry has loaded.
  useEffect(() => {
    if (!open) return
    setTouched(false)
    if (create) {
      setForm({ ...EMPTY_ENTRY, wwid: mode.wwid ?? '' })
      setScanNode(mode.node)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open && !create && entry.data) setForm(entryFormFrom(entry.data))
  }, [open, create, entry.data])

  const luns = useSanLuns(scanNode ?? '', { enabled: open && create && !!scanNode, refetchInterval: false })
  const rows = useMemo(() => luns.data ?? [], [luns.data])
  const typed = form.wwid.trim().toLowerCase()
  const offered = useMemo(
    () =>
      rows
        .filter(entryEligible)
        .filter((r) => !typed || r.wwid.toLowerCase().includes(typed) || (r.name ?? '').toLowerCase().includes(typed))
        .sort((a, b) => a.wwid.localeCompare(b.wwid)),
    [rows, typed],
  )

  const errors = entryErrors(form)
  // re-checked once the node's LUNs load, so a WWID typed before is not added in part
  const wwidError = create ? validateWwid(form.wwid, rows) : null
  const retryChoice: RetryChoice = form.noPathRetry === '' ? '' : form.noPathRetry === 'queue' || form.noPathRetry === 'fail' ? form.noPathRetry : 'count'
  const set = (patch: Partial<EntryForm>) => {
    setTouched(true)
    setForm((f) => ({ ...f, ...patch }))
  }

  async function submit() {
    if (create) await addMultipathEntry(entryParams(form))
    else await updateMultipathEntry(mode.wwid, entryParams(form, entry.data))
    await qc.invalidateQueries({ queryKey: sanKeys.status() })
    void qc.invalidateQueries({ queryKey: sanKeys.multipath() })
  }

  const loading = !create && entry.isPending
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={create ? '添加多路径条目' : '编辑多路径条目'}
      description={create ? '所有节点（或选中的节点）把这个 LUN 加入 multipath 允许列表并建立映射。删除条目不会移除已有的映射。' : undefined}
      size="lg"
      onSubmit={submit}
      submitLabel={create ? '添加' : '保存'}
      submitDisabled={loading || entry.isError || !!wwidError || Object.keys(errors).length > 0}
      dirty={touched}
    >
      {loading ? (
        <LoadingRows rows={4} />
      ) : entry.isError ? (
        <ErrorState error={entry.error} onRetry={() => void entry.refetch()} compact />
      ) : (
        <div className="grid gap-4">
          {create ? (
            <>
              <FormField label="WWID" name="wwid" required error={touched || form.wwid ? (wwidError ?? undefined) : undefined} hint="从下面的 LUN 列表选择，或输入只有其他节点能看到的 LUN 的完整 WWID。">
                <FieldInput value={form.wwid} onChange={(e) => set({ wwid: e.target.value })} autoComplete="off" spellCheck={false} className="font-mono" maxLength={128} />
              </FormField>
              <div className="grid gap-2">
                <FormRow>
                  <FormField label="列出 LUN 的节点">
                    <NodeSelect value={scanNode} onValueChange={setScanNode} preferLocal />
                  </FormField>
                </FormRow>
                <div className="max-h-56 overflow-y-auto rounded-xl ring-1 ring-border/60 ring-inset" role="listbox" aria-label="没有多路径条目的 LUN">
                  {luns.isPending && scanNode ? (
                    <LoadingRows rows={2} className="p-3" />
                  ) : luns.isError ? (
                    <ErrorState error={luns.error} onRetry={() => void luns.refetch()} compact />
                  ) : offered.length === 0 ? (
                    <p className="px-3 py-4 text-center text-sm text-muted-foreground">没有可添加条目的 LUN</p>
                  ) : (
                    <ul className="divide-y divide-border/60">
                      {offered.map((r) => {
                        const selected = r.wwid === form.wwid.trim()
                        return (
                          <li key={r.wwid}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => set({ wwid: r.wwid })}
                              className={cn(
                                'grid min-h-12 w-full gap-0.5 px-3 py-2 text-left transition-colors hover:bg-foreground/[0.03] paper:hover:bg-secondary/50',
                                selected && 'bg-brand/10 paper:bg-secondary',
                              )}
                            >
                              <span className="truncate font-mono text-xs">{r.wwid}</span>
                              <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                                {r.name && r.name !== r.wwid && <span>{lunDisplayName(r)}</span>}
                                <span>{transportLabel(r.transport)}</span>
                                <span>{multipathText(r.multipath, r['multipath-storage'])}</span>
                                <span className="tabular">{formatBytes(r.size)}</span>
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : (
            <FormField label="WWID">
              <div className="flex min-h-10 items-center font-mono text-xs break-all select-all">{mode.wwid}</div>
            </FormField>
          )}
          <FormRow>
            <FormField label="别名" name="alias" error={errors.alias} hint="多路径映射的名称，默认使用 WWID">
              <FieldInput value={form.alias} onChange={(e) => set({ alias: e.target.value })} maxLength={64} autoComplete="off" spellCheck={false} />
            </FormField>
            <FormField label="期望路径数" name="paths-expected" error={errors['paths-expected']} hint="路径少于此数的节点把 LUN 显示为降级，即使内核已移除丢失的路径">
              <NumberInput value={form.pathsExpected} onChange={(v) => set({ pathsExpected: v ?? null })} min={1} placeholder="无" stepper />
            </FormField>
          </FormRow>
          <FormField label="节点" name="nodes" hint="不选表示所有节点都建立这个映射">
            <NodeChips value={form.nodes} onChange={(nodes) => set({ nodes })} />
          </FormField>
          <FormRow>
            <FormField label="所有路径失效时" name="no-path-retry" error={retryChoice !== 'count' ? errors['no-path-retry'] : undefined}>
              <SelectField
                value={retryChoice || undefined}
                emptyOption="默认"
                onValueChange={(v) => set({ noPathRetry: v === 'count' ? '12' : (v ?? '') })}
                options={RETRY_OPTIONS}
              />
            </FormField>
            {retryChoice === 'count' && (
              <FormField label="重试次数" error={errors['no-path-retry']}>
                <NumberInput value={Number(form.noPathRetry) || 0} onChange={(v) => set({ noPathRetry: String(v ?? 0) })} min={0} stepper />
              </FormField>
            )}
          </FormRow>
          {form.noPathRetry === 'queue' && (
            <Notice tone="warn">没有可用路径时，I/O 会一直等待路径恢复。使用这个 LUN 的客户机和进程可能挂起，例如在节点移除 LUN 之前就在阵列上删除了它。</Notice>
          )}
        </div>
      )}
    </FormDialog>
  )
}
