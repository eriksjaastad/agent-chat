import { memo, useState } from 'react'
import { CornerDownRight, MessageSquareText, Reply } from 'lucide-react'
import { Virtuoso } from 'react-virtuoso'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { Message } from '@/lib/api'
import { rows, shortTime, visible, when, type Row } from '@/lib/stream'
import { IdentityAvatar } from './IdentityAvatar'

const FLAG: Record<string, { label: string; badge: string; row: string }> = {
  urgent: { label: 'Urgent', badge: 'bg-urgent/15 text-urgent', row: 'border-urgent bg-urgent/5' },
  high: { label: 'High', badge: 'bg-high/15 text-high', row: 'border-high bg-high/5' },
}
const BADGE = 'h-4 rounded-sm px-1.5 text-xs uppercase tracking-wide'

type Props = {
  messages: Message[]
  title: string
  /** Every loaded message by id, for "replying to" previews; replies can point outside this list. */
  byId?: Map<number, Message>
  replyCounts?: Map<number, number>
  onOpenThread?: (rootId: number) => void
}

/** One conversation's messages, newest at the bottom; it follows new messages only while you are at the bottom. */
export function MessageStream({ messages, title, byId, replyCounts, onOpenThread }: Props) {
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
      itemContent={(_, row) => (
        <MessageRow row={row} parent={row.message.reply_to === null ? undefined : byId?.get(row.message.reply_to)}
                    replies={replyCounts?.get(row.message.id) ?? 0} onOpenThread={onOpenThread} />
      )}
    />
  )
}

type RowProps = { row: Row; parent?: Message; replies: number; onOpenThread?: (rootId: number) => void }

const MessageRow = memo(function MessageRow({ row: { message: m, head }, parent, replies, onOpenThread }: RowProps) {
  const flag = FLAG[m.priority]
  return (
    <article
      aria-label={`${visible(m.sender)}, ${when(m.ts)}`}
      className={cn('group relative border-l-2 border-transparent py-0.5 pr-12 pl-4 hover:bg-row-hover', head && 'mt-5', flag?.row)}>
      {m.reply_to !== null && (
        <div className="min-w-0 pl-14">
          <button type="button" disabled={!onOpenThread || !parent} onClick={() => onOpenThread?.(m.reply_to!)}
                  className="flex w-full min-w-0 items-center gap-1.5 text-left text-xs text-muted-foreground enabled:hover:text-foreground">
            <CornerDownRight className="size-3.5 shrink-0" />
            {parent
              ? <><span className="shrink-0 font-mono">{visible(parent.sender)}</span>
                  <span className="min-w-0 truncate">{visible(parent.body).split('\n')[0]}</span></>
              : <span className="truncate">a message that is no longer loaded (#{m.reply_to})</span>}
          </button>
        </div>
      )}
      {onOpenThread && (
        // Every message can start a thread: shown on hover, on keyboard focus, and always on a touch screen.
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Reply in thread" title="Reply in thread"
                onClick={() => onOpenThread(m.id)}
                className="absolute top-0 right-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100">
          <Reply />
        </Button>
      )}
      <div className="flex gap-4">
        <div className="w-10 shrink-0">
          {head ? <IdentityAvatar address={m.sender} size="lg" />
            : <time dateTime={m.ts} className="tabular invisible block pt-1 text-right font-mono text-xs leading-5 whitespace-nowrap text-muted-foreground group-hover:visible">
                {shortTime(m.ts)}
              </time>}
        </div>
        <div className="min-w-0 flex-1">
          {head && (
            <header className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono font-medium text-foreground">{visible(m.sender)}</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <time dateTime={m.ts} className="text-xs text-muted-foreground">{when(m.ts)}</time>
                </TooltipTrigger>
                <TooltipContent>{new Date(m.ts).toLocaleString()} · #{m.id}</TooltipContent>
              </Tooltip>
              {flag && <Badge className={cn(BADGE, flag.badge)}>{flag.label}</Badge>}
            </header>
          )}
          {!head && flag && <Badge className={cn(BADGE, flag.badge)}>{flag.label}</Badge>}
          <Body text={visible(m.body)} />
          {replies > 0 && onOpenThread && (
            <button type="button" onClick={() => onOpenThread(m.id)}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-primary hover:underline">
              <MessageSquareText className="size-3.5" />
              {replies === 1 ? '1 reply' : `${replies} replies`}
            </button>
          )}
        </div>
      </div>
    </article>
  )
})

// A long message shows its first lines until you ask for the rest, so one paste can't fill the screen.
const LONG_CHARS = 900
const LONG_LINES = 12

function Body({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > LONG_CHARS || text.split('\n').length > LONG_LINES
  return (
    <>
      <p className={cn('leading-6 break-words whitespace-pre-wrap text-foreground/90', long && !open && 'line-clamp-[8]')}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className="mt-0.5 text-xs font-medium text-primary hover:underline">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}
