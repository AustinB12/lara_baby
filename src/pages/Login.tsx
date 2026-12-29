import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'

export function Login() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function signIn(event: SubmitEvent) {
    event.preventDefault()
    if (!supabase) return

    setSubmitting(true)
    setError('')
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
    if (signInError) {
      setError(signInError.message)
      setSubmitting(false)
      return
    }
    navigate('/', { replace: true })
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={signIn}>
        <div className="brand-mark" aria-hidden="true">L</div>
        <p className="eyebrow">Family access</p>
        <h1>Sign in</h1>
        <p className="muted">Use the account created for you in Supabase.</p>
        <Field label="Email">
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </Field>
        <Field label="Password">
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        <Button type="submit" block disabled={submitting}>
          {submitting ? 'Signing in...' : 'Sign in'}
        </Button>
      </form>
    </main>
  )
}
