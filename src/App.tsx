import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import type { Database } from './types/database'

type Baby = Database['public']['Tables']['babies']['Row']
type EventRow = Database['public']['Tables']['events']['Row']
type EventType = EventRow['type']
type EventInsert = Database['public']['Tables']['events']['Insert']
type EventUpdate = Database['public']['Tables']['events']['Update']
type Details = Record<string, string | number | boolean>

interface EventDraft {
  occurredAt: string
  notes: string
  details: Details
}

function toLocalDateTimeInput(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function todayBounds() {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { start: start.toISOString(), end: end.toISOString() }
}

function isToday(timestamp: string) {
  const occurredAt = new Date(timestamp)
  const now = new Date()
  return occurredAt.getFullYear() === now.getFullYear()
    && occurredAt.getMonth() === now.getMonth()
    && occurredAt.getDate() === now.getDate()
}

function detailsFor(type: EventType, event?: EventRow): Details {
  const details =
    event?.details && typeof event.details === 'object' && !Array.isArray(event.details)
      ? event.details
      : {}

  if (type === 'feeding') {
    return {
      method: typeof details.method === 'string' ? details.method : 'breast',
      side: typeof details.side === 'string' ? details.side : 'left',
      duration_min:
        typeof details.duration_min === 'number' ? details.duration_min : 10,
      amount_ml:
        typeof details.amount_ml === 'number' ? details.amount_ml : 90,
      milk: typeof details.milk === 'string' ? details.milk : 'breast milk',
    }
  }

  if (type === 'medication') {
    return {
      name: typeof details.name === 'string' ? details.name : '',
      dose: typeof details.dose === 'number' ? details.dose : 1,
      unit: typeof details.unit === 'string' ? details.unit : 'mL',
    }
  }

  return {
    kind: typeof details.kind === 'string' ? details.kind : 'wet',
    rash: typeof details.rash === 'boolean' ? details.rash : false,
  }
}

function describeEvent(event: EventRow) {
  const details = detailsFor(event.type, event)

  if (event.type === 'feeding') {
    if (details.method === 'breast') {
      return `${details.side === 'right' ? 'Right' : 'Left'} breast · ${details.duration_min} min`
    }
    return `${details.amount_ml} mL · ${details.milk}`
  }

  if (event.type === 'diaper') {
    return `${String(details.kind).replace(/^\w/, (letter) => letter.toUpperCase())}${details.rash ? ' · Rash' : ''}`
  }

  return `${details.name} · ${details.dose} ${details.unit}`
}

function elapsedSince(timestamp: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`

  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h ago`
}

function medicationKey(event: EventRow) {
  const details = detailsFor('medication', event)
  return String(details.name).trim().toLocaleLowerCase()
}

const RECENT_MEDICATION_WINDOW_MS = 24 * 60 * 60 * 1000

function Login() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return

    setSubmitting(true)
    setError('')
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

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

        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />

        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />

        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={submitting}>
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}

interface EventSheetProps {
  babyName: string
  type: EventType
  lastEvent?: EventRow
  initialEvent?: EventRow
  medicationHistory?: EventRow[]
  onClose: () => void
  onSave: (draft: EventDraft, eventId: string) => Promise<EventRow | null>
  onDelete?: (event: EventRow) => Promise<boolean>
}

function EventSheet({
  babyName,
  type,
  lastEvent,
  initialEvent,
  medicationHistory = [],
  onClose,
  onSave,
  onDelete,
}: EventSheetProps) {
  const [eventId] = useState(() => initialEvent?.id ?? crypto.randomUUID())
  const [draft, setDraft] = useState<EventDraft>({
    occurredAt: toLocalDateTimeInput(
      initialEvent ? new Date(initialEvent.occurred_at) : new Date(),
    ),
    notes: initialEvent?.notes ?? '',
    details: detailsFor(type, initialEvent ?? lastEvent),
  })
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [failureMessage, setFailureMessage] = useState('Check your connection and try again.')
  const [medicationConfirmed, setMedicationConfirmed] = useState(false)
  const editing = Boolean(initialEvent)
  const enteredMedication = String(draft.details.name ?? '').trim().toLocaleLowerCase()
  const recentMedication = !editing
    ? medicationHistory.find((event) => {
        const age = Date.now() - Date.parse(event.occurred_at)
        return medicationKey(event) === enteredMedication
          && age >= 0
          && age <= RECENT_MEDICATION_WINDOW_MS
      })
    : undefined

  function setDetail(name: string, value: string | number | boolean) {
    if (name === 'name') setMedicationConfirmed(false)
    setDraft((current) => ({
      ...current,
      details: { ...current.details, [name]: value },
    }))
  }

  async function save() {
    if (
      !draft.occurredAt ||
      (type === 'medication' && !String(draft.details.name).trim())
    ) {
      setFailureMessage('Add a time and any required details before saving.')
      setFailed(true)
      return
    }
    if (recentMedication && !medicationConfirmed) {
      setFailureMessage('Confirm this repeat dose before saving.')
      setFailed(true)
      return
    }

    setSaving(true)
    setFailed(false)
    setFailureMessage('Check your connection and try again.')
    const savedEvent = await onSave(draft, eventId)
    setSaving(false)

    if (savedEvent) onClose()
    else setFailed(true)
  }

  async function saveDiaper(kind: string) {
    if (!draft.occurredAt) {
      setFailureMessage('Add a time before saving.')
      setFailed(true)
      return
    }

    const nextDraft = {
      ...draft,
      details: { ...draft.details, kind },
    }
    setDraft(nextDraft)
    setSaving(true)
    setFailed(false)
    setFailureMessage('Check your connection and try again.')
    const savedEvent = await onSave(nextDraft, eventId)
    setSaving(false)
    if (savedEvent) onClose()
    else setFailed(true)
  }

  async function deleteEvent() {
    if (!initialEvent || !onDelete) return
    setSaving(true)
    setFailed(false)
    const deleted = await onDelete(initialEvent)
    setSaving(false)
    if (deleted) onClose()
    else {
      setFailureMessage('The event could not be deleted. Try again.')
      setFailed(true)
    }
  }

  const actionName =
    type === 'feeding' ? 'feed' : type === 'diaper' ? 'diaper' : 'medication'
  const title = `${editing ? 'Edit' : 'Log'} ${actionName === 'feed' ? 'a ' : ''}${actionName}`

  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="event-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="sheet-heading">
          <div>
            <p className="eyebrow">{babyName}</p>
            <h2 id="sheet-title">{title}</h2>
          </div>
          <button className="close-button" type="button" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>

        <label className="field">
          <span>Time</span>
          <input
            type="datetime-local"
            value={draft.occurredAt}
            onChange={(event) =>
              setDraft((current) => ({ ...current, occurredAt: event.target.value }))
            }
          />
        </label>

        {type === 'feeding' && (
          <>
            <fieldset className="choice-field">
              <legend>Method</legend>
              <div className="segmented-control">
                {['breast', 'bottle'].map((method) => (
                  <button
                    className={draft.details.method === method ? 'selected' : ''}
                    key={method}
                    type="button"
                    onClick={() => setDetail('method', method)}
                  >
                    {method === 'breast' ? 'Breast' : 'Bottle'}
                  </button>
                ))}
              </div>
            </fieldset>
            {draft.details.method === 'breast' ? (
              <>
                <fieldset className="choice-field">
                  <legend>Side</legend>
                  <div className="segmented-control">
                    {['left', 'right'].map((side) => (
                      <button
                        className={draft.details.side === side ? 'selected' : ''}
                        key={side}
                        type="button"
                        onClick={() => setDetail('side', side)}
                      >
                        {side === 'left' ? 'Left' : 'Right'}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className="field">
                  <span>Duration (minutes)</span>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={Number(draft.details.duration_min)}
                    onChange={(event) => setDetail('duration_min', Number(event.target.value))}
                  />
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  <span>Amount (mL)</span>
                  <input
                    type="number"
                    min="1"
                    inputMode="decimal"
                    value={Number(draft.details.amount_ml)}
                    onChange={(event) => setDetail('amount_ml', Number(event.target.value))}
                  />
                </label>
                <label className="field">
                  <span>Milk</span>
                  <select
                    value={String(draft.details.milk)}
                    onChange={(event) => setDetail('milk', event.target.value)}
                  >
                    <option value="breast milk">Breast milk</option>
                    <option value="formula">Formula</option>
                  </select>
                </label>
              </>
            )}
          </>
        )}

        {type === 'diaper' && (
          <>
            <label className="check-field">
              <input
                type="checkbox"
                checked={Boolean(draft.details.rash)}
                onChange={(event) => setDetail('rash', event.target.checked)}
              />
              <span>Rash present</span>
            </label>
            <div className="diaper-options">
              {['wet', 'dirty', 'mixed', 'dry'].map((kind) => (
                <button
                  className={editing && draft.details.kind === kind ? 'selected' : ''}
                  key={kind}
                  type="button"
                  onClick={() => editing ? setDetail('kind', kind) : void saveDiaper(kind)}
                  disabled={saving}
                >
                  {kind === 'wet' ? 'Wet' : kind === 'dirty' ? 'Dirty' : kind === 'mixed' ? 'Mixed' : 'Dry'}
                </button>
              ))}
            </div>
          </>
        )}

        {type === 'medication' && (
          <>
            <label className="field">
              <span>Medication</span>
              <input
                type="text"
                value={String(draft.details.name)}
                onChange={(event) => setDetail('name', event.target.value)}
                required
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>Dose</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={Number(draft.details.dose)}
                  onChange={(event) => setDetail('dose', Number(event.target.value))}
                  required
                />
              </label>
              <label className="field">
                <span>Unit</span>
                <select
                  value={String(draft.details.unit)}
                  onChange={(event) => setDetail('unit', event.target.value)}
                >
                  <option value="mL">mL</option>
                  <option value="mg">mg</option>
                  <option value="dose">dose</option>
                </select>
              </label>
            </div>
            {recentMedication && (
              <div className="safety-warning">
                <strong>Possible repeat dose</strong>
                <p>
                  This medication was logged {elapsedSince(recentMedication.occurred_at, Date.now())}.
                  The app cannot determine whether another dose is safe.
                </p>
                <label className="check-field">
                  <input
                    type="checkbox"
                    checked={medicationConfirmed}
                    onChange={(event) => setMedicationConfirmed(event.target.checked)}
                  />
                  <span>I confirmed that this dose is intentional.</span>
                </label>
              </div>
            )}
          </>
        )}

        {(type !== 'diaper' || editing) && (
          <label className="field">
            <span>Notes (optional)</span>
            <textarea
              rows={2}
              value={draft.notes}
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
            />
          </label>
        )}

        {failed && (
          <div className="save-error" role="alert">
            <strong>Not saved</strong>
            <span>{failureMessage}</span>
          </div>
        )}

        {type === 'diaper' && !editing ? (
          failed && (
            <button className="primary-button" type="button" onClick={() => void save()} disabled={saving}>
              Retry
            </button>
          )
        ) : (
          <button className="primary-button" type="button" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving...' : failed ? 'Retry' : 'Save'}
          </button>
        )}
        {editing && (
          <button className="delete-button" type="button" onClick={() => void deleteEvent()} disabled={saving}>
            Delete entry
          </button>
        )}
      </section>
    </div>
  )
}

function ProtectedApp({ session }: { session: Session }) {
  const [babies, setBabies] = useState<Baby[]>([])
  const [selectedBabyId, setSelectedBabyId] = useState(
    localStorage.getItem('selected-baby-id') ?? '',
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [timeline, setTimeline] = useState<EventRow[]>([])
  const [memberNames, setMemberNames] = useState<Record<string, string>>({})
  const [latestEvents, setLatestEvents] = useState<Partial<Record<EventType, EventRow>>>({})
  const [latestBreastFeed, setLatestBreastFeed] = useState<EventRow | null>(null)
  const [medicationEvents, setMedicationEvents] = useState<EventRow[]>([])
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [timelineError, setTimelineError] = useState('')
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const [openSheet, setOpenSheet] = useState<EventType | null>(null)
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null)
  const [deletedEvent, setDeletedEvent] = useState<EventRow | null>(null)
  const [undoError, setUndoError] = useState('')
  const [clockNow, setClockNow] = useState(Date.now())
  const refreshRequest = useRef(0)

  useEffect(() => {
    async function loadBabies() {
      if (!supabase) return

      setLoading(true)
      setError('')

      const { data: memberships, error: membershipError } = await supabase
        .from('family_members')
        .select('baby_id')
        .eq('user_id', session.user.id)

      if (membershipError) {
        setError(membershipError.message)
        setLoading(false)
        return
      }

      const babyIds = memberships?.map((membership) => membership.baby_id) ?? []
      if (babyIds.length === 0) {
        setBabies([])
        setLoading(false)
        return
      }

      const { data: babyRows, error: babiesError } = await supabase
        .from('babies')
        .select('id, name, birth_date')
        .in('id', babyIds)

      if (babiesError) {
        setError(babiesError.message)
      } else {
        setBabies(babyRows ?? [])
        if (
          (!selectedBabyId || !babyRows?.some((baby) => baby.id === selectedBabyId)) &&
          babyRows?.[0]
        ) {
          setSelectedBabyId(babyRows[0].id)
          localStorage.setItem('selected-baby-id', babyRows[0].id)
        }
      }
      setLoading(false)
    }

    void loadBabies()
  }, [session.user.id])

  const refreshActivity = useCallback(async () => {
    if (!selectedBabyId || !supabase) return

    const requestId = ++refreshRequest.current
    const client = supabase
    setTimelineLoading(true)
    const bounds = todayBounds()
    const [
      eventsResult,
      membersResult,
      feedingResult,
      breastFeedResult,
      diaperResult,
      medicationsResult,
    ] = await Promise.all([
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .is('deleted_at', null)
          .gte('occurred_at', bounds.start)
          .lt('occurred_at', bounds.end)
          .order('occurred_at', { ascending: false }),
        client
          .from('family_members')
          .select('user_id, display_name')
          .eq('baby_id', selectedBabyId),
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'feeding')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .limit(1),
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'feeding')
          .eq('details->>method', 'breast')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .limit(1),
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'diaper')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .limit(1),
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'medication')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false }),
    ])

    if (requestId !== refreshRequest.current) return

    const errors = [
      eventsResult.error,
      membersResult.error,
      feedingResult.error,
      breastFeedResult.error,
      diaperResult.error,
      medicationsResult.error,
    ].filter(Boolean)

    if (!eventsResult.error) setTimeline(eventsResult.data ?? [])
    if (!membersResult.error) {
      setMemberNames(
        Object.fromEntries(
          (membersResult.data ?? []).map((member) => [
            member.user_id,
            member.display_name,
          ]),
        ),
      )
    }

    const medicationRows = medicationsResult.data ?? []
    const seenMedications = new Set<string>()
    const latestMedicationRows = medicationRows.filter((event) => {
      const key = medicationKey(event)
      if (!key || seenMedications.has(key)) return false
      seenMedications.add(key)
      return true
    })

    const latest: Partial<Record<EventType, EventRow>> = {}
    if (!feedingResult.error && feedingResult.data?.[0]) latest.feeding = feedingResult.data[0]
    if (!diaperResult.error && diaperResult.data?.[0]) latest.diaper = diaperResult.data[0]
    if (!medicationsResult.error && latestMedicationRows[0]) {
      latest.medication = latestMedicationRows[0]
    }
    setLatestEvents(latest)
    setLatestBreastFeed(breastFeedResult.data?.[0] ?? null)
    if (!medicationsResult.error) setMedicationEvents(latestMedicationRows)

    if (errors.length > 0) {
      setTimelineError(errors[0]?.message ?? 'Refresh failed.')
    } else {
      setTimelineError('')
      setLastRefreshedAt(new Date())
    }
    setTimelineLoading(false)
  }, [selectedBabyId])

  useEffect(() => {
    if (!selectedBabyId || !supabase) return
    const client = supabase

    void refreshActivity()
    const channel = client
      .channel(`events:${selectedBabyId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'events',
          filter: `baby_id=eq.${selectedBabyId}`,
        },
        () => void refreshActivity(),
      )
      .subscribe()

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshActivity()
    }
    document.addEventListener('visibilitychange', refreshWhenVisible)

    return () => {
      refreshRequest.current += 1
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      void client.removeChannel(channel)
    }
  }, [refreshActivity, selectedBabyId])

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!deletedEvent) return
    const timer = window.setTimeout(() => {
      setDeletedEvent(null)
      setUndoError('')
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [deletedEvent])

  function chooseBaby(babyId: string) {
    setSelectedBabyId(babyId)
    localStorage.setItem('selected-baby-id', babyId)
    setOpenSheet(null)
    setEditingEvent(null)
    setDeletedEvent(null)
    setUndoError('')
  }

  async function signOut() {
    await supabase?.auth.signOut()
  }

  const selectedBaby = babies.find((baby) => baby.id === selectedBabyId)

  function updateTimeline(event: EventRow) {
    setTimeline((current) => {
      const remaining = current.filter((item) => item.id !== event.id)
      if (event.deleted_at || !isToday(event.occurred_at)) return remaining
      return [event, ...remaining].sort(
        (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
      )
    })
  }

  async function saveEvent(draft: EventDraft, eventId: string) {
    const eventType = editingEvent?.type ?? openSheet
    if (!supabase || !selectedBaby || !eventType) return null

    const commonUpdate = {
      occurred_at: new Date(draft.occurredAt).toISOString(),
      notes: draft.notes.trim() || null,
      details: draft.details,
    }

    if (editingEvent) {
      const payload: EventUpdate = commonUpdate
      const updated = await supabase
        .from('events')
        .update(payload)
        .eq('id', eventId)
        .eq('baby_id', selectedBaby.id)
        .select('*')
        .single()

      if (updated.error || !updated.data) return null
      updateTimeline(updated.data)
      void refreshActivity()
      return updated.data
    }

    const payload: EventInsert = {
      id: eventId,
      baby_id: selectedBaby.id,
      type: eventType,
      ...commonUpdate,
      logged_by: session.user.id,
    }
    const inserted = await supabase.from('events').insert(payload).select('*').single()

    if (!inserted.error && inserted.data) {
      const savedEvent = inserted.data
      updateTimeline(savedEvent)
      void refreshActivity()
      return savedEvent
    }

    const confirmed = await supabase
      .from('events')
      .select('*')
      .eq('id', eventId)
      .eq('baby_id', selectedBaby.id)
      .maybeSingle()

    if (!confirmed.error && confirmed.data) {
      const savedEvent = confirmed.data
      updateTimeline(savedEvent)
      void refreshActivity()
      return savedEvent
    }

    return null
  }

  async function deleteEvent(event: EventRow) {
    if (!supabase || !selectedBaby) return false

    const deleted = await supabase
      .from('events')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', event.id)
      .eq('baby_id', selectedBaby.id)
      .select('*')
      .single()

    if (deleted.error || !deleted.data) return false
    setTimeline((current) => current.filter((item) => item.id !== event.id))
    setDeletedEvent(event)
    setUndoError('')
    void refreshActivity()
    return true
  }

  async function undoDelete() {
    if (!supabase || !selectedBaby || !deletedEvent) return

    const restored = await supabase
      .from('events')
      .update({ deleted_at: null })
      .eq('id', deletedEvent.id)
      .eq('baby_id', selectedBaby.id)
      .select('*')
      .single()

    if (restored.error || !restored.data) {
      setUndoError(restored.error?.message ?? 'Undo failed. Try again.')
      return
    }

    updateTimeline(restored.data)
    setDeletedEvent(null)
    setUndoError('')
    void refreshActivity()
  }

  function openNewEvent(type: EventType) {
    setEditingEvent(null)
    setOpenSheet(type)
  }

  function editEvent(event: EventRow) {
    setEditingEvent(event)
    setOpenSheet(event.type)
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="eyebrow">Lara Organics</p>
          {babies.length > 1 && (
            <label className="baby-switcher">
              <span className="sr-only">Choose baby</span>
              <select
                value={selectedBabyId}
                onChange={(event) => chooseBaby(event.target.value)}
              >
                {babies.map((baby) => (
                  <option key={baby.id} value={baby.id}>{baby.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <button className="text-button" type="button" onClick={signOut}>Sign out</button>
      </header>

      <section className="dashboard">
        {loading && <p>Loading baby...</p>}
        {!loading && error && <p className="error" role="alert">{error}</p>}
        {!loading && !error && babies.length === 0 && (
          <div className="empty-state">
            <h1>No baby assigned</h1>
            <p className="muted">This account is not linked to a baby yet.</p>
          </div>
        )}
        {!loading && selectedBaby && (
          <>
            <div className="dashboard-title">
              <p className="eyebrow">Today</p>
              <h1>{selectedBaby.name}</h1>
              <div className={`refresh-status ${timelineError ? 'stale' : ''}`}>
                {timelineError ? (
                  <>
                    <span>Update failed — showing stale data.</span>
                    <button type="button" onClick={() => void refreshActivity()}>Retry</button>
                  </>
                ) : (
                  <span>
                    {lastRefreshedAt
                      ? `Last refreshed at ${new Intl.DateTimeFormat(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                        }).format(lastRefreshedAt)}`
                      : 'Not yet refreshed'}
                  </span>
                )}
              </div>
            </div>

            <section className="summary-section" aria-labelledby="summary-heading">
              <h2 id="summary-heading" className="sr-only">Latest activity</h2>
              <article className="summary-card feed-summary">
                <span>Last feed</span>
                <strong>
                  {latestEvents.feeding
                    ? elapsedSince(latestEvents.feeding.occurred_at, clockNow)
                    : 'No feeds yet'}
                </strong>
                {latestBreastFeed && (
                  <p>
                    Last breastfeed ended on the{' '}
                    {detailsFor('feeding', latestBreastFeed).side === 'right' ? 'right' : 'left'}
                  </p>
                )}
              </article>
              <article className="summary-card diaper-summary">
                <span>Last diaper</span>
                <strong>
                  {latestEvents.diaper
                    ? elapsedSince(latestEvents.diaper.occurred_at, clockNow)
                    : 'No diapers yet'}
                </strong>
                {latestEvents.diaper && <p>{describeEvent(latestEvents.diaper)}</p>}
              </article>
              {medicationEvents.map((event) => (
                <article className="summary-card medication-summary" key={medicationKey(event)}>
                  <span>Last {String(detailsFor('medication', event).name)}</span>
                  <strong>{elapsedSince(event.occurred_at, clockNow)}</strong>
                  <p>
                    {detailsFor('medication', event).dose}{' '}
                    {detailsFor('medication', event).unit} ·{' '}
                    {event.logged_by === session.user.id
                      ? 'you'
                      : memberNames[event.logged_by] || 'Family member'}
                  </p>
                </article>
              ))}
            </section>

            <div className="log-actions" aria-label="Log an event">
              <button className="feed-action" type="button" onClick={() => openNewEvent('feeding')}>
                <span aria-hidden="true">+</span>
                Feed
              </button>
              <button className="diaper-action" type="button" onClick={() => openNewEvent('diaper')}>
                <span aria-hidden="true">+</span>
                Diaper
              </button>
              <button className="medication-action" type="button" onClick={() => openNewEvent('medication')}>
                <span aria-hidden="true">+</span>
                Medication
              </button>
            </div>

            <section className="timeline-section" aria-labelledby="timeline-heading">
              <div className="section-heading">
                <h2 id="timeline-heading">Timeline</h2>
                <span>{timeline.length} {timeline.length === 1 ? 'event' : 'events'}</span>
              </div>
              {timelineLoading && <p className="muted" role="status">Loading today's events...</p>}
              {!timelineLoading && timelineError && (
                <p className="error" role="alert">{timelineError}</p>
              )}
              {!timelineLoading && !timelineError && timeline.length === 0 && (
                <div className="timeline-empty">
                  <p>No events logged today.</p>
                  <span>Start with a button above.</span>
                </div>
              )}
              <ol className="timeline">
                {timeline.map((event) => (
                  <li key={event.id} className={`timeline-event ${event.type}`}>
                    <button type="button" className="timeline-entry" onClick={() => editEvent(event)}>
                      <div className="event-time">
                        {new Intl.DateTimeFormat(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                        }).format(new Date(event.occurred_at))}
                      </div>
                      <div className="event-content">
                        <strong>{event.type === 'feeding' ? 'Feed' : event.type === 'diaper' ? 'Diaper' : 'Medication'}</strong>
                        <p>{describeEvent(event)}</p>
                        {event.notes && <p className="event-notes">{event.notes}</p>}
                        <span>
                          Logged by {event.logged_by === session.user.id ? 'you' : memberNames[event.logged_by] || 'Family member'}
                        </span>
                        <small>Edit</small>
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </section>

      {selectedBaby && openSheet && (
        <EventSheet
          key={openSheet}
          babyName={selectedBaby.name}
          type={openSheet}
          lastEvent={latestEvents[openSheet]}
          initialEvent={editingEvent ?? undefined}
          medicationHistory={medicationEvents}
          onClose={() => {
            setOpenSheet(null)
            setEditingEvent(null)
          }}
          onSave={saveEvent}
          onDelete={editingEvent ? deleteEvent : undefined}
        />
      )}

      {deletedEvent && (
        <div className="undo-toast" role="status">
          <div>
            <strong>Entry deleted</strong>
            {undoError && <span className="error">{undoError}</span>}
          </div>
          <button type="button" onClick={() => void undoDelete()}>Undo</button>
          <button
            className="dismiss-toast"
            type="button"
            aria-label="Dismiss"
            onClick={() => {
              setDeletedEvent(null)
              setUndoError('')
            }}
          >
            &times;
          </button>
        </div>
      )}
    </main>
  )
}

function ConfigurationError() {
  return (
    <main className="auth-shell">
      <section className="auth-card">
        <p className="eyebrow">Setup required</p>
        <h1>Connect Supabase</h1>
        <p className="muted">
          Add <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to <code>.env.local</code>.
        </p>
        <p className="error">Never add the service role key to this frontend.</p>
      </section>
    </main>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setLoading(false)
    })

    return () => data.subscription.unsubscribe()
  }, [])

  if (!isSupabaseConfigured) return <ConfigurationError />
  if (loading) {
    return (
      <main className="auth-shell">
        <p role="status">Loading...</p>
      </main>
    )
  }

  return (
    <Routes>
      <Route
        path="/login"
        element={session ? <Navigate to="/" replace /> : <Login />}
      />
      <Route
        path="/"
        element={session ? <ProtectedApp session={session} /> : <Navigate to="/login" replace />}
      />
      <Route path="*" element={<Navigate to={session ? '/' : '/login'} replace />} />
    </Routes>
  )
}
