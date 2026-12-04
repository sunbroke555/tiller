// PVE 9.2.34+ (gate networkVrf): vrf and ip-forward of host interfaces,
// per-VRF duplicate gateway check, stricter option validation of
// libpve-common-perl 9.2.13–9.2.15. Shapes from PVE/API2/Network.pm 9.3.1.

import { describe, expect, it } from 'vitest'

import type { NetworkIface } from '@/api/node-network'

import {
  formFromIface,
  formToParams,
  gatewayConflict,
  ipForwardApplies,
  suggestIpForward,
  validateForm,
  validateVrf,
  vrfApplies,
  vrfBlockedReason,
  vrfZoneOptions,
} from './model'

// GET /nodes/{node}/network as 9.3.1 returns it: `vrf` interface-wide, `ip-forward` 0/1.
const IFACES: NetworkIface[] = [
  { iface: 'ens18', type: 'eth', active: 1 },
  { iface: 'ens19', type: 'eth', active: 1 },
  { iface: 'ens20', type: 'eth', active: 1, vrf: 'vrf_z1', 'ip-forward': 1, cidr: '192.0.2.2/24', gateway: '192.0.2.1' },
  { iface: 'ens21', type: 'eth', active: 1 },
  { iface: 'vmbr0', type: 'bridge', active: 1, bridge_ports: 'ens18', cidr: '10.0.0.5/24', gateway: '10.0.0.1' },
  { iface: 'bond0', type: 'bond', active: 1, slaves: 'ens19', bond_mode: 'active-backup' },
  { iface: 'up1', type: 'vlan', active: 1, 'vlan-raw-device': 'ens21', 'vlan-id': 10, 'ip-forward': 0 },
]
const existing = new Set(IFACES.map((i) => i.iface))
const find = (name: string) => IFACES.find((i) => i.iface === name)!

describe('VRF and IPv4 forwarding fields', () => {
  it('reads vrf and ip-forward into the form', () => {
    expect(formFromIface('eth', find('ens20'))).toMatchObject({ vrf: 'vrf_z1', ip_forward: '1' })
    expect(formFromIface('vlan', find('up1'))).toMatchObject({ vrf: '', ip_forward: '0' })
    expect(formFromIface('bridge', find('vmbr0'))).toMatchObject({ vrf: '', ip_forward: '' })
  })

  it('no VRF on bridge ports, bond slaves, OVS ports and bonds', () => {
    expect(vrfApplies('eth', 'ens18', IFACES)).toBe(false)
    expect(vrfApplies('eth', 'ens19', IFACES)).toBe(false)
    expect(vrfApplies('OVSPort', 'p1', IFACES)).toBe(false)
    expect(vrfApplies('OVSBond', 'bond1', IFACES)).toBe(false)
    expect(vrfApplies('vlan', 'up1', IFACES)).toBe(true)
    expect(vrfApplies('bridge', 'vmbr0', IFACES)).toBe(true)
    expect(vrfApplies('OVSIntPort', 'mgmt0', IFACES)).toBe(true)
    expect(vrfBlockedReason('eth', 'ens18', IFACES)).toContain('vmbr0')
    expect(vrfBlockedReason('eth', 'ens19', IFACES)).toContain('bond0')
  })

  it('no IPv4 forwarding on bridge ports (bond slaves may have it)', () => {
    expect(ipForwardApplies('eth', 'ens18', IFACES)).toBe(false)
    expect(ipForwardApplies('eth', 'ens19', IFACES)).toBe(true)
    expect(ipForwardApplies('OVSBond', 'bond1', IFACES)).toBe(false)
  })

  it('sends vrf / ip-forward only when managed, deletes cleared values', () => {
    const f = { ...formFromIface('vlan', find('up1')), vrf: 'vrf_z2', ip_forward: '1' as const }
    expect(formToParams(f, find('up1'), { vrf: true, ipForward: true })).toMatchObject({ vrf: 'vrf_z2', 'ip-forward': 1 })
    // Older PVE: neither parameter is sent.
    const old = formToParams(f, find('up1'))
    expect(old).not.toHaveProperty('vrf')
    expect(old).not.toHaveProperty('ip-forward')

    const cleared = { ...formFromIface('eth', find('ens20')), vrf: '', ip_forward: '' as const }
    expect(String(formToParams(cleared, find('ens20'), { vrf: true, ipForward: true }).delete).split(',')).toEqual(
      expect.arrayContaining(['vrf', 'ip-forward']),
    )
    const off = { ...formFromIface('eth', find('ens20')), ip_forward: '0' as const }
    expect(formToParams(off, find('ens20'), { vrf: true, ipForward: true })).toMatchObject({ vrf: 'vrf_z1', 'ip-forward': 0 })
  })

  it('validates the VRF name like the API pattern', () => {
    expect(validateVrf('vrf_z1')).toBeNull()
    expect(validateVrf('')).toBeNull()
    expect(validateVrf('-x')).not.toBeNull()
    expect(validateVrf('vrf with space')).not.toBeNull()
    expect(validateVrf('a'.repeat(16))).toBe('最多 15 个字符')
  })

  it('offers applied simple zones with a dedicated VRF on this node', () => {
    // GET /cluster/sdn/zones?running=1&type=simple
    const zones = [
      { zone: 'z1', type: 'simple', 'dedicated-vrf': 1 },
      { zone: 'z2', type: 'simple', 'dedicated-vrf': 1, nodes: 'pve2,pve3' },
      { zone: 'z3', type: 'simple' },
      { zone: 'z4', type: 'simple', 'dedicated-vrf': 1, nodes: 'pve1' },
    ]
    expect(vrfZoneOptions(zones, 'pve1').map((o) => o.value)).toEqual(['vrf_z1', 'vrf_z4'])
  })

  it('suggests IPv4 forwarding for a newly chosen VRF and withdraws it', () => {
    let s = { ip_forward: '' as const, suggested: false, chosen: false }
    const on = suggestIpForward(s, 'vrf_z1', '')
    expect(on).toEqual({ ip_forward: '1', suggested: true })
    expect(suggestIpForward({ ...s, ...on }, '', '')).toEqual({ ip_forward: '', suggested: false })
    // Unchanged VRF of an existing interface: no suggestion.
    expect(suggestIpForward(s, 'vrf_z1', 'vrf_z1')).toEqual({ ip_forward: '', suggested: false })
    // A deliberate choice is kept.
    s = { ip_forward: '', suggested: false, chosen: true }
    expect(suggestIpForward(s, 'vrf_z1', '')).toEqual({ ip_forward: '', suggested: false })
    expect(suggestIpForward({ ip_forward: '0', suggested: false, chosen: false }, 'vrf_z1', '')).toEqual({ ip_forward: '0', suggested: false })
  })
})

describe('validation of option values (libpve-common-perl 9.2.15)', () => {
  it('one default gateway per VRF', () => {
    expect(gatewayConflict(IFACES, 'up1', '', 'gateway')).toBe('vmbr0')
    expect(gatewayConflict(IFACES, 'up1', 'vrf_z1', 'gateway')).toBe('ens20')
    expect(gatewayConflict(IFACES, 'up1', 'vrf_z9', 'gateway')).toBeUndefined()

    const f = { ...formFromIface('vlan', find('up1')), cidr: '198.51.100.2/24', gateway: '198.51.100.1' }
    expect(validateForm(f, { create: false, existing, ifaces: IFACES }).gateway).toContain('vmbr0')
    expect(validateForm({ ...f, vrf: 'vrf_z9' }, { create: false, existing, ifaces: IFACES, vrf: true }).gateway).toBeUndefined()
    expect(validateForm({ ...f, vrf: 'vrf_z1' }, { create: false, existing, ifaces: IFACES, vrf: true }).gateway).toContain('ens20')
  })

  it('rejects line breaks, Mako tags and long OVS options', () => {
    const f = formFromIface('OVSIntPort', undefined, 'mgmt0')
    expect(validateForm({ ...f, ovs_bridge: 'vmbr1', ovs_options: 'tag=1\npre-up x' }, { create: true, existing }).ovs_options).toBe('不能包含换行')
    expect(validateForm({ ...f, ovs_bridge: 'vmbr1', ovs_options: '${x}' }, { create: true, existing }).ovs_options).toContain('<%')
    expect(validateForm({ ...f, ovs_bridge: 'vmbr1', ovs_options: 'x'.repeat(1025) }, { create: true, existing }).ovs_options).toContain('1024')
    expect(validateForm({ ...f, ovs_bridge: 'vmbr1', comments: 'a <% b %>' }, { create: true, existing }).comments).toContain('<%')
    expect(validateForm({ ...f, ovs_bridge: 'vmbr1', cidr: '10.0.0.2/24\r' }, { create: true, existing }).cidr).toBe('不能包含换行')
  })
})
