// Node updates area (node-updates): pending package updates, apt refresh,
// changelogs and the APT repository configuration.
//
//   GET  /nodes/{node}/apt/update          pending updates (cached by pve-daily-update / refresh)
//   POST /nodes/{node}/apt/update          apt-get update → UPID
//   GET  /nodes/{node}/apt/changelog       name, version → plain text
//   GET  /nodes/{node}/apt/versions        Proxmox related packages (see api/node-summary.ts)
//   GET  /nodes/{node}/apt/repositories    files, errors, infos, standard-repos, digest
//   POST /nodes/{node}/apt/repositories    path, index, enabled, digest → enable / disable one repository
//   PUT  /nodes/{node}/apt/repositories    handle, digest → add (or enable) a standard repository
//
// pve-manager 9.2.31+ (PVE_FEATURES.aptHistory):
//   GET  /nodes/{node}/apt/history                  past APT transactions (Sys.Audit; limit)
//   GET  /nodes/{node}/apt/transaction-changelogs   start-time, start-index → changelog groups (Sys.Audit)
//   GET  /nodes/{node}/apt/termlog                  start-time, start-index, format=styled → terminal output (Sys.Syslog)
//   GET  /nodes/{node}/apt/installed-changelog      name, since-version, to-version → entries (Sys.Audit)
//   GET  /nodes/{node}/apt/update-changelogs        changelog groups of the pending updates (Sys.Modify)
// and listing updates / repositories needs only Sys.Audit (refresh, changelog
// and repository changes keep requiring Sys.Modify). The history handlers live
// in a Rust binding (Proxmox::APT::HistoryAPI); fields follow proxmoxlib.js
// (Proxmox.node.APTHistory, APTHistoryChangelogs, PackageChangelog).
//
// The upgrade itself has no REST call: the official UI opens a node shell
// running `pveupgrade` (termproxy cmd=upgrade, root@pam only); see
// features/node-updates/paths.ts. Shapes follow proxmoxlib.js
// (Proxmox.node.APT, Proxmox.node.APTRepositories) and the lab's answers.

import { useQuery, type UseQueryOptions } from '@tanstack/react-query'

import { get, p, post, put } from './client'
import type { AptStandardRepo } from './node-summary'
import { queryKeys } from './queries'
import type { PveBool } from './types'

export type { AptStandardRepo }

type QueryOpts<TData> = Omit<UseQueryOptions<TData, Error, TData>, 'queryKey' | 'queryFn'>

// ------------------------------------------------------------------ types

/** One entry of GET /nodes/{node}/apt/update. */
export interface AptUpdate {
  Package: string
  /** Short description. */
  Title?: string
  /** Long description. */
  Description?: string
  /** Candidate (new) version. */
  Version: string
  /** Installed version. */
  OldVersion?: string
  /** "Proxmox", "Debian", … */
  Origin?: string
  Arch?: string
  Priority?: string
  Section?: string
}

export interface AptRepoOption {
  Key: string
  Values: string[]
}

export type AptFileType = 'list' | 'sources'

/** One repository (a line of a .list file or a stanza of a .sources file). */
export interface AptRepository {
  Types: string[]
  URIs: string[]
  Suites: string[]
  Components?: string[]
  Options?: AptRepoOption[]
  Comment?: string
  FileType: AptFileType
  Enabled: PveBool | boolean
}

export interface AptRepoFile {
  path: string
  'file-type': AptFileType
  repositories: AptRepository[]
  /** SHA-256 of the file as a byte array. */
  digest?: number[]
}

/** Extra information about one repository (origin, warnings). */
export interface AptRepoInfo {
  path: string
  index: number
  /** "origin" | "warning" | "ignore-pre-upgrade-warning" | … */
  kind: string
  message: string
  /** The repository property a warning is about, e.g. "Suites". */
  property?: string
}

export interface AptRepoFileError {
  path: string
  error: string
}

/** GET /nodes/{node}/apt/repositories */
export interface AptRepositories {
  files: AptRepoFile[]
  errors: AptRepoFileError[]
  infos: AptRepoInfo[]
  'standard-repos': AptStandardRepo[]
  /** Digest of all files together, sent back with changes. */
  digest: string
}

// ------------------------------------------------------------ apt history

export type AptChangeAction = 'install' | 'reinstall' | 'upgrade' | 'downgrade' | 'remove' | 'purge' | 'disappear'

/** One package change of a transaction (or of the pending updates). */
export interface AptPackageChange {
  action: AptChangeAction | string
  package: string
  arch?: string
  'old-version'?: string
  'new-version'?: string
  /** Installed automatically as a dependency. */
  automatic?: PveBool | boolean
}

/** One entry of GET /nodes/{node}/apt/history (newest first). */
export interface AptTransaction {
  /** Local time of the start as logged by APT, UNIX epoch (one second resolution). */
  'start-time': number
  /** Order of transactions starting in the same second. */
  'start-index'?: number
  /** Missing if interrupted or still running. */
  'end-time'?: number
  'command-line'?: string
  'requested-by'?: string
  comment?: string
  error?: string
  packages?: AptPackageChange[]
  /** Whether a transaction without end is still running; missing if unknown. */
  running?: PveBool | boolean
}

/** One entry of a Debian changelog. */
export interface AptChangelogEntry {
  version: string
  distributions: string
  urgency?: string
  maintainer?: string
  /** RFC 2822 date as written in the changelog. */
  date?: string
  changes: string
}

/** Changelog of one source package's changes (transaction-changelogs, update-changelogs). */
export interface AptChangelogGroup {
  /** Source package; missing when no changelog is installed. */
  source?: string
  packages: AptPackageChange[]
  entries: AptChangelogEntry[]
  error?: string
  /** The changelog does not list the version, so only its newest entry is shown. */
  'unlisted-version'?: PveBool | boolean
}

// ------------------------------------------------------------- query keys

export const updateKeys = {
  updates: (node: string) => [...queryKeys.node(node), 'apt', 'update'] as const,
  changelog: (node: string, name: string, version: string) => [...queryKeys.node(node), 'apt', 'changelog', name, version] as const,
  /** Same key as nodeKeys.repositories (node summary), so both share the cache. */
  repositories: (node: string) => [...queryKeys.node(node), 'apt', 'repositories'] as const,
  history: (node: string) => [...queryKeys.node(node), 'apt', 'history'] as const,
  transactionChangelogs: (node: string, id: string) => [...queryKeys.node(node), 'apt', 'transaction-changelogs', id] as const,
  termlog: (node: string, id: string) => [...queryKeys.node(node), 'apt', 'termlog', id] as const,
  installedChangelog: (node: string, name: string, since: string, to: string) =>
    [...queryKeys.node(node), 'apt', 'installed-changelog', name, since, to] as const,
  updateChangelogs: (node: string) => [...queryKeys.node(node), 'apt', 'update-changelogs'] as const,
}

/** Stable id of a transaction: several can start in the same second. */
export function transactionId(t: Pick<AptTransaction, 'start-time' | 'start-index'>): string {
  return `${t['start-time']}.${t['start-index'] ?? 0}`
}

const transactionParams = (t: Pick<AptTransaction, 'start-time' | 'start-index'>) => ({
  'start-time': t['start-time'],
  'start-index': t['start-index'] ?? 0,
})

// ------------------------------------------------------------------ hooks

export function useAptUpdates(node: string, options?: QueryOpts<AptUpdate[]>) {
  return useQuery({
    queryKey: updateKeys.updates(node),
    queryFn: ({ signal }) => get<AptUpdate[]>(p`/nodes/${node}/apt/update`, undefined, { signal }),
    staleTime: 60_000,
    retry: 1,
    ...options,
  })
}

export function useAptChangelog(node: string, name: string, version: string, options?: QueryOpts<string>) {
  return useQuery({
    queryKey: updateKeys.changelog(node, name, version),
    queryFn: ({ signal }) => get<string>(p`/nodes/${node}/apt/changelog`, { name, version: version || undefined }, { signal }),
    staleTime: 10 * 60_000,
    retry: false,
    ...options,
  })
}

export function useAptRepositoryConfig(node: string, options?: QueryOpts<AptRepositories>) {
  return useQuery({
    queryKey: updateKeys.repositories(node),
    queryFn: ({ signal }) => get<AptRepositories>(p`/nodes/${node}/apt/repositories`, undefined, { signal }),
    staleTime: 30_000,
    retry: 1,
    ...options,
  })
}

export function useAptHistory(node: string, options?: QueryOpts<AptTransaction[]>) {
  return useQuery({
    queryKey: updateKeys.history(node),
    queryFn: ({ signal }) => get<AptTransaction[]>(p`/nodes/${node}/apt/history`, undefined, { signal }),
    staleTime: 30_000,
    retry: 1,
    ...options,
  })
}

/** Newest transaction only, to poll a running one cheaply (like the official pollRunning). */
export function fetchNewestAptTransaction(node: string): Promise<AptTransaction | undefined> {
  return get<AptTransaction[]>(p`/nodes/${node}/apt/history`, { limit: 1 }).then((d) => d?.[0])
}

export function useAptTransactionChangelogs(node: string, t: AptTransaction | null, options?: QueryOpts<AptChangelogGroup[]>) {
  return useQuery({
    queryKey: updateKeys.transactionChangelogs(node, t ? transactionId(t) : ''),
    queryFn: ({ signal }) =>
      get<AptChangelogGroup[]>(p`/nodes/${node}/apt/transaction-changelogs`, t ? transactionParams(t) : undefined, { signal }),
    enabled: !!t,
    staleTime: 5 * 60_000,
    retry: false,
    ...options,
  })
}

/** Terminal output with SGR styles (format=styled). */
export function useAptTermLog(node: string, t: AptTransaction | null, options?: QueryOpts<string>) {
  return useQuery({
    queryKey: updateKeys.termlog(node, t ? transactionId(t) : ''),
    queryFn: ({ signal }) =>
      get<string>(p`/nodes/${node}/apt/termlog`, t ? { ...transactionParams(t), format: 'styled' } : undefined, { signal }),
    enabled: !!t,
    staleTime: 60_000,
    retry: false,
    ...options,
  })
}

/** Installed changelog of a package, optionally limited to (since, to]. */
export function useAptInstalledChangelog(
  node: string,
  name: string,
  range: { since?: string | undefined; to?: string | undefined },
  options?: QueryOpts<AptChangelogEntry[]>,
) {
  return useQuery({
    queryKey: updateKeys.installedChangelog(node, name, range.since ?? '', range.to ?? ''),
    queryFn: ({ signal }) =>
      get<AptChangelogEntry[]>(
        p`/nodes/${node}/apt/installed-changelog`,
        { name, 'since-version': range.since || undefined, 'to-version': range.to || undefined },
        { signal },
      ),
    staleTime: 10 * 60_000,
    retry: false,
    ...options,
  })
}

/** Changelogs of all pending updates, only the new versions (downloads them: Sys.Modify). */
export function useAptUpdateChangelogs(node: string, options?: QueryOpts<AptChangelogGroup[]>) {
  return useQuery({
    queryKey: updateKeys.updateChangelogs(node),
    queryFn: ({ signal }) => get<AptChangelogGroup[]>(p`/nodes/${node}/apt/update-changelogs`, undefined, { signal }),
    staleTime: 5 * 60_000,
    retry: false,
    ...options,
  })
}

// --------------------------------------------------------------- commands

/** apt-get update; returns a UPID. */
export function refreshPackageIndex(node: string): Promise<string> {
  return post<string>(p`/nodes/${node}/apt/update`)
}

/** Enable or disable one repository (path + index within the file). */
export function setRepositoryEnabled(
  node: string,
  repo: { path: string; index: number; enabled: boolean; digest?: string | undefined },
): Promise<null> {
  return post<null>(p`/nodes/${node}/apt/repositories`, {
    path: repo.path,
    index: repo.index,
    enabled: repo.enabled ? 1 : 0,
    digest: repo.digest,
  })
}

/** Add a standard repository by handle; an existing disabled entry is enabled instead. */
export function addStandardRepository(node: string, handle: string, digest?: string): Promise<null> {
  return put<null>(p`/nodes/${node}/apt/repositories`, { handle, digest })
}
