// SAN: cluster-wide multipath management, the SAN state of every node and
// LUN, the LUNs / iSCSI sessions / NVMe over Fabrics controllers of a node,
// and the requests of the guided "shared LVM on a SAN LUN" setup.
//
// Shapes follow the `returns` schemas of libpve-storage-perl 9.1.26
// (PVE/API2/SAN/{Cluster,Node}.pm, Multipath.pm, ISCSI.pm, NVMeOF.pm,
// Disks/LVM.pm, Storage/Scan.pm) and the official UI of pve-manager 9.3.1
// (PVE.dc.SANView, PVE.node.SANLunList, PVE.node.ISCSITargetTree,
// PVE.node.NVMeOFControllerList, PVE.storage.wizard.*). Pure logic is in
// features/san/model.ts.
//
// Gates: `san` (pve-manager 9.2.36: /cluster/san, /cluster/multipath,
// /nodes/{node}/san/{luns,iscsi}) and `nvmeof` (9.2.38: /nodes/{node}/san/nvmeof,
// /nodes/{node}/scan/nvmeof, storage type nvmeof).

import { useQuery } from '@tanstack/react-query'

import { del, get, p, post, put, type Params } from './client'
import { queryKeys } from './queries'
import type { PveBool } from './types'

// ------------------------------------------------------------------ types

/** Health of a LUN (or NVMe namespace) on a node, or its worst state in the cluster. */
export type SanLunState = 'optimal' | 'degraded' | 'failed' | 'missing' | 'unknown'

/** One node's view of a LUN in GET /cluster/san/status. */
export interface SanLunNodeReport {
  state: SanLunState
  /** The map name on the node, if it differs from the WWID. */
  name?: string
  size?: number
  'paths-active'?: number
  'paths-total'?: number
  'paths-expected'?: number
}

/** A LUN of GET /cluster/san/status. */
export interface SanClusterLun {
  wwid: string
  /** An explicit multipath entry exists. */
  explicit: PveBool | boolean
  /** An NVMe namespace (native NVMe multipath). */
  native?: PveBool | boolean
  /** Alias of the explicit entry, or the map name on a node. */
  name?: string
  'used-by-storage'?: string
  /** The storage that requests the map of the LUN. */
  'multipath-storage'?: string
  size?: number
  /** Worst state among the nodes that should see or report it. */
  state: SanLunState
  nodes: Record<string, SanLunNodeReport>
}

export type SanNodeState = 'ok' | 'unavailable' | 'no-report'

/** A node of GET /cluster/san/status. */
export interface SanNodeReport {
  state: SanNodeState
  /** Time of the last report (epoch seconds). */
  time?: number
  /** Multipath maps the node leaves out of the LUN list. */
  'other-maps'?: number
  /** Why the node cannot report its maps (e.g. multipathd not running). */
  error?: string
  /** Last failure applying the cluster-wide multipath configuration. */
  'apply-error'?: string
  /** Only when open-iscsi is installed (libpve-storage-perl ≥ 9.1.24). */
  'iscsi-initiator-name'?: string
  'nvme-host-nqn'?: string
}

/** GET /cluster/san/status */
export interface SanStatus {
  luns: SanClusterLun[]
  nodes: Record<string, SanNodeReport>
}

/** A member path of a LUN in GET /nodes/{node}/san/luns. */
export interface SanLunPath {
  device: string
  /** dm state (active/failed), NVMe controller state (live/connecting) or kernel device state. */
  state: string
  'checker-state'?: string
  'ana-state'?: string
  'host-wwpn'?: string
  'target-wwpn'?: string
  address?: string
}

/** How a node manages multipath for a LUN. */
export type SanMultipathKind = 'none' | 'pending' | 'storage' | 'manual' | 'unmanaged' | 'native'

/** One row of GET /nodes/{node}/san/luns. */
export interface SanLun {
  devpath: string
  size?: number
  /** sata, sas, usb, fc, fcoe, iscsi, iser, nvme, nvme-fc, nvme-tcp, nvme-rdma… */
  transport?: string
  vendor?: string
  model?: string
  serial?: string
  /** Absent while a requested multipath map is missing. */
  state?: 'optimal' | 'degraded' | 'failed'
  'paths-total'?: number
  'paths-active'?: number
  'paths-expected'?: number
  'path-list'?: SanLunPath[]
  usage: 'unused' | 'lvm' | 'other'
  vgname?: string
  /** A verified /dev/disk/by-id path; required for wiping and creating a volume group. */
  'by-id'?: string
  'used-by-storage'?: string
  /** "PID (command)". */
  'used-by-process'?: string
  /** Only with VM.Audit on the guest. */
  'used-by-guest'?: number
  wwid: string
  name?: string
  multipath: SanMultipathKind
  'multipath-storage'?: string
  'nvme-subsystem'?: string
  'nvme-nsid'?: number
  'iscsi-target'?: string
  'iscsi-lun'?: number
  /** Cached signature when usage is "other". */
  detail?: string
}

/** GET /nodes/{node}/san/iscsi/status */
export interface IscsiStatus {
  /** open-iscsi is installed. */
  supported: PveBool | boolean
  'initiator-name'?: string
  'initiator-alias'?: string
}

export type IscsiSessionState = 'logged-in' | 'recovering' | 'failed' | 'not-connected' | 'unknown'

/** One row (target + portal) of GET /nodes/{node}/san/iscsi/target. */
export interface IscsiTargetSession {
  target: string
  portal: string
  'session-id'?: number
  state: IscsiSessionState
  'kernel-state'?: string
  'used-by-storage'?: string
  devices: { devpath: string; lun: number }[]
}

/** GET /nodes/{node}/san/nvmeof/status */
export interface NvmeofStatus {
  /** nvme-cli is installed. */
  supported: PveBool | boolean
  'host-nqn'?: string
  'host-id'?: string
  /** Why the host identity is unavailable. */
  error?: string
}

/** One row of GET /nodes/{node}/san/nvmeof/controller. */
export interface NvmeofController {
  /** nvme3 */
  controller: string
  subsysnqn: string
  /** tcp, rdma, fc… */
  transport: string
  portal: string
  /** live, connecting, resetting, deleting… */
  state: string
  namespaces: number
  'used-by-storage'?: string
}

/** GET /cluster/multipath/wwid/{wwid} (with digest), one item of GET /cluster/multipath/wwid. */
export interface MultipathEntry {
  wwid: string
  alias?: string
  /** Comma-separated node list. */
  nodes?: string
  /** queue | fail | <retries> */
  'no-path-retry'?: string
  'paths-expected'?: number
  digest?: string
}

/** GET /cluster/multipath/overrides */
export interface MultipathOverrides {
  overrides?: string
  digest: string
}

/** One storage.cfg entry as GET /storage returns it (only the keys the setup reads). */
export interface SanStorageDef {
  storage: string
  type: string
  digest?: string
  content?: string
  nodes?: string
  disable?: PveBool | boolean
  shared?: PveBool | boolean
  portal?: string
  target?: string
  'managed-multipath'?: PveBool | boolean
  subsysnqn?: string
  portals?: string
  base?: string
  vgname?: string
  [key: string]: unknown
}

/** GET /nodes/{node}/scan/iscsi */
export interface IscsiScanTarget {
  target: string
  /** Comma-separated portals. */
  portal: string
}

/** GET /nodes/{node}/scan/nvmeof */
export interface NvmeofScanSubsystem {
  subsysnqn: string
  /** Comma-separated TCP portals. */
  portals: string
}

/** GET /nodes/{node}/storage/{storage}/content (LUN volumes of an iSCSI / NVMe-oF storage). */
export interface SanVolume {
  volid: string
  size?: number
}

/** GET /nodes/{node}/scan/lvm */
export interface LvmScanGroup {
  vg: string
  size?: number
  free?: number
}

// ------------------------------------------------------------- query keys

export const sanKeys = {
  status: () => [...queryKeys.all, 'cluster', 'san', 'status'] as const,
  multipath: () => [...queryKeys.all, 'cluster', 'multipath'] as const,
  entry: (wwid: string) => [...queryKeys.all, 'cluster', 'multipath', 'wwid', wwid] as const,
  overrides: () => [...queryKeys.all, 'cluster', 'multipath', 'overrides'] as const,
  node: (node: string) => [...queryKeys.node(node), 'san'] as const,
  luns: (node: string) => [...queryKeys.node(node), 'san', 'luns'] as const,
  iscsiStatus: (node: string) => [...queryKeys.node(node), 'san', 'iscsi', 'status'] as const,
  iscsiTargets: (node: string) => [...queryKeys.node(node), 'san', 'iscsi', 'target'] as const,
  nvmeofStatus: (node: string) => [...queryKeys.node(node), 'san', 'nvmeof', 'status'] as const,
  nvmeofControllers: (node: string) => [...queryKeys.node(node), 'san', 'nvmeof', 'controller'] as const,
  storages: () => [...queryKeys.all, 'san', 'storage-defs'] as const,
  scan: (node: string, kind: 'iscsi' | 'nvmeof', portal: string) => [...queryKeys.node(node), 'san', 'scan', kind, portal] as const,
  content: (node: string, storage: string) => [...queryKeys.storage(node, storage), 'san-content'] as const,
}

interface PollOpts {
  enabled?: boolean
  /** ms; false stops polling. */
  refetchInterval?: number | false
}

// ------------------------------------------------------------------ reads

/** GET /cluster/san/status: polled like the official view (5 s). */
export function useSanStatus({ enabled = true, refetchInterval = 5_000 }: PollOpts = {}) {
  return useQuery({
    queryKey: sanKeys.status(),
    queryFn: ({ signal }) => get<SanStatus>('/cluster/san/status', undefined, { signal }),
    enabled,
    refetchInterval,
  })
}

export function fetchMultipathEntry(wwid: string, signal?: AbortSignal) {
  return get<MultipathEntry>(p`/cluster/multipath/wwid/${wwid}`, undefined, { signal })
}

export function useMultipathEntry(wwid: string | null) {
  return useQuery({
    queryKey: sanKeys.entry(wwid ?? ''),
    queryFn: ({ signal }) => fetchMultipathEntry(wwid!, signal),
    enabled: !!wwid,
    staleTime: 0,
  })
}

/** GET /cluster/multipath/wwid: every explicit entry. */
export function listMultipathEntries(signal?: AbortSignal) {
  return get<MultipathEntry[]>('/cluster/multipath/wwid', undefined, { signal })
}

export function useMultipathOverrides(enabled: boolean) {
  return useQuery({
    queryKey: sanKeys.overrides(),
    queryFn: ({ signal }) => get<MultipathOverrides>('/cluster/multipath/overrides', undefined, { signal }),
    enabled,
    staleTime: 0,
  })
}

/** GET /nodes/{node}/san/luns: polled every 5 s (the official list), 3 s in the setup. */
export function useSanLuns(node: string, { enabled = true, refetchInterval = 5_000 }: PollOpts = {}) {
  return useQuery({
    queryKey: sanKeys.luns(node),
    queryFn: ({ signal }) => get<SanLun[]>(p`/nodes/${node}/san/luns`, undefined, { signal }),
    enabled: enabled && !!node,
    refetchInterval,
  })
}

export function fetchSanLuns(node: string, signal?: AbortSignal) {
  return get<SanLun[]>(p`/nodes/${node}/san/luns`, undefined, { signal })
}

export function useIscsiStatus(node: string, enabled = true) {
  return useQuery({
    queryKey: sanKeys.iscsiStatus(node),
    queryFn: ({ signal }) => get<IscsiStatus>(p`/nodes/${node}/san/iscsi/status`, undefined, { signal }),
    enabled: enabled && !!node,
  })
}

export function useIscsiTargets(node: string, enabled = true) {
  return useQuery({
    queryKey: sanKeys.iscsiTargets(node),
    queryFn: ({ signal }) => get<IscsiTargetSession[]>(p`/nodes/${node}/san/iscsi/target`, undefined, { signal }),
    enabled: enabled && !!node,
  })
}

export function useNvmeofStatus(node: string, enabled = true) {
  return useQuery({
    queryKey: sanKeys.nvmeofStatus(node),
    queryFn: ({ signal }) => get<NvmeofStatus>(p`/nodes/${node}/san/nvmeof/status`, undefined, { signal }),
    enabled: enabled && !!node,
  })
}

export function useNvmeofControllers(node: string, enabled = true) {
  return useQuery({
    queryKey: sanKeys.nvmeofControllers(node),
    queryFn: ({ signal }) => get<NvmeofController[]>(p`/nodes/${node}/san/nvmeof/controller`, undefined, { signal }),
    enabled: enabled && !!node,
  })
}

/** GET /storage (every entry, including disabled ones). */
export function fetchSanStorages(signal?: AbortSignal) {
  return get<SanStorageDef[]>('/storage', undefined, { signal })
}

export function useSanStorages(enabled = true) {
  return useQuery({
    queryKey: sanKeys.storages(),
    queryFn: ({ signal }) => fetchSanStorages(signal),
    enabled,
    staleTime: 10_000,
  })
}

export function scanIscsiTargets(node: string, portal: string, signal?: AbortSignal) {
  return get<IscsiScanTarget[]>(p`/nodes/${node}/scan/iscsi`, { portal }, { signal })
}

export function scanNvmeofSubsystems(node: string, portal: string, signal?: AbortSignal) {
  return get<NvmeofScanSubsystem[]>(p`/nodes/${node}/scan/nvmeof`, { portal }, { signal })
}

export function scanLvmGroups(node: string, signal?: AbortSignal) {
  return get<LvmScanGroup[]>(p`/nodes/${node}/scan/lvm`, undefined, { signal })
}

/** The LUNs (volumes) of an iSCSI or NVMe-oF storage on a node. */
export function fetchSanVolumes(node: string, storage: string, params?: Params, signal?: AbortSignal) {
  return get<SanVolume[]>(p`/nodes/${node}/storage/${storage}/content`, params, { signal })
}

// ----------------------------------------------------------------- writes

/** POST /cluster/multipath/wwid (synchronous). */
export function addMultipathEntry(params: Params) {
  return post('/cluster/multipath/wwid', params)
}

/** PUT /cluster/multipath/wwid/{wwid} with `delete` for cleared settings. */
export function updateMultipathEntry(wwid: string, params: Params) {
  return put(p`/cluster/multipath/wwid/${wwid}`, params)
}

/** DELETE /cluster/multipath/wwid/{wwid}: existing maps stay. */
export function removeMultipathEntry(wwid: string, digest?: string) {
  return del(p`/cluster/multipath/wwid/${wwid}`, digest ? { digest } : undefined)
}

/** PUT /cluster/multipath/overrides: omit `overrides` to clear them. */
export function setMultipathOverrides(params: Params) {
  return put('/cluster/multipath/overrides', params)
}

/** DELETE /nodes/{node}/san/nvmeof/controller/{controller}: a task; refused if a namespace in use would lose its last path. */
export function disconnectNvmeofController(node: string, ctrl: Pick<NvmeofController, 'controller' | 'subsysnqn' | 'portal'>) {
  return del<string>(p`/nodes/${node}/san/nvmeof/controller/${ctrl.controller}`, {
    subsysnqn: ctrl.subsysnqn,
    portal: ctrl.portal,
  })
}

/** POST /storage */
export function addSanStorage(params: Params) {
  return post<unknown>('/storage', params)
}

/** DELETE /storage/{storage}?digest= (refused if the configuration changed meanwhile). */
export function removeSanStorage(storage: string, digest?: string) {
  return del(p`/storage/${storage}`, digest ? { digest } : undefined)
}
