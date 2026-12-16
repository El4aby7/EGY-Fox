import { useState, type FormEvent } from 'react'
import { callFunction, supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import type { StringKey } from '../i18n/strings'
import { Button, Card, ErrorText, Input, PageTitle } from '../components/ui'

const errorKeys: Record<string, StringKey> = {
  wrong_password: 'wrongPassword',
  email_taken: 'emailTaken',
  invalid_email: 'invalidEmail',
  email_domain_invalid: 'emailDomainInvalid',
  weak_password: 'passwordMin',
}

// "My account": everyone can change their own name, email and password.
export default function Account() {
  const { profile, refreshProfile } = useAuth()
  const { t } = useI18n()
  const [fullName, setFullName] = useState(profile?.full_name ?? '')
  const [email, setEmail] = useState(profile?.email ?? '')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!profile) return null
  const changingEmail = email.trim().toLowerCase() !== profile.email
  const changingPassword = next !== ''
  const needsCurrent = changingEmail || changingPassword

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setDone(false)
    if (changingPassword && next !== confirm) return setError(t('passwordMismatch'))
    if (changingPassword && next.length < 8) return setError(t('passwordMin'))
    setBusy(true)
    try {
      await callFunction('admin-users', {
        action: 'update_self',
        full_name: fullName,
        ...(changingEmail ? { email } : {}),
        ...(changingPassword ? { new_password: next } : {}),
        ...(needsCurrent ? { current_password: current } : {}),
      })
      // Changing credentials ends the old login session, so sign straight back in with the new ones.
      if (needsCurrent) {
        await supabase.auth.signInWithPassword({
          email: changingEmail ? email.trim().toLowerCase() : (profile.email ?? ''),
          password: changingPassword ? next : current,
        })
      }
      await refreshProfile()
      setCurrent('')
      setNext('')
      setConfirm('')
      setDone(true)
    } catch (err) {
      const key = errorKeys[(err as Error).message]
      setError(key ? t(key) : t('errorGeneric'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageTitle>{t('myAccount')}</PageTitle>
      <Card className="max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <Input label={t('fullName')} required value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <Input label={t('email')} type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input
            label={t('newPassword')}
            type="password"
            autoComplete="new-password"
            hint={t('leaveBlank')}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          {changingPassword && (
            <Input label={t('confirmPassword')} type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          )}
          {needsCurrent && (
            <Input
              label={t('currentPassword')}
              type="password"
              autoComplete="current-password"
              hint={t('currentPasswordHint')}
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          )}
          <ErrorText>{error}</ErrorText>
          {done && <p className="text-sm font-semibold text-ok">{t('saved')}</p>}
          <Button type="submit" disabled={busy}>{t('save')}</Button>
        </form>
      </Card>
    </>
  )
}
