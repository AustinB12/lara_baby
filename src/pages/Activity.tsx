import { lazy, Suspense } from 'react'
import { EventList } from '../EventList'
import type { EventListContext } from '../EventList'
import { elapsedSince, formatMinutes } from '../lib/dates'
import { describeEvent, detailsFor, medicationKey, solidDetails } from '../lib/events'
import type { EventRow } from '../lib/events'
import { pumpingEnabled, sleepTimersEnabled, sleepTrackingEnabled, solidFoodsEnabled } from '../lib/features'
import { lastBreastSide, timerElapsedMs } from '../lib/timers'
import { ActivityCard } from '../ui/ActivityCard'
import { Card } from '../ui/Card'
import { formatVolumeMl } from '../lib/preferences'
import type { ActivityVisibility } from '../lib/preferences'

const ActiveTimers = lazy(() => import('../ActiveTimers'))
const Pumping = lazy(() => import('../Pumping'))
const RECENT_MEDICATION_MS = 48 * 60 * 60 * 1000

interface ActivityProps extends EventListContext {
  /** Null when the account has no baby; the parent's own Pumping card still shows. */
  babyId: string | null
  householdTimeZone: string
  nightSleepStart: number
  nightSleepEnd: number
  now: number
  loading: boolean
  failed: boolean
  visibleCards: ActivityVisibility
  todayEvents: EventRow[]
  latest: Partial<Record<EventRow['type'], EventRow>>
  latestBreastFeed: EventRow | null
  activeSleep: EventRow | null
  todaySleepMinutes: number
  medications: EventRow[]
  timerRefreshVersion: number
  onTimerChanged: () => void
  onAdd: (type: EventRow['type']) => void
}

export function Activity({
  babyId, householdTimeZone, nightSleepStart, nightSleepEnd, now, loading, failed, visibleCards, todayEvents, latest, latestBreastFeed,
  activeSleep, todaySleepMinutes, medications, timerRefreshVersion, onTimerChanged, onAdd, ...listContext
}: ActivityProps) {
  const { userId, memberNames, timeZone, todayKey } = listContext
  const since = (timestamp: string) => elapsedSince(timestamp, now)
  // A failed first load must not claim that nothing was ever logged.
  const empty = (text: string) => ({ title: failed ? 'Not available' : text })

  function todayList(type: EventRow['type']) {
    const events = todayEvents.filter((event) => event.type === type)
    return events.length > 0
      ? <EventList {...listContext} events={events} dayKey={todayKey} />
      : <p className="muted">Nothing logged today.</p>
  }

  function timers(type: 'sleep' | 'feeding') {
    if (!babyId || !sleepTimersEnabled) return null
    return (
      <Suspense fallback={<p className="muted" role="status">Loading timers...</p>}>
        <ActiveTimers
          key={`${userId}:${babyId}`}
          type={type}
          babyId={babyId}
          timeZone={householdTimeZone}
          nightSleepStart={nightSleepStart}
          nightSleepEnd={nightSleepEnd}
          refreshVersion={timerRefreshVersion}
          lastBreastSide={latestBreastFeed ? lastBreastSide(latestBreastFeed) : null}
          onTimerChanged={onTimerChanged}
        />
      </Suspense>
    )
  }

  const feed = latest.feeding
  const feedRunning = feed?.timer_state === 'running' || feed?.timer_state === 'paused'
  const feedDetails = feed && detailsFor('feeding', feed)
  const feedValue = !feed || !feedDetails || feedRunning
    ? null
    : feed.timer_state === 'completed'
      ? { amount: Math.max(1, Math.round(timerElapsedMs(feed, now) / 60_000)), unit: 'min' }
      : feedDetails.method === 'bottle'
        ? formatVolumeMl(Number(feedDetails.amount_ml))
        : { amount: feedDetails.duration_min, unit: 'min' }
  const breastSide = latestBreastFeed && lastBreastSide(latestBreastFeed)

  const diaperCount = todayEvents.filter((event) => event.type === 'diaper').length
  const recentMedications = medications.filter(
    (event) => now - Date.parse(event.occurred_at) < RECENT_MEDICATION_MS,
  )
  const lastWake = latest.sleep?.ended_at

  return (
    <div className="activity-cards">
      {babyId && sleepTimersEnabled && visibleCards.sleep && (
        <ActivityCard
          type="sleep"
          title="Sleep"
          loading={loading}
          status={activeSleep
            ? {
                title: 'Asleep',
                detail: `Since ${new Intl.DateTimeFormat(undefined, {
                  timeZone,
                  hour: 'numeric',
                  minute: '2-digit',
                }).format(new Date(activeSleep.occurred_at))}`,
              }
            : lastWake
              ? { title: 'Woke up', detail: since(lastWake) }
              : empty('No sleep yet')}
          value={sleepTrackingEnabled && todaySleepMinutes > 0
            ? { amount: formatMinutes(todaySleepMinutes), unit: 'today' }
            : null}
          add={sleepTrackingEnabled ? { label: 'Log sleep', onClick: () => onAdd('sleep') } : undefined}
          more={{ label: 'sleep', content: todayList('sleep') }}
        >
          {timers('sleep')}
        </ActivityCard>
      )}

      {babyId && visibleCards.feeding && (
        <ActivityCard
          type="feeding"
          title="Feed"
          loading={loading}
          status={feed
            ? feedRunning
              ? { title: 'Feeding now', detail: `Started ${since(feed.occurred_at).toLowerCase()}` }
              : {
                  title: 'Last feeding',
                  detail: feedDetails?.method === 'bottle'
                    ? `${since(feed.occurred_at)} · ${feedDetails.milk}`
                    : since(feed.occurred_at),
                }
            : empty('No feeds yet')}
          value={feedValue}
          add={{ label: 'Log a feed', onClick: () => onAdd('feeding') }}
          more={{ label: 'feeds', content: todayList('feeding') }}
        >
          {/* With timers on, the breastfeeding control already shows the last side. */}
          {sleepTimersEnabled
            ? timers('feeding')
            : breastSide && <p className="muted">Last breastfeed ended on the {breastSide} side</p>}
        </ActivityCard>
      )}

      {/* Keyed by parent, not baby, so switching babies never restarts the parent's timers. */}
      {visibleCards.pumping && pumpingEnabled && (
        <Suspense fallback={<Card className="activity-card-fallback" role="status">Loading pumping...</Card>}>
          <Pumping key={userId} parentId={userId} now={now} />
        </Suspense>
      )}

      {babyId && visibleCards.diaper && (
        <ActivityCard
          type="diaper"
          title="Diaper"
          loading={loading}
          status={latest.diaper
            ? { title: 'Last diaper', detail: `${since(latest.diaper.occurred_at)} · ${describeEvent(latest.diaper)}` }
            : empty('No diapers yet')}
          value={diaperCount > 0 ? { amount: diaperCount, unit: 'today' } : null}
          add={{ label: 'Log diaper', onClick: () => onAdd('diaper') }}
          more={{ label: 'diapers', content: todayList('diaper') }}
        />
      )}

      {babyId && visibleCards.medication && (
        <ActivityCard
          type="medication"
          title="Medication"
          loading={loading}
          status={medications[0]
            ? {
                title: 'No recent doses',
                detail: `${String(detailsFor('medication', medications[0]).name)}, ${since(medications[0].occurred_at)}`,
              }
            : empty('No doses yet')}
          // Every medicine from the last two days, so one never hides when another was last given.
          summary={recentMedications.length > 0 ? (
            <ul className="medication-doses" aria-label="Doses in the last 48 hours">
              {recentMedications.map((event) => {
                const details = detailsFor('medication', event)
                return (
                  <li key={medicationKey(event)}>
                    <strong>{String(details.name)}</strong>
                    <p>
                      {since(event.occurred_at)} · {details.dose} {details.unit} ·{' '}
                      {event.logged_by === userId ? 'you' : memberNames[event.logged_by] || 'Family member'}
                    </p>
                  </li>
                )
              })}
            </ul>
          ) : undefined}
          add={{ label: 'Log medication', onClick: () => onAdd('medication') }}
          more={{ label: 'medication', content: todayList('medication') }}
        />
      )}

      {babyId && solidFoodsEnabled && visibleCards.solid && (
        <ActivityCard
          type="solid"
          title="Solids"
          loading={loading}
          status={latest.solid
            ? {
                title: String(solidDetails(latest.solid).food_name),
                detail: [since(latest.solid.occurred_at), solidDetails(latest.solid).amount].filter(Boolean).join(' · '),
              }
            : empty('No solids yet')}
          add={{ label: 'Log solid food', onClick: () => onAdd('solid') }}
          more={{ label: 'solids', content: todayList('solid') }}
        />
      )}
    </div>
  )
}

export function ActivitySkeleton({ visibleCards }: { visibleCards: ActivityVisibility }) {
  const count = Number(visibleCards.feeding)
    + Number(visibleCards.diaper)
    + Number(visibleCards.medication)
    + Number(sleepTimersEnabled && visibleCards.sleep)
    + Number(visibleCards.pumping && pumpingEnabled)
    + Number(solidFoodsEnabled && visibleCards.solid)
  return (
    <div role="status">
      <span className="sr-only">Loading baby...</span>
      <div className="activity-cards" aria-hidden="true">
        {Array.from({ length: count }, (_, card) => <i key={card} className="skeleton skeleton-card" />)}
      </div>
    </div>
  )
}
