import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { kickDelivery, supabase } from '../lib/supabase'
import { localName } from '../lib/names'
import type { StringKey } from '../i18n/strings'
import { useSearchParams } from 'react-router-dom'
import { PLATFORMS, type Category, type Conversation, type Message, type Platform, type Profile, type WhatsAppTemplate } from '../lib/types'
import { useCategories } from '../lib/useCategories'
import { PlatformTag, platformStyle } from '../components/PlatformTag'
import ClientProfile, { CategoryChip } from '../components/ClientProfile'
import BroadcastDialog from '../components/BroadcastDialog'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Button, Card, ErrorText, Input, Spinner } from '../components/ui'

const WINDOW_MS = 24 * 60 * 60 * 1000

function useTimeFormat() {
  const { lang } = useI18n()
  return useMemo(() => {
    const locale = lang === 'ar' ? 'ar-EG' : 'en-GB'
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
    return (iso: string) => {
      const d = new Date(iso)
      return d.toDateString() === new Date().toDateString() ? time.format(d) : day.format(d)
    }
  }, [lang])
}

export default function Inbox() {
  const { profile, isOwner } = useAuth()
  const { t, lang } = useI18n()
  const fmt = useTimeFormat()
  const [status, setStatus] = useState<'open' | 'closed'>('open')
  const [repFilter, setRepFilter] = useState<string>('all') // owner: 'all' | 'waiting' | rep id
  const [query, setQuery] = useState('')
  const [convs, setConvs] = useState<Conversation[] | null>(null)
  const [people, setPeople] = useState<Profile[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showSim, setShowSim] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [showBulk, setShowBulk] = useState(false)
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const exitSelect = () => {
    setSelectMode(false)
    setPicked([])
  }
  const [catFilter, setCatFilter] = useState<string>('all') // 'all' | 'none' | category id
  const categories = useCategories()
  const [params, setParams] = useSearchParams()

  // Deep link from the Overview (owner): #/inbox?rep=<rep id | 'waiting'> → open chats of that rep.
  useEffect(() => {
    const rep = params.get('rep')
    if (!rep || !isOwner) return
    setStatus('open')
    setRepFilter(rep)
    setParams({}, { replace: true })
  }, [params, setParams, isOwner])

  // Deep link from the Clients page: #/inbox?chat=<conversation id>
  useEffect(() => {
    const id = params.get('chat')
    if (!id) return
    supabase
      .from('conversations')
      .select('status')
      .eq('id', id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setStatus(data.status as 'open' | 'closed')
          setSelectedId(id)
        }
        setParams({}, { replace: true })
      })
  }, [params, setParams])

  useEffect(() => {
    kickDelivery()
  }, [])

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('conversations')
      .select('*, client:clients(*)')
      .eq('status', status)
      .order('last_message_at', { ascending: false })
      .limit(300)
    setConvs((data as Conversation[]) ?? [])
  }, [status])

  useEffect(() => {
    void load()
    let timer: number | undefined
    const reload = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void load(), 250)
    }
    const ch = supabase
      .channel('inbox-conversations')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, reload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'clients' }, reload)
      .subscribe()
    return () => {
      window.clearTimeout(timer)
      void supabase.removeChannel(ch)
    }
  }, [load])

  useEffect(() => {
    if (!isOwner) return
    supabase
      .from('profiles')
      .select('*')
      .eq('role', 'rep') // only reps take chats; owners never appear in rep filters/reassign
      .eq('is_active', true)
      .order('full_name')
      .then(({ data }) => setPeople((data as Profile[]) ?? []))
  }, [isOwner])

  const nameOf = (id: string | null) => {
    const p = people.find((x) => x.id === id)
    return p ? p.full_name || p.email : '—'
  }

  const visible = (convs ?? []).filter((c) => {
    if (isOwner && repFilter === 'waiting' && c.assigned_rep_id !== null) return false
    if (isOwner && repFilter !== 'all' && repFilter !== 'waiting' && c.assigned_rep_id !== repFilter) return false
    if (catFilter === 'none' && c.client.category_id) return false
    if (catFilter !== 'all' && catFilter !== 'none' && c.client.category_id !== catFilter) return false
    const q = query.trim().toLowerCase()
    return !q || c.client.name.toLowerCase().includes(q) || c.client.external_id.toLowerCase().includes(q)
  })
  const selected = (convs ?? []).find((c) => c.id === selectedId) ?? null

  if (!profile) return null

  return (
    <div className="-m-4 flex h-[calc(100%+2rem)] md:-m-8 md:h-[calc(100%+4rem)]">
      {/* Chat list */}
      <section className={`${selected ? 'hidden md:flex' : 'flex'} w-full flex-col border-line bg-surface md:w-80 md:border-e lg:w-96`}>
        <div className="space-y-2 border-b border-line p-3">
          <div className="flex items-center gap-2">
            <div className="flex flex-1 rounded-lg bg-cream p-1 text-sm">
              {(['open', 'closed'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setStatus(s)}
                  className={`flex-1 rounded-md px-3 py-1 font-semibold transition ${status === s ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft'}`}
                >
                  {s === 'open' ? t('filterOpen') : t('filterClosed')}
                </button>
              ))}
            </div>
            <Button variant={selectMode ? 'primary' : 'ghost'} className="px-3" onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
              {t('select')}
            </Button>
            {isOwner && (
              <Button variant="ghost" className="px-3" onClick={() => setShowSim(true)} title={t('simulate')}>
                +
              </Button>
            )}
          </div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search')}
            className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-gold"
          />
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-gold"
          >
            <option value="all">{t('allCategories')}</option>
            <option value="none">{t('noCategory')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{localName(c, lang)}</option>
            ))}
          </select>
          {isOwner && (
            <select
              value={repFilter}
              onChange={(e) => setRepFilter(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-gold"
            >
              <option value="all">{t('allReps')}</option>
              <option value="waiting">{t('waiting')}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name || p.email}
                </option>
              ))}
            </select>
          )}
        </div>

        {selectMode && (
          <div className="flex items-center gap-2 border-b border-line bg-cream px-3 py-2 text-sm">
            <span className="font-semibold tabular-nums">{picked.length}</span>
            <span className="text-ink-soft">{t('selectedCount')}</span>
            <button onClick={() => setPicked(visible.map((c) => c.id))} className="font-semibold text-gold-dark hover:underline">
              {t('selectAll')}
            </button>
            <Button className="ms-auto px-3 py-1" disabled={picked.length === 0} onClick={() => setShowBulk(true)}>
              {t('messageSelected')}
            </Button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {convs === null && (
            <div className="flex justify-center p-6">
              <Spinner />
            </div>
          )}
          {convs !== null && visible.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{t('noChats')}</p>}
          {visible.map((c) => (
            <button
              key={c.id}
              onClick={() => (selectMode ? togglePick(c.id) : setSelectedId(c.id))}
              className={`block w-full border-b border-line px-4 py-3 text-start transition hover:bg-cream ${(selectMode ? picked.includes(c.id) : c.id === selectedId) ? 'bg-gold-light' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`flex min-w-0 items-center gap-2 ${c.unread_count ? 'font-bold' : 'font-semibold'}`}>
                  {selectMode && (
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${picked.includes(c.id) ? 'border-gold bg-gold text-white' : 'border-line'}`}>
                      {picked.includes(c.id) && '✓'}
                    </span>
                  )}
                  <span className="truncate">{c.client.name || c.client.external_id}</span>
                </span>
                <span className="shrink-0 text-xs text-ink-soft">{fmt(c.last_message_at)}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <span className="truncate text-sm text-ink-soft">{c.last_message_preview}</span>
                {c.unread_count > 0 && (
                  <span className="shrink-0 rounded-full bg-gold px-2 text-xs font-bold text-white">{c.unread_count}</span>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <PlatformTag platform={c.client.platform} />
                  <CategoryChip category={categories.find((x) => x.id === c.client.category_id)} />
                  {c.client.duplicate_status === 'pending' && <span className="text-xs font-bold text-danger" title={t('possibleDuplicate')}>⚠</span>}
                </span>
                {isOwner && (
                  <span className={`truncate text-xs ${c.assigned_rep_id ? 'text-ink-soft' : 'font-semibold text-danger'}`}>
                    {c.assigned_rep_id ? nameOf(c.assigned_rep_id) : t('waiting')}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Thread */}
      <section className={`${selected ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {selected ? (
          <Thread key={selected.id} conv={selected} people={people} categories={categories} onBack={() => setSelectedId(null)} onChanged={load} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-ink-soft">{t('selectChat')}</div>
        )}
      </section>

      {showSim && <SimulateDialog onClose={() => setShowSim(false)} />}
      {showBulk && (
        <BroadcastDialog
          convs={(convs ?? []).filter((c) => picked.includes(c.id))}
          onClose={() => {
            setShowBulk(false)
            exitSelect()
            void load()
          }}
        />
      )}
    </div>
  )
}

function Thread({ conv, people, categories, onBack, onChanged }: { conv: Conversation; people: Profile[]; categories: Category[]; onBack: () => void; onChanged: () => void }) {
  const [showProfile, setShowProfile] = useState(() => window.innerWidth >= 1280)
  const { profile, isOwner } = useAuth()
  const { t } = useI18n()
  const fmt = useTimeFormat()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Answering a comment: the composer sends a public or private reply to it instead of a DM.
  const [replyTo, setReplyTo] = useState<{ id: string; private: boolean; body: string } | null>(null)
  const draftBox = useRef<HTMLTextAreaElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const isMine = conv.assigned_rep_id === profile?.id
  // WhatsApp after the 24 hours: an approved template can still be sent from here.
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([])
  const [templateId, setTemplateId] = useState('')
  useEffect(() => {
    if (conv.client.platform !== 'whatsapp') return
    supabase
      .from('whatsapp_templates')
      .select('*')
      .eq('is_approved', true)
      .order('name')
      .then(({ data }) => setTemplates((data as WhatsAppTemplate[]) ?? []))
  }, [conv.client.platform])

  useEffect(() => {
    let alive = true
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conv.id)
      .order('created_at')
      .then(({ data }) => alive && setMessages((data as Message[]) ?? []))
    const ch = supabase
      .channel(`thread-${conv.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conv.id}` },
        (payload) => setMessages((m) => (m && !m.some((x) => x.id === payload.new.id) ? [...m, payload.new as Message] : m)),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conv.id}` },
        (payload) => setMessages((m) => m && m.map((x) => (x.id === payload.new.id ? (payload.new as Message) : x))),
      )
      .subscribe()
    return () => {
      alive = false
      void supabase.removeChannel(ch)
    }
  }, [conv.id])

  // Opening your own chat marks it read.
  useEffect(() => {
    if (isMine && conv.unread_count > 0) void supabase.rpc('mark_read', { p_conv: conv.id }).then()
  }, [isMine, conv.id, conv.unread_count])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  const lastIn = conv.last_inbound_at ? new Date(conv.last_inbound_at).getTime() : 0
  const msLeft = lastIn + WINDOW_MS - Date.now()
  const windowOpen = msLeft > 0
  const hasComments = !!messages?.some((m) => m.kind === 'comment')
  const privateSent = (commentId: string) =>
    !!messages?.some((m) => m.reply_to === commentId && m.kind === 'private_reply' && m.delivery !== 'failed')
  const privateExpired = (m: Message) => Date.now() - new Date(m.created_at).getTime() > 7 * 24 * 3_600_000

  const anyPrivateSent = !!messages?.some((m) => m.kind === 'private_reply' && m.delivery !== 'failed')
  const chosenTemplate = templates.find((x) => x.id === templateId)

  const sendTemplate = async () => {
    if (!templateId) return
    setBusy(true)
    setError('')
    const { error } = await supabase.rpc('send_template', { p_conv: conv.id, p_template: templateId })
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    setTemplateId('')
    kickDelivery()
    onChanged()
  }

  const startReply = (m: Message, isPrivate: boolean) => {
    setReplyTo({ id: m.id, private: isPrivate, body: m.body })
    setError('')
    setTimeout(() => draftBox.current?.focus(), 0)
  }

  const replyErrors: Record<string, StringKey> = {
    outside_24h_window: 'windowClosed',
    private_reply_used: 'privateReplyUsed',
    private_reply_expired: 'privateReplyExpired',
    private_reply_unsupported: 'errorGeneric',
  }

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    setBusy(true)
    setError('')
    const { error } = replyTo
      ? await supabase.rpc('reply_comment', { p_comment: replyTo.id, p_body: draft, p_private: replyTo.private })
      : await supabase.rpc('send_message', { p_conv: conv.id, p_body: draft })
    setBusy(false)
    if (error) return setError(t(replyErrors[error.message] ?? 'errorGeneric'))
    setDraft('')
    setReplyTo(null)
    kickDelivery()
    // Realtime appends the message; reload as a fallback if the socket is slow.
    const { data } = await supabase.from('messages').select('*').eq('conversation_id', conv.id).order('created_at')
    if (data) setMessages(data as Message[])
  }

  const setStatus = async (s: 'open' | 'closed') => {
    await supabase.rpc('set_conversation_status', { p_conv: conv.id, p_status: s })
    onChanged()
  }

  const reassign = async (repId: string) => {
    const { error } = await supabase.rpc('reassign_conversation', { p_conv: conv.id, p_rep: repId || null })
    if (error) setError(t('errorGeneric'))
    onChanged()
  }

  return (
    <div className="relative flex min-h-0 flex-1">
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-3">
        <button onClick={onBack} className="text-sm font-semibold text-gold-dark md:hidden">
          {t('back')}
        </button>
        <div className="min-w-[12rem] flex-1">
          <div className="truncate font-semibold">{conv.client.name || conv.client.external_id}</div>
          <div className="flex items-center gap-3">
            <PlatformTag platform={conv.client.platform} />
            <CategoryChip category={categories.find((x) => x.id === conv.client.category_id)} />
            <span className="truncate text-xs text-ink-soft" dir="ltr">{conv.client.external_id}</span>
          </div>
        </div>
        {isOwner && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-ink-soft">{t('assignedTo')}</span>
            <select
              value={conv.assigned_rep_id ?? ''}
              onChange={(e) => void reassign(e.target.value)}
              className="rounded-lg border border-line bg-surface px-2 py-1 text-sm outline-none focus:border-gold"
            >
              <option value="">{conv.assigned_rep_id ? t('autoAssign') : t('waiting')}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name || p.email}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button variant={showProfile ? 'primary' : 'ghost'} onClick={() => setShowProfile((v) => !v)}>
          {t('clientProfile')}
          {conv.client.duplicate_status === 'pending' && <span className="text-danger">⚠</span>}
        </Button>
        {conv.status === 'open' ? (
          <Button variant="ghost" onClick={() => void setStatus('closed')}>{t('closeChat')}</Button>
        ) : (
          <Button variant="ghost" onClick={() => void setStatus('open')}>{t('reopenChat')}</Button>
        )}
      </header>

      <div className="flex-1 space-y-2 overflow-y-auto p-4">
        {messages === null && (
          <div className="flex justify-center p-6">
            <Spinner />
          </div>
        )}
        {messages?.map((m) => (
          <div key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                m.direction === 'out' ? 'bg-ink text-cream' : 'border border-line bg-surface'
              }`}
            >
              {m.kind === 'comment' && (
                <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[11px] font-semibold text-gold-dark">
                  <span>💬 {t('commentOnPost')}</span>
                  {m.post_url && (
                    <a href={m.post_url} target="_blank" rel="noreferrer" className="underline">
                      {t('viewPost')}
                    </a>
                  )}
                </div>
              )}
              {(m.kind === 'public_reply' || m.kind === 'private_reply') && (
                <div className="mb-1 text-[11px] font-semibold text-cream/70">
                  ↩ {t(m.kind === 'public_reply' ? 'publicReplyLabel' : 'privateReplyLabel')}
                </div>
              )}
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              <div className={`mt-1 text-[11px] ${m.direction === 'out' ? 'text-cream/70' : 'text-ink-soft'}`}>
                {fmt(m.created_at)}
                {m.direction === 'out' && (
                  <span className={m.delivery === 'failed' ? 'font-semibold text-danger' : ''} title={m.delivery_error ?? undefined}>
                    {' · '}
                    {t(`st_${m.delivery}` as StringKey)}
                  </span>
                )}
                {m.delivery === 'failed' && (
                  <button
                    onClick={() => void supabase.rpc('retry_message', { p_id: m.id }).then(() => kickDelivery())}
                    className="ms-2 font-semibold underline"
                  >
                    {t('retry')}
                  </button>
                )}
              </div>
              {m.kind === 'comment' && (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-line pt-2">
                  <button onClick={() => startReply(m, false)} className="rounded-md bg-cream px-2 py-1 text-xs font-semibold hover:bg-gold-light">
                    {t('replyPublic')}
                  </button>
                  {conv.client.platform !== 'tiktok' && (
                  <button
                    onClick={() => startReply(m, true)}
                    disabled={privateSent(m.id) || privateExpired(m)}
                    title={privateSent(m.id) ? t('privateReplyUsed') : privateExpired(m) ? t('privateReplyExpired') : undefined}
                    className="rounded-md bg-cream px-2 py-1 text-xs font-semibold hover:bg-gold-light disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t('replyPrivate')}
                  </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      <footer className="border-t border-line bg-surface p-3">
        {replyTo && (
          <div className="mb-2 flex items-start gap-2 rounded-lg bg-gold-light px-3 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{t(replyTo.private ? 'replyingPrivate' : 'replyingPublic')}</div>
              <div className="truncate text-ink-soft">💬 {replyTo.body}</div>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} className="text-ink-soft hover:text-ink" aria-label={t('cancel')}>✕</button>
          </div>
        )}
        {windowOpen || replyTo ? (
          <form onSubmit={send} className="flex items-end gap-2">
            <textarea
              ref={draftBox}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send(e)
                }
              }}
              rows={1}
              placeholder={t('typeReply')}
              className="max-h-40 min-h-[2.5rem] flex-1 resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-gold"
            />
            <Button type="submit" disabled={busy || !draft.trim()}>{t('send')}</Button>
          </form>
        ) : conv.client.platform === 'whatsapp' ? (
          <div className="space-y-2">
            <p className="rounded-lg bg-cream px-3 py-2 text-sm text-ink-soft">{t('windowClosedWhatsApp')}</p>
            {templates.length === 0 ? (
              <p className="text-xs text-ink-soft">{t('noApprovedTemplates')}</p>
            ) : (
              <>
                <div className="flex items-end gap-2">
                  <label className="block min-w-0 flex-1 text-sm">
                    <span className="mb-1 block font-medium text-ink-soft">{t('sendTemplate')}</span>
                    <select
                      value={templateId}
                      onChange={(e) => setTemplateId(e.target.value)}
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-gold"
                    >
                      <option value="">{t('chooseTemplate')}</option>
                      {templates.map((x) => (
                        <option key={x.id} value={x.id}>{x.name}</option>
                      ))}
                    </select>
                  </label>
                  <Button type="button" disabled={busy || !templateId} onClick={() => void sendTemplate()}>{t('send')}</Button>
                </div>
                {chosenTemplate && (
                  <p className="whitespace-pre-wrap rounded-lg border border-line px-3 py-2 text-sm text-ink-soft">
                    {chosenTemplate.body.replace('{{1}}', conv.client.name || '')}
                  </p>
                )}
              </>
            )}
          </div>
        ) : (
          <p className="rounded-lg bg-cream px-3 py-2 text-sm text-ink-soft">
            {t(
              hasComments && !conv.last_inbound_at
                ? conv.client.platform === 'tiktok'
                  ? 'commentOnlyHintTikTok'
                  : anyPrivateSent
                    ? 'privateSentHint'
                    : 'commentOnlyHint'
                : 'windowClosed',
            )}
          </p>
        )}
        <div className="mt-1 flex justify-between text-xs text-ink-soft">
          <ErrorText>{error}</ErrorText>
          {windowOpen && !replyTo && (
            <span>
              {t('windowLeft')}: {Math.ceil(msLeft / 3_600_000)}
              {t('hoursShort')}
            </span>
          )}
        </div>
      </footer>
    </div>
    {showProfile && (
      <aside className="absolute inset-0 z-10 overflow-y-auto border-line bg-surface p-4 lg:static lg:w-80 lg:shrink-0 lg:border-s">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold">{t('clientProfile')}</h2>
          <button onClick={() => setShowProfile(false)} className="text-ink-soft hover:text-ink" aria-label={t('cancel')}>✕</button>
        </div>
        <ClientProfile client={conv.client} categories={categories} onSaved={onChanged} />
      </aside>
    )}
    </div>
  )
}

function SimulateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [platform, setPlatform] = useState<Platform>('whatsapp')
  const [name, setName] = useState('')
  const [senderId, setSenderId] = useState(() => `sim-${Math.random().toString(36).slice(2, 8)}`)
  const [body, setBody] = useState('')
  const [asComment, setAsComment] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canComment = platform !== 'whatsapp'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.rpc(asComment && canComment ? 'simulate_comment' : 'simulate_inbound', {
      p_platform: platform,
      p_external_id: senderId,
      p_name: name,
      p_body: body,
    })
    setBusy(false)
    if (error) return setError(t('errorGeneric'))
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
      <Card>
        <form onSubmit={submit} className="space-y-3">
          <h2 className="font-display text-lg font-semibold">{t('simulate')}</h2>
          <p className="text-sm text-ink-soft">{t('simulateHint')}</p>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-soft">{t('platform')}</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as Platform)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 outline-none focus:border-gold"
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {platformStyle[p].label}
                </option>
              ))}
            </select>
          </label>
          {canComment && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={asComment} onChange={(e) => setAsComment(e.target.checked)} className="accent-gold" />
              💬 {t('asComment')}
            </label>
          )}
          <Input label={t('clientName')} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label={t('senderId')} dir="ltr" required value={senderId} onChange={(e) => setSenderId(e.target.value)} />
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-soft">{t('messageText')}</span>
            <textarea
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 outline-none focus:border-gold"
            />
          </label>
          <ErrorText>{error}</ErrorText>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy}>{t('send')}</Button>
          </div>
        </form>
      </Card>
      </div>
    </div>
  )
}
