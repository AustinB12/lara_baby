import { useEffect, useRef, useState } from 'react'
import { elapsedSince, fromZonedDateTimeInput, sleepKindForTime, toLocalDateTimeInput } from './lib/dates'
import {
  detailsFor,
  DIAPER_COLORS,
  DIAPER_CONSISTENCIES,
  foodKey,
  medicationKey,
  PRELOADED_FOODS,
  solidDetails,
} from './lib/events'
import type { Details, EventRow } from './lib/events'
import { ML_PER_OUNCE, readBottleUnit, saveBottleUnit } from './lib/preferences'
import type { BottleUnit } from './lib/preferences'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { SegmentedControl } from './ui/SegmentedControl'
import { Sheet } from './ui/Sheet'
import { EventPhotos } from './components/EventPhotos'
import { supabase } from './lib/supabase'

export interface EventDraft {
  occurredAt: string
  endedAt: string
  notes: string
  details: Details
}


const RECENT_MEDICATION_WINDOW_MS = 24 * 60 * 60 * 1000
const DIAPER_KINDS = [
  { value: 'wet', label: 'Wet' },
  { value: 'dirty', label: 'Dirty' },
  { value: 'mixed', label: 'Mixed' },
  { value: 'dry', label: 'Dry' },
]

interface EventSheetProps {
  babyId: string
  babyName: string
  timeZone: string
  nightSleepStart: number
  nightSleepEnd: number
  type: EventRow['type']
  lastEvent?: EventRow
  initialEvent?: EventRow
  medicationHistory?: EventRow[]
  solidHistory?: EventRow[]
  onClose: () => void
  onSave: (draft: EventDraft, eventId: string) => Promise<EventRow | null>
  onDelete?: (event: EventRow) => Promise<boolean>
}

export function EventSheet({
  babyId,
  babyName,
  timeZone,
  nightSleepStart,
  nightSleepEnd,
  type,
  lastEvent,
  initialEvent,
  medicationHistory = [],
  solidHistory = [],
  onClose,
  onSave,
  onDelete,
}: EventSheetProps) {
  const [eventId] = useState(() => initialEvent?.id ?? crypto.randomUUID())
  const initialStart = initialEvent ? new Date(initialEvent.occurred_at) : new Date()
  const [draft, setDraft] = useState<EventDraft>({
    occurredAt: toLocalDateTimeInput(initialStart, timeZone),
    endedAt: toLocalDateTimeInput(
      initialEvent?.ended_at ? new Date(initialEvent.ended_at) : new Date(initialStart.getTime() + 60 * 60_000),
      timeZone,
    ),
    notes: initialEvent?.notes ?? '',
    details: type === 'sleep' && !initialEvent
      ? { kind: sleepKindForTime(initialStart, timeZone, nightSleepStart, nightSleepEnd) }
      : detailsFor(type, initialEvent ?? lastEvent),
  })
  const [bottleUnit, setBottleUnit] = useState<BottleUnit>(() => readBottleUnit())
  const [sleepKindChanged, setSleepKindChanged] = useState(Boolean(initialEvent))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [failureMessage, setFailureMessage] = useState('Check your connection and try again.')
  const [medicationConfirmed, setMedicationConfirmed] = useState(false)
  const [pendingPhotos, setPendingPhotos] = useState<{
    file: File
    path: string
    preview: string
  }[]>([])
  const [photoError, setPhotoError] = useState('')
  const previewUrls = useRef<string[]>([])
  const editing = Boolean(initialEvent)
  const rememberedFoods = Array.from(new Map(
    solidHistory.map((event) => {
      const details = solidDetails(event)
      return [String(details.food_key), String(details.food_name)] as const
    }),
  ))
  const foodOptions = [
    ...PRELOADED_FOODS,
    ...rememberedFoods.filter(([key]) => !PRELOADED_FOODS.some(([knownKey]) => knownKey === key)),
  ]
  const selectedFoodName = String(draft.details.food_name ?? '')
  const [customFoodSelected, setCustomFoodSelected] = useState(
    selectedFoodName !== ''
      && !foodOptions.some(([, name]) => name === selectedFoodName),
  )
  const enteredMedication = String(draft.details.name ?? '').trim().toLocaleLowerCase()
  const recentMedication = !editing
    ? medicationHistory.find((event) => {
        const age = Date.now() - Date.parse(event.occurred_at)
        return medicationKey(event) === enteredMedication
          && age >= 0
          && age <= RECENT_MEDICATION_WINDOW_MS
      })
    : undefined

  function setDetail(name: string, value: string | number | boolean) {
    if (name === 'name') setMedicationConfirmed(false)
    setDraft((current) => ({
      ...current,
      details: { ...current.details, [name]: value },
    }))
  }

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url)
  }, [])

  async function draftWithUploadedPhotos(nextDraft: EventDraft) {
    if (type !== 'diaper' || pendingPhotos.length === 0) return nextDraft
    if (!supabase) throw new Error('Photo storage is not configured.')
    const storage = supabase.storage.from('event-photos')
    for (const photo of pendingPhotos) {
      const { error } = await storage.upload(photo.path, photo.file, {
        contentType: photo.file.type,
        upsert: true,
      })
      if (error) throw new Error(`Could not upload photo: ${error.message}`)
    }
    const existingPaths = Array.isArray(nextDraft.details.photo_paths)
      ? nextDraft.details.photo_paths
      : []
    return {
      ...nextDraft,
      details: {
        ...nextDraft.details,
        photo_paths: [...existingPaths, ...pendingPhotos.map((photo) => photo.path)],
      },
    }
  }

  function choosePhotos(files: FileList | null) {
    if (!files) return
    const accepted = ['image/jpeg', 'image/png', 'image/webp']
    const next: typeof pendingPhotos = []
    let errorMessage = ''
    for (const file of Array.from(files)) {
      if (!accepted.includes(file.type)) {
        errorMessage = 'Choose JPEG, PNG, or WebP photos.'
        continue
      }
      if (file.size > 10 * 1024 * 1024) {
        errorMessage = 'Choose photos no larger than 10 MB.'
        continue
      }
      const extension = file.type === 'image/png' ? 'png'
        : file.type === 'image/webp' ? 'webp'
        : 'jpg'
      const preview = URL.createObjectURL(file)
      previewUrls.current.push(preview)
      next.push({
        file,
        preview,
        path: `${babyId}/${eventId}/${crypto.randomUUID()}.${extension}`,
      })
    }
    setPhotoError(errorMessage)
    setPendingPhotos((current) => [...current, ...next])
  }

  async function save() {
    if (
      !draft.occurredAt ||
      (type === 'sleep' && (
        !draft.endedAt
        || fromZonedDateTimeInput(draft.endedAt, timeZone).getTime()
          < fromZonedDateTimeInput(draft.occurredAt, timeZone).getTime()
      )) ||
      (type === 'medication' && !String(draft.details.name).trim()) ||
      (type === 'feeding' && draft.details.method === 'breast'
        && Number(draft.details.duration_min) <= 0) ||
      (type === 'feeding' && draft.details.method === 'bottle'
        && Number(draft.details.amount_ml) <= 0) ||
      (type === 'solid' && (
        !String(draft.details.food_name ?? '').trim()
        || !String(draft.details.food_key ?? '').trim()
        || !String(draft.details.amount ?? '').trim()
      ))
    ) {
      setFailureMessage('Add a time and any required details before saving.')
      setFailed(true)
      return
    }
    if (recentMedication && !medicationConfirmed) {
      setFailureMessage('Confirm this repeat dose before saving.')
      setFailed(true)
      return
    }

    setSaving(true)
    setFailed(false)
    setFailureMessage('Check your connection and try again.')
    let savedEvent: EventRow | null = null
    try {
      savedEvent = await onSave(await draftWithUploadedPhotos(draft), eventId)
    } catch (error) {
      setFailureMessage(error instanceof Error ? error.message : 'The photo could not be saved.')
      setFailed(true)
      setSaving(false)
      return
    }
    setSaving(false)

    if (savedEvent) onClose()
    else setFailed(true)
  }

  async function saveDiaper(kind: string) {
    if (!draft.occurredAt) {
      setFailureMessage('Add a time before saving.')
      setFailed(true)
      return
    }

    const nextDraft = {
      ...draft,
      details: { ...draft.details, kind },
    }
    setDraft(nextDraft)
    setSaving(true)
    setFailed(false)
    setFailureMessage('Check your connection and try again.')
    let savedEvent: EventRow | null = null
    try {
      savedEvent = await onSave(await draftWithUploadedPhotos(nextDraft), eventId)
    } catch (error) {
      setFailureMessage(error instanceof Error ? error.message : 'The photo could not be saved.')
      setFailed(true)
      setSaving(false)
      return
    }
    setSaving(false)
    if (savedEvent) onClose()
    else setFailed(true)
  }

  async function deleteEvent() {
    if (!initialEvent || !onDelete) return
    setSaving(true)
    setFailed(false)
    const deleted = await onDelete(initialEvent)
    setSaving(false)
    if (deleted) onClose()
    else {
      setFailureMessage('The event could not be deleted. Try again.')
      setFailed(true)
    }
  }

  const actionName =
    type === 'feeding' ? 'feed'
      : type === 'diaper' ? 'diaper'
      : type === 'sleep' ? 'sleep'
      : type === 'solid' ? 'solid food'
      : 'medication'
  const title = `${editing ? 'Edit' : 'Log'} ${actionName === 'feed' ? 'a ' : ''}${actionName}`
  // A new diaper saves as soon as a kind is tapped, so it has no Save button unless that fails.
  const newDiaper = type === 'diaper' && !editing

  return (
    <Sheet eyebrow={babyName} title={title} onClose={onClose}>
      <Field label="Time">
        <input
          type="datetime-local"
          value={draft.occurredAt}
          onChange={(event) => {
            const occurredAt = event.target.value
            setDraft((current) => ({
              ...current,
              occurredAt,
              details: type === 'sleep' && !sleepKindChanged
                ? {
                    ...current.details,
                    kind: sleepKindForTime(
                      fromZonedDateTimeInput(occurredAt, timeZone),
                      timeZone,
                      nightSleepStart,
                      nightSleepEnd,
                    ),
                  }
                : current.details,
            }))
          }}
        />
      </Field>

      {type === 'sleep' && (
        <>
          <Field label="Awake time">
            <input
              type="datetime-local"
              min={draft.occurredAt}
              value={draft.endedAt}
              onChange={(event) =>
                setDraft((current) => ({ ...current, endedAt: event.target.value }))
              }
            />
          </Field>
          <SegmentedControl
            label="Sleep type"
            options={[{ value: 'nap', label: 'Nap' }, { value: 'night', label: 'Night' }]}
            value={String(draft.details.kind)}
            onChange={(kind) => {
              setSleepKindChanged(true)
              setDetail('kind', kind)
            }}
          />
        </>
      )}

      {type === 'feeding' && (
        <>
          <SegmentedControl
            label="Method"
            options={[{ value: 'breast', label: 'Breast' }, { value: 'bottle', label: 'Bottle' }]}
            value={String(draft.details.method)}
            onChange={(method) => setDetail('method', method)}
          />
          {draft.details.method === 'breast' ? (
            <>
              <SegmentedControl
                label="Side"
                options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]}
                value={String(draft.details.side)}
                onChange={(side) => setDetail('side', side)}
              />
              <Field label="Duration (minutes)">
                <input
                  type="number"
                  min="1"
                  inputMode="numeric"
                  value={Number(draft.details.duration_min)}
                  onChange={(event) => setDetail('duration_min', Number(event.target.value))}
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="Amount">
                <div className="bottle-amount-row">
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    inputMode="decimal"
                    value={bottleUnit === 'mL'
                      ? Number(draft.details.amount_ml)
                      : Number((Number(draft.details.amount_ml) / ML_PER_OUNCE).toFixed(1))}
                    onChange={(event) => setDetail(
                      'amount_ml',
                      bottleUnit === 'mL'
                        ? Number(event.target.value)
                        : Number(event.target.value) * ML_PER_OUNCE,
                    )}
                  />
                  <select
                    value={bottleUnit}
                    aria-label="Bottle amount unit"
                    onChange={(event) => {
                      const unit = event.target.value === 'oz' ? 'oz' : 'mL'
                      setBottleUnit(unit)
                      try {
                        saveBottleUnit(unit)
                      } catch (error) {
                        console.warn('Could not save the bottle unit preference.', error)
                      }
                    }}
                  >
                    <option value="mL">mL</option>
                    <option value="oz">oz</option>
                  </select>
                </div>
              </Field>
              <Field label="Milk">
                <select
                  value={String(draft.details.milk)}
                  onChange={(event) => setDetail('milk', event.target.value)}
                >
                  <option value="breast milk">Breast milk</option>
                  <option value="formula">Formula</option>
                </select>
              </Field>
            </>
          )}
        </>
      )}

      {type === 'solid' && (
        <>
          <Field label="Food">
            <select
              value={customFoodSelected ? '__custom__' : String(draft.details.food_name)}
              onChange={(event) => {
                if (event.target.value === '__custom__') {
                  setCustomFoodSelected(true)
                  if (!editing) {
                    setDraft((current) => ({
                      ...current,
                      details: { ...current.details, food_name: '', food_key: '' },
                    }))
                  }
                  return
                }
                const selected = foodOptions.find(([, name]) => name === event.target.value)
                if (!selected) return
                setCustomFoodSelected(false)
                setDraft((current) => ({
                  ...current,
                  details: {
                    ...current.details,
                    food_key: selected[0],
                    food_name: selected[1],
                  },
                }))
              }}
            >
              {foodOptions.map(([key, name]) => (
                <option key={key} value={name}>{name}</option>
              ))}
              <option value="__custom__">Add another food...</option>
            </select>
          </Field>
          {customFoodSelected && (
            <Field label="Food name">
              <input
                type="text"
                value={String(draft.details.food_name)}
                onChange={(event) => {
                  const name = event.target.value
                  setDraft((current) => ({
                    ...current,
                    details: {
                      ...current.details,
                      food_name: name,
                      food_key: editing
                        ? String(current.details.food_key)
                        : foodKey(name),
                    },
                  }))
                }}
                required
              />
            </Field>
          )}
          <Field label="Preparation">
            <select
              value={String(draft.details.preparation)}
              onChange={(event) => setDetail('preparation', event.target.value)}
            >
              <option value="puree">Puree</option>
              <option value="mashed">Mashed</option>
              <option value="finger food">Finger food</option>
              <option value="mixed with breast milk">Mixed with breast milk</option>
              <option value="mixed with formula">Mixed with formula</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Amount eaten">
            <input
              type="text"
              placeholder="For example, 2 tbsp or a few bites"
              value={String(draft.details.amount)}
              onChange={(event) => setDetail('amount', event.target.value)}
              required
            />
          </Field>
          <Field label="Reaction notes (optional)">
            <textarea
              rows={3}
              placeholder="No reaction, liked it, rash, fussiness..."
              value={String(draft.details.reaction)}
              onChange={(event) => setDetail('reaction', event.target.value)}
            />
          </Field>
        </>
      )}

      {type === 'diaper' && (
        <>
          {editing ? (
            <SegmentedControl
              label="Type"
              options={DIAPER_KINDS}
              value={String(draft.details.kind)}
              onChange={(kind) => setDetail('kind', kind)}
            />
          ) : (
            <div className="diaper-options">
              {DIAPER_KINDS.map((kind) => (
                <button
                  key={kind.value}
                  type="button"
                  onClick={() => void saveDiaper(kind.value)}
                  disabled={saving}
                >
                  {kind.label}
                </button>
              ))}
            </div>
          )}
          <div className="choice-field">
            <span className="field-label">Color (optional)</span>
            <div className="diaper-color-options">
              {DIAPER_COLORS.map(([value, label, color]) => (
                <button
                  key={value}
                  type="button"
                  className={draft.details.color === value ? 'selected' : ''}
                  aria-pressed={draft.details.color === value}
                  onClick={() => setDetail('color', draft.details.color === value ? '' : value)}
                >
                  <span style={{ backgroundColor: color }} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>
          <SegmentedControl
            label="Consistency (optional)"
            options={[
              { value: '', label: 'Not noted' },
              ...DIAPER_CONSISTENCIES.map(([value, label]) => ({ value, label })),
            ]}
            value={String(draft.details.consistency)}
            onChange={(consistency) => setDetail('consistency', consistency)}
          />
          <Field label="Volume (optional)">
            <select
              value={String(draft.details.volume)}
              onChange={(event) => setDetail('volume', event.target.value)}
            >
              <option value="">Not noted</option>
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </Field>
          <div className="diaper-extra-options">
            <label className="check-field">
              <input
                type="checkbox"
                checked={Boolean(draft.details.blowout)}
                onChange={(event) => setDetail('blowout', event.target.checked)}
              />
              <span>Blowout</span>
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={Boolean(draft.details.rash)}
                onChange={(event) => setDetail('rash', event.target.checked)}
              />
              <span>Diaper rash</span>
            </label>
          </div>
          <Field label="Notes (optional)">
            <textarea
              rows={2}
              value={draft.notes}
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
            />
          </Field>
          <Field label="Photos (optional)">
            <input
              className="diaper-photo-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(event) => {
                choosePhotos(event.target.files)
                event.target.value = ''
              }}
            />
          </Field>
          {photoError && <p className="error" role="alert">{photoError}</p>}
          {Array.isArray(draft.details.photo_paths) && draft.details.photo_paths.length > 0 && (
            <EventPhotos paths={draft.details.photo_paths} />
          )}
          {pendingPhotos.length > 0 && (
            <div className="event-photos">
              {pendingPhotos.map((photo) => (
                <div className="event-photo-preview" key={photo.path}>
                  <img src={photo.preview} alt="New diaper photo preview" />
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => setPendingPhotos((current) =>
                      current.filter((item) => item.path !== photo.path),
                    )}
                  >
                    &times;
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {type === 'medication' && (
        <>
          <Field label="Medication">
            <input
              type="text"
              value={String(draft.details.name)}
              onChange={(event) => setDetail('name', event.target.value)}
              required
            />
          </Field>
          <div className="field-row">
            <Field label="Dose">
              <input
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={Number(draft.details.dose)}
                onChange={(event) => setDetail('dose', Number(event.target.value))}
                required
              />
            </Field>
            <Field label="Unit">
              <select
                value={String(draft.details.unit)}
                onChange={(event) => setDetail('unit', event.target.value)}
              >
                <option value="mL">mL</option>
                <option value="mg">mg</option>
                <option value="dose">dose</option>
              </select>
            </Field>
          </div>
          {recentMedication && (
            <div className="safety-warning">
              <strong>Possible repeat dose</strong>
              <p>
                This medication was logged {elapsedSince(recentMedication.occurred_at, Date.now())}.
                The app cannot determine whether another dose is safe.
              </p>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={medicationConfirmed}
                  onChange={(event) => setMedicationConfirmed(event.target.checked)}
                />
                <span>I confirmed that this dose is intentional.</span>
              </label>
            </div>
          )}
        </>
      )}

      {type !== 'solid' && type !== 'diaper' && (
        <Field label="Notes (optional)">
          <textarea
            rows={2}
            value={draft.notes}
            onChange={(event) =>
              setDraft((current) => ({ ...current, notes: event.target.value }))
            }
          />
        </Field>
      )}

      {failed && (
        <div className="save-error" role="alert">
          <strong>Not saved</strong>
          <span>{failureMessage}</span>
        </div>
      )}

      {(!newDiaper || failed) && (
        <div className="sheet-actions">
          <Button block onClick={() => void save()} disabled={saving}>
            {newDiaper ? 'Retry' : saving ? 'Saving...' : failed ? 'Retry' : 'Save'}
          </Button>
          {editing && (
            <Button variant="danger" block onClick={() => void deleteEvent()} disabled={saving}>
              Delete entry
            </Button>
          )}
        </div>
      )}
    </Sheet>
  )
}

