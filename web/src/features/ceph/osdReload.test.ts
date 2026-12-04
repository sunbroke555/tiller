import { afterEach, expect, it, vi } from 'vitest'

import { cephKeys } from '@/api/ceph'

import { reloadOsdTreeLater } from './OsdDialogs'

afterEach(() => vi.useRealTimers())

it('reads the OSD tree again 5 s and 15 s after creating an OSD (pve-manager 9.2.40)', () => {
  vi.useFakeTimers()
  const invalidateQueries = vi.fn()
  reloadOsdTreeLater({ invalidateQueries })
  vi.advanceTimersByTime(4_999)
  expect(invalidateQueries).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(invalidateQueries).toHaveBeenCalledTimes(1)
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: cephKeys.osd() })
  vi.advanceTimersByTime(10_000)
  expect(invalidateQueries).toHaveBeenCalledTimes(2)
})
