import type { ReactNode } from 'react'
import { MessageSquareText, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Message } from '@/lib/api'
import { visible } from '@/lib/stream'
import { MessageStream } from './MessageStream'

/** A thread docked beside the stream, as in Discord: the root and every reply under it. */
type Props = { messages: Message[]; byId: Map<number, Message>; composer: ReactNode; onClose: () => void }

export function ThreadPanel({ messages, byId, composer, onClose }: Props) {
  const root = messages[0]
  return (
    <aside aria-label="Thread"
           className="absolute inset-y-0 right-0 z-20 flex w-full max-w-[400px] flex-col border-l border-rail bg-background shadow-2xl lg:static lg:w-[400px] lg:shrink-0 lg:shadow-none">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rail px-4 shadow-sm">
        <MessageSquareText className="size-5 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate font-semibold">
          Thread{root && <span className="ml-2 font-normal text-muted-foreground">{visible(root.body).split('\n')[0]}</span>}
        </h2>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close thread"><X /></Button>
      </header>
      <MessageStream key={root?.id} messages={messages} title="this thread" byId={byId} />
      {composer}
    </aside>
  )
}
