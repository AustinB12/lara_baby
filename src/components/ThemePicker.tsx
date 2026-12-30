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
          <option value="dark-blue">Dark Blue</option>
          <option value="dark-red">Dark Red</option>
          <option value="dark-purple">Dark Purple</option>
          <option value="dark-orange">Dark Orange</option>
          <option value="dark-yellow">Dark Yellow</option>
          <option value="light-blue">Light Blue</option>
          <option value="light-red">Light Red</option>
          <option value="light-pink">Light Pink</option>
          <option value="light-orange">Light Orange</option>
          <option value="light-purple">Light Purple</option>
        </select>
      </label>
      {storageFailed && <p className="theme-notice error" role="status">Theme could not be saved.</p>}
    </div>
  )
}
