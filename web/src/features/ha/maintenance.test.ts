// HA node maintenance (pve-manager 9.2.33+ PUT /nodes/{node}/maintenance,
// pve-ha-manager 5.2.7+ LRM fields). No lab for 9.3: entries follow
// API2/HA/Status.pm, rejections PVE/CLI/ha_manager.pm and PVE/HA/Helpers.pm.

import { describe, expect, it } from 'vitest'

import type { HaStatusEntry } from '@/api/ha'

import { maintenanceChoice, maintenanceError, parseHaStatus } from './logic'

const STATUS: HaStatusEntry[] = [
  { id: 'quorum', node: 'n1', quorate: 1, status: 'OK', type: 'quorum' },
  { id: 'master', node: 'n1', status: 'n1 (active, Fri Dec  4 10:00:00 2026)', timestamp: 1796378400, type: 'master' },
  { 'armed-state': 'armed', id: 'fencing', node: 'n1', status: 'armed (CRM watchdog active)', type: 'fencing' },
  {
    id: 'lrm:n1',
    node: 'n1',
    status: 'n1 (active, watchdog active, Fri Dec  4 10:00:00 2026)',
    timestamp: 1796378400,
    type: 'lrm',
    'maintenance-requested': 0,
    'maintenance-request-queued': 1,
  },
  {
    id: 'lrm:n2',
    node: 'n2',
    status: 'n2 (maintenance mode, watchdog standby, Fri Dec  4 10:00:00 2026)',
    timestamp: 1796378400,
    type: 'lrm',
    'maintenance-requested': 1,
    'maintenance-request-queued': 0,
  },
  { id: 'lrm:n3', node: 'n3', status: 'n3 (unable to read lrm status)', type: 'lrm', 'maintenance-requested': 0, 'maintenance-request-queued': 0 },
  // An older HA stack without the fields.
  { id: 'lrm:n4', node: 'n4', status: 'n4 (idle, watchdog standby, Fri Dec  4 10:00:00 2026)', timestamp: 1796378400, type: 'lrm' },
]

const lrm = (node: string) => parseHaStatus(STATUS).lrms.find((l) => l.node === node)!

describe('LRM maintenance fields', () => {
  it('reads requested and queued flags', () => {
    expect([lrm('n1').maintenanceRequested, lrm('n1').maintenanceQueued, lrm('n1').maintenance]).toEqual([false, true, false])
    expect([lrm('n2').maintenanceRequested, lrm('n2').maintenanceQueued, lrm('n2').maintenance, lrm('n2').kind]).toEqual([true, false, true, 'maintenance'])
    expect([lrm('n4').maintenanceRequested, lrm('n4').maintenanceQueued]).toEqual([undefined, undefined])
  })
})

describe('maintenanceChoice', () => {
  it('offers enable or disable like the official HA status menu', () => {
    expect(maintenanceChoice(lrm('n3'), 'armed', false)).toEqual({ enable: null, disable: '没有请求维护模式' })
    expect(maintenanceChoice(lrm('n2'), 'armed', false)).toEqual({ enable: '已经请求了维护模式', disable: null })
    // The CRM ignores enable requests once disarming HA was requested; disabling stays possible.
    expect(maintenanceChoice(lrm('n3'), 'disarmed', false).enable).toContain('HA 已解除')
    expect(maintenanceChoice(lrm('n2'), 'disarming', false).disable).toBeNull()
    // A request still queued for the CRM, or one just sent: nothing until it is processed.
    expect(maintenanceChoice(lrm('n1'), 'armed', false).enable).toContain('等 CRM')
    expect(maintenanceChoice(lrm('n3'), 'armed', true).disable).toContain('等 CRM')
    expect(maintenanceChoice(undefined, 'armed', false).enable).toContain('没有被 HA 跟踪')
  })
})

describe('maintenanceError', () => {
  it('explains the CLI rejections and keeps the original text', () => {
    expect(maintenanceError("cannot enable maintenance mode for node 'n5' - not tracked by HA yet\n")).toMatch(/^节点还没有被 HA 跟踪.*not tracked by HA yet）$/)
    expect(maintenanceError("cannot enable maintenance mode for node 'n1' - HA stack is disarmed")).toContain('HA 已解除')
    expect(maintenanceError("cannot enable maintenance mode for node 'n3' - node is not online")).toContain('节点不在线')
    expect(maintenanceError('something else')).toBe('something else')
  })
})
