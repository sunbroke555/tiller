// Paging and live follow of the API access log, after the controller of the
// official Proxmox.panel.AccessLogView: the newest page first, older pages by
// next-cursor, and in live mode the requests logged since the head-cursor.
// A live page that is incomplete (rotation) or that pushes the list past
// LIVE_LIMIT starts over. A 503 means another scan runs on the node: the
// first page retries by itself, live polling just skips a round.

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  fetchAccessLog,
  isAccessLogBusy,
  type AccessLogEntry,
  type AccessLogGap,
  type AccessLogPage,
} from '@/api/access-log'
import type { Params } from '@/api/client'

export const ACCESS_LOG_LIVE_INTERVAL = 3_000
/** Live mode starts over after adding this many requests, so an open view does not grow forever. */
export const ACCESS_LOG_LIVE_LIMIT = 5_000
const BUSY_RETRY = 2_000

export interface AccessLogRow extends AccessLogEntry {
  /** Stable React key (requests have no id of their own). */
  key: number
}

export interface AccessLogState {
  rows: AccessLogRow[]
  /** First page loading (nothing to show yet). */
  loading: boolean
  loadingOlder: boolean
  /** First page failed (other than busy). */
  error: unknown
  /** Waiting for another scan on the node to finish. */
  busy: boolean
  /** No older requests are left to look at. */
  atEnd: boolean
  searchedBackTo: number | undefined
  gaps: AccessLogGap[]
  datedCopies: string[]
  invalidLines: number
}

const INITIAL: AccessLogState = {
  rows: [],
  loading: true,
  loadingOlder: false,
  error: null,
  busy: false,
  atEnd: false,
  searchedBackTo: undefined,
  gaps: [],
  datedCopies: [],
  invalidLines: 0,
}

/** Problems of one more page added to the running totals. */
export function addProblems(
  s: Pick<AccessLogState, 'gaps' | 'datedCopies' | 'invalidLines'>,
  page: Pick<AccessLogPage, 'gaps' | 'dated-copies' | 'invalid-lines'>,
): Pick<AccessLogState, 'gaps' | 'datedCopies' | 'invalidLines'> {
  return {
    gaps: page.gaps?.length ? [...s.gaps, ...page.gaps] : s.gaps,
    datedCopies: page['dated-copies']?.length ? [...new Set([...s.datedCopies, ...page['dated-copies']])] : s.datedCopies,
    invalidLines: s.invalidLines + (page['invalid-lines'] ?? 0),
  }
}

export interface UseAccessLogOptions {
  node: string
  /** Filter and time range parameters; a change reloads. */
  params: Params
  live: boolean
  /** Live polling paused (user scrolled down, statistics open, paused). */
  hold: boolean
  reloadKey: number
  /** An older page failed (the list stays; loading more pauses until asked again). */
  onOlderError?: (error: unknown) => void
  /** Test hook: page fetcher. */
  fetchPage?: typeof fetchAccessLog
}

export function useAccessLog({ node, params, live, hold, reloadKey, onOlderError: onOlderErrorProp, fetchPage = fetchAccessLog }: UseAccessLogOptions) {
  const [state, setState] = useState<AccessLogState>(INITIAL)
  const onOlderError = useRef(onOlderErrorProp)
  useEffect(() => {
    onOlderError.current = onOlderErrorProp
  })
  const paramsKey = JSON.stringify(params)

  // Mutable control state, like the official controller's fields.
  const ctl = useRef({
    generation: 0,
    nextCursor: undefined as string | null | undefined,
    headCursor: undefined as string | undefined,
    olderRunning: false,
    olderFailed: false,
    newerRunning: false,
    liveRows: 0,
    keySeq: 0,
    params,
    retryTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  })

  const withKeys = useCallback((entries: AccessLogEntry[]): AccessLogRow[] => {
    const c = ctl.current
    return entries.map((e) => ({ ...e, key: ++c.keySeq }))
  }, [])

  const loadOlder = useCallback(() => {
    const c = ctl.current
    const cursor = c.nextCursor
    const first = cursor === undefined
    if (c.olderRunning || cursor === null) return
    c.olderRunning = true
    const generation = c.generation
    setState((s) => ({ ...s, loadingOlder: !first }))
    fetchPage(node, c.params, first ? {} : { cursor })
      .then((page) => {
        if (generation !== c.generation) return
        c.olderRunning = false
        c.olderFailed = false
        c.nextCursor = page['next-cursor'] ?? null
        if (first) c.headCursor = page['head-cursor']
        const rows = withKeys(page.entries ?? [])
        setState((s) => ({
          ...s,
          ...addProblems(s, page),
          rows: first ? rows : [...s.rows, ...rows],
          loading: false,
          loadingOlder: false,
          busy: false,
          error: null,
          atEnd: c.nextCursor === null,
          searchedBackTo: page['searched-back-to'] ?? s.searchedBackTo,
        }))
      })
      .catch((e: unknown) => {
        if (generation !== c.generation) return
        c.olderRunning = false
        const busy = isAccessLogBusy(e)
        if (first && busy) {
          // Another scan runs on the node: try again shortly.
          setState((s) => ({ ...s, busy: true }))
          c.retryTimer = setTimeout(() => generation === c.generation && loadOlder(), BUSY_RETRY)
          return
        }
        // Pause loading older pages after a real failure; a busy node may be asked again.
        c.olderFailed = !busy
        setState((s) => ({ ...s, loading: false, loadingOlder: false, busy, error: first ? e : s.error }))
        if (!first && !busy) onOlderError.current?.(e)
      })
  }, [node, fetchPage, withKeys])

  const reload = useCallback(
    (keepRows: boolean) => {
      const c = ctl.current
      c.generation++
      clearTimeout(c.retryTimer)
      c.nextCursor = undefined
      c.headCursor = undefined
      c.olderRunning = false
      c.olderFailed = false
      c.newerRunning = false
      c.liveRows = 0
      setState((s) => ({ ...INITIAL, rows: keepRows ? s.rows : [], loading: !keepRows || s.rows.length === 0 }))
      loadOlder()
    },
    [loadOlder],
  )

  const loadNewer = useCallback(() => {
    const c = ctl.current
    const head = c.headCursor
    if (c.newerRunning || !head) return
    c.newerRunning = true
    const generation = c.generation
    fetchPage(node, c.params, { after: head })
      .then((page) => {
        if (generation !== c.generation) return
        c.newerRunning = false
        const entries = page.entries ?? []
        c.liveRows += entries.length
        if (!page.complete || c.liveRows > ACCESS_LOG_LIVE_LIMIT) {
          reload(true)
          return
        }
        c.headCursor = page['head-cursor']
        const rows = withKeys(entries)
        setState((s) => ({ ...s, ...addProblems(s, page), rows: rows.length ? [...rows, ...s.rows] : s.rows }))
      })
      .catch((e: unknown) => {
        if (generation !== c.generation) return
        c.newerRunning = false
        // Busy: skip this round. Anything else (rotation, errors): start over, which surfaces lasting errors.
        if (!isAccessLogBusy(e)) reload(true)
      })
  }, [node, fetchPage, reload, withKeys])

  // (Re)load on node, filter, mode or explicit reload.
  useEffect(() => {
    ctl.current.params = JSON.parse(paramsKey) as Params
    reload(false)
    const c = ctl.current
    return () => {
      c.generation++
      clearTimeout(c.retryTimer)
    }
  }, [node, paramsKey, live, reloadKey, reload])

  // Live follow.
  useEffect(() => {
    if (!live || hold) return
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      const c = ctl.current
      if (c.headCursor) loadNewer()
      else if (c.nextCursor !== undefined && !c.olderRunning && !c.olderFailed) {
        // The log had no complete line yet: look again from the top.
        reload(true)
      }
    }
    const id = setInterval(tick, ACCESS_LOG_LIVE_INTERVAL)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [live, hold, loadNewer, reload])

  const canLoadOlder = () => {
    const c = ctl.current
    return !!c.nextCursor && !c.olderRunning && !c.olderFailed
  }

  return {
    ...state,
    /** Next older page (scrolling near the end, or the button). */
    loadOlder: () => {
      ctl.current.olderFailed = false
      loadOlder()
    },
    /** Called while scrolling: loads more only when that is not paused after an error. */
    loadMoreIfIdle: () => canLoadOlder() && loadOlder(),
  }
}
