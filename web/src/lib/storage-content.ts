// Storage content lists with the volume types of guests (libpve-storage-perl
// ≥ 9.1.17): a storage can be restricted to 'vm-vol' (VM disks), 'vm-state'
// (saved VM states) or 'ct-vol' (container volumes) instead of the generic
// 'images' / 'rootdir', which keep allowing all volumes of VMs / containers.
// Older PVE only ever reports the generic types, so everything here is a no-op
// for them.

export type VolumeType = 'vm-vol' | 'vm-state' | 'ct-vol'

/** Volume type → the generic content type that allows it. */
export const GENERIC_CONTENT: Record<VolumeType, 'images' | 'rootdir'> = {
  'vm-vol': 'images',
  'vm-state': 'images',
  'ct-vol': 'rootdir',
}

export const VOLUME_TYPES = Object.keys(GENERIC_CONTENT) as VolumeType[]

export function isVolumeType(c: string): c is VolumeType {
  return c in GENERIC_CONTENT
}

/** "images,vm-state" / ['images'] → trimmed, non-empty entries. */
export function contentList(content: string | readonly string[] | undefined | null): string[] {
  const parts = typeof content === 'string' ? content.split(',') : [...(content ?? [])]
  return parts.map((c) => c.trim()).filter(Boolean)
}

/**
 * Whether a storage's content list allows `type` (official contentAllows /
 * PVE::Storage::Common::content_allows): a generic type allows its volume
 * types, and a volume type counts as its generic type.
 */
export function contentAllows(content: string | readonly string[] | undefined | null, type: string): boolean {
  const generic = GENERIC_CONTENT as Record<string, string>
  return contentList(content).some((c) => c === type || c === generic[type] || generic[c] === type)
}

/** The volume type a picker for `content` needs: VM disks for images, CT volumes for rootdir. */
export function defaultVolumeType(content: string | readonly string[] | undefined): VolumeType | undefined {
  if (typeof content !== 'string') return content?.length === 1 ? defaultVolumeType(content[0]) : undefined
  return content === 'images' ? 'vm-vol' : content === 'rootdir' ? 'ct-vol' : undefined
}
