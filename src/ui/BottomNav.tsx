import { NavLink } from 'react-router-dom'
import { NavIcon } from './icons'

const tabs = [
  { to: '/', label: 'Activity', icon: 'activity' },
  { to: '/history', label: 'History', icon: 'history' },
  { to: '/trends', label: 'Trends', icon: 'trends' },
  { to: '/family', label: 'Family', icon: 'family' },
] as const

/** The toolbar fixed to the bottom of every signed-in screen. */
export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main">
      <ul>
        {tabs.map((tab) => (
          <li key={tab.to}>
            <NavLink to={tab.to} end>
              <NavIcon name={tab.icon} />
              {tab.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
