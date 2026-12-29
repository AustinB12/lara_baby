import { useState } from 'react'
import { dateKeyInTimeZone, offsetDateKey } from './lib/dates'
import { describeEvent, detailsFor, eventLabels } from './lib/events'
import type { EventRow } from './lib/events'
import { sleepTrackingEnabled } from './lib/features'
import { EventPhotos } from './components/EventPhotos'

export interface EventListContext {
  timeZone: string
  todayKey: string
  userId: string
  memberNames: Record<string, string>
  onEdit: (event: EventRow) => void
}

function EventAuthor({ name, avatarUrl }: { name: string; avatarUrl?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>()
  const attribution = `Logged by ${name}`
  return (
    <span className="event-author" title={attribution}>
      <span className="sr-only">{attribution}</span>
      {avatarUrl && avatarUrl !== failedUrl
        ? <img src={avatarUrl} alt="" onError={() => setFailedUrl(avatarUrl)} />
        : <span aria-hidden="true">{Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?'}</span>}
    </span>
  )
}

/** Events for one day, newest first. Tapping an editable one opens it. */
export function EventList({
  events, dayKey, timeZone, todayKey, userId, memberNames, onEdit, authorAvatars,
}: EventListContext & { events: EventRow[]; dayKey: string; authorAvatars?: Record<string, string> }) {
  return (
    <ol className="timeline">
      {events.map((event) => {
        const authorName = memberNames[event.logged_by] || 'Family member'
        const editable = event.type === 'sleep'
          ? sleepTrackingEnabled && event.timer_state === 'completed'
          : event.timer_state == null
        // An overnight sleep belongs to this day's list but started on an earlier one.
        const eventDayKey = dateKeyInTimeZone(event.occurred_at, timeZone)
        const dayLabel = eventDayKey === dayKey
          ? null
          : eventDayKey === offsetDateKey(todayKey, -1)
            ? 'Yesterday'
            : new Intl.DateTimeFormat(undefined, {
                timeZone,
                month: 'short',
                day: 'numeric',
              }).format(new Date(event.occurred_at))
        const content = (
          <>
            <div className="event-time">
              {dayLabel && <span>{dayLabel}</span>}
              {new Intl.DateTimeFormat(undefined, {
                timeZone,
                hour: 'numeric',
                minute: '2-digit',
              }).format(new Date(event.occurred_at))}
            </div>
            <div className="event-content">
              {authorAvatars ? (
                <div className="event-heading">
                  <strong>{eventLabels[event.type]}</strong>
                  <EventAuthor name={authorName} avatarUrl={authorAvatars[event.logged_by]} />
                </div>
              ) : <strong>{eventLabels[event.type]}</strong>}
              <p>{describeEvent(event)}</p>
              {event.type === 'diaper' && (
                <EventPhotos paths={
                  Array.isArray(detailsFor('diaper', event).photo_paths)
                    ? detailsFor('diaper', event).photo_paths as string[]
                    : []
                } />
              )}
              {event.notes && <p className="event-notes">{event.notes}</p>}
              {!authorAvatars && event.logged_by !== userId && (
                <span>Logged by {authorName}</span>
              )}
            </div>
            {editable && (
              <span className="event-edit">
                <span className="sr-only">Edit</span>
                <span aria-hidden="true">›</span>
              </span>
            )}
          </>
        )
        return (
          <li key={event.id} className={`timeline-event ${event.type}`}>
            {editable ? (
              <button type="button" className="timeline-entry" onClick={() => onEdit(event)}>
                {content}
              </button>
            ) : <div className="timeline-entry">{content}</div>}
          </li>
        )
      })}
    </ol>
  )
}

export function EventListSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading events...</span>
      <ol className="timeline" aria-hidden="true">
        {[0, 1, 2].map((row) => (
          <li key={row} className="timeline-event">
            <div className="skeleton-timeline-row">
              <i className="skeleton skeleton-time" />
              <div>
                <i className="skeleton skeleton-line" />
                <i className="skeleton skeleton-line short" />
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
