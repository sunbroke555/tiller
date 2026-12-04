import { nodeShellPath } from '@/lib/resources'

/**
 * Full-screen node shell running `pveupgrade --shell` (termproxy cmd=upgrade),
 * what the official "Upgrade" button opens. Only root@pam may run it.
 */
export function nodeUpgradePath(node: string): string {
  return `${nodeShellPath(node)}?cmd=upgrade`
}

export const UPGRADE_USER = 'root@pam'

export type UpdatesView = 'updates' | 'repositories' | 'versions' | 'history'

export const UPDATES_VIEWS: readonly { id: UpdatesView; label: string }[] = [
  { id: 'updates', label: '可更新' },
  { id: 'repositories', label: '软件源' },
  { id: 'history', label: '历史' },
  { id: 'versions', label: '软件包版本' },
]

/**
 * ?view=… of the tab. Without the right to list updates (Sys.Modify, or
 * Sys.Audit from pve-manager 9.2.31 on) start on the repositories; the
 * history view only exists where the node provides it.
 */
export function parseUpdatesView(value: string | null, canList: boolean, hasHistory = false): UpdatesView {
  if (value === 'repositories' || value === 'versions' || value === 'updates') return value
  if (value === 'history' && hasHistory) return value
  return canList ? 'updates' : 'repositories'
}
