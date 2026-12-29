import { useRef } from 'react'
import type { ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'

/**
 * A modal panel that rises from the bottom of the screen. Render it to open it.
 * Escape, the close button and pressing outside all call `onClose`.
 */
export function Sheet({
  eyebrow,
  title,
  onClose,
  children,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const popup = useRef<HTMLDivElement>(null)

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-backdrop" />
        <Dialog.Viewport className="sheet-viewport">
          {/* Focus the panel, not a control, so phones don't open a keyboard or picker. */}
          <Dialog.Popup className="sheet" ref={popup} initialFocus={popup}>
            <div className="sheet-heading">
              <div>
                {eyebrow && <p className="eyebrow">{eyebrow}</p>}
                <Dialog.Title>{title}</Dialog.Title>
              </div>
              <Dialog.Close className="sheet-close" aria-label="Close">
                &times;
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
