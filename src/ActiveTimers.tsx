import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import {
  feedingSideTotalsMs,
  formatTimerDuration,
  lastBreastSide,
  sleepKind,
} from './lib/timers'
import type { BreastSide } from './lib/timers'
import type { Database, TimerState } from './types/database'

type EventRow = Database['public']['Tables']['events']['Row']
type SleepKind = NonNullable<Database['public']['Functions']['start_event_timer']['Args']['p_sleep_kind']>
type TimerChange = 'stop' | 'pause' | 'resume' | 'switch'
type TimerAction =
  | { kind: 'start-sleep'; id: string; sleepKind: SleepKind }
  | { kind: 'start-feeding'; id: string; side: BreastSide }
  | {
      kind: 'change'
      id: string
      state: Exclude<TimerState, 'completed'>
      revision: number
      action: TimerChange
      side?: BreastSide
    }

const LONG_SLEEP_MS = 14 * 60 * 60 * 1000
const LONG_FEED_MS = 2 * 60 * 60 * 1000

interface ActiveTimersProps {
  babyId: string
  timeZone: string
  refreshVersion: number
  lastBreastSide: BreastSide | null
  onTimerChanged: () => void
}

function defaultSleepKind(timeZone: string): SleepKind {
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(new Date()))
  return hour >= 19 || hour < 6 ? 'night' : 'nap'
}

function timerStillMatches(
  action: Extract<TimerAction, { kind: 'change' }>,
  saved: Pick<EventRow, 'timer_state' | 'timer_revision' | 'deleted_at'> | null,
) {
  return Boolean(saved && !saved.deleted_at
    && saved.timer_state === action.state
    && saved.timer_revision === action.revision)
}

function savedChangeMatches(
  action: Extract<TimerAction, { kind: 'change' }>,
  saved: Pick<EventRow, 'ended_at' | 'timer_state' | 'timer_revision' | 'deleted_at'> | null,
) {
  if (!saved || saved.deleted_at || saved.timer_revision !== action.revision + 1) return false
  if (action.action === 'stop') return saved.timer_state === 'completed' && Boolean(saved.ended_at)
  if (action.action === 'pause') return saved.timer_state === 'paused'
  return saved.timer_state === 'running'
}

export default function ActiveTimers({
  babyId,
  timeZone,
  refreshVersion,
  lastBreastSide: previousBreastSide,
  onTimerChanged,
}: ActiveTimersProps) {
  const [timers, setTimers] = useState<EventRow[] | null>(null)
  const [readError, setReadError] = useState('')
  const [sleep, setSleep] = useState<SleepKind>(() => defaultSleepKind(timeZone))
  const [sleepKindChosen, setSleepKindChosen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; retry?: TimerAction } | null>(null)
  const request = useRef(0)
  const mounted = useRef(false)
  const writing = useRef(false)

  const refreshTimers = useCallback(async () => {
    if (!supabase) return
    const version = ++request.current
    const { data, error } = await supabase
      .from('events')
      .select('*')
      .eq('baby_id', babyId)
      .is('deleted_at', null)
      .in('timer_state', ['running', 'paused'])
      .order('occurred_at')
    if (!mounted.current || version !== request.current) return

    setReadError(error?.message ?? '')
    if (!error) {
      setNow(Date.now())
      setTimers(data)
    }
  }, [babyId])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      request.current += 1
    }
  }, [])

  useEffect(() => {
    void refreshTimers()
  }, [refreshTimers, refreshVersion])

  const ticking = timers?.some((event) => event.timer_state === 'running') ?? false
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])

  async function runAction(action: TimerAction, retry = false) {
    if (!supabase || writing.current) return
    writing.current = true
    setPending(true)
    setFeedback(null)

    try {
      if (retry) {
        const { data: saved, error } = await supabase
          .from('events')
          .select('ended_at, timer_state, timer_revision, deleted_at')
          .eq('id', action.id)
          .eq('baby_id', babyId)
          .maybeSingle()
        if (error) {
          setFeedback({ message: `Could not check the saved timer: ${error.message}`, retry: action })
          return
        }
        if (!mounted.current) return

        if (action.kind !== 'change' && saved) {
          setFeedback({ message: saved.deleted_at
            ? 'The saved timer was removed.'
            : saved.ended_at ? 'The timer already ended.' : 'Timer started.' })
          return
        }
        if (action.kind === 'change' && !timerStillMatches(action, saved)) {
          setFeedback({
            message: savedChangeMatches(action, saved)
              ? action.action === 'stop' ? 'Timer stopped.'
                : action.action === 'pause' ? 'Timer paused.'
                : action.action === 'resume' ? 'Timer resumed.' : 'Side switched.'
              : 'The timer changed. Check the latest timer before trying again.',
          })
          return
        }
      }

      const result = action.kind === 'start-sleep'
        ? await supabase.rpc('start_event_timer', {
            p_id: action.id,
            p_baby_id: babyId,
            p_type: 'sleep',
            p_sleep_kind: action.sleepKind,
          }).single<EventRow>()
        : action.kind === 'start-feeding'
          ? await supabase.rpc('start_event_timer', {
              p_id: action.id,
              p_baby_id: babyId,
              p_type: 'feeding',
              p_side: action.side,
            }).single<EventRow>()
          : await supabase.rpc('change_event_timer', {
              p_id: action.id,
              p_expected_state: action.state,
              p_expected_revision: action.revision,
              p_action: action.action,
              p_side: action.side,
            }).single<EventRow>()

      if (result.error?.code === '40001' && action.kind === 'change') {
        setFeedback({ message: 'The timer changed. Check the latest timer before trying again.' })
      } else if (result.error || !result.data) {
        setFeedback({
          message: `Could not confirm the timer change.${result.error ? ` ${result.error.message}` : ''}`,
          retry: action,
        })
      } else if (action.kind === 'start-sleep' || action.kind === 'start-feeding') {
        setFeedback({ message: result.data.id !== action.id
          ? 'A timer is already running.'
          : action.kind === 'start-sleep' ? 'Sleep timer started.' : 'Breastfeeding timer started.' })
      } else {
        const actionLabel = action.action === 'stop'
          ? 'Timer stopped.'
          : action.action === 'pause' ? 'Timer paused.'
          : action.action === 'resume' ? 'Timer resumed.' : 'Side switched.'
        setFeedback({ message: actionLabel })
      }
    } finally {
      if (mounted.current) {
        await refreshTimers()
        if (mounted.current) onTimerChanged()
      }
      writing.current = false
      if (mounted.current) setPending(false)
    }
  }

  const sleepTimer = timers?.find((timer) => timer.type === 'sleep') ?? null
  const feedingTimer = timers?.find((timer) => timer.type === 'feeding') ?? null
  const actionsBlocked = pending || Boolean(readError) || Boolean(feedback?.retry) || timers === null
  const effectiveSleepKind = sleepKindChosen ? sleep : defaultSleepKind(timeZone)

  function changeFeedingTimer(event: EventRow, action: TimerChange, side?: BreastSide) {
    const state = event.timer_state
    if (state !== 'running' && state !== 'paused') return
    void runAction({
      kind: 'change',
      id: event.id,
      state,
      revision: event.timer_revision,
      action,
      side,
    })
  }

  return (
    <section className="timer-panel" aria-label="Timers">
      {sleepTimer && sleepTimer.timer_state && sleepTimer.timer_state !== 'completed' && (
        <div className="timer-banner">
          <div>
            <strong>{sleepKind(sleepTimer.details)} timer</strong>
            <span className="timer-duration">
              {formatTimerDuration(now - Date.parse(sleepTimer.occurred_at))}
            </span>
            {now - Date.parse(sleepTimer.occurred_at) >= LONG_SLEEP_MS && (
              <p className="muted">This timer has been active a long time. Check the start and end times.</p>
            )}
          </div>
          <button
            className="primary-button"
            type="button"
            disabled={actionsBlocked}
            onClick={() => void runAction({
              kind: 'change',
              id: sleepTimer.id,
              state: sleepTimer.timer_state as Exclude<TimerState, 'completed'>,
              revision: sleepTimer.timer_revision,
              action: 'stop',
            })}
          >
            Awake
          </button>
        </div>
      )}

      {feedingTimer && feedingTimer.timer_state && feedingTimer.timer_state !== 'completed' ? (
        (() => {
          const side = lastBreastSide(feedingTimer) ?? 'left'
          const otherSide = side === 'left' ? 'right' : 'left'
          const totals = feedingSideTotalsMs(feedingTimer, now)
          return (
            <div className="timer-banner feeding-timer-banner">
              <div>
                <strong>
                  Breastfeeding · {side === 'left' ? 'Left' : 'Right'}
                  {feedingTimer.timer_state === 'paused' ? ' · paused' : ''}
                </strong>
                <span className="timer-duration">
                  Left {formatTimerDuration(totals.left)} · Right {formatTimerDuration(totals.right)}
                </span>
                {totals.left + totals.right >= LONG_FEED_MS && (
                  <p className="muted">This timer has been active a long time. Check the times.</p>
                )}
              </div>
              <div className="feeding-timer-actions">
                {feedingTimer.timer_state === 'running' ? (
                  <>
                    <button type="button" disabled={actionsBlocked}
                      onClick={() => changeFeedingTimer(feedingTimer, 'switch', otherSide)}>
                      Switch to {otherSide}
                    </button>
                    <button type="button" disabled={actionsBlocked}
                      onClick={() => changeFeedingTimer(feedingTimer, 'pause')}>
                      Pause
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" disabled={actionsBlocked}
                      onClick={() => changeFeedingTimer(feedingTimer, 'resume', side)}>
                      Resume {side}
                    </button>
                    <button type="button" disabled={actionsBlocked}
                      onClick={() => changeFeedingTimer(feedingTimer, 'resume', otherSide)}>
                      Resume {otherSide}
                    </button>
                  </>
                )}
                <button className="finish-feeding" type="button" disabled={actionsBlocked}
                  onClick={() => changeFeedingTimer(feedingTimer, 'stop')}>
                  Finish
                </button>
              </div>
            </div>
          )
        })()
      ) : timers !== null && (
        <div className="breastfeeding-controls" aria-label="Start breastfeeding timer">
          <p>Breastfeeding</p>
          {previousBreastSide && (
            <small>Last feed ended on the {previousBreastSide} side</small>
          )}
          {(['left', 'right'] as const).map((side) => (
            <button
              key={side}
              className={`breast-side-button ${side}`}
              type="button"
              disabled={actionsBlocked}
              onClick={() => void runAction({
                kind: 'start-feeding',
                id: crypto.randomUUID(),
                side,
              })}
            >
              {side === 'left' ? 'Left' : 'Right'}
            </button>
          ))}
        </div>
      )}

      {timers === null && !readError && <p className="muted" role="status">Checking active timers...</p>}
      {!sleepTimer && timers !== null && (
        <div className="timer-controls">
          <label>
            Sleep type
            <select value={effectiveSleepKind} onChange={(event) => {
              setSleepKindChosen(true)
              setSleep(event.target.value === 'night' ? 'night' : 'nap')
            }}>
              <option value="nap">Nap</option>
              <option value="night">Night sleep</option>
            </select>
          </label>
          <button
            className="primary-button"
            type="button"
            disabled={actionsBlocked}
            onClick={() => void runAction({
              kind: 'start-sleep',
              id: crypto.randomUUID(),
              sleepKind: effectiveSleepKind,
            })}
          >
            Asleep
          </button>
        </div>
      )}
      {pending && <p className="muted" role="status">Checking with the server...</p>}
      {readError && (
        <div>
          <p className="error" role="alert">Could not refresh timers: {readError}</p>
          <button className="text-button" type="button" disabled={pending} onClick={() => void refreshTimers()}>
            Refresh timers
          </button>
        </div>
      )}
      {feedback && (
        <div>
          <p className={feedback.retry ? 'error' : 'muted'} role={feedback.retry ? 'alert' : 'status'}>
            {feedback.message}
          </p>
          {feedback.retry && (
            <button className="text-button" type="button" disabled={pending} onClick={() => {
              if (feedback.retry) void runAction(feedback.retry, true)
            }}>
              Check and retry
            </button>
          )}
        </div>
      )}
    </section>
  )
}
