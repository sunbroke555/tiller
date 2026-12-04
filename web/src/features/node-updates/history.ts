// Pure logic of the APT history (pve-manager 9.2.31+): status, change
// summaries, Debian/Ceph major upgrades, filters, styled terminal output and
// Debian changelog text. Mirrors Proxmox.node.APTUtils / APTHistory and
// Proxmox.window.PackageChangelogRenderer (proxmoxlib.js 5.2.23).

import { formatDuration } from '@/lib/format'
import type { AptChangeAction, AptChangelogEntry, AptPackageChange, AptTransaction } from '@/api/node-updates'

// ------------------------------------------------------------------ status

/** Boolean or Perl 0/1, undefined kept. */
export function parseRunning(value: unknown): boolean | undefined {
  return value === undefined || value === null ? undefined : !!Number(value)
}

/**
 * ok: finished. failed: has an error. running: no end, still running.
 * interrupted: no end and not running, or not known whether it still runs
 * (`unsure` then). Same ranking as the official status filter.
 */
export type TransactionStatus = 'ok' | 'failed' | 'interrupted' | 'running'

export function transactionStatus(t: AptTransaction): { status: TransactionStatus; unsure?: boolean } {
  if (t.error) return { status: 'failed' }
  if (t['end-time'] === undefined || t['end-time'] === null) {
    const running = parseRunning(t.running)
    if (running === true) return { status: 'running' }
    return running === false ? { status: 'interrupted' } : { status: 'interrupted', unsure: true }
  }
  return { status: 'ok' }
}

export const STATUS_LABEL: Record<TransactionStatus, string> = {
  ok: '成功',
  failed: '失败',
  interrupted: '已中断',
  running: '正在运行',
}

/** Seconds the transaction took; APT logs local time, so it can be negative after a clock change. */
export function transactionDuration(t: AptTransaction): string {
  const end = t['end-time']
  if (end === undefined || end === null) return '-'
  const d = end - t['start-time']
  if (d < 0) return '未知'
  if (d < 1) return '<1 秒'
  return formatDuration(d)
}

// ------------------------------------------------------------------ changes

/** In the order APT logs them. */
export const ACTION_LABEL: Record<AptChangeAction, string> = {
  install: '安装',
  reinstall: '重装',
  upgrade: '升级',
  downgrade: '降级',
  remove: '删除',
  purge: '清除',
  disappear: '消失',
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action as AptChangeAction] ?? action
}

const RELEASE_PACKAGES = new Map([
  ['base-files', 'Debian'],
  ['ceph-base', 'Ceph'],
])

/** "Debian 12 → 13" / "Ceph 19 → 20" for changes of the major release. */
export function releaseChanges(packages: readonly AptPackageChange[] | undefined): string[] {
  const major = (v: string | undefined) => (v === undefined ? NaN : parseInt(v.replace(/^\d+:/, ''), 10))
  return (packages ?? []).flatMap((c) => {
    const name = RELEASE_PACKAGES.get(c.package)
    const from = major(c['old-version'])
    const to = major(c['new-version'])
    return name && Number.isInteger(from) && Number.isInteger(to) && from !== to ? [`${name} ${from} → ${to}`] : []
  })
}

/** "Debian 12 → 13，升级 120 个，安装 3 个" */
export function changeSummary(packages: readonly AptPackageChange[] | undefined): string {
  const counts = new Map<string, number>()
  for (const { action } of packages ?? []) counts.set(action, (counts.get(action) ?? 0) + 1)
  const known = Object.keys(ACTION_LABEL)
  const summaries = [...known, ...[...counts.keys()].filter((a) => !known.includes(a))]
    .filter((a) => counts.get(a))
    .map((a) => `${actionLabel(a)} ${counts.get(a)} 个`)
  return [...releaseChanges(packages), ...summaries].join('，')
}

export function versionsText(c: Pick<AptPackageChange, 'old-version' | 'new-version'>): string {
  const o = c['old-version']
  const n = c['new-version']
  return o && n && o !== n ? `${o} → ${n}` : (n ?? o ?? '')
}

/** Plain-text list for the clipboard ("->", `pkg:arch` for multiarch duplicates). */
export function changesAsText(changes: readonly AptPackageChange[]): string {
  const counts = new Map<string, number>()
  for (const c of changes) counts.set(c.package, (counts.get(c.package) ?? 0) + 1)
  return changes
    .map((c) => {
      const name = (counts.get(c.package) ?? 0) > 1 && c.arch ? `${c.package}:${c.arch}` : c.package
      const o = c['old-version']
      const n = c['new-version']
      const versions = o && n && o !== n ? `${o} -> ${n}` : n || o
      const line = versions ? `${name}: ${versions}` : name
      return c.action === 'upgrade' ? `${line}\n` : `${line} (${c.action})\n`
    })
    .join('')
}

/**
 * Changelog range of a package change: upgrade shows (old, new]; a downgrade
 * shows the reverted entries (new, old]; a reinstall only up to the version.
 */
export function changelogRange(c: AptPackageChange): { since?: string; to?: string } {
  const o = c['old-version']
  const n = c['new-version']
  const changed = o !== n
  const since = changed ? (c.action === 'upgrade' ? o : c.action === 'downgrade' ? n : undefined) : undefined
  return { since, to: c.action === 'downgrade' ? o : n }
}

// ----------------------------------------------------------------- filters

export type StatusFilter = 'all' | 'ok' | 'failed' | 'interrupted'

export interface HistoryFilter {
  status: StatusFilter
  majorOnly: boolean
  /** "YYYY-MM-DD" (local), inclusive. */
  since: string
  until: string
  /** Package names, separated by spaces or commas (substring match). */
  packages: string
  /** Command line, user, comment or error contains (ignoring case). */
  search: string
}

export const EMPTY_HISTORY_FILTER: HistoryFilter = { status: 'all', majorOnly: false, since: '', until: '', packages: '', search: '' }

export function packageTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
}

export function matchingChanges(packages: readonly AptPackageChange[] | undefined, terms: readonly string[]): AptPackageChange[] {
  return (packages ?? []).filter((c) => terms.some((t) => c.package.toLowerCase().includes(t)))
}

function dayStart(day: string): number | undefined {
  if (!day) return undefined
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return undefined
  return new Date(y, m - 1, d).getTime() / 1000
}

export function isFiltered(f: HistoryFilter): boolean {
  return f.status !== 'all' || f.majorOnly || !!f.since || !!f.until || packageTerms(f.packages).length > 0 || !!f.search.trim()
}

export function filterTransactions(list: readonly AptTransaction[], f: HistoryFilter): AptTransaction[] {
  const terms = packageTerms(f.packages)
  const search = f.search.trim().toLowerCase()
  const since = dayStart(f.since) ?? -Infinity
  // until includes the whole day
  const untilStart = dayStart(f.until)
  const until = untilStart === undefined ? Infinity : untilStart + 86400
  return list.filter((t) => {
    const { status } = transactionStatus(t)
    if (f.status !== 'all' && status !== f.status) return false
    if (f.majorOnly && releaseChanges(t.packages).length === 0) return false
    if (t['start-time'] < since || t['start-time'] >= until) return false
    if (terms.length && matchingChanges(t.packages, terms).length === 0) return false
    if (search && ![t['command-line'], t['requested-by'], t.comment, t.error].some((v) => v?.toLowerCase().includes(search))) return false
    return true
  })
}

/** Newest first; same-second transactions by start-index. */
export function sortTransactions(list: readonly AptTransaction[]): AptTransaction[] {
  return [...list].sort((a, b) => b['start-time'] - a['start-time'] || (b['start-index'] ?? 0) - (a['start-index'] ?? 0))
}

// -------------------------------------------------------------- terminal log

export type TermStyle = 'bold' | 'dim' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan'

const SGR: Record<string, TermStyle> = { 1: 'bold', 2: 'dim', 31: 'red', 32: 'green', 33: 'yellow', 34: 'blue', 35: 'magenta', 36: 'cyan' }

export interface TermSegment {
  text: string
  styles: TermStyle[]
}

/** Styled terminal output: each SGR escape sequence sets the complete style. */
export function parseTermLog(output: string): TermSegment[] {
  const out: TermSegment[] = []
  let styles: TermStyle[] = []
  // eslint-disable-next-line no-control-regex
  output.split(/\u001b\[([0-9;]*)m/).forEach((part, i) => {
    if (i % 2) {
      styles = part
        .split(';')
        .map((p) => SGR[p])
        .filter((s): s is TermStyle => !!s)
    } else if (part) {
      out.push({ text: part, styles })
    }
  })
  return out
}

// ---------------------------------------------------------------- changelog

export type ChangelogNode =
  | { kind: 'author'; name: string }
  | { kind: 'item'; text: string; children: ChangelogNode[] }
  | { kind: 'paragraph'; text: string }

/** Debian changelog text → bullets (nested by indent), "[ Author ]" headers and paragraphs. */
export function parseChangelogChanges(changes: string): ChangelogNode[] {
  interface Item {
    kind: 'item'
    indent: number
    text: string
    children: Mutable[]
    ended?: boolean
  }
  interface Para {
    kind: 'paragraph'
    indent: number
    parent: Container
    lines: string[]
    ended?: boolean
  }
  type Mutable = Item | Para | { kind: 'author'; name: string }
  type Container = { indent: number; children: Mutable[] }
  const root: Container = { indent: -1, children: [] }
  let stack: (Container | Item)[] = [root]
  let current: Item | Para | undefined
  for (const line of changes.split('\n')) {
    const indent = line.search(/\S/)
    if (indent < 0) {
      if (current) current.ended = true
      continue
    }
    const author = indent <= 2 ? /^\s*\[\s*([^\]]*?\S)\s*\]\s*$/.exec(line) : null
    if (author) {
      stack = [root]
      root.children.push({ kind: 'author', name: author[1]! })
      current = undefined
      continue
    }
    const bullet = /^\s*[*+-]\s+(\S.*)$/.exec(line)
    while (stack[stack.length - 1]!.indent >= indent) stack.pop()
    const parent = stack[stack.length - 1]!
    if (bullet) {
      const item: Item = { kind: 'item', indent, text: bullet[1]!.trim(), children: [] }
      parent.children.push(item)
      stack.push(item)
      current = item
    } else if (current?.kind === 'item' && current === parent && !current.ended) {
      current.text += ` ${line.trim()}`
    } else if (current?.kind === 'paragraph' && current.parent === parent && indent >= current.indent && !current.ended) {
      current.lines.push(line.slice(current.indent).trimEnd())
    } else {
      const para: Para = { kind: 'paragraph', indent, parent, lines: [line.trim()] }
      parent.children.push(para)
      current = para
    }
  }
  const convert = (nodes: Mutable[]): ChangelogNode[] =>
    nodes.map((n) =>
      n.kind === 'author'
        ? n
        : n.kind === 'item'
          ? { kind: 'item', text: n.text, children: convert(n.children) }
          : { kind: 'paragraph', text: n.lines.join('\n') },
    )
  return convert(root.children)
}

export interface TextPart {
  text: string
  href?: string
}

/** CVE ids and "Closes: #123" link to Debian; "fix #123" to the Proxmox Bugzilla in Proxmox entries. */
export function linkifyChangelog(text: string, proxmox: boolean): TextPart[] {
  const pattern = proxmox
    ? /\b(CVE-\d{4}-\d{4,})\b|(\bcloses:\s*(?:bug)?#\d+(?:\s*,\s*(?:bug)?#\d+)*)|(\bfix(?:es)?\s+#(\d+))/gi
    : /\b(CVE-\d{4}-\d{4,})\b|(\bcloses:\s*(?:bug)?#\d+(?:\s*,\s*(?:bug)?#\d+)*)/gi
  const out: TextPart[] = []
  let last = 0
  const push = (t: string, href?: string) => t && out.push(href ? { text: t, href } : { text: t })
  for (const m of text.matchAll(pattern)) {
    push(text.slice(last, m.index ?? 0))
    if (m[1]) push(m[1], `https://security-tracker.debian.org/tracker/${m[1]}`)
    else if (m[2]) {
      let pos = 0
      for (const b of m[2].matchAll(/#(\d+)/g)) {
        push(m[2].slice(pos, b.index ?? 0))
        push(b[0], `https://bugs.debian.org/${b[1]}`)
        pos = (b.index ?? 0) + b[0].length
      }
      push(m[2].slice(pos))
    } else if (m[3]) push(m[3], `https://bugzilla.proxmox.com/show_bug.cgi?id=${m[4]}`)
    last = (m.index ?? 0) + m[0].length
  }
  push(text.slice(last))
  return out
}

export const URGENT = ['high', 'critical', 'emergency']

export function entryMaintainer(e: AptChangelogEntry): { name?: string; email?: string } {
  const m = /^(.*?)\s*<(.*)>$/.exec(e.maintainer ?? '')
  return m ? { name: m[1] || e.maintainer, email: m[2] } : { name: e.maintainer }
}

export function isProxmoxEntry(e: AptChangelogEntry): boolean {
  return !!e.maintainer?.includes('@proxmox.com')
}
