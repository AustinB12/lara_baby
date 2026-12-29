import { Popover } from '@base-ui/react/popover'
import { Button, ButtonLink } from '../ui/Button'

export function HeaderOptions({ onSignOut }: { onSignOut: () => void }) {
  return (
    <Popover.Root modal>
      <Popover.Trigger className="header-options-trigger" aria-label="More options">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8}>
          <Popover.Popup className="header-options-panel" aria-label="Options">
            <ButtonLink to="/profile">Profile</ButtonLink>
            <ButtonLink to="/settings">Settings</ButtonLink>
            <Button variant="text" onClick={onSignOut}>Sign out</Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
