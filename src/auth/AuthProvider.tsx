import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'

interface Auth {
  session: Session | null
  profile: Profile | null
  loading: boolean
  isOwner: boolean
  signIn: (email: string, password: string) => Promise<'ok' | 'bad_credentials' | 'inactive'>
  signOut: () => Promise<void>
  setOnline: (online: boolean) => Promise<void>
  refreshProfile: () => Promise<void>
}

const Ctx = createContext<Auth | null>(null)
const HEARTBEAT_MS = 60_000

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const heartbeat = useRef<number | undefined>(undefined)

  const loadProfile = useCallback(async (userId: string) => {
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
    // RLS hides every row from inactive users, so no row == no access.
    setProfile(data && data.is_active ? (data as Profile) : null)
    return data as Profile | null
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      if (data.session) await loadProfile(data.session.user.id)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      if (!s) setProfile(null)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  // While online, refresh last_seen_at so assignment can ignore reps whose tab died.
  useEffect(() => {
    window.clearInterval(heartbeat.current)
    if (profile?.is_online) {
      heartbeat.current = window.setInterval(() => {
        void supabase.rpc('set_presence', { p_online: true }).then()
      }, HEARTBEAT_MS)
    }
    return () => window.clearInterval(heartbeat.current)
  }, [profile?.is_online])

  const setOnline = useCallback(async (online: boolean) => {
    await supabase.rpc('set_presence', { p_online: online })
    setProfile((p) => (p ? { ...p, is_online: online } : p))
  }, [])

  const signIn: Auth['signIn'] = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      // Deactivated reps are banned in Auth; Supabase reports that as user_banned.
      return error.code === 'user_banned' ? 'inactive' : 'bad_credentials'
    }
    const p = await loadProfile(data.user.id)
    if (!p || !p.is_active) {
      await supabase.auth.signOut()
      return 'inactive'
    }
    return 'ok'
  }

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getUser()
    if (data.user) await loadProfile(data.user.id)
  }, [loadProfile])

  const signOut = async () => {
    if (profile?.is_online) await supabase.rpc('set_presence', { p_online: false })
    await supabase.auth.signOut()
    setProfile(null)
  }

  return (
    <Ctx.Provider
      value={{ session, profile, loading, isOwner: profile?.role === 'owner', signIn, signOut, setOnline, refreshProfile }}
    >
      {children}
    </Ctx.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
