import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccessLogPage } from '@/api/access-log'
import { PveApiError } from '@/api/client'

import { ACCESS_LOG_LIVE_INTERVAL, addProblems, useAccessLog } from './useAccessLog'

const entry = (time: number, uri = '/api2/json/version') => ({ time, 'utc-offset': 3600, client: '10.0.0.5', 'auth-id': 'root@pam', method: 'GET', uri, 'http-version': '1.1', status: 200, size: 120 })

const page = (p: Partial<AccessLogPage>): AccessLogPage => ({ entries: [], gaps: [], complete: 1, 'invalid-lines': 0, ...p })

const busy = () => new PveApiError({ status: 503, message: 'too many requests to the access log at once, try again later', method: 'GET', path: '/nodes/pve/access-log' })

beforeEach(() => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('addProblems', () => {
  it('accumulates gaps, deduplicates dated copies and sums invalid lines', () => {
    const a = addProblems({ gaps: [], datedCopies: [], invalidLines: 0 }, { gaps: [{ file: 'a.gz', reason: 'damaged', start: 1 }], 'dated-copies': ['x'], 'invalid-lines': 2 })
    const b = addProblems(a, { 'dated-copies': ['x', 'y'], 'invalid-lines': 1 })
    expect(b).toEqual({ gaps: [{ file: 'a.gz', reason: 'damaged', start: 1 }], datedCopies: ['x', 'y'], invalidLines: 3 })
  })
})

describe('useAccessLog', () => {
  it('loads the newest page, then older ones by next-cursor', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(page({ entries: [entry(30), entry(20)], 'next-cursor': 'c1', 'head-cursor': 'h1', 'searched-back-to': 20 }))
      .mockResolvedValueOnce(page({ entries: [entry(10)], 'invalid-lines': 1, 'dated-copies': ['access.log-20261101'] }))
    const { result } = renderHook(() => useAccessLog({ node: 'pve', params: { search: 'root' }, live: false, hold: true, reloadKey: 0, fetchPage }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchPage).toHaveBeenLastCalledWith('pve', { search: 'root' }, {})
    expect(result.current.rows.map((r) => r.time)).toEqual([30, 20])
    expect(result.current.atEnd).toBe(false)

    act(() => result.current.loadOlder())
    await waitFor(() => expect(result.current.rows).toHaveLength(3))
    expect(fetchPage).toHaveBeenLastCalledWith('pve', { search: 'root' }, { cursor: 'c1' })
    expect(result.current.atEnd).toBe(true)
    expect(result.current.invalidLines).toBe(1)
    expect(result.current.datedCopies).toEqual(['access.log-20261101'])
    // Nothing older left: no further request.
    act(() => result.current.loadOlder())
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it('retries the first page while another scan runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchPage = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce(page({ entries: [entry(5)] }))
    const { result } = renderHook(() => useAccessLog({ node: 'pve', params: {}, live: false, hold: true, reloadKey: 0, fetchPage }))
    await waitFor(() => expect(result.current.busy).toBe(true))
    expect(result.current.loading).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100)
    })
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
    expect(result.current.busy).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('reports other first-page errors', async () => {
    const denied = new PveApiError({ status: 403, message: 'Permission check failed', method: 'GET', path: '/nodes/pve/access-log' })
    const fetchPage = vi.fn().mockRejectedValue(denied)
    const { result } = renderHook(() => useAccessLog({ node: 'pve', params: {}, live: false, hold: true, reloadKey: 0, fetchPage }))
    await waitFor(() => expect(result.current.error).toBe(denied))
    expect(result.current.loading).toBe(false)
  })

  it('follows the log after the head-cursor and starts over on an incomplete live page', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(page({ entries: [entry(10)], 'head-cursor': 'h1' }))
      .mockResolvedValueOnce(page({ entries: [entry(12), entry(11)], 'head-cursor': 'h2', complete: 1 }))
      .mockResolvedValueOnce(page({ entries: [], complete: 0 }))
      .mockResolvedValueOnce(page({ entries: [entry(13)], 'head-cursor': 'h3' }))
    const { result } = renderHook(() => useAccessLog({ node: 'pve', params: {}, live: true, hold: false, reloadKey: 0, fetchPage }))
    await waitFor(() => expect(result.current.rows).toHaveLength(1))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_LOG_LIVE_INTERVAL)
    })
    await waitFor(() => expect(result.current.rows.map((r) => r.time)).toEqual([12, 11, 10]))
    expect(fetchPage).toHaveBeenNthCalledWith(2, 'pve', {}, { after: 'h1' })

    // Rotation: the live page is incomplete, so the list reloads from the top.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_LOG_LIVE_INTERVAL)
    })
    expect(fetchPage).toHaveBeenNthCalledWith(3, 'pve', {}, { after: 'h2' })
    await waitFor(() => expect(result.current.rows.map((r) => r.time)).toEqual([13]))
    expect(fetchPage).toHaveBeenNthCalledWith(4, 'pve', {}, {})
  })

  it('skips a live round while the node is busy', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(page({ entries: [entry(10)], 'head-cursor': 'h1' }))
      .mockRejectedValueOnce(busy())
      .mockResolvedValueOnce(page({ entries: [entry(11)], 'head-cursor': 'h2' }))
    const { result } = renderHook(() => useAccessLog({ node: 'pve', params: {}, live: true, hold: false, reloadKey: 0, fetchPage }))
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_LOG_LIVE_INTERVAL)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_LOG_LIVE_INTERVAL)
    })
    await waitFor(() => expect(result.current.rows.map((r) => r.time)).toEqual([11, 10]))
    expect(fetchPage).toHaveBeenNthCalledWith(3, 'pve', {}, { after: 'h1' })
  })
})
