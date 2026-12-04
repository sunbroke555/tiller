// SAN logic against responses shaped like libpve-storage-perl 9.1.26
// (API2/SAN/Cluster.pm, SAN/Node.pm, ISCSI.pm, NVMeOF.pm, Multipath.pm).

import { describe, expect, it } from 'vitest'

import type { IscsiTargetSession, SanLun, SanStatus, SanStorageDef } from '@/api/san'

import {
  canEnableMultipath,
  canWipeLun,
  clusterLunMultipathKind,
  connectionParams,
  connectionWwids,
  entryEligible,
  entryErrors,
  entryFormFrom,
  entryParams,
  existingConnection,
  fcReady,
  filterLuns,
  findLunVolume,
  groupIscsiSessions,
  hasExternalPluginStorage,
  identityList,
  lunBlocked,
  lunReportLabel,
  lunSearchText,
  lunStateAdvice,
  lunStateGroups,
  lunStateRows,
  lvmStorageParams,
  multipathSummary,
  multipathText,
  nodeRestriction,
  nodesIncludeScanNode,
  nvmePortalValid,
  pathColumns,
  pathCount,
  pathDetail,
  portalIncomplete,
  portalSuggestions,
  reuseConflict,
  sanNodeRows,
  setupBlocker,
  setupLuns,
  setupSummary,
  shouldRemoveConnection,
  stateDisplay,
  usageText,
  validateNvmePortals,
  validateStorageId,
  validateWwid,
  wipeConfirmText,
  wipeDisabledReason,
  wwidMismatch,
} from './model'

const WWID_A = '3600a098038314c6f6c5d4a7a4d6f6c41'
const WWID_B = '3600a098038314c6f6c5d4a7a4d6f6c42'
const NVME = 'eui.0025385b71b0a2f1'

/** GET /cluster/san/status of a three-node cluster. */
const STATUS: SanStatus = {
  nodes: {
    pve1: { state: 'ok', time: 1764800000, 'iscsi-initiator-name': 'iqn.1993-08.org.debian:01:aaa', 'nvme-host-nqn': 'nqn.2014-08.org.nvmexpress:uuid:1' },
    pve2: { state: 'unavailable', error: 'multipathd is not running', 'nvme-host-nqn': 'nqn.2014-08.org.nvmexpress:uuid:2' },
    pve3: { state: 'no-report' },
  },
  luns: [
    {
      wwid: WWID_A,
      explicit: 0,
      'multipath-storage': 'san-base',
      'used-by-storage': 'san',
      size: 107374182400,
      state: 'degraded',
      nodes: {
        pve1: { state: 'optimal', 'paths-active': 2, 'paths-total': 2, 'paths-expected': 2 },
        pve2: { state: 'degraded', 'paths-active': 1, 'paths-total': 1, 'paths-expected': 2 },
        pve3: { state: 'unknown' },
      },
    },
    { wwid: WWID_B, explicit: 1, name: 'fc-lun', state: 'optimal', nodes: { pve1: { state: 'optimal', 'paths-active': 4, 'paths-total': 4 } } },
    { wwid: NVME, explicit: 0, native: 1, state: 'unknown', nodes: {} },
  ],
}

/** GET /nodes/pve1/san/luns */
const LUNS: SanLun[] = [
  {
    devpath: '/dev/dm-3',
    size: 107374182400,
    transport: 'iscsi',
    vendor: 'NETAPP',
    model: 'LUN C-Mode',
    state: 'optimal',
    'paths-total': 2,
    'paths-active': 2,
    'paths-expected': 2,
    'path-list': [
      { device: 'sdb', state: 'active', 'checker-state': 'ready', address: '10.0.0.1:3260' },
      { device: 'sdc', state: 'active', 'checker-state': 'ready', address: '10.0.1.1:3260' },
    ],
    usage: 'lvm',
    vgname: 'san',
    'by-id': `/dev/disk/by-id/dm-uuid-mpath-${WWID_A}`,
    'used-by-storage': 'san',
    wwid: WWID_A,
    multipath: 'storage',
    'multipath-storage': 'san-base',
    'iscsi-target': 'iqn.1992-08.com.netapp:sn.1',
    'iscsi-lun': 0,
  },
  {
    devpath: '/dev/sdd',
    size: 53687091200,
    transport: 'fc',
    'paths-total': 2,
    'paths-active': 2,
    'path-list': [
      { device: 'sdd', state: 'running', 'host-wwpn': '0x10000090fa000001', 'target-wwpn': '0x500a098000000001' },
      { device: 'sde', state: 'running', 'host-wwpn': '0x10000090fa000002', 'target-wwpn': '0x500a098000000002' },
    ],
    usage: 'unused',
    'by-id': '/dev/disk/by-id/wwn-0x600a098038314c6f6c5d4a7a4d6f6c43',
    wwid: '3600a098038314c6f6c5d4a7a4d6f6c43',
    multipath: 'none',
    state: 'optimal',
  },
  {
    devpath: '/dev/nvme1n1',
    size: 214748364800,
    transport: 'nvme-tcp',
    usage: 'other',
    detail: 'xfs',
    'used-by-process': '4242 (kvm)',
    'used-by-guest': 105,
    wwid: NVME,
    multipath: 'native',
    'nvme-subsystem': 'nqn.2014-08.org.example:subsys1',
    'nvme-nsid': 1,
    'paths-total': 2,
    'paths-active': 1,
    'path-list': [
      { device: 'nvme1', state: 'live', 'ana-state': 'optimized', address: 'traddr=10.0.0.5,trsvcid=4420' },
      { device: 'nvme2', state: 'connecting', 'ana-state': 'inaccessible', address: 'traddr=10.0.1.5,trsvcid=4420' },
    ],
    state: 'degraded',
  },
]

describe('states and path counts', () => {
  it('labels every reported state and falls back to the raw word', () => {
    expect(stateDisplay('degraded')).toEqual({ tone: 'warn', label: '降级' })
    expect(stateDisplay('no-report')?.label).toBe('无最新报告')
    expect(stateDisplay('logged-in')?.label).toBe('已连接')
    expect(stateDisplay('deleting (no IO)')?.label).toBe('断开中')
    expect(stateDisplay('weird')).toEqual({ tone: 'unknown', label: 'weird' })
    expect(stateDisplay(undefined)).toBeNull()
  })

  it('counts usable out of the existing or expected paths', () => {
    expect(pathCount({ 'paths-active': 1, 'paths-total': 1, 'paths-expected': 2 })).toBe('1/2')
    expect(pathCount({ 'paths-active': 2, 'paths-total': 4 })).toBe('2/4')
    expect(pathCount({ 'paths-active': 0, 'paths-total': 0 })).toBeUndefined()
    expect(pathCount({ 'paths-total': 2 })).toBeUndefined()
    expect(pathDetail({ 'paths-active': 1, 'paths-total': 1, 'paths-expected': 2 })).toBe('1 条路径中 1 条可用，期望 2 条')
    expect(pathDetail({ 'paths-active': 2, 'paths-total': 2 })).toContain('未设置期望路径数')
  })

  it('shows counts instead of words, failed with its count, unmapped optimal without tone', () => {
    expect(lunReportLabel({ state: 'optimal', 'paths-active': 2, 'paths-total': 2 })).toEqual({ tone: 'ok', text: '2/2' })
    expect(lunReportLabel({ state: 'failed', 'paths-active': 0, 'paths-total': 2 })).toEqual({ tone: 'err', text: '失败 (0/2)' })
    expect(lunReportLabel({ state: 'optimal', 'paths-active': 1, 'paths-total': 1 }, true)).toEqual({ tone: 'plain', text: '1/1' })
    expect(lunReportLabel({ state: 'missing' })).toEqual({ tone: 'err', text: '缺失' })
    expect(lunReportLabel({})).toBeNull()
  })

  it('groups the nodes of a LUN by state and hides optimal ones next to a problem', () => {
    const groups = lunStateGroups(STATUS.luns[0]!)
    expect(groups.map((g) => [g.text, g.nodes])).toEqual([
      ['1/2', ['pve2']],
      ['未知', ['pve3']],
    ])
    expect(lunStateGroups(STATUS.luns[1]!)).toEqual([{ tone: 'ok', text: '4/4', state: 'optimal', nodes: null }])
    expect(lunStateGroups(STATUS.luns[2]!)).toEqual([{ tone: 'unknown', text: '未知', state: 'unknown', nodes: null }])
  })
})

describe('multipath and nodes', () => {
  it('names the multipath kinds', () => {
    expect(multipathText('storage', 'san-base')).toBe('存储 san-base')
    expect(multipathText('storage')).toBe('存储')
    expect(multipathText('pending')).toBe('等待中')
    expect(clusterLunMultipathKind(STATUS.luns[0]!)).toBe('storage')
    expect(clusterLunMultipathKind(STATUS.luns[1]!)).toBe('manual')
    expect(clusterLunMultipathKind(STATUS.luns[2]!)).toBe('native')
    expect(clusterLunMultipathKind({ explicit: 0 })).toBe('unmanaged')
  })

  it('marks nodes that report no initiator name as missing open-iscsi', () => {
    const rows = sanNodeRows(STATUS)
    expect(rows.map((r) => [r.node, r.iscsiMissing])).toEqual([
      ['pve1', false],
      ['pve2', true],
      ['pve3', false],
    ])
    expect(identityList(rows, 'iscsi-initiator-name')).toBe('iqn.1993-08.org.debian:01:aaa')
    expect(identityList(rows, 'nvme-host-nqn').split('\n')).toHaveLength(2)
  })
})

describe('LUN list', () => {
  it('describes the user of a LUN', () => {
    expect(usageText(LUNS[0]!)).toBe('san')
    expect(usageText(LUNS[1]!)).toBe('未发现使用')
    expect(usageText(LUNS[2]!)).toBe('VM 105')
    expect(usageText({ ...LUNS[2]!, 'used-by-guest': undefined })).toBe('进程 4242 (kvm)')
    expect(usageText({ usage: 'other', detail: 'zfs_member' })).toBe('zfs_member')
  })

  it('searches names, users, targets, path addresses and WWPNs', () => {
    const find = (q: string) => filterLuns(LUNS, q, lunSearchText).map((r) => r.devpath)
    expect(find('netapp:sn.1')).toEqual(['/dev/dm-3'])
    expect(find('0x500a098000000002')).toEqual(['/dev/sdd'])
    expect(find('KVM')).toEqual(['/dev/nvme1n1'])
    expect(find('105')).toEqual(['/dev/nvme1n1'])
    expect(find('')).toHaveLength(3)
  })

  it('shows only the path columns some path reports', () => {
    expect(pathColumns(LUNS[1]!['path-list']!).map(([k]) => k)).toEqual(['device', 'state', 'host-wwpn', 'target-wwpn'])
    expect(pathColumns(LUNS[2]!['path-list']!).map(([k]) => k)).toEqual(['device', 'state', 'ana-state', 'address'])
  })

  it('wipes only unused LUNs with a by-id path, as root@pam', () => {
    expect(canWipeLun(LUNS[1]!, true)).toBe(true)
    expect(canWipeLun(LUNS[1]!, false)).toBe(false)
    expect(canWipeLun(LUNS[0]!, true)).toBe(false)
    expect(canWipeLun(LUNS[2]!, true)).toBe(false)
    expect(canWipeLun({ ...LUNS[1]!, 'by-id': undefined }, true)).toBe(false)
    expect(wipeDisabledReason(LUNS[0]!, true)).toBe('存储 san 正在使用')
    expect(wipeDisabledReason(LUNS[1]!, false)).toBe('只有 root@pam 可以擦除')
  })

  it('asks about storage plugins when a third-party storage exists, also a disabled one', () => {
    const storages: Pick<SanStorageDef, 'type'>[] = [{ type: 'dir' }, { type: 'iscsidirect' }, { type: 'nvmeof' }]
    expect(hasExternalPluginStorage(storages)).toBe(false)
    expect(hasExternalPluginStorage([...storages, { type: 'blockbridge' }])).toBe(true)
    expect(wipeConfirmText({ external: true, nvme: false })).toBe('没有其他主机或存储插件在使用这个 LUN')
    expect(wipeConfirmText({ external: false, nvme: true })).toBe('没有其他主机在使用这个命名空间')
  })

  it('enables multipath only for FC LUNs without a map', () => {
    expect(canEnableMultipath(LUNS[1]!)).toBe(true)
    expect(canEnableMultipath(LUNS[0]!)).toBe(false)
    expect(canEnableMultipath({ multipath: 'none', transport: 'iscsi' })).toBe(false)
  })
})

describe('multipath entry', () => {
  it('offers LUNs without a map or with an unmanaged one, never NVMe', () => {
    expect(LUNS.filter(entryEligible).map((r) => r.devpath)).toEqual(['/dev/sdd'])
    expect(entryEligible({ multipath: 'unmanaged', transport: 'sas', wwid: '35000c500a1b2c3d4' })).toBe(true)
  })

  it('refuses a WWID that is only part of a listed one or differs in case', () => {
    const fc = LUNS[1]!.wwid
    expect(wwidMismatch(fc, LUNS)).toBe(false)
    expect(wwidMismatch(fc.slice(0, 10), LUNS)).toBe(true)
    expect(wwidMismatch(fc.toUpperCase(), LUNS)).toBe(true)
    // a WWID only other nodes see, or part of an NVMe WWID the list does not offer
    expect(wwidMismatch('36001405abcdef', LUNS)).toBe(false)
    expect(wwidMismatch('eui.0025', LUNS)).toBe(false)
    expect(validateWwid(fc.slice(0, 10), LUNS)).toBe('请从列表选择 LUN，或输入完整的 WWID')
    expect(validateWwid('-abc', [])).toContain('不能以 - 开头')
    expect(validateWwid('8:16', [])).not.toBeNull()
    expect(validateWwid(NVME, [])).toContain('原生多路径')
    expect(validateWwid('36001405abcdef', [])).toBeNull()
  })

  it('validates alias, no-path-retry and expected paths', () => {
    expect(entryErrors({ wwid: 'x', alias: '-bad', nodes: [], noPathRetry: 'later', pathsExpected: 0 })).toEqual({
      alias: expect.any(String),
      'no-path-retry': expect.any(String),
      'paths-expected': expect.any(String),
    })
    expect(entryErrors({ wwid: 'x', alias: 'mpath-a', nodes: [], noPathRetry: '12', pathsExpected: 2 })).toEqual({})
  })

  it('adds with only the set values, and edits with delete for cleared ones and the digest', () => {
    expect(entryParams({ wwid: ` ${WWID_B} `, alias: 'fc-lun', nodes: ['pve2', 'pve1'], noPathRetry: 'queue', pathsExpected: null })).toEqual({
      wwid: WWID_B,
      alias: 'fc-lun',
      nodes: 'pve1,pve2',
      'no-path-retry': 'queue',
    })
    const original = { wwid: WWID_B, alias: 'fc-lun', nodes: 'pve1', 'no-path-retry': 'fail', digest: 'abc' }
    const form = entryFormFrom(original)
    expect(form).toEqual({ wwid: WWID_B, alias: 'fc-lun', nodes: ['pve1'], noPathRetry: 'fail', pathsExpected: null })
    expect(entryParams({ ...form, alias: '', nodes: [], pathsExpected: 4 }, original)).toEqual({
      'no-path-retry': 'fail',
      'paths-expected': 4,
      delete: 'alias,nodes',
      digest: 'abc',
    })
  })
})

describe('guided setup', () => {
  const storages: SanStorageDef[] = [
    { storage: 'local', type: 'dir', content: 'iso,vztmpl' },
    { storage: 'san-base', type: 'iscsi', portal: '10.0.0.1', target: 'iqn.1992-08.com.netapp:sn.1', content: 'none', 'managed-multipath': 1, digest: 'd1' },
    { storage: 'raw', type: 'iscsi', portal: '10.0.0.2:3260', target: 'iqn.2005-10.org.freenas.ctl:raw', content: 'images' },
    { storage: 'off', type: 'iscsi', portal: '10.0.0.3', target: 'iqn.x:off', content: 'none', disable: 1 },
    { storage: 'nvme-base', type: 'nvmeof', subsysnqn: 'nqn.2014-08.org.example:subsys1', portals: '10.0.0.5:4420,10.0.1.5:4420', content: 'none' },
    { storage: 'san', type: 'lvm', vgname: 'san', base: `san-base:0.0.0.scsi-${WWID_A}`, shared: 1, content: 'images,rootdir' },
  ]

  it('needs storage allocation, storage audit and, for FC, Sys.Modify', () => {
    const all = { allocate: true, audit: true, sysModify: true }
    expect(setupBlocker('iscsi', all)).toBeNull()
    expect(setupBlocker('iscsi', { ...all, allocate: false })).toContain('Datastore.Allocate')
    expect(setupBlocker('nvmeof', { ...all, audit: false })).toContain('Datastore.Audit')
    expect(setupBlocker('fc', { ...all, sysModify: false })).toContain('Sys.Modify')
    expect(setupBlocker('iscsi', { ...all, sysModify: false })).toBeNull()
  })

  it('checks storage IDs', () => {
    expect(validateStorageId('san2', storages)).toBeNull()
    expect(validateStorageId('san', storages)).toContain('已被使用')
    expect(validateStorageId('2san', storages)).not.toBeNull()
    expect(validateStorageId('', storages)).not.toBeNull()
  })

  it('waits for complete portals and validates NVMe portals', () => {
    expect(portalIncomplete('192.168')).toBe(true)
    expect(portalIncomplete('192.168.1.')).toBe(true)
    expect(portalIncomplete('[fd00::1')).toBe(true)
    expect(portalIncomplete('san.example.com:')).toBe(true)
    expect(portalIncomplete('192.168.1.10')).toBe(false)
    expect(portalIncomplete('san.example.com')).toBe(false)
    expect(nvmePortalValid('10.0.0.5')).toBe(true)
    expect(nvmePortalValid('10.0.0.5:8009')).toBe(true)
    expect(nvmePortalValid('[fd00::5]:4420')).toBe(true)
    expect(nvmePortalValid('10.0.0.5:70000')).toBe(false)
    expect(nvmePortalValid('fd00::5')).toBe(false)
    expect(nvmePortalValid('san.example.com')).toBe(false)
    expect(validateNvmePortals('10.0.0.5:4420, [fd00::5]:4420', true)).toBeNull()
    expect(validateNvmePortals(',;', true)).toContain('无效的门户')
    expect(validateNvmePortals('10.0.0.5 nope', true)).toContain('"nope"')
  })

  it('suggests the portals of enabled storages, NVMe without the I/O port', () => {
    expect(portalSuggestions(storages, 'iscsi')).toEqual([
      { portal: '10.0.0.1', storages: 'san-base' },
      { portal: '10.0.0.2:3260', storages: 'raw' },
    ])
    expect(portalSuggestions(storages, 'nvmeof')).toEqual([
      { portal: '10.0.0.5', storages: 'nvme-base' },
      { portal: '10.0.1.5', storages: 'nvme-base' },
    ])
  })

  it('reuses one managed storage of the target and explains every conflict', () => {
    const base = { type: 'iscsi' as const, selectedNodes: ['pve1'], scanNode: 'pve1' }
    expect(existingConnection(storages, 'iscsi', 'iqn.1992-08.com.netapp:sn.1')?.storage).toBe('san-base')
    expect(reuseConflict(storages, { ...base, target: 'iqn.1992-08.com.netapp:sn.1' })).toBeNull()
    expect(reuseConflict(storages, { ...base, target: 'iqn.new' })).toBeNull()
    expect(reuseConflict(storages, { ...base, target: 'iqn.2005-10.org.freenas.ctl:raw' })).toContain('直接使用这个 target 的 LUN')
    expect(reuseConflict(storages, { ...base, target: 'iqn.x:off' })).toContain('已被禁用')
    const unmanaged = storages.map((s) => (s.storage === 'san-base' ? { ...s, 'managed-multipath': 0 as const } : s))
    expect(reuseConflict(unmanaged, { ...base, target: 'iqn.1992-08.com.netapp:sn.1' })).toContain('启用「多路径」')
    const restricted = storages.map((s) => (s.storage === 'san-base' ? { ...s, nodes: 'pve1,pve2' } : s))
    expect(reuseConflict(restricted, { ...base, target: 'iqn.1992-08.com.netapp:sn.1', scanNode: 'pve3' })).toContain('在节点 pve3 上不可用')
    expect(reuseConflict(restricted, { ...base, target: 'iqn.1992-08.com.netapp:sn.1', selectedNodes: ['pve1', 'pve3'] })).toContain('不是在所有选中的节点上')
    const twice = [...storages, { storage: 'dup', type: 'iscsi', target: 'iqn.1992-08.com.netapp:sn.1', content: 'none' }]
    expect(reuseConflict(twice, { ...base, target: 'iqn.1992-08.com.netapp:sn.1' })).toContain('san-base、dup')
    expect(reuseConflict(storages, { ...base, type: 'nvmeof', target: 'nqn.2014-08.org.example:subsys1' })).toBeNull()
  })

  it('restricts to the selected nodes unless all are selected', () => {
    expect(nodeRestriction(['pve2', 'pve1', 'pve3'], ['pve1', 'pve2', 'pve3'])).toBe('')
    expect(nodeRestriction(['pve2', 'pve1'], ['pve1', 'pve2', 'pve3'])).toBe('pve1,pve2')
    expect(nodesIncludeScanNode(['pve2'], 'pve1')).toContain('pve1')
    expect(nodesIncludeScanNode([], 'pve1')).toBeNull()
  })

  it('adds the connection storage with content none', () => {
    expect(connectionParams({ type: 'iscsi', id: 'vm-san-base', target: 'iqn.t', portal: ' 10.0.0.1 ', portals: '', nodes: 'pve1,pve2' })).toEqual({
      type: 'iscsi',
      storage: 'vm-san-base',
      content: 'none',
      portal: '10.0.0.1',
      target: 'iqn.t',
      'managed-multipath': 1,
      nodes: 'pve1,pve2',
    })
    expect(connectionParams({ type: 'nvmeof', id: 'n-base', target: 'nqn.s', portal: '10.0.0.5', portals: ' 10.0.0.5:4420 ', nodes: '' })).toEqual({
      type: 'nvmeof',
      storage: 'n-base',
      content: 'none',
      subsysnqn: 'nqn.s',
      portals: '10.0.0.5:4420',
    })
  })

  it('removes the added connection storage of a closed setup only while unchanged and unused', () => {
    const created = connectionParams({ type: 'iscsi', id: 'x-base', target: 'iqn.t', portal: '10.0.0.9', portals: '', nodes: 'pve2,pve1' })
    const connection = { storage: 'x-base', target: 'iqn.t', nodes: 'pve1,pve2', created }
    // GET /storage adds digest and shared, and may order the node list differently
    const listed: SanStorageDef = { ...created, storage: 'x-base', type: 'iscsi', nodes: 'pve1,pve2', digest: 'd', shared: 1 }
    expect(shouldRemoveConnection([listed], connection)?.digest).toBe('d')
    expect(shouldRemoveConnection([{ ...listed, content: 'images' }], connection)).toBeNull()
    expect(shouldRemoveConnection([listed, { storage: 'x', type: 'lvm', base: 'x-base:0.0.1.scsi-36' }], connection)).toBeNull()
    expect(shouldRemoveConnection([], connection)).toBeNull()
    expect(shouldRemoveConnection([listed], { ...connection, created: undefined })).toBeNull()
  })

  it('finds the LUNs and volume of the connection', () => {
    const volumes = [
      { volid: `san-base:0.0.0.dm-uuid-mpath-${WWID_A}`, size: 1 },
      { volid: `nvme-base:nvme-${NVME}`, size: 2 },
      { volid: 'other:0.0.1.scsi-36001405' },
    ]
    expect(connectionWwids(volumes)).toEqual([WWID_A, NVME])
    expect(findLunVolume(volumes, 'iscsi', WWID_A)?.volid).toBe(`san-base:0.0.0.dm-uuid-mpath-${WWID_A}`)
    expect(findLunVolume(volumes, 'nvmeof', NVME)?.volid).toBe(`nvme-base:nvme-${NVME}`)
    expect(findLunVolume(volumes, 'iscsi', WWID_B)).toBeUndefined()
    const iscsi = { storage: 'san-base', target: 'iqn.other', nodes: '' }
    expect(setupLuns(LUNS, { type: 'iscsi', connection: iscsi, wwids: [WWID_A] }).map((r) => r.wwid)).toEqual([WWID_A])
    expect(setupLuns(LUNS, { type: 'iscsi', connection: { ...iscsi, target: 'iqn.1992-08.com.netapp:sn.1' } })).toHaveLength(1)
    expect(setupLuns(LUNS, { type: 'iscsi' })).toEqual([])
    expect(setupLuns(LUNS, { type: 'nvmeof', connection: { storage: 'n', target: 'nqn.2014-08.org.example:subsys1', nodes: '' } })).toHaveLength(1)
    expect(setupLuns(LUNS, { type: 'fc' }).map((r) => r.devpath)).toEqual(['/dev/sdd'])
  })

  it('excludes LUNs with data or users; FC needs a map with a by-id name', () => {
    expect(LUNS.map(lunBlocked)).toEqual([true, false, true])
    expect(fcReady(LUNS[1]!)).toBe(false)
    expect(fcReady({ multipath: 'manual', 'by-id': '/dev/disk/by-id/dm-uuid-mpath-3600' })).toBe(true)
    expect(fcReady({ multipath: 'pending', 'by-id': '/dev/disk/by-id/x' })).toBe(false)
  })

  it('adds a shared LVM storage, with nodes and volume chain only when set', () => {
    expect(lvmStorageParams({ storage: 'vm', vgname: 'vm', volumeChain: false, nodes: '' }, 'vm-base:0.0.0.dm-uuid-mpath-36')).toEqual({
      type: 'lvm',
      storage: 'vm',
      vgname: 'vm',
      shared: 1,
      content: 'images,rootdir',
      base: 'vm-base:0.0.0.dm-uuid-mpath-36',
    })
    expect(lvmStorageParams({ storage: 'vm', vgname: 'vg0', volumeChain: true, nodes: 'pve1' })).toMatchObject({ nodes: 'pve1', 'snapshot-as-volume-chain': 1 })
  })

  it('summarises the setup', () => {
    const values = { storage: 'fcvm', vgname: 'fcvm', volumeChain: true, nodes: '' }
    const rows = setupSummary({ type: 'fc', values, lun: LUNS[1]!, scanNode: 'pve1', formatSize: (n) => `${n}` })
    expect(Object.fromEntries(rows.map((r) => [r.key, r.value]))).toMatchObject({
      多路径: '显式条目，由本向导添加',
      期望路径数: expect.stringContaining('pve1'),
      节点: '全部（不限制）',
      允许快照作为卷链: '是',
    })
    const connection = { storage: 'vm-base', target: 't', nodes: 'pve1', created: {} }
    const iscsiRows = setupSummary({ type: 'iscsi', values: { ...values, nodes: 'pve1' }, lun: LUNS[0]!, connection, scanNode: 'pve1', formatSize: () => '' })
    expect(iscsiRows.find((r) => r.key === 'iSCSI 存储')?.value).toBe('vm-base（由本向导添加）')
    expect(multipathSummary('iscsi', LUNS[1]!, connection)).toBe('存储 vm-base')
    expect(multipathSummary('nvmeof', LUNS[2]!)).toBe('原生')
  })

  it('reports the new storage LUN state per node, pending first, then the advice', () => {
    const rows = lunStateRows(
      { nodes: {}, luns: [{ wwid: WWID_A, explicit: 0, state: 'missing', nodes: { pve2: { state: 'missing' }, pve1: { state: 'optimal' }, pve3: { state: 'missing' } } }] },
      WWID_A,
      'pve1,pve2',
    )
    expect(rows.map((r) => r.node)).toEqual(['pve1', 'pve2'])
    expect(lunStateAdvice(rows, { storage: 'san', pending: true, kind: 'iscsi' })).toBe('已添加存储 san。正在等待这些节点报告LUN：pve2。')
    expect(lunStateAdvice(rows, { storage: 'san', pending: false, kind: 'fc' })).toContain('重新扫描光纤通道主机')
    expect(lunStateAdvice(rows, { storage: 'san', pending: false, kind: 'nvmeof' })).toContain('子系统')
    expect(lunStateAdvice([], { storage: 'san', pending: false, kind: 'iscsi' })).toBe('已添加存储 san。')
  })
})

describe('iSCSI sessions', () => {
  const sessions: IscsiTargetSession[] = [
    { target: 'iqn.a', portal: '10.0.0.1:3260', 'session-id': 1, state: 'logged-in', 'kernel-state': 'LOGGED_IN', 'used-by-storage': 'san-base', devices: [{ devpath: '/dev/sdb', lun: 0 }] },
    { target: 'iqn.a', portal: '10.0.1.1:3260', 'session-id': 2, state: 'recovering', 'kernel-state': 'FAILED', devices: [{ devpath: '/dev/sdc', lun: 0 }] },
    { target: 'iqn.b', portal: '10.0.2.1:3260', state: 'not-connected', devices: [] },
  ]

  it('groups the portals by target and searches devices', () => {
    expect(groupIscsiSessions(sessions).map((g) => [g.target, g.sessions.length])).toEqual([
      ['iqn.a', 2],
      ['iqn.b', 1],
    ])
    expect(groupIscsiSessions(sessions, '/dev/sdc').map((g) => g.sessions.map((s) => s.portal))).toEqual([['10.0.1.1:3260']])
    expect(groupIscsiSessions(sessions, 'SAN-BASE')).toHaveLength(1)
  })
})
