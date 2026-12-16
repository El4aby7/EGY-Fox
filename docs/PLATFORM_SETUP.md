# Connecting Facebook, Instagram, WhatsApp and TikTok

The CRM side is built and deployed. What's left is creating developer apps on Meta and TikTok and giving
Supabase their keys. Do the steps in order; Meta's screens change names often, so look for the closest match.

**Never paste keys into chat or into this repo.** Keys go only into Supabase:
Dashboard → Edge Functions → **Secrets** — <https://supabase.com/dashboard/project/euwpissjpmtcqipiokng/functions/secrets>

| Secret | What it is | Where it comes from |
|---|---|---|
| `META_APP_SECRET` | Proves webhooks really come from Meta | Meta app → App settings → Basic → App secret |
| `META_VERIFY_TOKEN` | Already set (Claude gave you the value) | You paste it into Meta's webhook form |
| `FB_PAGE_ACCESS_TOKEN` | Lets the CRM read names, reply on Messenger (and Instagram) and answer comments | System-user token (step 1.4) |
| `IG_ACCESS_TOKEN` | Optional, only if Instagram uses a different token | — |
| `WA_ACCESS_TOKEN` | WhatsApp Cloud API token | Same system-user token, with WhatsApp permissions |
| `WA_PHONE_NUMBER_ID` | Which WhatsApp number sends | WhatsApp → API setup → Phone number ID |
| `TIKTOK_CLIENT_SECRET` | Proves webhooks really come from TikTok | TikTok developer app |

Webhook addresses (Callback URLs):

- Meta (Messenger, Instagram, WhatsApp, Page + Instagram comments): `https://euwpissjpmtcqipiokng.supabase.co/functions/v1/meta-webhook`
- TikTok: `https://euwpissjpmtcqipiokng.supabase.co/functions/v1/tiktok-webhook`

---

## 1. Meta app (Facebook + Instagram + WhatsApp)

Before you start: EGY Fox needs a **Meta Business portfolio** (business.facebook.com) that owns the
Facebook Page, the Instagram account and the WhatsApp number. The Instagram account must be a
**Professional** account linked to the Page, with *Settings → Messages → Connected tools → Allow access to messages* turned on.

1. **Create the app** — <https://developers.facebook.com/apps> → Create app → type **Business** → attach it to EGY Fox's business portfolio.
2. **Add products**: *Messenger*, *Instagram* (API setup with Facebook login), *WhatsApp*.
3. **App secret** — App settings → Basic → *App secret* → Show → copy into the Supabase secret `META_APP_SECRET`.
4. **Long-lived token** — business.facebook.com → Settings → Users → **System users** → add an *Admin* system user →
   *Assign assets*: the Page, the Instagram account, the WhatsApp account, the app → **Generate token** for the app with:
   `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`,
   `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`,
   `whatsapp_business_messaging`, `whatsapp_business_management` → no expiry.
   (The three comment permissions — `pages_read_user_content`, `pages_manage_engagement`, `instagram_manage_comments` —
   let the CRM receive comments on posts and ads, see who wrote them, and reply.)
   Put the **Page** token in `FB_PAGE_ACCESS_TOKEN` (Messenger setup can also generate a Page token) and the system-user token in `WA_ACCESS_TOKEN`.
5. **Webhooks** (do this for each product: Messenger, Instagram, WhatsApp):
   - Callback URL: the Meta address above. Verify token: the `META_VERIFY_TOKEN` value. → *Verify and save*.
   - Subscribe to the fields: Messenger/Page → **`messages`** and **`feed`** (comments; also subscribe the **Page** to the app);
     Instagram → **`messages`** and **`comments`**; WhatsApp → **`messages`**.
6. **WhatsApp number** — WhatsApp → API setup: add EGY Fox's number (it can't stay on the WhatsApp app at the same time),
   copy **Phone number ID** into `WA_PHONE_NUMBER_ID`.
7. **WhatsApp templates** — WhatsApp Manager → Message templates → create them (Marketing / Utility). When Meta approves one,
   add it in the CRM (Settings → WhatsApp templates) with the **same name and language**, tick *Approved*.
   Use `{{1}}` where the client's name goes.
8. **Go live** — while the app is in *Development* mode only people with a role on the app can message it (good for testing).
   For real clients: complete **Business verification**, then **App Review** asking *Advanced access* for the permissions in step 4,
   then switch the app to *Live*.

### Test it

Send a message to the Page, the Instagram account and the WhatsApp number from a tester account, and comment on a
Page post and an Instagram post. Each should appear
in the CRM inbox within seconds, assigned to an available rep. Reply from the CRM: the message shows *✓ Sent*, and on
WhatsApp moves to *✓✓ Delivered* / *✓✓ Read*. A failed send shows *⚠ Failed* with the reason (hover) and a *Retry* button.
A comment shows as *💬 Comment on a post* with *Reply publicly* (posted under the comment) and *Reply privately*
(one DM to the commenter; if they answer, it continues as a normal chat in the same thread).
The owner can also check raw events in the `webhook_events` table (Supabase → Table editor).

## 2. TikTok

TikTok's direct-message API is **not open to everyone**: it's available to approved TikTok business partners.

1. Apply through TikTok for Business / TikTok for Developers (<https://developers.tiktok.com>) for messaging access for EGY Fox's business account.
2. In the developer app, set the webhook Callback URL to the TikTok address above and copy the **client secret** into `TIKTOK_CLIENT_SECRET`.
3. Once access is granted, send one test DM. The CRM stores every TikTok event in `webhook_events`; Claude then confirms the
   message format against that real event (the receiver only accepts an unambiguous sender id + text until then) and builds sending.

### TikTok comments (videos and ads)

The CRM already handles TikTok comment leads (they show as 💬 like Facebook / Instagram comments; the owner can try one
with the inbox **+** simulator). TikTok only allows **public** replies to comments: there is no private reply.
Pulling the comments in needs TikTok **API for Business** access (<https://business-api.tiktok.com>):

- **Ad comments:** a TikTok for Business developer app with the *Ad Comments* permissions (read + write comments) authorised
  on EGY Fox's advertiser account.
- **Comments on EGY Fox's own videos:** the business account connected to the same app with comment read/manage permissions.

TikTok's public docs don't confirm the exact comment data format or whether comments are pushed by webhook. So, as with TikTok
DMs, once access is granted Claude connects the fetching and the reply sending against the real responses. Until then,
replies to TikTok comments wait in the queue.

## Rules the CRM already enforces

- Replies only within **24 hours** of the client's last message (Meta policy; applied to TikTok too until its exact limit is confirmed).
- Comments: public replies any time (Facebook, Instagram, TikTok); Facebook / Instagram only: a **private reply only once per comment, within 7 days** (Meta policy).
  A comment alone doesn't open the 24-hour DM window — the commenter's reply to the private message does.
- WhatsApp outside 24 hours: only an **approved template**. Mass messages skip anyone who doesn't qualify and report why.
- Webhooks without a valid platform signature are refused; with no secret set they refuse everything.
