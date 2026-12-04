import { useMemo, useState } from 'react'
import { ChevronRight, Loader2, Search } from 'lucide-react'

import { STORAGE_TYPES, type StoragePluginMetadata } from '@/api/storage-config'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Input } from '@/components/ui/input'

import { STORAGE_TYPE_INFO, TYPE_GROUP_LABEL, type TypeGroup } from './model'
import { pluginLabel } from './plugin-model'
import { TypeIcon } from './TypeIcon'

const GROUPS: TypeGroup[] = ['local', 'network', 'san', 'backup']
const NONE: ReadonlySet<string> = new Set()
const NO_PLUGINS: readonly StoragePluginMetadata[] = []

export interface TypeEntry {
  type: string
  label: string
  description: string
  group: TypeGroup | 'custom'
  keywords: string
}

/** Entries of the picker: built-in types (minus hidden ones), then third-party plugins. */
export function typeEntries(hidden: ReadonlySet<string>, plugins: readonly StoragePluginMetadata[]): TypeEntry[] {
  const builtin = STORAGE_TYPES.filter((t) => !hidden.has(t)).map((t) => {
    const info = STORAGE_TYPE_INFO[t]
    return { type: t, label: info.label, description: info.description, group: info.group, keywords: info.keywords ?? '' }
  })
  const custom = plugins
    .filter((p) => p.origin === 'custom' && !(STORAGE_TYPES as readonly string[]).includes(p.type))
    .map((p) => ({ type: p.type, label: pluginLabel(p, p.type), description: '第三方存储插件', group: 'custom' as const, keywords: '' }))
    .sort((a, b) => a.label.localeCompare(b.label))
  return [...builtin, ...custom]
}

/** Case-insensitive match on every word of the query (type, name, description, keywords). */
export function matchEntry(e: TypeEntry, query: string): boolean {
  const hay = `${e.type} ${e.label} ${e.description} ${e.keywords}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w))
}

/** "添加存储": pick the storage type, grouped and searchable. */
export function TypePickerDialog({
  open,
  onOpenChange,
  onPick,
  hidden = NONE,
  plugins = NO_PLUGINS,
  pluginsLoading = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (type: string) => void
  /** Built-in types the PVE version cannot add (e.g. nvmeof before 9.2.38). */
  hidden?: ReadonlySet<string>
  /** Installed plugins (third-party ones are listed under "自定义插件"). */
  plugins?: readonly StoragePluginMetadata[]
  pluginsLoading?: boolean
}) {
  const [query, setQuery] = useState('')
  const entries = useMemo(() => typeEntries(hidden, plugins), [hidden, plugins])
  const shown = entries.filter((e) => matchEntry(e, query))
  const groups: (TypeGroup | 'custom')[] = [...GROUPS, 'custom']
  const first = shown[0]

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} size="lg" title="添加存储" description="选择存储类型">
      <div className="grid gap-5 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter takes the first match.
              if (e.key === 'Enter' && first) {
                e.preventDefault()
                onPick(first.type)
              }
            }}
            placeholder="搜索类型，例如 nfs、ceph、lun"
            aria-label="搜索存储类型"
            className="pl-9 pointer-coarse:h-11"
          />
        </div>
        {shown.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">没有匹配的存储类型</p>}
        {groups.map((g) => {
          const list = shown.filter((e) => e.group === g)
          if (!list.length && !(g === 'custom' && pluginsLoading && !query)) return null
          const label = g === 'custom' ? '自定义插件' : TYPE_GROUP_LABEL[g]
          return (
            <section key={g} aria-label={label} className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
              {!list.length ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  正在读取已安装的插件…
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {list.map((e) => (
                    <button
                      key={e.type}
                      type="button"
                      onClick={() => onPick(e.type)}
                      className="flex min-h-14 items-center gap-3 rounded-xl border border-border/70 px-3 py-2.5 text-left transition-colors hover:border-brand/40 hover:bg-accent paper:hover:border-primary/40"
                    >
                      <TypeIcon type={e.type} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">{e.label}</span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">{e.description}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                    </button>
                  ))}
                </div>
              )}
            </section>
          )
        })}
      </div>
    </ResponsiveDialog>
  )
}
