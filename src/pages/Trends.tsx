import { useEffect, useState } from 'react'
import { WeekChart, WeekChartSkeleton } from '../components/WeekChart'
import type { WeekChartDay } from '../components/WeekChart'
import {
  dateKeyInTimeZone, dayBounds, formatCompactMinutes, formatMinutes, timeZoneLabel,
} from '../lib/dates'
import { solidDetails } from '../lib/events'
import type { EventRow } from '../lib/events'
import { sleepTrackingEnabled, solidFoodsEnabled } from '../lib/features'
import { supabase } from '../lib/supabase'
import { Button } from '../ui/Button'
import { SectionHeading } from '../ui/SectionHeading'

const PAGE_SIZE = 500

type ReadSeries = (babyId: string, dayKeys: string[], timeZone: string) => Promise<WeekChartDay[]>

async function readAllPages(
  page: (from: number, to: number) => PromiseLike<{
    data: EventRow[] | null
    error: { message: string } | null
  }>,
) {
  const rows: EventRow[] = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await page(offset, offset + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < PAGE_SIZE) return rows
  }
}

function rangeBounds(dayKeys: string[], timeZone: string) {
  return {
    start: dayBounds(dayKeys[0], timeZone).start.toISOString(),
    end: dayBounds(dayKeys[dayKeys.length - 1], timeZone).end.toISOString(),
  }
}

const readDiaperDays: ReadSeries = async (babyId, dayKeys, timeZone) => {
  const counts = new Map(dayKeys.map((dateKey) => [dateKey, 0]))
  const client = supabase
  if (client) {
    const { start, end } = rangeBounds(dayKeys, timeZone)
    const rows = await readAllPages((from, to) => client
      .from('events')
      .select('*')
      .eq('baby_id', babyId)
      .eq('type', 'diaper')
      .is('deleted_at', null)
      .gte('occurred_at', start)
      .lt('occurred_at', end)
      .order('occurred_at')
      .order('id')
      .range(from, to))
    for (const event of rows) {
      const key = dateKeyInTimeZone(event.occurred_at, timeZone)
      if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return [...counts].map(([dateKey, value]) => ({ dateKey, value }))
}

const readBreastfeedingDays: ReadSeries = async (babyId, dayKeys, timeZone) => {
  const rows: EventRow[] = []
  const client = supabase
  if (client) {
    const { start, end } = rangeBounds(dayKeys, timeZone)
    // Manual entries count on the day they started; timed ones on every day they overlap.
    for (const timed of [false, true]) {
      rows.push(...await readAllPages((from, to) => {
        const query = client
          .from('events')
          .select('*')
          .eq('baby_id', babyId)
          .eq('type', 'feeding')
          .eq('details->>method', 'breast')
          .is('deleted_at', null)
          .lt('occurred_at', end)
        return (timed
          ? query.eq('timer_state', 'completed').gt('ended_at', start)
          : query.is('timer_state', null).gte('occurred_at', start))
          .order('occurred_at')
          .order('id')
          .range(from, to)
      }))
    }
  }
  return breastfeedingMinutesByDay(rows, dayKeys, timeZone)
}

/** Loads one chart. A refresh keeps showing the last result instead of going back to loading. */
function useWeekSeries(
  read: ReadSeries,
  babyId: string,
  dayKeys: string[],
  timeZone: string,
  refreshKey: number,
) {
  const rangeKey = `${babyId}:${dayKeys.join(',')}:${timeZone}`
  const [loaded, setLoaded] = useState<{ key: string; days: WeekChartDay[] } | null>(null)
  const [failedKey, setFailedKey] = useState('')
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true
    read(babyId, dayKeys, timeZone).then(
      (days) => {
        if (!active) return
        setLoaded({ key: rangeKey, days })
        setFailedKey('')
      },
      (error: unknown) => {
        console.error('Could not load a trends chart.', error)
        if (active) setFailedKey(rangeKey)
      },
    )
    return () => {
      active = false
    }
    // rangeKey stands in for babyId, dayKeys and timeZone, which change identity on every render.
  }, [read, rangeKey, refreshKey, retryCount])

  return {
    days: loaded?.key === rangeKey ? loaded.days : null,
    failed: failedKey === rangeKey,
    retry: () => {
      setFailedKey('')
      setRetryCount((count) => count + 1)
    },
  }
}

function minutesInWords(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`)
  if (rest > 0 || hours === 0) parts.push(`${rest} ${rest === 1 ? 'minute' : 'minutes'}`)
  return parts.join(' ')
}

const formatDurationAverage = (minutes: number) => formatMinutes(Math.round(minutes))

export function Trends({
  babyId, sleepDays, solidEvents, timeZone, todayKey, hasBreastfed, refreshKey, onEdit,
}: {
  babyId: string
  sleepDays: { dateKey: string; minutes: number }[]
  solidEvents: EventRow[]
  timeZone: string
  todayKey: string
  /** Whether a breastfeed was ever logged, so bottle-only families don't get an empty chart. */
  hasBreastfed: boolean
  refreshKey: number
  onEdit: (event: EventRow) => void
}) {
  const dayKeys = sleepDays.map((day) => day.dateKey)
  const diapers = useWeekSeries(readDiaperDays, babyId, dayKeys, timeZone, refreshKey)
  const breastfeeding = useWeekSeries(readBreastfeedingDays, babyId, dayKeys, timeZone, refreshKey)
  const showBreastfeeding = hasBreastfed || Boolean(breastfeeding.days?.some((day) => day.value > 0))
  const chart = { timeZone, todayKey }

  return (
    <div className="page-columns trends">
      <p className="trends-range">Last 7 days · {timeZoneLabel(timeZone)}</p>
      {sleepTrackingEnabled && (
        <ChartSection
          {...chart}
          id="sleep-chart-heading"
          title="Sleep"
          subject="sleep"
          tone="sleep"
          days={sleepDays.map((day) => ({ dateKey: day.dateKey, value: day.minutes }))}
          minScale={12 * 60}
          formatValue={formatCompactMinutes}
          formatAverage={formatDurationAverage}
          describeValue={(minutes) => `${minutesInWords(minutes)} of sleep`}
        />
      )}
      {showBreastfeeding && (
        <ChartSection
          {...chart}
          id="feeding-chart-heading"
          title="Breastfeeding"
          subject="breastfeeding"
          tone="feeding"
          days={breastfeeding.days}
          failed={breastfeeding.failed}
          onRetry={breastfeeding.retry}
          minScale={60}
          formatValue={formatCompactMinutes}
          formatAverage={formatDurationAverage}
          describeValue={(minutes) => `${minutesInWords(minutes)} of breastfeeding`}
        />
      )}
      <ChartSection
        {...chart}
        id="diaper-chart-heading"
        title="Diapers"
        subject="diaper changes"
        tone="diaper"
        days={diapers.days}
        failed={diapers.failed}
        onRetry={diapers.retry}
        minScale={4}
        formatValue={String}
        formatAverage={(count) => String(Number(count.toFixed(1)))}
        describeValue={(count) => `${count} diaper ${count === 1 ? 'change' : 'changes'}`}
      />
      {solidFoodsEnabled && <SolidFoodHistory events={solidEvents} onEdit={onEdit} />}
    </div>
  )
}

function ChartSection({
  id, title, subject, tone, days, failed = false, onRetry, timeZone, todayKey, minScale,
  formatValue, formatAverage, describeValue,
}: {
  id: string
  title: string
  /** What the chart counts, as it reads in a sentence: "diaper changes". */
  subject: string
  tone: 'sleep' | 'feeding' | 'diaper'
  /** Null until the first load finishes. */
  days: WeekChartDay[] | null
  failed?: boolean
  onRetry?: () => void
  timeZone: string
  todayKey: string
  minScale: number
  formatValue: (value: number) => string
  formatAverage: (value: number) => string
  describeValue: (value: number) => string
}) {
  // Today is still in progress, so it would drag the average down.
  const completeDays = days?.filter((day) => day.dateKey !== todayKey) ?? []
  const completeTotal = completeDays.reduce((total, day) => total + day.value, 0)
  const average = completeTotal > 0 ? completeTotal / completeDays.length : null
  const retryButton = onRetry && <Button variant="text" onClick={onRetry}>Retry</Button>

  return (
    <section aria-labelledby={id}>
      <SectionHeading
        id={id}
        title={title}
        detail={average === null ? undefined : `avg ${formatAverage(average)}/day`}
      />
      {days === null ? (
        failed ? (
          <div className="timeline-empty" role="alert">
            <p>Could not load the {title.toLowerCase()} chart.</p>
            <span>Check your connection and try again.</span>
            {retryButton}
          </div>
        ) : (
          <WeekChartSkeleton label={`Loading the ${title.toLowerCase()} chart`} />
        )
      ) : days.every((day) => day.value === 0) ? (
        <div className="timeline-empty">
          <p>No {subject} logged in the last 7 days.</p>
        </div>
      ) : (
        <WeekChart
          days={days}
          timeZone={timeZone}
          todayKey={todayKey}
          tone={tone}
          minScale={minScale}
          formatValue={formatValue}
          describeValue={describeValue}
        />
      )}
      {days !== null && failed && (
        <p className="trends-stale" role="status">
          Could not update this chart. {retryButton}
        </p>
      )}
    </section>
  )
}

function breastfeedingMinutesByDay(events: EventRow[], dayKeys: string[], timeZone: string) {
  const totals = new Map(dayKeys.map((dateKey) => [dateKey, 0]))
  const bounds = dayKeys.map((dateKey) => ({ dateKey, ...dayBounds(dateKey, timeZone) }))

  for (const event of events) {
    const details = event.details
    if (!details || typeof details !== 'object' || Array.isArray(details)) continue

    if (event.timer_state === 'completed' && Array.isArray(details.segments)) {
      for (const segment of details.segments) {
        if (!segment || typeof segment !== 'object' || Array.isArray(segment)
          || typeof segment.started_at !== 'string') continue
        const segmentStart = Date.parse(segment.started_at)
        const segmentEnd = typeof segment.ended_at === 'string'
          ? Date.parse(segment.ended_at)
          : Date.parse(event.ended_at ?? event.occurred_at)
        if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentEnd)) continue
        for (const day of bounds) {
          const overlap = Math.max(
            0,
            Math.min(segmentEnd, day.end.getTime()) - Math.max(segmentStart, day.start.getTime()),
          )
          totals.set(day.dateKey, (totals.get(day.dateKey) ?? 0) + overlap)
        }
      }
      continue
    }

    const duration = typeof details.duration_min === 'number' ? details.duration_min : 0
    const key = dateKeyInTimeZone(event.occurred_at, timeZone)
    if (totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + duration * 60_000)
  }

  return [...totals].map(([dateKey, milliseconds]) => ({
    dateKey,
    value: Math.floor(milliseconds / 60_000),
  }))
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
    <section aria-labelledby="solid-history-heading">
      <SectionHeading
        id="solid-history-heading"
        title="Foods tried"
        detail={`${foods.length} ${foods.length === 1 ? 'food' : 'foods'}`}
      />
      {foods.length === 0 ? (
        <div className="timeline-empty">
          <p>No solid foods logged yet.</p>
          <span>Add the first one from the Solids card.</span>
        </div>
      ) : (
        <div className="solid-food-list">
          {foods.map((entries) => {
            const latestDetails = solidDetails(entries[0])
            const first = entries.reduce((earliest, event) => (
              Date.parse(event.occurred_at) < Date.parse(earliest.occurred_at) ? event : earliest
            ))
            const hasReactionNotes = entries.some(
              (event) => String(solidDetails(event).reaction).trim() !== '',
            )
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
                  <div className="solid-food-meta">
                    <span>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
                    {hasReactionNotes && <span className="solid-food-flag">Reaction notes</span>}
                  </div>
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
