# PVE 9.3.1 实验集群

`pve-web-lab` 运行在测试服务器 `sunbroke@192.168.0.32` 的 QEMU/KVM 中。节点按需启动，关机保留磁盘。测试限定在私网；192.168.0.5 和生产机 192.168.0.6 均不参与。本文替代 2026-11-13 已删除的旧实验环境。

| QEMU 名称 | 地址 | CPU / RAM | qcow2 磁盘（系统 + 空白数据盘） |
| --- | --- | --- | --- |
| pvelab-c1 | 10.99.0.11 | 2 核 / 3072 MiB | `~/pvelab/c1/disk{0,1,2}.qcow2`，32 + 16 + 16 GiB |
| pvelab-c2 | 10.99.0.12 | 2 核 / 3072 MiB | 同规格，目录 `c2` |
| pvelab-c3 | 10.99.0.13 | 2 核 / 3072 MiB | 同规格，目录 `c3` |

安装介质为 `proxmox-ve_9.3-1.iso`。三个节点均已通过 `pve-no-subscription` 升级并重启到 `pve-manager/9.3.1/4cbab754a7da645d`、`7.0.14-32-pve`。完整包版本保存在 .32 的 `~/pvelab-build/version-{11,12,13}.txt`。`verified-shapes.log` 记录实机 API 返回的字段和类型，`results/` 保存复核用的测试日志。

## 启动、测试与关机

以下命令在 Mac 的 Tiller worktree 中执行。

```sh
export RT_HOST=sunbroke@192.168.0.32
rt -- bash -ec '~/.local/bin/pvelab up'
rt -- bash -ec '
  for pair in .run:e2e-run .auth:e2e-auth; do
    dir=e2e/${pair%:*}
    private=~/.config/pve-web/${pair#*:}
    mkdir -p -m 700 "$private"
    if [[ ! -e $dir ]]; then ln -s "$private" "$dir"; fi
    [[ $dir -ef $private ]] || exit 1
  done
  make e2e-deps
  scripts/with-lab-env.sh make e2e-server PORT=8193
'
rt --no-sync -- bash -ec 'cd e2e && BASE_URL=http://127.0.0.1:8193 ../scripts/with-lab-env.sh npx playwright test tests/san.spec.ts --project=desktop'
rt --no-sync -- scripts/with-lab-env.sh make e2e-stop PORT=8193
rt --no-sync -- bash -ec '~/.local/bin/pvelab down'
```

同一轮测试使用 `--no-sync` 保留远端依赖和 `e2e/.run` 软链接。`up` 等待三个成员在集群文件系统中全部在线且达到仲裁，再启动 c1 的 VM 101 和 CT 200；`down` 先停止无操作系统的 VM 101，再通过 QEMU monitor 发送 ACPI 关机请求，等待 3 个进程退出并撤销测试网。没有开机自启服务。

.32 的网桥 `pvelab0`（10.99.0.1/24）只接 `pvelab-t1..3`。IPv4 通过 `ens18` 做出站 NAT，返回流量按连接状态放行。启动脚本依赖已有的 IPv4 forwarding，逐条管理自己的 FORWARD 和 MASQUERADE 规则。管理、API、SSH 和 SAN 流量留在私网内。可在 .32 上直接 `ssh root@10.99.0.11`。

## 夹具和凭据

.32 上的 `~/.config/pve-web/lab.env` 指向权限 600 的 `lab-cluster.env`。其中保存 PVE URL、主节点、节点名和 IP 列表、c1 证书 SHA-256 指纹、root 和 tester 凭据。`scripts/with-lab-env.sh` 会导出它们。Tiller 实例与临时 token 的记录保存在 `~/.config/pve-web/e2e-run/`。先停止 e2e 服务以撤销其 token，再关闭集群。

| c1 上的固定夹具 | 配置 | 启动实验后的状态 |
| --- | --- | --- |
| VM 100 `tiny-vm` | 128 MiB，1 核，1 GiB local-lvm，快照 `base` | 关机 |
| VM 101 `tiny-vm-2` | 64 MiB，1 核，无盘，资源池 `lab-pool` | 运行 |
| CT 200 `alpine-ct` | 128 MiB，swap 0，1 GiB local-lvm，非特权，`ip=manual` | 运行 |
| VM 9000 `tpl-tiny` | 64 MiB，1 GiB local-lvm | 模板 |

`tester@pve` 在 `/` 有 PVEAuditor，在 `/vms/100` 有 PVEVMUser。c1 的 `local` 包含 `alpine-3.24-default_20261105_amd64.tar.xz` 和 `alpine-virt-3.24.4-x86_64.iso`。写操作使用 e2e 夹具和各功能区的号段。固定客户机用完恢复原状态。

## 从空磁盘目录重建

在 .32 上执行 `~/pvelab-build/rebuild`。需要现有的已校验 ISO、校验文件、QEMU、KVM、xorriso、socat、iptables、能够免密 sudo 的用户及其 SSH 公钥。`rebuild` 遇到已有实验磁盘会退出。重建使用以下步骤，单步日志在 `~/pvelab-build/`。

1. `media` 校验 ISO，为每台节点生成含各自地址和 SSH 公钥的自动安装介质。
2. `~/.local/bin/pvelab install` 创建稀疏磁盘并启动安装。每个节点只把系统安装到 `sda`。
3. `upgrade-node N` 切到 no-subscription；只有候选 pve-manager 正好为 9.3.1 时才升级。
4. `cluster-setup` 建集群、加入另外两个节点、创建账号和固定夹具并记录证书指纹。`seed-media` 校验并安装 Alpine ISO，再执行 `~/pvelab-build/seed-e2e`（仓库中的源文件为 `scripts/lab/seed-e2e`）。
5. `down`、`up` 重启到更新后的内核，再保存三份 `pveversion -v`。按需要执行 `down` 停机。

c1 的 QEMU 命令在管理网卡之后添加 `qemu-xhci` 和 `usb-tablet`，供 USB 映射测试枚举。c3 在管理网卡之后添加两块 virtio 网卡，MAC 为 `52:54:00:99:03:01` 和 `52:54:00:99:03:02`，分别接 QEMU 内独立的 hubport。桥接、bond 和 VLAN 实验使用这两个端口。它们没有接到宿主机或局域网。维护启动器时保留此设备顺序。

`seed-e2e` 按 MAC 把 c3 的两个接口名记录到 `PVE_LAB_BOND_NICS`，并设置 `PVE_LAB_DISK_SERIALS` 为两块 16 GiB 测试盘的 QEMU 序列号。磁盘测试按序列号查设备路径，检查磁盘用途后才写入。复制测试在 c1/c2 上使用独立磁盘。集群没有 Ceph 守护进程。

APT 夹具只在 c3 上安装空包 `tiller-lab-fixture` 版本 1。`/var/lib/tiller-lab-apt` 提供版本 2 和变更日志，`tiller-lab.list` 启用本地源；另外创建已禁用的 enterprise 源供切换测试。可重跑 `seed-e2e` 恢复夹具。单独移除 APT 夹具时，在 c3 上卸载该包、移除 `tiller-lab.list` 和 `/var/lib/tiller-lab-apt`，再刷新 APT 索引。

## 临时 SAN 目标

SAN 验证使用 .32 的 Linux LIO 和 nvmet-tcp，两个目标门户为 `10.99.0.1`、`10.99.0.2`，端口分别为 3260 和 4420。每个协议导出一块 1 GiB 稀疏文件。iSCSI 按三台实验节点的 initiator IQN 配置 ACL。未安装开机恢复目标配置的服务。日常测试只需集群。

在集群已启动时，可在 .32 的 `~/pvelab-build/` 运行以下命令，重现双路径环境。需要内核模块 `iscsi_target_mod`、`nvmet_tcp` 和已挂载的 configfs。

```sh
mkdir -p -m 700 ~/pvelab/san
for i in 11 12 13; do
  ssh root@10.99.0.$i "sed -n 's/^InitiatorName=//p' /etc/iscsi/initiatorname.iscsi"
done > ~/pvelab/san/initiators
uv venv --python 3.13 target-venv
uv pip install --python target-venv/bin/python rtslib-fb==2.2.4
sudo mkdir -p /etc/target
sudo target-venv/bin/python san-targets.py up
```

在 Tiller 的数据中心 → SAN 中选择 iSCSI 或 NVMe-oF 创建共享 LVM。IQN 为 `iqn.2026-12.invalid.lab:pvelab`，NQN 为 `nqn.2026-12.invalid.lab:pvelab`。清理时先移除测试卷组及关联的集群存储，再从三台节点断开对应会话，在 .32 执行 `sudo target-venv/bin/python san-targets.py down`，删除 `~/pvelab/san/{iscsi,nvme}.img`，再移除本次专用的 `target-venv`。若为本次测试创建了空的 `/etc/target`，可用 `rmdir` 一并移除。

## 完全移除

在 .32 撤销 Tiller 临时 token、停用 SAN 并运行 `pvelab down`。确认 3 个 QEMU 进程已退出且 `pvelab0` 已移除，再删除 `~/pvelab/`（包括所有客户机数据）、`~/pvelab-build/`（包括重建工具和 ISO）、`~/.local/bin/pvelab` 以及 `~/.config/pve-web/` 内本实验的 `lab.env`、`lab-cluster.env`、`e2e-run/` 和 `e2e-auth/`。重建需要保留或另行备份重建工具。

## 客户机规格规则（必须遵守）

实验机内存很小，超出规格会导致客户机启动失败或实验机换页卡死。

- **VM**：内存 32–64MB；不加磁盘，或只加一块 ≤1G 的 local-lvm 磁盘；1 核；不挂系统盘也能启动（只验证 API 和界面）。
- **CT**：内存 64MB，swap 0，rootfs ≤1G（local-lvm），使用 c1 的 Alpine 模板，网卡 `ip=manual` 或不加网卡。
- 同一时间由测试启动的客户机不超过 3 台（不含固定样例），用完马上停止。
- 网卡一律接 `vmbr0`，不要配静态 IP，避免和局域网冲突。
- 备份写到 `local`，只备份 ≤1G 的客户机，测试结束删除备份文件。
- **自己创建的东西自己清理**：测试结束（包括失败时，放在 `afterEach`/`afterAll` 里）删除创建的客户机、快照、备份、用户、存储等，必要时加 `--purge`。

## VMID 分区

每个功能区只在自己的号段内创建客户机，避免并行测试互相干扰。创建前先检查 VMID 是否被占用（可以用 `/cluster/nextid?vmid=<id>` 检查），销毁残留客户机前核对名称和所属功能区。

| 功能区 | VMID 号段 |
| --- | --- |
| tasks | 3000–3099 |
| node | 3100–3199 |
| console | 3200–3299 |
| guest-core | 3300–3399 |
| qemu-config | 3400–3499 |
| lxc-config | 3500–3599 |
| snapshots-backup | 3600–3699 |
| create | 3700–3799 |
| storage | 3800–3899 |
| shell-polish | 3900–3999 |
| e2e-full | 4000–4999 |
| replication（实验集群） | 5700–5799 |

保留 VMID：100、101、200、9000（固定样例）。其他号段不要使用。
