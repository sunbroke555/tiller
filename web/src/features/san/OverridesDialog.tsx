// Array settings for all nodes: verbatim multipath.conf sections
// (PVE.dc.MultipathOverridesEdit, PUT /cluster/multipath/overrides).

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { sanKeys, setMultipathOverrides, useMultipathOverrides } from '@/api/san'
import { ErrorState, LoadingRows } from '@/components/QueryState'
import { FieldCodeTextarea, FormDialog, FormField } from '@/components/form'

const PLACEHOLDER = `devices {
    device {
        vendor "NETAPP"
        product "LUN.*"
        path_grouping_policy group_by_prio
    }
}`

export function OverridesDialog({ open, onOpenChange, canWrite }: { open: boolean; onOpenChange: (open: boolean) => void; canWrite: boolean }) {
  const qc = useQueryClient()
  const query = useMultipathOverrides(open)
  const [text, setText] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open && query.data) {
      setText(query.data.overrides ?? '')
      setTouched(false)
    }
  }, [open, query.data])

  async function submit() {
    const value = text.trim() ? text : undefined
    // omitting `overrides` clears them; the digest refuses a concurrent change
    await setMultipathOverrides({ overrides: value, digest: query.data?.digest })
    await qc.invalidateQueries({ queryKey: sanKeys.overrides() })
    void qc.invalidateQueries({ queryKey: sanKeys.status() })
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="多路径覆盖设置"
      description="写入所有节点 multipath.conf 的阵列设置：devices、overrides、defaults、blacklist 和 blacklist_exceptions 段。LUN 的条目不在这里配置。"
      size="lg"
      onSubmit={submit}
      submitDisabled={!canWrite || query.isPending || query.isError}
      dirty={touched}
    >
      {query.isPending ? (
        <LoadingRows rows={4} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
      ) : (
        <FormField label="覆盖设置" name="overrides" hint={canWrite ? '“{” 必须在行尾，“}” 必须单独一行。' : '修改需要 / 上的 Sys.Modify 权限。'}>
          <FieldCodeTextarea
            value={text}
            onChange={(e) => {
              setTouched(true)
              setText(e.target.value)
            }}
            placeholder={PLACEHOLDER}
            readOnly={!canWrite}
            rows={14}
            maxLength={128 * 1024}
          />
        </FormField>
      )}
    </FormDialog>
  )
}
