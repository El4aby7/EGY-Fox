import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useAuth } from './auth/AuthProvider'
import { useI18n } from './i18n/I18nProvider'
import { isConfigured } from './lib/supabase'
import { Card, Spinner } from './components/ui'
import Layout from './components/Layout'
import Login from './pages/Login'
import Overview from './pages/Overview'
import Clients from './pages/Clients'
import Inbox from './pages/Inbox'
import Account from './pages/Account'
import Reps from './pages/settings/Reps'
import Categories from './pages/settings/Categories'
import Interests from './pages/settings/Interests'
import Templates from './pages/settings/Templates'

function RequireAuth({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth()
  if (loading)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    )
  return profile ? <>{children}</> : <Navigate to="/login" replace />
}

function RequireOwner({ children }: { children: ReactNode }) {
  const { isOwner } = useAuth()
  return isOwner ? <>{children}</> : <Navigate to="/inbox" replace />
}

function NotConfigured() {
  const { t } = useI18n()
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="max-w-md text-center">
        <img src="./logo.jpg" alt="EG-FOX" className="mx-auto mb-4 h-20 w-20 object-contain" />
        <h1 className="mb-2 font-display text-xl font-semibold">{t('notConfigured')}</h1>
        <p className="text-sm text-ink-soft">{t('notConfiguredHint')}</p>
      </Card>
    </div>
  )
}

// HashRouter: GitHub Pages can't rewrite deep links to index.html, hash URLs need no server help.
export default function App() {
  if (!isConfigured) return <NotConfigured />
  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/overview" element={<Overview />} />
          <Route path="/settings/reps" element={<RequireOwner><Reps /></RequireOwner>} />
          <Route path="/account" element={<Account />} />
          <Route path="/settings/templates" element={<RequireOwner><Templates /></RequireOwner>} />
          <Route path="/settings/categories" element={<RequireOwner><Categories /></RequireOwner>} />
          <Route path="/settings/interests" element={<Interests />} />
        </Route>
        <Route path="*" element={<Navigate to="/inbox" replace />} />
      </Routes>
    </HashRouter>
  )
}
