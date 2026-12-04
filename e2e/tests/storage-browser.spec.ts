import crypto from 'node:crypto'

import type { Page } from '@playwright/test'

import { chooseOption, env, expect, test, type PveApi } from '../fixtures'

// Storage browser (area storage-browser) against the lab: storage list,
// summary, upload / URL download / templates / OCI pull, backups (notes,
// protection, prune, restore), VM disks and disk-image import.
//
// Writes (@lab, desktop) only touch objects of this area: guests 3800–3899
// named e2e-storage-browser-*, files named e2e-sb-*, and backups of those
// guests. The phone checks open the dialogs and menus and cancel them.
// Run: rt -- bash -lc 'set -a; . ~/.config/pve-web/lab.env; set +a; make e2e-area AREA=storage-browser PORT=8110'

const PREFIX = 'e2e-storage-browser'
const VMID_MIN = 3800
const VMID_MAX = 3899
/** Host the lab can reach this app server on (URL download test). */
const LAN_HOST = process.env.E2E_LAN_HOST ?? '192.168.0.32'

interface Volume {
  volid: string
  vmid?: number | string
  protected?: number
  content: string
}

const ID = { source: VMID_MIN + 20, restored: VMID_MIN + 21, imported: VMID_MIN + 25, orphan: VMID_MIN + 29 }

/** Unique file name part per run. */
const stamp = () => Date.now().toString(36).slice(-6)

async function deleteVolume(pve: PveApi, storage: string, volid: string) {
  try {
    await pve.run('DELETE', `/nodes/${pve.node}/storage/${storage}/content/${encodeURIComponent(volid)}`)
  } catch (e) {
    if (!/does not exist|no such|not found|No such/i.test(String(e))) throw e
  }
}

/** Remove leftovers of this area: guests, e2e-sb-* files, backups and disks of 3800–3899. */
async function sweepArea(pve: PveApi) {
  for (const g of await pve.guests()) {
    if (g.vmid >= VMID_MIN && g.vmid <= VMID_MAX && g.name?.startsWith(PREFIX)) await pve.destroyGuest(g.vmid)
  }
  const mine = (v: Volume) => {
    const vmid = Number(v.vmid)
    return /:(iso|vztmpl|import)\/e2e-sb-/.test(v.volid) || (vmid >= VMID_MIN && vmid <= VMID_MAX)
  }
  const guests = new Set((await pve.guests()).map((g) => g.vmid))
  for (const storage of ['local', 'local-lvm']) {
    const list = await pve.get<Volume[]>(`/nodes/${pve.node}/storage/${storage}/content`)
    for (const v of list.filter(mine)) {
      if ((v.content === 'images' || v.content === 'rootdir') && guests.has(Number(v.vmid))) continue
      if (v.protected) {
        await pve.put(`/nodes/${pve.node}/storage/${storage}/content/${encodeURIComponent(v.volid)}`, { protected: 0 })
      }
      await deleteVolume(pve, storage, v.volid)
    }
  }
}

/** Run a page action: desktop header buttons / "更多操作", phone action dock / "更多". */
async function pageAction(page: Page, mobile: boolean, name: string) {
  const bar = mobile ? page.getByRole('toolbar', { name: '操作' }) : page.locator('main header').first()
  await expect(bar.getByRole('button').first()).toBeVisible()
  const direct = bar.getByRole('button', { name, exact: true })
  if (await direct.count()) {
    await direct.click()
    return
  }
  await bar.getByRole('button', { name: mobile ? '更多' : '更多操作' }).click()
  await page.getByRole('menuitem', { name }).click()
}

const row = (page: Page, name: string) => page.getByRole('button', { name: `${name} 详情` })

async function rowAction(page: Page, name: string, action: string) {
  await settled(page)
  await page.getByRole('button', { name: `${name} 的操作` }).click()
  // Exact: "保护" vs "取消保护", and disabled items carry a hint in their name.
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

/**
 * No menu open and no dialog still animating out: a closing dialog hands focus
 * back to its trigger when the animation ends, which closes a (non-modal) row
 * menu opened in the meantime.
 */
async function settled(page: Page) {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test.describe('storage list and summary', () => {
  test('lists storages with type, content and usage, filters by content', async ({ page, pve }) => {
    await page.goto('/storage')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('存储')
    // Scoped to the page: on desktop the sidebar resource tree has links with the same names.
    const main = page.getByRole('main')
    // On a cluster the same storage has a card per node, named "存储 local（<node>）".
    const card = (storage: string) => main.getByRole('link', { name: new RegExp(`^存储 ${storage}(（${pve.node}）)?$`) })
    const local = card('local')
    const lvm = card('local-lvm')
    await expect(local).toContainText('目录')
    await expect(local).toContainText('ISO 镜像')
    await expect(lvm).toContainText('LVM-Thin')
    await expect(local.getByRole('meter')).toBeVisible()

    await page.getByRole('radio', { name: '备份' }).click()
    await expect(page).toHaveURL(/content=backup/)
    await expect(lvm).toHaveCount(0)
    await expect(local).toBeVisible()

    await local.click()
    await expect(page).toHaveURL(new RegExp(`/storage/${pve.node}/local$`))
    const summary = page.getByRole('tabpanel', { name: '概要' })
    await expect(summary).toContainText('已用空间')
    await expect(summary).toContainText('/var/lib/vz')
    await expect(summary).toContainText('已激活')
    await summary.getByRole('radio', { name: '周' }).click()
    await expect(summary.getByRole('img', { name: /用量趋势/ })).toBeVisible()
    // Content cards link to the tabs.
    await summary.getByRole('link', { name: /ISO 镜像/ }).click()
    await expect(page).toHaveURL(new RegExp(`/storage/${pve.node}/local/iso$`))
  })

  test('bottom navigation lands on the storage list', { tag: '@mobile' }, async ({ page, pve }) => {
    await page.goto('/')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '存储' }).click()
    await expect(page).toHaveURL(/\/storage$/)
    await expect(page.getByRole('link', { name: new RegExp(`^存储 local(（${pve.node}）)?$`) })).toBeVisible()
  })

  test('container template catalog marks downloaded templates', async ({ page, pve, mobile }) => {
    const catalog = await pve.get<{ template: string; package: string; version: string }[]>(`/nodes/${pve.node}/aplinfo`)
    const present = await pve.get<Volume[]>(`/nodes/${pve.node}/storage/local/content`, { content: 'vztmpl' })
    const have = catalog.find((t) => present.some((v) => v.volid.endsWith(`/${t.template}`)))

    await page.goto(`/storage/${pve.node}/local/vztmpl`)
    await pageAction(page, mobile, '容器模板')
    const dlg = page.getByRole('dialog', { name: '容器模板' })
    await expect(dlg.getByRole('list', { name: '模板' }).getByRole('listitem').first()).toBeVisible({ timeout: 20_000 })
    await dlg.getByRole('radio', { name: '系统' }).click()
    await dlg.getByRole('searchbox', { name: '搜索模板' }).fill(have ? have.template : 'debian')
    const items = dlg.getByRole('list', { name: '模板' }).getByRole('listitem')
    await expect(items.first()).toBeVisible()
    if (have) await expect(dlg.getByRole('button', { name: `下载 ${have.package} ${have.version}`, exact: true })).toHaveText('已下载')
    await dlg.getByRole('searchbox', { name: '搜索模板' }).fill('zzz-no-such-template')
    await expect(dlg.getByText('没有匹配的模板')).toBeVisible()
  })

  test('upload dialog and row menus open (cancelled)', { tag: '@mobile' }, async ({ page, pve }) => {
    const isos = await pve.get<Volume[]>(`/nodes/${pve.node}/storage/local/content`, { content: 'iso' })
    await page.goto(`/storage/${pve.node}/local/iso`)
    await pageAction(page, true, '上传')
    const dlg = page.getByRole('dialog', { name: '上传文件' })
    await expect(dlg.getByRole('radio', { name: 'ISO 镜像' })).toHaveAttribute('aria-checked', 'true')
    await expect(dlg.getByLabel('选择文件')).toBeAttached()
    await dlg.getByRole('button', { name: '取消' }).click()
    await expect(dlg).toBeHidden()

    const iso = isos[0]?.volid.replace(/^local:iso\//, '')
    if (iso) {
      await settled(page)
      await page.getByRole('button', { name: `${iso} 的操作` }).click()
      await expect(page.getByRole('menuitem', { name: '删除' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
    }
  })
})

// Guest import (OVA / ESXi) needs a real appliance or an ESXi host the lab does
// not have: the import volume, its metadata and the create request are
// mocked; nothing reaches the lab.
test('guest import maps disks, NICs, CD drives, OS type and VirtIO (mocked OVA)', async ({ page, pve }) => {
  const ova = 'e2e-p1-win.ova'
  const volid = `local:import/${ova}`
  await page.route(`**/api2/json/nodes/${pve.node}/storage/local/content?*`, async (route) => {
    if (new URL(route.request().url()).searchParams.get('content') !== 'import') return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { data: unknown[] }
    const fake = { volid, content: 'import', format: 'ova', size: 1_610_612_736, ctime: Math.floor(Date.now() / 1000) }
    return route.fulfill({ response: res, json: { data: [...body.data, fake] } })
  })
  await page.route(`**/api2/json/nodes/${pve.node}/storage/local/import-metadata?*`, (route) =>
    route.fulfill({
      json: {
        data: {
          type: 'vm',
          source: volid,
          'create-args': { name: 'e2e-p1-win', ostype: 'win11', bios: 'ovmf', machine: 'q35', memory: 64, cores: 1, sockets: 1, scsihw: 'pvscsi', boot: 'order=scsi0;net0' },
          disks: {
            efidisk0: 'efi',
            scsi0: { volid: `${volid}/win-disk1.vmdk`, size: 1_073_741_824 },
            scsi1: { volid: `${volid}/win-disk2.vmdk`, size: 536_870_912 },
          },
          net: { net0: { model: 'vmxnet3', macaddr: '00:50:56:AA:BB:01', bridge: 'VM Network' } },
          warnings: [{ type: 'ova-needs-extracting' }],
        },
      },
    }),
  )
  // The lab has one disk storage (local-lvm, raw only): add a file storage that can hold qcow2.
  await page.route(`**/api2/json/nodes/${pve.node}/storage?*`, async (route) => {
    const q = new URL(route.request().url()).searchParams
    if (q.get('content') !== 'images' || q.get('format') !== '1') return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { data: unknown[] }
    const dir = {
      storage: 'e2e-dir',
      type: 'dir',
      content: 'images',
      active: 1,
      enabled: 1,
      shared: 0,
      total: 10 * 2 ** 30,
      used: 9 * 2 ** 30,
      avail: 2 ** 30,
      formats: { default: 'qcow2', supported: ['raw', 'qcow2', 'vmdk'] },
    }
    return route.fulfill({ response: res, json: { data: [...body.data, dir] } })
  })
  const posted: Record<string, string>[] = []
  await page.route(`**/api2/json/nodes/${pve.node}/qemu`, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.push(Object.fromEntries(new URLSearchParams(route.request().postData() ?? '')))
    return route.fulfill({ status: 500, json: { data: null, message: 'e2e：已拦截，不创建' } })
  })

  await page.goto(`/storage/${pve.node}/local/import`)
  await rowAction(page, ova, '导入')
  const dlg = page.getByRole('dialog', { name: '导入虚拟机' })
  await expect(dlg.getByRole('combobox', { name: '操作系统' })).toContainText('Windows 11')
  await dlg.getByRole('textbox', { name: 'VM ID' }).fill('3795')
  await expect(dlg.getByText('可用', { exact: true })).toBeVisible({ timeout: 10_000 })
  await dlg.getByRole('combobox', { name: '默认存储' }).click()
  await page.getByRole('option', { name: /^local-lvm/ }).click()

  // Disks: SCSI → SATA for Windows (VirtIO preparation), the second one on its own storage.
  await expect(dlg.getByRole('group', { name: '磁盘 scsi0' })).toContainText('→ sata0')
  const disk2 = dlg.getByRole('group', { name: '磁盘 scsi1' })
  await disk2.getByRole('combobox', { name: '存储' }).click()
  await page.getByRole('option', { name: /^e2e-dir/ }).click()
  await expect(disk2.getByRole('combobox', { name: '格式' })).toContainText('qcow2')

  // NIC: the source's "VM Network" is no bridge here → default bridge; VLAN 20.
  const nic = dlg.getByRole('group', { name: '网卡 net0' })
  await expect(nic.getByRole('combobox', { name: '网桥' })).toContainText('默认（vmbr0）')
  await nic.getByRole('textbox', { name: 'VLAN' }).fill('20')
  // Windows: an extra CD drive for the VirtIO driver ISO.
  await expect(dlg.getByRole('group', { name: '光驱 ide0' })).toBeVisible()

  const advanced = dlg.getByRole('button', { name: '高级选项' })
  if ((await advanced.getAttribute('aria-expanded')) === 'false') await advanced.click()
  await expect(dlg.getByRole('switch', { name: '为 VirtIO-SCSI 做准备' })).toBeChecked()
  await expect(dlg.getByRole('combobox', { name: 'SCSI 控制器' })).toContainText('VirtIO SCSI single')

  await dlg.getByRole('button', { name: '导入', exact: true }).click()
  await expect(dlg.getByText('e2e：已拦截，不创建')).toBeVisible()
  expect(posted).toHaveLength(1)
  expect(posted[0]).toMatchObject({
    vmid: '3795',
    name: 'e2e-p1-win',
    ostype: 'win11',
    cpu: 'x86-64-v2-AES',
    scsihw: 'virtio-scsi-single',
    efidisk0: 'local-lvm:0,efitype=4m,format=raw',
    sata0: `local-lvm:0,import-from=${volid}/win-disk1.vmdk,format=raw`,
    sata1: `e2e-dir:0,import-from=${volid}/win-disk2.vmdk,format=qcow2`,
    boot: 'order=sata0;net0',
    net0: 'vmxnet3=00:50:56:AA:BB:01,bridge=vmbr0,tag=20',
    ide0: 'none,media=cdrom',
  })
  expect(posted[0]).not.toHaveProperty('scsi0')

  // Linux instead: SCSI stays, no driver CD, the source's controller comes back.
  // Pick it by typing: on the phone sheet the popover sometimes opens off-screen
  // after the failed submit above, so clicking the option can time out.
  const os = dlg.getByRole('combobox', { name: '操作系统' })
  await os.click()
  await page.keyboard.type('l26')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(os).toContainText('Linux 6.x')
  await expect(dlg.getByRole('group', { name: '光驱 ide0' })).toHaveCount(0)
  await expect(dlg.getByRole('group', { name: '磁盘 scsi0' })).not.toContainText('→')
  await expect(dlg.getByRole('combobox', { name: 'SCSI 控制器' })).toContainText('VMware PVSCSI')

  await dlg.getByRole('button', { name: '取消' }).click()
  await expect(dlg).toBeHidden()
})

test.describe('lab content', { tag: '@lab' }, () => {
  test.beforeAll(async ({ pve }) => {
    await sweepArea(pve)
  })

  test.describe('adding content', () => {
    test('uploads an ISO with a checksum and deletes it after typing its name', async ({ page, pve, mobile, cleanup }) => {
      const name = `e2e-sb-${stamp()}.iso`
      cleanup.add(() => deleteVolume(pve, 'local', `local:iso/${name}`))
      const buffer = crypto.randomBytes(512 * 1024)
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')

      await page.goto(`/storage/${pve.node}/local/iso`)
      await pageAction(page, mobile, '上传')
      const dlg = page.getByRole('dialog', { name: '上传文件' })
      await expect(dlg.getByRole('radio', { name: 'ISO 镜像' })).toHaveAttribute('aria-checked', 'true')
      await dlg.getByLabel('选择文件').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
      await expect(dlg.getByRole('textbox', { name: '保存为' })).toHaveValue(name)
      await dlg.getByRole('button', { name: /校验和/ }).click()
      await dlg.getByRole('combobox', { name: '算法' }).click()
      await page.getByRole('option', { name: 'SHA-256' }).click()
      await dlg.getByRole('textbox', { name: '校验和' }).fill('abc')
      await dlg.getByRole('button', { name: '上传', exact: true }).click()
      await expect(dlg.getByText(/应为 64 位/)).toBeVisible()
      await dlg.getByRole('textbox', { name: '校验和' }).fill(sha256)
      await dlg.getByRole('button', { name: '上传', exact: true }).click()
      await expect(dlg).toBeHidden({ timeout: 30_000 })

      await expect(row(page, name)).toBeVisible({ timeout: 30_000 })
      const list = await pve.get<Volume[]>(`/nodes/${pve.node}/storage/local/content`, { content: 'iso' })
      expect(list.map((v) => v.volid)).toContain(`local:iso/${name}`)

      await rowAction(page, name, '删除')
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toContainText(name)
      await expect(confirm.getByRole('button', { name: '删除' })).toBeDisabled()
      await confirm.getByRole('textbox').fill(name)
      await confirm.getByRole('button', { name: '删除' }).click()
      await expect(confirm).toBeHidden({ timeout: 20_000 })
      await expect(row(page, name)).toHaveCount(0, { timeout: 20_000 })
    })

    test('downloads from a URL after querying its metadata', async ({ page, pve, mobile, cleanup }) => {
      const name = `e2e-sb-${stamp()}-dl.iso`
      cleanup.add(() => deleteVolume(pve, 'local', `local:iso/${name}`))
      const port = new URL(env.baseURL).port || '80'

      await page.goto(`/storage/${pve.node}/local/iso`)
      await pageAction(page, mobile, '从 URL 下载')
      const dlg = page.getByRole('dialog', { name: '从 URL 下载' })
      await dlg.getByRole('textbox', { name: 'URL' }).fill(`http://${LAN_HOST}:${port}/favicon.svg`)
      await dlg.getByRole('button', { name: '查询' }).click()
      await expect(dlg.getByText('image/svg+xml')).toBeVisible({ timeout: 20_000 })
      const filename = dlg.getByRole('textbox', { name: '保存为' })
      await expect(filename).toHaveValue('favicon.svg')
      await expect(dlg.getByText(/扩展名必须是/)).toBeVisible()
      await filename.fill(name)
      await dlg.getByRole('button', { name: '下载', exact: true }).click()
      await expect(dlg).toBeHidden({ timeout: 20_000 })
      await expect(row(page, name)).toBeVisible({ timeout: 45_000 })
    })

    test('pulls an OCI image as a container template', async ({ page, pve, mobile, cleanup }) => {
      test.setTimeout(150_000)
      const name = `e2e-sb-${stamp()}-busybox`
      cleanup.add(() => deleteVolume(pve, 'local', `local:vztmpl/${name}.tar`))

      await page.goto(`/storage/${pve.node}/local/vztmpl`)
      await pageAction(page, mobile, '拉取 OCI 镜像')
      const dlg = page.getByRole('dialog', { name: '拉取 OCI 镜像' })
      await dlg.getByRole('textbox', { name: '镜像' }).fill('docker.io/library/busybox')
      await dlg.getByRole('button', { name: '查询标签' }).click()
      const tags = dlg.getByRole('listbox', { name: '可用标签' })
      await expect(tags.getByRole('option', { name: 'latest', exact: true })).toBeVisible({ timeout: 45_000 })
      await expect(dlg.getByRole('textbox', { name: '标签' })).toHaveValue('latest')
      await dlg.getByRole('textbox', { name: '文件名' }).fill(name)
      await dlg.getByRole('button', { name: '拉取', exact: true }).click()
      await expect(dlg).toBeHidden({ timeout: 20_000 })
      await expect(row(page, `${name}.tar`)).toBeVisible({ timeout: 90_000 })
    })
  })

  test.describe('backups and disks', () => {
    test('notes, protection, prune and restore of backups; disks of guests', async ({ page, pve, mobile, cleanup }) => {
      test.setTimeout(300_000)
      const id = ID
      const name = PREFIX
      await pve.destroyGuest(id.source)
      await pve.createTestVm({
        vmid: id.source,
        name,
        params: { scsi0: 'local-lvm:0.01', scsihw: 'virtio-scsi-single' },
      })
      cleanup.add(() => sweepBackups(pve, id.source))
      cleanup.guest(id.source)
      for (let i = 0; i < 2; i++) {
        await pve.run('POST', `/nodes/${pve.node}/vzdump`, { vmid: id.source, storage: 'local', mode: 'stop', compress: 'zstd' })
        await new Promise((r) => setTimeout(r, 1100)) // distinct timestamps in the names
      }

      await page.goto(`/storage/${pve.node}/local/backup`)
      await expect(row(page, '').first()).toBeVisible()
      const vmidFilter = page.getByRole('combobox', { name: '按 VMID 筛选' })
      if (await vmidFilter.count()) {
        await vmidFilter.click()
        await page.getByRole('option', { name: new RegExp(`^${id.source}`) }).click()
      }
      const list = page.getByRole('list', { name: '备份' })
      await expect(list.getByRole('listitem')).toHaveCount(2)
      await expect(list.getByRole('listitem').first()).toContainText(`VM ${id.source} · ${name}`)
      const backups = (await pve.get<Volume[]>(`/nodes/${pve.node}/storage/local/content`, { content: 'backup', vmid: id.source }))
        .map((v) => v.volid.replace(/^local:backup\//, ''))
        .sort()
      const newest = backups[1]!
      const oldest = backups[0]!

      await test.step('notes', async () => {
        await row(page, newest).click()
        const details = page.getByRole('dialog', { name: newest })
        await details.getByRole('button', { name: '编辑备注' }).click()
        const dlg = page.getByRole('dialog', { name: '编辑备注' })
        await dlg.getByRole('textbox', { name: '备注' }).fill('e2e 备注：上线前')
        await dlg.getByRole('button', { name: '保存' }).click()
        await expect(dlg).toBeHidden()
        await expect(list.getByRole('listitem').first()).toContainText('e2e 备注：上线前')
      })

      await test.step('protection blocks deletion', async () => {
        await rowAction(page, newest, '保护')
        await expect(list.getByRole('listitem').first()).toContainText('受保护', { timeout: 15_000 })
        await settled(page)
        await page.getByRole('button', { name: `${newest} 的操作` }).click()
        await expect(page.getByRole('menuitem', { name: '删除' })).toBeDisabled()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)
        await rowAction(page, newest, '取消保护')
        await expect(list.getByRole('listitem').first()).not.toContainText('受保护', { timeout: 15_000 })
      })

      await test.step('prune keeps the newest', async () => {
        await rowAction(page, newest, '清理此客户机的备份')
        const dlg = page.getByRole('dialog', { name: '清理备份' })
        await dlg.getByRole('textbox', { name: '保留最近' }).fill('1')
        await expect(dlg.getByText('保留 1 · 删除 1')).toBeVisible({ timeout: 15_000 })
        await expect(dlg.getByText('保留 · 最近 1')).toBeVisible()
        await dlg.getByRole('button', { name: '删除 1 个备份' }).click()
        await expect(dlg).toBeHidden({ timeout: 20_000 })
        await expect(row(page, oldest)).toHaveCount(0, { timeout: 30_000 })
        await expect(row(page, newest)).toBeVisible()
      })

      await test.step('restore as a new VM', async () => {
        await pve.destroyGuest(id.restored)
        cleanup.guest(id.restored)
        await rowAction(page, newest, '恢复')
        const dlg = page.getByRole('dialog', { name: '从备份恢复虚拟机' })
        const vmidBox = dlg.getByLabel('新 VM 的 ID')
        await expect(vmidBox).not.toHaveValue('')
        await vmidBox.fill(String(id.restored))
        await expect(dlg.getByText('可用', { exact: true })).toBeVisible({ timeout: 10_000 })
        await dlg.getByRole('button', { name: /覆盖设置/ }).click()
        await dlg.getByRole('textbox', { name: '名称' }).fill(`${name}-restored`)
        await dlg.getByRole('button', { name: '恢复', exact: true }).click()
        await expect(dlg).toBeHidden({ timeout: 20_000 })
        await pve.waitForGuest(id.restored, (g) => g.name === `${name}-restored`, 90_000)
      })

      await test.step('VM disks: owned disks are protected, orphans can be deleted', async () => {
        const orphan = `vm-${id.orphan}-disk-0`
        cleanup.add(() => deleteVolume(pve, 'local-lvm', `local-lvm:${orphan}`))
        await pve.post(`/nodes/${pve.node}/storage/local-lvm/content`, { vmid: id.orphan, filename: orphan, size: '4M' })

        await page.goto(`/storage/${pve.node}/local-lvm/images`)
        const owned = `vm-${id.source}-disk-0`
        await expect(row(page, owned)).toContainText(`VM ${id.source} · ${name}`)
        await page.getByRole('button', { name: `${owned} 的操作` }).click()
        await expect(page.getByRole('menuitem', { name: '删除' })).toBeDisabled()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)

        await expect(row(page, orphan)).toContainText('孤立')
        await rowAction(page, orphan, '删除')
        const confirm = page.getByRole('alertdialog')
        await confirm.getByRole('textbox').fill(String(id.orphan))
        await confirm.getByRole('button', { name: '删除' }).click()
        await expect(row(page, orphan)).toHaveCount(0, { timeout: 30_000 })
      })
    })

    test('uploads a disk image to import and creates a VM from it', async ({ page, pve, mobile, cleanup }) => {
      test.setTimeout(150_000)
      const id = ID
      const file = `e2e-sb-${stamp()}.raw`
      const vmName = `${PREFIX}-imp`
      cleanup.add(() => deleteVolume(pve, 'local', `local:import/${file}`))
      await pve.destroyGuest(id.imported)
      cleanup.guest(id.imported)

      await page.goto(`/storage/${pve.node}/local/import`)
      await pageAction(page, mobile, '上传')
      const up = page.getByRole('dialog', { name: '上传文件' })
      await expect(up.getByRole('radio', { name: '导入' })).toHaveAttribute('aria-checked', 'true')
      await up.getByLabel('选择文件').setInputFiles({ name: file, mimeType: 'application/octet-stream', buffer: Buffer.alloc(1024 * 1024) })
      await up.getByRole('button', { name: '上传', exact: true }).click()
      await expect(up).toBeHidden({ timeout: 30_000 })
      await expect(row(page, file)).toBeVisible({ timeout: 30_000 })

      await rowAction(page, file, '导入')
      const dlg = page.getByRole('dialog', { name: '用磁盘镜像创建虚拟机' })
      // Let the suggested ID arrive first, then type ours.
      await expect(dlg.getByRole('textbox', { name: 'VM ID' })).not.toHaveValue('')
      await dlg.getByRole('textbox', { name: 'VM ID' }).fill(String(id.imported))
      await expect(dlg.getByText('可用', { exact: true })).toBeVisible({ timeout: 10_000 })
      await dlg.getByRole('textbox', { name: '名称' }).fill(vmName)
      await dlg.getByRole('textbox', { name: '内存' }).fill('64')
      await chooseOption(page, dlg.getByRole('combobox', { name: '目标存储' }), 'local-lvm')
      await dlg.getByRole('button', { name: '导入', exact: true }).click()
      await expect(dlg).toBeHidden({ timeout: 20_000 })
      await pve.waitForGuest(id.imported, (g) => g.name === vmName, 60_000)
      const config = await pve.get<Record<string, string>>(`/nodes/${pve.node}/qemu/${id.imported}/config`)
      expect(config.scsi0).toMatch(/^local-lvm:vm-\d+-disk-0/)
      expect(config.net0).toContain('bridge=vmbr0')
    })
  })
})

/** Delete every backup of a guest on "local" (unprotecting first). */
async function sweepBackups(pve: PveApi, vmid: number) {
  const list = await pve.get<Volume[]>(`/nodes/${pve.node}/storage/local/content`, { content: 'backup', vmid })
  for (const v of list) {
    if (v.protected) await pve.put(`/nodes/${pve.node}/storage/local/content/${encodeURIComponent(v.volid)}`, { protected: 0 })
    await deleteVolume(pve, 'local', v.volid)
  }
}
