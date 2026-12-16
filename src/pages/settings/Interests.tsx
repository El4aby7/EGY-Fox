import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import type { Interest } from '../../lib/types'
import { useAuth } from '../../auth/AuthProvider'
import { localName } from '../../lib/names'
import { useI18n } from '../../i18n/I18nProvider'
import { Button, Card, ErrorText, Input, PageTitle, Spinner } from '../../components/ui'

type Draft = Pick<Interest, 'name' | 'name_ar' | 'sort_order'>
const empty: Draft = { name: '', name_ar: '', sort_order: 0 }

// "Interested in" options. Everyone can add; the owner can change any, a rep only the ones they added.
export default function Interests() {
  const { t, lang } = useI18n()
  const { profile, isOwner } = useAuth()
  const canChange = (x: Interest) => isOwner || x.created_by === profile?.id
  const [items, setItems] = useState<Interest[] | null>(null)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('interests').select('*').order('sort_order').order('created_at')
    setItems((data as Interest[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const startNew = () => {
    setDraft({ ...empty, sort_order: (items?.length ?? 0) + 1 })
    setEditing('new')
  }

  const startEdit = (c: Interest) => {
    setDraft({ name: c.name, name_ar: c.name_ar, sort_order: c.sort_order })
    setEditing(c.id)
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const en = draft.name.trim()
    const ar = draft.name_ar.trim()
    if (!en && !ar) return setError(t('nameOneRequired'))
    setBusy(true)
    // `name` is the English name, or the Arabic one when only Arabic was given.
    const payload = { ...draft, name: en || ar, name_ar: ar }
    const { error } =
      editing === 'new'
        ? await supabase.from('interests').insert({ ...payload, created_by: profile?.id })
        : await supabase.from('interests').update(payload).eq('id', editing!)
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setEditing(null)
    await load()
  }

  const remove = async (c: Interest) => {
    if (!confirm(t('confirmDelete'))) return
    const { error } = await supabase.from('interests').delete().eq('id', c.id)
    if (error) return setError(t('errorGeneric'))
    await load()
  }

  const form = (
    <form onSubmit={save} className="grid items-end gap-3 md:grid-cols-[1fr_1fr_6rem_auto]">
      <Input label={t('nameArabic')} dir="rtl" value={draft.name_ar} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} />
      <Input label={t('nameEnglish')} dir="ltr" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <Input label={t('order')} type="number" value={draft.sort_order} onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{t('save')}</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button>
      </div>
    </form>
  )

  return (
    <>
      <PageTitle action={editing === null && <Button onClick={startNew}>+ {t('addInterest')}</Button>}>{t('interestsPage')}</PageTitle>
      <p className="mb-4 text-sm text-ink-soft">{t('interestsHelp')}</p>
      <ErrorText>{error}</ErrorText>
      {editing === 'new' && <Card className="mb-4">{form}</Card>}

      {!items ? (
        <Spinner />
      ) : (
        <Card className="divide-y divide-line p-0">
          {items.map((c) =>
            editing === c.id ? (
              <div key={c.id} className="p-4">{form}</div>
            ) : (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold">{localName(c, lang)}</span>
                  {lang === 'ar' && c.name_ar && c.name !== c.name_ar && <span className="text-xs text-ink-soft" dir="ltr">{c.name}</span>}
                  {lang !== 'ar' && c.name_ar && <span className="text-xs text-ink-soft" dir="rtl">{c.name_ar}</span>}
                </div>
                {canChange(c) ? (
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => startEdit(c)}>{t('edit')}</Button>
                    <Button variant="danger" onClick={() => void remove(c)}>{t('delete')}</Button>
                  </div>
                ) : (
                  <span className="text-xs text-ink-soft">{t('ownerOnlyEdit')}</span>
                )}
              </div>
            ),
          )}
        </Card>
      )}
    </>
  )
}
