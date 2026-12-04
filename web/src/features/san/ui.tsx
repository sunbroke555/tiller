// Small building blocks of the SAN screens.

import type { ReactNode } from 'react'
import { Check, CircleAlert, CircleCheck, Copy, Info, RefreshCw, Search, TriangleAlert } from 'lucide-react'

import { usePveIdentity } from '@/api/instances'
import { usePermissions } from '@/api/permissions'
import { useClusterResources } from '@/api/queries'
import { isNode } from '@/api/types'
import { useFieldControl } from '@/components/form'
import { PVE_FEATURES, usePveFeature, type PveFeature } from '@/api/pve-features'
import { GlassCard } from '@/components/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copyText } from '@/features/node-summary/clipboard'
import { cn } from '@/lib/utils'

import type { StateLabel, Tone } from './model'

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success-strong',
  warn: 'text-warning-strong',
  err: 'text-destructive',
  unknown: 'text-muted-foreground',
  plain: 'text-foreground',
}

const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  err: 'bg-destructive',
  unknown: 'bg-muted-foreground/50',
  plain: 'bg-transparent',
}

/** Dot + label in the tone's colour ("2/2", "降级", "已连接"). */
export function StateBadge({ label, className, title }: { label: StateLabel | null; className?: string; title?: string | undefined }) {
  if (!label) return <span className={cn('text-muted-foreground', className)}>—</span>
  return (
    <span title={title || undefined} className={cn('inline-flex min-w-0 items-center gap-1.5 tabular', TONE_TEXT[label.tone], className)}>
      {label.tone !== 'plain' && <span aria-hidden className={cn('inline-block size-1.5 shrink-0 rounded-full', TONE_DOT[label.tone])} />}
      <span className="truncate">{label.text}</span>
    </span>
  )
}

function ToneIcon({ tone, className }: { tone: 'info' | 'warn' | 'err' | 'ok'; className?: string }) {
  const cls = cn('size-4 shrink-0', className)
  if (tone === 'ok') return <CircleCheck className={cn(cls, 'text-success-strong')} aria-hidden />
  if (tone === 'err') return <CircleAlert className={cn(cls, 'text-destructive')} aria-hidden />
  if (tone === 'warn') return <TriangleAlert className={cn(cls, 'text-warning-strong')} aria-hidden />
  return <Info className={cn(cls, 'text-info paper:text-foreground/60')} aria-hidden />
}

/** Tinted inline notice. */
export function Notice({ tone = 'info', children, className }: { tone?: 'info' | 'warn' | 'err' | 'ok'; children: ReactNode; className?: string }) {
  return (
    <div
      role={tone === 'err' ? 'alert' : 'note'}
      className={cn(
        'flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm leading-relaxed',
        tone === 'info' && 'border-info/25 bg-info/10 text-foreground/85 paper:border-border paper:bg-secondary/60',
        tone === 'ok' && 'border-success/25 bg-success/10 text-foreground/90',
        tone === 'warn' && 'border-warning/30 bg-warning/10 text-foreground/90',
        tone === 'err' && 'border-destructive/30 bg-destructive/10 text-destructive',
        className,
      )}
    >
      <ToneIcon tone={tone} className="mt-0.5" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  )
}

/** Card with a heading row (title, optional count and actions). */
export function Section({
  title,
  count,
  actions,
  children,
  className,
  flush,
}: {
  title: ReactNode
  count?: number | undefined
  actions?: ReactNode
  children: ReactNode
  className?: string
  flush?: boolean
}) {
  return (
    <GlassCard flush className={cn('min-w-0 overflow-hidden', className)}>
      <section aria-label={typeof title === 'string' ? title : undefined}>
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border/60 px-4 py-1.5">
          <h2 className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium">
            <span className="min-w-0 truncate">{title}</span>
            {count !== undefined && <span className="shrink-0 text-muted-foreground tabular">{count}</span>}
          </h2>
          {actions}
        </div>
        <div className={cn(!flush && 'p-4')}>{children}</div>
      </section>
    </GlassCard>
  )
}

export function RefreshButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <Button variant="ghost" size="icon" onClick={onClick} aria-label="刷新" title="刷新" className="pointer-coarse:size-11">
      <RefreshCw className={cn(busy && 'animate-spin')} />
    </Button>
  )
}

/** Icon button that copies `text` (disabled when empty). */
export function CopyButton({ text, label = '复制', success, className }: { text: string; label?: string; success?: string; className?: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled={!text}
      onClick={() => void copyText(text, success)}
      aria-label={label}
      title={label}
      className={cn('shrink-0 pointer-coarse:size-11', className)}
    >
      <Copy />
    </Button>
  )
}

export function SearchInput({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 pl-9 pointer-coarse:h-11"
      />
    </div>
  )
}

/** Small labelled value tile. */
export function Fact({ label, children, className, mono }: { label: string; children: ReactNode; className?: string; mono?: boolean }) {
  return (
    <div role="group" aria-label={label} className={cn('min-w-0 rounded-xl bg-foreground/[0.03] px-3 py-2 ring-1 ring-border/60 ring-inset paper:bg-secondary/50', className)}>
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 text-[13px] break-words', mono && 'font-mono text-xs break-all')}>{children}</div>
    </div>
  )
}

/** Multi-select of cluster nodes as toggle chips (none selected = all nodes). */
export function NodeChips({ value, onChange, label = '节点', disabled }: { value: readonly string[]; onChange: (v: string[]) => void; label?: string; disabled?: boolean }) {
  const control = useFieldControl()
  const { data } = useClusterResources({ select: (all) => all.filter(isNode).map((n) => n.node).sort() })
  const nodes = [...new Set([...(data ?? []), ...value])].sort()
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  return (
    <div role="group" aria-label={label} aria-describedby={control['aria-describedby']} id={control.id} className="flex flex-wrap gap-2">
      {nodes.map((n) => {
        const on = value.includes(n)
        return (
          <button
            key={n}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={disabled}
            onClick={() => toggle(n)}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors pointer-coarse:h-11 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
              on
                ? 'border-brand/50 bg-brand/15 text-foreground paper:border-primary/50 paper:bg-primary/10'
                : 'border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {on && <Check className="text-brand-strong paper:text-primary" aria-hidden />}
            {n}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Renders `children` unless the node / cluster runs an older pve-manager
 * without the API ("unknown" still tries: the read calls tolerate 501).
 */
export function FeatureGate({ feature, node, what, children }: { feature: PveFeature; node?: string | undefined; what: string; children: ReactNode }) {
  const support = usePveFeature(feature, node)
  if (support === 'unsupported') {
    const { pkg, min } = PVE_FEATURES[feature]
    return (
      <Notice>
        {what}需要 {pkg} {min} 或更新{node ? `（节点 ${node}）` : ''}。升级 PVE 后即可使用。
      </Notice>
    )
  }
  return <>{children}</>
}

/** What the current user may do in the SAN views (the official GuiCap checks). */
export interface SanAccess {
  /** Sys.Audit on /: read multipath entries and overrides. */
  sysAudit: boolean
  /** Sys.Modify on /: add / remove multipath entries, set overrides, disconnect NVMe controllers. */
  sysModify: boolean
  /** Datastore.Allocate on /storage: guided setup. */
  allocate: boolean
  /** Datastore.Audit or AllocateSpace on /storage. */
  storageAudit: boolean
  /** root@pam: wipe (wipedisk declares no permission). */
  isRoot: boolean
}

export function useSanAccess(): SanAccess {
  const perms = usePermissions()
  const user = usePveIdentity()
  return {
    sysAudit: perms.can({ privs: 'Sys.Audit', path: '/' }),
    sysModify: perms.can({ privs: 'Sys.Modify', path: '/' }),
    allocate: perms.can({ privs: 'Datastore.Allocate', path: '/storage' }),
    storageAudit: perms.can({ privs: ['Datastore.Audit', 'Datastore.AllocateSpace'], any: true, path: '/storage' }),
    isRoot: user === 'root@pam',
  }
}
