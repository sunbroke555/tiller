// PVE 9.2.26–9.3.1 storage features: volume types, NVMe over Fabrics, iSCSI
// multipath, content-dirs, nesting of LVM storages. Shapes follow
// libpve-storage-perl 9.1.26 (NVMeOFPlugin.pm, ISCSIPlugin.pm, API2/Storage).

import { describe, expect, it } from 'vitest'

import { parseContentDirs, type StorageDef, type StorageType } from '@/api/storage-config'

import {
  CONTENT_VALUE_LABEL,
  contentOptionLabel,
  contentOptions,
  contentSummary,
  createParams,
  fixedFields,
  initialForm,
  nestStorages,
  nvmePortalsError,
  nvmePortalValid,
  orderContent,
  portalIncomplete,
  preallocationActive,
  storageLocation,
  unmatchedErrorsMessage,
  updateParams,
  validateForm,
  type StorageForm,
} from './model'

const form = (type: StorageType, patch: Partial<StorageForm> = {}): StorageForm => ({ ...initialForm(type), ...patch })

describe('volume types in the content selector', () => {
  it('offers volume types after their generic type only in advanced mode', () => {
    expect(contentOptions(['images', 'rootdir', 'iso'], false)).toEqual(['images', 'rootdir', 'iso'])
    expect(contentOptions(['images', 'rootdir', 'iso'], true)).toEqual(['images', 'vm-vol', 'vm-state', 'rootdir', 'ct-vol', 'iso'])
    expect(contentOptionLabel('images', true)).toContain('全部 VM 卷')
    expect(contentOptionLabel('images', false)).toBe(CONTENT_VALUE_LABEL.images)
  })

  it('drops a volume type next to its generic type and keeps the option order', () => {
    const opts = contentOptions(['images', 'rootdir', 'iso'], true)
    expect(orderContent(['iso', 'vm-state', 'images'], opts)).toEqual(['images', 'iso'])
    expect(orderContent(['ct-vol', 'vm-state', 'vm-vol'], opts)).toEqual(['vm-vol', 'vm-state', 'ct-vol'])
  })

  it('sends a restricted content list and keeps it on edit', () => {
    const f = form('lvm', { storage: 'l', vgname: 'vg', content: ['vm-state'] })
    expect(createParams(f).content).toBe('vm-state')
    const def: StorageDef = { storage: 'l', type: 'lvm', vgname: 'vg', content: 'vm-vol,ct-vol', digest: 'd' }
    expect(initialForm('lvm', def).content).toEqual(['vm-vol', 'ct-vol'])
    expect(updateParams(initialForm('lvm', def), def)).toBeNull()
    expect(updateParams({ ...initialForm('lvm', def), content: ['vm-vol'] }, def)).toEqual({ content: 'vm-vol', digest: 'd' })
  })

  it('preallocation applies to storages restricted to VM volumes', () => {
    expect(preallocationActive(form('dir', { content: ['vm-vol'] }))).toBe(true)
    expect(preallocationActive(form('dir', { content: ['ct-vol', 'iso'] }))).toBe(false)
  })

  it('list labels: volume types by name, None for content=none', () => {
    expect(contentSummary('backup,vm-state,images', CONTENT_VALUE_LABEL)).toEqual(['虚拟机磁盘', 'VM 状态', '备份'])
    expect(contentSummary('none', CONTENT_VALUE_LABEL)).toEqual(['无'])
    expect(contentSummary(undefined, CONTENT_VALUE_LABEL)).toEqual([])
  })
})

describe('iSCSI', () => {
  it('sends managed-multipath only when switched on', () => {
    expect(createParams(form('iscsi', { storage: 'i', portal: '10.0.0.9', target: 'iqn.x' }))).not.toHaveProperty('managed-multipath')
    expect(createParams(form('iscsi', { storage: 'i', portal: '10.0.0.9', target: 'iqn.x', managedMultipath: true }))['managed-multipath']).toBe(1)
    const def: StorageDef = { storage: 'i', type: 'iscsi', portal: 'p', target: 't', content: 'images', 'managed-multipath': 1, digest: 'd' }
    expect(initialForm('iscsi', def).managedMultipath).toBe(true)
    expect(updateParams({ ...initialForm('iscsi', def), managedMultipath: false }, def)).toEqual({ delete: 'managed-multipath', digest: 'd' })
  })

  it('keeps LUN content restricted to volume types', () => {
    const def: StorageDef = { storage: 'i', type: 'iscsi', portal: 'p', target: 't', content: 'vm-vol', digest: 'd' }
    const f = initialForm('iscsi', def)
    expect(f.luns).toBe(true)
    expect(updateParams(f, def)).toBeNull()
    expect(updateParams({ ...f, luns: false }, def)).toEqual({ content: 'none', digest: 'd' })
  })

  it('waits for a complete portal (official SANUtils.portalIncomplete)', () => {
    for (const p of ['192.168', '10.0.0.', '[fd00::', 'host.', 'host:']) expect(portalIncomplete(p)).toBe(true)
    for (const p of ['10.0.0.1', ' 10.0.0.1 ', '10.0.0.1:3260', '[fd00::1]', 'san.lan']) expect(portalIncomplete(p)).toBe(false)
  })
})

describe('NVMe over Fabrics', () => {
  it('validates portals like the official dialog', () => {
    expect(nvmePortalValid('10.0.0.1')).toBe(true)
    expect(nvmePortalValid('10.0.0.1:4420')).toBe(true)
    expect(nvmePortalValid('[fd00::1]:8009')).toBe(true)
    expect(nvmePortalValid('fd00::1')).toBe(false)
    expect(nvmePortalValid('10.0.0.256')).toBe(false)
    expect(nvmePortalValid('10.0.0.1:0')).toBe(false)
    expect(nvmePortalValid('san.lan')).toBe(false)
    expect(nvmePortalsError('')).toBeNull()
    expect(nvmePortalsError('10.0.0.1, [fd00::2]:4420 10.0.0.3', true)).toBeNull()
    expect(nvmePortalsError('10.0.0.1, nope', true)).toContain('nope')
    expect(nvmePortalsError(' , ', true)).toContain(',')
  })

  it('create: subsystem, portals, content none unless namespaces are used', () => {
    const f = form('nvmeof', { storage: 'nv', subsysnqn: 'nqn.2014-08.org.example:sub1', portals: '10.0.0.1 10.0.0.2', discoveryPortal: '10.0.0.1' })
    expect(validateForm(f, true)).toEqual({})
    expect(createParams(f)).toEqual({
      storage: 'nv',
      type: 'nvmeof',
      subsysnqn: 'nqn.2014-08.org.example:sub1',
      portals: '10.0.0.1,10.0.0.2',
      content: 'none',
    })
    expect(createParams({ ...f, luns: true, fastIoFailTmo: -1 })).toMatchObject({ content: 'images', 'fast-io-fail-tmo': -1 })
  })

  it('validation: subsystem and a valid portal list are required', () => {
    const e = validateForm(form('nvmeof', { storage: 'nv', portals: '10.0.0.1, x', discoveryPortal: 'bad' }), true)
    expect(e.subsysnqn).toBeTruthy()
    expect(e.portals).toContain('x')
    expect(e['discovery-portal']).toBeTruthy()
    expect(validateForm(form('nvmeof', { storage: 'nv', subsysnqn: 'n', portals: '10.0.0.1', fastIoFailTmo: -2 }), true)['fast-io-fail-tmo']).toBeTruthy()
  })

  it('edit: never sends the subsystem or type; portals and timeout change', () => {
    const def: StorageDef = { storage: 'nv', type: 'nvmeof', subsysnqn: 'nqn.x', portals: '10.0.0.1,10.0.0.2', content: 'images', digest: 'd' }
    const f = initialForm('nvmeof', def)
    expect(f.luns).toBe(true)
    expect(updateParams({ ...f, portals: '10.0.0.2 10.0.0.1' }, def)).toBeNull()
    expect(updateParams({ ...f, portals: '10.0.0.3', fastIoFailTmo: 30 }, def)).toEqual({ portals: '10.0.0.3', 'fast-io-fail-tmo': '30', digest: 'd' })
    expect(fixedFields(def)).toEqual([{ label: '子系统', value: 'nqn.x' }])
    expect(storageLocation(def)).toBe('nqn.x')
  })
})

describe('content-dirs', () => {
  it('accepts the string (9.1.17+) and the object shape', () => {
    expect(parseContentDirs('iso=isos,backup=dumps')).toEqual({ iso: 'isos', backup: 'dumps' })
    expect(parseContentDirs({ iso: 'isos' })).toEqual({ iso: 'isos' })
    expect(parseContentDirs(undefined)).toEqual({})
    const rows = fixedFields({ storage: 'd', type: 'dir', path: '/srv', 'content-dirs': 'iso=isos' })
    expect(rows.at(-1)).toEqual({ label: '内容子目录', value: 'iso=isos' })
    expect(fixedFields({ storage: 'd', type: 'dir', path: '/srv', 'content-dirs': { iso: 'isos' } }).at(-1)?.value).toBe('iso=isos')
  })
})

describe('storage list', () => {
  const defs: StorageDef[] = [
    { storage: 'a-lvm', type: 'lvm', vgname: 'vg', base: 'san1:0.0.1.scsi-36' },
    { storage: 'local', type: 'dir' },
    { storage: 'orphan', type: 'lvm', vgname: 'vg2', base: 'gone:lun' },
    { storage: 'san1', type: 'iscsi' },
    { storage: 'z-lvm', type: 'lvm', vgname: 'vg3', base: 'san1:0.0.2.scsi-37' },
  ]

  it('shows LVM storages below their base storage', () => {
    expect(nestStorages(defs).map(({ def, child }) => `${child ? '  ' : ''}${def.storage}`)).toEqual(['local', 'orphan', 'san1', '  a-lvm', '  z-lvm'])
  })

  it('keeps chains and cycles visible at the top level', () => {
    const cyc: StorageDef[] = [
      { storage: 'x', type: 'lvm', base: 'y:1' },
      { storage: 'y', type: 'lvm', base: 'x:1' },
    ]
    expect(nestStorages(cyc).map((r) => [r.def.storage, r.child])).toEqual([
      ['x', false],
      ['y', false],
    ])
  })
})

describe('failed save', () => {
  it('lists field errors that no shown field displays', () => {
    expect(unmatchedErrorsMessage('Parameter verification failed.', { storage: 'exists' }, new Set(['storage']))).toBeNull()
    expect(unmatchedErrorsMessage('Parameter verification failed.', { preallocation: 'bad', storage: 'x' }, new Set(['storage']))).toBe(
      'Parameter verification failed.\npreallocation：bad',
    )
  })
})
