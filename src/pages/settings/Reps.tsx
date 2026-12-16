import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { callFunction, supabase } from '../../lib/supabase'
import type { Profile } from '../../lib/types'
import { isOnlineNow, useNow } from '../../lib/presence'
import { useAuth } from '../../auth/AuthProvider'
import { useI18n } from '../../i18n/I18nProvider'
import type { StringKey } from '../../i18n/strings'
import { Badge, Button, Card, ErrorText, Input, PageTitle, Spinner, Toggle } from '../../components/ui'

export default function Reps() {
  const { t } = useI18n()
  const { profile: me } = useAuth()
  const now = useNow()
  const [people, setPeople] = useState<Profile[] | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('profiles').select('*').order('role').order('created_at')
    if (error) setError(t('errorGeneric'))
    setPeople((data as Profile[]) ?? [])
  }, [t])

  useEffect(() => {
    void load()
    const channel = supabase
      .channel('settings-profiles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => void load())
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [load])

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id)
    setError('')
    try {
      await fn()
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errorGeneric'))
    } finally {
      setBusyId(null)
    }
  }

  const setActive = (p: Profile, active: boolean) => {
    if (!active && !confirm(t('confirmDeactivate'))) return
    void run(p.id, () => callFunction('admin-users', { action: 'set_active', user_id: p.id, active }))
  }

  const setReceive = (p: Profile, value: boolean) =>
    run(p.id, async () => {
      const { error } = await supabase.from('profiles').update({ receive_when_active: value }).eq('id', p.id)
      if (error) throw error
    })

  const changePassword = (p: Profile) => {
    const password = prompt(`${t('newPassword')} (${t('passwordMin')})`)
    if (!password) return
    void run(p.id, () => callFunction('admin-users', { action: 'set_password', user_id: p.id, password }))
  }

  return (
    <>
      <PageTitle action={<Button onClick={() => setShowForm((s) => !s)}>{showForm ? t('cancel') : `+ ${t('addRep')}`}</Button>}>
        {t('reps')}
      </PageTitle>

      {showForm && (
        <AddRepForm
          onDone={async () => {
            setShowForm(false)
            await load()
          }}
        />
      )}

      <ErrorText>{error}</ErrorText>
      <p className="mb-4 mt-2 text-sm text-ink-soft">{t('receiveWhenActiveHint')}</p>

      {!people ? (
        <Spinner />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="block w-full text-sm md:table">
            <thead className="hidden bg-cream text-ink-soft md:table-header-group">
              <tr className="text-start">
                <th className="px-4 py-3 text-start font-medium">{t('fullName')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('status')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('receiveWhenActive')}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="block divide-y divide-line md:table-row-group">
              {people.map((p) => {
                const isMe = p.id === me?.id
                const busy = busyId === p.id
                return (
                  <tr key={p.id} className={`flex flex-col gap-3 p-4 md:table-row md:p-0 ${p.is_active ? '' : 'opacity-60'}`}>
                    <td className="block md:table-cell md:px-4 md:py-3">
                      <div className="font-semibold">
                        {p.full_name || '—'} {isMe && <span className="text-xs text-ink-soft">({t('you')})</span>}
                      </div>
                      <div className="text-xs text-ink-soft" dir="ltr">{p.email}</div>
                    </td>
                    <td className="block md:table-cell md:px-4 md:py-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={p.role === 'owner' ? 'gold' : 'neutral'}>{t(p.role)}</Badge>
                        <Badge tone={p.is_active ? 'ok' : 'danger'}>{p.is_active ? t('active') : t('inactive')}</Badge>
                        {p.is_active && <Badge tone={isOnlineNow(p, now) ? 'ok' : 'neutral'}>{isOnlineNow(p, now) ? t('online') : t('offline')}</Badge>}
                      </div>
                    </td>
                    <td className="block md:table-cell md:px-4 md:py-3">
                      {p.role === 'rep' && (
                        <div className="flex items-center gap-3">
                        <Toggle
                          checked={p.receive_when_active}
                          disabled={busy || !p.is_active}
                          onChange={(v) => void setReceive(p, v)}
                          label={t('receiveWhenActive')}
                        />
                        <span className="text-sm text-ink-soft md:hidden">{t('receiveWhenActive')}</span>
                        </div>
                      )}
                    </td>
                    <td className="block md:table-cell md:px-4 md:py-3">
                      {p.role === 'rep' && (
                        <div className="flex flex-wrap gap-2 md:justify-end">
                          <Button variant="ghost" disabled={busy} onClick={() => changePassword(p)}>
                            {t('resetPassword')}
                          </Button>
                          {p.is_active ? (
                            <Button variant="danger" disabled={busy} onClick={() => setActive(p, false)}>
                              {t('deactivate')}
                            </Button>
                          ) : (
                            <Button variant="ghost" disabled={busy} onClick={() => setActive(p, true)}>
                              {t('reactivate')}
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

function AddRepForm({ onDone }: { onDone: () => Promise<void> }) {
  const { t } = useI18n()
  const [full_name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [receive, setReceive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await callFunction('admin-users', { action: 'create', full_name, email, password, receive_when_active: receive })
      await onDone()
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      const known: Record<string, StringKey> = {
        invalid_email: 'invalidEmail',
        email_domain_invalid: 'emailDomainInvalid',
        email_taken: 'emailTaken',
        weak_password: 'passwordMin',
      }
      setError(t(known[code] ?? 'errorGeneric'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mb-6">
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
        <Input label={t('fullName')} required value={full_name} onChange={(e) => setName(e.target.value)} />
        <Input label={t('email')} type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label={t('password')} type="text" dir="ltr" required minLength={8} hint={t('passwordMin')} value={password} onChange={(e) => setPassword(e.target.value)} />
        <label className="flex items-center gap-3 text-sm md:col-span-2">
          <Toggle checked={receive} onChange={setReceive} label={t('receiveWhenActive')} />
          {t('receiveWhenActive')}
        </label>
        <div className="flex justify-end">
          <Button type="submit" disabled={busy}>{t('add')}</Button>
        </div>
        <div className="md:col-span-3">
          <ErrorText>{error}</ErrorText>
        </div>
      </form>
    </Card>
  )
}
