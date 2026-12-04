import { useParams } from 'react-router'

import { usePveFeature } from '@/api/pve-features'

import { SAN_BASE, SanStatusView } from './SanStatusView'
import { SetupWizard } from './SetupWizard'
import { isSetupType, setupBlocker } from './model'
import { FeatureGate, Notice, useSanAccess } from './ui'

/**
 * /datacenter/san/* (pve-manager ≥ 9.2.36): the SAN state of all nodes and
 * LUNs with the cluster-wide multipath management, and the guided setups
 * of shared LVM under /datacenter/san/setup/<iscsi|fc|nvmeof>.
 */
export default function SanPage() {
  const parts = (useParams()['*'] ?? '').split('/').filter(Boolean)
  const setup = parts[0] === 'setup' ? parts[1] : undefined

  return (
    <FeatureGate feature="san" what="SAN 视图和集群多路径管理">
      {setup !== undefined ? <SetupRoute type={setup} /> : <SanStatusView />}
    </FeatureGate>
  )
}

function SetupRoute({ type }: { type: string }) {
  const access = useSanAccess()
  const nvmeof = usePveFeature('nvmeof')
  if (!isSetupType(type)) return <Notice tone="err">未知的设置类型 “{type}”。</Notice>
  if (type === 'nvmeof' && nvmeof === 'unsupported') return <Notice>NVMe over Fabrics 需要 pve-manager 9.2.38 或更新。</Notice>
  const blocked = setupBlocker(type, { allocate: access.allocate, audit: access.storageAudit, sysModify: access.sysModify })
  if (blocked) return <Notice tone="warn">{blocked}</Notice>
  return <SetupWizard key={type} type={type} base={SAN_BASE} />
}
