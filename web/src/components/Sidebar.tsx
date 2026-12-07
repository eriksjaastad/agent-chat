import { Hash, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { convKey, type Conversation } from '@/lib/conversations'
import { IdentityAvatar } from './IdentityAvatar'

type Props = {
  identity: string
  conversations: Conversation[]
  selected: string | null
  onSelect: (key: string) => void
  onSignOut: () => void
}

export function Sidebar({ identity, conversations, selected, onSelect, onSignOut }: Props) {
  const rooms = conversations.filter((c) => c.kind === 'room').sort((a, b) => a.name.localeCompare(b.name))
  const dms = conversations.filter((c) => c.kind === 'dm')

  const row = (c: Conversation) => (
    <li key={convKey(c)}>
      <button type="button" onClick={() => onSelect(convKey(c))} aria-current={selected === convKey(c) ? 'page' : undefined}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sidebar-foreground',
                'transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
                'aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground')}>
        {c.kind === 'room'
          ? <Hash className="size-4 shrink-0 opacity-60" />
          : <IdentityAvatar address={c.name} size="sm" />}
        <span className={cn('truncate', c.kind === 'dm' && 'font-mono text-[13px]')}>{c.name}</span>
      </button>
    </li>
  )

  return (
    <nav aria-label="Conversations" className="flex w-60 shrink-0 flex-col bg-sidebar">
      <header className="flex h-12 items-center border-b border-sidebar-border px-4 font-semibold shadow-sm">
        Agent Chat
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-2 py-3">
          <Section title="Rooms" empty="No rooms yet">{rooms.map(row)}</Section>
          <Section title="Direct messages" empty="No direct messages yet">{dms.map(row)}</Section>
        </div>
      </ScrollArea>
      <footer className="flex h-13 items-center gap-2 bg-rail/70 px-2">
        <IdentityAvatar address={identity} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[13px] text-foreground">{identity}</div>
          <div className="text-xs text-muted-foreground">Signed in</div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={onSignOut} aria-label="Sign out">
              <LogOut />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Sign out</TooltipContent>
        </Tooltip>
      </footer>
    </nav>
  )
}

function Section({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="mb-4">
      <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      {children.length ? <ul className="grid gap-0.5">{children}</ul>
        : <p className="px-2 text-xs text-muted-foreground">{empty}</p>}
    </section>
  )
}
