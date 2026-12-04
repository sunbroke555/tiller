import { describe, expect, it } from 'vitest'

import { compareVersions, featureSupport, packageFeatureSupport } from './pve-features'

describe('compareVersions', () => {
  it('compares numeric parts, not strings', () => {
    expect(compareVersions('9.2.25', '9.2.4')).toBe(1)
    expect(compareVersions('9.2.4', '9.2.4')).toBe(0)
    expect(compareVersions('9.1.15', '9.2.14')).toBe(-1)
    expect(compareVersions('7.0.14-28', '7.0.14-6')).toBe(1)
  })

  it('treats missing parts as zero and splits on any non-digit', () => {
    expect(compareVersions('9.2', '9.2.0')).toBe(0)
    expect(compareVersions('2.12-9+pmx4', '2.12-9')).toBe(1)
  })
})

describe('featureSupport', () => {
  it('reports the boundary version as supported', () => {
    expect(featureSupport('cephHealthMute', '9.2.12')).toBe('supported')
    expect(featureSupport('cephHealthMute', '9.2.11')).toBe('unsupported')
    expect(featureSupport('guestAgentStats', '9.1.15')).toBe('unsupported')
  })

  it('is unknown without a version', () => {
    expect(featureSupport('journalFilters', undefined)).toBe('unknown')
  })
})

describe('PVE 9.3 features', () => {
  it('uses the installed package when APT has a newer candidate', () => {
    const row = { Package: 'libpve-storage-perl', CurrentState: 'Installed', OldVersion: '9.1.19', Version: '9.1.26' }
    expect(packageFeatureSupport('storageRemoveDigest', [row])).toBe('unsupported')
    expect(packageFeatureSupport('iscsiManagedMultipath', [row])).toBe('supported')
    expect(packageFeatureSupport('storageRemoveDigest', [{ ...row, CurrentState: 'ConfigFiles' }])).toBe('unknown')
  })

  it('gates on the versions from the changelogs', () => {
    expect(featureSupport('accessLog', '9.2.30')).toBe('unsupported')
    expect(featureSupport('accessLog', '9.2.31')).toBe('supported')
    expect(featureSupport('san', '9.3.1')).toBe('supported')
    expect(featureSupport('nvmeof', '9.2.37')).toBe('unsupported')
    expect(featureSupport('agentSyncTime', '9.2.24')).toBe('supported')
    expect(featureSupport('lxcMigrateConfigCheck', '6.1.23')).toBe('unsupported')
  })
})
