import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import type { Category } from '../../lib/types'
import { localName } from '../../lib/names'
import { useI18n } from '../../i18n/I18nProvider'
import { Button, Card, ErrorText, Input, PageTitle, Spinner } from '../../components/ui'

type Draft = Pick<Category, 'name' | 'name_ar' | 'color' | 'sort_order'>
const empty: Draft = { name: '', name_ar: '', color: '#B08D57', sort_order: 0 }

export default function Categories() {
  const { t, lang } = useI18n()
  const [items, setItems] = useState<Category[] | null>(null)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('categories').select('*').order('sort_order').order('created_at')
    setItems((data as Category[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const startNew = () => {
    setDraft({ ...empty, sort_order: (items?.length ?? 0) + 1 })
    setEditing('new')
  }

  const startEdit = (c: Category) => {
    setDraft({ name: c.name, name_ar: c.name_ar, color: c.color, sort_order: c.sort_order })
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
        ? await supabase.from('categories').insert(payload)
        : await supabase.from('categories').update(payload).eq('id', editing!)
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setEditing(null)
    await load()
  }

  const remove = async (c: Category) => {
    if (!confirm(t('confirmDelete'))) return
    const { error } = await supabase.from('categories').delete().eq('id', c.id)
    if (error) return setError(t('errorGeneric'))
    await load()
  }

  const form = (
    <form onSubmit={save} className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto_6rem_auto]">
      <Input label={t('nameArabic')} dir="rtl" value={draft.name_ar} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} />
      <Input label={t('nameEnglish')} dir="ltr" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-ink-soft">{t('color')}</span>
        <input type="color" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value.toUpperCase() })} className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-surface" />
      </label>
      <Input label={t('order')} type="number" value={draft.sort_order} onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{t('save')}</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button>
      </div>
    </form>
  )

  return (
    <>
      <PageTitle action={editing === null && <Button onClick={startNew}>+ {t('addCategory')}</Button>}>{t('categories')}</PageTitle>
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
                  <span className="h-4 w-4 rounded-full" style={{ backgroundColor: c.color }} />
                  <span className="font-semibold">{localName(c, lang)}</span>
                  {lang === 'ar' && c.name_ar && c.name !== c.name_ar && <span className="text-xs text-ink-soft" dir="ltr">{c.name}</span>}
                  {lang !== 'ar' && c.name_ar && <span className="text-xs text-ink-soft" dir="rtl">{c.name_ar}</span>}
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => startEdit(c)}>{t('edit')}</Button>
                  <Button variant="danger" onClick={() => void remove(c)}>{t('delete')}</Button>
                </div>
              </div>
            ),
          )}
        </Card>
      )}
    </>
  )
}
