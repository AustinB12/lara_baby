import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { classNames } from './classNames'
import { ButtonLink } from './Button'
import { EventIcon } from './icons'
import type { EventIconName } from './icons'

interface ActivityCardProps {
  type: EventIconName
  title: string
  /** The headline, such as "Woke up", with a detail line, such as "2h 6m ago". */
  status: { title: ReactNode; detail?: ReactNode }
  /** A figure shown large on the right, such as 90 and "mL". */
  value?: { amount: ReactNode; unit: string } | null
  /** Replaces the headline when one line isn't enough. */
  summary?: ReactNode
  loading?: boolean
  add?: { label: string; onClick: () => void; expanded?: boolean }
  /** Live controls, such as timers. Always visible. */
  children?: ReactNode
  /** Either a page to open, or content that expands inside the card. */
  more: { label: string; to: string } | { label: string; content: ReactNode }
}

/** A home screen card for one kind of event. */
export function ActivityCard({
  type, title, status, value, summary, loading = false, add, children, more,
}: ActivityCardProps) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)

  return (
    <article className={classNames('activity-card', `activity-card-${type}`)} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {add && (
        <button
          className="activity-card-add"
          type="button"
          aria-label={add.label}
          aria-expanded={add.expanded}
          onClick={add.onClick}
        >
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M12 4v16M4 12h16" />
          </svg>
        </button>
      )}

      <div className="activity-card-body">
        <EventIcon name={type} />
        {loading ? (
          <div className="activity-card-status" role="status">
            <span className="sr-only">Loading {title.toLowerCase()}...</span>
            <i className="skeleton skeleton-value" aria-hidden="true" />
            <i className="skeleton skeleton-line short" aria-hidden="true" />
          </div>
        ) : summary ?? (
          <>
            <div className="activity-card-status">
              <strong>{status.title}</strong>
              {status.detail && <p>{status.detail}</p>}
            </div>
            {value && (
              <p className="activity-card-value">
                <strong>{value.amount}</strong> <span>{value.unit}</span>
              </p>
            )}
          </>
        )}
      </div>

      {children && <div className="activity-card-controls">{children}</div>}

      {'to' in more ? (
        <ButtonLink className="activity-card-more" to={more.to}>
          Show more<span className="sr-only"> {more.label}</span>
        </ButtonLink>
      ) : (
        <>
          {expanded && <div id={`${id}-more`} className="activity-card-details">{more.content}</div>}
          <button
            className="button button-text activity-card-more"
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? `${id}-more` : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show less' : 'Show more'}<span className="sr-only"> {more.label}</span>
          </button>
        </>
      )}
    </article>
  )
}
