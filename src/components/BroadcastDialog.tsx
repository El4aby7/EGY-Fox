import { useEffect, useState, type FormEvent } from 'react'
import { kickDelivery, supabase } from '../lib/supabase'
import type { BroadcastOutcome, Conversation, WhatsAppTemplate } from '../lib/types'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import type { StringKey } from '../i18n/strings'
import { Button, Card, ErrorText } from './ui'
import { PlatformTag } from './PlatformTag'

const WINDOW_MS = 24 * 60 * 60 * 1000
const inWindow = (c: Conversation) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < WINDOW_MS

type ReportRow = { outcome: BroadcastOutcome; conversation: { client: { name: string; external_id: string; platform: Conversation['client']['platform'] } } | null }

// One message to many chats. The server applies the platform rules; this shows a preview and the report.
export default function BroadcastDialog({ convs, onClose }: { convs: Conversation[]; onClose: () => void }) {
  const { profile, isOwner } = useAuth()
  const { t } = useI18n()
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([])
  const [templateId, setTemplateId] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<ReportRow[] | null>(null)

  useEffect(() => {
    supabase
      .from('whatsapp_templates')
      .select('*')
      .eq('is_approved', true)
      .order('name')
      .then(({ data }) => setTemplates((data as WhatsAppTemplate[]) ?? []))
  }, [])

  const mine = convs.filter((c) => isOwner || c.assigned_rep_id === profile?.id)
  const open = mine.filter(inWindow)
  const waClosed = mine.filter((c) => !inWindow(c) && c.client.platform === 'whatsapp')
  const otherClosed = mine.filter((c) => !inWindow(c) && c.client.platform !== 'whatsapp')
  const sendCount = open.length + (templateId ? waClosed.length : 0)
  const skipCount = convs.length - sendCount

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { data, error } = await supabase.rpc('send_broadcast', {
      p_convs: convs.map((c) => c.id),
      p_body: body,
      p_template: templateId || null,
    })
    if (error) {
      setBusy(false)
      return setError(t('errorGeneric'))
    }
    const { data: rows } = await supabase
      .from('broadcast_recipients')
      .select('outcome, conversation:conversations(client:clients(name, external_id, platform))')
      .eq('broadcast_id', data as string)
    setBusy(false)
    kickDelivery()
    setReport((rows as unknown as ReportRow[]) ?? [])
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-full w-full max-w-lg overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <Card>
          {report ? (
            <Report rows={report} onClose={onClose} />
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <h2 className="font-display text-lg font-semibold">
                {t('bulkTitle')} · {convs.length}
              </h2>
              <p className="text-sm text-ink-soft">{t('bulkRules')}</p>

              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg bg-ok/10 p-3">
                  <div className="text-ink-soft">{t('willSend')}</div>
                  <div className="text-2xl font-bold tabular-nums text-ok">{sendCount}</div>
                </div>
                <div className="rounded-lg bg-danger/10 p-3">
                  <div className="text-ink-soft">{t('willSkip')}</div>
                  <div className="text-2xl font-bold tabular-nums text-danger">{skipCount}</div>
                  <div className="mt-1 space-y-0.5 text-xs text-ink-soft">
                    {otherClosed.length > 0 && <div>{t('oc_skipped_window')}: {otherClosed.length}</div>}
                    {!templateId && waClosed.length > 0 && <div>{t('needTemplate')}: {waClosed.length}</div>}
                    {convs.length - mine.length > 0 && <div>{t('oc_skipped_not_allowed')}: {convs.length - mine.length}</div>}
                  </div>
                </div>
              </div>

              <label className="block text-sm">
                <span className="mb-1 block font-medium text-ink-soft">{t('messageText')}</span>
                <textarea
                  required
                  rows={4}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full rounded-lg border border-line bg-surface px-3 py-2 outline-none focus:border-gold"
                />
              </label>

              {waClosed.length > 0 && (
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-ink-soft">{t('waTemplate')}</span>
                  <select
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                    className="w-full rounded-lg border border-line bg-surface px-3 py-2 outline-none focus:border-gold"
                  >
                    <option value="">{t('noTemplate')}</option>
                    {templates.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {tp.name} ({tp.language})
                      </option>
                    ))}
                  </select>
                  {templateId && (
                    <p className="mt-1 rounded-lg bg-cream p-2 text-xs text-ink-soft">{templates.find((x) => x.id === templateId)?.body}</p>
                  )}
                </label>
              )}

              <ErrorText>{error}</ErrorText>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
                <Button type="submit" disabled={busy || !body.trim() || sendCount === 0}>
                  {t('send')} ({sendCount})
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  )
}

function Report({ rows, onClose }: { rows: ReportRow[]; onClose: () => void }) {
  const { t } = useI18n()
  const sent = rows.filter((r) => r.outcome === 'sent' || r.outcome === 'sent_template')
  const skipped = rows.filter((r) => !sent.includes(r))
  return (
    <div className="space-y-4">
      <h2 className="font-display text-lg font-semibold">{t('report')}</h2>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-ok/10 p-3">
          <div className="text-ink-soft">{t('sentCount')}</div>
          <div className="text-2xl font-bold tabular-nums text-ok">{sent.length}</div>
        </div>
        <div className="rounded-lg bg-danger/10 p-3">
          <div className="text-ink-soft">{t('skippedCount')}</div>
          <div className="text-2xl font-bold tabular-nums text-danger">{skipped.length}</div>
        </div>
      </div>
      {skipped.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {skipped.map((r, i) => (
            <li key={i} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">
                <span className="font-semibold">{r.conversation?.client.name || r.conversation?.client.external_id || '—'}</span>
                {r.conversation && <span className="ms-2"><PlatformTag platform={r.conversation.client.platform} /></span>}
              </span>
              <span className="shrink-0 text-xs text-danger">{t(`oc_${r.outcome}` as StringKey)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button onClick={onClose}>{t('done')}</Button>
      </div>
    </div>
  )
}
