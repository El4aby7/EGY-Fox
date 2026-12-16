import type { Platform } from '../lib/types'

export const platformStyle: Record<Platform, { label: string; color: string }> = {
  whatsapp: { label: 'WhatsApp', color: '#25D366' },
  facebook: { label: 'Facebook', color: '#1877F2' },
  instagram: { label: 'Instagram', color: '#E1306C' },
  tiktok: { label: 'TikTok', color: '#8A8F98' },
}

export function PlatformTag({ platform }: { platform: Platform }) {
  const p = platformStyle[platform]
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-soft">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
      {p.label}
    </span>
  )
}
