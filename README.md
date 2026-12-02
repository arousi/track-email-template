# Cloudflare Email Open & Click Tracker (v0.2.0)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arousi/track-email-template)

Lightweight, zero-dependency Cloudflare Worker + D1 template for tracking email opens, link clicks, and follow-ups on your own custom domain.

## Features
- **`GET /p/<tag>.png`**: Serves a 1×1 transparent PNG (`Cache-Control: no-store`) and logs `tag`, `opened_at`, `user_agent`, and `client_type` (`human`, `gmail-proxy`, `yahoo-proxy`, `apple-prefetch`, `scanner`, or `sender-echo` within 15s of `sent_at`).
- **`POST /sign-link` & `GET /c/<tag>?url=...&sig=...`**: HMAC-signed click-tracking redirects (prevents open-redirect abuse) with first-click webhook alerts.
- **High-Interest Alerts:** Notifies on the **1st** non-`sender-echo` open and again at **3 opens** (e.g., internal forwarding).
- **Unopened Follow-Up Cron (`0 9 * * *`):** Daily check for emails unopened after `FOLLOWUP_DAYS` (default `4`), sending one reminder via `WEBHOOK_URL`.
- **Interactive Telegram Bot (`POST /telegram-webhook`):** Supports `/recent`, `/unopened`, and `/stats <tag>` from your authorized chat.
- **`POST /sent` & `GET /stats?tag=<tag>`**: Token-protected JSON APIs for registering sends and querying opens/clicks.
- **`GET /dashboard?token=...`**: Searchable HTML dashboard with one-click **Export CSV** (`?format=csv`).

## Domain, DNS & Email Routing Setup
1. **Use Cloudflare as DNS Manager:** Add your domain in Cloudflare and point your registrar's nameservers to Cloudflare's assigned `*.ns.cloudflare.com` servers.
2. **Custom Domain Routing:** `wrangler.jsonc` uses `"custom_domain": true` for `track-email.yourdomain.com`, so Cloudflare provisions DNS + TLS automatically on `npm run deploy`.
3. **Optional Custom Email (`me@yourdomain.com` → Gmail):** Delete any legacy `MX` records at your zone apex first, then enable **Cloudflare Email Routing** (`npx wrangler email routing enable yourdomain.com`) and add a forwarding rule (see [AGENTS.md](AGENTS.md)).

## Quick Setup

> **For AI Agents:** See [AGENTS.md](AGENTS.md) for the full setup, Telegram webhook registration, and API contract.

1. **Install dependencies & create D1 database:**
   ```bash
   npm install
   npm run db:create
   # Copy wrangler.example.jsonc -> wrangler.jsonc and fill in your domain + database_id
   npm run db:migrate:remote
   ```

2. **Mint tokens, set secrets & deploy:**
   ```bash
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

3. **Optional — Enable Interactive Telegram Commands:**
   ```bash
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://track-email.yourdomain.com/telegram-webhook"}'
   ```
