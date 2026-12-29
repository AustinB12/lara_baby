import type { ReactNode } from 'react'
import { classNames } from './classNames'

/** A labelled form control. Pass the input, select or textarea as children. */
export function Field({
  label,
  className,
  children,
}: {
  label: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <label className={classNames('field', className)}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  )
}
