import { describe, expect, it } from 'vitest'

import { DEFAULT_QUERY, activeFilterCount, applyGuestQuery, guestSortDirection, narrowGuests, readGuestQuery, sortGuests, writeGuestQuery } from './filter'

const g = (vmid: number, extra: Record<string, unknown> = {}) =>
  ({ vmid, name: `g${vmid}`, type: 'qemu', status: 'stopped', node: 'pve', ...extra }) as {
    vmid: number
    name: string
    type: string
    status: string
    node: string
    pool?: string
    tags?: string
    template?: number
    cpu?: number
    mem?: number
  }

const guests = [
  g(100, { tags: 'test;demo' }),
  g(101, { status: 'running', pool: 'lab', cpu: 0.5, mem: 10 }),
  g(200, { type: 'lxc', status: 'running', name: 'alpine', cpu: 0.1, mem: 50, tags: 'Demo' }),
  g(9000, { template: 1, name: 'tpl' }),
  g(300, { node: 'pve2', name: 'web-01' }),
]

describe('guest query in the URL', () => {
  it('reads defaults and values, ignoring junk', () => {
    expect(readGuestQuery(new URLSearchParams(''))).toEqual(DEFAULT_QUERY)
    const q = readGuestQuery(new URLSearchParams('filter=running&type=lxc&tag=Demo&tag=a;b&node=pve&pool=lab&q=x&sort=cpu'))
    expect(q).toEqual({ status: 'running', type: 'lxc', tags: ['demo', 'a', 'b'], node: 'pve', pool: 'lab', q: 'x', sort: 'cpu' })
    expect(readGuestQuery(new URLSearchParams('filter=bogus&type=bogus&sort=bogus'))).toEqual(DEFAULT_QUERY)
  })

  it('reads per-type templates and the old type=template links', () => {
    expect(readGuestQuery(new URLSearchParams('type=lxc&filter=template'))).toMatchObject({ type: 'lxc', status: 'template' })
    expect(readGuestQuery(new URLSearchParams('type=template'))).toMatchObject({ type: 'all', status: 'template' })
    expect(writeGuestQuery(new URLSearchParams(''), { ...DEFAULT_QUERY, type: 'qemu', status: 'template' }).toString()).toBe(
      'filter=template&type=qemu',
    )
  })

  it('writes only non-defaults and keeps other params', () => {
    const p = writeGuestQuery(new URLSearchParams('keep=1&tag=old'), { ...DEFAULT_QUERY, tags: ['demo'], type: 'qemu' })
    expect(p.toString()).toBe('keep=1&type=qemu&tag=demo')
    expect(activeFilterCount({ ...DEFAULT_QUERY, type: 'qemu', pool: 'x', sort: 'name' })).toBe(3)
  })

  it('round-trips sort direction without changing filters or old usage links', () => {
    const q = readGuestQuery(new URLSearchParams('keep=1&sort=cpu&dir=asc&type=lxc&tag=demo&q=web'))
    expect(guestSortDirection(q)).toBe('asc')
    expect(readGuestQuery(writeGuestQuery(new URLSearchParams('keep=1'), q))).toEqual(q)
    expect(writeGuestQuery(new URLSearchParams('keep=1'), q).get('keep')).toBe('1')
    expect(guestSortDirection(readGuestQuery(new URLSearchParams('sort=cpu')))).toBe('desc')
    expect(guestSortDirection(readGuestQuery(new URLSearchParams('sort=mem&dir=junk')))).toBe('desc')
    expect(writeGuestQuery(new URLSearchParams('sort=cpu&dir=asc'), DEFAULT_QUERY).toString()).toBe('')
    expect(writeGuestQuery(new URLSearchParams(), { ...DEFAULT_QUERY, direction: 'desc' }).toString()).toBe('dir=desc')
    expect(activeFilterCount({ ...DEFAULT_QUERY, direction: 'desc' })).toBe(1)
  })
})

describe('filtering', () => {
  it('narrows by type (with its templates), tag, node, pool and text', () => {
    const ids = (q: Partial<typeof DEFAULT_QUERY>) => narrowGuests(guests, { ...DEFAULT_QUERY, ...q }).map((x) => x.vmid)
    expect(ids({ type: 'qemu' })).toEqual([100, 101, 9000, 300])
    expect(ids({ type: 'lxc' })).toEqual([200])
    expect(ids({ tags: ['demo'] })).toEqual([100, 200])
    expect(ids({ tags: ['demo', 'test'] })).toEqual([100])
    expect(ids({ node: 'pve2' })).toEqual([300])
    expect(ids({ pool: 'lab' })).toEqual([101])
    expect(ids({ q: 'web' })).toEqual([300])
    expect(ids({ q: '200' })).toEqual([200])
    expect(ids({ q: 'demo g100' })).toEqual([100])
  })

  it('applies status and sorts', () => {
    const run = (q: Partial<typeof DEFAULT_QUERY>) => applyGuestQuery(guests, { ...DEFAULT_QUERY, ...q }).map((x) => x.vmid)
    expect(run({ status: 'running' })).toEqual([101, 200])
    expect(run({ status: 'stopped' })).toEqual([100, 300])
    expect(run({ status: 'template' })).toEqual([9000])
    expect(run({ status: 'template', type: 'qemu' })).toEqual([9000])
    expect(run({ status: 'template', type: 'lxc' })).toEqual([])
    expect(run({ status: 'stopped', type: 'qemu' })).toEqual([100, 300])
    expect(run({ sort: 'cpu' }).slice(0, 2)).toEqual([101, 200])
    expect(run({ sort: 'mem' }).slice(0, 2)).toEqual([200, 101])
    expect(run({ sort: 'name' })).toEqual([200, 100, 101, 9000, 300])
    expect(run({ sort: 'status' }).slice(0, 2)).toEqual([101, 200])
  })

  it('sorts names and IDs in both directions with stable ID tie-breaks', () => {
    const rows = [g(103, { name: 'web10' }), g(102, { name: 'WEB2' }), g(101, { name: 'web2' })]
    expect(sortGuests(rows, 'name', 'asc').map((x) => x.vmid)).toEqual([101, 102, 103])
    expect(sortGuests(rows, 'name', 'desc').map((x) => x.vmid)).toEqual([103, 101, 102])
    expect(sortGuests(rows, 'vmid', 'desc').map((x) => x.vmid)).toEqual([103, 102, 101])
    expect(rows.map((x) => x.vmid)).toEqual([103, 102, 101])
  })

  it('sorts nodes and tag sets naturally, keeping untagged guests last', () => {
    const rows = [g(103, { node: 'pve10', tags: 'z;b' }), g(102, { node: 'pve2' }), g(101, { node: 'pve1', tags: 'A;z' })]
    expect(sortGuests(rows, 'node', 'asc').map((x) => x.vmid)).toEqual([101, 102, 103])
    expect(sortGuests(rows, 'node', 'desc').map((x) => x.vmid)).toEqual([103, 102, 101])
    expect(sortGuests(rows, 'tags', 'asc').map((x) => x.vmid)).toEqual([101, 103, 102])
    expect(sortGuests(rows, 'tags', 'desc').map((x) => x.vmid)).toEqual([103, 101, 102])
  })

  it.each(['cpu', 'mem'] as const)('keeps unavailable %s readings last in both directions and treats zero as a value', (metric) => {
    const rows = [
      g(100, { [metric]: 999 }),
      g(101, { status: 'running', [metric]: 0 }),
      g(102, { status: 'running', [metric]: 0.5 }),
      g(103, { status: 'running' }),
      g(104, { status: 'running', [metric]: Number.NaN }),
      g(105, { status: 'running', template: 1, [metric]: 0.8 }),
    ]
    expect(sortGuests(rows, metric, 'asc').map((x) => x.vmid)).toEqual([101, 102, 100, 103, 104, 105])
    expect(sortGuests(rows, metric, 'desc').map((x) => x.vmid)).toEqual([102, 101, 100, 103, 104, 105])
  })

  it('distinguishes templates from stopped guests when sorting status', () => {
    const rows = [g(100, { template: 1 }), g(101), g(102, { status: 'paused' }), g(103, { status: 'running' })]
    expect(sortGuests(rows, 'status', 'asc').map((x) => x.vmid)).toEqual([103, 102, 101, 100])
    expect(sortGuests(rows, 'status', 'desc').map((x) => x.vmid)).toEqual([100, 101, 102, 103])
  })
})

describe('unique ID search', () => {
  const guests = [
    { vmid: 100, name: 'web', type: 'qemu', status: 'running', node: 'pve1', uid: 'k7m2q4x9b3n5p6r8t2v4' },
    { vmid: 101, name: 'db', type: 'qemu', status: 'running', node: 'pve1' },
  ]
  it('matches only the full uid', () => {
    expect(narrowGuests(guests, { ...DEFAULT_QUERY, q: 'k7m2q4x9b3n5p6r8t2v4' }).map((g) => g.vmid)).toEqual([100])
    expect(narrowGuests(guests, { ...DEFAULT_QUERY, q: ' K7M2Q4X9B3N5P6R8T2V4 ' }).map((g) => g.vmid)).toEqual([100])
    expect(narrowGuests(guests, { ...DEFAULT_QUERY, q: 'k7m2' })).toEqual([])
  })
})
