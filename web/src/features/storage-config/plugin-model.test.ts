// Generated dialogs for third-party storage plugins. The metadata mirrors
// GET /plugins/storage/plugin/{type} of libpve-storage-perl 9.1.26
// (API2/Plugins/Storage/Plugin.pm): optional/fixed from the plugin options,
// sensitive / x-advanced / x-hidden as 0|1, title / multiline from the
// property schema.

import { describe, expect, it } from 'vitest'

import type { StorageDef, StoragePluginMetadata } from '@/api/storage-config'

import { matchEntry, typeEntries } from './TypePickerDialog'
import {
  createPluginParams,
  fallbackLabel,
  initialPluginForm,
  pluginBackups,
  pluginFields,
  pluginHasContent,
  updatePluginParams,
  validatePluginForm,
} from './plugin-model'

const meta: StoragePluginMetadata = {
  type: 'acme',
  origin: 'custom',
  'display-name': 'ACME SAN',
  content: { supported: ['images', 'rootdir', 'backup', 'none'], default: ['images'] },
  schema: {
    nodes: { type: 'string', optional: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    disable: { type: 'boolean', optional: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    content: { type: 'string', optional: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    shared: { type: 'boolean', optional: 1, default: 0, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    'prune-backups': { type: 'string', optional: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    bwlimit: { type: 'string', optional: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 1 },
    'api-url': { type: 'string', title: 'API URL', optional: 0, fixed: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    'api-token': { type: 'string', title: 'API Token', optional: 0, sensitive: 1, 'x-advanced': 0, 'x-hidden': 0 },
    'ca-cert': { type: 'string', multiline: 1, optional: 1, sensitive: 0, 'x-advanced': 1, 'x-hidden': 0 },
    pool_name: { type: 'string', optional: 1, default: 'default', sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    'thin-provision': { type: 'boolean', optional: 1, default: 1, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    'io-timeout': { type: 'integer', minimum: 1, maximum: 600, optional: 1, sensitive: 0, 'x-advanced': 1, 'x-hidden': 0 },
    mode: { type: 'string', enum: ['fast', 'safe'], default: 'safe', optional: 0, sensitive: 0, 'x-advanced': 0, 'x-hidden': 0 },
    internal: { type: 'string', optional: 0, sensitive: 0, 'x-advanced': 0, 'x-hidden': 1 },
  },
}

describe('generated fields', () => {
  it('shared first, then by name; reserved and optional hidden ones left out', () => {
    expect(pluginFields(meta, true).map((f) => f.name)).toEqual([
      'shared',
      'api-token',
      'api-url',
      'ca-cert',
      'internal', // hidden but required: must stay settable on creation
      'io-timeout',
      'mode',
      'pool_name',
      'thin-provision',
    ])
    expect(pluginFields(meta, false).map((f) => f.name)).not.toContain('internal')
  })

  it('labels, kinds and flags', () => {
    const byName = Object.fromEntries(pluginFields(meta, false).map((f) => [f.name, f]))
    expect(byName['api-url']).toMatchObject({ label: 'API URL', kind: 'text', readOnly: true, required: true })
    expect(byName['api-token']).toMatchObject({ kind: 'password', sensitive: true, required: false })
    expect(byName['ca-cert']).toMatchObject({ kind: 'textarea', advanced: true })
    expect(byName['pool_name']).toMatchObject({ label: 'Pool Name', defaultText: 'default' })
    expect(byName['mode']).toMatchObject({ kind: 'enum', options: [{ value: 'fast', label: 'fast' }, { value: 'safe', label: 'safe' }] })
    expect(fallbackLabel('foo_bar-baz')).toBe('Foo Bar Baz')
    expect(pluginHasContent(meta, true)).toBe(true)
    expect(pluginBackups(meta)).toBe(true)
  })
})

describe('create', () => {
  it('defaults: content, booleans at their default, required enum preset; sensitive sent as typed', () => {
    const f = initialPluginForm(meta)
    expect(f.content).toEqual(['images'])
    expect(f.values).toMatchObject({ shared: false, 'thin-provision': true, mode: 'safe', 'api-token': '' })
    expect(validatePluginForm(meta, f, true)).toMatchObject({ storage: '请填写 ID', 'api-url': expect.any(String), 'api-token': expect.any(String) })

    const filled = { ...f, storage: 'acme1', values: { ...f.values, 'api-url': 'https://san', 'api-token': ' s3cret ', internal: 'x', 'io-timeout': '30' } }
    expect(validatePluginForm(meta, filled, true)).toEqual({})
    expect(createPluginParams(meta, filled)).toEqual({
      storage: 'acme1',
      type: 'acme',
      content: 'images',
      'api-url': 'https://san',
      'api-token': 's3cret',
      internal: 'x',
      'io-timeout': 30,
      mode: 'safe',
      'prune-backups': 'keep-all=1',
    })
  })

  it('checks numbers and none', () => {
    const f = { ...initialPluginForm(meta), storage: 'ab', content: ['none', 'images'] }
    f.values = { ...f.values, 'api-url': 'u', 'api-token': 't', internal: 'i', 'io-timeout': '0' }
    expect(validatePluginForm(meta, f, true)).toEqual({ content: expect.any(String), 'io-timeout': '最小为 1' })
  })
})

describe('update', () => {
  const def: StorageDef = {
    storage: 'acme1',
    type: 'acme',
    content: 'images,rootdir',
    'api-url': 'https://san',
    'thin-provision': 0,
    pool_name: 'p1',
    mode: 'fast',
    'prune-backups': 'keep-all=1',
    digest: 'abc',
  }

  it('unchanged: nothing to send', () => {
    expect(updatePluginParams(meta, initialPluginForm(meta, def), def)).toBeNull()
  })

  it('never sends type or fixed values; clears optional ones; a boolean back at its default is deleted; secrets only when typed', () => {
    const f = initialPluginForm(meta, def)
    expect(f.values['api-token']).toBe('')
    const next = { ...f, values: { ...f.values, pool_name: '', 'thin-provision': true, 'api-token': 'new', 'api-url': 'https://other' } }
    const params = updatePluginParams(meta, next, def)!
    expect(params).toEqual({ 'api-token': 'new', delete: 'pool_name,thin-provision', digest: 'abc' })
    expect(params).not.toHaveProperty('type')
  })

  it('disable and nodes', () => {
    const f = { ...initialPluginForm(meta, def), enable: false, nodes: ['n1'] }
    expect(updatePluginParams(meta, f, def)).toEqual({ disable: '1', nodes: 'n1', digest: 'abc' })
  })
})

describe('type picker', () => {
  it('lists built-in types, hides unsupported ones and adds third-party plugins', () => {
    const builtinPlugin: StoragePluginMetadata = { ...meta, type: 'dir', origin: 'builtin' }
    const entries = typeEntries(new Set(['nvmeof']), [meta, builtinPlugin])
    expect(entries.some((e) => e.type === 'nvmeof')).toBe(false)
    expect(entries.filter((e) => e.type === 'dir')).toHaveLength(1)
    expect(entries.at(-1)).toMatchObject({ type: 'acme', label: 'ACME SAN', group: 'custom' })
  })

  it('searches type, name, description and keywords', () => {
    const entries = typeEntries(new Set(), [])
    expect(entries.filter((e) => matchEntry(e, 'lun')).map((e) => e.type)).toEqual(expect.arrayContaining(['iscsi', 'lvm']))
    expect(entries.filter((e) => matchEntry(e, 'NVME namespace')).map((e) => e.type)).toEqual(expect.arrayContaining(['nvmeof']))
    expect(entries.filter((e) => matchEntry(e, 'samba')).map((e) => e.type)).toEqual(['cifs'])
  })
})
