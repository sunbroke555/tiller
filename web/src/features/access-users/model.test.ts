import { describe, expect, it } from 'vitest'

import { NO_TOKEN_POLICY, parseTokenPolicy, type TokenPolicy, type UserEntry } from '@/api/access-users'

import {
  canManageTokensOf,
  canSetPassword,
  createTokenParams,
  createUserParams,
  dateToExpire,
  emptyTokenForm,
  emptyUserForm,
  expireLabel,
  expireState,
  expireToDate,
  groupsWith,
  isTfaLocked,
  permissionRows,
  splitTokenid,
  splitUserid,
  tfaEditParams,
  tfaEntryLocked,
  tokenExpiryErrors,
  tokenFormFrom,
  tokenIdError,
  tokenRules,
  rootPamBlocked,
  tokenRows,
  updateTokenParams,
  updateUserParams,
  userFormFromConfig,
  userFormReady,
  userNameError,
  userTfaStatus,
  validateUserForm,
} from './model'

const NOW = new Date(2026, 10, 1, 12, 0, 0).getTime()

describe('ids', () => {
  it('splits user and token ids at the last @ / first !', () => {
    expect(splitUserid('a@b@pve')).toEqual({ name: 'a@b', realm: 'pve' })
    expect(splitUserid('root@pam')).toEqual({ name: 'root', realm: 'pam' })
    expect(splitTokenid('alice@pve!ci')).toEqual({ userid: 'alice@pve', tokenid: 'ci' })
  })
  it('validates names', () => {
    expect(userNameError('alice')).toBeUndefined()
    expect(userNameError('alice@pve')).toMatch(/认证域/)
    expect(userNameError('a b')).toBeDefined()
    expect(tokenIdError('ci')).toBeUndefined()
    expect(tokenIdError('c')).toMatch(/2/)
    expect(tokenIdError('1ci')).toBeDefined()
  })
  it('password realms', () => {
    expect(canSetPassword('pve')).toBe(true)
    expect(canSetPassword('openid')).toBe(false)
    expect(canSetPassword(undefined)).toBe(false)
  })
})

describe('expire', () => {
  it('round-trips local dates and treats empty as never', () => {
    const e = dateToExpire('2027-03-04')
    expect(new Date(e * 1000).getHours()).toBe(0)
    expect(expireToDate(e)).toBe('2027-03-04')
    expect(dateToExpire('')).toBe(0)
    expect(expireToDate(0)).toBe('')
  })
  it('states', () => {
    expect(expireState(0, NOW)).toEqual({ kind: 'never' })
    expect(expireState(NOW / 1000 - 10, NOW).kind).toBe('expired')
    expect(expireState(NOW / 1000 + 3 * 86400, NOW).kind).toBe('soon')
    expect(expireState(NOW / 1000 + 60 * 86400, NOW).kind).toBe('later')
    expect(expireLabel(undefined)).toBe('永不过期')
  })
})

describe('user form → params', () => {
  it('create: pve realm sends the password, groups sorted, empty fields left out', () => {
    const f = { ...emptyUserForm(), name: ' alice ', password: 'secret123', confirm: 'secret123', groups: ['ops', 'admins'], email: 'a@b.c' }
    expect(userFormReady(f, true)).toBe(true)
    expect(createUserParams(f)).toEqual({
      userid: 'alice@pve',
      enable: 1,
      expire: 0,
      password: 'secret123',
      groups: 'admins,ops',
      email: 'a@b.c',
    })
  })
  it('create: other realms never send a password', () => {
    const f = { ...emptyUserForm('pam'), name: 'bob', password: 'ignored1', enable: false, expire: '2027-01-01' }
    const params = createUserParams(f)
    expect(params.password).toBeUndefined()
    expect(params).toMatchObject({ userid: 'bob@pam', enable: 0, expire: dateToExpire('2027-01-01') })
    expect(userFormReady({ ...f, password: '' }, true)).toBe(true)
  })
  it('create: pve realm needs a matching password of 8+ characters', () => {
    const f = { ...emptyUserForm(), name: 'alice', password: 'short', confirm: 'short' }
    expect(validateUserForm(f, true).password).toBeDefined()
    expect(userFormReady(f, true)).toBe(false)
    expect(userFormReady({ ...f, password: 'longenough', confirm: 'different' }, true)).toBe(false)
  })
  it('rejects bad emails', () => {
    expect(validateUserForm({ ...emptyUserForm(), email: 'nope' }, false).email).toBeDefined()
  })
  it('edit: only changed fields; cleared text sends ""; groups as one list', () => {
    const before = userFormFromConfig('alice@pve', { enable: 1, expire: 0, firstname: 'A', email: 'a@b.c', groups: ['ops', 'admins'], keys: 'x' })
    expect(before.keys).toBe('') // TFA marker is not a key id
    expect(updateUserParams(before, before)).toBeNull()
    const after = { ...before, firstname: '', enable: false, groups: ['ops'] }
    expect(updateUserParams(before, after)).toEqual({ enable: 0, groups: 'ops', firstname: '' })
    expect(updateUserParams(before, { ...before, groups: [] })).toEqual({ groups: '' })
    expect(updateUserParams(before, { ...before, groups: ['admins', 'ops'] })).toBeNull()
  })
})

describe('TFA', () => {
  const u = (p: Partial<UserEntry>): UserEntry => ({ userid: 'a@pve', ...p })
  it('users list column (render_tfa)', () => {
    expect(userTfaStatus(u({}), NOW)).toEqual({ kind: 'none' })
    expect(userTfaStatus(u({ keys: 'x!oath' }), NOW)).toEqual({ kind: 'on', label: 'TOTP' })
    expect(userTfaStatus(u({ keys: 'x' }), NOW)).toEqual({ kind: 'on', label: '已开启' })
    expect(userTfaStatus(u({ keys: 'x', 'tfa-locked-until': NOW / 1000 + 60 }), NOW).kind).toBe('locked')
    expect(userTfaStatus(u({ keys: 'x', 'tfa-locked-until': NOW / 1000 - 60 }), NOW).kind).toBe('on')
    expect(userTfaStatus(u({ keys: 'x', 'totp-locked': 1 }), NOW).kind).toBe('totp-locked')
  })
  it('unlock is offered when either lock flag is set', () => {
    expect(isTfaLocked(u({}))).toBe(false)
    expect(isTfaLocked(u({ 'totp-locked': true }))).toBe(true)
    expect(isTfaLocked(u({ 'tfa-locked-until': 1 }))).toBe(true)
  })
  it('entry lock', () => {
    expect(tfaEntryLocked({ 'totp-locked': 1 }, { type: 'totp' }, NOW)).toBe(true)
    expect(tfaEntryLocked({ 'totp-locked': 1 }, { type: 'webauthn' }, NOW)).toBe(false)
    expect(tfaEntryLocked({ 'tfa-locked-until': NOW / 1000 + 5 }, { type: 'webauthn' }, NOW)).toBe(true)
  })
  it('edit params include the password only with a change', () => {
    const before = { description: 'phone', enable: true }
    expect(tfaEditParams(before, before, 'pw')).toBeNull()
    expect(tfaEditParams(before, { description: ' phone2 ', enable: false }, 'pw')).toEqual({ description: 'phone2', enable: 0, password: 'pw' })
    expect(tfaEditParams(before, { description: 'phone', enable: false }, undefined)).toEqual({ enable: 0 })
  })
})

describe('tokens', () => {
  it('flattens users → token rows', () => {
    const rows = tokenRows([
      { userid: 'b@pve', tokens: [{ tokenid: 'x', privsep: 0 }] },
      { userid: 'a@pve', tokens: [{ tokenid: 'y', privsep: 1, expire: 5 }] },
      { userid: 'c@pve', tokens: null },
    ])
    expect(rows.map((r) => r.id)).toEqual(['a@pve!y', 'b@pve!x'])
    expect(rows[0]).toMatchObject({ userid: 'a@pve', tokenid: 'y', expire: 5 })
  })
  it('create sends privsep and expire always (official form), comment when set', () => {
    expect(createTokenParams({ ...emptyTokenForm('a@pve'), tokenid: 'ci' })).toEqual({ privsep: 1, expire: 0 })
    expect(createTokenParams({ ...emptyTokenForm('a@pve'), tokenid: 'ci', privsep: false, comment: ' ci ' })).toEqual({ privsep: 0, expire: 0, comment: 'ci' })
  })
  it('update: changed fields; cleared comment → delete', () => {
    const before = { userid: 'a@pve', tokenid: 'ci', privsep: true, expire: '', comment: 'old', regenerate: false }
    expect(updateTokenParams(before, before)).toBeNull()
    expect(updateTokenParams(before, { ...before, comment: '' })).toEqual({ delete: 'comment' })
    expect(updateTokenParams(before, { ...before, privsep: false, expire: '2027-01-01' })).toEqual({ privsep: 0, expire: dateToExpire('2027-01-01') })
  })
})

describe('groups and permissions', () => {
  it('membership edits keep other groups', () => {
    expect(groupsWith(['b', 'a'], 'c', true)).toBe('a,b,c')
    expect(groupsWith(['a', 'c'], 'c', false)).toBe('a')
    expect(groupsWith(['c'], 'c', false)).toBe('')
  })
  it('permission rows: sorted, filtered, propagate flag', () => {
    const rows = permissionRows({ '/vms': { 'VM.Audit': 1 }, '/': { 'Sys.Audit': 0, 'Datastore.Audit': 1 } })
    expect(rows.map((r) => r.path)).toEqual(['/', '/vms'])
    expect(rows[0]!.privs).toEqual([
      { name: 'Datastore.Audit', propagate: true },
      { name: 'Sys.Audit', propagate: false },
    ])
    expect(permissionRows({ '/vms': { 'VM.Audit': 1 }, '/': { 'Sys.Audit': 1 } }, 'vm.audit').map((r) => r.path)).toEqual(['/vms'])
  })
})

describe('token policy (datacenter token-policy, PVE.dc.TokenEdit of 9.2.31)', () => {
  const policy = (p: Partial<TokenPolicy>): TokenPolicy => ({ ...NO_TOKEN_POLICY, ...p })
  const NOW_S = Math.floor(NOW / 1000)
  const DAY = 86400

  it('parses the option as GET /cluster/options returns it (object) or as a string', () => {
    expect(parseTokenPolicy(undefined)).toEqual(NO_TOKEN_POLICY)
    expect(parseTokenPolicy({ 'require-expiry': 1, 'max-lifetime': '7776000', 'require-privilege-separation': 1, 'disallow-expiry-extension': 0 })).toEqual({
      ...NO_TOKEN_POLICY,
      requireExpiry: true,
      maxLifetime: 7776000,
      requirePrivsep: true,
    })
    expect(parseTokenPolicy('max-lifetime=3600,default-to-max-lifetime=1,disallow-expiry-extension=1,allow-extension-on-regenerate=1')).toEqual({
      ...NO_TOKEN_POLICY,
      maxLifetime: 3600,
      defaultToMax: true,
      disallowExtension: true,
      allowExtensionOnRegenerate: true,
    })
  })

  it('no policy: the dialog stays as before', () => {
    const r = tokenRules(NO_TOKEN_POLICY, { create: true, nowMs: NOW })
    expect(r).toMatchObject({ expiryRequired: false, useLifetime: false, lockPrivsep: false, offerRegenerate: false })
    expect(r.maxDate).toBeUndefined()
    expect(tokenExpiryErrors(emptyTokenForm('a@pve'), r)).toEqual({})
  })

  it('create: requires and pre-fills a compliant date, bounds the picker, locks privsep', () => {
    const r = tokenRules(policy({ maxLifetime: 90 * DAY, requirePrivsep: true }), { create: true, nowMs: NOW })
    const last = expireToDate(NOW_S + 90 * DAY)
    expect(r).toMatchObject({ expiryRequired: true, maxDate: last, prefillDate: last, useLifetime: false, lockPrivsep: true })
    const f = { ...emptyTokenForm('a@pve'), tokenid: 'ci', expire: last, privsep: false }
    expect(tokenExpiryErrors(f, r)).toEqual({})
    const params = createTokenParams(f, r, NOW)
    expect(params.privsep).toBe(1)
    expect(Number(params.expire)).toBeLessThanOrEqual(NOW_S + 90 * DAY)
    expect(tokenExpiryErrors({ ...f, expire: '' }, r).expire).toBeDefined()
    expect(tokenExpiryErrors({ ...f, expire: expireToDate(NOW_S + 91 * DAY) }, r).expire).toBe(`不能晚于 ${last}`)
    // require-expiry alone: a date is required, any date
    expect(tokenRules(policy({ requireExpiry: true }), { create: true, nowMs: NOW })).toMatchObject({ expiryRequired: true, maxDate: undefined })
  })

  it('create: asks for a lifetime when no date fits a sub-day maximum', () => {
    const r = tokenRules(policy({ maxLifetime: 3600 }), { create: true, nowMs: NOW })
    expect(r).toMatchObject({ useLifetime: true, lifetimeVisible: true, lifetimeRequired: true, lifetimeMax: 3600, expiryRequired: false })
    const f = { ...emptyTokenForm('a@pve'), tokenid: 'ci' }
    expect(tokenExpiryErrors(f, r).lifetime).toBeDefined()
    expect(tokenExpiryErrors({ ...f, lifetime: 3601 }, r).lifetime).toBe('最多 3600 秒')
    expect(createTokenParams({ ...f, lifetime: 600 }, r, NOW)).toEqual({ privsep: 1, expire: NOW_S + 600 })
    // A one-day maximum still contains the next midnight at noon.
    expect(tokenRules(policy({ maxLifetime: DAY }), { create: true, nowMs: NOW }).useLifetime).toBe(false)
  })

  it('edit keeps the stored expiration date exactly when other settings change', () => {
    const expire = NOW_S + 10 * DAY + 3 * 3600 + 17 // not a midnight
    const before = tokenFormFrom({ userid: 'a@pve', tokenid: 'ci', id: 'a@pve!ci', expire, privsep: 1, comment: 'old' })
    expect(updateTokenParams(before, { ...before, comment: 'new' }, tokenRules(NO_TOKEN_POLICY, { create: false, originalExpire: expire }))).toEqual({
      comment: 'new',
    })
  })

  it('edit without extension: bounded by the current date, regenerating may extend', () => {
    const expire = NOW_S + 10 * DAY
    const p = policy({ maxLifetime: 90 * DAY, disallowExtension: true, allowExtensionOnRegenerate: true })
    const before = tokenFormFrom({ userid: 'a@pve', tokenid: 'ci', id: 'a@pve!ci', expire, privsep: 1 })
    const r = tokenRules(p, { create: false, originalExpire: expire, originalPrivsep: true, nowMs: NOW })
    expect(r).toMatchObject({ expiryRequired: true, maxDate: expireToDate(expire), offerRegenerate: true })
    const later = { ...before, expire: expireToDate(expire + 5 * DAY) }
    expect(tokenExpiryErrors(later, r).expire).toBeDefined()
    expect(tokenExpiryErrors({ ...before, expire: '' }, r).expire).toBeDefined()
    // with regenerate: up to the maximum lifetime, and the request regenerates
    const regen = { ...later, regenerate: true }
    const r2 = tokenRules(p, { create: false, originalExpire: expire, originalPrivsep: true, regenerate: true, nowMs: NOW })
    expect(r2.maxDate).toBe(expireToDate(NOW_S + 90 * DAY))
    expect(tokenExpiryErrors(regen, r2)).toEqual({})
    expect(updateTokenParams(before, regen, r2, NOW)).toEqual({ expire: dateToExpire(regen.expire), regenerate: 1 })
    // regenerate is not offered without allow-extension-on-regenerate
    expect(tokenRules({ ...p, allowExtensionOnRegenerate: false }, { create: false, originalExpire: expire }).offerRegenerate).toBe(false)
    expect(updateTokenParams(before, regen, tokenRules({ ...p, allowExtensionOnRegenerate: false }, { create: false, originalExpire: expire }))).not.toHaveProperty('regenerate')
  })

  it('edit: a token that predates the policy stays editable', () => {
    const p = policy({ maxLifetime: 30 * DAY, requirePrivsep: true })
    // no expiry, full privileges
    const r = tokenRules(p, { create: false, originalExpire: 0, originalPrivsep: false, nowMs: NOW })
    expect(r).toMatchObject({ expiryRequired: false, lockPrivsep: false })
    // an expiry beyond the maximum: no bound, so other edits still validate
    const far = NOW_S + 365 * DAY
    const r2 = tokenRules(p, { create: false, originalExpire: far, originalPrivsep: true, nowMs: NOW })
    expect(r2.maxDate).toBeUndefined()
    expect(r2.lockPrivsep).toBe(true)
    const before = tokenFormFrom({ userid: 'a@pve', tokenid: 'ci', id: 'a@pve!ci', expire: far, privsep: 1 })
    expect(tokenExpiryErrors(before, r2)).toEqual({})
  })

  it('edit with a sub-day maximum: the lifetime is capped at the current date when extending is forbidden', () => {
    const expire = NOW_S + 1200
    const p = policy({ maxLifetime: 3600, disallowExtension: true })
    const r = tokenRules(p, { create: false, originalExpire: expire, nowMs: NOW })
    expect(r).toMatchObject({ useLifetime: true, lifetimeVisible: true, lifetimeRequired: false, lifetimeMax: 1200, expireCap: expire })
    const before = tokenFormFrom({ userid: 'a@pve', tokenid: 'ci', id: 'a@pve!ci', expire, privsep: 1 })
    expect(updateTokenParams(before, before, r, NOW)).toBeNull()
    expect(updateTokenParams(before, { ...before, lifetime: 600 }, r, NOW + 1000_000)).toEqual({ expire })
    // already expired: nothing left to shorten
    expect(tokenRules(p, { create: false, originalExpire: NOW_S - 5, nowMs: NOW }).lifetimeVisible).toBe(false)
  })
})

describe('root@pam hardening (libpve-access-control 9.2.4)', () => {
  it('only root@pam itself manages root@pam', () => {
    expect(rootPamBlocked('root@pam', 'admin@pve', true)).toBe(true)
    expect(rootPamBlocked('root@pam', 'root@pam!tiller', true)).toBe(true) // its tokens do not count
    expect(rootPamBlocked('root@pam', 'root@pam', true)).toBe(false)
    expect(rootPamBlocked('alice@pve', 'admin@pve', true)).toBe(false)
    expect(rootPamBlocked('root@pam', 'admin@pve', false)).toBe(false) // older PVE
    expect(canManageTokensOf('root@pam', 'admin@pve', true, true)).toBe(false)
    expect(canManageTokensOf('root@pam', 'admin@pve', true, false)).toBe(true)
    expect(canManageTokensOf('alice@pve', 'admin@pve', true, true)).toBe(true)
  })
})
