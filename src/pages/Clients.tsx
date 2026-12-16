import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { localName } from '../lib/names'
import { supabase } from '../lib/supabase'
import { PLATFORMS, type Client, type Platform, type Profile } from '../lib/types'
import { useCategories } from '../lib/useCategories'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Button, Card, PageTitle, Spinner } from '../components/ui'
import { PlatformTag, platformStyle } from '../components/PlatformTag'
import ClientProfile, { CategoryChip } from '../components/ClientProfile'

type Row = Client & { conversation: { id: string }[] | { id: string } | null }

const select = 'rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-gold'

// All clients (owner) or my clients (rep), filterable by category / platform / duplicates.
export default function Clients() {
  const { isOwner } = useAuth()
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const categories = useCategories()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [people, setPeople] = useState<Profile[]>([])
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState('all')
  const [platform, setPlatform] = useState<'all' | Platform>('all')
  const [dupOnly, setDupOnly] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('clients')
      .select('*, conversation:conversations(id)')
      .order('created_at', { ascending: false })
      .limit(1000)
    setRows((data as Row[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
    const ch = supabase
      .channel('clients-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, () => void load())
      .subscribe()
    return () => {
      void supabase.removeChannel(ch)
    }
  }, [load])

  useEffect(() => {
    if (!isOwner) return
    supabase
      .from('profiles')
      .select('*')
      .then(({ data }) => setPeople((data as Profile[]) ?? []))
  }, [isOwner])

  const q = query.trim().toLowerCase()
  const visible = (rows ?? []).filter(
    (c) =>
      (cat === 'all' || (cat === 'none' ? !c.category_id : c.category_id === cat)) &&
      (platform === 'all' || c.platform === platform) &&
      (!dupOnly || c.duplicate_status === 'pending') &&
      (!q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.city.toLowerCase().includes(q)),
  )
  const dupCount = (rows ?? []).filter((c) => c.duplicate_status === 'pending').length
  const opened = (rows ?? []).find((c) => c.id === openId) ?? null
  const convId = (c: Row) => (Array.isArray(c.conversation) ? c.conversation[0]?.id : c.conversation?.id)
  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' })
  const repName = (id: string | null) => {
    const p = people.find((x) => x.id === id)
    return p ? p.full_name || p.email : '—'
  }

  return (
    <>
      <PageTitle>{t('clients')}</PageTitle>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} className={`${select} w-56`} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} className={select}>
          <option value="all">{t('allCategories')}</option>
          <option value="none">{t('noCategory')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{localName(c, lang)}</option>
          ))}
        </select>
        <select value={platform} onChange={(e) => setPlatform(e.target.value as 'all' | Platform)} className={select}>
          <option value="all">{t('allPlatforms')}</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>{platformStyle[p].label}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={dupOnly} onChange={(e) => setDupOnly(e.target.checked)} className="accent-gold" />
          {t('duplicatesOnly')}
          {dupCount > 0 && <span className="rounded-full bg-danger px-2 text-xs font-bold text-white">{dupCount}</span>}
        </label>
      </div>

      <div className="flex gap-4">
        <Card className="min-w-0 flex-1 overflow-x-auto p-0">
          {rows === null ? (
            <div className="flex justify-center p-8">
              <Spinner />
            </div>
          ) : visible.length === 0 ? (
            <p className="p-8 text-center text-sm text-ink-soft">{t('noClients')}</p>
          ) : (
            <table className="block w-full text-sm md:table md:whitespace-nowrap">
              <thead className="hidden bg-cream text-ink-soft md:table-header-group">
                <tr className="text-start">
                  <th className="px-4 py-2 text-start font-medium">{t('clientName')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('platform')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('category')}</th>
                  <th className="hidden px-4 py-2 text-start font-medium md:table-cell">{t('phone')}</th>
                  <th className="hidden px-4 py-2 text-start font-medium lg:table-cell">{t('city')}</th>
                  {isOwner && <th className="hidden px-4 py-2 text-start font-medium lg:table-cell">{t('rep')}</th>}
                  <th className="px-4 py-2 text-start font-medium">{t('createdAt')}</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line md:table-row-group">
                {visible.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setOpenId(c.id)}
                    className={`flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 transition hover:bg-cream md:table-row md:p-0 ${c.id === openId ? 'bg-gold-light' : ''}`}
                  >
                    <td className="w-full font-semibold md:w-auto md:px-4 md:py-2.5">
                      {c.name || c.external_id}
                      {c.duplicate_status === 'pending' && <span className="ms-2 text-danger" title={t('possibleDuplicate')}>⚠</span>}
                    </td>
                    <td className="md:px-4 md:py-2.5"><PlatformTag platform={c.platform} /></td>
                    <td className="md:px-4 md:py-2.5"><CategoryChip category={categories.find((x) => x.id === c.category_id)} /></td>
                    <td className="md:table-cell md:px-4 md:py-2.5" dir="ltr">{c.phone}</td>
                    <td className="hidden md:px-4 md:py-2.5 lg:table-cell">{c.city}</td>
                    {isOwner && <td className="text-ink-soft md:hidden md:px-4 md:py-2.5 lg:table-cell">{repName(c.rep_id)}</td>}
                    <td className="text-ink-soft md:px-4 md:py-2.5">{date(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        {opened && (
          <aside className="fixed inset-0 z-40 overflow-y-auto bg-surface p-4 md:static md:w-80 md:shrink-0 md:rounded-2xl md:border md:border-line md:shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">{t('clientProfile')}</h2>
              <button onClick={() => setOpenId(null)} className="text-ink-soft hover:text-ink" aria-label={t('cancel')}>✕</button>
            </div>
            {convId(opened) && (
              <Button variant="ghost" className="mb-3 w-full" onClick={() => navigate(`/inbox?chat=${convId(opened)}`)}>
                {t('openChat')}
              </Button>
            )}
            <ClientProfile client={opened} categories={categories} onSaved={load} />
          </aside>
        )}
      </div>
    </>
  )
}
