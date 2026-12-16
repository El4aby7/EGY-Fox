export type Role = 'owner' | 'rep'

export interface Profile {
  id: string
  email: string | null
  full_name: string
  role: Role
  is_active: boolean
  is_online: boolean
  receive_when_active: boolean
  last_seen_at: string | null
  created_at: string
}

export interface Category {
  id: string
  name: string
  color: string
  sort_order: number
  created_at: string
}

export type Platform = 'facebook' | 'instagram' | 'whatsapp' | 'tiktok'
export const PLATFORMS: Platform[] = ['whatsapp', 'facebook', 'instagram', 'tiktok']

export interface Client {
  id: string
  platform: Platform
  external_id: string
  name: string
  rep_id: string | null
  category_id: string | null
  created_at: string
  phone: string
  city: string
  customer_type: CustomerType | null
  interests: Interest[]
  notes: string
  updated_at: string | null
  updated_by: string | null
  duplicate_of: string | null
  duplicate_status: 'pending' | 'dismissed' | 'confirmed' | null
}

export interface Conversation {
  id: string
  client_id: string
  status: 'open' | 'closed'
  assigned_rep_id: string | null
  unread_count: number
  last_message_at: string
  last_message_preview: string
  last_inbound_at: string | null
  created_at: string
  client: Client
}

export interface Message {
  id: string
  conversation_id: string
  direction: 'in' | 'out'
  body: string
  sender_id: string | null
  delivery: 'received' | 'pending' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed'
  delivery_error: string | null
  created_at: string
  kind: MessageKind
  reply_to: string | null // a reply's comment
  post_id: string | null // a comment's post / ad
  post_url: string | null
}

// 'comment' = a comment on a Facebook / Instagram post or ad; replies to it are public or private.
export type MessageKind = 'message' | 'comment' | 'public_reply' | 'private_reply'

export type CustomerType = 'individual' | 'contractor' | 'designer' | 'shop' | 'other'
export const CUSTOMER_TYPES: CustomerType[] = ['individual', 'contractor', 'designer', 'shop', 'other']
export type Interest = 'cornices' | '3d_tiles' | 'panels' | 'other'
export const INTERESTS: Interest[] = ['cornices', '3d_tiles', 'panels', 'other']

export interface WhatsAppTemplate {
  id: string
  name: string
  language: string
  body: string
  is_approved: boolean
  created_at: string
}

export type BroadcastOutcome = 'sent' | 'sent_template' | 'skipped_window' | 'skipped_needs_template' | 'skipped_not_allowed'
