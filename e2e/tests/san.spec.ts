import { expect, test } from '../fixtures'

test('PVE 9.3 SAN status links to node transport identities', async ({ page, pve }) => {
  const { version } = await pve.get<{ version: string }>('/version')
  test.skip(version.localeCompare('9.2.38', 'en', { numeric: true }) < 0, 'Requires node NVMe-oF support')

  await page.goto('/datacenter/san')
  await page.getByRole('link', { name: `${pve.node} 的 SAN` }).click()
  const views = page.getByRole('radiogroup', { name: 'SAN 视图' })
  await views.getByRole('radio', { name: 'iSCSI' }).click()
  const iscsi = await pve.get<{ 'initiator-name'?: string }>(`/nodes/${pve.node}/san/iscsi/status`)
  if (iscsi['initiator-name']) await expect(page.getByText(iscsi['initiator-name'], { exact: true })).toBeVisible()
  const sessions = await pve.get<{ target: string; portal: string }[]>(`/nodes/${pve.node}/san/iscsi/target`)
  for (const { target, portal } of sessions) {
    const group = page.getByRole('list', { name: 'iSCSI target' }).getByRole('listitem').filter({ has: page.getByText(target, { exact: true }) })
    await expect(group.getByText(portal, { exact: true })).toBeVisible()
  }
  await views.getByRole('radio', { name: 'NVMe-oF' }).click()
  const nvme = await pve.get<{ 'host-nqn'?: string }>(`/nodes/${pve.node}/san/nvmeof/status`)
  await expect(page.getByRole('heading', { name: /NVMe over Fabrics/ })).toBeVisible()
  if (nvme['host-nqn']) await expect(page.getByText(nvme['host-nqn'], { exact: true })).toBeVisible()
  const controllers = await pve.get<{ controller: string; portal: string }[]>(`/nodes/${pve.node}/san/nvmeof/controller`)
  for (const { controller, portal } of controllers) {
    const row = page.getByRole('list', { name: '控制器' }).getByRole('listitem').filter({ has: page.getByText(controller, { exact: true }) })
    await expect(row.getByText(portal, { exact: true })).toBeVisible()
  }
})
