import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { ThemeToggle } from '../components/ThemeToggle'
import { Button, ErrorText, Input } from '../components/ui'

export default function Login() {
  const { profile, signIn } = useAuth()
  const { t, toggleLang } = useI18n()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (profile) return <Navigate to="/inbox" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const result = await signIn(email.trim(), password)
    setBusy(false)
    if (result === 'bad_credentials') setError(t('badCredentials'))
    if (result === 'inactive') setError(t('accountInactive'))
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-cream p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="./logo.jpg" alt="EG-FOX Decoration Foam" className="mb-4 h-28 w-28 rounded-2xl bg-white object-contain p-2 shadow-sm" />
          <h1 className="font-display text-2xl font-semibold">{t('appName')}</h1>
          <div className="gold-rule mx-auto mt-3" />
          <p className="mt-3 text-sm text-ink-soft">{t('tagline')}</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <Input label={t('email')} type="email" autoComplete="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input label={t('password')} type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? t('signingIn') : t('signIn')}
          </Button>
        </form>

        <div className="mt-6 flex items-center justify-center gap-3">
          <button onClick={toggleLang} className="text-sm font-semibold text-gold-dark hover:underline">
            {t('language')}
          </button>
          <ThemeToggle />
        </div>
      </div>
    </div>
  )
}
