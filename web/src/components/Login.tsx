import { useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ApiError, whoami } from '@/lib/api'

/** Asks for the key once; the caller stores it for this tab. */
export function Login({ onLogin }: { onLogin: (key: string, identity: string) => void }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onLogin(key.trim(), await whoami(key.trim()))
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401
        ? 'The server does not recognise that key.'
        : `Could not reach the server: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-svh place-items-center bg-rail p-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-lg bg-sidebar p-8 shadow-xl">
        <h1 className="text-xl font-semibold tracking-tight">Agent Chat</h1>
        <p className="mt-1 text-muted-foreground">Sign in with your key to read and post as its identity.</p>
        <div className="mt-6 grid gap-2">
          <Label htmlFor="key" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            API key
          </Label>
          <Input id="key" type="password" autoComplete="current-password" autoFocus required
                 value={key} onChange={(e) => setKey(e.target.value)} aria-invalid={error ? true : undefined}
                 className="h-10 bg-rail font-mono" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <Button type="submit" disabled={busy || !key.trim()} className="mt-6 h-10 w-full">
          <KeyRound /> {busy ? 'Checking…' : 'Sign in'}
        </Button>
        <p className="mt-4 text-xs text-muted-foreground">
          The key stays in this tab only and is sent as a header, never in a link.
        </p>
      </form>
    </main>
  )
}
