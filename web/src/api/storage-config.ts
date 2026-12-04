// API of the storage-config area (数据中心 → 存储配置): storage.cfg entries
// (GET/POST /storage, GET/PUT/DELETE /storage/{id}) and the scan helpers of
// the add dialog (/nodes/{node}/scan/*). Types follow `pvesh usage /storage -v`.

import { useQuery, type UseQueryOptions } from '@tanstack/react-query'

import { del, get, p, post, put, type Params } from './client'
import type { PveBool } from './types'

// ------------------------------------------------------------------ types

/**
 * Built-in storage plugin types Tiller has dialogs for (POST /storage
 * `type`). nvmeof needs PVE ≥ 9.2.38 (gate `nvmeof`); third-party plugins
 * come from GET /plugins/storage/plugin (gate `storagePluginSchemas`).
 */
export const STORAGE_TYPES = [
  'dir',
  'lvm',
  'lvmthin',
  'btrfs',
  'zfspool',
  'nfs',
  'cifs',
  'cephfs',
  'rbd',
  'iscsi',
  'iscsidirect',
  'nvmeof',
  'zfs',
  'pbs',
  'esxi',
] as const
export type StorageType = (typeof STORAGE_TYPES)[number]

export function isStorageType(t: string | undefined): t is StorageType {
  return !!t && (STORAGE_TYPES as readonly string[]).includes(t)
}

/**
 * One storage.cfg entry (GET /storage, GET /storage/{id}). Only the keys of
 * its type are present; secrets (password, keyring, encryption-key) are never
 * returned in clear (encryption-key shows the key fingerprint).
 */
export interface StorageDef {
  storage: string
  type: string
  digest?: string
  content?: string
  nodes?: string
  disable?: PveBool
  shared?: PveBool
  'prune-backups'?: string
  'max-protected-backups'?: number
  path?: string
  server?: string
  port?: number
  export?: string
  share?: string
  subdir?: string
  domain?: string
  username?: string
  options?: string
  smbversion?: string
  vgname?: string
  thinpool?: string
  base?: string
  saferemove?: PveBool
  /** LVM: "[discard=<1|0>]" (libpve-storage-perl ≥ 9.1.12). */
  'on-volume-remove'?: string
  pool?: string
  blocksize?: string
  sparse?: PveBool
  portal?: string
  target?: string
  iscsiprovider?: string
  comstar_tg?: string
  comstar_hg?: string
  lio_tpg?: string
  nowritecache?: PveBool
  monhost?: string
  'fs-name'?: string
  namespace?: string
  krbd?: PveBool
  fuse?: PveBool
  datastore?: string
  fingerprint?: string
  'encryption-key'?: string
  'master-pubkey'?: string
  'skip-cert-verification'?: PveBool
  preallocation?: string
  'snapshot-as-volume-chain'?: PveBool
  bwlimit?: string
  /** iSCSI: multipath maps for the LUNs (libpve-storage-perl ≥ 9.1.19). */
  'managed-multipath'?: PveBool
  /** NVMe over Fabrics: subsystem NQN (fixed). */
  subsysnqn?: string
  /** NVMe over Fabrics: TCP portals, comma separated. */
  portals?: string
  /** NVMe over Fabrics: seconds before I/O through a reconnecting path fails (default 120). */
  'fast-io-fail-tmo'?: number
  /**
   * Per-content subdirectories ("iso=isos,backup=dumps"). Older PVE returned
   * an object, libpve-storage-perl ≥ 9.1.17 the string: use parseContentDirs.
   */
  'content-dirs'?: string | Record<string, string>
  [key: string]: unknown
}

/** content-dirs as a map, from either answer shape (object before 9.1.17, string since). */
export function parseContentDirs(value: unknown): Record<string, string> {
  if (!value) return {}
  if (typeof value === 'object') {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (v !== undefined && v !== null) out[k] = String(v)
    return out
  }
  const out: Record<string, string> = {}
  for (const part of String(value).split(/[,;]/)) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const k = part.slice(0, i).trim()
    const v = part.slice(i + 1).trim()
    if (k && v) out[k] = v
  }
  return out
}

/** POST /storage and PUT /storage/{id} answer. */
export interface StorageWriteResult {
  storage: string
  type: string
  /** Server-generated settings; `encryption-key` after encryption-key=autogen. */
  config?: { 'encryption-key'?: string; [key: string]: unknown }
}

export interface NfsExport {
  path: string
  options?: string
}
export interface CifsShare {
  share: string
  description?: string
}
export interface IscsiTarget {
  target: string
  portal: string
}
export interface LvmGroup {
  vg: string
  size?: number
  free?: number
}
export interface LvmThinPool {
  lv: string
  lv_size?: number
  used?: number
}
export interface ZfsPool {
  pool: string
  size?: number
  free?: number
}
export interface PbsDatastore {
  store: string
  comment?: string
}
/** GET /nodes/{node}/storage/{storage}/content of an iSCSI storage (LUNs). */
export interface IscsiLun {
  volid: string
  size?: number
}
/** GET /nodes/{node}/scan/nvmeof: a subsystem offered by a discovery controller. */
export interface NvmeofSubsystem {
  subsysnqn: string
  /** Discovered TCP portals, comma separated. */
  portals?: string
}
export interface CephPool {
  pool_name: string
}
export interface CephFs {
  name: string
}
export interface CephMon {
  name: string
  addr?: string
}

// --------------------------------------------------------- plugin schema

/**
 * One property of a storage plugin (GET /plugins/storage/plugin/{type}
 * `schema`): a JSON schema plus the options of the plugin. `optional` is the
 * plugin's own (required properties have 0), `fixed` ones can only be set on
 * creation, `sensitive` ones are never returned.
 */
export interface StoragePluginProperty {
  type?: 'string' | 'integer' | 'number' | 'boolean' | string
  title?: string
  description?: string
  default?: unknown
  enum?: (string | number)[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: unknown
  multiline?: PveBool | boolean
  optional?: PveBool | boolean
  fixed?: PveBool | boolean
  sensitive?: PveBool | boolean
  'x-advanced'?: PveBool | boolean
  'x-hidden'?: PveBool | boolean
  [key: string]: unknown
}

/** GET /plugins/storage/plugin(/{type}) (pve-manager ≥ 9.2.29). */
export interface StoragePluginMetadata {
  type: string
  origin: 'builtin' | 'custom'
  'display-name'?: string
  content: { supported: string[]; default: string[] }
  schema: Record<string, StoragePluginProperty>
}

// ------------------------------------------------------------- query keys

export const storageConfigKeys = {
  /** Prefix of all storage.cfg reads (storage-browser's useStorageConfig lives under it too). */
  all: ['pve', 'storage-config'] as const,
  list: () => ['pve', 'storage-config', '__list__'] as const,
  one: (storage: string) => ['pve', 'storage-config', storage] as const,
  plugins: (origin?: string) => ['pve', 'storage-plugins', origin ?? 'all'] as const,
  scan: (node: string, kind: string, params?: Params) =>
    ['pve', 'nodes', node, 'scan', kind, JSON.stringify(params ?? {})] as const,
}

type QueryOpts<T> = Omit<UseQueryOptions<T, Error, T>, 'queryKey' | 'queryFn'>

// ----------------------------------------------------------------- reads

/** Every storage.cfg entry the user may see (Datastore.Audit / AllocateSpace). */
export function useStorageDefs(options?: QueryOpts<StorageDef[]>) {
  return useQuery({
    queryKey: storageConfigKeys.list(),
    queryFn: async ({ signal }) => {
      const list = await get<StorageDef[]>('/storage', undefined, { signal })
      return [...list].sort((a, b) => a.storage.localeCompare(b.storage))
    },
    refetchInterval: 30_000,
    ...options,
  })
}

/**
 * Installed storage plugins (only call when the `storagePluginSchemas` gate
 * is not "unsupported"; older PVE answers 501). `origin: 'custom'` lists the
 * third-party plugins.
 */
export function useStoragePlugins(origin?: 'builtin' | 'custom', options?: QueryOpts<StoragePluginMetadata[]>) {
  return useQuery({
    queryKey: storageConfigKeys.plugins(origin),
    queryFn: ({ signal }) => get<StoragePluginMetadata[]>('/plugins/storage/plugin', origin ? { origin } : undefined, { signal }),
    staleTime: 5 * 60_000,
    retry: false,
    ...options,
  })
}

export function fetchStorageDef(storage: string, signal?: AbortSignal) {
  return get<StorageDef>(p`/storage/${storage}`, undefined, { signal })
}

// ---------------------------------------------------------------- writes

export function createStorage(params: Params) {
  return post<StorageWriteResult | null>('/storage', params)
}

export function updateStorage(storage: string, params: Params) {
  return put<StorageWriteResult | null>(p`/storage/${storage}`, params)
}

/** `digest` (libpve-storage-perl ≥ 9.1.22, gate storageRemoveDigest) refuses the removal if storage.cfg changed. */
export function deleteStorage(storage: string, digest?: string) {
  return del(p`/storage/${storage}`, digest ? { digest } : undefined)
}

// ----------------------------------------------------------------- scans

export const scanNfs = (node: string, server: string, signal?: AbortSignal) =>
  get<NfsExport[]>(p`/nodes/${node}/scan/nfs`, { server }, { signal })

export const scanCifs = (
  node: string,
  params: { server: string; username?: string; password?: string; domain?: string },
  signal?: AbortSignal,
) => get<CifsShare[]>(p`/nodes/${node}/scan/cifs`, params, { signal })

export const scanIscsi = (node: string, portal: string, signal?: AbortSignal) =>
  get<IscsiTarget[]>(p`/nodes/${node}/scan/iscsi`, { portal }, { signal })

/** Subsystems of an NVMe/TCP discovery portal (pve-manager ≥ 9.2.38, gate nvmeof). */
export const scanNvmeof = (node: string, portal: string, signal?: AbortSignal) =>
  get<NvmeofSubsystem[]>(p`/nodes/${node}/scan/nvmeof`, { portal }, { signal })

export const scanLvm = (node: string, signal?: AbortSignal) => get<LvmGroup[]>(p`/nodes/${node}/scan/lvm`, undefined, { signal })

export const scanLvmThin = (node: string, vg: string, signal?: AbortSignal) =>
  get<LvmThinPool[]>(p`/nodes/${node}/scan/lvmthin`, { vg }, { signal })

export const scanZfs = (node: string, signal?: AbortSignal) => get<ZfsPool[]>(p`/nodes/${node}/scan/zfs`, undefined, { signal })

export const scanPbs = (
  node: string,
  params: { server: string; username: string; password: string; fingerprint?: string; port?: number },
  signal?: AbortSignal,
) => get<PbsDatastore[]>(p`/nodes/${node}/scan/pbs`, params, { signal })

export const listIscsiLuns = (node: string, storage: string, signal?: AbortSignal) =>
  get<IscsiLun[]>(p`/nodes/${node}/storage/${storage}/content`, { content: 'images' }, { signal })

export const listCephPools = (node: string, signal?: AbortSignal) =>
  get<CephPool[]>(p`/nodes/${node}/ceph/pool`, undefined, { signal })

export const listCephFs = (node: string, signal?: AbortSignal) => get<CephFs[]>(p`/nodes/${node}/ceph/fs`, undefined, { signal })

export const listCephMons = (node: string, signal?: AbortSignal) =>
  get<CephMon[]>(p`/nodes/${node}/ceph/mon`, undefined, { signal })
