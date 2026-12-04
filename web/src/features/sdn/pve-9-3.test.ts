// SDN changes of libpve-network-perl 1.6.9–1.6.15 / pve-manager 9.2.34–9.2.37:
// simple zone dedicated VRF + static routes, canonical DHCP ranges, DHCP DNS
// server family, VNet alias pattern, credentials never loaded, fabric VRF
// zones, WireGuard MTU / listen ports / status. Shapes from the 9.3.1 perl
// schemas (Zones/Plugin.pm, SubnetPlugin.pm, Fabrics.pm, Nodes/Fabric.pm).

import { describe, expect, it } from 'vitest'

import type { SdnDns, SdnFabricNode, SdnIpam, SdnSubnet, SdnZone } from '@/api/sdn'

import {
  canonicalIp,
  canonicalPropList,
  dnsForm,
  dnsUpdateParams,
  fabricCreateParams,
  fabricForm,
  fabricIfaceChoices,
  fabricNodeForm,
  fabricNodeUpdateParams,
  fabricRuntimeRows,
  formatStaticRoute,
  inCidr,
  ipamForm,
  ipamUpdateParams,
  newWireguardInterface,
  formatFabricInterface,
  parseFabricInterface,
  parseStaticRoutes,
  routeForm,
  subnetForm,
  subnetUpdateParams,
  validateDns,
  validateFabricNode,
  validateIpam,
  validateStaticRoute,
  validateSubnet,
  validateVnet,
  validateZone,
  vnetForm,
  vrfZoneIds,
  wireguardUsage,
  zoneCreateParams,
  zoneForm,
  zoneUpdateParams,
} from './model'

// GET /cluster/sdn/zones?pending=1 entry of a simple zone with a dedicated VRF (9.3.1).
const ZONE: SdnZone = {
  zone: 'z1',
  type: 'simple',
  ipam: 'pve',
  'dedicated-vrf': 1,
  'ct-zone': 16384,
  route: ['prefix=0.0.0.0/0,via=192.0.2.1', 'prefix=2001:db8:1::/48,via=fe80::1,iface=ens20,distance=10'],
  digest: 'zd',
}

describe('simple zones: dedicated VRF and static routes', () => {
  const vrf = { vrf: true }

  it('parses and prints routes in a fixed key order', () => {
    const routes = parseStaticRoutes(ZONE.route)
    expect(routes).toEqual([
      { prefix: '0.0.0.0/0', via: '192.0.2.1' },
      { prefix: '2001:db8:1::/48', via: 'fe80::1', iface: 'ens20', distance: 10 },
    ])
    expect(routes.map(formatStaticRoute)).toEqual(ZONE.route)
    expect(parseStaticRoutes('prefix=10.0.0.0/8,iface=wg0')).toEqual([{ prefix: '10.0.0.0/8', iface: 'wg0' }])
  })

  it('validates routes like StaticRouteEdit', () => {
    expect(validateStaticRoute(routeForm({ prefix: '0.0.0.0/0', via: '192.0.2.1' }))).toBeNull()
    expect(validateStaticRoute(routeForm({ prefix: '10.0.0.0/8' }))).toContain('至少')
    expect(validateStaticRoute(routeForm({ prefix: '2001:db8::/32', via: 'fe80::1' }))).toContain('链路本地')
    expect(validateStaticRoute(routeForm({ prefix: '10.0.0.0', via: '192.0.2.1' }))).toContain('CIDR')
    expect(validateStaticRoute({ ...routeForm({ prefix: '10.0.0.0/8', via: '192.0.2.1' }), distance: '256' })).toContain('1–255')
    expect(validateStaticRoute(routeForm({ prefix: '10.0.0.0/8', iface: 'a,b' }))).toContain('出接口')
  })

  it('create sends dedicated-vrf and routes only with the gate', () => {
    const f = { ...zoneForm(undefined, 'simple', vrf), zone: 'z2', 'dedicated-vrf': true }
    const routes = [routeForm({ prefix: '0.0.0.0/0', via: '192.0.2.1' })]
    expect(zoneCreateParams('simple', f, { vrf: true, routes })).toEqual({
      type: 'simple',
      zone: 'z2',
      ipam: 'pve',
      'dedicated-vrf': 1,
      route: ['prefix=0.0.0.0/0,via=192.0.2.1'],
    })
    // Older PVE: neither key.
    expect(zoneCreateParams('simple', f, { vrf: false, routes })).toEqual({ type: 'simple', zone: 'z2', ipam: 'pve' })
  })

  it('routes require the dedicated VRF', () => {
    const f = { ...zoneForm(ZONE, 'simple', vrf), 'dedicated-vrf': false }
    const routes = parseStaticRoutes(ZONE.route).map(routeForm)
    expect(validateZone('simple', f, false, { vrf: true, routes })).toHaveProperty('route')
    expect(validateZone('simple', f, false, { vrf: true, routes: [] })).toEqual({})
  })

  it('removing all routes and disabling the VRF in one edit', () => {
    const f = { ...zoneForm(ZONE, 'simple', vrf), 'dedicated-vrf': false }
    expect(zoneUpdateParams(ZONE, f, { vrf: true, routes: [] })).toEqual({ delete: 'dedicated-vrf,route', digest: 'zd' })
  })

  it('unchanged routes (other spelling) are not sent; changed ones replace the list', () => {
    const before = { ...ZONE, route: ['via=192.0.2.1,prefix=0.0.0.0/0'] }
    const routes = parseStaticRoutes(before.route).map(routeForm)
    expect(zoneUpdateParams(before, zoneForm(before, 'simple', vrf), { vrf: true, routes })).toBeNull()
    const more = [...routes, routeForm({ prefix: '10.9.0.0/16', iface: 'wg0' })]
    expect(zoneUpdateParams(before, zoneForm(before, 'simple', vrf), { vrf: true, routes: more })).toEqual({
      route: ['prefix=0.0.0.0/0,via=192.0.2.1', 'prefix=10.9.0.0/16,iface=wg0'],
      digest: 'zd',
    })
  })
})

describe('subnets: DHCP DNS server and canonical ranges', () => {
  const base = { ...subnetForm(undefined), cidr: '10.1.0.0/24' }

  it('DNS server must match the subnet family', () => {
    expect(validateSubnet({ ...base, 'dhcp-dns-server': '10.1.0.1' }, true)).toEqual({})
    expect(validateSubnet({ ...base, 'dhcp-dns-server': '2001:db8::53' }, true)).toHaveProperty('dhcp-dns-server')
  })

  it('ranges: no empty parts, no leading zeros, inside the subnet, ordered, no overlap', () => {
    const r = (a: string, b: string) => ({ 'start-address': a, 'end-address': b })
    const check = (ranges: ReturnType<typeof r>[]) => validateSubnet({ ...base, ranges }, true)
    expect(check([r('10.1.0.10', '10.1.0.20')])).toEqual({})
    expect(check([r('10.1.0.10', '')])).toHaveProperty('range-0', '起止地址都要填')
    expect(check([r('10.1.0.010', '10.1.0.20')])).toHaveProperty('range-0')
    expect(check([r('10.1.1.10', '10.1.1.20')])['range-0']).toContain('10.1.0.0/24')
    expect(check([r('10.1.0.30', '10.1.0.20')])).toHaveProperty('range-0')
    expect(check([r('10.1.0.10', '10.1.0.20'), r('10.1.0.15', '10.1.0.40')])).toHaveProperty('range-1')
  })

  it('IPv6 ranges are written canonically and compared canonically', () => {
    expect(canonicalIp('2001:DB8:0:0::0010')).toBe('2001:db8::10')
    expect(inCidr('2001:db8::10', '2001:db8::/64')).toBe(true)
    expect(inCidr('2001:db9::10', '2001:db8::/64')).toBe(false)
    // As 9.2.34+ stores them (Net::IP full form) — not a change.
    const before = {
      subnet: 'z1-2001:db8::-64',
      type: 'subnet',
      vnet: 'v1',
      cidr: '2001:db8::/64',
      'dhcp-range': [{ 'start-address': '2001:0db8:0000:0000:0000:0000:0000:0010', 'end-address': '2001:0db8:0000:0000:0000:0000:0000:0020' }],
      digest: 'sd',
    } as SdnSubnet
    expect(validateSubnet(subnetForm(before), false)).toEqual({})
    expect(subnetUpdateParams(before, subnetForm(before))).toBeNull()
    const f = { ...subnetForm(before), ranges: [{ 'start-address': '2001:DB8::10', 'end-address': '2001:db8::30' }] }
    expect(subnetUpdateParams(before, f)).toEqual({ 'dhcp-range': ['start-address=2001:db8::10,end-address=2001:db8::30'], digest: 'sd' })
  })
})

describe('VNet alias', () => {
  const v = (alias: string) => validateVnet({ ...vnetForm(undefined), vnet: 'v1', zone: 'z1', alias }, 'simple', true)
  it('allows letters, digits, spaces and the backend punctuation', () => {
    expect(v('Prod LAN (10.0.0.0/24) [a]')).toEqual({})
    expect(v('生产网络 1')).toEqual({})
  })
  it('rejects backslashes and whitespace other than spaces', () => {
    expect(v('a\\b')).toHaveProperty('alias')
    expect(v('a\tb')).toHaveProperty('alias')
    expect(v('a\nb')).toHaveProperty('alias')
    expect(v('a"b')).toHaveProperty('alias')
  })
})

describe('IPAM / DNS credentials are never loaded', () => {
  // The index returns credentials to SDN.Allocate users only (1.6.11).
  const ipam: SdnIpam = { ipam: 'nb', type: 'netbox', url: 'https://nb/api', token: 'secret', digest: 'id' }
  const dns: SdnDns = { dns: 'pdns', type: 'powerdns', url: 'http://pdns/api', key: 'secret', digest: 'dd' }

  it('starts with an empty token / key, which keeps the stored one', () => {
    expect(ipamForm(ipam, 'netbox').token).toBe('')
    expect(dnsForm(dns).key).toBe('')
    expect(validateIpam('netbox', ipamForm(ipam, 'netbox'), false)).toEqual({})
    expect(validateIpam('netbox', ipamForm(undefined, 'netbox'), true)).toHaveProperty('token')
    expect(validateDns(dnsForm(dns), false)).toEqual({})
    expect(ipamUpdateParams(ipam, ipamForm(ipam, 'netbox'))).toBeNull()
    expect(dnsUpdateParams(dns, dnsForm(dns))).toBeNull()
  })

  it('sends a typed token / key', () => {
    expect(ipamUpdateParams(ipam, { ...ipamForm(ipam, 'netbox'), token: 'new' })).toEqual({ token: 'new', digest: 'id' })
    expect(dnsUpdateParams(dns, { ...dnsForm(dns), key: 'new', ttl: '60' })).toEqual({ key: 'new', ttl: '60', digest: 'dd' })
  })
})

describe('fabrics in a zone VRF', () => {
  it('zones with a dedicated VRF are offered; zone only sent for OSPF / BGP', () => {
    expect(vrfZoneIds([{ zone: 'b', type: 'simple', 'dedicated-vrf': 1 }, { zone: 'a', type: 'simple' }, { zone: 'c', type: 'vlan', 'dedicated-vrf': 1 }])).toEqual(['b'])
    const f = { ...fabricForm(undefined, 'ospf'), id: 'o1', zone: 'z1' }
    f.values.ip_prefix = '10.20.0.0/24'
    expect(fabricCreateParams('ospf', f)).toMatchObject({ id: 'o1', protocol: 'ospf', zone: 'z1' })
    expect(fabricCreateParams('openfabric', { ...fabricForm(undefined, 'openfabric'), id: 'f1', zone: 'z1' })).not.toHaveProperty('zone')
  })

  it('no WireGuard interfaces for a fabric in a zone, except ones it already uses', () => {
    // GET /nodes/{node}/network: a WireGuard device has link-type wireguard.
    const net = [
      { iface: 'ens19', type: 'eth' },
      { iface: 'wg9', type: 'unknown', 'link-type': 'wireguard' },
    ]
    const all = fabricIfaceChoices(net, ['wg0'], { inZone: false, configured: [] })
    expect(all.map((c) => [c.value, c.wireguard])).toEqual([
      ['ens19', false],
      ['wg9', true],
      ['wg0', true],
    ])
    expect(fabricIfaceChoices(net, ['wg0'], { inZone: true, configured: ['wg0'] }).map((c) => c.value)).toEqual(['ens19', 'wg0'])
    const node = { ...fabricNodeForm(undefined), node_id: 'n1', ip: '10.20.0.1', interfaces: [parseFabricInterface('name=wg0')] }
    expect(validateFabricNode('ospf', node, true, { wireguardInZone: new Set(['wg0']) })).toHaveProperty('iface-0')
  })
})

describe('WireGuard fabric nodes', () => {
  // GET /cluster/sdn/fabrics/all?pending=1 (9.3.1: digest on every entry).
  const NODES: SdnFabricNode[] = [
    {
      fabric_id: 'wg',
      node_id: 'n1',
      protocol: 'wireguard',
      role: 'internal',
      interfaces: ['name=wg0,public_key=K0=,listen_port=51820,ip=10.9.0.1/24,mtu=1420', 'name=wg1,listen_port=51821'],
      peers: ['iface=wg0,node=n2,node_iface=wg0,type=internal', 'iface=wg0,node=ext,type=external'],
      digest: 'fd',
    },
    { fabric_id: 'wg2', node_id: 'n1', protocol: 'wireguard', role: 'internal', interfaces: ['name=wg5,listen_port=51822'] },
    { fabric_id: 'wg2', node_id: 'n2', protocol: 'wireguard', role: 'internal', interfaces: ['name=wg7,listen_port=51830'] },
  ]
  const node = NODES[0]!

  it('an unchanged node is not modified (key and item order do not matter)', () => {
    expect(fabricNodeUpdateParams(node, fabricNodeForm(node))).toBeNull()
    const f = fabricNodeForm(node)
    f.peers = [...f.peers].reverse()
    f.interfaces = [...f.interfaces].reverse()
    expect(fabricNodeUpdateParams(node, f)).toBeNull()
    expect(canonicalPropList(['b=2,a=1'])).toBe(canonicalPropList(['a=1,b=2']))
  })

  it('includes the current interfaces when only the endpoint or peers change', () => {
    const form = fabricNodeForm(node)
    form.endpoint = '192.0.2.1'
    expect(fabricNodeUpdateParams(node, form)?.interfaces).toHaveLength(2)
    form.endpoint = ''
    form.peers = form.peers.slice(1)
    expect(fabricNodeUpdateParams(node, form)).toMatchObject({
      interfaces: expect.arrayContaining([expect.stringContaining('mtu=1420')]),
      peers: form.peers,
    })
  })

  it('MTU is kept and changed with the interface', () => {
    const f = fabricNodeForm(node)
    expect(f.interfaces[0]).toMatchObject({ mtu: '1420', extra: { public_key: 'K0=' } })
    f.interfaces[0]!.mtu = '1380'
    expect(fabricNodeUpdateParams(node, f)).toMatchObject({
      interfaces: ['name=wg0,ip=10.9.0.1/24,listen_port=51820,mtu=1380,public_key=K0=', 'name=wg1,listen_port=51821'],
      protocol: 'wireguard',
      digest: 'fd',
    })
  })

  it('blocks an invalid MTU or listen port', () => {
    const f = fabricNodeForm(node)
    f.interfaces[0]!.mtu = '1200'
    expect(validateFabricNode('wireguard', f, false)['iface-0']).toContain('MTU')
    f.interfaces[0]!.mtu = ''
    f.interfaces[1]!.listen_port = ''
    expect(validateFabricNode('wireguard', f, false)['iface-1']).toContain('监听端口')
    f.interfaces[1]!.listen_port = '51820'
    expect(validateFabricNode('wireguard', f, false)['iface-1']).toContain('已被')
    f.interfaces[1]!.listen_port = '70000'
    expect(validateFabricNode('wireguard', f, false)['iface-1']).toContain('1–65535')
  })

  it('new interfaces skip used names and listen ports', () => {
    const usage = wireguardUsage(NODES, 'n1', 'wg')
    expect(usage).toEqual({ names: ['wg5'], ports: [51822] })
    const f = fabricNodeForm(node)
    const next = newWireguardInterface(f.interfaces, usage.names, usage.ports, true)
    expect(next).toMatchObject({ name: 'wg2', listen_port: '51823', mtu: '1420' })
    expect(newWireguardInterface([], [], [], false)).toMatchObject({ name: 'wg0', listen_port: '51820', mtu: '' })
  })
})

describe('fabric runtime rows', () => {
  it('WireGuard neighbors show keepalive and "-" for unreported values', () => {
    // GET /nodes/{node}/sdn/fabrics/{fabric}/neighbors (WireGuard).
    const rows = fabricRuntimeRows('wireguard', 'neighbors', [
      {
        name: 'n2 (wg0)',
        neighbor: '198.51.100.2:51820',
        interface: 'wg0',
        status: 'active',
        'public-key': 'K2=',
        'allowed-ips': '10.9.0.2/32',
        'latest-handshake': 1764800000,
        'bytes-rx': 2048,
        'bytes-tx': 1024,
        'persistent-keepalive': 25,
      },
      { interface: 'wg0', status: 'idle', 'public-key': 'K3=' },
    ])
    expect(rows[0]).toMatchObject({ title: 'n2 (wg0)', status: 'active' })
    expect(rows[0]!.facts).toEqual(expect.arrayContaining([{ label: '持久 Keepalive', value: '25 秒' }, { label: '接收', value: '2.0 KiB' }]))
    expect(rows[1]!.title).toBe('-')
    expect(rows[1]!.facts).toEqual(
      expect.arrayContaining([
        { label: 'Endpoint', value: '-' },
        { label: '最近握手', value: '-' },
        { label: '持久 Keepalive', value: '关闭' },
        { label: '发送', value: '-' },
        { label: '允许的 IP', value: '-' },
      ]),
    )
  })

  it('interfaces and FRR neighbors', () => {
    expect(fabricRuntimeRows('wireguard', 'interfaces', [{ name: 'wg0', state: 'up', 'listen-port': 51820 }])[0]).toEqual({
      title: 'wg0',
      status: 'up',
      facts: [
        { label: '类型', value: '-' },
        { label: '监听端口', value: '51820' },
        { label: '公钥', value: '-' },
      ],
    })
    expect(fabricRuntimeRows('ospf', 'neighbors', [{ neighbor: '10.0.0.2', status: 'Full', uptime: '1h' }])[0]).toEqual({
      title: '10.0.0.2',
      status: 'Full',
      facts: [{ label: '已连接', value: '1h' }],
    })
    expect(fabricRuntimeRows('ospf', 'routes', [{ route: '10.0.0.0/24', via: ['10.1.0.1', '10.1.0.2'] }])[0]!.facts[0]!.value).toBe('10.1.0.1, 10.1.0.2')
  })
})

describe('OSPF interface network type', () => {
  it('round-trips network_type for OSPF only', () => {
    const i = parseFabricInterface('name=ens19,ip=10.0.0.1/31,network_type=point-to-point')
    expect(i.network_type).toBe('point-to-point')
    expect(i.extra).toEqual({})
    expect(formatFabricInterface('ospf', i)).toBe('name=ens19,ip=10.0.0.1/31,network_type=point-to-point')
    expect(formatFabricInterface('openfabric', i)).toBe('name=ens19,ip=10.0.0.1/31')
    expect(formatFabricInterface('ospf', { ...i, network_type: '' })).toBe('name=ens19,ip=10.0.0.1/31')
  })
})
