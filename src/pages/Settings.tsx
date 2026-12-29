import { useEffect, useRef, useState } from 'react'
import { ThemePicker } from '../components/ThemePicker'
import { pumpingEnabled } from '../lib/features'
import {
  ACTIVITY_CARD_IDS,
  readActivityVisibility,
  readBottleUnit,
  saveActivityVisibility,
  saveBottleUnit,
} from '../lib/preferences'
import type { ActivityVisibility, BottleUnit } from '../lib/preferences'
import { supabase } from '../lib/supabase'
import type { Database } from '../types/database'
import { Button, ButtonLink } from '../ui/Button'
import { Card } from '../ui/Card'

type Baby = Database['public']['Tables']['babies']['Row']
type SaveState = 'idle' | 'saving' | 'saved' | 'error'

export function Settings({ userId }: { userId: string }) {
  const [babies, setBabies] = useState<Baby[]>([])
  const [selectedBabyId, setSelectedBabyId] = useState(
    localStorage.getItem('selected-baby-id') ?? '',
  )
  const [bottleUnit, setBottleUnit] = useState<BottleUnit>(() => readBottleUnit())
  const [visibleCards, setVisibleCards] = useState<ActivityVisibility>(
    () => readActivityVisibility(userId),
  )
  const [loadingBabies, setLoadingBabies] = useState(true)
  const [settingsError, setSettingsError] = useState('')
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const saving = useRef(false)
  const mounted = useRef(true)
  const clearSaved = useRef<number | undefined>(undefined)
  const selectedBaby = babies.find((baby) => baby.id === selectedBabyId)
  const [familyTimeZone, setFamilyTimeZone] = useState('UTC')
  const [nightStart, setNightStart] = useState('19:00')
  const [nightEnd, setNightEnd] = useState('06:00')
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState('')

  const timeZones = (() => {
    const fallback = ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles']
    try {
      return [...new Set(['UTC', ...(Intl as typeof Intl & {
        supportedValuesOf?: (key: 'timeZone') => string[]
      }).supportedValuesOf?.('timeZone') ?? fallback])]
    } catch {
      return fallback
    }
  })()

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(clearSaved.current)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadBabies() {
      if (!supabase) return
      const { data: memberships, error: memberError } = await supabase
        .from('family_members')
        .select('baby_id')
        .eq('user_id', userId)
      if (!active) return
      if (memberError) {
        setSettingsError(memberError.message)
        setLoadingBabies(false)
        return
      }
      const babyIds = memberships?.map((member) => member.baby_id) ?? []
      if (babyIds.length === 0) {
        setLoadingBabies(false)
        return
      }
      const { data, error } = await supabase
        .from('babies')
        .select('*')
        .in('id', babyIds)
        .order('name')
      if (!active) return
      if (error) setSettingsError(error.message)
      else {
        setBabies(data ?? [])
        if (!data?.some((baby) => baby.id === selectedBabyId) && data?.[0]) {
          setSelectedBabyId(data[0].id)
        }
      }
      setLoadingBabies(false)
    }
    void loadBabies()
    return () => {
      active = false
    }
  }, [selectedBabyId, userId])

  useEffect(() => {
    if (!selectedBaby) return
    setFamilyTimeZone(selectedBaby.time_zone)
    setNightStart(`${String(selectedBaby.night_sleep_start).padStart(2, '0')}:00`)
    setNightEnd(`${String(selectedBaby.night_sleep_end).padStart(2, '0')}:00`)
  }, [selectedBaby])

  async function saveLocalPreference(save: () => void) {
    if (saving.current) return
    saving.current = true
    window.clearTimeout(clearSaved.current)
    setSaveState('saving')
    try {
      save()
      if (!mounted.current) return
      setSaveState('saved')
      clearSaved.current = window.setTimeout(() => setSaveState('idle'), 2500)
    } catch (error) {
      console.warn('Could not save the preference.', error)
      if (mounted.current) setSaveState('error')
    } finally {
      saving.current = false
    }
  }

  async function saveFamilySettings() {
    if (!supabase || !selectedBaby || saving.current) return
    const start = Number(nightStart.split(':')[0])
    const end = Number(nightEnd.split(':')[0])
    if (start === end) {
      setSettingsError('Night sleep start and end must be different.')
      return
    }
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: familyTimeZone })
    } catch {
      setSettingsError('Choose a valid IANA time zone.')
      return
    }

    saving.current = true
    setSaveState('saving')
    setSettingsError('')
    const { data, error } = await supabase
      .from('babies')
      .update({
        time_zone: familyTimeZone,
        night_sleep_start: start,
        night_sleep_end: end,
      })
      .eq('id', selectedBaby.id)
      .select('*')
      .single()
    if (mounted.current) {
      if (error || !data) {
        setSettingsError(error?.message ?? 'Family settings could not be saved.')
        setSaveState('error')
      } else {
        setBabies((current) => current.map((baby) => baby.id === data.id ? data : baby))
        setSaveState('saved')
      }
      saving.current = false
    }
  }

  async function exportCsv() {
    if (!supabase || exporting) return
    setExporting(true)
    setExportMessage('')
    const rows: Record<string, unknown>[] = []
    const pageSize = 500
    try {
      const { data: memberships, error: membershipError } = await supabase
        .from('family_members')
        .select('baby_id')
        .eq('user_id', userId)
      if (membershipError) throw membershipError
      const babyIds = memberships?.map((member) => member.baby_id) ?? []
      if (babyIds.length > 0) {
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase
            .from('events')
            .select('*')
            .in('baby_id', babyIds)
            .order('occurred_at')
            .order('id')
            .range(offset, offset + pageSize - 1)
          if (error) throw error
          rows.push(...(data ?? []).map((event) => ({
            record_type: 'event',
            baby_id: event.baby_id,
            id: event.id,
            event_type: event.type,
            started_at: event.occurred_at,
            ended_at: event.ended_at,
            timer_state: event.timer_state,
            logged_by: event.logged_by,
            notes: event.notes,
            details: JSON.stringify(event.details),
            deleted_at: event.deleted_at,
          })))
          if ((data?.length ?? 0) < pageSize) break
        }
      }
      if (pumpingEnabled) {
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase
            .from('pumping_sides')
            .select('*')
            .eq('parent_id', userId)
            .order('started_at')
            .order('session_id')
            .order('side')
            .range(offset, offset + pageSize - 1)
          if (error) throw error
          rows.push(...(data ?? []).map((side) => ({
            record_type: 'pumping',
            id: `${side.session_id}:${side.side}`,
            event_type: `pumping-${side.side}`,
            started_at: side.started_at,
            ended_at: side.ended_at,
            amount_ml: side.amount_ml,
            logged_by: side.parent_id,
          })))
          if ((data?.length ?? 0) < pageSize) break
        }
      }
      const headers = [
        'record_type', 'baby_id', 'id', 'event_type', 'started_at', 'ended_at',
        'timer_state', 'logged_by', 'notes', 'details', 'amount_ml', 'deleted_at',
      ]
      const escapeCsv = (value: unknown) => {
        let text = value == null ? '' : String(value)
        if (/^[=+\-@]/.test(text)) text = `'${text}`
        return `"${text.replace(/"/g, '""')}"`
      }
      const csv = [
        headers.join(','),
        ...rows.map((row) => headers.map((header) => escapeCsv(row[header])).join(',')),
      ].join('\r\n')
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `lara-baby-export-${new Date().toISOString().slice(0, 10)}.csv`
      link.click()
      URL.revokeObjectURL(url)
      setExportMessage(`Exported ${rows.length} records.`)
    } catch (error) {
      setExportMessage(error instanceof Error ? `Export failed: ${error.message}` : 'Export failed.')
    } finally {
      if (mounted.current) setExporting(false)
    }
  }

  const isSaving = saveState === 'saving'

  return (
    <main className="app-shell">
      <header className="app-header">
        <ButtonLink to="/">Back to dashboard</ButtonLink>
      </header>
      <h1>Settings</h1>
      {settingsError && <p className="error" role="alert">{settingsError}</p>}
      <Card as="section" className="settings-card" aria-labelledby="appearance-settings-heading">
        <h2 id="appearance-settings-heading">Appearance and units</h2>
        <ThemePicker />
        <label className="field">
          <span>Default bottle and pumping unit</span>
          <select
            value={bottleUnit}
            disabled={isSaving}
            onChange={(event) => {
              const unit = event.target.value === 'oz' ? 'oz' : 'mL'
              setBottleUnit(unit)
              void saveLocalPreference(() => saveBottleUnit(unit))
            }}
          >
            <option value="mL">mL</option>
            <option value="oz">US fluid ounces (oz)</option>
          </select>
        </label>
        <p className="muted">Values remain stored in mL; this changes how forms, cards, and history are displayed.</p>
      </Card>
      <Card as="section" className="settings-card" aria-labelledby="visibility-settings-heading">
        <h2 id="visibility-settings-heading">Activity cards</h2>
        <p className="muted">Choose which cards appear on your dashboard on this device.</p>
        <div className="visibility-settings">
          {ACTIVITY_CARD_IDS.map((card) => (
            <label className="check-field" key={card}>
              <input
                type="checkbox"
                checked={visibleCards[card]}
                disabled={isSaving}
                onChange={(event) => {
                  const next = { ...visibleCards, [card]: event.target.checked }
                  setVisibleCards(next)
                  void saveLocalPreference(() => saveActivityVisibility(userId, next))
                }}
              />
              {card === 'pumping' ? 'Pumping' : card[0].toUpperCase() + card.slice(1)}
            </label>
          ))}
        </div>
      </Card>
      <Card as="section" className="settings-card" aria-labelledby="family-settings-heading">
        <h2 id="family-settings-heading">Family settings</h2>
        <p className="muted">These settings are shared by everyone caring for the selected baby.</p>
        {loadingBabies && <p className="muted" role="status">Loading babies...</p>}
        {!loadingBabies && babies.length === 0 && <p className="muted">No baby is linked to this account.</p>}
        {!loadingBabies && babies.length > 1 && (
          <label className="field">
            <span>Baby</span>
            <select value={selectedBabyId} onChange={(event) => setSelectedBabyId(event.target.value)}>
              {babies.map((baby) => <option key={baby.id} value={baby.id}>{baby.name}</option>)}
            </select>
          </label>
        )}
        {selectedBaby && (
          <>
            <label className="field">
              <span>{selectedBaby.name}'s time zone</span>
              <select
                value={familyTimeZone}
                disabled={isSaving}
                onChange={(event) => setFamilyTimeZone(event.target.value)}
              >
                {timeZones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
            <fieldset className="field night-hours-field">
              <legend>Night sleep hours</legend>
              <div>
                <label>
                  Starts
                  <input
                    type="time"
                    step="3600"
                    value={nightStart}
                    disabled={isSaving}
                    onChange={(event) => setNightStart(event.target.value)}
                  />
                </label>
                <span>to</span>
                <label>
                  Ends
                  <input
                    type="time"
                    step="3600"
                    value={nightEnd}
                    disabled={isSaving}
                    onChange={(event) => setNightEnd(event.target.value)}
                  />
                </label>
              </div>
              <p className="muted">Used when new sleep timers and manual entries choose Nap or Night.</p>
            </fieldset>
            <Button onClick={() => void saveFamilySettings()} disabled={isSaving}>Save family settings</Button>
          </>
        )}
      </Card>
      <Card as="section" className="settings-card" aria-labelledby="backup-settings-heading">
        <h2 id="backup-settings-heading">Backup</h2>
        <p className="muted">Export all accessible baby events and your pumping records, including deleted entries, as one CSV file.</p>
        <Button onClick={() => void exportCsv()} disabled={exporting}>
          {exporting ? 'Preparing export...' : 'Export to CSV'}
        </Button>
        {exportMessage && <p className={exportMessage.startsWith('Export failed') ? 'error' : 'muted'} role="status">
          {exportMessage}
        </p>}
      </Card>
      <p id="settings-status" className="settings-status" role="status">
        {saveState === 'saving' && 'Saving…'}
        {saveState === 'saved' && 'Saved'}
      </p>
      {saveState === 'error' && (
        <p className="error" role="alert">
          Couldn't save. Check the message above and try again.
        </p>
      )}
    </main>
  )
}
