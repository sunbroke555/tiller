import { describe, expect, it } from 'vitest'

import { dnsParams, dnsToForm, searchDomains, validateDnsForm } from './model'

describe('DNS with every search domain (pve-manager 9.2.35+)', () => {
  // GET /nodes/{node}/dns now returns the whole resolv.conf search line, space separated.
  const dns = { search: 'lan example.com corp.example', dns1: '192.168.0.2' }

  it('keeps all domains and normalises separators', () => {
    const form = dnsToForm(dns)
    expect(form.search).toBe('lan example.com corp.example')
    expect(searchDomains(' lan,example.com  x ')).toEqual(['lan', 'example.com', 'x'])
    expect(validateDnsForm(form, true)).toEqual({})
    expect(dnsParams(dns, form)).toBeNull()
    expect(dnsParams(dns, { ...form, search: 'lan,  example.com corp.example ' })).toBeNull()
    expect(dnsParams(dns, { ...form, search: 'lan, example.com' })).toEqual({ search: 'lan example.com', dns1: '192.168.0.2' })
  })

  it('names the invalid domain, and allows only one before 9.2.35', () => {
    expect(validateDnsForm({ search: 'lan bad_domain! x', servers: ['', '', ''] }, true)).toEqual({ search: '不是有效的域名：bad_domain!' })
    expect(validateDnsForm({ search: 'lan example.com', servers: ['', '', ''] }, false)).toEqual({ search: '只能填一个域名' })
    expect(validateDnsForm({ search: '   ', servers: ['', '', ''] }, true)).toEqual({ search: '必填' })
  })
})
