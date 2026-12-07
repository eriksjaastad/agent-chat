import { useCallback, useEffect, useMemo, useState } from 'react'
import { AtSign, Hash, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Login } from '@/components/Login'
import { Sidebar } from '@/components/Sidebar'
import { ApiError, forgetKey, recentMessages, storedKey, storeKey, whoami, type Message } from '@/lib/api'
import { conversations, convKey } from '@/lib/conversations'

const POLL_MS = 5000
const POLL_TOAST = 'poll'

type Session = { key: string; identity: string }

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [checking, setChecking] = useState(() => storedKey() !== null)

  // A key from an earlier sign-in in this tab (or a one-off #key= link, taken in main.tsx) is checked before use.
  useEffect(() => {
    const key = storedKey()
    if (!key) return
    whoami(key)
      .then((identity) => setSession({ key, identity }))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          forgetKey()
          toast.error('Your saved key is no longer accepted. Sign in again.')
        } else {
          toast.error(`Could not check your saved key: ${(err as Error).message}`)
        }
      })
      .finally(() => setChecking(false))
  }, [])

  const signOut = useCallback(() => { forgetKey(); setSession(null) }, [])

  if (checking) return <div className="min-h-svh bg-rail" />
  return (
    <TooltipProvider delayDuration={300}>
      {session
        ? <Workspace session={session} onSignOut={signOut} />
        : <Login onLogin={(key, identity) => { storeKey(key); setSession({ key, identity }) }} />}
      <Toaster position="bottom-right" />
    </TooltipProvider>
  )
}

function Workspace({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [messages, setMessages] = useState<Message[]>([])
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    // One toast per outage (a fixed id), updated while it lasts and dismissed when a poll succeeds.
    const load = () => recentMessages(session.key)
      .then((rows) => {
        if (!live) return
        setMessages(rows)
        toast.dismiss(POLL_TOAST)
      })
      .catch((err) => {
        if (!live) return
        if (err instanceof ApiError && err.status === 401) {
          toast.error('Your key is no longer accepted. Sign in again.', { id: POLL_TOAST })
          onSignOut()
        } else {
          toast.error(`Can't reach the chat server: ${(err as Error).message}. Retrying.`, { id: POLL_TOAST, duration: Infinity })
        }
      })
    load()
    const timer = setInterval(load, POLL_MS)
    return () => { live = false; clearInterval(timer) }
  }, [session.key, onSignOut])

  const convs = useMemo(() => conversations(messages, session.identity), [messages, session.identity])
  const current = convs.find((c) => convKey(c) === selected) ?? null

  return (
    <div className="flex h-svh overflow-hidden">
      <aside aria-label="Workspace" className="flex w-[72px] shrink-0 flex-col items-center gap-2 bg-rail py-3">
        <div className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground" title="Agent Chat">
          <MessagesSquare className="size-6" />
        </div>
      </aside>
      <Sidebar identity={session.identity} conversations={convs} selected={selected}
               onSelect={setSelected} onSignOut={onSignOut} />
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rail px-4 shadow-sm">
          {current && (current.kind === 'room'
            ? <Hash className="size-5 text-muted-foreground" />
            : <AtSign className="size-5 text-muted-foreground" />)}
          <h1 className="truncate font-semibold">{current ? current.name : 'No conversation open'}</h1>
        </header>
        <div className="grid flex-1 place-items-center p-8 text-center text-muted-foreground">
          {current
            ? <p>The message stream for {current.kind === 'room' ? `#${current.name}` : current.name} shows here.</p>
            : <p>Pick a room or a direct message on the left.</p>}
        </div>
      </main>
    </div>
  )
}
