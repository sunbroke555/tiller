import { Loader2, RefreshCw } from 'lucide-react'

import { useAptUpdateChangelogs } from '@/api/node-updates'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'

import { ChangelogGroups } from './ChangelogView'

/**
 * Changelogs of all pending updates, grouped by source package and limited
 * to the new versions (GET apt/update-changelogs, Sys.Modify): what an
 * upgrade brings before installing it.
 */
export function UpdateChangelogsDialog({ node, open, onOpenChange }: { node: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const logs = useAptUpdateChangelogs(node, { enabled: open })
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="待更新软件包的变更日志"
      description="按源码包分组，只列出新版本带来的条目。"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      }
    >
      {logs.isPending ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> 正在从软件源下载变更日志，可能需要一些时间…
        </div>
      ) : logs.isError ? (
        <div className="grid justify-items-start gap-3 text-sm">
          <p className="text-destructive">无法读取变更日志：{errorMessage(logs.error)}</p>
          <Button variant="outline" size="sm" onClick={() => void logs.refetch()}>
            <RefreshCw /> 重试
          </Button>
        </div>
      ) : (
        <ChangelogGroups groups={logs.data ?? []} emptyEntriesText="这些版本没有变更日志条目。" />
      )}
    </ResponsiveDialog>
  )
}
