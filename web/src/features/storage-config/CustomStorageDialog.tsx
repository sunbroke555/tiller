// Add / edit a storage of a third-party plugin (pve-manager ≥ 9.2.29): the
// form is generated from the plugin's property schema (plugin-model.ts).

import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { isPveApiError } from '@/api/client'
import {
  createStorage,
  fetchStorageDef,
  storageConfigKeys,
  updateStorage,
  useStorageDefs,
  type StorageDef,
  type StoragePluginMetadata,
  type StorageWriteResult,
} from '@/api/storage-config'
import { FieldInput, FieldTextarea, FormDialog, FormField, FormSection, NumberInput, SelectField, SwitchField } from '@/components/form'
import { ConfigChangedContext } from '@/components/form/FormDialog'
import { runTask } from '@/components/tasks/tracker'
import { Skeleton } from '@/components/ui/skeleton'
import { useOpenSnapshot } from '@/hooks/useOpenSnapshot'

import { ChipSelect, FixedList, NodeChips, Notice } from './fields'
import { CONTENT_VALUE_LABEL, unmatchedErrorsMessage } from './model'
import {
  createPluginParams,
  initialPluginForm,
  pluginBackups,
  pluginFields,
  pluginHasContent,
  pluginLabel,
  updatePluginParams,
  validatePluginForm,
  type PluginField,
  type PluginForm,
} from './plugin-model'
import { RetentionSection } from './StorageEditDialog'

const CONTENT_LABEL: Record<string, string> = { ...CONTENT_VALUE_LABEL, none: '无' }

export function CustomStorageDialog({
  open,
  onOpenChange,
  meta,
  storageId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  meta: StoragePluginMetadata
  /** Set to edit this storage; unset to add one. */
  storageId?: string
  onSaved?: (storage: string, result: StorageWriteResult | null) => void
}) {
  const create = !storageId
  const label = pluginLabel(meta, meta.type)
  const defQuery = useQuery({
    queryKey: storageConfigKeys.one(storageId ?? ''),
    queryFn: ({ signal }) => fetchStorageDef(storageId!, signal),
    enabled: open && !create,
    staleTime: 0,
  })
  const snap = useOpenSnapshot(open, defQuery.data)
  const list = useStorageDefs({ enabled: open && !create })
  const liveDigest = list.data?.find((d) => d.storage === storageId)?.digest
  const changed = !create && !!snap?.digest && !!liveDigest && liveDigest !== snap.digest

  const [form, setForm] = useState<PluginForm | null>(null)
  const [seeded, setSeeded] = useState<unknown>(null)
  const [tried, setTried] = useState(false)
  const source: unknown = create ? meta : snap
  if (open && source && seeded !== source) {
    setSeeded(source)
    setForm(initialPluginForm(meta, create ? undefined : snap))
    setTried(false)
  } else if (!open && seeded !== null) {
    setSeeded(null)
  }
  const set = (patch: Partial<PluginForm>) => setForm((f) => (f ? { ...f, ...patch } : f))
  const errors = useMemo(() => (form ? validatePluginForm(meta, form, create) : {}), [meta, form, create])
  const err = (k: string) => (tried ? errors[k] : undefined)
  const body = useRef<HTMLDivElement>(null)

  async function save() {
    if (!form) return
    setTried(true)
    if (Object.keys(validatePluginForm(meta, form, create)).length) throw new Error('请先修正标出的问题')
    if (create) {
      const id = form.storage.trim()
      const result = await createStorage(createPluginParams(meta, form))
      await runTask(Promise.resolve(null), { title: `添加存储 ${id}`, syncSuccessMessage: `已添加存储 ${id}` })
      onSaved?.(id, result)
      return
    }
    if (!snap || !storageId) return
    const params = updatePluginParams(meta, form, snap)
    if (!params) return
    const result = await updateStorage(storageId, params)
    await runTask(Promise.resolve(null), { title: `保存存储 ${storageId}`, syncSuccessMessage: `已保存存储 ${storageId}` })
    onSaved?.(storageId, result)
  }

  async function submit() {
    try {
      await save()
    } catch (e) {
      if (isPveApiError(e) && e.errors) {
        const fields = body.current?.querySelectorAll<HTMLElement>('[data-slot=form-field][data-name]') ?? []
        const msg = unmatchedErrorsMessage(e.message, e.errors, new Set([...fields].map((el) => el.dataset.name ?? '')))
        if (msg) throw new Error(msg, { cause: e })
      }
      throw e
    }
  }

  return (
    <ConfigChangedContext value={changed}>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        size="lg"
        title={create ? `添加${label}存储` : `编辑存储 ${storageId}`}
        description={create ? `第三方存储插件 ${meta.type}` : label}
        submitLabel={create ? '添加' : '保存'}
        submitDisabled={!form}
        onSubmit={submit}
      >
        {defQuery.isError && !form ? (
          <Notice tone="error">无法读取存储配置。</Notice>
        ) : !form ? (
          <div className="grid gap-4">
            <Skeleton className="h-10 rounded-lg" />
            <Skeleton className="h-24 rounded-lg" />
          </div>
        ) : (
          <div ref={body} className="contents">
            <PluginBody meta={meta} form={form} set={set} create={create} def={snap} err={err} />
          </div>
        )}
      </FormDialog>
    </ConfigChangedContext>
  )
}

interface BodyProps {
  meta: StoragePluginMetadata
  form: PluginForm
  set: (patch: Partial<PluginForm>) => void
  create: boolean
  def: StorageDef | undefined
  err: (key: string) => string | undefined
}

function PluginBody({ meta, form, set, create, def, err }: BodyProps) {
  const fields = pluginFields(meta, create)
  const fixed = fields.filter((f) => f.readOnly)
  const editable = fields.filter((f) => !f.readOnly)
  const main = editable.filter((f) => !f.advanced)
  const advanced = editable.filter((f) => f.advanced)
  const setValue = (name: string, value: string | boolean) => set({ values: { ...form.values, [name]: value } })
  const render = (f: PluginField) => <PluginFieldInput key={f.name} field={f} value={form.values[f.name]} onChange={(v) => setValue(f.name, v)} err={err} create={create} />

  return (
    <>
      {create ? (
        <FormField label="ID" name="storage" required error={err('storage')} hint="创建后不能修改">
          <FieldInput value={form.storage} onChange={(e) => set({ storage: e.target.value })} placeholder="存储 ID" autoCapitalize="off" spellCheck={false} autoFocus />
        </FormField>
      ) : (
        def && (
          <FixedList
            rows={[
              { label: 'ID', value: def.storage },
              ...fixed.map((f) => ({
                label: f.label,
                value: f.sensitive ? '••••••' : f.kind === 'boolean' ? (form.values[f.name] ? '是' : '否') : String(def[f.name] ?? '') || '—',
              })),
            ]}
          />
        )
      )}

      {main.length > 0 && <div className="grid gap-4">{main.map(render)}</div>}

      <FormSection>
        {pluginHasContent(meta, create) && (
          <FormField label="内容" name="content" required error={err('content')}>
            <ChipSelect
              label="内容"
              value={form.content}
              onChange={(content) => set({ content })}
              disabled={!create && !!meta.schema.content?.fixed}
              options={meta.content.supported.map((c) => ({ value: c, label: CONTENT_LABEL[c] ?? c }))}
            />
          </FormField>
        )}
        {meta.schema.nodes && (
          <FormField label="节点" name="nodes" hint="不选表示所有节点都能使用这个存储。">
            <NodeChips value={form.nodes} onChange={(nodes) => set({ nodes })} />
          </FormField>
        )}
        {meta.schema.disable && (
          <SwitchField label="启用" description="禁用后节点不会激活这个存储" checked={form.enable} onCheckedChange={(enable) => set({ enable })} />
        )}
      </FormSection>

      {advanced.length > 0 && (
        <FormSection collapsible title="高级选项">
          {advanced.map(render)}
        </FormSection>
      )}

      {pluginBackups(meta) && (
        <RetentionSection form={form} set={set} err={err} maxProtected={Object.hasOwn(meta.schema, 'max-protected-backups')} />
      )}
    </>
  )
}

function PluginFieldInput({
  field: f,
  value,
  onChange,
  err,
  create,
}: {
  field: PluginField
  value: string | boolean | undefined
  onChange: (value: string | boolean) => void
  err: (key: string) => string | undefined
  create: boolean
}) {
  if (f.kind === 'boolean') {
    return (
      <div className="grid gap-1">
        <SwitchField label={f.label} description={f.description} checked={value === true} onCheckedChange={onChange} />
        {err(f.name) && <p className="text-xs text-destructive">{err(f.name)}</p>}
      </div>
    )
  }
  const text = typeof value === 'string' ? value : ''
  const sensitivePlaceholder = f.sensitive ? (create ? (f.optional ? '无' : '') : '不修改') : undefined
  let input
  if (f.kind === 'enum') {
    input = (
      <SelectField
        value={text}
        onValueChange={(v) => onChange(v ?? '')}
        emptyOption={f.optional ? `默认${f.defaultText !== undefined ? ` (${f.defaultText})` : ''}` : undefined}
        options={f.options ?? []}
      />
    )
  } else if (f.kind === 'integer' || f.kind === 'number') {
    input = (
      <NumberInput
        value={text === '' ? undefined : Number(text)}
        onChange={(n) => onChange(n === undefined ? '' : String(n))}
        min={f.min}
        max={f.max}
        decimal={f.kind === 'number'}
        placeholder={f.defaultText}
      />
    )
  } else if (f.kind === 'textarea') {
    input = (
      <FieldTextarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder={sensitivePlaceholder ?? f.defaultText}
        className="min-h-20 font-mono text-[13px]"
        spellCheck={false}
        autoCapitalize="off"
      />
    )
  } else {
    input = (
      <FieldInput
        value={text}
        onChange={(e) => onChange(e.target.value)}
        type={f.kind === 'password' ? 'password' : 'text'}
        autoComplete={f.kind === 'password' ? 'new-password' : 'off'}
        placeholder={sensitivePlaceholder ?? f.defaultText}
        autoCapitalize="off"
        spellCheck={false}
      />
    )
  }
  return (
    <FormField label={f.label} name={f.name} required={f.required} hint={f.description} error={err(f.name)}>
      {input}
    </FormField>
  )
}
