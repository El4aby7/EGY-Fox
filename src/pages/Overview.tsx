import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { isOnlineNow, useNow } from '../lib/presence'
import { useI18n } from '../i18n/I18nProvider'
import { Badge, Card, PageTitle } from '../components/ui'

// Counts only — by decision there are no money figures anywhere in the CRM.
export default function Overview() {
  const { t } = useI18n()
  const [reps, setReps] = useState<Profile[]>([])
  const [newToday, setNewToday] = useState<number | null>(null)
  const [openChats, setOpenChats] = useState<number | null>(null)

  useEffect(() => {
    const load = () =>
      supabase
        .from('profiles')
        .select('*')
        .eq('role', 'rep')
        .order('full_name')
        .then(({ data }) => setReps((data as Profile[]) ?? []))
    load()
    // Counts respect RLS: the owner sees everyone's, a rep sees their own.
    const loadCounts = async () => {
      const midnight = new Date()
      midnight.setHours(0, 0, 0, 0)
      const [c, o] = await Promise.all([
        supabase.from('clients').select('id', { count: 'exact', head: true }).gte('created_at', midnight.toISOString()),
        supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'open'),
      ])
      setNewToday(c.count ?? 0)
      setOpenChats(o.count ?? 0)
    }
    void loadCounts()
    // Live rep status.
    const channel = supabase
      .channel('overview-profiles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => void loadCounts())
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [])

  const now = useNow()
  const active = reps.filter((r) => r.is_active)
  const online = active.filter((r) => isOnlineNow(r, now))

  const stats = [
    { label: t('activeReps'), value: active.length },
    { label: t('onlineNow'), value: online.length },
    { label: t('newLeadsToday'), value: newToday ?? '—' },
    { label: t('openChats'), value: openChats ?? '—' },
  ]

  return (
    <>
      <PageTitle>{t('overview')}</PageTitle>
      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <div className="text-sm text-ink-soft">{s.label}</div>
            <div className="mt-2 text-3xl font-bold tabular-nums">{s.value}</div>
          </Card>
        ))}
      </div>

      <h2 className="mb-3 font-semibold">{t('repStatus')}</h2>
      <Card className="divide-y divide-line p-0">
        {active.length === 0 && <p className="p-5 text-sm text-ink-soft">—</p>}
        {active.map((r) => (
          <div key={r.id} className="flex items-center justify-between px-5 py-3">
            <span className="font-medium">{r.full_name || r.email}</span>
            <Badge tone={isOnlineNow(r, now) ? 'ok' : 'neutral'}>{isOnlineNow(r, now) ? t('online') : t('offline')}</Badge>
          </div>
        ))}
      </Card>
    </>
  )
}
