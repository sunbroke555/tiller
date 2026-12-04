import { describe, expect, it } from 'vitest'

import { matchesUid, parseCpus, parseGuestMeta, pendingIdentityText } from './identity'

describe('guest identity', () => {
  it('parses the meta property of a VM (qemu-server 9.2.21+)', () => {
    expect(parseGuestMeta('creation-qemu=10.1.2,ctime=1763000000,rtime=1763600000123,uid=k7m2q4x9b3n5p6r8t2v4')).toEqual({
      uid: 'k7m2q4x9b3n5p6r8t2v4',
      registered: 1763600000,
      created: 1763000000,
      creationQemu: '10.1.2',
    })
  })

  it('handles containers, old guests and garbage', () => {
    expect(parseGuestMeta('rtime=1763600000999,uid=abcdefghijklmnopqrst')).toEqual({ uid: 'abcdefghijklmnopqrst', registered: 1763600000 })
    // Before 9.2.33: only the creation data of a VM.
    expect(parseGuestMeta('creation-qemu=8.1.2,ctime=1700000000')).toEqual({ created: 1700000000, creationQemu: '8.1.2' })
    expect(parseGuestMeta(undefined)).toEqual({})
    expect(parseGuestMeta('rtime=soon')).toEqual({})
  })

  it('matches only the full uid', () => {
    expect(matchesUid('k7m2q4x9b3n5p6r8t2v4', ' K7M2Q4X9B3N5P6R8T2V4 ')).toBe(true)
    expect(matchesUid('k7m2q4x9b3n5p6r8t2v4', 'web k7m2q4x9b3n5p6r8t2v4')).toBe(true)
    expect(matchesUid('k7m2q4x9b3n5p6r8t2v4', 'k7m2')).toBe(false)
    expect(matchesUid(undefined, 'k7m2q4x9b3n5p6r8t2v4')).toBe(false)
  })

  it('explains a missing uid', () => {
    expect(pendingIdentityText(false)).toBe('下次修改配置时分配')
    expect(pendingIdentityText(true)).toContain('9.2.33')
  })

  it('reads status cpus as number or string', () => {
    expect(parseCpus(2)).toBe(2)
    expect(parseCpus('1.5')).toBe(1.5)
    expect(parseCpus('')).toBeUndefined()
    expect(parseCpus(undefined)).toBeUndefined()
  })
})
