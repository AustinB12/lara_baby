import { useState } from 'react'

export function ThemePicker() {
  const [preference, setPreference] = useState(
    document.documentElement.dataset.themePreference ?? 'system',
  )
  const [storageFailed, setStorageFailed] = useState(false)

  function chooseTheme(value: string) {
    setPreference(value)
    document.documentElement.dataset.themePreference = value
    try {
      localStorage.setItem('theme-preference', value)
      setStorageFailed(false)
    } catch (error) {
      console.warn('Could not save the theme preference.', error)
      setStorageFailed(true)
    }
  }

  return (
    <div>
      <label className="theme-picker">
        Theme
        <select value={preference} onChange={(event) => chooseTheme(event.target.value)}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      {storageFailed && <p className="theme-notice error" role="status">Theme could not be saved.</p>}
    </div>
  )
}
