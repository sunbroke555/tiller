import { useEffect, useId, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleX, Clock, Copy, FileText, History, Loader2, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'

import {
  fetchNewestAptTransaction,
  transactionId,
  updateKeys,
  useAptHistory,
  useAptInstalledChangelog,
  useAptTermLog,
  useAptTransactionChangelogs,
  type AptPackageChange,
  type AptTransaction,
} from '@/api/node-updates'
import { isPveApiError } from '@/api/client'
import { EmptyState } from '@/components/EmptyState'
import { GlassCard } from '@/components/GlassCard'
import { ErrorCard, LoadingRows } from '@/components/QueryState'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

import { ChangelogEntries, ChangelogGroups } from './ChangelogView'
import {
  EMPTY_HISTORY_FILTER,
  STATUS_LABEL,
  actionLabel,
  changeSummary,
  changelogRange,
  changesAsText,
  filterTransactions,
  isFiltered,
  matchingChanges,
  packageTerms,
  parseRunning,
  parseTermLog,
  releaseChanges,
  sortTransactions,
  transactionDuration,
  transactionStatus,
  versionsText,
  type HistoryFilter,
  type StatusFilter,
  type TermStyle,
  type TransactionStatus,
} from './history'

const RUNNING_POLL = 5_000

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'ok', label: '成功' },
  { value: 'failed', label: '失败' },
  { value: 'interrupted', label: '已中断' },
]

const EMPTY_CHANGELOG = '这些版本没有变更日志条目。已安装的变更日志只包含已安装的版本及更早的版本。'

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast.success('已复制'),
    () => toast.error('复制失败'),
  )
}

function StatusBadge({ t }: { t: AptTransaction }) {
  const { status, unsure } = transactionStatus(t)
  const Icon = status === 'ok' ? Check : status === 'failed' ? CircleX : status === 'running' ? Loader2 : TriangleAlert
  const tone: Record<TransactionStatus, string> = {
    ok: 'text-success-strong',
    failed: 'text-destructive',
    interrupted: 'text-warning-strong',
    running: 'text-brand-strong paper:text-foreground',
  }
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1 text-xs', tone[status])} title={t.error}>
      <Icon className={cn('size-3.5 shrink-0', status === 'running' && 'animate-spin')} aria-hidden />
      <span className="truncate">{status === 'failed' && t.error ? t.error : unsure ? '已中断或仍在运行' : STATUS_LABEL[status]}</span>
    </span>
  )
}

/**
 * APT history of a node (pve-manager 9.2.31+): past transactions with how
 * they were invoked, what they changed and whether they failed; Debian and
 * Ceph major upgrades are marked. Filters run locally, like the official panel.
 */
export function AptHistory({ node, canReadTermLog }: { node: string; canReadTermLog: boolean }) {
  const ids = useId()
  const history = useAptHistory(node)
  const qc = useQueryClient()
  const [filter, setFilter] = useState<HistoryFilter>(EMPTY_HISTORY_FILTER)
  const [openId, setOpenId] = useState<string | null>(null)

  const all = useMemo(() => sortTransactions(history.data ?? []), [history.data])
  const shown = useMemo(() => filterTransactions(all, filter), [all, filter])
  const terms = packageTerms(filter.packages)
  const opened = openId ? all.find((t) => transactionId(t) === openId) : undefined
  const running = all.find((t) => parseRunning(t.running) === true && t['end-time'] === undefined)

  // While a transaction runs, poll only the newest entry and reload once it changed.
  useEffect(() => {
    if (!running) return
    const id = transactionId(running)
    const timer = setInterval(() => {
      if (document.hidden) return
      fetchNewestAptTransaction(node)
        .then((t) => {
          const same = t && transactionId(t) === id && t['end-time'] === undefined && !t.error && parseRunning(t.running) === true
          if (!same) void qc.invalidateQueries({ queryKey: updateKeys.history(node) })
        })
        .catch(() => undefined)
    }, RUNNING_POLL)
    return () => clearInterval(timer)
  }, [running, node, qc])

  const set = (p: Partial<HistoryFilter>) => setFilter((f) => ({ ...f, ...p }))

  return (
    <div className="grid gap-(--row-gap)">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="h-9 pointer-coarse:h-11" onClick={() => void history.refetch()} disabled={history.isFetching}>
          <RefreshCw className={cn(history.isFetching && 'animate-spin')} /> 刷新
        </Button>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={filter.status}
          onValueChange={(v) => v && set({ status: v as StatusFilter })}
          aria-label="状态"
        >
          {STATUS_FILTERS.map((s) => (
            <ToggleGroupItem key={s.value} value={s.value} className="h-9 px-3 text-xs pointer-coarse:h-11">
              {s.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          variant={filter.majorOnly ? 'secondary' : 'outline'}
          size="sm"
          className="h-9 pointer-coarse:h-11"
          aria-pressed={filter.majorOnly}
          onClick={() => set({ majorOnly: !filter.majorOnly })}
          title="只看改变了 Debian 或 Ceph 大版本的事务"
        >
          大版本升级
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="grid gap-1">
          <Label htmlFor={`${ids}-since`} className="text-xs text-muted-foreground">
            从
          </Label>
          <Input id={`${ids}-since`} type="date" value={filter.since} max={filter.until || undefined} onChange={(e) => set({ since: e.target.value })} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${ids}-until`} className="text-xs text-muted-foreground">
            到
          </Label>
          <Input id={`${ids}-until`} type="date" value={filter.until} min={filter.since || undefined} onChange={(e) => set({ until: e.target.value })} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${ids}-pkg`} className="text-xs text-muted-foreground">
            改动的软件包
          </Label>
          <Input
            id={`${ids}-pkg`}
            value={filter.packages}
            onChange={(e) => set({ packages: e.target.value })}
            placeholder="软件包名，多个用空格分隔"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${ids}-q`} className="text-xs text-muted-foreground">
            搜索
          </Label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id={`${ids}-q`}
              type="search"
              value={filter.search}
              onChange={(e) => set({ search: e.target.value })}
              placeholder="命令行或用户"
              className="pl-9"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
      </div>

      {history.isError && !history.data ? (
        <ErrorCard error={history.error} onRetry={() => void history.refetch()} title="无法读取 APT 历史" />
      ) : history.isPending ? (
        <GlassCard flush>
          <LoadingRows rows={6} />
        </GlassCard>
      ) : shown.length === 0 ? (
        <GlassCard>
          <EmptyState icon={History} title={isFiltered(filter) ? '没有符合筛选条件的事务' : '没有 APT 历史'} />
        </GlassCard>
      ) : (
        <GlassCard flush className="overflow-hidden">
          <p className="border-b border-border/60 px-(--card-p) py-2 text-xs text-muted-foreground tabular">
            {isFiltered(filter) ? `${shown.length} / ${all.length} 个事务` : `${all.length} 个事务`}
          </p>
          <ul className="divide-y divide-border/60" aria-label="APT 事务">
            {shown.map((t) => (
              <TransactionRow key={transactionId(t)} t={t} terms={terms} onOpen={() => setOpenId(transactionId(t))} />
            ))}
          </ul>
        </GlassCard>
      )}

      <TransactionDialog
        node={node}
        t={opened ?? null}
        open={!!opened}
        onOpenChange={(o) => !o && setOpenId(null)}
        canReadTermLog={canReadTermLog}
      />
    </div>
  )
}

/** Changes column: the summary, or only the changes of the filtered packages. */
function changesText(t: AptTransaction, terms: string[]): string {
  if (!terms.length) return changeSummary(t.packages)
  const changes = matchingChanges(t.packages, terms).map((c) => {
    const text = `${c.package} ${versionsText(c)}`
    return c.action === 'upgrade' ? text : `${text}（${actionLabel(c.action)}）`
  })
  return [...releaseChanges(t.packages), ...changes].join('，')
}

function TransactionRow({ t, terms, onOpen }: { t: AptTransaction; terms: string[]; onOpen: () => void }) {
  const major = releaseChanges(t.packages)
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid min-h-14 w-full gap-1 px-(--card-p) py-(--row-py) text-left transition-colors outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] lg:grid-cols-[9.5rem_5.5rem_minmax(0,2fr)_minmax(0,3fr)_9rem] lg:items-center lg:gap-3"
      >
        <span className="flex items-center gap-2 text-xs tabular">
          {formatDateTime(t['start-time'])}
          <span className="text-muted-foreground lg:hidden">· {transactionDuration(t)}</span>
          <span className="ml-auto lg:hidden">
            <StatusBadge t={t} />
          </span>
        </span>
        <span className="hidden text-xs text-muted-foreground tabular lg:block">{transactionDuration(t)}</span>
        <span className="truncate font-mono text-xs" title={t['command-line']}>
          {t['command-line'] || '-'}
        </span>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {major.length > 0 && (
            <span className="shrink-0 rounded bg-warning/14 px-1.5 text-[10px] leading-4 font-medium text-warning-strong">大版本</span>
          )}
          <span className="truncate">{changesText(t, terms)}</span>
        </span>
        <span className="hidden min-w-0 lg:block">
          <StatusBadge t={t} />
        </span>
      </button>
    </li>
  )
}

type DetailTab = 'packages' | 'changelogs' | 'termlog'

function TransactionDialog({
  node,
  t,
  open,
  onOpenChange,
  canReadTermLog,
}: {
  node: string
  t: AptTransaction | null
  open: boolean
  onOpenChange: (o: boolean) => void
  canReadTermLog: boolean
}) {
  const [tab, setTab] = useState<DetailTab>('packages')
  const [last, setLast] = useState<AptTransaction | null>(null)
  if (t && t !== last) setLast(t)
  const shown = t ?? last
  const [pkg, setPkg] = useState<AptPackageChange | null>(null)
  const [lastPkg, setLastPkg] = useState<AptPackageChange | null>(null)
  if (pkg && pkg !== lastPkg) setLastPkg(pkg)

  const changelogs = useAptTransactionChangelogs(node, open && tab === 'changelogs' ? shown : null)
  const termlog = useAptTermLog(node, open && tab === 'termlog' && canReadTermLog ? shown : null)

  if (!shown) return null
  const packages = shown.packages ?? []
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={`APT 事务 · ${formatDateTime(shown['start-time'])}`}
      description={changeSummary(packages) || undefined}
      bodyClassName="flex min-h-0 flex-col gap-3"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      }
    >
      <div className="grid gap-1.5 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 tabular">
            <Clock className="size-3.5" aria-hidden /> 用时 {transactionDuration(shown)}
          </span>
          <StatusBadge t={shown} />
          {shown['requested-by'] && <span>由 {shown['requested-by']} 发起</span>}
        </div>
        <pre className="rounded-lg bg-foreground/[0.03] px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all ring-1 ring-border/60 ring-inset paper:bg-secondary/50">
          {shown['command-line'] || '-'}
        </pre>
        {shown.comment && <p className="text-xs text-muted-foreground">{shown.comment}</p>}
        {shown.error && <p className="text-xs text-destructive">{shown.error}</p>}
      </div>

      <ToggleGroup type="single" variant="outline" size="sm" value={tab} onValueChange={(v) => v && setTab(v as DetailTab)} aria-label="详情" className="w-full sm:w-auto">
        <ToggleGroupItem value="packages" className="h-9 flex-1 px-3 text-xs sm:flex-none pointer-coarse:h-11">
          软件包（{packages.length}）
        </ToggleGroupItem>
        <ToggleGroupItem value="changelogs" className="h-9 flex-1 px-3 text-xs sm:flex-none pointer-coarse:h-11">
          变更日志
        </ToggleGroupItem>
        {canReadTermLog && (
          <ToggleGroupItem value="termlog" className="h-9 flex-1 px-3 text-xs sm:flex-none pointer-coarse:h-11">
            终端输出
          </ToggleGroupItem>
        )}
      </ToggleGroup>

      <div className="min-h-0 flex-1">
        {tab === 'packages' &&
          (packages.length === 0 ? (
            <p className="text-sm text-muted-foreground">没有记录软件包变更。</p>
          ) : (
            <div className="grid gap-2">
              <div>
                <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => copy(changesAsText(packages))}>
                  <Copy /> 复制列表
                </Button>
              </div>
              <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset" aria-label="软件包变更">
                {packages.map((c, i) => (
                  <li key={`${c.package}:${c.arch ?? ''}:${i}`}>
                    <button
                      type="button"
                      disabled={!c['new-version']}
                      onClick={() => setPkg(c)}
                      className="flex min-h-11 w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1.5 text-left text-xs enabled:hover:bg-foreground/[0.03] disabled:cursor-default"
                      title={c['new-version'] ? '查看变更日志' : undefined}
                    >
                      <span className="w-10 shrink-0 text-muted-foreground">{actionLabel(c.action)}</span>
                      <span className="font-mono font-medium">{c.package}</span>
                      {c.arch && <span className="text-muted-foreground">{c.arch}</span>}
                      {parseRunning(c.automatic) && <span className="text-[10px] text-muted-foreground">自动</span>}
                      <span className="ml-auto font-mono text-muted-foreground">{versionsText(c)}</span>
                      {c['new-version'] && <FileText className="size-3.5 shrink-0 self-center text-faint" aria-hidden />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        {tab === 'changelogs' &&
          (changelogs.isPending ? (
            <Loading text="正在读取变更日志…" />
          ) : changelogs.isError ? (
            <p className="text-sm text-destructive">{errorMessage(changelogs.error)}</p>
          ) : (
            <ChangelogGroups groups={changelogs.data ?? []} emptyEntriesText={EMPTY_CHANGELOG} />
          ))}
        {tab === 'termlog' &&
          canReadTermLog &&
          (termlog.isPending ? (
            <Loading text="正在读取终端输出…" />
          ) : termlog.isError ? (
            <p className="text-sm text-destructive">{errorMessage(termlog.error)}</p>
          ) : termlog.data ? (
            <TermLog output={termlog.data} />
          ) : (
            <p className="text-sm text-muted-foreground">没有记录终端输出。</p>
          ))}
      </div>

      <PackageChangelogDialog node={node} change={lastPkg} open={!!pkg} onOpenChange={(o) => !o && setPkg(null)} />
    </ResponsiveDialog>
  )
}

function Loading({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> {text}
    </div>
  )
}

const TERM_CLASS: Record<TermStyle, string> = {
  bold: 'font-bold',
  dim: 'opacity-60',
  red: 'text-destructive',
  green: 'text-success-strong',
  yellow: 'text-warning-strong',
  blue: 'text-info',
  magenta: 'text-brand-strong',
  cyan: 'text-info',
}

export function TermLog({ output }: { output: string }) {
  return (
    <pre
      className="max-h-[55dvh] overflow-auto rounded-xl bg-foreground/[0.03] p-3 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ring-1 ring-border/60 ring-inset lg:max-h-[28rem] paper:bg-secondary/50"
      data-testid="apt-termlog"
    >
      {parseTermLog(output).map((s, i) =>
        s.styles.length ? (
          <span key={i} className={s.styles.map((st) => TERM_CLASS[st]).join(' ')}>
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </pre>
  )
}

/** Installed changelog of a package between two versions (GET apt/installed-changelog). */
function PackageChangelogDialog({
  node,
  change,
  open,
  onOpenChange,
}: {
  node: string
  change: AptPackageChange | null
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const range = change ? changelogRange(change) : {}
  const log = useAptInstalledChangelog(node, change?.package ?? '', range, { enabled: open && !!change })
  const entries = log.data ?? []
  const unlisted = range.to && entries.length > 0 && !entries.some((e) => e.version === range.to)
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={<span className="font-mono">{change?.package}</span>}
      description={change ? `${actionLabel(change.action)} ${versionsText(change)}` : undefined}
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      }
    >
      {log.isPending ? (
        <Loading text="正在读取变更日志…" />
      ) : log.isError ? (
        <p className="text-sm text-destructive">
          {isPveApiError(log.error) && log.error.status === 404 ? '没有变更日志：软件包未安装，或安装时没有带文档。' : errorMessage(log.error)}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{EMPTY_CHANGELOG}</p>
      ) : (
        <>
          {unlisted && <p className="mb-3 text-xs text-muted-foreground">变更日志里没有版本 {range.to}，只显示最新的一条。</p>}
          <ChangelogEntries entries={entries} />
        </>
      )}
    </ResponsiveDialog>
  )
}
