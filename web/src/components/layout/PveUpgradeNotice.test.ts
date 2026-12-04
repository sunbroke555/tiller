import { describe, expect, it } from 'vitest'

import { uiVersionChanged, type NodeVersion } from '@/api/node-summary'

import { localNode } from './PveUpgradeNotice'

describe('PVE upgrade notice', () => {
  it('finds the node answering the API', () => {
    expect(
      localNode([
        { type: 'cluster', id: 'cluster', name: 'lab', nodes: 2, quorate: 1, version: 3 },
        { type: 'node', id: 'node/a', name: 'a', nodeid: 1, online: 1, local: 0 },
        { type: 'node', id: 'node/b', name: 'b', nodeid: 2, online: 1, local: 1 },
      ]),
    ).toBe('b')
    expect(localNode(undefined)).toBeUndefined()
  })

  it('reports a change of ui-version only after a first one was seen', () => {
    // GET /nodes/{node}/version on pve-manager 9.2.37+ (API2/Nodes.pm): "<pve-manager>-<widget-toolkit>".
    const before: NodeVersion = { version: '9.3.0', release: '9.3', repoid: 'abc', 'ui-version': '9.3.0-5.2.22' }
    const after: NodeVersion = { version: '9.3.1', release: '9.3', repoid: 'def', 'ui-version': '9.3.1-5.2.23' }
    expect(uiVersionChanged(undefined, before['ui-version'])).toBe(false)
    expect(uiVersionChanged(before['ui-version'], before['ui-version'])).toBe(false)
    expect(uiVersionChanged(before['ui-version'], after['ui-version'])).toBe(true)
    expect(uiVersionChanged(before['ui-version'], undefined)).toBe(false)
  })
})
