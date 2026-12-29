import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useLocation } from 'react-router-dom'
import { EventListSkeleton } from '../EventList'
import { EventSheet } from '../EventSheet'
import type { EventDraft } from '../EventSheet'
import { HeaderOptions } from '../components/HeaderOptions'
import { dateKeyInTimeZone, dayBounds, fromZonedDateTimeInput, offsetDateKey } from '../lib/dates'
import { medicationKey, overlapMilliseconds, overlapsDay } from '../lib/events'
import type { EventRow } from '../lib/events'
import { sleepTimersEnabled, sleepTrackingEnabled, solidFoodsEnabled } from '../lib/features'
import { readActivityVisibility } from '../lib/preferences'
import { supabase } from '../lib/supabase'
import type { Database } from '../types/database'
import { Button } from '../ui/Button'
import { Activity, ActivitySkeleton } from './Activity'
import { Family } from './Family'
import { History } from './History'
import { Trends } from './Trends'

type Baby = Database['public']['Tables']['babies']['Row']
type LogEventType = Exclude<EventRow['type'], 'sleep'>
type EventInsert = Database['public']['Tables']['events']['Insert']
type EventUpdate = Database['public']['Tables']['events']['Update']

export const TABS = { '/': 'activity', '/history': 'history', '/trends': 'trends', '/family': 'family' } as const

export function Dashboard({ session }: { session: Session }) {
  const { pathname } = useLocation()
  const tab = TABS[pathname.replace(/(?!^)\/+$/, '') as keyof typeof TABS] ?? 'activity'
  useLayoutEffect(() => {
    // Not returned: newer browsers give back a promise, which React would call as a cleanup.
    window.scrollTo(0, 0)
  }, [tab])
  const [visibleCards] = useState(() => readActivityVisibility(session.user.id))
  const [babies, setBabies] = useState<Baby[]>([])
  const [selectedBabyId, setSelectedBabyId] = useState(
    localStorage.getItem('selected-baby-id') ?? '',
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [timeline, setTimeline] = useState<EventRow[]>([])
  const [{ memberNames, avatarPaths }, setMembers] = useState<{
    memberNames: Record<string, string>
    avatarPaths: Record<string, string>
  }>({ memberNames: {}, avatarPaths: {} })
  const [latestEvents, setLatestEvents] = useState<Partial<Record<LogEventType, EventRow>>>({})
  const [latestBreastFeed, setLatestBreastFeed] = useState<EventRow | null>(null)
  const [medicationEvents, setMedicationEvents] = useState<EventRow[]>([])
  const [solidEvents, setSolidEvents] = useState<EventRow[]>([])
  const [sleepEvents, setSleepEvents] = useState<EventRow[]>([])
  const [latestCompletedSleep, setLatestCompletedSleep] = useState<EventRow | null>(null)
  const [activeSleep, setActiveSleep] = useState<EventRow | null>(null)
  const [loadedBabyId, setLoadedBabyId] = useState('')
  const [refreshCount, setRefreshCount] = useState(0)
  const [timelineError, setTimelineError] = useState('')
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const [openSheet, setOpenSheet] = useState<EventRow['type'] | null>(null)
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
          .select('user_id, profiles(display_name, avatar_path)')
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
      const memberNames: Record<string, string> = {}
      const avatarPaths: Record<string, string> = {}
      for (const { user_id, profiles } of membersResult.data ?? []) {
        memberNames[user_id] = profiles?.display_name ?? 'Family member'
        if (profiles?.avatar_path) avatarPaths[user_id] = profiles.avatar_path
      }
      setMembers({ memberNames, avatarPaths })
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
    setLoadedBabyId(selectedBabyId)
    setRefreshCount((count) => count + 1)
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
    // Never show one baby's records under another's name, even if the next refresh fails.
    setLoadedBabyId('')
    setTimeline([])
    setMembers({ memberNames: {}, avatarPaths: {} })
    setLatestEvents({})
    setLatestBreastFeed(null)
    setMedicationEvents([])
    setSolidEvents([])
    setSleepEvents([])
    setLatestCompletedSleep(null)
    setActiveSleep(null)
    setOpenSheet(null)
    setEditingEvent(null)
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

  function openNewEvent(type: EventRow['type']) {
    setEditingEvent(null)
    setOpenSheet(type)
  }

  function editEvent(event: EventRow) {
    if (
      event.timer_state === 'running'
      || event.timer_state === 'paused'
      || (event.timer_state != null && event.type !== 'sleep')
      || (event.type === 'sleep' && !sleepTrackingEnabled)
    ) return
    setEditingEvent(event)
    setOpenSheet(event.type)
  }

  const activityLoaded = loadedBabyId === selectedBabyId
  // Without sleep reports, the only sleep data loaded is today's timeline.
  const runningSleep = activeSleep ?? timeline.find((event) => (
    event.type === 'sleep' && (event.timer_state === 'running' || event.timer_state === 'paused')
  )) ?? null
  const lastSleep = latestCompletedSleep ?? timelineEntries.find((event) => event.type === 'sleep')
  const listContext = {
    timeZone: selectedTimeZone,
    todayKey,
    userId: session.user.id,
    memberNames,
    onEdit: editEvent,
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="app-title">
          <p className="eyebrow">Lara Baby</p>
          {loading && <i className="skeleton skeleton-heading" aria-hidden="true" />}
          {!loading && selectedBaby && (
            <>
              <div className="app-name-row">
                <h1>{selectedBaby.name}</h1>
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
              <div className={`refresh-status ${timelineError ? 'stale' : ''}`}>
                {timelineError ? (
                  <>
                    <span>Update failed — showing stale data.</span>
                    <Button variant="text" onClick={() => void refreshActivity()}>Retry</Button>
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
            </>
          )}
        </div>
        <HeaderOptions onSignOut={signOut} />
      </header>

      <div className="page">
        {loading && (tab === 'activity' ? <ActivitySkeleton visibleCards={visibleCards} /> : <EventListSkeleton />)}
        {!loading && error && <p className="error" role="alert">{error}</p>}
        {!loading && !error && babies.length === 0 && (
          <div className="empty-state">
            <h1>No baby assigned</h1>
            <p className="muted">This account is not linked to a baby yet.</p>
          </div>
        )}
        {/* Hidden rather than unmounted, so timers and unsaved amounts survive switching tabs. */}
        {!loading && (
          <div hidden={tab !== 'activity'}>
            <Activity
              {...listContext}
              babyId={selectedBaby?.id ?? null}
              householdTimeZone={householdTimeZone}
              nightSleepStart={selectedBaby?.night_sleep_start ?? 19}
              nightSleepEnd={selectedBaby?.night_sleep_end ?? 6}
              now={clockNow}
              loading={!activityLoaded}
              failed={Boolean(timelineError)}
              visibleCards={visibleCards}
              todayEvents={timelineEntries}
              latest={{ ...latestEvents, sleep: lastSleep }}
              latestBreastFeed={latestBreastFeed}
              activeSleep={runningSleep}
              todaySleepMinutes={todaySleepMinutes}
              medications={medicationEvents}
              timerRefreshVersion={timerRefreshVersion}
              onTimerChanged={refreshActivity}
              onAdd={openNewEvent}
            />
          </div>
        )}
        {!loading && selectedBaby && tab === 'history' && (
          <History
            key={selectedBaby.id}
            {...listContext}
            babyId={selectedBaby.id}
            avatarPaths={avatarPaths}
            todayEvents={timelineEntries}
            todayLoading={!activityLoaded}
            todayError={timelineError}
            refreshKey={refreshCount}
          />
        )}
        {!loading && selectedBaby && tab === 'trends' && (
          activityLoaded
            ? <Trends
                babyId={selectedBaby.id}
                sleepDays={sleepDays}
                solidEvents={solidEvents}
                timeZone={selectedTimeZone}
                todayKey={todayKey}
                hasBreastfed={Boolean(latestBreastFeed)}
                refreshKey={refreshCount}
                onEdit={editEvent}
              />
            : <EventListSkeleton />
        )}
        {!loading && selectedBaby && tab === 'family' && (
          <Family
            babies={babies}
            selectedBaby={selectedBaby}
            memberNames={memberNames}
            avatarPaths={avatarPaths}
            membersLoading={!activityLoaded}
            userId={session.user.id}
            todayKey={todayKey}
          />
        )}
      </div>

      {selectedBaby && openSheet && (
        <EventSheet
          key={openSheet}
          babyId={selectedBaby.id}
          babyName={selectedBaby.name}
          timeZone={selectedTimeZone}
          nightSleepStart={selectedBaby.night_sleep_start}
          nightSleepEnd={selectedBaby.night_sleep_end}
          type={openSheet}
          lastEvent={openSheet === 'sleep' ? undefined : latestEvents[openSheet]}
          initialEvent={editingEvent ?? undefined}
          medicationHistory={medicationEvents}
          solidHistory={solidEvents}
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

