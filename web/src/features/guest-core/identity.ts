// Guest identity (PVE 9.2.33+, PVE::GuestIdentity): the read-only `meta`
// property of a VM or CT config carries a random `uid` (20 characters of
// lowercase base32) and `rtime`, the time the guest was registered in this
// cluster in milliseconds. VMs also keep `ctime` (creation time in seconds)
// and `creation-qemu` there. status/current and /cluster/resources report
// the uid as `uid`.

import { tryParsePropertyString } from '@/lib/propstring'

/** First pve-manager version that keeps guest identities (MIN_PVE_MANAGER_VERSION). */
export const GUEST_IDENTITY_MIN_VERSION = '9.2.33'

export interface GuestIdentity {
  uid?: string
  /** Registration time in this cluster, epoch seconds (meta stores milliseconds). */
  registered?: number
  /** Creation time, epoch seconds. */
  created?: number
  /** QEMU version the VM was created with. */
  creationQemu?: string
}

const isDigits = (v: string | undefined): v is string => !!v && /^\d{1,15}$/.test(v)

/** Parse the `meta` property string of a guest config. */
export function parseGuestMeta(meta: string | number | null | undefined): GuestIdentity {
  if (meta === undefined || meta === null || meta === '') return {}
  const m = tryParsePropertyString(String(meta))
  const out: GuestIdentity = {}
  if (m.uid) out.uid = m.uid
  if (isDigits(m.rtime)) out.registered = Math.floor(Number(m.rtime) / 1000)
  if (isDigits(m.ctime)) out.created = Number(m.ctime)
  if (m['creation-qemu']) out.creationQemu = m['creation-qemu']
  return out
}

/** Whether a search text is exactly this uid (only the full uid matches, like the official UI). */
export function matchesUid(uid: string | undefined, text: string): boolean {
  const t = text.trim().toLowerCase()
  return !!uid && !!t && t.split(/\s+/).includes(uid)
}

/**
 * Text for a guest without uid yet. Nodes before 9.2.33 assign none, so the
 * hint names the version when the guest's node is older.
 */
export function pendingIdentityText(nodeTooOld: boolean): string {
  return nodeTooOld
    ? `下次在 PVE ${GUEST_IDENTITY_MIN_VERSION} 或更新版本的节点上修改配置时分配`
    : '下次修改配置时分配'
}

/**
 * CPU count of status/current. pve-container before 6.1.21 returned it as a
 * string for containers with only `cpulimit` ("1.5"), newer versions as number.
 */
export function parseCpus(v: number | string | null | undefined): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : undefined
}
