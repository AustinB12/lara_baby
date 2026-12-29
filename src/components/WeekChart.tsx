import { dayBounds } from '../lib/dates'
import { Card } from '../ui/Card'

export interface WeekChartDay {
  dateKey: string
  value: number
}

type WeekChartTone = 'sleep' | 'feeding' | 'diaper'

interface WeekChartProps {
  days: WeekChartDay[]
  timeZone: string
  todayKey: string
  tone: WeekChartTone
  /** The least the tallest bar can stand for, so one small entry doesn't fill the chart. */
  minScale: number
  formatValue: (value: number) => string
  /** The value in words for screen readers, such as "6 diaper changes". */
  describeValue: (value: number) => string
}

/** One bar per day. Today's bar is hatched because the day isn't over. */
export function WeekChart({
  days, timeZone, todayKey, tone, minScale, formatValue, describeValue,
}: WeekChartProps) {
  const scale = Math.max(minScale, ...days.map((day) => day.value))

  return (
    <Card className={`week-chart week-chart-${tone}`}>
      <ol>
        {days.map((day) => {
          const isToday = day.dateKey === todayKey
          const weekday = (style: 'long' | 'short') => new Intl.DateTimeFormat(undefined, {
            timeZone,
            weekday: style,
          }).format(dayBounds(day.dateKey, timeZone).start)
          return (
            <li key={day.dateKey} className={isToday ? 'today' : undefined}>
              <span className="sr-only">
                {isToday ? 'Today so far' : weekday('long')}: {describeValue(day.value)}
              </span>
              <span className="week-chart-value" aria-hidden="true">{formatValue(day.value)}</span>
              <div className="week-chart-track" aria-hidden="true">
                {day.value > 0 && <i style={{ height: `${(day.value / scale) * 100}%` }} />}
              </div>
              <strong aria-hidden="true">{isToday ? 'Today' : weekday('short')}</strong>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

export function WeekChartSkeleton({ label }: { label: string }) {
  return (
    <Card className="week-chart" role="status" aria-label={label}>
      <ol aria-hidden="true">
        {Array.from({ length: 7 }, (_, day) => (
          <li key={day}>
            <i className="skeleton skeleton-value" />
            <div className="week-chart-track" />
            <strong>—</strong>
          </li>
        ))}
      </ol>
    </Card>
  )
}
