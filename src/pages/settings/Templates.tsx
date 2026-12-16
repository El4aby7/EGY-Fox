import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import type { WhatsAppTemplate } from '../../lib/types'
import { useI18n } from '../../i18n/I18nProvider'
import { Badge, Button, Card, ErrorText, Input, PageTitle, Toggle } from '../../components/ui'

type Draft = Pick<WhatsAppTemplate, 'name' | 'language' | 'body' | 'is_approved'>
const empty: Draft = { name: '', language: 'ar', body: '', is_approved: false }

// Owner registers the WhatsApp templates Meta approved.
export default function Templates() {
  const { t } = useI18n()
  const [rows, setRows] = useState<WhatsAppTemplate[]>([])
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('whatsapp_templates').select('*').order('name')
    setRows((data as WhatsAppTemplate[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const payload = { ...draft, name: draft.name.trim().toLowerCase(), language: draft.language.trim(), body: draft.body.trim() }
    const { error } =
      editing === 'new'
        ? await supabase.from('whatsapp_templates').insert(payload)
        : await supabase.from('whatsapp_templates').update(payload).eq('id', editing!)
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setEditing(null)
    await load()
  }

  const remove = async (row: WhatsAppTemplate) => {
    if (!window.confirm(t('confirmDelete'))) return
    await supabase.from('whatsapp_templates').delete().eq('id', row.id)
    await load()
  }

  const form = (
    <form onSubmit={save} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
        <Input
          label={t('templateName')}
          dir="ltr"
          required
          pattern="[a-z0-9_]+"
          placeholder="offer_followup"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <Input label={t('templateLang')} dir="ltr" required value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })} />
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-ink-soft">{t('templateBody')}</span>
        <textarea
          required
          rows={3}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink outline-none focus:border-gold"
        />
      </label>
      <div className="flex items-center gap-3 text-sm">
        <Toggle checked={draft.is_approved} onChange={(v) => setDraft({ ...draft, is_approved: v })} label={t('approved')} />
        {t('approved')}
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{t('save')}</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button>
      </div>
    </form>
  )

  return (
    <>
      <PageTitle
        action={
          editing === null && (
            <Button
              onClick={() => {
                setDraft(empty)
                setEditing('new')
              }}
            >
              {t('addTemplate')}
            </Button>
          )
        }
      >
        {t('templates')}
      </PageTitle>
      <p className="mb-4 max-w-2xl text-sm text-ink-soft">{t('templatesHint')}</p>

      {editing === 'new' && <Card className="mb-4">{form}</Card>}

      <Card className="divide-y divide-line p-0">
        {rows.length === 0 && <p className="p-5 text-sm text-ink-soft">{t('noTemplates')}</p>}
        {rows.map((row) =>
          editing === row.id ? (
            <div key={row.id} className="p-4">{form}</div>
          ) : (
            <div key={row.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-all font-semibold" dir="ltr">{row.name}</span>
                  <span className="text-xs text-ink-soft">{row.language}</span>
                  <span className="whitespace-nowrap">
                    <Badge tone={row.is_approved ? 'ok' : 'neutral'}>{row.is_approved ? t('approved') : t('notApproved')}</Badge>
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-soft">{row.body}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDraft({ name: row.name, language: row.language, body: row.body, is_approved: row.is_approved })
                    setEditing(row.id)
                  }}
                >
                  {t('edit')}
                </Button>
                <Button variant="danger" onClick={() => void remove(row)}>{t('delete')}</Button>
              </div>
            </div>
          ),
        )}
      </Card>
    </>
  )
}
