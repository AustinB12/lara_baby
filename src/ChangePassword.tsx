import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { supabase } from './lib/supabase'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { Field } from './ui/Field'

const MIN_PASSWORD_LENGTH = 8

export function ChangePassword({ email }: { email: string }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const submitting = useRef(false)

  function edit(setValue: (value: string) => void, value: string) {
    setValue(value)
    setError('')
    setSaved(false)
  }

  async function changePassword() {
    if (!supabase) return 'The app is not connected to Supabase.'

    // Supabase only checks current_password when a project setting is on, so verify it here.
    // Signing in again also gives the recent session that "Secure password change" asks for.
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: current })
    if (signInError) {
      return signInError.code === 'invalid_credentials'
        ? 'Your current password is incorrect.'
        : `Could not check your current password: ${signInError.message}`
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: next,
      current_password: current,
    })
    if (!updateError) return ''
    // The server's own message says what a stronger password needs.
    return updateError.code === 'weak_password' || updateError.code === 'same_password'
      ? updateError.message
      : `Could not confirm the password was changed: ${updateError.message}`
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (submitting.current) return
    setSaved(false)

    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`)
      return
    }
    if (next !== confirmation) {
      setError('The new passwords do not match.')
      return
    }
    if (next === current) {
      setError('Choose a new password that is different from your current one.')
      return
    }

    submitting.current = true
    setSaving(true)
    setError('')
    try {
      const problem = await changePassword()
      setError(problem)
      if (!problem) {
        setCurrent('')
        setNext('')
        setConfirmation('')
        setSaved(true)
      }
    } catch (cause) {
      console.error('Could not change the password.', cause)
      setError('Could not confirm the password was changed. Check your connection and try again.')
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <Card as="section" className="password-card" aria-labelledby="password-heading">
      <h2 id="password-heading">Change password</h2>
      <form onSubmit={submit}>
        {/* Tells password managers which account to update. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <Field label="Current password">
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => edit(setCurrent, event.target.value)}
            required
          />
        </Field>
        <Field label="New password">
          <input
            type="password"
            autoComplete="new-password"
            aria-describedby="password-hint"
            value={next}
            onChange={(event) => edit(setNext, event.target.value)}
            required
          />
        </Field>
        <Field label="Confirm new password">
          <input
            type="password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => edit(setConfirmation, event.target.value)}
            required
          />
        </Field>
        <p id="password-hint" className="muted">
          Use at least {MIN_PASSWORD_LENGTH} characters. Your other devices will need to sign in again.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <Button type="submit" disabled={saving}>
          {saving ? 'Changing...' : 'Change password'}
        </Button>
        <p className="password-status" role="status">{saved && '✓ Password changed'}</p>
      </form>
    </Card>
  )
}
