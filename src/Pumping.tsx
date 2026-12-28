import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { supabase } from './lib/supabase'
import { formatTimerDuration } from './lib/timers'
import type { Database, PumpSide } from './types/database'

type PumpingSide = Database['public']['Tables']['pumping_sides']['Row']
type StartSide = PumpSide | 'both'
type WriteResult = { message: string; error?: boolean }

const SIDES = ['left', 'right'] as const
const HISTORY_PAGE_SIZE = 8
const TOTAL_PAGE_SIZE = 500
const sideLabel = { left: 'Left', right: 'Right' }
const formatVolume = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 })
const formatEnd = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function localDayBounds() {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { start, end }
}

function AmountForm({
  row, disabled, onSave,
}: {
  row: PumpingSide
  disabled: boolean
  onSave: (amount?: number) => void
}) {
  const stopping = row.ended_at === null
  const [input, setInput] = useState(row.amount_ml?.toString() ?? '')
  const [error, setError] = useState('')

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const amount = input === '' ? undefined : Number(input)
    if ((amount === undefined && !stopping) || (amount !== undefined && (!Number.isFinite(amount) || amount < 0))) {
      setError('Enter an amount of 0 mL or more.')
      return
    }
    setError('')
    onSave(amount)
  }

  return (
    <form className="pumping-amount" onSubmit={submit}>
      <label>
        {sideLabel[row.side]} amount (mL){stopping ? ', optional' : ''}
        <input
          type="number" min="0" step="any" inputMode="decimal" required={!stopping}
          value={input} disabled={disabled}
          onChange={(event) => {
            setInput(event.target.value)
            setError('')
          }}
        />
      </label>
      <button className="primary-button" type="submit" disabled={disabled}>
        {stopping ? `Stop ${row.side}` : 'Save amount'}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

export default function Pumping({ parentId }: { parentId: string }) {
  const [snapshot, setSnapshot] = useState<{
    active: PumpingSide[]
    history: (PumpingSide & { ended_at: string })[]
    totalMl: number
    hasOlder: boolean
    page: number
  } | null>(null)
  const [page, setPage] = useState(0)
  const [readError, setReadError] = useState('')
  const [feedback, setFeedback] = useState<WriteResult | null>(null)
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(Date.now)
  const request = useRef(0)
  const writing = useRef(false)
  const startAttempt = useRef<{ id: string; side: StartSide } | null>(null)

  const refresh = useCallback(async (historyPage: number) => {
    if (!supabase) return
    const client = supabase
    const version = ++request.current
    const { start, end } = localDayBounds()

    async function readTotal() {
      let totalMl = 0
      for (let offset = 0; ; offset += TOTAL_PAGE_SIZE) {
        const { data, error } = await client.from('pumping_sides').select('amount_ml')
          .eq('parent_id', parentId).gte('ended_at', start.toISOString()).lt('ended_at', end.toISOString())
          .order('ended_at').order('session_id').order('side')
          .range(offset, offset + TOTAL_PAGE_SIZE - 1)
        if (error) return { error, totalMl: null }
        for (const row of data) totalMl += row.amount_ml ?? 0
        if (data.length < TOTAL_PAGE_SIZE) return { error: null, totalMl }
      }
    }

    const [active, history, total] = await Promise.all([
      client.from('pumping_sides').select('*').eq('parent_id', parentId).is('ended_at', null),
      client.from('pumping_sides').select('*').eq('parent_id', parentId).not('ended_at', 'is', null)
        .order('ended_at', { ascending: false }).order('session_id').order('side')
        .range(historyPage * HISTORY_PAGE_SIZE, (historyPage + 1) * HISTORY_PAGE_SIZE),
      readTotal(),
    ])
    if (version !== request.current) return

    if (active.error || history.error || total.error) {
      setReadError((active.error ?? history.error ?? total.error)?.message ?? 'Could not load pumping sessions.')
      return
    }

    const attempt = startAttempt.current
    if (attempt) {
      const requested = attempt.side === 'both' ? SIDES : [attempt.side]
      const confirmed = requested.every((side) =>
        active.data.some((row) => row.side === side)
        || history.data.some((row) => row.side === side && row.session_id === attempt.id),
      )
      if (confirmed) startAttempt.current = null
    }

    setNow(Date.now())
    setReadError('')
    setSnapshot({
      active: active.data,
      history: history.data.slice(0, HISTORY_PAGE_SIZE)
        .filter((row): row is PumpingSide & { ended_at: string } => row.ended_at !== null),
      totalMl: total.totalMl,
      hasOlder: history.data.length > HISTORY_PAGE_SIZE,
      page: historyPage,
    })
  }, [parentId])

  const syncCurrentPage = useEffectEvent(() => void refresh(page))
  useEffect(() => {
    void refresh(page)
  }, [page, refresh])

  useEffect(() => {
    if (!supabase) return
    const client = supabase
    let active = true
    let midnight: number
    const sync = () => {
      if (active) syncCurrentPage()
    }
    function scheduleMidnight() {
      window.clearTimeout(midnight)
      midnight = window.setTimeout(() => {
        scheduleMidnight()
      }, localDayBounds().end.getTime() - Date.now())
    }
    function foreground() {
      if (document.visibilityState === 'visible') {
        sync()
        scheduleMidnight()
      }
    }

    sync()
    scheduleMidnight()
    const channel = client.channel(`pumping:${parentId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'pumping_sides', filter: `parent_id=eq.${parentId}`,
      }, sync)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') sync()
      })
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', foreground)
    return () => {
      active = false
      request.current += 1
      window.clearTimeout(midnight)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', foreground)
      void client.removeChannel(channel)
    }
  }, [parentId])

  const ticking = Boolean(snapshot?.active.length)
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])

  async function write(action: (client: NonNullable<typeof supabase>) => Promise<WriteResult>) {
    if (!supabase || writing.current) return
    writing.current = true
    setPending(true)
    setFeedback(null)
    try {
      setFeedback(await action(supabase))
      await refresh(page)
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  function start(side: StartSide) {
    void write(async (client) => {
      const attempt = startAttempt.current?.side === side ? startAttempt.current : { id: crypto.randomUUID(), side }
      startAttempt.current = attempt
      const { data, error } = await client.rpc('start_pumping', { p_session_id: attempt.id, p_side: side })
      if (error) return { message: `Could not confirm pumping started: ${error.message}`, error: true }
      startAttempt.current = null
      return data.length === (side === 'both' ? 2 : 1)
        ? { message: data.every((row) => row.ended_at === null) ? 'Pumping timers are running.' : 'The saved pumping session already ended.' }
        : { message: 'A pumping timer changed on another device. Check the current timers.' }
    })
  }

  function stop(row: PumpingSide, amount?: number) {
    void write(async (client) => {
      const { error } = await client.rpc('stop_pumping_side', {
        p_session_id: row.session_id, p_side: row.side, ...(amount !== undefined && { p_amount_ml: amount }),
      }).single<PumpingSide>()
      if (error?.code === '40001') return { message: `${sideLabel[row.side]} is no longer pumping.` }
      if (error) return { message: `Could not confirm ${row.side} stopped: ${error.message}`, error: true }
      return { message: `${sideLabel[row.side]} stopped.` }
    })
  }

  function saveAmount(row: PumpingSide, amount: number) {
    void write(async (client) => {
      const update = client.from('pumping_sides').update({ amount_ml: amount }).eq('parent_id', parentId)
        .eq('session_id', row.session_id).eq('side', row.side).not('ended_at', 'is', null)
      const { error } = await (row.amount_ml === null ? update.is('amount_ml', null) : update.eq('amount_ml', row.amount_ml))
        .select('amount_ml').single()
      if (error?.code === 'PGRST116') return { message: 'This amount changed. Check the saved value before editing again.', error: true }
      if (error) return { message: `Could not confirm the amount was saved: ${error.message}`, error: true }
      return { message: 'Amount saved.' }
    })
  }

  const missing = SIDES.filter((side) => !snapshot?.active.some((row) => row.side === side))
  const blocked = pending || Boolean(readError) || snapshot?.page !== page

  return (
    <section className="timer-panel pumping-panel" aria-labelledby="pumping-heading">
      <div className="section-heading">
        <h2 id="pumping-heading">Pumping</h2>
        {snapshot && !readError && <span>Today: <strong>{formatVolume.format(snapshot.totalMl)} mL</strong></span>}
      </div>
      {!snapshot && !readError && <p className="muted" role="status">Loading pumping sessions...</p>}
      {readError && (
        <p className="error" role="alert">
          Could not refresh pumping: {readError}{' '}
          <button type="button" className="text-button" disabled={pending} onClick={() => void refresh(page)}>Retry</button>
        </p>
      )}
      {pending && <p className="muted" role="status">Saving pumping update...</p>}
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'error' : 'muted'}>{feedback.message}</p>}
      {snapshot && (
        <>
          {SIDES.map((side) => {
            const row = snapshot.active.find((item) => item.side === side)
            return (
              <div className="timer-banner" key={side}>
                <div>
                  <strong>{sideLabel[side]}</strong>
                  <span className="timer-duration">{row
                    ? formatTimerDuration(Math.max(0, now - Date.parse(row.started_at)))
                    : 'Not pumping'}
                  </span>
                </div>
                {row ? (
                  <AmountForm key={row.session_id} row={row} disabled={blocked} onSave={(amount) => stop(row, amount)} />
                ) : (
                  <button className="primary-button" type="button" disabled={blocked} onClick={() => start(side)}>
                    Start {side}
                  </button>
                )}
              </div>
            )
          })}
          <button
            className="primary-button pumping-both" type="button" disabled={blocked || missing.length === 0}
            onClick={() => { if (missing.length) start(missing.length === 2 ? 'both' : missing[0]) }}
          >
            Start both
          </button>
          {snapshot.history.length > 0 && (
            <section aria-labelledby="pumping-history-heading">
              <h3 id="pumping-history-heading">Pumping history</h3>
              <ul className="timeline">
                {snapshot.history.map((row) => (
                  <li key={`${row.session_id}:${row.side}`} className="pumping-history-row">
                    <details>
                      <summary>
                        {sideLabel[row.side]} · {formatEnd.format(new Date(row.ended_at))} · {row.amount_ml === null
                          ? 'Add amount' : `${formatVolume.format(row.amount_ml)} mL`}
                      </summary>
                      <AmountForm key={row.amount_ml} row={row} disabled={blocked} onSave={(amount) => {
                        if (amount !== undefined) saveAmount(row, amount)
                      }} />
                    </details>
                  </li>
                ))}
              </ul>
              {(page > 0 || snapshot.hasOlder) && (
                <nav aria-label="Pumping history pages" className="pumping-pages">
                  <button className="text-button" type="button" disabled={blocked || page === 0} onClick={() => setPage(page - 1)}>Newer</button>
                  <button className="text-button" type="button" disabled={blocked || !snapshot.hasOlder} onClick={() => setPage(page + 1)}>Older</button>
                </nav>
              )}
            </section>
          )}
        </>
      )}
    </section>
  )
}
