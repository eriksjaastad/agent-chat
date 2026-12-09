import { useCallback, useEffect, useMemo, useState } from 'react'
import { AtSign, Hash, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Login } from '@/components/Login'
import { Composer } from '@/components/Composer'
import { MessageStream } from '@/components/MessageStream'
import { ThreadPanel } from '@/components/ThreadPanel'
import { Sidebar } from '@/components/Sidebar'
import { ApiError, forgetKey, recentMessages, storedKey, storeKey, whoami, type Message } from '@/lib/api'
import { conversations, convKey } from '@/lib/conversations'
import { firstSeen, loadSeen, saveSeen } from '@/lib/seen'
import { messagesIn, visible } from '@/lib/stream'
import { replyCounts, roots, thread, unread, type Seen } from '@/lib/threads'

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

  // Signing out leaves nothing of this session in the tab: the key and the open conversation go.
  const signOut = useCallback(() => { forgetKey(); sessionStorage.clear(); setSession(null); toast.dismiss(POLL_TOAST) }, [])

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
  // The open conversation survives a reload of this tab.
  const openKey = `agent-chat-open:${session.identity}`
  const [selected, setSelected] = useState<string | null>(() => sessionStorage.getItem(openKey))
  // So does an open thread panel, while its root is still loaded.
  const threadKey = `agent-chat-thread:${session.identity}`
  const [threadRoot, setThreadRoot] = useState<number | null>(() => Number(sessionStorage.getItem(threadKey)) || null)
  const [seen, setSeen] = useState<Seen>(() => loadSeen(session.identity))
  const [since, setSince] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    // One toast per outage (a fixed id), updated while it lasts and dismissed when a poll succeeds.
    const load = () => recentMessages(session.key)
      .then((rows) => {
        if (!live) return
        setMessages(rows)
        // The first poll fixes the unread baseline at the newest message, in server time.
        setSince((cur) => cur ?? firstSeen(session.identity, rows.at(-1)?.ts ?? ''))
        // Until you pick one, the conversation with the newest message opens, and stays open.
        // A conversation restored after a reload but no longer loaded falls back the same way.
        setSelected((cur) => {
          const convs = conversations(rows, session.identity)
          if (cur !== null && convs.some((c) => convKey(c) === cur)) return cur
          return convs[0] ? convKey(convs[0]) : null
        })
        setThreadRoot((cur) => (cur !== null && rows.some((m) => m.id === cur) ? cur : null))
        toast.dismiss(POLL_TOAST)
      })
      .catch((err) => {
        if (!live) return
        if (err instanceof ApiError && err.status === 401) {
          onSignOut()
          toast.error('Your key is no longer accepted. Sign in again.', { id: POLL_TOAST })
        } else {
          toast.error(`Can't reach the chat server: ${(err as Error).message}. Retrying.`, { id: POLL_TOAST, duration: Infinity })
        }
      })
    load()
    const timer = setInterval(load, POLL_MS)
    return () => { live = false; clearInterval(timer) }
  }, [session.key, session.identity, onSignOut])

  const convs = useMemo(() => conversations(messages, session.identity), [messages, session.identity])
  const current = convs.find((c) => convKey(c) === selected) ?? null
  const shown = useMemo(() => (current ? messagesIn(current, messages, session.identity) : []),
    [current, messages, session.identity])
  const name = current ? visible(current.name) : ''
  const title = current ? (current.kind === 'room' ? `#${name}` : name) : ''
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages])
  const counts = useMemo(() => replyCounts(messages), [messages])
  const rootOf = useMemo(() => roots(messages), [messages])
  const openThread = useCallback((id: number) => setThreadRoot(rootOf.get(id) ?? id), [rootOf])
  const threadMessages = useMemo(() => (threadRoot === null ? [] : thread(threadRoot, messages)), [threadRoot, messages])

  // The open conversation counts as read up to its newest message.
  const marks = useMemo(() => (current ? { ...seen, [convKey(current)]: current.lastTs } : seen), [seen, current])
  useEffect(() => saveSeen(session.identity, marks), [session.identity, marks])
  const unreadCounts = useMemo(() => unread(convs, messages, session.identity, marks, since ?? ''),
    [convs, messages, session.identity, marks, since])

  // A sent message shows at once; the next poll brings the same row (same id) and changes nothing.
  const onSent = useCallback((row: Message) =>
    setMessages((cur) => (cur.some((m) => m.id === row.id) ? cur : [...cur, row])), [])
  const target = current ? (current.kind === 'room' ? `room:${current.id}` : current.id) : ''

  useEffect(() => { if (selected) sessionStorage.setItem(openKey, selected) }, [openKey, selected])
  useEffect(() => {
    if (threadRoot === null) sessionStorage.removeItem(threadKey)
    else sessionStorage.setItem(threadKey, String(threadRoot))
  }, [threadKey, threadRoot])

  const select = (key: string) => {
    setSeen(marks)
    setSelected(key)
    setThreadRoot(null)
  }

  return (
    <div className="relative flex h-svh overflow-hidden">
      <aside aria-label="Workspace" className="hidden w-[72px] shrink-0 flex-col items-center gap-2 bg-rail py-3 lg:flex">
        <div className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground" title="Agent Chat">
          <MessagesSquare className="size-6" />
        </div>
      </aside>
      <Sidebar identity={session.identity} conversations={convs} selected={current && convKey(current)}
               unread={unreadCounts} onSelect={select} onSignOut={onSignOut} />
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rail px-4 shadow-sm">
          {current && (current.kind === 'room'
            ? <Hash className="size-5 text-muted-foreground" />
            : <AtSign className="size-5 text-muted-foreground" />)}
          <h1 className="truncate font-semibold">{current ? name : 'No conversation open'}</h1>
        </header>
        {current
          ? <>
              <MessageStream key={convKey(current)} messages={shown} title={title} byId={byId}
                             replyCounts={counts} onOpenThread={openThread} />
              <Composer key={`c-${convKey(current)}`} apiKey={session.key} sender={session.identity} to={target}
                        placeholder={`Message ${title}`} onSent={onSent} />
            </>
          : <p className="grid flex-1 place-items-center p-8 text-center text-muted-foreground">
              No rooms or direct messages yet. They show up here once someone posts.
            </p>}
      </main>
      {threadMessages.length > 0 &&
        <ThreadPanel messages={threadMessages} byId={byId} onClose={() => setThreadRoot(null)}
                     composer={current && threadRoot !== null &&
                       <Composer key={`t-${threadRoot}`} apiKey={session.key} sender={session.identity} to={target}
                                 replyTo={threadRoot} placeholder="Reply in thread" onSent={onSent} />} />}
    </div>
  )
}
