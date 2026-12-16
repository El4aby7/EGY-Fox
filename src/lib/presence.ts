import { useEffect, useState } from 'react'
import type { Profile } from './types'

// Same rule the server uses to hand out chats (private.assign_conversation): a rep counts as online
// only while their browser keeps sending its heartbeat (every 60 s). A closed tab leaves is_online
// on, but the heartbeat stops, so after 3 minutes they show as offline.
export const PRESENCE_TTL_MS = 3 * 60_000

export function isOnlineNow(p: Pick<Profile, 'is_online' | 'last_seen_at'>, now = Date.now()): boolean {
  return !!p.is_online && !!p.last_seen_at && now - new Date(p.last_seen_at).getTime() < PRESENCE_TTL_MS
}

// Re-render every 30 s so a rep whose heartbeat stopped flips to offline without a reload.
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => {
      clearInterval(id)
    }
  }, [intervalMs])
  return now
}
