---
aliases: ["EGY Fox CRM"]
project: egyfox-crm
family: tooling
version: v1
status: prototype
stack: [React 19, Vite 8, TypeScript, Tailwind CSS 4, Supabase (Postgres + Auth + Realtime + Edge Functions), GitHub Pages]
related: ["[[Maps Scraper]]", "[[Motor Hub]]"]
tags: [website, tooling, crm]
---

# EGY Fox CRM

Omnichannel sales CRM for **EG-FOX Decoration Foam** (Egyptian foam cornice / 3D panel factory, Instagram `@egyfox2021`). Leads arrive by DM from WhatsApp, Facebook, Instagram and TikTok; the system divides chats among sales reps and keeps a profile per client. **No money data anywhere**, by owner decision.

Branding: charcoal + antique gold on warm white (from the logo), Playfair Display headings, Cairo body. Arabic RTL by default, English toggle.

## Architecture

- **Frontend:** static React SPA on GitHub Pages. `base: './'` + `HashRouter` so it works under any `/<repo>/` path with no server rewrites.
- **Backend:** Supabase. All tables have RLS; nothing is readable unless the caller has an **active** profile.
- **Edge Functions:** anything needing the service role (creating/deactivating reps) and, from step 2, platform webhooks + outgoing messages. API secrets never reach the browser.

## Roles

| Role | Can |
|------|-----|
| Owner | Everything: reps, categories, all chats, overview |
| Rep | Own chats and clients only; toggles own availability |

Assignment rules (`supabase/migrations/0004_inbox.sql`): returning client → previous rep while that account is active (even if offline); new lead → eligible rep with fewest open chats (tie → assigned longest ago). Eligible = active rep AND (online with a heartbeat in the last 3 min OR owner-set `receive_when_active`). No eligible rep → chat waits and is handed out when someone becomes eligible. Deactivating a rep bans their login and requeues their open chats (profiles trigger). Replies are blocked outside the 24h window after the client's last message; replies stay `pending` until step 5 sends them.

## Build steps

1. ✅ **Foundation:** auth, roles, rep management, availability, categories, branding, AR/EN, Pages deploy.
2. ✅ **Inbox:** unified inbox, auto-assignment, owner reassign + simulator, 24h reply window, "My account" (name/email/password), dark mode.
3. ✅ **Clients:** profile panel in every chat (phone, city, type, interests, notes, category), Clients page with category/platform filters, possible-duplicate flag (exact name, case-insensitive) + owner review (same person → same rep, profile filled in).
4. ✅ **Mass messaging:** select chats → one message; inside 24h = sent, WhatsApp outside 24h = approved template or skipped, other platforms outside 24h = skipped; per-recipient report (`send_broadcast`, `broadcasts`, `broadcast_recipients`). Owner registers WhatsApp templates (Settings → WhatsApp templates).
5. ✅ **Platforms (code side):** `meta-webhook` (Messenger, Instagram, WhatsApp; signature-checked, deduped, WhatsApp delivery statuses), `deliver-messages` (sends queued replies/mass messages, no double sends, retry on failure), `tiktok-webhook` (signature-checked, logs events; TikTok DM API needs partner access). Going live needs the Meta/TikTok apps + secrets: see [docs/PLATFORM_SETUP.md](docs/PLATFORM_SETUP.md).
6. ✅ **Comments:** Facebook Page (`feed`) and Instagram (`comments`) comments on posts and ads arrive as 💬 leads in the same inbox (assigned like chats, own replies ignored). Reps reply publicly or privately (Meta: one private reply per comment, within 7 days); the private reply links the person's DMs to the same client (`reply_comment`, `ingest_comment_service`, `link_dm_identity`). Owner simulator can create test comments. TikTok comment leads + public replies are ready in the CRM; fetching/sending them is connected once TikTok API for Business access is granted.
7. ✅ **Lists & checks (`0010`):** categories have an Arabic name (`name_ar`) next to the English `name`, each language shows its own; "Interested in" options live in `interests` (Settings → Interests, open to everyone: reps add and edit/delete their own, owner manages all; deleting removes it from clients); WhatsApp chats past 24h can send an approved template from inside the chat (`send_template`); client phones are normalized to `+20…` and checked (`clients_phone_format`); new/changed rep emails must be well formed and their domain must have MX records (`admin-users`).

## Structure

| Path | What |
|------|------|
| `src/App.tsx` | Routes + auth/owner guards |
| `src/auth/AuthProvider.tsx` | Session, profile, presence heartbeat |
| `src/i18n/strings.ts` | All UI text, AR + EN (type-checked to match) |
| `src/components/` | `Layout` (sidebar, availability toggle), `ui` primitives |
| `src/pages/` | `Login`, `Inbox`, `Clients`, `Overview`, `Account`, `settings/Reps`, `settings/Categories`, `settings/Interests`, `settings/Templates` |
| `supabase/migrations/` | Schema + RLS, applied in order |
| `supabase/functions/admin-users/` | Owner-only rep create / deactivate / password |
| `.github/workflows/deploy.yml` | Build + deploy to Pages on push to `main` |

## Setup

Supabase project: **EGY Fox** (ref `euwpissjpmtcqipiokng`, eu-west-1), on its own account. Linked with the Supabase CLI (`npx supabase link`); auth settings live in `supabase/config.jsonc` (sign-ups off, min password 8). Push with `npx supabase db push --remote`, `npx supabase config push`, `npx supabase functions deploy admin-users`.

1. Supabase (already done for the project above): apply `supabase/migrations/*.sql` in order, deploy `admin-users`. Auth settings live in `supabase/config.jsonc` (sign-ups off, min password 8); push with `npx supabase config push`.
2. Create the owner in Supabase Auth → Users → Add user (auto-confirm), then:
   ```sql
   update public.profiles set role = 'owner', is_active = true where email = 'owner@example.com';
   ```
3. Local: copy `.env.example` → `.env.local`, fill URL + publishable key, `npm install && npm run dev`.
4. GitHub: push to `main`; Settings → Pages → Source **GitHub Actions**; (the Supabase URL + publishable key are defaults in the workflow; repo Variables of the same name override them).
5. Supabase Auth → URL Configuration: add the Pages URL as Site URL.
