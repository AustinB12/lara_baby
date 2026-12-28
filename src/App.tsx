import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import {
  feedingSideTotalsMs,
  formatTimerDuration,
  lastBreastSide,
  sleepKind,
  timerElapsedMs,
} from './lib/timers'
import type { Database } from './types/database'

type Baby = Database['public']['Tables']['babies']['Row']
type EventRow = Database['public']['Tables']['events']['Row']
type LogEventType = Exclude<EventRow['type'], 'sleep'>
type EventInsert = Database['public']['Tables']['events']['Insert']
type EventUpdate = Database['public']['Tables']['events']['Update']
type Details = Record<string, string | number | boolean>

const sleepTrackingEnabled = import.meta.env.VITE_ENABLE_SLEEP_TIMERS === 'true'
const sleepTimersEnabled = sleepTrackingEnabled || import.meta.env.VITE_ENABLE_SHARED_TIMERS === 'true'
const pumpingEnabled = import.meta.env.VITE_ENABLE_PUMPING === 'true'
const solidFoodsEnabled = import.meta.env.VITE_ENABLE_SOLID_FOODS === 'true'
const ActiveTimers = lazy(() => import('./ActiveTimers'))
const Pumping = lazy(() => import('./Pumping'))
const eventLabels = {
  feeding: 'Feed',
  diaper: 'Diaper',
  medication: 'Medication',
  sleep: 'Sleep',
  solid: 'Solid food',
}
const PRELOADED_FOODS = [
  ['rice-cereal', 'Rice cereal'],
  ['avocado', 'Avocado'],
  ['banana', 'Banana'],
  ['sweet-potato', 'Sweet potato'],
  ['apple', 'Apple'],
  ['pear', 'Pear'],
  ['peas', 'Peas'],
  ['carrot', 'Carrot'],
  ['oatmeal', 'Oatmeal'],
] as const

interface EventDraft {
  occurredAt: string
  endedAt: string
  notes: string
  details: Details
}

function toLocalDateTimeInput(date = new Date(), timeZone?: string) {
  if (timeZone) {
    const parts = dateTimeParts(date, timeZone)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`
  }
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>()

function dateTimeParts(timestamp: Date | string | number, timeZone: string) {
  let formatter = dateTimeFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    dateTimeFormatters.set(timeZone, formatter)
  }
  const values: Record<string, number> = {}
  for (const part of formatter.formatToParts(new Date(timestamp))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value)
  }
  return values
}

function dateKeyInTimeZone(timestamp: Date | string | number, timeZone: string) {
  const parts = dateTimeParts(timestamp, timeZone)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

function offsetDateKey(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

function zonedMidnight(dateKey: string, timeZone: string) {
  const [year, month, day] = dateKey.split('-').map(Number)
  const wallClock = Date.UTC(year, month - 1, day)
  let result = wallClock
  for (let index = 0; index < 3; index += 1) {
    const parts = dateTimeParts(result, timeZone)
    const represented = Date.UTC(
      parts.year, parts.month - 1, parts.day,
      parts.hour, parts.minute, parts.second,
    )
    result += wallClock - represented
  }
  return new Date(result)
}

function fromZonedDateTimeInput(value: string, timeZone: string) {
  const [datePart, timePart] = value.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  const wallClock = Date.UTC(year, month - 1, day, hour, minute)
  let result = wallClock
  for (let index = 0; index < 3; index += 1) {
    const parts = dateTimeParts(result, timeZone)
    const represented = Date.UTC(
      parts.year, parts.month - 1, parts.day,
      parts.hour, parts.minute, parts.second,
    )
    result += wallClock - represented
  }
  return new Date(result)
}

function dayBounds(dateKey: string, timeZone: string) {
  return {
    start: zonedMidnight(dateKey, timeZone),
    end: zonedMidnight(offsetDateKey(dateKey, 1), timeZone),
  }
}

function sleepKindForTime(timestamp: Date, timeZone: string) {
  const hour = dateTimeParts(timestamp, timeZone).hour
  return hour >= 19 || hour < 6 ? 'night' : 'nap'
}

function overlapsDay(event: EventRow, start: Date, end: Date, now: number) {
  const eventEnd = event.ended_at ? Date.parse(event.ended_at) : now
  return Date.parse(event.occurred_at) < end.getTime() && eventEnd > start.getTime()
}

function overlapMilliseconds(event: EventRow, start: Date, end: Date, now: number) {
  const overlapStart = Math.max(Date.parse(event.occurred_at), start.getTime())
  const overlapEnd = Math.min(
    event.ended_at ? Date.parse(event.ended_at) : now,
    end.getTime(),
  )
  return overlapStart < overlapEnd ? overlapEnd - overlapStart : 0
}

function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function detailsFor(type: EventRow['type'], event?: EventRow): Details {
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

  if (type === 'sleep') {
    return { kind: typeof details.kind === 'string' ? details.kind : 'nap' }
  }

  if (type === 'solid') {
    return {
      food_key: typeof details.food_key === 'string' ? details.food_key : PRELOADED_FOODS[0][0],
      food_name: typeof details.food_name === 'string' ? details.food_name : PRELOADED_FOODS[0][1],
      preparation: typeof details.preparation === 'string' ? details.preparation : 'puree',
      amount: typeof details.amount === 'string' ? details.amount : '',
      reaction: typeof details.reaction === 'string' ? details.reaction : '',
    }
  }

  return {
    kind: typeof details.kind === 'string' ? details.kind : 'wet',
    rash: typeof details.rash === 'boolean' ? details.rash : false,
  }
}

function describeEvent(event: EventRow) {
  if (event.type === 'sleep') {
    return `${sleepKind(event.details)} · ${formatTimerDuration(timerElapsedMs(event, Date.now()))}`
  }
  if (event.type === 'feeding' && event.timer_state === 'completed') {
    const totals = feedingSideTotalsMs(event, Date.now())
    const sides = (['left', 'right'] as const)
      .filter((side) => totals[side] > 0)
      .map((side) => `${side === 'left' ? 'Left' : 'Right'} ${formatTimerDuration(totals[side])}`)
    return sides.join(' · ')
  }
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

  if (event.type === 'solid') {
    const preparation = String(details.preparation || '').trim()
    const amount = String(details.amount || '').trim()
    return [details.food_name, preparation, amount].filter(Boolean).join(' · ')
  }

  return `${details.name} · ${details.dose} ${details.unit}`
}

function foodKey(name: string) {
  return name.trim().toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function solidDetails(event: EventRow) {
  return detailsFor('solid', event)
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

  async function signIn(event: SubmitEvent) {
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
  timeZone: string
  type: EventRow['type']
  lastEvent?: EventRow
  initialEvent?: EventRow
  medicationHistory?: EventRow[]
  solidHistory?: EventRow[]
  initialFeedMethod?: 'breast' | 'bottle'
  onClose: () => void
  onSave: (draft: EventDraft, eventId: string) => Promise<EventRow | null>
  onDelete?: (event: EventRow) => Promise<boolean>
}

function EventSheet({
  babyName,
  timeZone,
  type,
  lastEvent,
  initialEvent,
  medicationHistory = [],
  solidHistory = [],
  initialFeedMethod,
  onClose,
  onSave,
  onDelete,
}: EventSheetProps) {
  const [eventId] = useState(() => initialEvent?.id ?? crypto.randomUUID())
  const initialStart = initialEvent ? new Date(initialEvent.occurred_at) : new Date()
  const [draft, setDraft] = useState<EventDraft>({
    occurredAt: toLocalDateTimeInput(initialStart, timeZone),
    endedAt: toLocalDateTimeInput(
      initialEvent?.ended_at ? new Date(initialEvent.ended_at) : new Date(initialStart.getTime() + 60 * 60_000),
      timeZone,
    ),
    notes: initialEvent?.notes ?? '',
    details: type === 'sleep' && !initialEvent
      ? { kind: sleepKindForTime(initialStart, timeZone) }
      : type === 'feeding' && initialFeedMethod && !initialEvent
        ? { ...detailsFor(type, lastEvent), method: initialFeedMethod }
        : detailsFor(type, initialEvent ?? lastEvent),
  })
  const [bottleUnit, setBottleUnit] = useState<'mL' | 'oz'>('mL')
  const [sleepKindChanged, setSleepKindChanged] = useState(Boolean(initialEvent))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [failureMessage, setFailureMessage] = useState('Check your connection and try again.')
  const [medicationConfirmed, setMedicationConfirmed] = useState(false)
  const editing = Boolean(initialEvent)
  const rememberedFoods = Array.from(new Map(
    solidHistory.map((event) => {
      const details = solidDetails(event)
      return [String(details.food_key), String(details.food_name)] as const
    }),
  ))
  const foodOptions = [
    ...PRELOADED_FOODS,
    ...rememberedFoods.filter(([key]) => !PRELOADED_FOODS.some(([knownKey]) => knownKey === key)),
  ]
  const selectedFoodName = String(draft.details.food_name ?? '')
  const [customFoodSelected, setCustomFoodSelected] = useState(
    selectedFoodName !== ''
      && !foodOptions.some(([, name]) => name === selectedFoodName),
  )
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
      (type === 'sleep' && (
        !draft.endedAt
        || fromZonedDateTimeInput(draft.endedAt, timeZone).getTime()
          < fromZonedDateTimeInput(draft.occurredAt, timeZone).getTime()
      )) ||
      (type === 'medication' && !String(draft.details.name).trim()) ||
      (type === 'feeding' && draft.details.method === 'breast'
        && Number(draft.details.duration_min) <= 0) ||
      (type === 'feeding' && draft.details.method === 'bottle'
        && Number(draft.details.amount_ml) <= 0) ||
      (type === 'solid' && (
        !String(draft.details.food_name ?? '').trim()
        || !String(draft.details.food_key ?? '').trim()
        || !String(draft.details.amount ?? '').trim()
      ))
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
    type === 'feeding' ? 'feed'
      : type === 'diaper' ? 'diaper'
      : type === 'sleep' ? 'sleep'
      : type === 'solid' ? 'solid food'
      : 'medication'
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
            onChange={(event) => {
              const occurredAt = event.target.value
              setDraft((current) => ({
                ...current,
                occurredAt,
                details: type === 'sleep' && !sleepKindChanged
                  ? { ...current.details, kind: sleepKindForTime(fromZonedDateTimeInput(occurredAt, timeZone), timeZone) }
                  : current.details,
              }))
            }}
          />
        </label>

        {type === 'sleep' && (
          <>
            <label className="field">
              <span>Awake time</span>
              <input
                type="datetime-local"
                min={draft.occurredAt}
                value={draft.endedAt}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, endedAt: event.target.value }))
                }
              />
            </label>
            <fieldset className="choice-field">
              <legend>Sleep type</legend>
              <div className="segmented-control">
                {['nap', 'night'].map((kind) => (
                  <button
                    className={draft.details.kind === kind ? 'selected' : ''}
                    key={kind}
                    type="button"
                    onClick={() => {
                      setSleepKindChanged(true)
                      setDetail('kind', kind)
                    }}
                  >
                    {kind === 'nap' ? 'Nap' : 'Night'}
                  </button>
                ))}
              </div>
            </fieldset>
          </>
        )}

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
                  <span>Amount</span>
                  <div className="bottle-amount-row">
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      inputMode="decimal"
                      value={bottleUnit === 'mL'
                        ? Number(draft.details.amount_ml)
                        : Number((Number(draft.details.amount_ml) / 29.5735).toFixed(1))}
                      onChange={(event) => setDetail(
                        'amount_ml',
                        bottleUnit === 'mL'
                          ? Number(event.target.value)
                          : Number(event.target.value) * 29.5735,
                      )}
                    />
                    <select
                      value={bottleUnit}
                      aria-label="Bottle amount unit"
                      onChange={(event) => setBottleUnit(event.target.value === 'oz' ? 'oz' : 'mL')}
                    >
                      <option value="mL">mL</option>
                      <option value="oz">oz</option>
                    </select>
                  </div>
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

        {type === 'solid' && (
          <>
            <label className="field">
              <span>Food</span>
              <select
                value={customFoodSelected ? '__custom__' : String(draft.details.food_name)}
                onChange={(event) => {
                  if (event.target.value === '__custom__') {
                    setCustomFoodSelected(true)
                    if (!editing) {
                      setDraft((current) => ({
                        ...current,
                        details: { ...current.details, food_name: '', food_key: '' },
                      }))
                    }
                    return
                  }
                  const selected = foodOptions.find(([, name]) => name === event.target.value)
                  if (!selected) return
                  setCustomFoodSelected(false)
                  setDraft((current) => ({
                    ...current,
                    details: {
                      ...current.details,
                      food_key: selected[0],
                      food_name: selected[1],
                    },
                  }))
                }}
              >
                {foodOptions.map(([key, name]) => (
                  <option key={key} value={name}>{name}</option>
                ))}
                <option value="__custom__">Add another food...</option>
              </select>
            </label>
            {customFoodSelected && (
              <label className="field">
                <span>Food name</span>
                <input
                  type="text"
                  value={String(draft.details.food_name)}
                  onChange={(event) => {
                    const name = event.target.value
                    setDraft((current) => ({
                      ...current,
                      details: {
                        ...current.details,
                        food_name: name,
                        food_key: editing
                          ? String(current.details.food_key)
                          : foodKey(name),
                      },
                    }))
                  }}
                  required
                />
              </label>
            )}
            <label className="field">
              <span>Preparation</span>
              <select
                value={String(draft.details.preparation)}
                onChange={(event) => setDetail('preparation', event.target.value)}
              >
                <option value="puree">Puree</option>
                <option value="mashed">Mashed</option>
                <option value="finger food">Finger food</option>
                <option value="mixed with breast milk">Mixed with breast milk</option>
                <option value="mixed with formula">Mixed with formula</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="field">
              <span>Amount eaten</span>
              <input
                type="text"
                placeholder="For example, 2 tbsp or a few bites"
                value={String(draft.details.amount)}
                onChange={(event) => setDetail('amount', event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Reaction notes (optional)</span>
              <textarea
                rows={3}
                placeholder="No reaction, liked it, rash, fussiness..."
                value={String(draft.details.reaction)}
                onChange={(event) => setDetail('reaction', event.target.value)}
              />
            </label>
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

        {type !== 'solid' && (type !== 'diaper' || editing) && (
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

function SolidFoodHistory({
  events,
  onEdit,
}: {
  events: EventRow[]
  onEdit: (event: EventRow) => void
}) {
  const groups = new Map<string, EventRow[]>()
  for (const event of events) {
    const key = String(solidDetails(event).food_key)
    const group = groups.get(key) ?? []
    group.push(event)
    groups.set(key, group)
  }
  const foods = [...groups.values()].sort((left, right) => {
    const leftName = String(solidDetails(left[0]).food_name)
    const rightName = String(solidDetails(right[0]).food_name)
    return leftName.localeCompare(rightName)
  })

  return (
    <section className="solid-history-section" aria-labelledby="solid-history-heading">
      <div className="section-heading">
        <h2 id="solid-history-heading">Foods tried</h2>
        <span>{foods.length} {foods.length === 1 ? 'food' : 'foods'}</span>
      </div>
      {foods.length === 0 ? (
        <div className="timeline-empty">
          <p>No solid foods logged yet.</p>
          <span>Choose Solid to record the first one.</span>
        </div>
      ) : (
        <div className="solid-food-list">
          {foods.map((entries) => {
            const latestDetails = solidDetails(entries[0])
            const first = entries.reduce((earliest, event) => (
              Date.parse(event.occurred_at) < Date.parse(earliest.occurred_at) ? event : earliest
            ))
            return (
              <details className="solid-food-card" key={String(latestDetails.food_key)}>
                <summary>
                  <div>
                    <strong>{String(latestDetails.food_name)}</strong>
                    <span>First tried {new Intl.DateTimeFormat(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    }).format(new Date(first.occurred_at))}</span>
                  </div>
                  <span>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
                </summary>
                <ol>
                  {entries.map((event) => {
                    const details = solidDetails(event)
                    return (
                      <li key={event.id}>
                        <button type="button" onClick={() => onEdit(event)}>
                          <span>{new Intl.DateTimeFormat(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          }).format(new Date(event.occurred_at))}</span>
                          <strong>{String(details.preparation)} · {String(details.amount)}</strong>
                          {Boolean(details.reaction) && <em>{String(details.reaction)}</em>}
                          <small>Edit</small>
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </details>
            )
          })}
        </div>
      )}
    </section>
  )
}

function ProtectedApp({ session }: { session: Session }) {
  const [showPumping] = useState(() => pumpingEnabled && readPumpingPreference(session.user.id))
  const [babies, setBabies] = useState<Baby[]>([])
  const [selectedBabyId, setSelectedBabyId] = useState(
    localStorage.getItem('selected-baby-id') ?? '',
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [timeline, setTimeline] = useState<EventRow[]>([])
  const [memberNames, setMemberNames] = useState<Record<string, string>>({})
  const [latestEvents, setLatestEvents] = useState<Partial<Record<LogEventType, EventRow>>>({})
  const [latestBreastFeed, setLatestBreastFeed] = useState<EventRow | null>(null)
  const [medicationEvents, setMedicationEvents] = useState<EventRow[]>([])
  const [solidEvents, setSolidEvents] = useState<EventRow[]>([])
  const [sleepEvents, setSleepEvents] = useState<EventRow[]>([])
  const [latestCompletedSleep, setLatestCompletedSleep] = useState<EventRow | null>(null)
  const [activeSleep, setActiveSleep] = useState<EventRow | null>(null)
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [timelineError, setTimelineError] = useState('')
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const [openSheet, setOpenSheet] = useState<EventRow['type'] | null>(null)
  const [newFeedMethod, setNewFeedMethod] = useState<'breast' | 'bottle' | undefined>()
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null)
  const [deletedEvent, setDeletedEvent] = useState<EventRow | null>(null)
  const [undoError, setUndoError] = useState('')
  const [clockNow, setClockNow] = useState(Date.now())
  const [timerRefreshVersion, setTimerRefreshVersion] = useState(0)
  const refreshRequest = useRef(0)
  const householdTimeZone = babies.find((baby) => baby.id === selectedBabyId)?.time_zone ?? 'UTC'
  const selectedTimeZone = sleepTrackingEnabled
    ? householdTimeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone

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
        .select('*')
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
    const todayKey = dateKeyInTimeZone(Date.now(), selectedTimeZone)
    const bounds = dayBounds(todayKey, selectedTimeZone)
    const reportStart = dayBounds(offsetDateKey(todayKey, -6), selectedTimeZone).start
    const todayEventTypes: EventRow['type'][] = ['feeding', 'diaper', 'medication']
    if (!sleepTrackingEnabled) todayEventTypes.push('sleep')
    if (solidFoodsEnabled) todayEventTypes.push('solid')

    const readSolidHistory = async () => {
      if (!solidFoodsEnabled) return { data: [] as EventRow[], error: null }
      const pageSize = 500
      const rows: EventRow[] = []
      for (let offset = 0; ; offset += pageSize) {
        const result = await client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'solid')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + pageSize - 1)
        if (result.error) return { data: rows, error: result.error }
        rows.push(...(result.data ?? []))
        if ((result.data?.length ?? 0) < pageSize) return { data: rows, error: null }
      }
    }

    const [
      eventsResult,
      membersResult,
      feedingResult,
      breastFeedResult,
      diaperResult,
      medicationsResult,
      sleepRangeResult,
      activeSleepResult,
      latestSleepResult,
      solidFoodResult,
    ] = await Promise.all([
        client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .in('type', todayEventTypes)
          .is('deleted_at', null)
          .gte('occurred_at', bounds.start.toISOString())
          .lt('occurred_at', bounds.end.toISOString())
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
        sleepTimersEnabled ? client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'feeding')
          .eq('details->>method', 'breast')
          .or('timer_state.is.null,timer_state.eq.completed')
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .limit(1) : client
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
        sleepTrackingEnabled ? client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'sleep')
          .eq('timer_state', 'completed')
          .is('deleted_at', null)
          .gte('ended_at', reportStart.toISOString())
          .lt('occurred_at', bounds.end.toISOString())
          .order('occurred_at', { ascending: false }) : { data: [], error: null },
        sleepTrackingEnabled ? client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'sleep')
          .in('timer_state', ['running', 'paused'])
          .is('deleted_at', null)
          .order('occurred_at', { ascending: false })
          .limit(1) : { data: [], error: null },
        sleepTrackingEnabled ? client
          .from('events')
          .select('*')
          .eq('baby_id', selectedBabyId)
          .eq('type', 'sleep')
          .eq('timer_state', 'completed')
          .is('deleted_at', null)
          .order('ended_at', { ascending: false })
          .limit(1) : { data: [], error: null },
        readSolidHistory(),
    ])

    if (requestId !== refreshRequest.current) return

    const errors = [
      eventsResult.error,
      membersResult.error,
      feedingResult.error,
      breastFeedResult.error,
      diaperResult.error,
      medicationsResult.error,
      sleepRangeResult.error,
      activeSleepResult.error,
      latestSleepResult.error,
      solidFoodResult.error,
    ].filter(Boolean)

    if (!eventsResult.error && !sleepRangeResult.error && !activeSleepResult.error) {
      const sleepRows = sleepRangeResult.data ?? []
      const activeSleepRow = activeSleepResult.data?.[0]
      const todaySleep = sleepRows.filter((event) =>
        overlapsDay(event, bounds.start, bounds.end, Date.now()),
      )
      if (activeSleepRow && overlapsDay(activeSleepRow, bounds.start, bounds.end, Date.now())) {
        todaySleep.push(activeSleepRow)
      }
      setTimeline(
        [...(eventsResult.data ?? []), ...todaySleep].sort(
          (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
        ),
      )
    }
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

    const latest: Partial<Record<LogEventType, EventRow>> = {}
    if (!feedingResult.error && feedingResult.data?.[0]) latest.feeding = feedingResult.data[0]
    if (!diaperResult.error && diaperResult.data?.[0]) latest.diaper = diaperResult.data[0]
    if (!medicationsResult.error && latestMedicationRows[0]) {
      latest.medication = latestMedicationRows[0]
    }
    if (!solidFoodResult.error && solidFoodResult.data?.[0]) latest.solid = solidFoodResult.data[0]
    setLatestEvents(latest)
    setLatestBreastFeed(breastFeedResult.data?.[0] ?? null)
    if (!medicationsResult.error) setMedicationEvents(latestMedicationRows)
    if (!sleepRangeResult.error) setSleepEvents(sleepRangeResult.data ?? [])
    if (!activeSleepResult.error) setActiveSleep(activeSleepResult.data?.[0] ?? null)
    if (!latestSleepResult.error) setLatestCompletedSleep(latestSleepResult.data?.[0] ?? null)
    if (!solidFoodResult.error) setSolidEvents(solidFoodResult.data ?? [])

    if (errors.length > 0) {
      setTimelineError(errors[0]?.message ?? 'Refresh failed.')
    } else {
      setTimelineError('')
      setLastRefreshedAt(new Date())
    }
    setTimelineLoading(false)
  }, [selectedBabyId, selectedTimeZone])

  useEffect(() => {
    if (!selectedBabyId || !supabase) return
    const client = supabase
    let active = true
    const refreshSyncedActivity = () => {
      if (!active) return
      void refreshActivity()
      if (sleepTimersEnabled) setTimerRefreshVersion((version) => version + 1)
    }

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
        refreshSyncedActivity,
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') refreshSyncedActivity()
      })

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshSyncedActivity()
    }
    document.addEventListener('visibilitychange', refreshWhenVisible)
    window.addEventListener('online', refreshSyncedActivity)

    return () => {
      active = false
      refreshRequest.current += 1
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      window.removeEventListener('online', refreshSyncedActivity)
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
    setNewFeedMethod(undefined)
    setDeletedEvent(null)
    setUndoError('')
  }

  async function signOut() {
    await supabase?.auth.signOut()
  }

  const selectedBaby = babies.find((baby) => baby.id === selectedBabyId)
  const timelineEntries = timeline.filter((event) => (
    event.baby_id === selectedBabyId && event.timer_state !== 'running' && event.timer_state !== 'paused'
  ))
  const todayKey = dateKeyInTimeZone(clockNow, selectedTimeZone)
  const sleepReportEvents = activeSleep ? [...sleepEvents, activeSleep] : sleepEvents
  const sleepDays = Array.from({ length: 7 }, (_, index) => {
    const dateKey = offsetDateKey(todayKey, index - 6)
    const bounds = dayBounds(dateKey, selectedTimeZone)
    return {
      dateKey,
      minutes: Math.floor(sleepReportEvents.reduce(
        (total, event) => total + overlapMilliseconds(event, bounds.start, bounds.end, clockNow),
        0,
      ) / 60_000),
    }
  })
  const todaySleepMinutes = sleepDays[sleepDays.length - 1].minutes
  const awakeSinceSleepEnd = !activeSleep && latestCompletedSleep?.ended_at
    ? elapsedSince(latestCompletedSleep.ended_at, clockNow).replace(' ago', '')
    : null

  function updateTimeline(event: EventRow) {
    setTimeline((current) => {
      const remaining = current.filter((item) => item.id !== event.id)
      const now = Date.now()
      const bounds = dayBounds(dateKeyInTimeZone(now, selectedTimeZone), selectedTimeZone)
      const start = Date.parse(event.occurred_at)
      const inTimeline = event.type === 'sleep' && sleepTrackingEnabled
        ? overlapsDay(event, bounds.start, bounds.end, now)
        : start >= bounds.start.getTime() && start < bounds.end.getTime()
      if (event.deleted_at || !inTimeline) return remaining
      return [event, ...remaining].sort(
        (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
      )
    })
  }

  async function saveEvent(draft: EventDraft, eventId: string) {
    const eventType = openSheet
    if (!supabase || !selectedBaby || !eventType) return null

    const commonUpdate = {
      occurred_at: fromZonedDateTimeInput(draft.occurredAt, selectedTimeZone).toISOString(),
      ended_at: eventType === 'sleep'
        ? fromZonedDateTimeInput(draft.endedAt, selectedTimeZone).toISOString()
        : undefined,
      timer_state: eventType === 'sleep' ? 'completed' as const : undefined,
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

  function openNewEvent(type: EventRow['type'], feedMethod?: 'breast' | 'bottle') {
    setEditingEvent(null)
    setNewFeedMethod(feedMethod)
    setOpenSheet(type)
  }

  function editEvent(event: EventRow) {
    if (
      event.timer_state === 'running'
      || event.timer_state === 'paused'
      || (event.timer_state != null && event.type !== 'sleep')
      || (event.type === 'sleep' && !sleepTrackingEnabled)
    ) return
    setNewFeedMethod(undefined)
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
        <HeaderOptions onSignOut={signOut} />
      </header>

      {showPumping && (
        <Suspense fallback={<p className="muted" role="status">Loading pumping...</p>}>
          <Pumping key={session.user.id} parentId={session.user.id} />
        </Suspense>
      )}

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

            {sleepTimersEnabled && (
              <Suspense fallback={<p className="muted" role="status">Loading timers...</p>}>
                <ActiveTimers
                  key={`${session.user.id}:${selectedBaby.id}`}
                  babyId={selectedBaby.id}
                  timeZone={householdTimeZone}
                  refreshVersion={timerRefreshVersion}
                  lastBreastSide={latestBreastFeed ? lastBreastSide(latestBreastFeed) : null}
                  onTimerChanged={refreshActivity}
                />
              </Suspense>
            )}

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
                    Last breastfeed ended on the {lastBreastSide(latestBreastFeed) ?? 'unknown'} side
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
              {sleepTrackingEnabled && (
                <article className="summary-card sleep-summary">
                  <span>Sleep today</span>
                  <strong>{formatMinutes(todaySleepMinutes)}</strong>
                  {awakeSinceSleepEnd && <p>Awake for {awakeSinceSleepEnd}</p>}
                </article>
              )}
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

            <div
              className={`log-actions ${sleepTrackingEnabled ? 'five-actions' : ''}`}
              aria-label="Log an event"
            >
              <button className="feed-action" type="button" onClick={() => openNewEvent('feeding', 'breast')}>
                <span aria-hidden="true">+</span>
                {sleepTimersEnabled ? 'Manual feed' : 'Feed'}
              </button>
              {sleepTimersEnabled && (
                <button className="bottle-action" type="button" onClick={() => openNewEvent('feeding', 'bottle')}>
                  <span aria-hidden="true">+</span>
                  Bottle
                </button>
              )}
              <button className="diaper-action" type="button" onClick={() => openNewEvent('diaper')}>
                <span aria-hidden="true">+</span>
                Diaper
              </button>
              <button className="medication-action" type="button" onClick={() => openNewEvent('medication')}>
                <span aria-hidden="true">+</span>
                Medication
              </button>
              {sleepTrackingEnabled && (
                <button className="sleep-action" type="button" onClick={() => openNewEvent('sleep')}>
                  <span aria-hidden="true">+</span>
                  Log sleep
                </button>
              )}
              {solidFoodsEnabled && (
                <button className="solid-action" type="button" onClick={() => openNewEvent('solid')}>
                  <span aria-hidden="true">+</span>
                  Solid
                </button>
              )}
            </div>

            {sleepTrackingEnabled && <section className="sleep-chart-section" aria-labelledby="sleep-chart-heading">
              <div className="section-heading">
                <h2 id="sleep-chart-heading">Sleep this week</h2>
                <span>{selectedTimeZone}</span>
              </div>
              <div className="sleep-chart">
                {sleepDays.map((day) => {
                  const label = new Intl.DateTimeFormat(undefined, {
                    timeZone: selectedTimeZone,
                    weekday: 'short',
                  }).format(dayBounds(day.dateKey, selectedTimeZone).start)
                  const height = Math.min(100, (day.minutes / 24 / 60) * 100)
                  return (
                    <div className="sleep-chart-day" key={day.dateKey}>
                      <span>{formatMinutes(day.minutes)}</span>
                      <div className="sleep-chart-track" aria-hidden="true">
                        <i style={{ height: `${height}%` }} />
                      </div>
                      <strong>{label}</strong>
                    </div>
                  )
                })}
              </div>
            </section>}

            {solidFoodsEnabled && (
              <SolidFoodHistory events={solidEvents} onEdit={editEvent} />
            )}

            <section className="timeline-section" aria-labelledby="timeline-heading">
              <div className="section-heading">
                <h2 id="timeline-heading">Timeline</h2>
                <span>{timelineEntries.length} {timelineEntries.length === 1 ? 'event' : 'events'}</span>
              </div>
              {timelineLoading && <p className="muted" role="status">Loading today's events...</p>}
              {!timelineLoading && timelineError && (
                <p className="error" role="alert">{timelineError}</p>
              )}
              {!timelineLoading && !timelineError && timelineEntries.length === 0 && (
                <div className="timeline-empty">
                  <p>No events logged today.</p>
                  <span>Start with a button above.</span>
                </div>
              )}
              <ol className="timeline">
                {timelineEntries.map((event) => {
                  const editable = event.type === 'sleep'
                    ? sleepTrackingEnabled && event.timer_state === 'completed'
                    : event.timer_state == null
                  const content = (
                    <>
                      <div className="event-time">
                        {new Intl.DateTimeFormat(undefined, {
                          timeZone: selectedTimeZone,
                          hour: 'numeric',
                          minute: '2-digit',
                        }).format(new Date(event.occurred_at))}
                      </div>
                      <div className="event-content">
                        <strong>{eventLabels[event.type]}</strong>
                        <p>{describeEvent(event)}</p>
                        {event.notes && <p className="event-notes">{event.notes}</p>}
                        <span>
                          Logged by {event.logged_by === session.user.id ? 'you' : memberNames[event.logged_by] || 'Family member'}
                        </span>
                        {editable && <small>Edit</small>}
                      </div>
                    </>
                  )
                  return (
                    <li key={event.id} className={`timeline-event ${event.type}`}>
                      {editable ? (
                        <button type="button" className="timeline-entry" onClick={() => editEvent(event)}>
                          {content}
                        </button>
                      ) : <div className="timeline-entry">{content}</div>}
                    </li>
                  )
                })}
              </ol>
            </section>
          </>
        )}
      </section>

      {selectedBaby && openSheet && (
        <EventSheet
          key={openSheet}
          babyName={selectedBaby.name}
          timeZone={selectedTimeZone}
          type={openSheet}
          lastEvent={openSheet === 'sleep' ? undefined : latestEvents[openSheet]}
          initialEvent={editingEvent ?? undefined}
          medicationHistory={medicationEvents}
          initialFeedMethod={newFeedMethod}
          solidHistory={solidEvents}
          onClose={() => {
            setOpenSheet(null)
            setEditingEvent(null)
            setNewFeedMethod(undefined)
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

function HeaderOptions({ onSignOut }: { onSignOut: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null)
  const trigger = useRef<HTMLElement>(null)

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && menu.current && !menu.current.contains(event.target)) {
        menu.current.open = false
      }
    }

    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [])

  return (
    <details
      className="header-options"
      ref={menu}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault()
          event.currentTarget.open = false
          trigger.current?.focus()
        }
      }}
    >
      <summary ref={trigger} aria-label="More options">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </summary>
      <div className="header-options-panel">
        <ThemePicker />
        <Link className="text-button" to="/settings">Settings</Link>
        <button className="text-button" type="button" onClick={onSignOut}>Sign out</button>
      </div>
    </details>
  )
}

function ThemePicker() {
  const [preference, setPreference] = useState(document.documentElement.dataset.themePreference ?? 'system')
  const [storageFailed, setStorageFailed] = useState(false)

  function chooseTheme(value: string) {
    setPreference(value)
    document.documentElement.dataset.themePreference = value
    try {
      localStorage.setItem('theme-preference', value)
      setStorageFailed(false)
    } catch (error) {
      console.warn('Could not save the theme preference.', error)
      setStorageFailed(true)
    }
  }

  return (
    <div>
      <label className="theme-picker">
        Theme
        <select value={preference} onChange={(event) => chooseTheme(event.target.value)}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      {storageFailed && <p className="theme-notice error" role="status">Theme could not be saved.</p>}
    </div>
  )
}

function pumpingPreferenceKey(userId: string) {
  return `show-pumping:${userId}`
}

function readPumpingPreference(userId: string) {
  try {
    return localStorage.getItem(pumpingPreferenceKey(userId)) !== 'false'
  } catch (error) {
    console.warn('Could not read the Pumping visibility preference.', error)
    return true
  }
}

async function savePumpingPreference(userId: string, show: boolean) {
  localStorage.setItem(pumpingPreferenceKey(userId), String(show))
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function Settings({ userId }: { userId: string }) {
  const [showPumping, setShowPumping] = useState(() => pumpingEnabled && readPumpingPreference(userId))
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const saving = useRef(false)
  const mounted = useRef(true)
  const clearSaved = useRef<number | undefined>(undefined)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(clearSaved.current)
    }
  }, [])

  async function changePumpingVisibility(checked: boolean) {
    // The ref blocks a second click before React re-renders with the saving state.
    if (saving.current) return
    saving.current = true
    window.clearTimeout(clearSaved.current)
    setSaveState('saving')

    try {
      await savePumpingPreference(userId, checked)
      if (!mounted.current) return
      setShowPumping(checked)
      setSaveState('saved')
      clearSaved.current = window.setTimeout(() => setSaveState('idle'), 2500)
    } catch (error) {
      console.warn('Could not save the Pumping visibility preference.', error)
      if (mounted.current) setSaveState('error')
    } finally {
      saving.current = false
    }
  }

  const isSaving = saveState === 'saving'

  return (
    <main className="app-shell">
      <header className="app-header">
        <Link className="text-button" to="/">Back to dashboard</Link>
      </header>
      <h1>Settings</h1>
      <section className="summary-card settings-card" aria-label="Dashboard visibility">
        <label className="check-field">
          <input
            type="checkbox"
            checked={showPumping}
            disabled={!pumpingEnabled}
            aria-disabled={isSaving || undefined}
            aria-describedby="pumping-setting-description pumping-setting-status"
            onChange={(event) => {
              if (!isSaving) void changePumpingVisibility(event.target.checked)
            }}
          />
          Show Pumping
        </label>
        <p id="pumping-setting-description" className="muted">
          {pumpingEnabled
            ? 'Hiding Pumping does not stop timers or delete records.'
            : 'Pumping is not available in this app deployment.'}
        </p>
        <p id="pumping-setting-status" className="settings-status" role="status">
          {saveState === 'saving' && 'Saving…'}
          {saveState === 'saved' && '✓ Saved'}
        </p>
        {saveState === 'error' && (
          <p className="error" role="alert">
            Couldn't save. Your browser may be blocking storage for this site.
          </p>
        )}
      </section>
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
        element={session ? <ProtectedApp key={session.user.id} session={session} /> : <Navigate to="/login" replace />}
      />
      <Route
        path="/settings"
        element={session ? <Settings key={session.user.id} userId={session.user.id} /> : <Navigate to="/login" replace />}
      />
      <Route path="*" element={<Navigate to={session ? '/' : '/login'} replace />} />
    </Routes>
  )
}
