import { useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

export default function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true })
  const [updating, setUpdating] = useState(false)
  const [updateError, setUpdateError] = useState('')

  async function applyUpdate() {
    setUpdating(true)
    setUpdateError('')
    try {
      await updateServiceWorker(true)
    } catch (error) {
      setUpdating(false)
      setUpdateError(
        error instanceof Error ? error.message : 'The update could not be applied.',
      )
    }
  }

  if (!needRefresh) return null

  return (
    <aside className="update-prompt" role="status" aria-live="polite">
      <div>
        <strong>Update available</strong>
        <span>Reload to use the latest Baby Tracker.</span>
        {updateError && <span className="update-error">{updateError}</span>}
      </div>
      <button type="button" onClick={() => void applyUpdate()} disabled={updating}>
        {updating ? 'Updating...' : 'Update now'}
      </button>
      <button
        className="update-later"
        type="button"
        onClick={() => setNeedRefresh(false)}
        disabled={updating}
      >
        Later
      </button>
    </aside>
  )
}
