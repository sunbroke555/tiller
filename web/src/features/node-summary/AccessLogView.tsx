import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { BarChart3, ChevronsDown, Filter, Loader2, Pause, Play, RefreshCw, RotateCcw, Search, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'

import {
  ACCESS_LOG_STATUS_OPTIONS,
  EMPTY_ACCESS_LOG_FILTER,
  accessLogFilterCount,
  accessLogFilterParams,
  accessLogProblems,
  accessLogRangeParams,
  accessLogStatusTone,
  uriPath,
  type AccessLogEntry,
  type AccessLogFilter,
} from '@/api/access-log'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { errorMessage } from '@/lib/errors'
import { formatBytes, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

import { AccessLogStatsDialog, type AccessLogDrillDown } from './AccessLogStatsDialog'
import { useAccessLog, type AccessLogRow } from './useAccessLog'

const ALL = '__all__'
const METHODS = ['GET', 'POST', 'PUT', 'DELETE']

/** "2026-12-04T10:30" (datetime-local) ↔ epoch seconds, local time. */
export function toLocalInput(epoch: number): string {
  const d = new Date(epoch * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function fromLocalInput(value: string): number | undefined {
  if (!value) return undefined
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? undefined : Math.floor(t / 1000)
}

function formatTime(epoch: number): string {
  const d = new Date(epoch * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${formatDateTime(epoch)}:${pad(d.getSeconds())}`
}

const STATUS_TEXT = { error: 'text-destructive', warning: 'text-warning-strong' } as const
const ROW_TONE = { error: 'bg-destructive/[0.06]', warning: 'bg-warning/[0.07]' } as const

/**
 * API access log of pveproxy / spiceproxy (pve-manager 9.2.31+): newest
 * first, live follow, time range, search and filters, statistics. Mirrors
 * the official Proxmox.panel.AccessLogView.
 */
export function AccessLogView({ node, className }: { node: string; className?: string }) {
  const ids = useId()
  const [mode, setMode] = useState<'live' | 'range'>('live')
  const now = Math.floor(Date.now() / 60_000) * 60
  const [rangeDraft, setRangeDraft] = useState({ since: toLocalInput(now - 86400), until: toLocalInput(now) })
  const [range, setRange] = useState(rangeDraft)
  const [filter, setFilter] = useState<AccessLogFilter>(EMPTY_ACCESS_LOG_FILTER)
  const [draft, setDraft] = useState<AccessLogFilter>(EMPTY_ACCESS_LOG_FILTER)
  const [showFilters, setShowFilters] = useState(false)
  const [paused, setPaused] = useState(false)
  const [atTop, setAtTop] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [statsOpen, setStatsOpen] = useState(false)
  const [detail, setDetail] = useState<AccessLogRow | null>(null)
  const [lastDetail, setLastDetail] = useState<AccessLogRow | null>(null)
  if (detail && detail !== lastDetail) setLastDetail(detail)

  const filterParams = useMemo(() => accessLogFilterParams(filter), [filter])
  const params = useMemo(
    () =>
      mode === 'range'
        ? { ...filterParams, ...accessLogRangeParams({ since: fromLocalInput(range.since), until: fromLocalInput(range.until) }) }
        : filterParams,
    [filterParams, mode, range],
  )
  const log = useAccessLog({
    node,
    params,
    live: mode === 'live',
    hold: paused || !atTop || statsOpen,
    reloadKey,
    onOlderError: (e) => toast.error('加载更早的请求失败', { description: errorMessage(e) }),
  })

  const apply = (next: AccessLogFilter) => {
    setDraft(next)
    setFilter(next)
  }
  const applyDraft = (e?: FormEvent) => {
    e?.preventDefault()
    setFilter(draft)
  }
  const patch = (p: Partial<AccessLogFilter>, now = false) => {
    const next = { ...draft, ...p }
    setDraft(next)
    if (now) setFilter(next)
  }
  const activeFilters = accessLogFilterCount({ ...filter, search: '' })

  const scroller = useRef<HTMLDivElement>(null)
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const top = el.scrollTop <= 5
    if (top !== atTop) setAtTop(top)
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 2 * el.clientHeight) log.loadMoreIfIdle()
  }

  const narrow = (p: Partial<AccessLogFilter>) => {
    apply({ ...filter, ...p })
    setShowFilters(true)
    setDetail(null)
  }

  const drillDown = (d: AccessLogDrillDown) => {
    setRangeDraft({ since: toLocalInput(d.since), until: toLocalInput(d.until - 59) })
    setRange({ since: toLocalInput(d.since), until: toLocalInput(d.until - 59) })
    setMode('range')
    apply({ ...filter, ...d.filter })
    setShowFilters(true)
    setStatsOpen(false)
  }

  // Statistics: the current filters, live mode counts the last day up to the last full minute.
  const statsParams = useMemo(() => {
    if (mode === 'range') return params
    const until = Math.floor(Date.now() / 60_000) * 60 - 1
    return { ...filterParams, since: until + 1 - 86400, until }
  }, [statsOpen, mode, params, filterParams])

  const problems = accessLogProblems(log)
  const statusOptions = [...ACCESS_LOG_STATUS_OPTIONS]
  if (draft.status && !statusOptions.some((o) => o.value === draft.status)) statusOptions.push({ value: draft.status, label: `状态码 ${draft.status}` })

  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={mode}
          onValueChange={(v) => (v === 'live' || v === 'range') && setMode(v)}
          aria-label="模式"
        >
          <ToggleGroupItem value="live" className="h-9 px-3 text-xs pointer-coarse:h-11">
            实时
          </ToggleGroupItem>
          <ToggleGroupItem value="range" className="h-9 px-3 text-xs pointer-coarse:h-11">
            时间范围
          </ToggleGroupItem>
        </ToggleGroup>
        {mode === 'live' && (
          <Button variant="outline" size="sm" className="h-9 pointer-coarse:h-11" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
            {paused ? <Play /> : <Pause />}
            {paused ? '继续' : '暂停'}
          </Button>
        )}
        <Button
          variant={showFilters ? 'secondary' : 'outline'}
          size="sm"
          className="h-9 pointer-coarse:h-11"
          onClick={() => setShowFilters((s) => !s)}
          aria-expanded={showFilters}
          aria-controls={`${ids}-filters`}
        >
          <Filter /> 筛选
          {activeFilters > 0 && <Badge className="h-4.5 min-w-4.5 rounded-full px-1 text-[10px] tabular">{activeFilters}</Badge>}
        </Button>
        <Button variant="outline" size="sm" className="h-9 pointer-coarse:h-11" onClick={() => setStatsOpen(true)}>
          <BarChart3 /> 统计
        </Button>
        <form className="relative min-w-0 flex-1 basis-full sm:basis-48" onSubmit={applyDraft} role="search">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={draft.search}
            onChange={(e) => patch({ search: e.target.value })}
            onBlur={() => applyDraft()}
            placeholder="搜索客户端、用户或路径"
            aria-label="搜索客户端、用户或路径"
            maxLength={1024}
            className="pl-9"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
          />
        </form>
      </div>

      {mode === 'range' && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            setRange(rangeDraft)
            setReloadKey((k) => k + 1)
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor={`${ids}-since`} className="text-xs text-muted-foreground">
              从
            </Label>
            <Input
              id={`${ids}-since`}
              type="datetime-local"
              value={rangeDraft.since}
              max={rangeDraft.until}
              onChange={(e) => setRangeDraft((r) => ({ ...r, since: e.target.value }))}
              className="w-52"
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${ids}-until`} className="text-xs text-muted-foreground">
              到
            </Label>
            <Input
              id={`${ids}-until`}
              type="datetime-local"
              value={rangeDraft.until}
              min={rangeDraft.since}
              onChange={(e) => setRangeDraft((r) => ({ ...r, until: e.target.value }))}
              className="w-52"
            />
          </div>
          <Button type="submit" variant="outline">
            <RefreshCw /> 查询
          </Button>
        </form>
      )}

      {showFilters && (
        <form
          id={`${ids}-filters`}
          onSubmit={applyDraft}
          className="grid gap-3 rounded-xl border border-border/60 bg-foreground/[0.02] p-3 sm:grid-cols-2 lg:grid-cols-4 paper:bg-secondary/40"
        >
          <div className="grid gap-1">
            <Label htmlFor={`${ids}-user`} className="text-xs text-muted-foreground">
              用户
            </Label>
            <Input
              id={`${ids}-user`}
              value={draft.authId}
              onChange={(e) => patch({ authId: e.target.value })}
              onBlur={() => applyDraft()}
              placeholder="全部"
              maxLength={1024}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-muted-foreground pointer-coarse:min-h-11">
              <Switch checked={draft.authIdExact} onCheckedChange={(c) => patch({ authIdExact: c }, true)} />
              精确匹配（不含其 API Token，“-” 表示未登录）
            </label>
          </div>
          <div className="grid content-start gap-1">
            <Label htmlFor={`${ids}-client`} className="text-xs text-muted-foreground">
              客户端地址
            </Label>
            <Input
              id={`${ids}-client`}
              value={draft.client}
              onChange={(e) => patch({ client: e.target.value })}
              onBlur={() => applyDraft()}
              placeholder="全部（IPv4 / IPv6）"
              autoComplete="off"
              spellCheck={false}
              className="tabular"
            />
          </div>
          <div className="grid content-start gap-1">
            <Label className="text-xs text-muted-foreground" id={`${ids}-method`}>
              方法
            </Label>
            <Select value={draft.method || ALL} onValueChange={(v) => patch({ method: v === ALL ? '' : v }, true)}>
              <SelectTrigger aria-labelledby={`${ids}-method`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL}>全部</SelectItem>
                {METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid content-start gap-1">
            <Label className="text-xs text-muted-foreground" id={`${ids}-status`}>
              状态（只含已知状态码）
            </Label>
            <Select value={draft.status || ALL} onValueChange={(v) => patch({ status: v === ALL ? '' : v }, true)}>
              <SelectTrigger aria-labelledby={`${ids}-status`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL}>全部</SelectItem>
                {statusOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid content-start gap-1 sm:col-span-2">
            <Label htmlFor={`${ids}-path`} className="text-xs text-muted-foreground">
              路径包含
            </Label>
            <Input
              id={`${ids}-path`}
              value={draft.path}
              onChange={(e) => patch({ path: e.target.value })}
              onBlur={() => applyDraft()}
              placeholder="例如 /api2/json/nodes"
              maxLength={1024}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </div>
          {draft.pathGroup !== '' && (
            <div className="grid content-start gap-1">
              <span className="text-xs text-muted-foreground">路径组</span>
              <span className="flex min-h-9 items-center gap-1 rounded-md border border-border/60 pl-2 font-mono text-xs">
                <span className="min-w-0 flex-1 truncate" title={draft.pathGroup}>
                  {draft.pathGroup}
                </span>
                <Button type="button" variant="ghost" size="icon" aria-label="清除路径组" onClick={() => patch({ pathGroup: '' }, true)}>
                  <X />
                </Button>
              </span>
            </div>
          )}
          <div className="flex items-end justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => apply({ ...EMPTY_ACCESS_LOG_FILTER, search: draft.search })}
              disabled={activeFilters === 0}
              className="pointer-coarse:h-11"
            >
              <RotateCcw /> 清除筛选
            </Button>
          </div>
          <button type="submit" className="sr-only">
            应用筛选
          </button>
        </form>
      )}

      <div
        ref={scroller}
        onScroll={onScroll}
        role="log"
        aria-live="off"
        aria-label="API 访问日志"
        aria-busy={log.loading}
        data-testid="access-log"
        className="min-h-32 flex-1 overflow-auto overscroll-contain rounded-xl border border-border/60 bg-foreground/[0.02] paper:bg-secondary/40"
      >
        <div className="sticky top-0 z-10 hidden grid-cols-[10.5rem_9rem_8.5rem_4rem_minmax(0,1fr)_3.5rem] gap-3 border-b border-border/60 bg-card/95 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur lg:grid">
          <span>时间</span>
          <span>用户</span>
          <span>客户端</span>
          <span>方法</span>
          <span>路径</span>
          <span className="text-right">状态</span>
        </div>
        {log.loading ? (
          <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {log.busy ? '节点正在处理另一次日志扫描，稍后自动重试…' : log.searchedBackTo ? `正在从 ${formatDateTime(log.searchedBackTo)} 往前查找…` : '正在读取访问日志…'}
          </div>
        ) : log.error && log.rows.length === 0 ? (
          <div className="grid justify-items-start gap-2 p-3 text-sm">
            <span className="text-destructive">{errorMessage(log.error)}</span>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
              <RefreshCw /> 重试
            </Button>
          </div>
        ) : log.rows.length === 0 ? (
          <div className="p-3 text-sm text-muted-foreground">{log.atEnd ? '没有找到请求' : '这一段日志里没有匹配的请求'}</div>
        ) : (
          <ul className="divide-y divide-border/50" aria-label="请求">
            {log.rows.map((r) => (
              <AccessLogItem key={r.key} entry={r} onOpen={() => setDetail(r)} />
            ))}
          </ul>
        )}
        {!log.loading && log.rows.length > 0 && !log.atEnd && (
          <div className="flex justify-center p-2">
            <Button variant="ghost" size="sm" onClick={log.loadOlder} disabled={log.loadingOlder} className="text-xs pointer-coarse:h-11">
              {log.loadingOlder ? <Loader2 className="animate-spin" /> : <ChevronsDown />}
              {log.loadingOlder && log.searchedBackTo ? `正在从 ${formatDateTime(log.searchedBackTo)} 往前查找…` : '加载更早的请求'}
            </Button>
          </div>
        )}
        {!log.loading && log.rows.length === 0 && !log.atEnd && !log.error && (
          <div className="flex justify-center p-2">
            <Button variant="ghost" size="sm" onClick={log.loadOlder} disabled={log.loadingOlder} className="text-xs pointer-coarse:h-11">
              {log.loadingOlder ? <Loader2 className="animate-spin" /> : <ChevronsDown />} 继续往前查找
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="tabular">
          {log.rows.length} 条请求
          {mode === 'live' && (paused ? ' · 已暂停' : !atTop ? ' · 回到顶部后继续实时更新' : ' · 实时更新')}
          {log.busy && !log.loading ? ' · 节点忙，稍后重试' : ''}
        </span>
        <span>非 root@pam 用户看到的查询参数值已被隐去。</span>
      </div>
      {problems.length > 0 && (
        <p className="flex items-start gap-1.5 text-[11px] text-warning-strong" data-testid="access-log-problems">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {problems.join(' ')}
        </p>
      )}

      <AccessLogStatsDialog node={node} open={statsOpen} onOpenChange={setStatsOpen} params={statsParams} onDrillDown={drillDown} />
      <RequestDialog entry={lastDetail} open={!!detail} onOpenChange={(o) => !o && setDetail(null)} onNarrow={narrow} />
    </div>
  )
}

function AccessLogItem({ entry: e, onOpen }: { entry: AccessLogEntry; onOpen: () => void }) {
  const tone = accessLogStatusTone(e.status)
  const status = e.status ?? '未知'
  return (
    <li className={cn(tone && ROW_TONE[tone])}>
      <button
        type="button"
        onClick={onOpen}
        className="grid min-h-11 w-full gap-0.5 px-3 py-1.5 text-left text-xs transition-colors outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05] lg:grid-cols-[10.5rem_9rem_8.5rem_4rem_minmax(0,1fr)_3.5rem] lg:items-center lg:gap-3"
      >
        {/* Phone: method + path first, then time · user · client · status. */}
        <span className="order-2 truncate text-muted-foreground tabular lg:order-none">
          {formatTime(e.time)}
          <span className="lg:hidden">
            {' · '}
            {e['auth-id'] ?? '未登录'}
            {e.client ? ` · ${e.client}` : ''}
            {' · '}
            <span className={cn(tone && STATUS_TEXT[tone])}>{status}</span>
          </span>
        </span>
        <span className="hidden truncate lg:block" title={e['auth-id']}>
          {e['auth-id'] ?? <span className="text-muted-foreground">-</span>}
        </span>
        <span className="hidden truncate tabular lg:block" title={e.client}>
          {e.client ?? '-'}
        </span>
        <span className="order-1 flex min-w-0 items-baseline gap-2 font-mono lg:contents">
          <span className="shrink-0 font-medium lg:block">{e.method ?? '?'}</span>
          <span className="min-w-0 truncate lg:block" title={e.uri}>
            {e.uri ?? e['request-line'] ?? '-'}
          </span>
        </span>
        <span className={cn('hidden text-right tabular lg:block', tone && STATUS_TEXT[tone])}>{status}</span>
      </button>
    </li>
  )
}

function RequestDialog({
  entry,
  open,
  onOpenChange,
  onNarrow,
}: {
  entry: AccessLogEntry | null
  open: boolean
  onOpenChange: (o: boolean) => void
  onNarrow: (p: Partial<AccessLogFilter>) => void
}) {
  if (!entry) return null
  const rows: [string, string | number | undefined][] = [
    ['时间', formatTime(entry.time)],
    ['用户', entry['auth-id']],
    ['客户端', entry.client],
    ['方法', entry.method],
    ['路径', entry.uri],
    ['HTTP 版本', entry['http-version']],
    ['请求行', entry['request-line']],
    ['状态', entry.status ?? '未知'],
    ['大小', entry.size !== undefined ? formatBytes(entry.size) : undefined],
    ['User Agent', entry['user-agent']],
  ]
  const path = uriPath(entry.uri)
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="请求详情"
      size="lg"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      }
    >
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[7rem_1fr]">
        {rows
          .filter(([, v]) => v !== undefined && v !== '')
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-xs text-muted-foreground sm:text-sm">{k}</dt>
              <dd className="font-mono text-xs break-all">{v}</dd>
            </div>
          ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {entry.client && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => onNarrow({ client: entry.client })}>
            <Filter /> 只看这个客户端
          </Button>
        )}
        {entry['auth-id'] && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => onNarrow({ authId: entry['auth-id'] })}>
            <Filter /> 只看这个用户
          </Button>
        )}
        {path && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => onNarrow({ path })}>
            <Filter /> 只看这个路径
          </Button>
        )}
      </div>
    </ResponsiveDialog>
  )
}
