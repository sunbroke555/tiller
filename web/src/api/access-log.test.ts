// Shapes from pve-manager 9.3.1 PVE/API2/AccessLog.pm (no lab: pinned from the schema).

import { describe, expect, it } from 'vitest'

import { statsRows } from '@/features/node-summary/AccessLogStatsDialog'

import {
  EMPTY_ACCESS_LOG_FILTER,
  accessLogFilterCount,
  accessLogFilterParams,
  accessLogProblems,
  accessLogRangeParams,
  accessLogStatsNotices,
  accessLogStatusTone,
  drillDownFilter,
  isAccessLogBusy,
  uriPath,
  type AccessLogStats,
} from './access-log'
import { PveApiError } from './client'

describe('access log filters', () => {
  it('sends only the set fields, trimmed, booleans as 1', () => {
    expect(accessLogFilterParams(EMPTY_ACCESS_LOG_FILTER)).toEqual({})
    expect(
      accessLogFilterParams({ ...EMPTY_ACCESS_LOG_FILTER, search: ' root ', authId: 'root@pam', authIdExact: true, client: ' 10.0.0.5 ', method: 'PUT', path: '/nodes ' }),
    ).toEqual({ search: 'root', 'auth-id': 'root@pam', 'auth-id-exact': 1, client: '10.0.0.5', method: 'PUT', path: '/nodes' })
  })

  it('keeps a path group exactly, trailing spaces included', () => {
    expect(accessLogFilterParams({ ...EMPTY_ACCESS_LOG_FILTER, pathGroup: '/api2/json/nodes/{node} ' })).toEqual({ 'path-group': '/api2/json/nodes/{node} ' })
  })

  it('maps status classes and exact codes to min/max-status', () => {
    const status = (s: string) => accessLogFilterParams({ ...EMPTY_ACCESS_LOG_FILTER, status: s })
    expect(status('success')).toEqual({ 'max-status': 399 })
    expect(status('error')).toEqual({ 'min-status': 400 })
    expect(status('client-error')).toEqual({ 'min-status': 400, 'max-status': 499 })
    expect(status('server-error')).toEqual({ 'min-status': 500 })
    expect(status('404')).toEqual({ 'min-status': 404, 'max-status': 404 })
  })

  it('counts the fields in use', () => {
    expect(accessLogFilterCount(EMPTY_ACCESS_LOG_FILTER)).toBe(0)
    expect(accessLogFilterCount({ ...EMPTY_ACCESS_LOG_FILTER, authId: 'x', authIdExact: true, status: 'error' })).toBe(3)
  })

  it('lets until cover the selected minute', () => {
    expect(accessLogRangeParams({ since: 1_800_000_000, until: 1_800_003_600 })).toEqual({ since: 1_800_000_000, until: 1_800_003_659 })
    expect(accessLogRangeParams({})).toEqual({})
  })
})

describe('statistics drill-down', () => {
  it('narrows the list like the official window', () => {
    expect(drillDownFilter('clients', '192.168.0.10')).toEqual({ client: '192.168.0.10' })
    expect(drillDownFilter('clients', undefined)).toBeNull()
    expect(drillDownFilter('auth-ids', 'root@pam')).toEqual({ authId: 'root@pam', authIdExact: true })
    // Requests without a user: "-" with exact matching.
    expect(drillDownFilter('auth-ids', undefined)).toEqual({ authId: '-', authIdExact: true })
    expect(drillDownFilter('path-groups', '/api2/json/nodes/{node}/status')).toEqual({ pathGroup: '/api2/json/nodes/{node}/status' })
    expect(drillDownFilter('statuses', '500')).toEqual({ status: '500' })
    expect(drillDownFilter('statuses', undefined)).toBeNull()
  })

  const stats: AccessLogStats = {
    since: 1_800_000_000,
    until: 1_800_086_399,
    complete: 0,
    stopped: 'read-budget',
    total: { requests: 120, 'client-errors': 7, 'server-errors': 1, unauthenticated: 3 },
    'invalid-lines': 2,
    'dated-copies': ['access.log-20261201'],
    histogram: { start: 1_800_000_000, bucket: 300, counts: [{ requests: 4, 'client-errors': 1, 'server-errors': 0, unauthenticated: 0 }] },
    clients: { rows: [{ key: '10.0.0.5', requests: 100, 'client-errors': 5, 'server-errors': 1, unauthenticated: 0, last: 1_800_080_000 }], others: { requests: 20, 'client-errors': 2, 'server-errors': 0, unauthenticated: 3 }, tracked: 2, truncated: 1 },
    'auth-ids': { rows: [{ requests: 3, 'client-errors': 3, 'server-errors': 0, unauthenticated: 3, last: 1 }], others: { requests: 0, 'client-errors': 0, 'server-errors': 0, unauthenticated: 0 }, tracked: 1, truncated: 0 },
    'path-groups': { rows: [], others: { requests: 0, 'client-errors': 0, 'server-errors': 0 }, tracked: 0, truncated: 0 },
    statuses: { rows: [{ key: '200', requests: 112, 'client-errors': 0, 'server-errors': 0, last: 1 }, { requests: 1, 'client-errors': 0, 'server-errors': 0 }], others: { requests: 0, 'client-errors': 0, 'server-errors': 0 } },
  }

  it('lists rows with "others" last and only openable values linked', () => {
    const clients = statsRows(stats, 'clients')
    expect(clients.map((r) => [r.label, r.requests, !!r.drill])).toEqual([
      ['10.0.0.5', 100, true],
      ['其他值（超出单独统计的数量）', 20, false],
    ])
    expect(statsRows(stats, 'auth-ids')[0]).toMatchObject({ label: '（未登录）', drill: { authId: '-', authIdExact: true } })
    expect(statsRows(stats, 'statuses').map((r) => r.label)).toEqual(['200', '未知'])
    expect(statsRows(stats, 'path-groups')).toEqual([])
  })

  it('explains incomplete statistics', () => {
    expect(accessLogStatsNotices(stats)).toEqual([
      '达到单次扫描上限，统计不完整，实际数量可能更多。',
      '按日期命名的轮转日志未计入：access.log-20261201，实际数量可能更多。',
    ])
    expect(accessLogStatsNotices({ stopped: 'damaged', gaps: [{ file: 'access.log.3.gz', reason: 'damaged', start: 0 }] })[0]).toContain('access.log.3.gz')
  })
})

describe('access log helpers', () => {
  it('treats 503 as "another scan runs"', () => {
    const busy = new PveApiError({ status: 503, message: 'too many requests to the access log at once, try again later', method: 'GET', path: '/nodes/pve/access-log' })
    const denied = new PveApiError({ status: 403, message: 'Permission check failed', method: 'GET', path: '/nodes/pve/access-log' })
    expect(isAccessLogBusy(busy)).toBe(true)
    expect(isAccessLogBusy(denied)).toBe(false)
    expect(isAccessLogBusy(new Error('x'))).toBe(false)
  })

  it('tones rows by status and strips the query from paths', () => {
    expect(accessLogStatusTone(200)).toBeUndefined()
    expect(accessLogStatusTone(401)).toBe('warning')
    expect(accessLogStatusTone(502)).toBe('error')
    expect(accessLogStatusTone(undefined)).toBeUndefined()
    expect(uriPath('/api2/json/nodes?password=***')).toBe('/api2/json/nodes')
  })

  it('summarises gaps, dated copies and invalid lines', () => {
    expect(
      accessLogProblems({
        gaps: [
          { file: 'access.log.2.gz', reason: 'too-large', start: 0, end: 10 },
          { file: 'access.log.2.gz', reason: 'too-large', start: 20 },
        ],
        datedCopies: ['access.log-20261130'],
        invalidLines: 4,
      }),
    ).toEqual(['未能完整读取 access.log.2.gz。', '按日期命名的轮转日志不会被读取：access.log-20261130，更早的请求可能缺失。', '跳过了 4 行无法解析的日志。'])
    expect(accessLogProblems({ gaps: [], datedCopies: [], invalidLines: 0 })).toEqual([])
  })
})
