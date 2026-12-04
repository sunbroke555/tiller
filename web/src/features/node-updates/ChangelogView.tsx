import { useState, type ReactNode } from 'react'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'

import type { AptChangelogEntry, AptChangelogGroup } from '@/api/node-updates'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  URGENT,
  entryMaintainer,
  isProxmoxEntry,
  linkifyChangelog,
  parseChangelogChanges,
  parseRunning,
  versionsText,
  type ChangelogNode,
} from './history'

function Linked({ text, proxmox }: { text: string; proxmox: boolean }) {
  return (
    <>
      {linkifyChangelog(text, proxmox).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="text-brand-strong underline underline-offset-2 paper:text-foreground">
            {p.text}
          </a>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

function Nodes({ nodes, proxmox }: { nodes: ChangelogNode[]; proxmox: boolean }) {
  const out: ReactNode[] = []
  let items: ChangelogNode[] = []
  const flush = (key: number) => {
    if (!items.length) return
    out.push(
      <ul key={`ul-${key}`} className="ml-4 list-disc space-y-0.5 marker:text-faint">
        {items.map((n, i) =>
          n.kind === 'item' ? (
            <li key={i}>
              <Linked text={n.text} proxmox={proxmox} />
              {n.children.length > 0 && <Nodes nodes={n.children} proxmox={proxmox} />}
            </li>
          ) : null,
        )}
      </ul>,
    )
    items = []
  }
  nodes.forEach((n, i) => {
    if (n.kind === 'item') {
      items.push(n)
      return
    }
    flush(i)
    out.push(
      n.kind === 'author' ? (
        <div key={i} className="mt-1 text-xs font-medium text-muted-foreground">
          {n.name}
        </div>
      ) : (
        <div key={i} className="font-mono text-xs whitespace-pre-wrap">
          <Linked text={n.text} proxmox={proxmox} />
        </div>
      ),
    )
  })
  flush(nodes.length)
  return <>{out}</>
}

/** Debian changelog entries, newest first: version, distribution, urgency, maintainer, date, changes. */
export function ChangelogEntries({ entries }: { entries: readonly AptChangelogEntry[] }) {
  return (
    <div className="grid gap-4">
      {entries.map((e, i) => {
        const { name, email } = entryMaintainer(e)
        const urgency = e.urgency?.toLowerCase()
        const date = e.date ? new Date(e.date) : undefined
        const proxmox = isProxmoxEntry(e)
        let changes: ReactNode
        try {
          changes = <Nodes nodes={parseChangelogChanges(e.changes)} proxmox={proxmox} />
        } catch {
          changes = <pre className="font-mono text-xs whitespace-pre-wrap">{e.changes}</pre>
        }
        return (
          <article key={`${e.version}-${i}`} className="grid gap-1.5 text-sm">
            <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="font-mono text-[13px] font-medium">{e.version}</span>
              {e.distributions
                .split(/\s+/)
                .filter(Boolean)
                .map((d) => (
                  <span key={d} className="rounded bg-secondary px-1.5 text-[10px] leading-4 text-secondary-foreground">
                    {d}
                  </span>
                ))}
              {urgency && URGENT.includes(urgency) && (
                <span className="rounded bg-destructive/12 px-1.5 text-[10px] leading-4 text-destructive">紧急程度 {urgency}</span>
              )}
              <span className="text-xs text-muted-foreground" title={email}>
                {[name, date && !Number.isNaN(date.getTime()) ? date.toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' }) : e.date]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </header>
            <div className="grid gap-1 leading-relaxed">{changes}</div>
          </article>
        )
      })}
    </div>
  )
}

/**
 * Changelog groups per source package (transaction-changelogs and
 * update-changelogs): collapsed rows with versions and entry count,
 * entries rendered when opened.
 */
export function ChangelogGroups({ groups, emptyEntriesText }: { groups: readonly AptChangelogGroup[]; emptyEntriesText: string }) {
  const [open, setOpen] = useState<Set<number>>(() => new Set())
  if (groups.length === 0) return <p className="text-sm text-muted-foreground">没有带变更日志的软件包变更。</p>
  const toggle = (i: number) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => setOpen(new Set(groups.map((_, i) => i)))}>
          <ChevronsUpDown /> 全部展开
        </Button>
        <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => setOpen(new Set())}>
          <ChevronsDownUp /> 全部收起
        </Button>
      </div>
      <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset" aria-label="变更日志">
        {groups.map((g, i) => {
          const name = g.source ?? g.packages[0]?.package ?? '?'
          const transitions = [...new Set(g.packages.map(versionsText))].join(' / ')
          const others = [...new Set(g.packages.map((c) => c.package).filter((p) => p !== name))].join('、')
          const meta = g.error ? g.error : !g.source ? '没有安装变更日志' : `${g.entries.length} 条`
          const isOpen = open.has(i)
          return (
            <li key={`${name}-${i}`}>
              <button
                type="button"
                onClick={() => toggle(i)}
                aria-expanded={isOpen}
                className="flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-foreground/[0.03]"
              >
                <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-[13px] font-medium">{name}</span>
                    <span className="font-mono text-muted-foreground">{transitions}</span>
                  </span>
                  {others && <span className="block truncate text-[11px] text-muted-foreground">{others}</span>}
                </span>
                <span className={cn('max-w-[40%] shrink-0 truncate', g.error ? 'text-destructive' : 'text-muted-foreground')} title={meta}>
                  {meta}
                </span>
              </button>
              {isOpen && (
                <div className="border-t border-border/40 px-3 py-3 pl-8">
                  {g.error ? (
                    <p className="text-sm text-destructive">{g.error}</p>
                  ) : !g.source ? null : g.entries.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{emptyEntriesText}</p>
                  ) : (
                    <>
                      {parseRunning(g['unlisted-version']) && (
                        <p className="mb-2 text-xs text-muted-foreground">变更日志里没有这个版本，只显示最新的一条。</p>
                      )}
                      <ChangelogEntries entries={g.entries} />
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
