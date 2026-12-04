// APT history (pve-manager 9.2.31+). No lab exists for 9.3: the samples follow
// the fields the official panel reads (proxmoxlib.js 5.2.23 pmx-apt-history,
// APTHistoryChangelogs, PackageChangelog) and the pvenode CLI printer.

import { describe, expect, it } from 'vitest'

import type { AptTransaction } from '@/api/node-updates'
import { transactionId } from '@/api/node-updates'

import {
  EMPTY_HISTORY_FILTER,
  changeSummary,
  changelogRange,
  changesAsText,
  filterTransactions,
  isFiltered,
  linkifyChangelog,
  parseChangelogChanges,
  parseRunning,
  parseTermLog,
  releaseChanges,
  sortTransactions,
  transactionDuration,
  transactionStatus,
  versionsText,
} from './history'
import { parseUpdatesView } from './paths'

const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000

const upgrade: AptTransaction = {
  'start-time': local(2026, 11, 20),
  'start-index': 0,
  'end-time': local(2026, 11, 20) + 95,
  'command-line': 'apt-get dist-upgrade',
  'requested-by': 'root (0)',
  packages: [
    { action: 'upgrade', package: 'base-files', arch: 'amd64', 'old-version': '12.4+deb12u8', 'new-version': '13.8' },
    { action: 'upgrade', package: 'pve-manager', arch: 'amd64', 'old-version': '9.2.25', 'new-version': '9.3.1' },
    { action: 'install', package: 'proxmox-kernel-7.1', arch: 'amd64', 'new-version': '7.1.2-1', automatic: 1 },
    { action: 'remove', package: 'old-tool', arch: 'amd64', 'old-version': '1.0' },
  ],
}
const failed: AptTransaction = {
  'start-time': local(2026, 11, 22),
  'end-time': local(2026, 11, 22) + 3,
  'command-line': 'apt install ceph-common',
  error: 'Sub-process /usr/bin/dpkg returned an error code (1)',
  packages: [{ action: 'upgrade', package: 'ceph-base', 'old-version': '19.2.3-pve1', 'new-version': '20.2.0-pve2' }],
}
const running: AptTransaction = { 'start-time': local(2026, 11, 23), 'start-index': 1, 'command-line': 'apt-get upgrade', running: 1, packages: [] }
const interrupted: AptTransaction = { 'start-time': local(2026, 11, 23), 'start-index': 0, 'command-line': 'apt-get install vim', running: 0 }
const unknown: AptTransaction = { 'start-time': local(2026, 11, 1), 'command-line': 'unattended-upgrade' }

describe('transaction status and duration', () => {
  it('ranks like the official status column', () => {
    expect(transactionStatus(upgrade)).toEqual({ status: 'ok' })
    expect(transactionStatus(failed)).toEqual({ status: 'failed' })
    expect(transactionStatus(running)).toEqual({ status: 'running' })
    expect(transactionStatus(interrupted)).toEqual({ status: 'interrupted' })
    expect(transactionStatus(unknown)).toEqual({ status: 'interrupted', unsure: true })
  })

  it('reads running as boolean or 0/1', () => {
    expect(parseRunning(1)).toBe(true)
    expect(parseRunning('0')).toBe(false)
    expect(parseRunning(false)).toBe(false)
    expect(parseRunning(undefined)).toBeUndefined()
  })

  it('formats durations, also after the clock went back', () => {
    expect(transactionDuration(upgrade)).toBe('1 分 35 秒')
    expect(transactionDuration({ ...upgrade, 'end-time': upgrade['start-time'] })).toBe('<1 秒')
    expect(transactionDuration({ ...upgrade, 'end-time': upgrade['start-time'] - 5 })).toBe('未知')
    expect(transactionDuration(running)).toBe('-')
  })

  it('identifies transactions of the same second by start-index', () => {
    expect(transactionId(running)).not.toBe(transactionId(interrupted))
    expect(transactionId(unknown)).toBe(`${unknown['start-time']}.0`)
    expect(sortTransactions([unknown, interrupted, running, upgrade]).map((t) => t['command-line'])).toEqual([
      'apt-get upgrade',
      'apt-get install vim',
      'apt-get dist-upgrade',
      'unattended-upgrade',
    ])
  })
})

describe('package changes', () => {
  it('marks Debian and Ceph major upgrades', () => {
    expect(releaseChanges(upgrade.packages)).toEqual(['Debian 12 → 13'])
    expect(releaseChanges(failed.packages)).toEqual(['Ceph 19 → 20'])
    expect(releaseChanges([{ action: 'upgrade', package: 'base-files', 'old-version': '13.7', 'new-version': '13.8' }])).toEqual([])
  })

  it('summarises the changes in APT order', () => {
    expect(changeSummary(upgrade.packages)).toBe('Debian 12 → 13，安装 1 个，升级 2 个，删除 1 个')
    expect(changeSummary([])).toBe('')
  })

  it('formats versions and the clipboard list', () => {
    expect(versionsText({ 'old-version': '1', 'new-version': '2' })).toBe('1 → 2')
    expect(versionsText({ 'old-version': '1', 'new-version': '1' })).toBe('1')
    expect(versionsText({ 'old-version': '1' })).toBe('1')
    expect(
      changesAsText([
        { action: 'upgrade', package: 'libc6', arch: 'amd64', 'old-version': '1', 'new-version': '2' },
        { action: 'upgrade', package: 'libc6', arch: 'i386', 'old-version': '1', 'new-version': '2' },
        { action: 'remove', package: 'x', 'old-version': '3' },
      ]),
    ).toBe('libc6:amd64: 1 -> 2\nlibc6:i386: 1 -> 2\nx: 3 (remove)\n')
  })

  it('picks the changelog range per action', () => {
    expect(changelogRange({ action: 'upgrade', package: 'a', 'old-version': '1', 'new-version': '2' })).toEqual({ since: '1', to: '2' })
    expect(changelogRange({ action: 'downgrade', package: 'a', 'old-version': '2', 'new-version': '1' })).toEqual({ since: '1', to: '2' })
    expect(changelogRange({ action: 'reinstall', package: 'a', 'old-version': '2', 'new-version': '2' })).toEqual({ since: undefined, to: '2' })
    expect(changelogRange({ action: 'install', package: 'a', 'new-version': '2' })).toEqual({ since: undefined, to: '2' })
  })
})

describe('history filters', () => {
  const all = [upgrade, failed, running, interrupted, unknown]
  const cmds = (f: Partial<typeof EMPTY_HISTORY_FILTER>) => filterTransactions(all, { ...EMPTY_HISTORY_FILTER, ...f }).map((t) => t['command-line'])

  it('filters by status, major upgrades, days, packages and text', () => {
    expect(isFiltered(EMPTY_HISTORY_FILTER)).toBe(false)
    expect(cmds({})).toHaveLength(5)
    expect(cmds({ status: 'failed' })).toEqual(['apt install ceph-common'])
    expect(cmds({ status: 'interrupted' })).toEqual(['apt-get install vim', 'unattended-upgrade'])
    expect(cmds({ majorOnly: true })).toEqual(['apt-get dist-upgrade', 'apt install ceph-common'])
    expect(cmds({ since: '2026-11-22', until: '2026-11-22' })).toEqual(['apt install ceph-common'])
    expect(cmds({ packages: 'PVE-MAN, kernel' })).toEqual(['apt-get dist-upgrade'])
    expect(cmds({ search: 'DPKG' })).toEqual(['apt install ceph-common'])
    expect(cmds({ search: 'root (0)' })).toEqual(['apt-get dist-upgrade'])
  })
})

describe('terminal output', () => {
  it('splits styled output at SGR sequences, each setting the whole style', () => {
    expect(parseTermLog('Setting up \u001b[1;31mpve\u001b[0m done\u001b[32m')).toEqual([
      { text: 'Setting up ', styles: [] },
      { text: 'pve', styles: ['bold', 'red'] },
      { text: ' done', styles: [] },
    ])
  })
})

describe('Debian changelog text', () => {
  it('nests bullets, joins continuation lines and keeps author headers and paragraphs', () => {
    const changes = [
      '  [ Alice ]',
      '  * api: access log',
      '    - live mode,',
      '      newest first',
      '  * fix #6357: dns search domains',
      '',
      '  Plain paragraph',
      '    indented line',
    ].join('\n')
    expect(parseChangelogChanges(changes)).toEqual([
      { kind: 'author', name: 'Alice' },
      { kind: 'item', text: 'api: access log', children: [{ kind: 'item', text: 'live mode, newest first', children: [] }] },
      { kind: 'item', text: 'fix #6357: dns search domains', children: [] },
      { kind: 'paragraph', text: 'Plain paragraph\n  indented line' },
    ])
  })

  it('links CVEs, Debian bugs and (for Proxmox entries) Proxmox bugs', () => {
    expect(linkifyChangelog('CVE-2026-1234 and Closes: #12, #34', false)).toEqual([
      { text: 'CVE-2026-1234', href: 'https://security-tracker.debian.org/tracker/CVE-2026-1234' },
      { text: ' and ' },
      { text: 'Closes: ' },
      { text: '#12', href: 'https://bugs.debian.org/12' },
      { text: ', ' },
      { text: '#34', href: 'https://bugs.debian.org/34' },
    ])
    expect(linkifyChangelog('fix #6357: dns', true)[0]).toEqual({ text: 'fix #6357', href: 'https://bugzilla.proxmox.com/show_bug.cgi?id=6357' })
    expect(linkifyChangelog('fix #6357: dns', false)).toEqual([{ text: 'fix #6357: dns' }])
  })
})

describe('updates views', () => {
  it('offers the history only where the node has it', () => {
    expect(parseUpdatesView('history', true, true)).toBe('history')
    expect(parseUpdatesView('history', true, false)).toBe('updates')
    expect(parseUpdatesView(null, false, true)).toBe('repositories')
  })
})
