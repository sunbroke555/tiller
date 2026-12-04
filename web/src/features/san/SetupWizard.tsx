// Guided setup of shared LVM on a SAN LUN (PVE.storage.wizard.IScsi /
// NVMeOF / FibreChannel of pve-manager 9.3.1), launched from Datacenter → SAN.
//
// iSCSI / NVMe-oF: connect a target (or reuse the one storage that already
// connects to it, with content none), listing the nodes' initiator names /
// host NQNs to allow on the array; pick a LUN without data; then add an LVM
// storage whose base is the LUN volume of that storage: libpve-storage-perl
// creates the volume group on it. Fibre Channel: pick a LUN the nodes see,
// add a multipath entry if it has no map and wait for the map, record the
// node's path count as expected paths, create the volume group with
// POST /nodes/{node}/disks/lvm, then add the shared LVM storage.
//
// One ID: the volume group defaults to it and an added iSCSI / NVMe-oF
// storage gets "<ID>-base". If the setup is left before the end, an
// iSCSI / NVMe-oF storage it added is removed again (while unchanged and
// unused). The end shows the LUN's state on every node.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, Loader2 } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { createDiskStorage } from '@/api/node-disks'
import {
  addMultipathEntry,
  addSanStorage,
  fetchSanLuns,
  fetchSanStorages,
  fetchSanVolumes,
  removeSanStorage,
  sanKeys,
  scanIscsiTargets,
  scanLvmGroups,
  scanNvmeofSubsystems,
  updateMultipathEntry,
  useSanLuns,
  useSanStatus,
  useSanStorages,
  type SanLun,
} from '@/api/san'
import { GlassCard } from '@/components/GlassCard'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { CheckboxField, FieldInput, FormField, FormRow, FormSection, NodeSelect, SelectField } from '@/components/form'
import { runTask } from '@/components/tasks/tracker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { errorMessage } from '@/lib/errors'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

import { LunStateDialog, type LunStateTarget } from './LunStateDialog'
import {
  SETUP_LABEL,
  STORAGE_ID_RE,
  connectionParams,
  connectionWwids,
  existingConnection,
  fcHasMultipath,
  fcReady,
  filterLuns,
  findLunVolume,
  identityList,
  lunBlocked,
  lunDisplayName,
  lunReportLabel,
  lunSearchText,
  lvmStorageParams,
  multipathText,
  nodeRestriction,
  nodesIncludeScanNode,
  nvmePortalValid,
  pathDetail,
  portalIncomplete,
  portalSuggestions,
  reuseConflict,
  sanNodeRows,
  setupLuns,
  setupSummary,
  shouldRemoveConnection,
  stateLabel,
  usageText,
  validateNvmePortals,
  validateStorageId,
  type SanConnection,
  type SetupType,
  type VolumeSettings,
} from './model'
import { CopyButton, NodeChips, Notice, SearchInput, StateBadge } from './ui'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class SetupError extends Error {}

export function SetupWizard({ type, base }: { type: SetupType; base: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const target = type !== 'fc'
  const nvme = type === 'nvmeof'
  const steps = target ? [nvme ? '子系统' : 'Target', nvme ? '命名空间' : 'LUN', '存储', '确认'] : ['LUN', '存储', '确认']
  const lunStep = target ? 1 : 0
  const settingsStep = lunStep + 1
  const confirmStep = lunStep + 2

  const [step, setStep] = useState(0)
  const [scanNode, setScanNode] = useState<string | undefined>()
  const [id, setId] = useState('')
  const [vgname, setVgname] = useState('')
  const [volumeChain, setVolumeChain] = useState(false)
  const [fcNodes, setFcNodes] = useState<string[]>([])
  const [connection, setConnection] = useState<SanConnection | null>(null)
  const [lunWwid, setLunWwid] = useState<string | null>(null)
  const [lunSnapshot, setLunSnapshot] = useState<SanLun | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<LunStateTarget | null>(null)

  // Cleanup state lives in refs: the unmount handler sees the latest values.
  const connectionRef = useRef<SanConnection | null>(null)
  const storageAddedRef = useRef(false)
  const writingRef = useRef(false)
  const unmountedRef = useRef(false)
  const addedEntryRef = useRef<string | null>(null)

  const storages = useSanStorages()

  async function cleanUp() {
    const conn = connectionRef.current
    if (!conn?.created || storageAddedRef.current) return
    try {
      const own = shouldRemoveConnection(await fetchSanStorages(), conn)
      if (own) await removeSanStorage(conn.storage, own.digest)
    } catch (e) {
      toast.error(`未能移除向导添加的存储 ${conn.storage}：${errorMessage(e)}`)
    }
    void qc.invalidateQueries({ queryKey: sanKeys.storages() })
  }

  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      // a request in flight runs the cleanup when it ends
      if (!writingRef.current) void cleanUp()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** POST /storage, deferring the cleanup if the setup is left meanwhile. */
  async function writeStorage(params: Parameters<typeof addSanStorage>[0]) {
    writingRef.current = true
    try {
      return await addSanStorage(params)
    } finally {
      writingRef.current = false
      if (unmountedRef.current) void cleanUp()
    }
  }

  async function guarded(message: string, fn: () => Promise<void>) {
    setBusy(message)
    setError(null)
    try {
      await fn()
    } catch (e) {
      if (!unmountedRef.current) setError(e instanceof SetupError ? e.message : errorMessage(e))
    } finally {
      if (!unmountedRef.current) setBusy(null)
    }
  }

  // ------------------------------------------------------------ LUNs
  const luns = useSanLuns(scanNode ?? '', { enabled: !!scanNode && step === lunStep && !result, refetchInterval: 3_000 })
  const content = useQuery({
    queryKey: sanKeys.content(scanNode ?? '', connection?.storage ?? ''),
    queryFn: ({ signal }) => fetchSanVolumes(scanNode!, connection!.storage, undefined, signal),
    enabled: !!scanNode && !!connection && step === lunStep,
  })
  const wwids = useMemo(() => connectionWwids(content.data ?? []), [content.data])
  const lunRows = useMemo(() => setupLuns(luns.data ?? [], { type, connection, wwids }), [luns.data, type, connection, wwids])
  const liveLun = lunRows.find((r) => r.wwid === lunWwid) ?? null
  const lun = liveLun ?? (lunSnapshot?.wwid === lunWwid ? lunSnapshot : null)

  const values: VolumeSettings = {
    storage: id,
    vgname: vgname.trim() || id,
    volumeChain,
    nodes: type === 'fc' ? [...fcNodes].sort().join(',') : (connection?.nodes ?? ''),
  }

  // ------------------------------------------------------------ steps
  const idError = validateStorageId(id, storages.data)
  const vgError = vgname.trim() && !STORAGE_ID_RE.test(vgname.trim()) ? '卷组名以字母开头、字母或数字结尾，只能包含字母、数字和 - _ .' : null
  const fcNodesError = type === 'fc' && scanNode ? nodesIncludeScanNode(fcNodes, scanNode) : null

  async function finish() {
    if (!lun || !scanNode) return
    const scan = scanNode
    // a friendlier error than the API's for a VG name the node already uses; go on if the scan fails
    const vgs = await scanLvmGroups(scan).catch(() => null)
    if (vgs?.some((g) => g.vg === values.vgname)) {
      throw new SetupError(`节点 ${scan} 上已经有卷组 ${values.vgname}。回到“存储”步骤，在高级选项中换一个卷组名。`)
    }
    if (type === 'fc') await finishFc(scan, lun)
    else await finishTarget(scan, lun)
  }

  function done(wwid: string, nodes: string) {
    storageAddedRef.current = true
    void qc.invalidateQueries({ queryKey: sanKeys.status() })
    void qc.invalidateQueries({ queryKey: sanKeys.storages() })
    if (!unmountedRef.current) setResult({ wwid, storage: values.storage, nodes, nvme, kind: type })
  }

  async function finishTarget(scan: string, row: SanLun) {
    const conn = connection!
    const volumes = await fetchSanVolumes(scan, conn.storage, { content: 'images' })
    const volume = findLunVolume(volumes, nvme ? 'nvmeof' : 'iscsi', row.wwid)
    if (!volume) {
      throw new SetupError(nvme ? '选中的命名空间还不可用。请在节点 → SAN 中检查后重试。' : '选中的 LUN 还没有多路径卷。请在节点 → SAN 中检查后重试。')
    }
    const params = lvmStorageParams(values, volume.volid)
    await writeStorage(params)
    done(row.wwid, values.nodes)
  }

  async function finishFc(scan: string, row: SanLun) {
    const list = await fetchSanStorages()
    if (list.some((s) => s.storage === values.storage)) throw new SetupError(`存储 ID ${values.storage} 已被使用，请换一个。`)

    let current = row
    if (!fcReady(current)) {
      if (!fcHasMultipath(current) && current.multipath !== 'pending' && addedEntryRef.current !== current.wwid) {
        setBusy('正在添加多路径条目…')
        await addMultipathEntry(values.nodes ? { wwid: current.wwid, nodes: values.nodes } : { wwid: current.wwid })
        addedEntryRef.current = current.wwid
      }
      setBusy('正在等待多路径映射…')
      current = await waitForMap(scan, current.wwid)
      if (!unmountedRef.current) setLunSnapshot(current)
    }
    // FC has no storage to derive the expected paths from: record this node's count on the new entry
    if (addedEntryRef.current === current.wwid) {
      if ((current['paths-total'] ?? 0) >= 2) {
        await updateMultipathEntry(current.wwid, { 'paths-expected': current['paths-total'] })
      }
      addedEntryRef.current = null
    }
    setBusy('正在创建卷组…')
    const handle = await runTask(createDiskStorage(scan, 'lvm', { name: values.vgname, device: current['by-id']! }), {
      title: `在 ${scan} 上创建卷组 ${values.vgname}`,
      node: scan,
      invalidate: [],
    })
    const outcome = await handle.done
    if (outcome.state === 'error') throw new SetupError(`创建卷组失败：${outcome.exitstatus ?? '任务失败'}`)
    setBusy('正在添加存储…')
    try {
      await writeStorage(lvmStorageParams(values))
    } catch (e) {
      throw new SetupError(
        `${errorMessage(e)}。卷组 ${values.vgname} 已创建，但添加存储 ${values.storage} 失败。请在 数据中心 → 存储 中添加 LVM 存储，启用“共享”，节点和快照设置与向导中相同。`,
      )
    }
    done(current.wwid, values.nodes)
  }

  async function waitForMap(scan: string, wwid: string): Promise<SanLun> {
    const deadline = Date.now() + 90_000
    for (;;) {
      if (unmountedRef.current) throw new SetupError('向导已关闭')
      const row = (await fetchSanLuns(scan)).find((r) => r.wwid === wwid)
      if (row && fcReady(row)) return row
      if (Date.now() > deadline) throw new SetupError('多路径映射或它在 /dev/disk/by-id 下的名称没有在 90 秒内出现。请在节点 → SAN 中检查，然后重新加载 LUN 列表。')
      await sleep(3_000)
    }
  }

  const canNext =
    !busy &&
    (step === lunStep ? !!lun && !lunBlocked(lun) : step === settingsStep ? !vgError && (type !== 'fc' || (!idError && !fcNodesError)) : true)

  const next = () => {
    setError(null)
    if (step === lunStep && lun) setLunSnapshot(lun)
    if (step === confirmStep) void guarded('正在创建…', finish)
    else setStep((s) => s + 1)
  }
  const back = () => {
    setError(null)
    setStep((s) => Math.max(0, s - 1))
  }
  // once the target is connected, its step cannot be changed
  const backDisabled = !!busy || step === 0 || (target && step === lunStep && !!connection)

  return (
    <div className="grid min-w-0 gap-(--section-gap)" data-testid="san-setup">
      <div>
        <h2 className="text-base font-semibold">共享 LVM：{SETUP_LABEL[type]}</h2>
        <p className="mt-1 text-sm text-muted-foreground">在 SAN LUN 上创建卷组，并添加为所有节点共享的 LVM 存储。</p>
      </div>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-label="设置步骤">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-2" aria-current={i === step ? 'step' : undefined}>
            <span
              className={cn(
                'inline-flex size-6 items-center justify-center rounded-full text-xs tabular',
                i < step ? 'bg-success/15 text-success-strong' : i === step ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground',
              )}
            >
              {i < step ? <Check className="size-3.5" aria-hidden /> : i + 1}
            </span>
            <span className={cn(i === step ? 'font-medium' : 'sr-only text-muted-foreground sm:not-sr-only')}>{s}</span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-4 bg-border sm:w-8" aria-hidden />}
          </li>
        ))}
      </ol>

      {target && step === 0 && (
        <TargetStep
          type={type as 'iscsi' | 'nvmeof'}
          scanNode={scanNode}
          onScanNode={setScanNode}
          id={id}
          onId={setId}
          idError={idError}
          storagesQuery={storages}
          busy={busy}
          error={error}
          onCancel={() => navigate(base)}
          onConnect={(prepare) =>
            void guarded('正在连接…', async () => {
              const conn = await prepare()
              if (conn.created) {
                // set before the request: leaving the setup meanwhile removes the storage again
                connectionRef.current = conn
                try {
                  await writeStorage(conn.created)
                } catch (e) {
                  connectionRef.current = null
                  throw e
                }
              }
              connectionRef.current = conn
              if (unmountedRef.current) return
              setConnection(conn)
              setStep(1)
            })
          }
        />
      )}

      {step === lunStep && (
        <GlassCard className="grid gap-4">
          {!target && (
            <FormRow>
              <FormField label="扫描节点" hint="在这个节点上列出 LUN 并创建卷组">
                <NodeSelect value={scanNode} onValueChange={setScanNode} preferLocal />
              </FormField>
            </FormRow>
          )}
          <LunStep
            type={type}
            scanNode={scanNode}
            rows={lunRows}
            loading={luns.isPending || (!!connection && content.isPending)}
            error={luns.error ?? content.error}
            onRetry={() => {
              void luns.refetch()
              void content.refetch()
            }}
            selected={lunWwid}
            onSelect={(w) => setLunWwid(w)}
          />
          <StepFooter error={error} busy={busy} backDisabled={backDisabled} onBack={back} onCancel={() => navigate(base)} nextDisabled={!canNext} onNext={next} />
        </GlassCard>
      )}

      {step === settingsStep && (
        <GlassCard className="grid gap-4">
          {type === 'fc' && (
            <FormField label="ID" required error={id ? (idError ?? undefined) : undefined} hint="共享 LVM 存储的 ID，卷组默认使用同一名称">
              <FieldInput value={id} onChange={(e) => setId(e.target.value.trim())} placeholder="给客户机磁盘用的存储" autoComplete="off" spellCheck={false} />
            </FormField>
          )}
          <CheckboxField
            label="允许快照作为卷链"
            description="创建需要快照的虚拟机磁盘之前启用（qcow2 卷链）。"
            checked={volumeChain}
            onCheckedChange={setVolumeChain}
          />
          <FormSection title="高级选项" collapsible defaultOpen={!!vgname || (type === 'fc' && fcNodes.length > 0)}>
            <FormField label="卷组" error={vgError ?? undefined} hint={`默认：${id || '与 ID 相同'}`}>
              <FieldInput value={vgname} onChange={(e) => setVgname(e.target.value)} placeholder={id} autoComplete="off" spellCheck={false} />
            </FormField>
            {type === 'fc' && (
              <FormField label="节点" error={fcNodesError ?? undefined} hint="不选表示所有节点">
                <NodeChips value={fcNodes} onChange={setFcNodes} />
              </FormField>
            )}
          </FormSection>
          <StepFooter error={error} busy={busy} backDisabled={backDisabled} onBack={back} onCancel={() => navigate(base)} nextDisabled={!canNext} onNext={next} />
        </GlassCard>
      )}

      {step === confirmStep && lun && scanNode && (
        <GlassCard className="grid gap-4">
          <p className="text-sm">
            点击“完成”会在这个{nvme ? '命名空间' : ' LUN '}上创建卷组 <span className="font-mono">{values.vgname}</span>，并把它添加为共享 LVM 存储{' '}
            <span className="font-mono">{values.storage}</span>。
          </p>
          <dl className="grid gap-x-4 gap-y-2 rounded-xl px-3 py-2 text-sm ring-1 ring-border/60 ring-inset sm:grid-cols-[12rem_1fr]">
            {setupSummary({ type, values, lun, connection, scanNode, formatSize: (n) => formatBytes(n) }).map((r) => (
              <div key={r.key} className="contents">
                <dt className="text-muted-foreground">{r.key}</dt>
                <dd className="min-w-0 break-all">{r.value}</dd>
              </div>
            ))}
          </dl>
          <StepFooter
            error={error}
            busy={busy}
            backDisabled={backDisabled}
            onBack={back}
            onCancel={() => navigate(base)}
            nextDisabled={!canNext}
            onNext={next}
            nextLabel="完成"
          />
        </GlassCard>
      )}

      <LunStateDialog
        target={result}
        onClose={() => {
          setResult(null)
          navigate(base)
        }}
      />
    </div>
  )
}

function StepFooter({
  error,
  busy,
  backDisabled,
  onBack,
  onCancel,
  nextDisabled,
  onNext,
  nextLabel = '下一步',
}: {
  error: string | null
  busy: string | null
  backDisabled: boolean
  onBack: () => void
  onCancel: () => void
  nextDisabled: boolean
  onNext: () => void
  nextLabel?: string
}) {
  return (
    <>
      {error && <Notice tone="err">{error}</Notice>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {busy && (
          <span className="mr-auto inline-flex items-center gap-1.5 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden /> {busy}
          </span>
        )}
        <Button variant="ghost" onClick={onCancel} disabled={!!busy} className="pointer-coarse:h-11">
          取消
        </Button>
        <Button variant="outline" onClick={onBack} disabled={backDisabled} className="pointer-coarse:h-11">
          上一步
        </Button>
        <Button onClick={onNext} disabled={nextDisabled} className="pointer-coarse:h-11">
          {nextLabel}
        </Button>
      </div>
    </>
  )
}

// -------------------------------------------------------------- target

function TargetStep({
  type,
  scanNode,
  onScanNode,
  id,
  onId,
  idError,
  storagesQuery,
  busy,
  error,
  onCancel,
  onConnect,
}: {
  type: 'iscsi' | 'nvmeof'
  scanNode: string | undefined
  onScanNode: (n: string | undefined) => void
  id: string
  onId: (v: string) => void
  idError: string | null
  storagesQuery: ReturnType<typeof useSanStorages>
  busy: string | null
  error: string | null
  onCancel: () => void
  /** Runs `prepare` (the checks; it throws a SetupError) and connects. */
  onConnect: (prepare: () => Promise<SanConnection>) => void
}) {
  const nvme = type === 'nvmeof'
  const storages = storagesQuery.data
  const [portal, setPortal] = useState('')
  const [discoverPortal, setDiscoverPortal] = useState('')
  const [targetName, setTargetName] = useState('')
  const [portals, setPortals] = useState('')
  const [connectionId, setConnectionId] = useState('')
  const [selected, setSelected] = useState<string[] | null>(null)

  // discover once the portal is complete and stopped changing
  useEffect(() => {
    const p = portal.trim()
    const t = setTimeout(() => {
      if (!p || portalIncomplete(p) || (nvme && !nvmePortalValid(p))) setDiscoverPortal('')
      else setDiscoverPortal(p)
    }, 500)
    return () => clearTimeout(t)
  }, [portal, nvme])

  const discovery = useQuery({
    queryKey: sanKeys.scan(scanNode ?? '', type, discoverPortal),
    queryFn: ({ signal }) =>
      nvme
        ? scanNvmeofSubsystems(scanNode!, discoverPortal, signal).then((l) => l.map((s) => ({ target: s.subsysnqn, portals: s.portals })))
        : scanIscsiTargets(scanNode!, discoverPortal, signal).then((l) => l.map((t) => ({ target: t.target, portals: t.portal }))),
    enabled: !!scanNode && !!discoverPortal,
    retry: false,
    staleTime: 30_000,
  })
  // never send a target found through a previous portal
  const discovered = discoverPortal === portal.trim() && discovery.isSuccess ? discovery.data : undefined
  const targetValid = !!targetName && !!discovered?.some((t) => t.target === targetName)

  const existing = existingConnection(storages, type, targetName)
  const status = useSanStatus({ refetchInterval: 5_000 })
  const nodes = useMemo(() => sanNodeRows(status.data), [status.data])
  const allNodes = nodes.map((n) => n.node)
  const identity = nvme ? 'nvme-host-nqn' : 'iscsi-initiator-name'

  // select the nodes of a reused storage (or all) when the nodes load or the reused storage changes
  const shownStorage = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!status.data || !scanNode) return
    const key = existing?.storage ?? null
    if (shownStorage.current === key && selected) return
    shownStorage.current = key
    const inherited = existing?.nodes ? existing.nodes.split(',') : []
    setSelected(allNodes.filter((n) => !inherited.length || inherited.includes(n) || n === scanNode))
  }, [status.data, existing?.storage, scanNode]) // eslint-disable-line react-hooks/exhaustive-deps

  // the scan node creates the volume group: it stays selected
  const selectedNodes = useMemo(() => [...new Set([...(selected ?? []), ...(scanNode ? [scanNode] : [])])].sort(), [selected, scanNode])
  const conflict = scanNode ? reuseConflict(storages, { type, target: targetName, selectedNodes, scanNode }) : null
  const suggestions = portalSuggestions(storages, type)
  const shownConnectionId = existing ? existing.storage : connectionId || (id ? `${id}-base` : '')
  const portalsError = nvme && portals ? validateNvmePortals(portals, true) : null
  const portalError = nvme && portal.trim() && !portalIncomplete(portal.trim()) ? validateNvmePortals(portal) : null

  const ready =
    !busy &&
    !!scanNode &&
    !idError &&
    storagesQuery.isSuccess &&
    targetValid &&
    !!selected &&
    !conflict &&
    (!nvme || !!existing || (!!portals.trim() && !portalsError))

  function prepare(): Promise<SanConnection> {
    return (async () => {
      const scan = scanNode!
      const missing = nvme ? [] : nodes.filter((n) => selectedNodes.includes(n.node) && n.iscsiMissing).map((n) => n.node)
      if (missing.length) {
        throw new SetupError(
          missing.includes(scan)
            ? `节点 ${missing.join('、')} 没有安装 open-iscsi，请先安装。`
            : `节点 ${missing.join('、')} 没有安装 open-iscsi。请先安装，或取消选择这些节点。`,
        )
      }
      // re-check against the current storage list
      const list = await fetchSanStorages()
      const now = existingConnection(list, type, targetName)
      if (now?.storage !== existing?.storage) {
        throw new SetupError(`这个${nvme ? '子系统' : ' target '}的存储刚刚发生了变化。请检查这一步后重试。`)
      }
      if (list.some((s) => s.storage === id)) throw new SetupError(`存储 ID ${id} 已被使用，请换一个。`)
      const conflictNow = reuseConflict(list, { type, target: targetName, selectedNodes, scanNode: scan })
      if (conflictNow) throw new SetupError(conflictNow)
      let restriction = nodeRestriction(selectedNodes, allNodes)
      if (now) {
        const restricted = now.nodes ? now.nodes.split(',') : []
        if (restricted.length) restriction = (selectedNodes.length ? selectedNodes : restricted).join(',')
        return { storage: now.storage, target: targetName, nodes: restriction }
      }
      const params = connectionParams({ type, id: connectionId || `${id}-base`, target: targetName, portal, portals, nodes: restriction })
      const what = nvme ? 'NVMe over Fabrics' : 'iSCSI'
      if (params.storage === id) throw new SetupError(`客户机磁盘的存储和 ${what} 存储需要不同的 ID。请在高级选项中修改 ${what} 存储 ID。`)
      if (list.some((s) => s.storage === params.storage)) throw new SetupError(`${what} 存储的 ID ${params.storage} 已被使用。请在高级选项中换一个。`)
      if (!STORAGE_ID_RE.test(String(params.storage))) throw new SetupError(`${what} 存储 ID 无效。`)
      return { storage: String(params.storage), target: targetName, nodes: restriction, created: params }
    })()
  }

  return (
    <GlassCard className="grid gap-4">
      <FormRow>
        <FormField label="ID" required error={id ? (idError ?? undefined) : undefined} hint={`共享 LVM 存储的 ID；卷组默认同名，新增的 ${nvme ? 'NVMe-oF' : 'iSCSI'} 存储为 “ID-base”`}>
          <FieldInput value={id} onChange={(e) => onId(e.target.value.trim())} placeholder="给客户机磁盘用的存储" autoComplete="off" spellCheck={false} />
        </FormField>
        <FormField label="扫描节点" hint="发现 target、列出 LUN 并创建卷组的节点">
          <NodeSelect value={scanNode} onValueChange={onScanNode} preferLocal />
        </FormField>
      </FormRow>
      <FormRow>
        <FormField label={nvme ? '发现门户' : '门户'} required error={portalError ?? undefined} hint={nvme ? 'IPv4 或 [IPv6]，可带端口；不带端口时先试 8009 再试 4420' : 'IP 或域名，可带端口'}>
          <FieldInput
            value={portal}
            onChange={(e) => {
              setPortal(e.target.value)
              setTargetName('')
              setPortals('')
            }}
            list={suggestions.length ? `san-portals-${type}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          {suggestions.length > 0 && (
            <datalist id={`san-portals-${type}`}>
              {suggestions.map((s) => (
                <option key={s.portal} value={s.portal}>
                  {s.storages}
                </option>
              ))}
            </datalist>
          )}
        </FormField>
        <FormField label={nvme ? '子系统' : 'Target'} required>
          <SelectField
            value={targetValid ? targetName : undefined}
            onValueChange={(v) => {
              setTargetName(v ?? '')
              const rec = discovered?.find((t) => t.target === v)
              if (nvme && rec) setPortals(rec.portals)
            }}
            options={(discovered ?? []).map((t) => ({ value: t.target, label: t.target, description: t.portals }))}
            placeholder={
              !discoverPortal ? '先填写门户' : discovery.isFetching ? '正在发现…' : discovery.isError ? '发现失败' : discovered?.length === 0 ? `没有找到${nvme ? '子系统' : ' target'}` : '请选择'
            }
            loading={discovery.isFetching}
            disabled={!discovered?.length}
            position="popper"
          />
        </FormField>
      </FormRow>
      {discovery.isError && discoverPortal === portal.trim() && <Notice tone="err">{errorMessage(discovery.error)}</Notice>}
      {nvme && (
        <FormField label="门户" required error={portalsError ?? undefined} hint="NVMe-oF 存储连接的全部门户，多个用逗号分隔">
          <FieldInput value={existing ? (existing.portals ?? '') : portals} onChange={(e) => setPortals(e.target.value)} readOnly={!!existing} spellCheck={false} />
        </FormField>
      )}
      {conflict && <Notice tone="warn">{conflict}</Notice>}
      {existing && !conflict && (
        <Notice>
          复用已有的{nvme ? ' NVMe over Fabrics ' : ' iSCSI '}存储 <span className="font-mono">{existing.storage}</span>。
        </Notice>
      )}

      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {nvme ? '选择要使用这个子系统的节点，并在阵列上允许它们的主机 NQN。' : '选择要使用这个 target 的节点，并在阵列上允许它们的发起端名称。'}
          </p>
          <CopyButton
            text={identityList(
              nodes.filter((n) => selectedNodes.includes(n.node)),
              identity,
            )}
            label={nvme ? '复制选中节点的主机 NQN' : '复制选中节点的发起端名称'}
          />
        </div>
        {status.isPending ? (
          <LoadingRows rows={2} />
        ) : status.isError ? (
          <ErrorState error={status.error} onRetry={() => void status.refetch()} compact />
        ) : (
          <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset" aria-label="节点">
            {nodes.map((n) => {
              const on = selectedNodes.includes(n.node)
              const locked = n.node === scanNode
              return (
                <li key={n.node}>
                  <label className={cn('flex min-h-12 items-center gap-3 px-3 py-2', locked ? 'cursor-default' : 'cursor-pointer')}>
                    <Checkbox
                      checked={on}
                      disabled={locked}
                      onCheckedChange={(v) => setSelected((cur) => (v === true ? [...(cur ?? []), n.node] : (cur ?? []).filter((x) => x !== n.node)))}
                      aria-label={n.node}
                    />
                    <span className="grid min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 text-sm">
                        <span className="font-medium">{n.node}</span>
                        {!nvme && <StateBadge label={stateLabel(n.state)} className="text-xs" />}
                        {locked && <span className="text-xs text-muted-foreground">扫描节点</span>}
                      </span>
                      <span className="font-mono text-xs break-all text-muted-foreground">
                        {!nvme && n.iscsiMissing ? <span className="font-sans text-destructive">未安装 open-iscsi</span> : n[identity] || '—'}
                      </span>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <FormSection title="高级选项" collapsible defaultOpen={!!connectionId}>
        <FormField label={nvme ? 'NVMe over Fabrics 存储 ID' : 'iSCSI 存储 ID'} hint={existing ? '复用已有存储' : '向导添加的连接存储，内容为“无”'}>
          <FieldInput
            value={shownConnectionId}
            onChange={(e) => setConnectionId(e.target.value.trim())}
            readOnly={!!existing}
            placeholder={id ? `${id}-base` : ''}
            autoComplete="off"
            spellCheck={false}
          />
        </FormField>
      </FormSection>

      {storagesQuery.isError && <ErrorState error={storagesQuery.error} onRetry={() => void storagesQuery.refetch()} compact />}
      <StepFooter
        error={error}
        busy={busy}
        backDisabled
        onBack={() => undefined}
        onCancel={onCancel}
        nextDisabled={!ready}
        onNext={() => onConnect(prepare)}
      />
    </GlassCard>
  )
}

// ---------------------------------------------------------------- LUNs

function LunStep({
  type,
  scanNode,
  rows,
  loading,
  error,
  onRetry,
  selected,
  onSelect,
}: {
  type: SetupType
  scanNode: string | undefined
  rows: SanLun[]
  loading: boolean
  error: Error | null
  onRetry: () => void
  selected: string | null
  onSelect: (wwid: string) => void
}) {
  const nvme = type === 'nvmeof'
  const what = nvme ? '命名空间' : 'LUN'
  const [query, setQuery] = useState('')
  const shown = useMemo(() => filterLuns(rows, query, lunSearchText).sort((a, b) => lunDisplayName(a).localeCompare(lunDisplayName(b))), [rows, query])

  return (
    <div className="grid gap-3">
      <Notice>
        有已知数据或使用者的{what}不能选择。要保留{what}上的卷组，请在 数据中心 → 存储 → 添加 → LVM 中添加。要丢弃{what}上的数据，先停止所有主机上的使用者，再在 节点 → SAN 中擦除它。
      </Notice>
      {type === 'fc' && <Notice>在阵列上映射新的 LUN 后，请在每个节点上重新扫描光纤通道主机。</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">扫描节点：{scanNode ?? '—'}</span>
        <SearchInput value={query} onChange={setQuery} placeholder="名称、WWID、路径" className="w-full sm:w-64" />
      </div>
      {!scanNode ? (
        <p className="py-4 text-center text-sm text-muted-foreground">请先选择扫描节点。</p>
      ) : loading ? (
        <LoadingRows rows={3} />
      ) : error ? (
        <ErrorState error={error} onRetry={onRetry} compact />
      ) : shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {query ? `没有匹配的${what}。` : `没有找到${what}。请检查连接和阵列上的访问权限。`}
        </p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-xl ring-1 ring-border/60 ring-inset" role="radiogroup" aria-label={what}>
          {shown.map((r) => {
            const blocked = lunBlocked(r)
            const on = r.wwid === selected && !blocked
            const number = type === 'iscsi' ? r['iscsi-lun'] : type === 'nvmeof' ? r['nvme-nsid'] : undefined
            return (
              <li key={r.wwid}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={blocked}
                  onClick={() => onSelect(r.wwid)}
                  className={cn(
                    'grid min-h-14 w-full gap-0.5 px-3 py-2 text-left transition-colors hover:bg-foreground/[0.03] disabled:cursor-not-allowed disabled:opacity-55 paper:hover:bg-secondary/50',
                    on && 'bg-brand/10 ring-1 ring-brand/40 ring-inset paper:bg-secondary',
                  )}
                >
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="truncate font-mono text-[13px] font-medium">{lunDisplayName(r)}</span>
                    {number !== undefined && (
                      <span className="text-xs text-muted-foreground">
                        {nvme ? 'NSID' : 'LUN'} {number}
                      </span>
                    )}
                    <span className="ml-auto text-xs tabular">{formatBytes(r.size)}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    <StateBadge label={lunReportLabel(r, r.multipath === 'none')} title={pathDetail(r)} />
                    {!nvme && <span>{multipathText(r.multipath, r['multipath-storage'])}</span>}
                    <span className={cn(blocked && 'text-warning-strong')}>{usageText(r)}</span>
                    {(r.vendor || r.model) && <span>{[r.vendor, r.model].filter(Boolean).join(' ')}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
