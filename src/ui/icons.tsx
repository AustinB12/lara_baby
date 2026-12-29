import type { ReactNode } from 'react'

export type EventIconName = 'sleep' | 'feeding' | 'pumping' | 'diaper' | 'medication' | 'solid'
export type NavIconName = 'activity' | 'history' | 'trends' | 'family'

const eventShapes: Record<EventIconName, ReactNode> = {
  sleep: (
    <>
      <path d="M27 7a18 18 0 1 0 14 27A16 16 0 0 1 27 7Z" />
      <path d="m36 11 1.8 4.2 4.2 1.8-4.2 1.8L36 23l-1.8-4.2L30 17l4.2-1.8Z" />
    </>
  ),
  feeding: (
    <g transform="rotate(-24 24 24)">
      <path d="M20 11c0-2 1.6-2.4 1.8-4.4C22 4.8 22.8 4 24 4s2 .8 2.2 2.6C26.4 8.6 28 9 28 11" />
      <rect x="16" y="11" width="16" height="6" rx="2" />
      <path d="M17 17h14v22a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5Z" />
      <path d="M26 24h5M26 30h5M26 36h5" />
    </g>
  ),
  pumping: (
    <>
      <path d="m6 8 14 6v6L6 26Z" />
      <path d="M20 15h8a4 4 0 0 1 4 4v5" />
      <rect x="23" y="24" width="18" height="5" rx="2" />
      <path d="M25 29h14v10a4 4 0 0 1-4 4h-6a4 4 0 0 1-4-4Z" />
      <path d="M34 35h5" />
    </>
  ),
  diaper: (
    <>
      <path d="M6 14h36v8c-8 .5-12.5 5-13 13H19c-.5-8-5-12.5-13-13Z" />
      <path d="M6 18h7M35 18h7M19 35c3 1.5 7 1.5 10 0" />
    </>
  ),
  medication: (
    <g transform="rotate(-42 24 24)">
      <rect x="6" y="16" width="36" height="16" rx="8" />
      <path d="M24 16v16M12 22c.8-1.2 2-2 3.5-2" />
    </g>
  ),
  solid: (
    <>
      <path d="M6 24h36c0 9-7 16-18 16S6 33 6 24Z" />
      <path d="M18 43h12M27 24 38 8" />
      <path d="M36.5 11.5c-1.5-1-1.7-3.5-.2-5.5s4-2.8 5.4-1.8 1.5 3.5 0 5.5-3.7 2.8-5.2 1.8Z" />
    </>
  ),
}

/** A line drawing over a soft blob in the event's colour. Decorative. */
export function EventIcon({ name }: { name: EventIconName }) {
  return (
    <svg className="event-icon" aria-hidden="true" viewBox="0 0 48 48">
      <path className="event-icon-blob" d="M8 30c-2-8 5-14 13-13s18 0 20 9-5 18-16 18S10 38 8 30Z" />
      <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        {eventShapes[name]}
      </g>
    </svg>
  )
}

const heart = 'M0 5C-3.2 2.6-4.6.9-4.6-1a2.4 2.4 0 0 1 4.6-1 2.4 2.4 0 0 1 4.6 1C4.6.9 3.2 2.6 0 5Z'

const navShapes: Record<NavIconName, ReactNode> = {
  activity: (
    <path d="M12 3v4.5M12 16.5V21M3 12h4.5M16.5 12H21M5.6 5.6l3.2 3.2M15.2 15.2l3.2 3.2M5.6 18.4l3.2-3.2M15.2 8.8l3.2-3.2" />
  ),
  history: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  trends: <path d="m3.5 19 5-7 4.5 4 7-11M14.5 5.5 20 5l.5 5.5" />,
  family: (
    <g fill="currentColor" strokeWidth="0.6">
      <path d={heart} transform="translate(15.5 7.5) rotate(12)" />
      <path d={heart} transform="translate(7 13) rotate(-14)" />
      <path d={heart} transform="translate(16 17.5) rotate(6)" />
    </g>
  ),
}

/** An arrow for stepping backwards or forwards. Decorative: label the button it sits in. */
export function ChevronIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    >
      <path d={direction === 'left' ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'} />
    </svg>
  )
}

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      aria-hidden="true" width="26" height="26" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    >
      {navShapes[name]}
    </svg>
  )
}
