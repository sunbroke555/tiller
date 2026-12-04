import { expect, test } from '../fixtures'

// The limited lab account tester@pve (PVEAuditor on /, PVEVMUser on
// /vms/100): edit affordances it cannot use are hidden or disabled, per
// guest, and nothing crashes. Read-only: it never changes the lab.


test('tester@pve: read-only where it lacks privileges, per guest', async ({ tester, page, pve }) => {
  const guests = await pve.guests()
  const ct = guests.find((g) => g.type === 'lxc' && g.template !== 1 && g.vmid < 1000)
  test.skip(!guests.some((g) => g.vmid === 100) || !guests.some((g) => g.vmid === 101) || !ct, '实验机缺少 100 / 101 / 示例容器')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const node = pve.node

  // Container: auditor only → config tabs are read-only.
  await page.goto(tester.path(`/guest/${node}/lxc/${ct!.vmid}/options`))
  await expect(page.getByRole('note').filter({ hasText: '只读' })).toBeVisible()
  await expect(page.getByRole('switch', { name: '开机自启' })).toBeDisabled()
  await page.goto(tester.path(`/guest/${node}/lxc/${ct!.vmid}/network`))
  await expect(page.getByRole('tabpanel')).toBeVisible()
  await expect(page.getByRole('button', { name: '添加网卡' })).toHaveCount(0)
  await page.goto(tester.path(`/guest/${node}/lxc/${ct!.vmid}/resources`))
  await expect(page.getByRole('note').filter({ hasText: '只读' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加挂载点' })).toHaveCount(0)

  // VM 101: no console tab, no notes/tags editing, snapshots and backup disabled.
  await page.goto(tester.path(`/guest/${node}/qemu/101`))
  const tabs = page.getByRole('navigation', { name: '页面标签' })
  await expect(tabs.getByRole('link', { name: '概要' })).toBeVisible()
  await expect(tabs.getByRole('link', { name: '控制台' })).toHaveCount(0)
  await expect(page.getByText('标签', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '添加备注' })).toHaveCount(0)
  await page.goto(tester.path(`/guest/${node}/qemu/101/snapshots`))
  await expect(page.getByRole('button', { name: '创建快照' })).toBeDisabled()
  await page.goto(tester.path(`/guest/${node}/qemu/101/backup`))
  await expect(page.getByRole('button', { name: '立即备份' }).first()).toBeDisabled()

  // VM 100 (PVEVMUser): console tab and backup are allowed.
  await page.goto(tester.path(`/guest/${node}/qemu/100`))
  await expect(page.getByRole('navigation', { name: '页面标签' }).getByRole('link', { name: '控制台' })).toBeVisible()
  await page.goto(tester.path(`/guest/${node}/qemu/100/backup`))
  await expect(page.getByRole('button', { name: '立即备份' }).first()).toBeEnabled()

  // Node: no shell or syslog tab, notes read-only.
  await page.goto(tester.path(`/node/${node}`))
  const nodeTabs = page.getByRole('navigation', { name: '页面标签' })
  await expect(nodeTabs.getByRole('link', { name: '服务' })).toBeVisible()
  await expect(nodeTabs.getByRole('link', { name: 'Shell' })).toHaveCount(0)
  await expect(nodeTabs.getByRole('link', { name: '系统日志' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '编辑备注' })).toHaveCount(0)

  expect(errors).toEqual([])
})
