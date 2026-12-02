# Cloudflare Email Open Tracker (Template)

Lightweight, zero-dependency Cloudflare Worker + D1 template for tracking when sent emails are opened, using your own custom domain.

## Features
- **`GET /p/<tag>.png`**: Serves a 1×1 transparent PNG (`no-store`) and logs `tag`, `opened_at`, `user_agent`, and `country` to Cloudflare D1.
- **`GET /stats?tag=<tag>`**: Token-protected JSON endpoint returning both `sent_emails` (`sent_at`) and `opens` (`opened_at`).
- **`GET /health`**: Simple health check.

## Quick Setup

1. **Create D1 database & apply schema:**
   ```bash
   npx wrangler d1 create email-tracker-db
   # Copy wrangler.example.jsonc -> wrangler.jsonc and fill in your domain + database_id
   npx wrangler d1 execute email-tracker-db --remote --file=schema.sql
   ```

2. **Set your stats secret & deploy:**
   ```bash
   npx wrangler secret put STATS_TOKEN
   npx wrangler deploy
   ```

3. **Record a sent email & embed the pixel:**
   ```bash
   npx wrangler d1 execute email-tracker-db --remote \
     --command "INSERT INTO sent_emails (tag, recipient, subject, sent_at) VALUES ('my-tag', 'to@example.com', 'Subject', '2026-12-02T17:00:00Z');"
   ```
   Embed in your HTML email signature (avoid `display:none` / `visibility:hidden` to reduce spam-filter flags):
   ```html
   <img src="https://track-email.example.com/p/my-tag.png" width="1" height="1" alt="" style="border: 0; outline: none;">
   ```
