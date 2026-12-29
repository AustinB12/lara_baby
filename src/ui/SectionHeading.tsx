import type { ReactNode } from 'react'

/** A section title with an optional short detail on the right, such as a count. */
export function SectionHeading({
  id,
  title,
  detail,
  level = 2,
}: {
  id?: string
  title: ReactNode
  detail?: ReactNode
  level?: 1 | 2
}) {
  const Heading = level === 1 ? 'h1' : 'h2'

  return (
    <div className="section-heading">
      <Heading id={id}>{title}</Heading>
      {detail && <span>{detail}</span>}
    </div>
  )
}
