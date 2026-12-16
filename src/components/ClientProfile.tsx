import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { CUSTOMER_TYPES, type Category, type Client, type CustomerType, type Interest } from '../lib/types'
import { localName } from '../lib/names'
import { normalizePhone } from '../lib/phone'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Button, ErrorText, Input } from './ui'

const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-gold focus:ring-2 focus:ring-gold-light'

export function CategoryChip({ category }: { category?: Category | null }) {
  const { lang } = useI18n()
  if (!category) return null
  return (
    <span
      className="inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-xs font-semibold"
      style={{ backgroundColor: `${category.color}26`, color: category.color }}
    >
      {localName(category, lang)}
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
  const [phoneError, setPhoneError] = useState('')
  const interests = useInterests()
  const [adding, setAdding] = useState<string | null>(null)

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
    setError('')
    setSaved(false)
    const phone = normalizePhone(draft.phone)
    if (phone === null) return setPhoneError(t('invalidPhone'))
    setPhoneError('')
    setBusy(true)
    const { error } = await supabase
      .from('clients')
      .update({ ...draft, name: draft.name.trim(), phone, city: draft.city.trim() })
      .eq('id', client.id)
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setDraft((d) => ({ ...d, phone }))
    setSaved(true)
    onSaved?.()
  }

  const resolve = async (same: boolean) => {
    const { error } = await supabase.rpc('resolve_duplicate', { p_client: client.id, p_same: same })
    if (error) return setError(t('errorGeneric'))
    onSaved?.()
  }

  const toggleInterest = (id: string) =>
    setDraft((d) => ({ ...d, interests: d.interests.includes(id) ? d.interests.filter((x) => x !== id) : [...d.interests, id] }))

  // Add a new "Interested in" option on the spot (saved in the user's language) and tick it.
  const addInterest = async () => {
    const name = (adding ?? '').trim()
    if (!name || !profile) return
    const row = lang === 'ar' ? { name, name_ar: name } : { name, name_ar: '' }
    const { data, error } = await supabase
      .from('interests')
      .insert({ ...row, created_by: profile.id, sort_order: (interests?.length ?? 0) + 1 })
      .select('id')
      .single()
    if (error) return setError(t('errorGeneric'))
    setAdding(null)
    setDraft((d) => ({ ...d, interests: [...d.interests, (data as { id: string }).id] }))
  }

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
        <Input
          label={t('phone')}
          dir="ltr"
          inputMode="tel"
          placeholder="01012345678"
          hint={phoneError ? undefined : t('phoneHint')}
          value={draft.phone}
          onChange={(e) => {
            setDraft({ ...draft, phone: e.target.value })
            if (phoneError) setPhoneError('')
          }}
          onBlur={() => setPhoneError(normalizePhone(draft.phone) === null ? t('invalidPhone') : '')}
        />
        <ErrorText>{phoneError}</ErrorText>
        <Input label={t('city')} value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })} />

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-ink-soft">{t('category')}</span>
          <select className={field} value={draft.category_id ?? ''} onChange={(e) => setDraft({ ...draft, category_id: e.target.value || null })}>
            <option value="">{t('noCategory')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{localName(c, lang)}</option>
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
            {(interests ?? []).map((i) => {
              const on = draft.interests.includes(i.id)
              return (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => toggleInterest(i.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${on ? 'border-gold bg-gold-light text-gold-dark' : 'border-line text-ink-soft hover:border-gold'}`}
                >
                  {localName(i, lang)}
                </button>
              )
            })}
            {adding === null ? (
              <button
                type="button"
                onClick={() => setAdding('')}
                className="rounded-full border border-dashed border-gold px-3 py-1 text-xs font-semibold text-gold-dark hover:bg-gold-light"
              >
                + {t('addInterest')}
              </button>
            ) : (
              <span className="flex w-full items-center gap-2">
                <input
                  autoFocus
                  value={adding}
                  onChange={(e) => setAdding(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void addInterest()
                    }
                  }}
                  placeholder={t('interestName')}
                  className={field}
                />
                <Button type="button" className="px-3 py-1.5" onClick={() => void addInterest()}>{t('add')}</Button>
                <button type="button" onClick={() => setAdding(null)} className="text-ink-soft hover:text-ink" aria-label={t('cancel')}>✕</button>
              </span>
            )}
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

// The "Interested in" options, kept live (a new option added by anyone shows up everywhere).
export function useInterests() {
  const [items, setItems] = useState<Interest[] | null>(null)
  useEffect(() => {
    const load = () =>
      supabase
        .from('interests')
        .select('*')
        .order('sort_order')
        .order('created_at')
        .then(({ data }) => setItems((data as Interest[]) ?? []))
    void load()
    const ch = supabase
      .channel(`interests-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'interests' }, () => void load())
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [])
  return items
}
