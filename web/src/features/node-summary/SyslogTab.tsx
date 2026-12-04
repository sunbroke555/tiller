import { useSearchParams } from 'react-router'

import { usePveFeature } from '@/api/pve-features'
import type { NodeTabProps } from '@/features/node/types'
import { GlassCard } from '@/components/GlassCard'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import { AccessLogView } from './AccessLogView'
import { JournalView } from './JournalView'

const LOG_HEIGHT = 'h-[calc(100dvh-25rem)] min-h-[17rem] lg:h-[calc(100dvh-15rem)] lg:min-h-[26rem]'

/**
 * Node system log (journal): live follow, time range, filters, load older.
 * With pve-manager 9.2.31+ the API access log sits next to it (?view=access).
 */
export default function SyslogTab({ node }: NodeTabProps) {
  const [params, setParams] = useSearchParams()
  const accessLog = usePveFeature('accessLog', node) === 'supported'
  const view = accessLog && params.get('view') === 'access' ? 'access' : 'journal'

  const setView = (v: string) => {
    const next = new URLSearchParams(params)
    if (v === 'access') next.set('view', 'access')
    else next.delete('view')
    setParams(next, { replace: true })
  }

  return (
    <div className="grid gap-(--section-gap)">
      {accessLog && (
        <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v)} variant="outline" aria-label="日志" className="w-full sm:w-auto">
          <ToggleGroupItem value="journal" className="flex-1 px-4 text-[13px] sm:flex-none">
            系统日志
          </ToggleGroupItem>
          <ToggleGroupItem value="access" className="flex-1 px-4 text-[13px] sm:flex-none">
            API 访问日志
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      <GlassCard className="flex flex-col">
        {view === 'access' ? (
          <AccessLogView node={node} className={accessLog ? 'h-[calc(100dvh-28rem)] min-h-[20rem] lg:h-[calc(100dvh-18rem)] lg:min-h-[26rem]' : LOG_HEIGHT} />
        ) : (
          <JournalView node={node} className={LOG_HEIGHT} />
        )}
      </GlassCard>
    </div>
  )
}
