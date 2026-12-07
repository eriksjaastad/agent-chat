import { useRef, useState, type KeyboardEvent } from 'react'
import { SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { sendMessage, type Message } from '@/lib/api'

const BODY_MAX = 32_000 // the server's cap (server/app.py BODY_MAX)
const PRIORITIES = [
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
]

type Props = {
  apiKey: string
  sender: string
  to: string
  replyTo?: number
  placeholder: string
  onSent: (message: Message) => void
}

/** Enter sends, Shift+Enter adds a line. A refusal keeps the text and says why. */
export function Composer({ apiKey, sender, to, replyTo, placeholder, onSent }: Props) {
  const [body, setBody] = useState('')
  const [priority, setPriority] = useState('normal')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const over = body.length > BODY_MAX

  async function send() {
    if (busy || !body.trim() || over) return
    setBusy(true)
    try {
      const row = await sendMessage(apiKey, { sender, to, body, priority, ...(replyTo ? { reply_to: replyTo } : {}) })
      onSent(row)
      setBody('')
      setPriority('normal')
    } catch (err) {
      toast.error(`Not sent: ${(err as Error).message}`)
    } finally {
      setBusy(false)
      box.current?.focus()
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className="shrink-0 px-4 pb-5">
      <div className={cn('flex items-end gap-2 rounded-lg bg-muted px-2 py-1.5', over && 'ring-1 ring-destructive')}>
        <Select value={priority} onValueChange={setPriority}>
          <SelectTrigger aria-label="Priority" size="sm"
                         className={cn('w-24 shrink-0 border-0 bg-transparent shadow-none',
                           priority === 'urgent' && 'text-urgent', priority === 'high' && 'text-high')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" side="top" align="start">
            {PRIORITIES.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Textarea ref={box} rows={1} value={body} placeholder={placeholder} aria-label={placeholder}
                  onChange={(e) => setBody(e.target.value)} onKeyDown={onKeyDown}
                  className="max-h-60 min-h-9 flex-1 resize-none border-0 bg-transparent py-2 shadow-none focus-visible:ring-0" />
        <Button size="icon-sm" variant="ghost" onClick={() => void send()} disabled={busy || !body.trim() || over}
                aria-label="Send" className="mb-0.5">
          <SendHorizontal />
        </Button>
      </div>
      {body.length > BODY_MAX * 0.9 && (
        <p className={cn('tabular mt-1 text-right text-xs', over ? 'text-destructive' : 'text-muted-foreground')}>
          {body.length.toLocaleString()} / {BODY_MAX.toLocaleString()}
        </p>
      )}
    </div>
  )
}
