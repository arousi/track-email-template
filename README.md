# Cloudflare Email Open Tracker (v0.1.0)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arousi/track-email-template)

Lightweight, zero-dependency Cloudflare Worker + D1 template for tracking when sent emails are opened, using your own custom domain.

## Features
- **`GET /p/<tag>.png`**: Serves a 1×1 transparent PNG (`Cache-Control: no-store`) and logs `tag`, `opened_at`, `user_agent`, and `client_type` (`human`, `gmail-proxy`, `yahoo-proxy`, `apple-prefetch`, `scanner`, or `sender-echo` within 15s of `sent_at`).
- **`POST /sent`**: Token-protected endpoint to register `{ tag, recipient, subject, sent_at }` over HTTPS.
- **`GET /stats?tag=<tag>`**: Token-protected JSON API returning `sent`, `open_count`, `human_open_count`, and `opens`.
- **`GET /dashboard?token=...`**: Token-protected HTML dashboard showing sent emails, open counts, and client types.
- **Optional Webhook Alerts (`WEBHOOK_URL`)**: Sends a notification to **Telegram**, **Discord**, or **Slack** on the first non-`sender-echo` open.

## Domain, DNS & Email Routing Setup
1. **Use Cloudflare as DNS Manager:** Add your domain in Cloudflare and point your registrar's nameservers to Cloudflare's assigned `*.ns.cloudflare.com` servers.
2. **Custom Domain Routing:** `wrangler.jsonc` uses `"custom_domain": true` for `track-email.yourdomain.com`, so Cloudflare provisions DNS + TLS automatically on `npm run deploy`.
3. **Optional Custom Email (`me@yourdomain.com` → Gmail):** Delete any legacy `MX` records at your zone apex first, then enable **Cloudflare Email Routing** (`npx wrangler email routing enable yourdomain.com`) and add a forwarding rule (see [AGENTS.md](AGENTS.md)).

## Quick Setup

> **For AI Agents:** See [AGENTS.md](AGENTS.md) for the step-by-step setup and API contract.

1. **Install dependencies & create D1 database:**
   ```bash
   npm install
   npm run db:create
   # Copy wrangler.example.jsonc -> wrangler.jsonc and fill in your domain + database_id
   npm run db:migrate:remote
   ```

2. **Mint tokens, set secrets & deploy:**
   ```bash
   # Generate a random STATS_TOKEN and store it as a Worker secret:
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   npx wrangler secret put STATS_TOKEN

   # Optional — Free Telegram Bot Alert:
   # 1) Message @BotFather on Telegram -> /newbot -> copy <BOT_TOKEN>
   # 2) Send /start to your new bot, then fetch <CHAT_ID>:
   #    curl "https://api.telegram.org/bot<BOT_TOKEN>/getUpdates"
   # 3) Store: https://api.telegram.org/bot<BOT_TOKEN>/sendMessage?chat_id=<CHAT_ID>
   npx wrangler secret put WEBHOOK_URL
   npm run deploy
   ```

3. **Register a sent email & embed the pixel:**
   ```bash
   curl -X POST https://track-email.example.com/sent \
     -H "Authorization: Bearer YOUR_STATS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"tag":"my-tag","recipient":"to@example.com","subject":"Hello"}'
   ```
   Embed in your HTML email signature (avoid `display:none` / `visibility:hidden` to reduce spam-filter flags):
   ```html
   <img src="https://track-email.example.com/p/my-tag.png" width="1" height="1" alt="" style="border: 0; outline: none;">
   ```
