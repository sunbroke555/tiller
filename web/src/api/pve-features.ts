// Optional PVE APIs that only newer package versions provide.
//
// Older PVE answers unknown endpoints with 501 and rejects unknown parameters
// with 400, so pages hide a control (or skip a parameter) until the node's
// package version is known to support it. Versions come from the package
// changelogs: GET /nodes/{node}/apt/versions gives the exact package version;
// without Sys.Audit, pve-manager features fall back to GET /version.

import { type AptPackageVersion, useAptVersions } from './node-summary'
import { useVersion } from './queries'

export const PVE_FEATURES = {
  /** GET /nodes/{node}/journal: structured, identifiers, units, priority, unit, service, kernel. */
  journalFilters: { pkg: 'pve-manager', min: '9.2.4' },
  /** POST /cluster/ceph/restart-bulk and /nodes/{node}/ceph/restart-bulk. */
  cephRestartBulk: { pkg: 'pve-manager', min: '9.2.5' },
  /** GET /nodes/{node}/ceph/releases. */
  cephReleases: { pkg: 'pve-manager', min: '9.2.7' },
  /** GET /cluster/ceph/health-mute, PUT /cluster/ceph/health-mute/{code}. */
  cephHealthMute: { pkg: 'pve-manager', min: '9.2.12' },
  /** PUT /cluster/ceph/flags: noautoscale. */
  cephNoAutoscale: { pkg: 'pve-manager', min: '9.2.23' },
  /** GET /nodes/{node}/qemu/{vmid}/agent/get-cpustats, get-load, get-disks, get-diskstats. */
  guestAgentStats: { pkg: 'qemu-server', min: '9.2.14' },
  /** POST /storage, PUT /storage/{storage}: on-volume-remove (LVM). */
  storageOnVolumeRemove: { pkg: 'libpve-storage-perl', min: '9.1.12' },
  /** POST /cluster/replication, PUT /cluster/replication/{id}: skip-freeze-fs. */
  replicationSkipFreezeFs: { pkg: 'libpve-guest-common-perl', min: '6.0.6' },

  // ---- PVE 9.2.26 – 9.3.1 (see work/pve-9.3-src/README.md for the sources)
  /** vzdump / backup jobs: notification-mode=none. */
  backupNotificationNone: { pkg: 'pve-manager', min: '9.2.27' },
  /** GET /plugins/storage, /plugins/storage/plugin/{type}: dialogs for third-party storage plugins. */
  storagePluginSchemas: { pkg: 'pve-manager', min: '9.2.29' },
  /** Storage content vm-vol / vm-state / ct-vol (needs every node on 9.2.29+). */
  storageVolumeTypes: { pkg: 'pve-manager', min: '9.2.29' },
  /** Datacenter next-id: unique / enforce. */
  nextIdUnique: { pkg: 'pve-manager', min: '9.2.30' },
  /** Datacenter token-policy and its enforcement in the token dialogs. */
  tokenPolicy: { pkg: 'pve-manager', min: '9.2.31' },
  /** GET /nodes/{node}/access-log, /nodes/{node}/access-log/stats. */
  accessLog: { pkg: 'pve-manager', min: '9.2.31' },
  /** GET /nodes/{node}/apt/history (+ details), GET /nodes/{node}/apt/update-changelogs. */
  aptHistory: { pkg: 'pve-manager', min: '9.2.31' },
  /** QEMU agent option sync-time-on-resume; start/resume/rollback parameter of the same name. */
  agentSyncTime: { pkg: 'qemu-server', min: '9.2.19' },
  /** POST /nodes/{node}/qemu/{vmid}/migrate: skip-config-check. */
  qemuMigrateConfigCheck: { pkg: 'qemu-server', min: '9.2.19' },
  /** POST /nodes/{node}/lxc/{vmid}/migrate: skip-config-check. */
  lxcMigrateConfigCheck: { pkg: 'pve-container', min: '6.1.24' },
  /** PUT /nodes/{node}/maintenance (HA node maintenance). */
  nodeMaintenance: { pkg: 'pve-manager', min: '9.2.33' },
  /** Guest identity (meta uid/ctime, resources uid), cluster ID, restore allow-identity-mismatch. */
  guestIdentity: { pkg: 'pve-manager', min: '9.2.33' },
  /** Network interfaces: vrf, ip-forward. */
  networkVrf: { pkg: 'pve-manager', min: '9.2.34' },
  /** SDN: simple zone dedicated VRF + static routes, subnet DHCP DNS server, WireGuard MTU/status. */
  sdnZoneVrf: { pkg: 'pve-manager', min: '9.2.34' },
  /** Pools: SDN VNets as members (pool index `network`). */
  poolNetworkMembers: { pkg: 'pve-manager', min: '9.2.34' },
  /** GET/PUT /nodes/{node}/dns: every search domain. */
  nodeDnsSearchDomains: { pkg: 'pve-manager', min: '9.2.35' },
  /** /cluster/san, /cluster/multipath, /nodes/{node}/san (LUNs, iSCSI). */
  san: { pkg: 'pve-manager', min: '9.2.36' },
  /** GET /nodes/{node}/version: ui-version. */
  uiVersion: { pkg: 'pve-manager', min: '9.2.37' },
  /** Storage type nvmeof, scan/nvmeof, /nodes/{node}/san/nvmeof. */
  nvmeof: { pkg: 'pve-manager', min: '9.2.38' },
  /** GET /cluster/config/join: pve-version. */
  clusterJoinVersion: { pkg: 'pve-manager', min: '9.2.39' },
  /** DELETE /storage/{storage}: digest. */
  storageRemoveDigest: { pkg: 'libpve-storage-perl', min: '9.1.22' },
  /** iSCSI storage option managed-multipath. */
  iscsiManagedMultipath: { pkg: 'libpve-storage-perl', min: '9.1.19' },
  /** Only root@pam may modify root@pam, its tokens and its TFA lock (libpve-access-control 9.2.4). */
  rootPamOnly: { pkg: 'libpve-access-control', min: '9.2.4' },
  /** GET /nodes/{node}/ceph/releases: is-default accounts for the release running in the cluster (Umbrella opt-in). */
  cephDefaultRelease: { pkg: 'pve-manager', min: '9.2.35' },
} as const satisfies Record<string, { pkg: string; min: string }>

export type PveFeature = keyof typeof PVE_FEATURES

/**
 * Compares Debian-style versions by their numeric parts ("9.2.25" > "9.2.4",
 * "7.0.14-28" > "7.0.14-6"). Any non-digit characters only separate parts.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => (v.match(/\d+/g) ?? []).map(Number)
  const pa = parts(a)
  const pb = parts(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/** "supported" / "unsupported" once a version is known; "unknown" while loading or without permission. */
export type FeatureSupport = 'supported' | 'unsupported' | 'unknown'

export function featureSupport(feature: PveFeature, installed: string | undefined): FeatureSupport {
  if (!installed) return 'unknown'
  return compareVersions(installed, PVE_FEATURES[feature].min) >= 0 ? 'supported' : 'unsupported'
}

/** APT reports the repository candidate in Version and the installed release in OldVersion. */
export function packageFeatureSupport(feature: PveFeature, packages?: readonly AptPackageVersion[]): FeatureSupport {
  const row = packages?.find(p => p.Package === PVE_FEATURES[feature].pkg)
  return featureSupport(feature, row?.CurrentState === 'Installed' ? row.OldVersion : undefined)
}

/** Cluster-level requests execute on the API server. PVE resolves "localhost" to that node. */
export function usePveFeature(feature: PveFeature, node = 'localhost'): FeatureSupport {
  const { pkg } = PVE_FEATURES[feature]
  const apt = useAptVersions(node, { enabled: !!node, retry: false })
  const version = useVersion({ enabled: pkg === 'pve-manager' })
  if (pkg === 'pve-manager' && (apt.isError || !node)) return featureSupport(feature, version.data?.version)
  return packageFeatureSupport(feature, apt.data)
}
