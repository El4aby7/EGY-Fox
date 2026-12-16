import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { CUSTOMER_TYPES, INTERESTS, type Category, type Client, type CustomerType, type Interest } from '../lib/types'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Button, ErrorText, Input } from './ui'

const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-gold focus:ring-2 focus:ring-gold-light'

export function CategoryChip({ category }: { category?: Category | null }) {
  if (!category) return null
  return (
    <span
      className="inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-xs font-semibold"
      style={{ backgroundColor: `${category.color}26`, color: category.color }}
    >
      {category.name}
    </span>
  )
}

// The client's profile, filled in from the chat so nobody has to reread it.
export default function ClientProfile({ client, categories, onSaved }: { client: Client; categories: Category[]; onSaved?: () => void }) {
  const { profile, isOwner } = useAuth()
  const { t, lang } = useI18n()
  const canEdit = isOwner || client.rep_id === profile?.id
  const [draft, setDraft] = useState(() => pickDraft(client))
  const [original, setOriginal] = useState<Client | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  // Reset only when a different client opens or the profile was saved somewhere,
  // not on every new message (that would wipe what the rep is typing).
  useEffect(() => {
    setDraft(pickDraft(client))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.id, client.updated_at])

  // The owner sees which client this one may duplicate (reps can't read other reps' clients).
  useEffect(() => {
    if (!isOwner || client.duplicate_status !== 'pending' || !client.duplicate_of) {
      setOriginal(null)
      return
    }
    supabase
      .from('clients')
      .select('*')
      .eq('id', client.duplicate_of)
      .maybeSingle()
      .then(({ data }) => setOriginal(data as Client | null))
  }, [isOwner, client.duplicate_status, client.duplicate_of])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    setSaved(false)
    const { error } = await supabase
      .from('clients')
      .update({ ...draft, name: draft.name.trim(), phone: draft.phone.trim(), city: draft.city.trim() })
      .eq('id', client.id)
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setSaved(true)
    onSaved?.()
  }

  const resolve = async (same: boolean) => {
    const { error } = await supabase.rpc('resolve_duplicate', { p_client: client.id, p_same: same })
    if (error) return setError(t('errorGeneric'))
    onSaved?.()
  }

  const toggleInterest = (i: Interest) =>
    setDraft((d) => ({ ...d, interests: d.interests.includes(i) ? d.interests.filter((x) => x !== i) : [...d.interests, i] }))

  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <form onSubmit={save} className="space-y-3">
      {client.duplicate_status === 'pending' && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm">
          <div className="font-semibold text-danger">{t('possibleDuplicate')}</div>
          {original && (
            <div className="mt-1 text-ink-soft">
              {t('duplicateOf')}: <span className="font-semibold text-ink">{original.name}</span> ({original.platform}
              {original.phone ? ` · ${original.phone}` : ''})
            </div>
          )}
          {isOwner && (
            <div className="mt-2 flex gap-2">
              <Button type="button" className="px-3 py-1" onClick={() => void resolve(true)}>{t('samePerson')}</Button>
              <Button type="button" variant="ghost" className="px-3 py-1" onClick={() => void resolve(false)}>{t('notDuplicate')}</Button>
            </div>
          )}
        </div>
      )}

      <fieldset disabled={!canEdit} className="space-y-3">
        <Input label={t('clientName')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <Input label={t('phone')} dir="ltr" inputMode="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
        <Input label={t('city')} value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })} />

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-ink-soft">{t('category')}</span>
          <select className={field} value={draft.category_id ?? ''} onChange={(e) => setDraft({ ...draft, category_id: e.target.value || null })}>
            <option value="">{t('noCategory')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-ink-soft">{t('customerType')}</span>
          <select
            className={field}
            value={draft.customer_type ?? ''}
            onChange={(e) => setDraft({ ...draft, customer_type: (e.target.value || null) as CustomerType | null })}
          >
            <option value="">{t('notSet')}</option>
            {CUSTOMER_TYPES.map((ct) => (
              <option key={ct} value={ct}>{t(`ct_${ct}`)}</option>
            ))}
          </select>
        </label>

        <div className="text-sm">
          <span className="mb-1 block font-medium text-ink-soft">{t('interests')}</span>
          <div className="flex flex-wrap gap-2">
            {INTERESTS.map((i) => {
              const on = draft.interests.includes(i)
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => toggleInterest(i)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${on ? 'border-gold bg-gold-light text-gold-dark' : 'border-line text-ink-soft hover:border-gold'}`}
                >
                  {t(`int_${i}`)}
                </button>
              )
            })}
          </div>
        </div>

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-ink-soft">{t('notes')}</span>
          <textarea rows={4} className={field} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </label>
      </fieldset>

      <div className="space-y-0.5 text-xs text-ink-soft">
        <div>{t('createdAt')}: {date(client.created_at)}</div>
        {client.updated_at && <div>{t('lastEdited')}: {date(client.updated_at)}</div>}
      </div>

      <ErrorText>{error}</ErrorText>
      {saved && <p className="text-sm font-semibold text-ok">{t('saved')}</p>}
      {canEdit && <Button type="submit" disabled={busy} className="w-full">{t('save')}</Button>}
    </form>
  )
}

function pickDraft(c: Client) {
  return {
    name: c.name,
    phone: c.phone,
    city: c.city,
    customer_type: c.customer_type,
    interests: c.interests,
    notes: c.notes,
    category_id: c.category_id,
  }
}
