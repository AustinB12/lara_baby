import { useEffect, useState } from 'react'
import { formatAge } from '../lib/dates'
import { supabase } from '../lib/supabase'
import type { Database } from '../types/database'
import { Card } from '../ui/Card'
import { SectionHeading } from '../ui/SectionHeading'

type Baby = Database['public']['Tables']['babies']['Row']

const formatBirthDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

export function Family({
  babies, selectedBaby, memberNames, avatarPaths, membersLoading, userId, todayKey,
}: {
  babies: Baby[]
  selectedBaby: Baby
  memberNames: Record<string, string>
  avatarPaths: Record<string, string>
  membersLoading: boolean
  userId: string
  todayKey: string
}) {
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({})
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const paths = [...new Set(Object.values(avatarPaths))]
    if (!supabase || paths.length === 0) {
      setAvatarUrls({})
      return
    }

    let active = true
    void supabase.storage.from('avatars').createSignedUrls(paths, 300)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.warn('Could not load caregiver profile photos.', error.message)
          setAvatarUrls({})
          return
        }
        setAvatarUrls(Object.fromEntries(
          data
            .filter((entry) => !entry.error && entry.path && entry.signedUrl)
            .map((entry) => [entry.path!, entry.signedUrl!]),
        ))
      })
      .catch((cause) => {
        if (active) {
          console.warn('Could not load caregiver profile photos.', cause)
          setAvatarUrls({})
        }
      })

    return () => {
      active = false
    }
  }, [avatarPaths])

  const members = Object.entries(memberNames).sort(([leftId, left], [rightId, right]) => (
    Number(rightId === userId) - Number(leftId === userId) || left.localeCompare(right)
  ))

  return (
    <div className="page-columns">
      <section aria-labelledby="babies-heading">
        <SectionHeading id="babies-heading" title={babies.length === 1 ? 'Baby' : 'Babies'} />
        <Card>
          <ul className="family-list">
            {babies.map((baby) => (
              <li key={baby.id}>
                <span className="family-avatar" aria-hidden="true">{baby.name.trim().charAt(0).toUpperCase()}</span>
                <div>
                  <strong>{baby.name}</strong>
                  <p>
                    {[formatAge(baby.birth_date, todayKey), `Born ${formatBirthDate.format(new Date(baby.birth_date))}`]
                      .filter(Boolean).join(' · ')}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section aria-labelledby="caregivers-heading">
        <SectionHeading
          id="caregivers-heading"
          title="Caregivers"
          detail={babies.length > 1 ? `For ${selectedBaby.name}` : undefined}
        />
        <Card>
          {membersLoading ? (
            <p className="muted" role="status">Loading caregivers...</p>
          ) : members.length === 0 ? (
            <p className="muted">Caregivers are not available right now.</p>
          ) : (
            <ul className="family-list">
              {members.map(([id, name]) => (
                <li key={id}>
                  {(() => {
                    const url = avatarUrls[avatarPaths[id] ?? '']
                    return url && !failedUrls[url] ? (
                      <span className="family-avatar" aria-hidden="true">
                        <img
                          src={url}
                          alt=""
                          onError={() => setFailedUrls((current) => ({ ...current, [url]: true }))}
                        />
                      </span>
                    ) : (
                      <span className="family-avatar" aria-hidden="true">
                        {name.trim().charAt(0).toUpperCase()}
                      </span>
                    )
                  })()}
                  <div>
                    <strong>{name}</strong>
                    {id === userId && <p>You</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </div>
  )
}
