// SAN views against mocked PVE responses: the version gate, the LUN list and
// its path table, the wipe confirmation and the NVMe-oF disconnect request.

import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NvmeofController, SanLun } from '@/api/san'
import type { NodeResource } from '@/api/types'

import { LunWipeDialog } from './LunWipeDialog'
import NodeSanTab from './NodeSanTab'
import { NodeNvmeofView } from './NodeNvmeofView'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const FC_LUN: SanLun = {
  devpath: '/dev/dm-4',
  size: 53687091200,
  transport: 'fc',
  state: 'degraded',
  'paths-total': 2,
  'paths-active': 1,
  'paths-expected': 2,
  'path-list': [
    { device: 'sdd', state: 'active', 'checker-state': 'ready', 'host-wwpn': '0x10000090fa000001' },
    { device: 'sde', state: 'failed', 'checker-state': 'faulty', 'host-wwpn': '0x10000090fa000002' },
  ],
  usage: 'unused',
  'by-id': '/dev/disk/by-id/dm-uuid-mpath-3600a0980383',
  wwid: '3600a0980383',
  name: 'fc-lun',
  multipath: 'manual',
}

const CONTROLLER: NvmeofController = {
  controller: 'nvme3',
  subsysnqn: 'nqn.2014-08.org.example:subsys1',
  transport: 'tcp',
  portal: 'traddr=10.0.0.5,trsvcid=4420',
  state: 'live',
  namespaces: 2,
  'used-by-storage': 'nvme-base',
}

type Route = (path: string, init?: RequestInit) => Response | undefined

let calls: { method: string; url: URL; body?: string }[]
function setup(route: Route, managerVersion = '9.3.1') {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://x')
      calls.push({ method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : undefined })
      if (url.pathname.endsWith('/apt/versions')) return json({ data: [{ Package: 'pve-manager', CurrentState: 'Installed', OldVersion: managerVersion, Version: managerVersion }] })
      if (url.pathname.endsWith('/api2/json/version')) return json({ data: { version: managerVersion } })
      return route(url.pathname, init) ?? json({ data: null, message: 'not implemented' }, 501)
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({ matches: query.includes('min-width: 1024px'), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const resource = { type: 'node', node: 'pve1', status: 'online', id: 'node/pve1' } as unknown as NodeResource

describe('NodeSanTab', () => {
  it('lists the LUNs and shows the paths of one', async () => {
    const wrapper = setup((path) => (path.endsWith('/nodes/pve1/san/luns') ? json({ data: [FC_LUN] }) : undefined))
    render(<NodeSanTab node="pve1" resource={resource} />, { wrapper })

    const row = await screen.findByRole('button', { name: /fc-lun/ })
    expect(screen.getAllByText('1/2').length).toBeGreaterThan(0)
    fireEvent.click(row)
    expect(await screen.findByRole('columnheader', { name: '检查器' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '主机 WWPN' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'ANA' })).not.toBeInTheDocument()
    expect(screen.getByText('faulty')).toBeInTheDocument()
    // only root@pam may wipe
    expect(screen.getByRole('button', { name: /擦除/ })).toBeDisabled()
  })

  it('shows a version notice instead of the views on pve-manager older than 9.2.36', async () => {
    const wrapper = setup(() => undefined, '9.2.30')
    render(<NodeSanTab node="pve1" resource={resource} />, { wrapper })
    expect(await screen.findByText(/需要 pve-manager 9\.2\.36 或更新/)).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'SAN 视图' })).not.toBeInTheDocument()
  })
})

describe('LunWipeDialog', () => {
  it('needs the confirmation and the typed ID, asks about plugins, and wipes by the by-id path', async () => {
    const wrapper = setup((path, init) => {
      if (path.endsWith('/api2/json/storage')) return json({ data: [{ storage: 'local', type: 'dir' }, { storage: 'bb', type: 'blockbridge', disable: 1 }] })
      if (path.endsWith('/nodes/pve1/disks/wipedisk') && init?.method === 'PUT') return json({ data: 'UPID:pve1:00001234:00005678:65000000:wipedisk:dm-4:root@pam:' })
    })
    render(<LunWipeDialog node="pve1" lun={{ ...FC_LUN, multipath: 'none' }} onClose={() => {}} />, { wrapper })

    const check = await screen.findByRole('checkbox', { name: '没有其他主机或存储插件在使用这个 LUN' })
    const submit = screen.getByRole('button', { name: '擦除' })
    expect(submit).toBeDisabled()
    fireEvent.click(check)
    fireEvent.change(screen.getByLabelText(/请输入 ID 以确认/), { target: { value: 'fc-lun' } })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url.pathname).toBe('/api2/json/nodes/pve1/disks/wipedisk')
    expect(new URLSearchParams(put.body).get('disk')).toBe('/dev/disk/by-id/dm-uuid-mpath-3600a0980383')
  })
})

describe('NodeNvmeofView', () => {
  it('disconnects a controller only if it still has its subsystem and portal', async () => {
    const wrapper = setup((path, init) => {
      if (path.endsWith('/san/nvmeof/status')) return json({ data: { supported: 1, 'host-nqn': 'nqn.2014-08.org.nvmexpress:uuid:1' } })
      if (path.endsWith('/san/nvmeof/controller')) return json({ data: [CONTROLLER] })
      if (path.endsWith('/san/nvmeof/controller/nvme3') && init?.method === 'DELETE')
        return json({ data: 'UPID:pve1:00001234:00005678:65000000:nvmedisconnect:nvme3:root@pam:' })
    })
    render(<NodeNvmeofView node="pve1" />, { wrapper })

    expect(await screen.findByText('nqn.2014-08.org.nvmexpress:uuid:1')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '断开 nvme3' }))
    fireEvent.click(await screen.findByRole('button', { name: '断开' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
    const del = calls.find((c) => c.method === 'DELETE')!
    expect(del.url.pathname).toBe('/api2/json/nodes/pve1/san/nvmeof/controller/nvme3')
    expect(del.url.searchParams.get('subsysnqn')).toBe(CONTROLLER.subsysnqn)
    expect(del.url.searchParams.get('portal')).toBe(CONTROLLER.portal)
  })
})
