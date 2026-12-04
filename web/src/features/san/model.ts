// Pure logic of the SAN screens: labels and tones of the multipath states,
// the LUN state summary of the datacenter view, usage text, the multipath
// entry form, wipe rules, and the decisions of the guided shared-LVM setup.
// Mirrors PVE.SANUtils, PVE.dc.SANView, PVE.dc.MultipathWwidEdit,
// PVE.window.SANLunWipe / SANLunState and PVE.storage.wizard.* of
// pve-manager 9.3.1.

import type {
  IscsiTargetSession,
  SanClusterLun,
  SanLun,
  SanLunNodeReport,
  SanMultipathKind,
  SanNodeReport,
  SanStatus,
  SanStorageDef,
  SanVolume,
} from '@/api/san'
import type { Params } from '@/api/client'

export type Tone = 'ok' | 'warn' | 'err' | 'unknown' | 'plain'

export const truthy = (v: unknown): boolean => v === 1 || v === true || v === '1'

// ------------------------------------------------------------- states

/** Label and tone of every state the SAN APIs report (LUN, node, iSCSI session, NVMe controller). */
const STATE_DISPLAY: Record<string, { tone: Tone; label: string }> = {
  ok: { tone: 'ok', label: '正常' },
  optimal: { tone: 'ok', label: '正常' },
  degraded: { tone: 'warn', label: '降级' },
  failed: { tone: 'err', label: '失败' },
  missing: { tone: 'err', label: '缺失' },
  unknown: { tone: 'unknown', label: '未知' },
  unavailable: { tone: 'warn', label: '多路径不可用' },
  'no-report': { tone: 'unknown', label: '无最新报告' },
  'no-iscsi': { tone: 'err', label: '未安装 open-iscsi' },
  'logged-in': { tone: 'ok', label: '已连接' },
  recovering: { tone: 'warn', label: '重连中' },
  'not-connected': { tone: 'unknown', label: '未连接' },
  live: { tone: 'ok', label: '已连接' },
  connecting: { tone: 'warn', label: '重连中' },
  resetting: { tone: 'warn', label: '重连中' },
  deleting: { tone: 'unknown', label: '断开中' },
  'deleting (no IO)': { tone: 'unknown', label: '断开中' },
}

export function stateDisplay(state: string | undefined): { tone: Tone; label: string } | null {
  if (!state) return null
  return STATE_DISPLAY[state] ?? { tone: 'unknown', label: state }
}

export interface StateLabel {
  tone: Tone
  text: string
}

/** stateDisplay as a badge label. */
export function stateLabel(state: string | undefined): StateLabel | null {
  const d = stateDisplay(state)
  return d ? { tone: d.tone, text: d.label } : null
}

type PathReport = Pick<SanLunNodeReport, 'paths-active' | 'paths-total' | 'paths-expected'>

/** "2/4": usable out of the existing or (if more) expected paths. */
export function pathCount(report: PathReport): string | undefined {
  const active = report['paths-active']
  const total = report['paths-total']
  if (active === undefined || total === undefined) return undefined
  const all = Math.max(total, report['paths-expected'] ?? 0)
  return all ? `${active}/${all}` : undefined
}

/** Tooltip / detail line: "2 of 4 paths usable, 4 expected". */
export function pathDetail(report: PathReport): string {
  const active = report['paths-active']
  const total = report['paths-total']
  if (active === undefined || total === undefined) return ''
  return report['paths-expected'] === undefined
    ? `${total} 条路径中 ${active} 条可用，未设置期望路径数`
    : `${total} 条路径中 ${active} 条可用，期望 ${report['paths-expected']} 条`
}

/**
 * A LUN's state on one node: the path count for optimal/degraded/failed
 * ("2/2", "Failed (0/2)"), else the state word. A LUN without a map has no
 * failover, so an optimal one shows only its count, without the green tone.
 */
export function lunReportLabel(report: PathReport & { state?: string | undefined }, unmapped = false): StateLabel | null {
  const state = report.state
  const count = pathCount(report)
  const display = stateDisplay(state)
  if (!display) return null
  if (!count || !['optimal', 'degraded', 'failed'].includes(state!)) return { tone: display.tone, text: display.label }
  if (state === 'failed') return { tone: 'err', text: `失败 (${count})` }
  if (unmapped && state === 'optimal') return { tone: 'plain', text: count }
  return { tone: display.tone, text: count }
}

export interface LunStateGroup extends StateLabel {
  state: string
  /** null: every node of the LUN is in this group. */
  nodes: string[] | null
}

const STATE_RANK: Record<string, number> = { failed: 0, missing: 1, degraded: 2, unknown: 3, optimal: 5 }

/**
 * Datacenter → SAN, LUN state: the nodes grouped by their label; with a
 * problem anywhere the optimal ones are left out, worst first.
 */
export function lunStateGroups(lun: Pick<SanClusterLun, 'state' | 'nodes'>): LunStateGroup[] {
  const nodes = Object.entries(lun.nodes ?? {})
    .map(([node, report]) => ({ node, label: lunReportLabel(report), state: report.state }))
    .sort((a, b) => a.node.localeCompare(b.node))
  if (!nodes.length) {
    const d = stateDisplay(lun.state)
    return d ? [{ tone: d.tone, text: d.label, state: lun.state, nodes: null }] : []
  }
  const groups = new Map<string, LunStateGroup>()
  for (const { node, label, state } of nodes) {
    const key = `${label?.tone}:${label?.text}`
    const group = groups.get(key) ?? { tone: label?.tone ?? 'unknown', text: label?.text ?? '', state, nodes: [] }
    group.nodes!.push(node)
    groups.set(key, group)
  }
  const list = [...groups.values()]
  const problem = list.some((g) => !['optimal', 'unknown'].includes(g.state))
  return list
    .filter((g) => !problem || g.state !== 'optimal')
    .sort((a, b) => (STATE_RANK[a.state] ?? 4) - (STATE_RANK[b.state] ?? 4))
    .map((g) => ({ ...g, nodes: g.nodes!.length === nodes.length ? null : g.nodes }))
}

/** Every node's line for the tooltip / detail: "pve1: 2/2". */
export function lunNodeLines(lun: Pick<SanClusterLun, 'nodes'>): { node: string; label: StateLabel | null; detail: string; report: SanLunNodeReport }[] {
  return Object.entries(lun.nodes ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([node, report]) => ({ node, label: lunReportLabel(report), detail: pathDetail(report), report }))
}

// ---------------------------------------------------------- multipath

const MULTIPATH_TEXT: Record<SanMultipathKind, string> = {
  none: '未启用',
  pending: '等待中',
  manual: '显式条目',
  storage: '存储',
  unmanaged: '未托管',
  native: '原生',
}

export function multipathText(kind: string | undefined, storage?: string): string {
  if (kind === 'storage' && storage) return `存储 ${storage}`
  return (kind && MULTIPATH_TEXT[kind as SanMultipathKind]) ?? kind ?? ''
}

/** How the datacenter view describes a LUN's map. */
export function clusterLunMultipathKind(lun: Pick<SanClusterLun, 'native' | 'explicit' | 'multipath-storage'>): SanMultipathKind {
  if (truthy(lun.native)) return 'native'
  if (truthy(lun.explicit)) return 'manual'
  return lun['multipath-storage'] ? 'storage' : 'unmanaged'
}

export const MULTIPATH_COLUMN_HINT =
  '多路径映射的管理方式：显式条目（直到「删除条目」才移除）、启用了多路径的存储、NVMe 原生多路径，或「未托管」（不是 Proxmox VE 设置的）。'

/** Nodes report an initiator name only with a usable open-iscsi. */
export function iscsiMissing(report: Pick<SanNodeReport, 'state' | 'iscsi-initiator-name'>): boolean {
  return report.state !== 'no-report' && !report['iscsi-initiator-name']
}

export interface SanNodeRow extends SanNodeReport {
  node: string
  iscsiMissing: boolean
}

export function sanNodeRows(status: SanStatus | undefined): SanNodeRow[] {
  return Object.entries(status?.nodes ?? {})
    .map(([node, report]) => ({ ...report, node, iscsiMissing: iscsiMissing(report) }))
    .sort((a, b) => a.node.localeCompare(b.node))
}

/** One identity per line, for "copy initiator names / host NQNs". */
export function identityList(rows: readonly SanNodeRow[], key: 'iscsi-initiator-name' | 'nvme-host-nqn'): string {
  return rows
    .map((r) => r[key])
    .filter(Boolean)
    .join('\n')
}

const TRANSPORT_LABEL: Record<string, string> = {
  iscsi: 'iSCSI',
  iser: 'iSER',
  fc: 'FC',
  fcoe: 'FCoE',
  sas: 'SAS',
  nvme: 'NVMe',
  'nvme-tcp': 'NVMe/TCP',
  'nvme-rdma': 'NVMe/RDMA',
  'nvme-fc': 'NVMe/FC',
}

export function transportLabel(t: string | undefined): string {
  return (t && TRANSPORT_LABEL[t]) ?? t ?? ''
}

/** NVMe controllers report "tcp"; the LUN list "nvme-tcp". */
export function controllerTransportLabel(t: string | undefined): string {
  return t ? transportLabel(`nvme-${t}`) : ''
}

// ------------------------------------------------------------ usage

type UsageRow = Pick<SanLun, 'used-by-storage' | 'used-by-guest' | 'used-by-process' | 'vgname' | 'detail' | 'usage'>

/** "Used by" of a LUN: storage, guest, process, VG, signature, or the cached usage. */
export function usageText(row: UsageRow): string {
  return (
    row['used-by-storage'] ||
    (row['used-by-guest'] ? `VM ${row['used-by-guest']}` : '') ||
    (row['used-by-process'] ? `进程 ${row['used-by-process']}` : '') ||
    row.vgname ||
    row.detail ||
    ({ unused: '未发现使用', lvm: 'LVM 物理卷', other: '其他' } as Record<string, string>)[row.usage] ||
    ''
  )
}

export const lunDisplayName = (row: { name?: string | undefined; wwid: string }) => row.name || row.wwid

/** iSCSI target or NVMe subsystem, and the LUN number or namespace ID. */
export function lunTarget(row: Pick<SanLun, 'iscsi-target' | 'nvme-subsystem'>): string {
  return row['iscsi-target'] || row['nvme-subsystem'] || ''
}

export function lunNumber(row: Pick<SanLun, 'iscsi-lun' | 'nvme-nsid'>): number | undefined {
  return row['iscsi-lun'] ?? row['nvme-nsid']
}

/** Everything the node LUN search matches: names, users, target, paths, hardware. */
export function lunSearchText(row: SanLun): string {
  const paths = (row['path-list'] ?? []).flatMap((p) => [p.device, p['host-wwpn'], p['target-wwpn'], p.address])
  return [
    row.name,
    row.wwid,
    row['used-by-storage'],
    row['used-by-guest'] !== undefined ? String(row['used-by-guest']) : undefined,
    row['used-by-process'],
    row.vgname,
    row.detail,
    row['multipath-storage'],
    row.devpath,
    lunTarget(row),
    ...paths,
    row.vendor,
    row.model,
    row.serial,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

export function filterLuns<T>(rows: readonly T[], query: string, text: (row: T) => string): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...rows]
  return rows.filter((r) => text(r).includes(q))
}

export function clusterLunSearchText(lun: SanClusterLun): string {
  return [lun.name, lun.wwid, lun['used-by-storage'], lun['multipath-storage']].filter(Boolean).join(' ').toLowerCase()
}

/** Path columns that at least one path reports, in the official order. */
export const PATH_COLUMNS = [
  ['device', '路径'],
  ['state', '状态'],
  ['checker-state', '检查器'],
  ['ana-state', 'ANA'],
  ['host-wwpn', '主机 WWPN'],
  ['target-wwpn', '目标 WWPN'],
  ['address', '地址'],
] as const

export function pathColumns(paths: readonly object[]): (typeof PATH_COLUMNS)[number][] {
  return PATH_COLUMNS.filter(([key]) => paths.some((p) => (p as Record<string, unknown>)[key] !== undefined))
}

// -------------------------------------------------------------- wipe

/** Wipe needs root@pam (wipedisk declares no permission), a verified by-id path and no user. */
export function canWipeLun(row: Pick<SanLun, 'by-id' | 'used-by-storage' | 'used-by-process'>, isRoot: boolean): boolean {
  return isRoot && !!row['by-id'] && !row['used-by-storage'] && !row['used-by-process']
}

export function wipeDisabledReason(row: Pick<SanLun, 'by-id' | 'used-by-storage' | 'used-by-process'>, isRoot: boolean): string | null {
  if (!isRoot) return '只有 root@pam 可以擦除'
  if (row['used-by-storage']) return `存储 ${row['used-by-storage']} 正在使用`
  if (row['used-by-process']) return `进程 ${row['used-by-process']} 正在使用`
  if (!row['by-id']) return '没有可验证的 /dev/disk/by-id 路径'
  return null
}

/** Built-in storage types with a schema in the official UI (plus iscsidirect, which has none). */
const BUILTIN_STORAGE_TYPES = new Set([
  'dir',
  'lvm',
  'lvmthin',
  'btrfs',
  'nfs',
  'cifs',
  'iscsi',
  'iscsidirect',
  'nvmeof',
  'cephfs',
  'rbd',
  'zfs',
  'zfspool',
  'pbs',
  'esxi',
])

export function isExternalStorageType(type: string | undefined): boolean {
  return !!type && !BUILTIN_STORAGE_TYPES.has(type)
}

/** A storage of a third-party plugin exists (also a disabled one): the wipe checks cannot see its LUNs. */
export function hasExternalPluginStorage(storages: readonly Pick<SanStorageDef, 'type'>[] | undefined): boolean {
  return !!storages?.some((s) => isExternalStorageType(s.type))
}

export function wipeConfirmText({ external, nvme }: { external: boolean; nvme: boolean }): string {
  const what = nvme ? '这个命名空间' : '这个 LUN'
  return external ? `没有其他主机或存储插件在使用${what}` : `没有其他主机在使用${what}`
}

// ------------------------------------------------------ multipath entry

export const WWID_RE = /^(?!-|[0-9]+:-?[0-9])[a-zA-Z0-9._:-]+$/
export const ALIAS_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/
export const NO_PATH_RETRY_RE = /^(?:queue|fail|[0-9]+)$/

/** NVMe namespaces use the native multipath; the entry API refuses their WWIDs. */
export const isNvmeWwid = (wwid: string) => /^(?:eui|uuid|nvme)\./.test(wwid)

/** LUNs offered when adding an entry: no map or an unmanaged one, and not NVMe. */
export function entryEligible(row: Pick<SanLun, 'multipath' | 'transport' | 'wwid'>): boolean {
  return ['none', 'unmanaged'].includes(row.multipath) && !(row.transport ?? '').startsWith('nvme') && !isNvmeWwid(row.wwid ?? '')
}

/**
 * The typed WWID only matches a listed one in part or in another case: Enter
 * would add a wrong entry. A WWID the list does not show at all (seen only
 * by other nodes) is fine.
 */
export function wwidMismatch(value: string, rows: readonly Pick<SanLun, 'multipath' | 'transport' | 'wwid'>[]): boolean {
  if (!value) return false
  const typed = value.toLowerCase()
  if (rows.some((r) => r.wwid === value)) return false
  return rows.some((r) => r.wwid.toLowerCase() === typed) || rows.filter(entryEligible).some((r) => r.wwid.toLowerCase().includes(typed))
}

export function validateWwid(value: string, rows: readonly Pick<SanLun, 'multipath' | 'transport' | 'wwid'>[]): string | null {
  const v = value.trim()
  if (!v) return '请选择或输入 WWID'
  if (v.length > 128) return 'WWID 最长 128 个字符'
  if (!WWID_RE.test(v)) return 'WWID 只能包含字母、数字和 . _ : -，且不能以 - 开头'
  if (isNvmeWwid(v)) return 'NVMe 命名空间使用原生多路径，不需要条目'
  if (wwidMismatch(v, rows)) return '请从列表选择 LUN，或输入完整的 WWID'
  return null
}

export interface EntryForm {
  wwid: string
  alias: string
  nodes: string[]
  /** '' = default; queue | fail | <retries>. */
  noPathRetry: string
  pathsExpected: number | null
}

export const EMPTY_ENTRY: EntryForm = { wwid: '', alias: '', nodes: [], noPathRetry: '', pathsExpected: null }

export function entryFormFrom(entry: { wwid: string; alias?: string | undefined; nodes?: string | undefined; 'no-path-retry'?: string | undefined; 'paths-expected'?: number | undefined }): EntryForm {
  return {
    wwid: entry.wwid,
    alias: entry.alias ?? '',
    nodes: entry.nodes ? entry.nodes.split(',').filter(Boolean) : [],
    noPathRetry: entry['no-path-retry'] ?? '',
    pathsExpected: entry['paths-expected'] ?? null,
  }
}

export function entryErrors(form: EntryForm): Partial<Record<'alias' | 'no-path-retry' | 'paths-expected', string>> {
  const errors: Partial<Record<'alias' | 'no-path-retry' | 'paths-expected', string>> = {}
  const alias = form.alias.trim()
  if (alias && (alias.length > 64 || !ALIAS_RE.test(alias))) errors.alias = '以字母或数字开头，只能包含字母、数字和 . _ -，最长 64 个字符'
  const retry = form.noPathRetry.trim()
  if (retry && !NO_PATH_RETRY_RE.test(retry)) errors['no-path-retry'] = '填写 queue、fail 或重试次数'
  if (form.pathsExpected !== null && !(Number.isInteger(form.pathsExpected) && form.pathsExpected >= 1)) errors['paths-expected'] = '至少为 1'
  return errors
}

/**
 * POST /cluster/multipath/wwid (no `original`) or PUT …/wwid/{wwid}: cleared
 * settings that were set go to `delete`, with the digest of the read entry.
 */
export function entryParams(form: EntryForm, original?: { alias?: string | undefined; nodes?: string | undefined; 'no-path-retry'?: string | undefined; 'paths-expected'?: number | undefined; digest?: string | undefined }): Params {
  const values: Record<string, string | number | undefined> = {
    alias: form.alias.trim() || undefined,
    nodes: form.nodes.length ? [...form.nodes].sort().join(',') : undefined,
    'no-path-retry': form.noPathRetry.trim() || undefined,
    'paths-expected': form.pathsExpected ?? undefined,
  }
  const params: Params = {}
  if (!original) {
    params.wwid = form.wwid.trim()
    for (const [k, v] of Object.entries(values)) if (v !== undefined) params[k] = v
    return params
  }
  const del: string[] = []
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined) params[k] = v
    else if (original[k as keyof typeof original] !== undefined) del.push(k)
  }
  if (del.length) params.delete = del.join(',')
  if (original.digest) params.digest = original.digest
  return params
}

/** Node → SAN "Enable Multipath": a Fibre Channel LUN without any map. */
export function canEnableMultipath(row: Pick<SanLun, 'multipath' | 'transport'>): boolean {
  return row.multipath === 'none' && ['fc', 'fcoe'].includes(row.transport ?? '')
}

// ------------------------------------------------------------- setup

export type SetupType = 'iscsi' | 'fc' | 'nvmeof'

export const SETUP_LABEL: Record<SetupType, string> = { iscsi: 'iSCSI', fc: '光纤通道', nvmeof: 'NVMe over Fabrics' }

export function isSetupType(v: string | undefined): v is SetupType {
  return v === 'iscsi' || v === 'fc' || v === 'nvmeof'
}

export interface SetupCaps {
  /** Datastore.Allocate on /storage. */
  allocate: boolean
  /** Datastore.Audit or Datastore.AllocateSpace on /storage (the setup reads the storage list and LUNs). */
  audit: boolean
  /** Sys.Modify on / (the multipath entry of a Fibre Channel LUN). */
  sysModify: boolean
}

export function setupBlocker(type: SetupType, caps: SetupCaps): string | null {
  if (!caps.allocate) return '需要 /storage 上的 Datastore.Allocate 权限'
  if (!caps.audit) return '需要 /storage 上的 Datastore.Audit 或 Datastore.AllocateSpace 权限'
  if (type === 'fc' && !caps.sysModify) return '需要 / 上的 Sys.Modify 权限'
  return null
}

/** PVE's StorageId vtype. */
export const STORAGE_ID_RE = /^[a-z][a-z0-9\-_.]*[a-z0-9]$/i

export function validateStorageId(id: string, storages?: readonly Pick<SanStorageDef, 'storage'>[]): string | null {
  if (!id) return '请填写 ID'
  if (!STORAGE_ID_RE.test(id)) return '以字母开头、字母或数字结尾，只能包含字母、数字和 - _ .'
  if (storages?.some((s) => s.storage === id)) return `存储 ID ${id} 已被使用，请换一个`
  return null
}

/** A portal still being typed: a lookup would take "192.168" for 192.0.0.168. */
export function portalIncomplete(portal: string): boolean {
  return /[.:[]$/.test(portal) || (portal.startsWith('[') && !portal.includes(']')) || (/^[0-9.]+$/.test(portal) && !/^(\d+\.){3}\d+$/.test(portal))
}

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4_RE = new RegExp(`^${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}$`)

export function isIPv4(v: string): boolean {
  return IPV4_RE.test(v)
}

export function isIPv6(v: string): boolean {
  if (!v.includes(':') || !/^[0-9a-fA-F:.]+$/.test(v)) return false
  let s = v
  const lastColon = s.lastIndexOf(':')
  const tail = s.slice(lastColon + 1)
  if (tail.includes('.')) {
    if (!isIPv4(tail)) return false
    s = s.slice(0, lastColon + 1) + '0:0'
  }
  const halves = s.split('::')
  if (halves.length > 2) return false
  const groups = halves.flatMap((h) => (h === '' ? [] : h.split(':')))
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false
  return halves.length === 2 ? groups.length < 8 : groups.length === 8
}

/** NVMe-oF portal: IPv4 or [IPv6], optionally with a port. */
export function nvmePortalValid(portal: string): boolean {
  const m = portal.match(/^(?:\[(.+)\]|([0-9.]+))(?::([0-9]+))?$/)
  if (!m) return false
  const [, ip6, ip4, port] = m
  if (port !== undefined && !(Number(port) >= 1 && Number(port) <= 65535)) return false
  return ip6 ? isIPv6(ip6) : !!ip4 && isIPv4(ip4)
}

/** One portal, or (list) several separated by spaces, commas or semicolons. */
export function validateNvmePortals(value: string, list = false): string | null {
  const entries = value.trim()
  const parts = (list ? entries.split(/[\s,;]+/) : [entries]).filter(Boolean)
  const invalid = parts.length ? parts.find((e) => !nvmePortalValid(e)) : entries || undefined
  // a list of only separators names no portal, which the storage refuses too; empty is the caller's "required"
  return invalid === undefined ? null : `无效的门户 "${invalid}"：使用 IPv4 地址或方括号中的 IPv6 地址，可带端口`
}

/** Portals of existing (enabled) storages, with the storages using them. */
export function portalSuggestions(storages: readonly SanStorageDef[] | undefined, type: 'iscsi' | 'nvmeof'): { portal: string; storages: string }[] {
  const users = new Map<string, string[]>()
  for (const s of storages ?? []) {
    if (truthy(s.disable)) continue
    let list: string[] = []
    if (type === 'nvmeof' && s.type === 'nvmeof') {
      // drop the default I/O port 4420 so that discovery tries port 8009 first
      list = `${s.portals ?? ''}`
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map((e) => e.replace(/:4420$/, ''))
    } else if (type === 'iscsi' && (s.type === 'iscsi' || s.type === 'iscsidirect')) {
      list = s.portal ? [s.portal] : []
    }
    for (const e of new Set(list)) users.set(e, [...(users.get(e) ?? []), s.storage])
  }
  return [...users.keys()].sort().map((portal) => ({ portal, storages: users.get(portal)!.sort().join(', ') }))
}

export const targetKeyOf = (type: 'iscsi' | 'nvmeof') => (type === 'nvmeof' ? 'subsysnqn' : 'target')

/** The storage of the chosen target / subsystem the setup would reuse. */
export function existingConnection(storages: readonly SanStorageDef[] | undefined, type: 'iscsi' | 'nvmeof', target: string): SanStorageDef | undefined {
  const key = targetKeyOf(type)
  return storages?.find((s) => s.type === type && s[key] === target)
}

/** Why the setup cannot reuse the storage that already connects to this target, if one does. */
export function reuseConflict(
  storages: readonly SanStorageDef[] | undefined,
  { type, target, selectedNodes, scanNode }: { type: 'iscsi' | 'nvmeof'; target: string; selectedNodes: readonly string[]; scanNode: string },
): string | null {
  const nvme = type === 'nvmeof'
  const key = targetKeyOf(type)
  const users = (storages ?? []).filter((s) => target && s[key] === target)
  const base = users[0]
  if (!base) return null
  const what = nvme ? '子系统' : 'target'
  if (users.length !== 1)
    return `存储 ${users.map((s) => s.storage).join('、')} 都在使用这个${what}。向导只能复用由一个存储使用的${what}。`
  if (base.type !== type) return `存储 ${base.storage} 在使用这个${what}。向导只能复用 ${nvme ? 'NVMe over Fabrics' : 'iSCSI'} 存储。`
  if (`${base.content ?? ''}` !== 'none')
    return nvme
      ? `存储 ${base.storage} 直接使用这个子系统的命名空间。如果没有客户机在用，在它的编辑窗口中取消「直接使用命名空间」，否则换一个子系统。`
      : `存储 ${base.storage} 直接使用这个 target 的 LUN。如果没有客户机在用，在它的编辑窗口中取消「直接使用 LUN」，否则换一个 target。`
  if (truthy(base.disable)) return `存储 ${base.storage} 连接这个${what}，但已被禁用。请先启用它。`
  const baseNodes = base.nodes ? base.nodes.split(',') : []
  if (baseNodes.length && !baseNodes.includes(scanNode)) return `存储 ${base.storage} 在节点 ${scanNode} 上不可用。请选择它的某个节点作为扫描节点。`
  if (baseNodes.length && selectedNodes.some((n) => !baseNodes.includes(n))) return `存储 ${base.storage} 不是在所有选中的节点上都可用。`
  if (!nvme && !truthy(base['managed-multipath'])) return `请先在存储 ${base.storage} 的编辑窗口中启用「多路径」。`
  return null
}

/** The selected nodes as a storage restriction: '' when every node is selected. */
export function nodeRestriction(selected: readonly string[], all: readonly string[]): string {
  const sorted = [...new Set(selected)].sort()
  return all.length && all.every((n) => sorted.includes(n)) ? '' : sorted.join(',')
}

export interface SanConnection {
  /** The iSCSI / NVMe-oF storage the volume group's base volume comes from. */
  storage: string
  target: string
  /** Node restriction of the LVM storage ('' = all). */
  nodes: string
  /** Set when the setup added this storage (and must remove it if closed before the end). */
  created?: Record<string, string | number>
}

/** POST /storage of the iSCSI / NVMe-oF storage the setup adds (content none). */
export function connectionParams({
  type,
  id,
  target,
  portal,
  portals,
  nodes,
}: {
  type: 'iscsi' | 'nvmeof'
  id: string
  target: string
  portal: string
  portals: string
  nodes: string
}): Record<string, string | number> {
  const params: Record<string, string | number> =
    type === 'nvmeof'
      ? { type, storage: id, content: 'none', subsysnqn: target, portals: portals.trim() }
      : { type, storage: id, content: 'none', portal: portal.trim(), target, 'managed-multipath': 1 }
  if (nodes) params.nodes = nodes
  return params
}

const DERIVED_KEYS = new Set(['storage', 'type', 'digest', 'shared'])

/**
 * Remove the storage this setup added (closed before the end) only while it
 * is still as added and no storage builds on it.
 */
export function shouldRemoveConnection(storages: readonly SanStorageDef[], connection: SanConnection): SanStorageDef | null {
  const created = connection.created
  if (!created) return null
  const own = storages.find((s) => s.storage === connection.storage)
  if (!own) return null
  const keys = (e: Record<string, unknown>) =>
    Object.keys(e)
      .filter((k) => !DERIVED_KEYS.has(k))
      .sort()
  const text = (k: string, v: unknown) =>
    k === 'nodes'
      ? `${v ?? ''}`
          .split(',')
          .filter(Boolean)
          .sort()
          .join(',')
      : `${v ?? ''}`
  const ownKeys = keys(own)
  const unchanged =
    own.type === created.type &&
    ownKeys.join() === keys(created).join() &&
    ownKeys.every((k) => text(k, own[k]) === text(k, created[k]))
  const used = storages.some((s) => `${s.base ?? ''}`.startsWith(`${connection.storage}:`))
  return unchanged && !used ? own : null
}

/** WWIDs of the volumes of an iSCSI (multipath) or NVMe-oF storage. */
export function connectionWwids(volumes: readonly SanVolume[]): string[] {
  return volumes.map((v) => v.volid.match(/(?:\.dm-uuid-mpath-|:nvme-)(.+)$/)?.[1]).filter((w): w is string => !!w)
}

/** The volume of the chosen LUN in the connection storage's content (base of the LVM storage). */
export function findLunVolume(volumes: readonly SanVolume[], type: 'iscsi' | 'nvmeof', wwid: string): SanVolume | undefined {
  const suffix = type === 'nvmeof' ? `:nvme-${wwid}` : `.dm-uuid-mpath-${wwid}`
  return volumes.find((v) => v.volid.endsWith(suffix))
}

/** LUNs the setup lists: of the connection's target (or its content), FC ones for Fibre Channel. */
export function setupLuns(
  rows: readonly SanLun[],
  { type, connection, wwids }: { type: SetupType; connection?: SanConnection | null | undefined; wwids?: readonly string[] | undefined },
): SanLun[] {
  if (type === 'fc') return rows.filter((r) => ['fc', 'fcoe'].includes(r.transport ?? ''))
  if (!connection) return []
  const key = type === 'nvmeof' ? 'nvme-subsystem' : 'iscsi-target'
  return rows.filter((r) => r[key] === connection.target || (wwids ?? []).includes(r.wwid))
}

/** LUNs with known data or users cannot be picked. */
export function lunBlocked(row: Pick<SanLun, 'used-by-storage' | 'used-by-process' | 'usage'>): boolean {
  return !!row['used-by-storage'] || !!row['used-by-process'] || row.usage === 'lvm' || row.usage === 'other'
}

/** FC: a map exists that the volume group can go on. */
export const fcHasMultipath = (row: Pick<SanLun, 'multipath'>) => ['manual', 'storage', 'unmanaged'].includes(row.multipath)
export const fcReady = (row: Pick<SanLun, 'multipath' | 'by-id'>) => fcHasMultipath(row) && !!row['by-id']

export function multipathSummary(type: SetupType, lun: Pick<SanLun, 'multipath' | 'multipath-storage'>, connection?: SanConnection | null): string {
  if (type === 'nvmeof') return multipathText('native')
  // an explicit entry takes precedence, also for a LUN of the iSCSI storage
  if (lun.multipath === 'manual') return multipathText('manual')
  if (connection) return multipathText('storage', connection.storage)
  return lun.multipath === 'none' ? '显式条目，由本向导添加' : multipathText(lun.multipath, lun['multipath-storage'])
}

export interface VolumeSettings {
  storage: string
  vgname: string
  volumeChain: boolean
  /** '' = all nodes. */
  nodes: string
}

/** POST /storage of the shared LVM storage. */
export function lvmStorageParams(values: VolumeSettings, base?: string): Params {
  const params: Params = { type: 'lvm', storage: values.storage, vgname: values.vgname, shared: 1, content: 'images,rootdir' }
  if (base) params.base = base
  if (values.nodes) params.nodes = values.nodes
  if (values.volumeChain) params['snapshot-as-volume-chain'] = 1
  return params
}

export function setupSummary({
  type,
  values,
  lun,
  connection,
  scanNode,
  formatSize,
}: {
  type: SetupType
  values: VolumeSettings
  lun: SanLun
  connection?: SanConnection | null
  scanNode: string
  formatSize: (n: number | undefined) => string
}): { key: string; value: string }[] {
  const rows: [string, string][] = [
    ['ID', values.storage],
    ['卷组', values.vgname],
  ]
  if (connection) {
    rows.push([type === 'nvmeof' ? 'NVMe over Fabrics 存储' : 'iSCSI 存储', connection.created ? `${connection.storage}（由本向导添加）` : connection.storage])
  }
  rows.push(['WWID', lun.wwid], ['多路径', multipathSummary(type, lun, connection)])
  if (!connection && lun.multipath === 'none') rows.push(['期望路径数', `映射建立后节点 ${scanNode} 的路径数（至少 2 条时）`])
  rows.push(
    ['大小', formatSize(lun.size)],
    ['节点', values.nodes ? values.nodes.split(',').sort().join(', ') : '全部（不限制）'],
    ['扫描节点', scanNode],
    ['允许快照作为卷链', values.volumeChain ? '是' : '否'],
  )
  return rows.map(([key, value]) => ({ key, value }))
}

export function nodesIncludeScanNode(nodes: readonly string[], scanNode: string): string | null {
  return !nodes.length || nodes.includes(scanNode) ? null : `必须包含创建卷组的节点 ${scanNode}`
}

// ------------------------------------------------------- LUN state window

export interface LunNodeStateRow extends SanLunNodeReport {
  node: string
}

/** The nodes of one LUN in the cluster status (only `nodes` when the storage is restricted). */
export function lunStateRows(status: SanStatus | undefined, wwid: string, nodes?: string): LunNodeStateRow[] {
  const lun = status?.luns.find((l) => l.wwid === wwid)
  const wanted = nodes ? nodes.split(',').filter(Boolean) : null
  return Object.entries(lun?.nodes ?? {})
    .filter(([node]) => !wanted || wanted.includes(node))
    .map(([node, report]) => ({ ...report, node }))
    .sort((a, b) => a.node.localeCompare(b.node))
}

/** The advice under "storage was added": waiting for reports, or why the LUN is missing on some nodes. */
export function lunStateAdvice(rows: readonly LunNodeStateRow[], { storage, pending, kind }: { storage: string; pending: boolean; kind: SetupType }): string {
  const lacking = rows
    .filter((r) => r.state === 'missing')
    .map((r) => r.node)
    .sort()
    .join('、')
  const what = kind === 'nvmeof' ? '命名空间' : 'LUN'
  const parts = [`已添加存储 ${storage}。`]
  if (lacking && pending) parts.push(`正在等待这些节点报告${what}：${lacking}。`)
  else if (lacking) {
    parts.push(
      kind === 'nvmeof'
        ? `${lacking} 上缺少这个命名空间，这个存储上的客户机不能在那里运行。请检查阵列上对子系统的主机访问权限。`
        : kind === 'fc'
          ? `${lacking} 上缺少这个 LUN，这个存储上的客户机不能在那里运行。请检查阵列上的 LUN 映射和分区（zoning），然后在 ${lacking} 上重新扫描光纤通道主机。`
          : `${lacking} 上缺少这个 LUN，这个存储上的客户机不能在那里运行。请检查阵列上的 LUN 映射和发起端访问权限。`,
    )
  }
  return parts.join('')
}

// ----------------------------------------------------------- iSCSI tree

export interface IscsiTargetGroup {
  target: string
  sessions: IscsiTargetSession[]
}

/** Sessions grouped by target (search: target, portal, storage, device). */
export function groupIscsiSessions(sessions: readonly IscsiTargetSession[], query = ''): IscsiTargetGroup[] {
  const q = query.trim().toLowerCase()
  const matches = (row: IscsiTargetSession) =>
    !q ||
    [row.target, row.portal, row['used-by-storage'], ...row.devices.map((d) => d.devpath)]
      .filter(Boolean)
      .some((v) => v!.toLowerCase().includes(q))
  const groups = new Map<string, IscsiTargetSession[]>()
  for (const row of sessions.filter(matches)) groups.set(row.target, [...(groups.get(row.target) ?? []), row])
  return [...groups.entries()].map(([target, list]) => ({ target, sessions: list }))
}
