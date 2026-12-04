import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, RefreshCw, TriangleAlert } from 'lucide-react'

import {
  ACCESS_LOG_STATS_LISTS,
  accessLogStatsNotices,
  drillDownFilter,
  fetchAccessLogStats,
  isAccessLogBusy,
  type AccessLogFilter,
  type AccessLogStats,
  type AccessLogStatsListId,
} from '@/api/access-log'
import type { Params } from '@/api/client'
import { queryKeys } from '@/api/queries'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface AccessLogDrillDown {
  since: number
  until: number
  filter: Partial<AccessLogFilter>
}

export interface StatsRowView {
  key: string | undefined
  label: string
  requests: number
  clientErrors: number
  serverErrors: number
  last?: number
  /** Filter to open the row's requests; null for "others" and keys without a value. */
  drill: Partial<AccessLogFilter> | null
  others?: boolean
}

/** One statistics list as rows, "others" last (like the official window). */
export function statsRows(data: AccessLogStats, list: AccessLogStatsListId): StatsRowView[] {
  const l = data[list]
  const rows: StatsRowView[] = (l?.rows ?? []).map((r) => ({
    key: r.key,
    label: r.key ?? (list === 'statuses' ? '未知' : list === 'auth-ids' ? '（未登录）' : '-'),
    requests: r.requests,
    clientErrors: r['client-errors'],
    serverErrors: r['server-errors'],
    last: r.last,
    drill: drillDownFilter(list, r.key),
  }))
  if (l && l.others.requests > 0) {
    rows.push({
      key: undefined,
      label: l.truncated ? '其他值（超出单独统计的数量）' : '其他值',
      requests: l.others.requests,
      clientErrors: l.others['client-errors'],
      serverErrors: l.others['server-errors'],
      drill: null,
      others: true,
    })
  }
  return rows
}

/** Counts per client / user / path group / status of a time range; opening a value narrows the list. */
export function AccessLogStatsDialog({
  node,
  open,
  onOpenChange,
  params,
  onDrillDown,
}: {
  node: string
  open: boolean
  onOpenChange: (o: boolean) => void
  params: Params
  onDrillDown: (d: AccessLogDrillDown) => void
}) {
  const [list, setList] = useState<AccessLogStatsListId>('clients')
  const stats = useQuery({
    queryKey: [...queryKeys.node(node), 'access-log', 'stats', params],
    queryFn: ({ signal }) => fetchAccessLogStats(node, params, { top: 25, signal }),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    // One scan at a time per node: wait and ask again while it is busy.
    retry: (n, e) => isAccessLogBusy(e) && n < 5,
    retryDelay: 2_000,
  })
  const data = stats.data

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="访问日志统计"
      description={data ? `${formatDateTime(data.since)} 至 ${formatDateTime(data.until)}` : '按当前筛选条件统计'}
      footer={
        <>
          <Button variant="outline" onClick={() => void stats.refetch()} disabled={stats.isFetching}>
            <RefreshCw className={cn(stats.isFetching && 'animate-spin')} /> 重新统计
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </>
      }
    >
      {stats.isPending ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {stats.failureCount > 0 ? '节点正在处理另一次日志扫描，稍后自动重试…' : '正在统计…'}
        </div>
      ) : stats.isError ? (
        <p className="text-sm text-destructive">
          {isAccessLogBusy(stats.error) ? '节点正忙于另一次日志扫描，请稍后点“重新统计”。' : `无法统计：${errorMessage(stats.error)}`}
        </p>
      ) : data ? (
        <div className="grid gap-4">
          <p className="text-sm tabular" data-testid="access-log-totals">
            {data.total.requests} 次请求 · {data.total['client-errors']} 次客户端错误 · {data.total['server-errors']} 次服务端错误
            {(data['invalid-lines'] ?? 0) > 0 ? ` · ${data['invalid-lines']} 行无法解析` : ''}
          </p>
          {accessLogStatsNotices(data).map((n) => (
            <p key={n} className="-mt-2 flex items-start gap-1.5 text-xs text-warning-strong">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {n}
            </p>
          ))}
          {data.histogram && data.histogram.counts.length > 0 && <Histogram histogram={data.histogram} />}

          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={list}
            onValueChange={(v) => v && setList(v as AccessLogStatsListId)}
            aria-label="统计维度"
            className="w-full sm:w-auto"
          >
            {ACCESS_LOG_STATS_LISTS.map((l) => (
              <ToggleGroupItem key={l.id} value={l.id} className="h-9 flex-1 px-3 text-xs sm:flex-none pointer-coarse:h-11">
                {l.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <StatsTable
            rows={statsRows(data, list)}
            onOpen={(r) => r.drill && onDrillDown({ since: data.since, until: data.until, filter: r.drill })}
          />
        </div>
      ) : null}
    </ResponsiveDialog>
  )
}

function StatsTable({ rows, onOpen }: { rows: StatsRowView[]; onOpen: (r: StatsRowView) => void }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">没有请求</p>
  return (
    <div className="overflow-x-auto rounded-xl ring-1 ring-border/60 ring-inset">
      <table className="w-full text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border/60 text-left">
            <th className="px-3 py-2 font-normal">值</th>
            <th className="px-3 py-2 text-right font-normal">请求</th>
            <th className="px-3 py-2 text-right font-normal" title="只计已知状态码">
              4xx
            </th>
            <th className="px-3 py-2 text-right font-normal" title="只计已知状态码">
              5xx
            </th>
            <th className="hidden px-3 py-2 font-normal sm:table-cell">最后出现</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {rows.map((r, i) => (
            <tr key={`${r.key ?? ''}-${i}`}>
              <td className="max-w-0 px-3 py-0 sm:max-w-none">
                {r.drill ? (
                  <button
                    type="button"
                    onClick={() => onOpen(r)}
                    className="block min-h-11 w-full truncate text-left font-mono text-brand-strong underline-offset-2 hover:underline paper:text-foreground sm:min-h-9"
                    title={`查看 ${r.label} 的请求`}
                  >
                    {r.label}
                  </button>
                ) : (
                  <span className={cn('flex min-h-11 items-center truncate sm:min-h-9', r.others ? 'text-muted-foreground italic' : 'font-mono')}>{r.label}</span>
                )}
              </td>
              <td className="px-3 text-right tabular">{r.requests}</td>
              <td className={cn('px-3 text-right tabular', r.clientErrors > 0 && 'text-warning-strong')}>{r.clientErrors}</td>
              <td className={cn('px-3 text-right tabular', r.serverErrors > 0 && 'text-destructive')}>{r.serverErrors}</td>
              <td className="hidden px-3 whitespace-nowrap text-muted-foreground tabular sm:table-cell">{r.last ? formatDateTime(r.last) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Requests per bucket as bars; errors (4xx + 5xx) as the part of the bar in the error colour. */
function Histogram({ histogram }: { histogram: NonNullable<AccessLogStats['histogram']> }) {
  const max = Math.max(1, ...histogram.counts.map((c) => c.requests))
  return (
    <figure className="grid gap-1.5" aria-label="请求分布">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>每 {formatDuration(histogram.bucket)} 的请求数</span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-sm bg-brand/70" aria-hidden /> 请求
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-sm bg-destructive" aria-hidden /> 错误
          </span>
        </span>
      </figcaption>
      <div className="flex h-28 items-end gap-px border-b border-border/60" role="img" aria-label={`最多 ${max} 次请求`}>
        {histogram.counts.map((c, i) => {
          const errors = c['client-errors'] + c['server-errors']
          const start = histogram.start + i * histogram.bucket
          return (
            <div
              key={start}
              className="flex h-full min-w-0 flex-1 flex-col justify-end hover:opacity-80"
              title={`${formatDateTime(start)} · ${c.requests} 次请求 · ${errors} 次错误`}
            >
              <div className="flex flex-col justify-end overflow-hidden rounded-t-[2px] bg-brand/70" style={{ height: `${(c.requests / max) * 100}%` }}>
                {errors > 0 && <div className="bg-destructive" style={{ height: `${(errors / Math.max(1, c.requests)) * 100}%` }} />}
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular">
        <span>{formatDateTime(histogram.start)}</span>
        <span>{formatDateTime(histogram.start + histogram.counts.length * histogram.bucket)}</span>
      </div>
    </figure>
  )
}
