# Agent Setup & Usage Guide (`track-email-template`)

Follow these exact steps to provision D1, configure secrets, deploy the Worker, and track emails.

## 1. Install Dependencies
```bash
npm install
```

## 2. Provision D1 & Configure `wrangler.jsonc`
1. Copy `wrangler.example.jsonc` to `wrangler.jsonc`.
2. Create the D1 database:
   ```bash
   npm run db:create
   ```
3. Paste the returned `database_id` and your custom domain (e.g. `track-email.yourdomain.com`) into `wrangler.jsonc`.
4. Apply the schema:
   ```bash
   npm run db:migrate:remote
   ```

## 3. Set Secrets & Deploy
```bash
# Required for POST /sent, GET /stats, and GET /dashboard
npx wrangler secret put STATS_TOKEN

# Optional: Telegram (https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<CHAT_ID>), Discord, or Slack
npx wrangler secret put WEBHOOK_URL

npm run deploy
```

## 4. Register a Sent Email & Embed Pixel
- **Register send:**
  ```bash
  curl -X POST https://track-email.yourdomain.com/sent \
    -H "Authorization: Bearer $STATS_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"tag":"unique-tag","recipient":"to@example.com","subject":"Subject"}'
  ```
- **Embed in HTML email** (avoid `display:none` / `visibility:hidden` to reduce spam-filter flags):
  ```html
  <img src="https://track-email.yourdomain.com/p/unique-tag.png" width="1" height="1" alt="" style="border: 0; outline: none;">
  ```
- **Query opens:** `GET https://track-email.yourdomain.com/stats?tag=unique-tag` with `Authorization: Bearer $STATS_TOKEN`.
