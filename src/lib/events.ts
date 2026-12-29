import type { Database } from '../types/database'
import { feedingSideTotalsMs, formatTimerDuration, sleepKind, timerElapsedMs } from './timers'
import { formatVolumeMl } from './preferences'

export type EventRow = Database['public']['Tables']['events']['Row']
export type Details = Record<string, string | number | boolean | string[]>

export const DIAPER_COLORS = [
  ['black', 'Black', '#252525'],
  ['green', 'Green', '#587a3c'],
  ['mustard-yellow', 'Mustard yellow', '#d4a52b'],
  ['yellow-brown', 'Yellow-brown', '#9b7b3c'],
  ['white-gray', 'White / gray', '#b9bbb5'],
  ['red', 'Red', '#b54b43'],
] as const

export const DIAPER_CONSISTENCIES = [
  ['runny', 'Runny'],
  ['mucousy', 'Mucousy'],
  ['mushy', 'Mushy'],
  ['solid', 'Solid'],
  ['pebbles', 'Pebbles'],
] as const

export const eventLabels = {
  feeding: 'Feed',
  diaper: 'Diaper',
  medication: 'Medication',
  sleep: 'Sleep',
  solid: 'Solid food',
}

export const PRELOADED_FOODS = [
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

export function overlapsDay(event: EventRow, start: Date, end: Date, now: number) {
  const eventEnd = event.ended_at ? Date.parse(event.ended_at) : now
  return Date.parse(event.occurred_at) < end.getTime() && eventEnd > start.getTime()
}

export function overlapMilliseconds(event: EventRow, start: Date, end: Date, now: number) {
  const overlapStart = Math.max(Date.parse(event.occurred_at), start.getTime())
  const overlapEnd = Math.min(
    event.ended_at ? Date.parse(event.ended_at) : now,
    end.getTime(),
  )
  return overlapStart < overlapEnd ? overlapEnd - overlapStart : 0
}

export function detailsFor(type: EventRow['type'], event?: EventRow): Details {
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
    color: typeof details.color === 'string' ? details.color : '',
    consistency: typeof details.consistency === 'string' ? details.consistency : '',
    volume: typeof details.volume === 'string' ? details.volume : '',
    blowout: typeof details.blowout === 'boolean' ? details.blowout : false,
    photo_paths: Array.isArray(details.photo_paths)
      ? details.photo_paths.filter((path): path is string => typeof path === 'string')
      : [],
  }
}

export function describeEvent(event: EventRow) {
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
    const volume = formatVolumeMl(Number(details.amount_ml))
    return `${volume.amount} ${volume.unit} · ${details.milk}`
  }

  if (event.type === 'diaper') {
    const color = DIAPER_COLORS.find(([value]) => value === details.color)?.[1]
    const consistency = DIAPER_CONSISTENCIES.find(([value]) => value === details.consistency)?.[1]
    return [
      String(details.kind).replace(/^\w/, (letter) => letter.toUpperCase()),
      color,
      consistency,
      details.volume ? `${String(details.volume).replace(/^\w/, (letter) => letter.toUpperCase())} volume` : '',
      details.blowout ? 'Blowout' : '',
      details.rash ? 'Rash' : '',
    ].filter(Boolean).join(' · ')
  }

  if (event.type === 'solid') {
    const preparation = String(details.preparation || '').trim()
    const amount = String(details.amount || '').trim()
    return [details.food_name, preparation, amount].filter(Boolean).join(' · ')
  }

  return `${details.name} · ${details.dose} ${details.unit}`
}

export function foodKey(name: string) {
  return name.trim().toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function solidDetails(event: EventRow) {
  return detailsFor('solid', event)
}

export function medicationKey(event: EventRow) {
  const details = detailsFor('medication', event)
  return String(details.name).trim().toLocaleLowerCase()
}
