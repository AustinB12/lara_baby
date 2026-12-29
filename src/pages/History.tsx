import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { EventList, EventListSkeleton } from '../EventList'
import type { EventListContext } from '../EventList'
import { dayBounds, formatMinutes, offsetDateKey } from '../lib/dates'
import type { EventRow } from '../lib/events'
import { eventLabels, overlapMilliseconds } from '../lib/events'
import { sleepTrackingEnabled, solidFoodsEnabled } from '../lib/features'
import { supabase } from '../lib/supabase'
import { Button } from '../ui/Button'
import { ChevronIcon } from '../ui/icons'
import { SectionHeading } from '../ui/SectionHeading'

interface HistoryProps extends EventListContext {
  babyId: string
  avatarPaths: Record<string, string>
  /** Today's events, which the app already keeps live. */
  todayEvents: EventRow[]
  todayLoading: boolean
  todayError: string
  /** Changes after each refresh so an open past day reloads too. */
  refreshKey: number
}

async function readDay(babyId: string, dayKey: string, timeZone: string) {
  if (!supabase) return { events: [] as EventRow[], error: '' }
  const { start, end } = dayBounds(dayKey, timeZone)
  const types: EventRow['type'][] = ['feeding', 'diaper', 'medication']
  if (!sleepTrackingEnabled) types.push('sleep')
  if (solidFoodsEnabled) types.push('solid')

  const day = () => supabase!.from('events').select('*').eq('baby_id', babyId).is('deleted_at', null)
    .lt('occurred_at', end.toISOString())
  const [events, sleep] = await Promise.all([
    day().in('type', types).gte('occurred_at', start.toISOString()),
    // Sleep counts on every day it overlaps, not only the day it started.
    sleepTrackingEnabled
      ? day().eq('type', 'sleep').eq('timer_state', 'completed').gt('ended_at', start.toISOString())
      : { data: [], error: null },
  ])
  const error = events.error ?? sleep.error
  return {
    events: [...(events.data ?? []), ...(sleep.data ?? [])]
      .filter((event) => event.timer_state !== 'running' && event.timer_state !== 'paused')
      .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)),
    error: error?.message ?? '',
  }
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** A one-line recap, such as "3 feeds · 2 diapers · 6h 5m sleep". */
function summarizeDay(events: EventRow[], dayKey: string, timeZone: string) {
  const count = (type: EventRow['type']) => events.filter((event) => event.type === type).length
  const { start, end } = dayBounds(dayKey, timeZone)
  // Only the part of each sleep inside this day, so an overnight sleep is not counted twice.
  const sleepMinutes = Math.floor(events.reduce((total, event) => (
    event.type === 'sleep' && event.ended_at
      ? total + overlapMilliseconds(event, start, end, end.getTime())
      : total
  ), 0) / 60_000)
  return [
    count('feeding') && plural(count('feeding'), 'feed'),
    count('diaper') && plural(count('diaper'), 'diaper'),
    count('sleep') && (sleepMinutes > 0 ? `${formatMinutes(sleepMinutes)} sleep` : plural(count('sleep'), 'sleep')),
    count('medication') && plural(count('medication'), 'medication'),
    count('solid') && plural(count('solid'), 'solid food'),
  ].filter(Boolean).join(' · ')
}

export function History({
  babyId, avatarPaths, todayEvents, todayLoading, todayError, refreshKey, ...listContext
}: HistoryProps) {
  const { timeZone, todayKey, memberNames } = listContext
  const previousDayButton = useRef<HTMLButtonElement>(null)
  const typeSelect = useRef<HTMLSelectElement>(null)
  // Null means today, so the page follows midnight instead of getting stuck on a date.
  const [pastDay, setPastDay] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [past, setPast] = useState<{ key: string; events: EventRow[]; error: string } | null>(null)
  const [signedAvatars, setSignedAvatars] = useState<{ key: string; urls: Record<string, string> } | null>(null)
  const [eventType, setEventType] = useState<EventRow['type'] | ''>('')
  const [caregiver, setCaregiver] = useState('')
  const dayKey = pastDay ?? todayKey
  const isToday = dayKey >= todayKey
  const requestKey = `${babyId}:${dayKey}:${timeZone}`

  useEffect(() => {
    if (isToday) return
    let active = true
    void readDay(babyId, dayKey, timeZone).then((result) => {
      if (active) setPast({ key: requestKey, ...result })
    })
    return () => {
      active = false
    }
  }, [babyId, dayKey, isToday, refreshKey, requestKey, retry, timeZone])

  function chooseDay(next: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return
    setPastDay(next >= todayKey ? null : next)
  }

  const loaded = past?.key === requestKey ? past : null
  const loading = isToday ? todayLoading : !loaded
  const error = isToday ? todayError : loaded?.error ?? ''
  const allEvents = isToday ? todayEvents : loaded?.events ?? []
  const caregiverNames = new Map(
    [...Object.keys(memberNames), ...allEvents.map((event) => event.logged_by)]
      .map((id) => [id, memberNames[id] || 'Family member']),
  )
  // With one caregiver there is nothing to choose between, so the filter is hidden and ignored.
  const showCaregivers = caregiverNames.size > 1
  const activeCaregiver = showCaregivers && caregiverNames.has(caregiver) ? caregiver : ''
  const filtered = Boolean(eventType || activeCaregiver)
  // Each filter's counts respect the other filter, so they match what choosing that option shows.
  const fromCaregiver = allEvents.filter((event) => !activeCaregiver || event.logged_by === activeCaregiver)
  const ofType = allEvents.filter((event) => !eventType || event.type === eventType)
  const events = fromCaregiver.filter((event) => !eventType || event.type === eventType)
  const authorIds = new Set(events.map((event) => event.logged_by))
  const pathsKey = [...authorIds].map((id) => avatarPaths[id]).filter(Boolean).sort().join(',')

  function clearFilters(event: MouseEvent<HTMLButtonElement>) {
    setEventType('')
    setCaregiver('')
    // The button disappears, so keyboard users would otherwise lose their place.
    if (event.detail === 0) typeSelect.current?.focus()
  }

  useEffect(() => {
    if (!pathsKey || !supabase) return
    let active = true
    void supabase.storage.from('avatars').createSignedUrls(pathsKey.split(','), 300)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.warn('Could not load History avatars.', error.message)
          return
        }
        const urls: Record<string, string> = {}
        for (const { path, signedUrl, error: signingError } of data) {
          if (signingError) console.warn('Could not load a History avatar.', signingError)
          else if (path && signedUrl) urls[path] = signedUrl
        }
        setSignedAvatars({ key: pathsKey, urls })
      }).catch((cause) => {
        if (active) console.warn('Could not load History avatars.', cause)
      })
    return () => { active = false }
  }, [pathsKey])

  const authorAvatars: Record<string, string> = {}
  if (signedAvatars?.key === pathsKey) {
    for (const id of authorIds) {
      const url = signedAvatars.urls[avatarPaths[id]]
      if (url) authorAvatars[id] = url
    }
  }
  const title = isToday
    ? 'Today'
    : dayKey === offsetDateKey(todayKey, -1)
      ? 'Yesterday'
      : new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
          .format(new Date(dayKey))
  const countText = loading || error
    ? ''
    : filtered && allEvents.length > 0
      ? `${events.length} of ${allEvents.length} events`
      : plural(events.length, 'event')
  const optionLabel = (label: string, count: number) => (loading ? label : `${label} (${count})`)

  return (
    <section className="page-narrow history" aria-labelledby="history-heading">
      <h2 className="sr-only">History</h2>
      <div className="day-picker">
        <Button
          ref={previousDayButton}
          variant="secondary"
          aria-label="Previous day"
          onClick={() => chooseDay(offsetDateKey(dayKey, -1))}
        >
          <ChevronIcon direction="left" />
        </Button>
        <input
          type="date"
          aria-label="Day"
          value={dayKey}
          max={todayKey}
          onChange={(event) => chooseDay(event.target.value)}
        />
        <Button
          variant="secondary"
          aria-label="Next day"
          disabled={isToday}
          onClick={() => chooseDay(offsetDateKey(dayKey, 1))}
        >
          <ChevronIcon direction="right" />
        </Button>
        {!isToday && (
          <Button
            variant="secondary"
            className="day-picker-today"
            onClick={() => {
              setPastDay(null)
              // This button disappears on today, so hand focus to its neighbour.
              previousDayButton.current?.focus()
            }}
          >
            Today
          </Button>
        )}
      </div>

      <div className="history-filters">
        <select
          ref={typeSelect}
          aria-label="Event type"
          data-active={eventType ? '' : undefined}
          value={eventType}
          onChange={(event) => setEventType(event.target.value as EventRow['type'] | '')}
        >
          <option value="">All event types</option>
          {(Object.keys(eventLabels) as EventRow['type'][])
            .filter((type) => type !== 'solid' || solidFoodsEnabled)
            .map((type) => (
              <option key={type} value={type}>
                {optionLabel(eventLabels[type], fromCaregiver.filter((event) => event.type === type).length)}
              </option>
            ))}
        </select>
        {showCaregivers && (
          <select
            aria-label="Logged by"
            data-active={activeCaregiver ? '' : undefined}
            value={activeCaregiver}
            onChange={(event) => setCaregiver(event.target.value)}
          >
            <option value="">All caregivers</option>
            {[...caregiverNames].sort(([, left], [, right]) => left.localeCompare(right)).map(([id, name]) => (
              <option key={id} value={id}>
                {optionLabel(name, ofType.filter((event) => event.logged_by === id).length)}
              </option>
            ))}
          </select>
        )}
      </div>

      <SectionHeading
        id="history-heading"
        title={title}
        detail={(
          <>
            {/* Always present, so screen readers announce the count when a filter changes it. */}
            <span role="status">{countText}</span>
            {filtered && <Button variant="text" aria-label="Clear filters" onClick={clearFilters}>Clear</Button>}
          </>
        )}
      />
      <p className="history-summary">{loading ? '' : summarizeDay(events, dayKey, timeZone)}</p>
      {loading && <EventListSkeleton />}
      {!loading && error && (
        <p className="error" role="alert">
          Could not load this day: {error}{' '}
          {!isToday && <Button variant="text" onClick={() => setRetry(retry + 1)}>Retry</Button>}
        </p>
      )}
      {!loading && !error && events.length === 0 && (
        <div className="timeline-empty">
          {allEvents.length > 0 ? (
            <>
              <p>No events match these filters.</p>
              <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>
            </>
          ) : (
            <>
              <p>{isToday ? 'No events logged today.' : 'No events logged on this day.'}</p>
              {isToday && <span>Add one from the Activity tab.</span>}
            </>
          )}
        </div>
      )}
      {!loading && <EventList {...listContext} events={events} dayKey={dayKey} authorAvatars={authorAvatars} />}
    </section>
  )
}
