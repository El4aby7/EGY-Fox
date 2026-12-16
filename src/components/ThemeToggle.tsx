import { useState } from 'react'
import { useI18n } from '../i18n/I18nProvider'

// Light/dark switch. The <html class="dark"> flag is set before first paint by
// the inline script in index.html; this just flips it and remembers the choice.
const KEY = 'egyfox.theme'

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { t } = useI18n()
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))

  const flip = () => {
    const next = !dark
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem(KEY, next ? 'dark' : 'light')
    setDark(next)
  }

  const label = dark ? t('lightMode') : t('darkMode')
  return (
    <button
      type="button"
      onClick={flip}
      title={label}
      aria-label={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-soft transition hover:bg-gold-light hover:text-gold-dark ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {dark ? (
          <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
        ) : (
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
        )}
      </svg>
    </button>
  )
}
