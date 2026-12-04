// Dialogs for storages of third-party plugins (pve-manager ≥ 9.2.29), built
// from GET /plugins/storage/plugin metadata like the official
// PVE.storage.CustomInputPanel: one field per property of the plugin, labels
// from `title`, `x-advanced` ones in the advanced section, `x-hidden` ones
// left out (unless required on creation), `multiline` strings as text areas,
// `sensitive` ones never shown (empty = unchanged) and `fixed` ones only
// settable on creation. The type is only sent on creation: plugins that
// isolate their properties do not accept it on update.

import type { Params } from '@/api/client'
import type { StorageDef, StoragePluginMetadata, StoragePluginProperty } from '@/api/storage-config'
import { parsePruneBackups, type PruneKeep } from '@/features/storage-browser/volumes'
import { configChanges, tryParsePropertyString, type ConfigValues } from '@/lib/propstring'

import { flag, list, orderContent, retentionValues, sameSet, STORAGE_ID, type FormErrors } from './model'

/** Handled by the dialog itself, never generated (official reservedFields). */
const RESERVED = new Set(['storage', 'type', 'digest', 'nodes', 'disable', 'enable', 'prune-backups', 'max-protected-backups', 'content', 'shared'])

export type PluginFieldKind = 'text' | 'textarea' | 'password' | 'integer' | 'number' | 'boolean' | 'enum'

export interface PluginField {
  name: string
  label: string
  description?: string
  kind: PluginFieldKind
  /** Required: must be filled (sensitive ones only on creation). */
  required: boolean
  optional: boolean
  /** Shown read-only (fixed property while editing). */
  readOnly: boolean
  advanced: boolean
  sensitive: boolean
  multiline: boolean
  options?: { value: string; label: string }[]
  /** Default as a text (placeholder / "默认 (x)"). */
  defaultText?: string
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
}

/** "foo_bar-baz" → "Foo Bar Baz" for properties without a title (official). */
export function fallbackLabel(name: string): string {
  return name
    .replace(/([-_]|\s)+/g, ' ')
    .replace(/\w+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
}

const isHidden = (p: StoragePluginProperty, create: boolean) => flag(p['x-hidden']) && (flag(p.optional) || !create)

function fieldOf(name: string, p: StoragePluginProperty, create: boolean): PluginField {
  const optional = flag(p.optional)
  const sensitive = flag(p.sensitive)
  const multiline = flag(p.multiline)
  const hasDefault = p.default !== undefined && p.default !== null
  let kind: PluginFieldKind
  if (p.enum?.length) kind = 'enum'
  else if (p.type === 'boolean') kind = 'boolean'
  else if (p.type === 'integer') kind = 'integer'
  else if (p.type === 'number') kind = 'number'
  else kind = multiline ? 'textarea' : 'text'
  if (sensitive && kind !== 'textarea' && kind !== 'boolean') kind = 'password'
  return {
    name,
    label: p.title || fallbackLabel(name),
    description: p.description,
    kind,
    optional,
    required: !optional && (!sensitive || create),
    readOnly: !create && flag(p.fixed),
    advanced: flag(p['x-advanced']),
    sensitive,
    multiline,
    options: p.enum?.map((v) => ({ value: String(v), label: String(v) })),
    defaultText: hasDefault ? String(p.default) : undefined,
    min: p.minimum,
    max: p.maximum,
    minLength: p.minLength,
    maxLength: p.maxLength,
  }
}

/** The generated fields: `shared` first, then the other properties in name order. */
export function pluginFields(meta: StoragePluginMetadata, create: boolean): PluginField[] {
  const schema = meta.schema
  const out: PluginField[] = []
  if (schema.shared && !isHidden(schema.shared, create)) out.push(fieldOf('shared', schema.shared, create))
  // Plain code-point sort: the same order in every language (official).
  for (const name of Object.keys(schema).sort()) {
    const p = schema[name]!
    if (RESERVED.has(name) || isHidden(p, create)) continue
    out.push(fieldOf(name, p, create))
  }
  return out
}

/** The plugin has a content selector (property present and not hidden). */
export const pluginHasContent = (meta: StoragePluginMetadata, create: boolean) =>
  !!meta.schema.content && !isHidden(meta.schema.content, create)

/** Retention applies: the plugin holds backups and knows prune-backups (official canDoBackups). */
export const pluginBackups = (meta: StoragePluginMetadata) =>
  meta.content.supported.includes('backup') && Object.hasOwn(meta.schema, 'prune-backups')

export interface PluginForm {
  storage: string
  enable: boolean
  nodes: string[]
  content: string[]
  /** Generated fields: booleans as boolean, everything else as text. */
  values: Record<string, string | boolean>
  keepAll: boolean
  keep: PruneKeep
  maxProtected: number | undefined
}

const truthy = (v: unknown) => (typeof v === 'string' ? /^(?:1|on|yes|true)$/i.test(v.trim()) : !!v)

export function initialPluginForm(meta: StoragePluginMetadata, def?: StorageDef): PluginForm {
  const create = !def
  const values: Record<string, string | boolean> = {}
  for (const f of pluginFields(meta, create)) {
    const p = meta.schema[f.name]!
    const cur = def?.[f.name]
    if (f.kind === 'boolean') values[f.name] = cur !== undefined && cur !== null ? truthy(cur) : truthy(p.default)
    // Sensitive values are never returned; empty means unchanged.
    else if (f.sensitive) values[f.name] = ''
    else if (cur !== undefined && cur !== null) values[f.name] = String(cur)
    // A required choice starts at its default (official combobox on create).
    else if (create && f.kind === 'enum' && !f.optional && f.defaultText !== undefined) values[f.name] = f.defaultText
    else values[f.name] = ''
  }
  const prune = def ? tryParsePropertyString(def['prune-backups']) : {}
  return {
    storage: def?.storage ?? '',
    enable: def ? !flag(def.disable) : true,
    nodes: list(def?.nodes),
    content: def ? list(def.content) : [...meta.content.default],
    values,
    keepAll: def ? prune['keep-all'] === '1' : true,
    keep: parsePruneBackups(def?.['prune-backups']),
    maxProtected: typeof def?.['max-protected-backups'] === 'number' ? def['max-protected-backups'] : undefined,
  }
}

export function validatePluginForm(meta: StoragePluginMetadata, f: PluginForm, create: boolean): FormErrors {
  const e: FormErrors = {}
  if (create) {
    if (!f.storage.trim()) e.storage = '请填写 ID'
    else if (!STORAGE_ID.test(f.storage.trim())) e.storage = '以字母开头、字母或数字结尾，中间可用字母、数字和 - _ .'
  }
  if (pluginHasContent(meta, create)) {
    if (!f.content.length) e.content = '至少选择一种内容'
    else if (f.content.includes('none') && f.content.length > 1) e.content = '“无”不能和其他内容同时选择'
  }
  for (const field of pluginFields(meta, create)) {
    if (field.readOnly || field.kind === 'boolean') continue
    const v = String(f.values[field.name] ?? '').trim()
    if (!v) {
      if (field.required) e[field.name] = `请填写${field.label}`
      continue
    }
    if (field.kind === 'integer' || field.kind === 'number') {
      const n = Number(v)
      if (!Number.isFinite(n) || (field.kind === 'integer' && !Number.isInteger(n))) e[field.name] = field.kind === 'integer' ? '需要整数' : '需要数字'
      else if (field.min !== undefined && n < field.min) e[field.name] = `最小为 ${field.min}`
      else if (field.max !== undefined && n > field.max) e[field.name] = `最大为 ${field.max}`
    } else if (field.minLength !== undefined && v.length < field.minLength) e[field.name] = `至少 ${field.minLength} 个字符`
    else if (field.maxLength !== undefined && v.length > field.maxLength) e[field.name] = `最多 ${field.maxLength} 个字符`
  }
  if (pluginBackups(meta) && f.maxProtected !== undefined && f.maxProtected < -1) e['max-protected-backups'] = '最小为 -1（不限）'
  return e
}

/** Non-sensitive settings as API keys (null = unset). */
export function pluginValues(meta: StoragePluginMetadata, f: PluginForm, create: boolean, before?: StorageDef): ConfigValues {
  const v: ConfigValues = {}
  const schema = meta.schema
  if (schema.nodes) {
    const nodes = f.nodes.join(',')
    v.nodes = before && sameSet(nodes, before.nodes) ? (before.nodes ?? null) : nodes || null
  }
  // The enable switch only exists when the plugin has `disable`.
  if (schema.disable) v.disable = f.enable ? null : 1
  if (pluginHasContent(meta, create) && !(!create && flag(schema.content?.fixed))) {
    const content = orderContent(f.content, meta.content.supported).join(',')
    v.content = before && sameSet(content, before.content) ? (before.content ?? null) : content || null
  }
  for (const field of pluginFields(meta, create)) {
    if (field.readOnly || field.sensitive) continue
    const raw = f.values[field.name]
    if (field.kind === 'boolean') {
      const value = raw === true
      const def = truthy(schema[field.name]!.default)
      // Optional ones at their default stay unset (official: never store the default).
      v[field.name] = field.optional && value === def ? null : value ? 1 : 0
      continue
    }
    const text = String(raw ?? '').trim()
    if (!text) v[field.name] = null
    else if (field.kind === 'integer' || field.kind === 'number') v[field.name] = Number(text)
    else v[field.name] = text
  }
  if (pluginBackups(meta)) {
    const r = retentionValues(f, before)
    v['prune-backups'] = r['prune-backups']
    if (Object.hasOwn(schema, 'max-protected-backups')) v['max-protected-backups'] = r['max-protected-backups']
  }
  return v
}

/** Typed sensitive values (empty = unchanged / unset). */
function sensitiveParams(meta: StoragePluginMetadata, f: PluginForm, create: boolean): Params {
  const out: Params = {}
  for (const field of pluginFields(meta, create)) {
    if (!field.sensitive || field.readOnly) continue
    const raw = f.values[field.name]
    if (field.kind === 'boolean') continue
    const text = String(raw ?? '')
    if (text.trim()) out[field.name] = field.multiline ? text : text.trim()
  }
  return out
}

/** POST /storage parameters. */
export function createPluginParams(meta: StoragePluginMetadata, f: PluginForm): Params {
  const params: Params = { storage: f.storage.trim(), type: meta.type }
  for (const [k, val] of Object.entries(pluginValues(meta, f, true))) {
    if (val === null || val === undefined || val === '') continue
    params[k] = typeof val === 'boolean' ? (val ? 1 : 0) : val
  }
  return { ...params, ...sensitiveParams(meta, f, true) }
}

/**
 * PUT /storage/{id} parameters: changed keys, cleared ones in `delete`, the
 * digest; never `type`. null when nothing changed.
 */
export function updatePluginParams(meta: StoragePluginMetadata, f: PluginForm, before: StorageDef): Params | null {
  const { set, delete: del } = configChanges(before as ConfigValues, pluginValues(meta, f, false, before))
  const secrets = sensitiveParams(meta, f, false)
  if (!Object.keys(set).length && !del.length && !Object.keys(secrets).length) return null
  const params: Params = { ...set, ...secrets }
  if (del.length) params.delete = del.join(',')
  if (before.digest) params.digest = before.digest
  return params
}

/** Display name of a plugin type: its display-name, else the type. */
export const pluginLabel = (meta: StoragePluginMetadata | undefined, type: string) => meta?.['display-name'] || type
