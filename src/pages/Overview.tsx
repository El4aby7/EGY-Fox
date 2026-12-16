import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import type { Client, Conversation, Profile } from '../lib/types'
import { isOnlineNow, useNow } from '../lib/presence'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Badge, Card, PageTitle } from '../components/ui'
import { PlatformTag } from '../components/PlatformTag'

type Lead = Pick<Client, 'id' | 'name' | 'platform' | 'rep_id' | 'created_at'> & {
  conversation: { id: string; assigned_rep_id: string | null }[] | { id: string; assigned_rep_id: string | null } | null
}

type OpenChat = Pick<Conversation, 'id' | 'assigned_rep_id' | 'unread_count' | 'last_message_at' | 'last_message_preview'> & {
  client: Pick<Client, 'name' | 'platform'> | null
}

const firstConv = (l: Lead) => (Array.isArray(l.conversation) ? l.conversation[0] : l.conversation) ?? null

// Counts only — by decision there are no money figures anywhere in the CRM.
// "New leads today" opens a list of those clients (tap one → its chat); "Open chats" goes to the inbox.
export default function Overview() {
  const { t, lang } = useI18n()
  const { isOwner } = useAuth()
  const navigate = useNavigate()
  const [reps, setReps] = useState<Profile[]>([])
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [openChats, setOpenChats] = useState<number | null>(null)
  const [showLeads, setShowLeads] = useState(false)
  const [openList, setOpenList] = useState<OpenChat[]>([])
  const [openRep, setOpenRep] = useState<string | null>(null) // rep id or 'waiting'

  useEffect(() => {
    const load = () =>
      supabase
        .from('profiles')
        .select('*')
        .eq('role', 'rep')
        .order('full_name')
        .then(({ data }) => setReps((data as Profile[]) ?? []))
    load()
    // Owner: every open chat, grouped by rep below (RLS gives a rep only their own, so it's owner-only UI).
    const loadOpen = async () => {
      const { data } = await supabase
        .from('conversations')
        .select('id, assigned_rep_id, unread_count, last_message_at, last_message_preview, client:clients(name, platform)')
        .eq('status', 'open')
        .order('last_message_at', { ascending: false })
        .limit(1000)
      setOpenList((data as unknown as OpenChat[]) ?? [])
    }
    void loadOpen()
    // Counts respect RLS: the owner sees everyone's, a rep sees their own.
    const loadCounts = async () => {
      const midnight = new Date()
      midnight.setHours(0, 0, 0, 0)
      const [c, o] = await Promise.all([
        supabase
          .from('clients')
          .select('id, name, platform, rep_id, created_at, conversation:conversations(id, assigned_rep_id)')
          .gte('created_at', midnight.toISOString())
          .order('created_at', { ascending: false })
          .limit(500),
        supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'open'),
      ])
      setLeads((c.data as Lead[]) ?? [])
      setOpenChats(o.count ?? 0)
    }
    void loadCounts()
    // Live rep status and counts.
    const channel = supabase
      .channel('overview-profiles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => {
        void loadCounts()
        void loadOpen()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, () => void loadCounts())
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [])

  const now = useNow()
  const active = reps.filter((r) => r.is_active)
  const online = active.filter((r) => isOnlineNow(r, now))
  const repName = (id: string | null | undefined) => {
    const r = reps.find((x) => x.id === id)
    return r ? r.full_name || r.email : null
  }
  const when = (iso: string) => {
    const d = new Date(iso)
    const loc = lang === 'ar' ? 'ar-EG' : 'en-GB'
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString(loc, { day: 'numeric', month: 'short' })
  }
  const chatsOf = (id: string) => openList.filter((c) => (id === 'waiting' ? !c.assigned_rep_id : c.assigned_rep_id === id))
  const waitingCount = openList.filter((c) => !c.assigned_rep_id).length
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: 'numeric', minute: '2-digit' })

  const tile = 'rounded-2xl border border-line bg-surface p-5 shadow-sm'
  const clickable = `${tile} text-start transition hover:border-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-gold`

  return (
    <>
      <PageTitle>{t('overview')}</PageTitle>
      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className={tile}>
          <div className="text-sm text-ink-soft">{t('activeReps')}</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">{active.length}</div>
        </div>
        <div className={tile}>
          <div className="text-sm text-ink-soft">{t('onlineNow')}</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">{online.length}</div>
        </div>
        <button
          type="button"
          onClick={() => setShowLeads((v) => !v)}
          aria-expanded={showLeads}
          className={`${clickable} ${showLeads ? 'border-gold bg-gold-light' : ''}`}
        >
          <div className="text-sm text-ink-soft">{t('newLeadsToday')}</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">{leads?.length ?? '—'}</div>
          <div className="mt-1 text-xs font-semibold text-gold-dark">{showLeads ? t('hideList') : t('tapToView')}</div>
        </button>
        <button type="button" onClick={() => navigate('/inbox')} className={clickable}>
          <div className="text-sm text-ink-soft">{t('openChats')}</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">{openChats ?? '—'}</div>
          <div className="mt-1 text-xs font-semibold text-gold-dark">{t('goToInbox')}</div>
        </button>
      </div>

      {showLeads && (
        <section className="mb-8">
          <h2 className="mb-3 font-semibold">{t('newLeadsToday')}</h2>
          <Card className="divide-y divide-line p-0">
            {leads?.length === 0 && <p className="p-5 text-sm text-ink-soft">{t('noNewLeads')}</p>}
            {leads?.map((l) => {
              const conv = firstConv(l)
              const rep = repName(conv?.assigned_rep_id)
              return (
                <button
                  key={l.id}
                  type="button"
                  disabled={!conv}
                  onClick={() => conv && navigate(`/inbox?chat=${conv.id}`)}
                  className="flex w-full items-center justify-between gap-3 px-5 py-3 text-start transition hover:bg-cream disabled:cursor-default"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{l.name || '—'}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2">
                      <PlatformTag platform={l.platform} />
                      <span className="text-xs text-ink-soft">{time(l.created_at)}</span>
                    </span>
                  </span>
                  {isOwner && (rep ? <Badge>{rep}</Badge> : <Badge tone="gold">{t('waiting')}</Badge>)}
                </button>
              )
            })}
          </Card>
        </section>
      )}

      <h2 className="mb-3 font-semibold">{t('repStatus')}</h2>
      {isOwner && <p className="-mt-2 mb-3 text-xs text-ink-soft">{t('tapRepHint')}</p>}
      <Card className="divide-y divide-line p-0">
        {active.length === 0 && <p className="p-5 text-sm text-ink-soft">—</p>}
        {[...active.map((r) => ({ id: r.id, name: r.full_name || r.email || '—', rep: r as Profile | null })),
          ...(isOwner && waitingCount > 0 ? [{ id: 'waiting', name: t('waiting'), rep: null }] : [])].map((row) => {
          const chats = isOwner ? chatsOf(row.id) : []
          const expanded = openRep === row.id
          const status = row.rep && (
            <Badge tone={isOnlineNow(row.rep, now) ? 'ok' : 'neutral'}>{isOnlineNow(row.rep, now) ? t('online') : t('offline')}</Badge>
          )
          if (!isOwner) {
            return (
              <div key={row.id} className="flex items-center justify-between px-5 py-3">
                <span className="font-medium">{row.name}</span>
                {status}
              </div>
            )
          }
          return (
            <div key={row.id}>
              <button
                type="button"
                onClick={() => setOpenRep(expanded ? null : row.id)}
                aria-expanded={expanded}
                className={`flex w-full items-center justify-between gap-3 px-5 py-3 text-start transition hover:bg-cream ${expanded ? 'bg-gold-light' : ''}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`text-xs text-ink-soft transition ${expanded ? 'rotate-90' : 'rtl:rotate-180'}`}>▶</span>
                  <span className="truncate font-medium">{row.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Badge tone={row.rep ? 'gold' : 'danger'}>{chats.length} {t('openShort')}</Badge>
                  {status}
                </span>
              </button>
              {expanded && (
                <div className="border-t border-line bg-cream/60">
                  {chats.length === 0 && <p className="px-5 py-3 text-sm text-ink-soft">{t('noOpenChats')}</p>}
                  {chats.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => navigate(`/inbox?chat=${c.id}`)}
                      className="flex w-full items-center justify-between gap-3 border-b border-line/70 px-5 py-2.5 text-start transition last:border-b-0 hover:bg-surface md:ps-10"
                    >
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className={`truncate ${c.unread_count ? 'font-bold' : 'font-medium'}`}>{c.client?.name || '—'}</span>
                          {c.client && <PlatformTag platform={c.client.platform} />}
                        </span>
                        <span className="block truncate text-sm text-ink-soft">{c.last_message_preview}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-xs text-ink-soft">{when(c.last_message_at)}</span>
                        {c.unread_count > 0 && (
                          <span className="rounded-full bg-gold px-2 text-xs font-bold text-white">{c.unread_count}</span>
                        )}
                      </span>
                    </button>
                  ))}
                  <div className="px-5 py-2.5 md:ps-10">
                    <button type="button" onClick={() => navigate(`/inbox?rep=${row.id}`)} className="text-sm font-semibold text-gold-dark hover:underline">
                      {t('viewInInbox')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </Card>
    </>
  )
}
