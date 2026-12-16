import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import type { StringKey } from '../i18n/strings'
import { ThemeToggle } from './ThemeToggle'
import { Toggle } from './ui'

const icons = {
  inbox: 'M4 13h4l2 3h4l2-3h4M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5Z',
  clients: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM21 19v-1a4 4 0 0 0-3-3.87M16 4.13a3 3 0 0 1 0 5.74',
  overview: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  reps: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 20a8 8 0 0 1 16 0',
  categories: 'M3 7h18M3 12h18M3 17h12',
  templates: 'M4 5h16v11H8l-4 4V5ZM8 9h8M8 12h5',
  interests: 'M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10Z',
  account: 'M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5.5 19.5a7 7 0 0 1 13 0M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
}

type NavItem = { to: string; label: StringKey; icon: keyof typeof icons; ownerOnly?: boolean }

const nav: NavItem[] = [
  { to: '/inbox', label: 'inbox', icon: 'inbox' },
  { to: '/clients', label: 'clients', icon: 'clients' },
  { to: '/overview', label: 'overview', icon: 'overview' },
  { to: '/account', label: 'myAccount', icon: 'account' },
  { to: '/settings/interests', label: 'interestsPage', icon: 'interests' },
  { to: '/settings/reps', label: 'reps', icon: 'reps', ownerOnly: true },
  { to: '/settings/categories', label: 'categories', icon: 'categories', ownerOnly: true },
  { to: '/settings/templates', label: 'templates', icon: 'templates', ownerOnly: true },
]

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

export default function Layout() {
  const { profile, isOwner, signOut, setOnline } = useAuth()
  const { t, toggleLang } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  if (!profile) return null

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-line bg-surface md:w-64 md:border-e">
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 md:px-5 md:py-4">
          <img src="./logo.jpg" alt="EG-FOX" className="h-9 w-9 rounded-lg object-contain md:h-12 md:w-12" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-base font-semibold leading-tight md:text-lg">{t('appName')}</div>
            <div className="hidden text-xs text-ink-soft md:block">{t('tagline')}</div>
          </div>
          {/* Phone: the menu folds behind this button so every page is one tap away */}
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={t('menu')}
            aria-expanded={menuOpen}
            className="rounded-lg p-2 text-ink-soft hover:bg-cream hover:text-ink md:hidden"
          >
            <Icon d={menuOpen ? 'M6 6l12 12M18 6 6 18' : 'M4 7h16M4 12h16M4 17h16'} />
          </button>
        </div>

        <nav className={`${menuOpen ? 'flex' : 'hidden'} flex-col gap-1 border-b border-line p-3 md:flex md:flex-1 md:border-b-0`}>
          {nav
            .filter((n) => !n.ownerOnly || isOwner)
            .map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    isActive ? 'bg-gold-light text-gold-dark' : 'text-ink-soft hover:bg-cream hover:text-ink'
                  }`
                }
              >
                <Icon d={icons[n.icon]} />
                {t(n.label)}
              </NavLink>
            ))}
        </nav>

        <div className="hidden border-t border-line p-4 text-sm md:block">
          <div className="font-semibold">{profile.full_name || profile.email}</div>
          <div className="mb-3 text-xs text-ink-soft">{t(profile.role)}</div>
          <div className="flex gap-2">
            <button onClick={toggleLang} className="text-xs font-semibold text-gold-dark hover:underline">
              {t('language')}
            </button>
            <span className="text-line">|</span>
            <button onClick={signOut} className="text-xs font-semibold text-ink-soft hover:text-danger">
              {t('signOut')}
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-line bg-surface/70 px-4 py-2 backdrop-blur md:px-5 md:py-3">
          {isOwner ? (
            <div className="truncate text-sm font-semibold md:invisible">{profile.full_name || profile.email}</div>
          ) : (
            // Availability only matters for reps: owners never receive chats
            <div className="flex items-center gap-3" title={t('availabilityHint')}>
              <Toggle checked={profile.is_online} onChange={setOnline} label={t('available')} />
              <span className={`text-sm font-semibold ${profile.is_online ? 'text-ok' : 'text-ink-soft'}`}>
                {profile.is_online ? t('available') : t('away')}
              </span>
            </div>
          )}
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <button onClick={toggleLang} className="text-xs font-semibold text-gold-dark md:hidden">{t('language')}</button>
            <button onClick={signOut} className="text-xs font-semibold text-ink-soft md:hidden">{t('signOut')}</button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
