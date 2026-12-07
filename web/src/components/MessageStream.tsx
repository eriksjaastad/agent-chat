import { memo } from 'react'
import { Virtuoso } from 'react-virtuoso'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { Message } from '@/lib/api'
import { rows, shortTime, visible, when, type Row } from '@/lib/stream'
import { IdentityAvatar } from './IdentityAvatar'

const FLAG: Record<string, { label: string; badge: string; row: string }> = {
  urgent: { label: 'Urgent', badge: 'bg-urgent/15 text-urgent', row: 'border-urgent bg-urgent/[0.06]' },
  high: { label: 'High', badge: 'bg-high/15 text-high', row: 'border-high bg-high/[0.05]' },
}

/** One conversation's messages, newest at the bottom; it follows new messages only while you are at the bottom. */
export function MessageStream({ messages, title }: { messages: Message[]; title: string }) {
  const items = rows(messages)
  if (!items.length) {
    return <p className="grid flex-1 place-items-center text-muted-foreground">No messages in {title} yet.</p>
  }
  return (
    <Virtuoso
      className="flex-1"
      role="log"
      aria-label={`Messages in ${title}`}
      data={items}
      computeItemKey={(_, r) => r.message.id}
      initialTopMostItemIndex={items.length - 1}
      followOutput={(atBottom) => (atBottom ? 'smooth' : false)}
      alignToBottom
      increaseViewportBy={400}
      components={{ Footer: () => <div className="h-4" /> }}
      itemContent={(_, row) => <MessageRow row={row} />}
    />
  )
}

const MessageRow = memo(function MessageRow({ row: { message: m, head } }: { row: Row }) {
  const flag = FLAG[m.priority]
  return (
    <article
      aria-label={`${m.sender}, ${when(m.ts)}`}
      className={cn('group relative flex gap-4 border-l-2 border-transparent py-0.5 pr-12 pl-[14px] hover:bg-black/10',
        head && 'mt-[17px]', flag?.row)}>
      <div className="w-10 shrink-0">
        {head ? <IdentityAvatar address={m.sender} size="lg" />
          : <time dateTime={m.ts} className="tabular invisible block pt-[3px] text-right font-mono text-[11px] leading-[20px] text-muted-foreground group-hover:visible">
              {shortTime(m.ts)}
            </time>}
      </div>
      <div className="min-w-0 flex-1">
        {head && (
          <header className="flex items-baseline gap-2">
            <span className="font-mono text-[13px] font-medium text-foreground">{visible(m.sender)}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <time dateTime={m.ts} className="text-xs text-muted-foreground">{when(m.ts)}</time>
              </TooltipTrigger>
              <TooltipContent>{new Date(m.ts).toLocaleString()} · #{m.id}</TooltipContent>
            </Tooltip>
            {flag && <Badge className={cn('h-4 rounded-sm px-1.5 text-[10px] uppercase tracking-wide', flag.badge)}>{flag.label}</Badge>}
          </header>
        )}
        {!head && flag && <Badge className={cn('h-4 rounded-sm px-1.5 text-[10px] uppercase tracking-wide', flag.badge)}>{flag.label}</Badge>}
        <p className="leading-[22px] break-words whitespace-pre-wrap text-foreground/90">{visible(m.body)}</p>
      </div>
    </article>
  )
})
