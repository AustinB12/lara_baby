export function toLocalDateTimeInput(date = new Date(), timeZone?: string) {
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

export function sleepKindForTime(
  timestamp: Date,
  timeZone: string,
  nightStart = 19,
  nightEnd = 6,
) {
  const hour = dateTimeParts(timestamp, timeZone).hour
  const isNight = nightStart < nightEnd
    ? hour >= nightStart && hour < nightEnd
    : hour >= nightStart || hour < nightEnd
  return isNight ? 'night' : 'nap'
}

export function dateKeyInTimeZone(timestamp: Date | string | number, timeZone: string) {
  const parts = dateTimeParts(timestamp, timeZone)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

export function offsetDateKey(dateKey: string, days: number) {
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

export function fromZonedDateTimeInput(value: string, timeZone: string) {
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

export function dayBounds(dateKey: string, timeZone: string) {
  return {
    start: zonedMidnight(dateKey, timeZone),
    end: zonedMidnight(offsetDateKey(dateKey, 1), timeZone),
  }
}

export function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** Like formatMinutes, but short enough for a narrow chart column: 13h 32m becomes 13.5h. */
export function formatCompactMinutes(minutes: number) {
  if (minutes < 600) return formatMinutes(minutes)
  return `${Number((minutes / 60).toFixed(1))}h`
}

export function timeZoneLabel(timeZone: string) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value
    if (name) return name
  } catch {
    // Fall back to the readable part of the zone ID if the browser rejects the zone.
  }
  return (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ')
}

export function elapsedSince(timestamp: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`

  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h ago`
}

export function formatAge(birthDate: string, todayKey: string) {
  const days = Math.floor((Date.parse(todayKey) - Date.parse(birthDate)) / 86_400_000)
  if (!Number.isFinite(days) || days < 0) return ''
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} old`
  if (days < 14) return plural(days, 'day')
  if (days < 84) return plural(Math.floor(days / 7), 'week')

  const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number)
  const [year, month, day] = todayKey.split('-').map(Number)
  const months = (year - birthYear) * 12 + month - birthMonth - (day < birthDay ? 1 : 0)
  return months < 24 ? plural(months, 'month') : plural(Math.floor(months / 12), 'year')
}
