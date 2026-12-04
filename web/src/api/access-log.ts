// API access log of pveproxy / spiceproxy (area node-summary, PVE_FEATURES.accessLog).
//
//   GET /nodes/{node}/access-log        a page of requests, newest first
//   GET /nodes/{node}/access-log/stats  counts per client / user / path group / status
//
// Both need Sys.Syslog on /nodes/{node}. A scan reads at most 512 MiB and a
// node runs one at a time: a second call while one runs answers 503 ("too
// many requests to the access log at once"), which callers treat as "busy,
// try again" rather than an error. Query values are redacted for everybody
// but root@pam; the UI only displays what it gets.
//
// Shapes follow pve-manager 9.3.1 PVE/API2/AccessLog.pm and the official
// Proxmox.panel.AccessLogView / Proxmox.window.AccessLogStats (proxmoxlib.js).

import { get, isPveApiError, p, type Params } from './client'
import type { PveBool } from './types'

// ------------------------------------------------------------------ types

/** One request of the log. Fields the line left ambiguous are omitted. */
export interface AccessLogEntry {
  /** UNIX epoch. */
  time: number
  /** Offset of the node's local time to UTC, in seconds. */
  'utc-offset'?: number
  client?: string
  /** User or API token; missing for unauthenticated requests. */
  'auth-id'?: string
  method?: string
  /** Request target as logged (percent-encoded; query values redacted for non-root). */
  uri?: string
  'http-version'?: string
  /** Raw request region when it holds more than method/URI/version (root@pam only). */
  'request-line'?: string
  status?: number
  size?: number
  /** Not in the 9.3.1 schema, but read by the official model. */
  'user-agent'?: string
}

/** A part of the log a page or the statistics could not read. */
export interface AccessLogGap {
  file: string
  reason?: 'too-large' | 'damaged'
  start?: number
  end?: number
}

/** GET /nodes/{node}/access-log */
export interface AccessLogPage {
  entries: AccessLogEntry[]
  /** Continue with older requests; missing once nothing older is left. */
  'next-cursor'?: string
  /** Where the log ended when this page started; for `after` (live mode). */
  'head-cursor'?: string
  gaps?: AccessLogGap[]
  complete?: PveBool | boolean
  'searched-back-to'?: number
  'invalid-lines'?: number
  /** logrotate dateext copies that are not read (last page only). */
  'dated-copies'?: string[]
}

export interface AccessLogCounts {
  requests: number
  'client-errors': number
  'server-errors': number
  unauthenticated?: number
}

export interface AccessLogStatsRow extends AccessLogCounts {
  /** The value; missing for requests without one (no user, unknown status). */
  key?: string
  /** Newest request of the value, UNIX epoch. */
  last?: number
}

export interface AccessLogStatsList {
  rows: AccessLogStatsRow[]
  others: AccessLogCounts
  tracked?: number
  truncated?: PveBool | boolean
}

/** GET /nodes/{node}/access-log/stats */
export interface AccessLogStats {
  since: number
  until: number
  complete?: PveBool | boolean
  stopped?: 'read-budget' | 'parse-budget' | 'damaged'
  covered?: { file: string; start: number; end: number }[]
  'searched-back-to'?: number
  'invalid-lines'?: number
  gaps?: AccessLogGap[]
  'dated-copies'?: string[]
  total: AccessLogCounts
  histogram?: { start: number; bucket: number; counts: AccessLogCounts[] }
  clients: AccessLogStatsList
  'auth-ids': AccessLogStatsList
  'path-groups': AccessLogStatsList
  statuses: AccessLogStatsList
}

// ---------------------------------------------------------------- filters

/** Status filter of the panel: a class or one exact code ("404"). */
export type AccessLogStatusFilter = '' | 'success' | 'error' | 'client-error' | 'server-error' | string

export const ACCESS_LOG_STATUS_OPTIONS: readonly { value: AccessLogStatusFilter; label: string }[] = [
  { value: 'success', label: '成功（< 400）' },
  { value: 'error', label: '错误（≥ 400）' },
  { value: 'client-error', label: '客户端错误（4xx）' },
  { value: 'server-error', label: '服务端错误（5xx）' },
]

/** What the filter fields hold (empty strings = not set). */
export interface AccessLogFilter {
  /** Client address, user or path contains (ignoring case). */
  search: string
  /** User or API token contains; with `authIdExact` the whole value, "-" = none. */
  authId: string
  authIdExact: boolean
  /** Exact client address (IPv4 / IPv6). */
  client: string
  method: string
  status: AccessLogStatusFilter
  /** Path contains. */
  path: string
  /** Path group as the statistics list it (only set by opening a statistics row). */
  pathGroup: string
}

export const EMPTY_ACCESS_LOG_FILTER: AccessLogFilter = {
  search: '',
  authId: '',
  authIdExact: false,
  client: '',
  method: '',
  status: '',
  path: '',
  pathGroup: '',
}

const STATUS_PARAMS: Record<string, Params> = {
  success: { 'max-status': 399 },
  error: { 'min-status': 400 },
  'client-error': { 'min-status': 400, 'max-status': 499 },
  'server-error': { 'min-status': 500 },
}

/** Number of filter fields in use (the "筛选" badge). */
export function accessLogFilterCount(f: AccessLogFilter): number {
  return (
    [f.search, f.authId, f.client, f.method, f.status, f.path, f.pathGroup].filter((v) => v.trim() !== '').length +
    (f.authIdExact ? 1 : 0)
  )
}

/**
 * Filter fields → query parameters, like the official getFilter: text is
 * trimmed except the path group (statistics list it exactly, trailing
 * spaces included), booleans are 1, a status class becomes min/max-status.
 */
export function accessLogFilterParams(f: AccessLogFilter): Params {
  const params: Params = {}
  const text = (key: string, value: string) => {
    const v = value.trim()
    if (v) params[key] = v
  }
  text('search', f.search)
  text('auth-id', f.authId)
  if (f.authIdExact) params['auth-id-exact'] = 1
  text('client', f.client)
  text('method', f.method)
  text('path', f.path)
  if (f.pathGroup !== '') params['path-group'] = f.pathGroup
  const status = f.status.trim()
  if (status) {
    const code = Number(status)
    Object.assign(params, STATUS_PARAMS[status] ?? (Number.isInteger(code) ? { 'min-status': code, 'max-status': code } : {}))
  }
  return params
}

/** Time range in seconds; `until` covers the whole selected minute. */
export interface AccessLogRange {
  since?: number
  until?: number
}

/** Panel time range (datetime-local minutes) → since/until; until gets +59 s like the official UI. */
export function accessLogRangeParams(range: AccessLogRange): Params {
  const params: Params = {}
  if (range.since !== undefined) params.since = Math.max(0, Math.floor(range.since))
  if (range.until !== undefined) params.until = Math.max(0, Math.floor(range.until) + 59)
  return params
}

/** Statistics lists and how opening one of their values narrows the request list. */
export type AccessLogStatsListId = 'clients' | 'auth-ids' | 'path-groups' | 'statuses'

export const ACCESS_LOG_STATS_LISTS: readonly { id: AccessLogStatsListId; label: string }[] = [
  { id: 'clients', label: '客户端' },
  { id: 'auth-ids', label: '用户' },
  { id: 'path-groups', label: '路径组' },
  { id: 'statuses', label: '状态码' },
]

/**
 * Filter fields that show a statistics row's requests, or null when the
 * row cannot be opened (a client or path group without a value, an unknown
 * status). Requests without a user are "-" with exact matching.
 */
export function drillDownFilter(list: AccessLogStatsListId, key: string | undefined): Partial<AccessLogFilter> | null {
  switch (list) {
    case 'clients':
      return key ? { client: key } : null
    case 'auth-ids':
      return { authId: key ?? '-', authIdExact: true }
    case 'path-groups':
      return key ? { pathGroup: key } : null
    case 'statuses':
      return key ? { status: key } : null
  }
}

// ----------------------------------------------------------------- helpers

/** The node runs one scan at a time and refuses others with 503. */
export function isAccessLogBusy(e: unknown): boolean {
  return isPveApiError(e) && e.status === 503
}

/** Row tone by status: 5xx error, 4xx warning, else none. */
export function accessLogStatusTone(status: number | undefined): 'error' | 'warning' | undefined {
  if (status === undefined || status === null) return undefined
  if (status >= 500) return 'error'
  if (status >= 400) return 'warning'
  return undefined
}

/** Path part of the logged URI (the path filter does not look at the query). */
export function uriPath(uri: string | undefined): string | undefined {
  return uri?.split('?')[0]
}

/** Readable notices about the parts a page (or several) could not cover. */
export function accessLogProblems(p: { gaps: readonly AccessLogGap[]; datedCopies: readonly string[]; invalidLines: number }): string[] {
  const out: string[] = []
  const files = [...new Set(p.gaps.map((g) => g.file))]
  if (files.length) out.push(`未能完整读取 ${files.join('、')}。`)
  if (p.datedCopies.length) out.push(`按日期命名的轮转日志不会被读取：${p.datedCopies.join('、')}，更早的请求可能缺失。`)
  if (p.invalidLines > 0) out.push(`跳过了 ${p.invalidLines} 行无法解析的日志。`)
  return out
}

/** Notices of the statistics window. */
export function accessLogStatsNotices(s: Pick<AccessLogStats, 'stopped' | 'gaps' | 'dated-copies'>): string[] {
  const out: string[] = []
  if (s.stopped === 'damaged') out.push(`未能完整读取 ${s.gaps?.[0]?.file ?? '?'}，实际数量可能更多。`)
  else if (s.stopped) out.push('达到单次扫描上限，统计不完整，实际数量可能更多。')
  if (s['dated-copies']?.length) out.push(`按日期命名的轮转日志未计入：${s['dated-copies'].join('、')}，实际数量可能更多。`)
  return out
}

// -------------------------------------------------------------- requests

export interface AccessLogPageOptions {
  limit?: number
  /** Older page: the previous page's next-cursor. */
  cursor?: string
  /** Live: only requests after an earlier head-cursor. */
  after?: string
  signal?: AbortSignal
}

export const ACCESS_LOG_PAGE = 500

export function fetchAccessLog(node: string, params: Params, opts: AccessLogPageOptions = {}): Promise<AccessLogPage> {
  return get<AccessLogPage>(
    p`/nodes/${node}/access-log`,
    { ...params, limit: opts.limit ?? ACCESS_LOG_PAGE, cursor: opts.cursor, after: opts.after },
    { signal: opts.signal },
  )
}

export function fetchAccessLogStats(node: string, params: Params, opts: { top?: number; bucket?: number; signal?: AbortSignal } = {}): Promise<AccessLogStats> {
  return get<AccessLogStats>(p`/nodes/${node}/access-log/stats`, { ...params, top: opts.top, bucket: opts.bucket }, { signal: opts.signal })
}
