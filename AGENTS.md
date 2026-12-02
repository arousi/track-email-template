# Agent Setup & Usage Guide (`track-email-template`)

Follow these exact steps to provision D1, configure secrets, deploy the Worker, and track emails.

## 1. Domain & DNS Setup (Cloudflare as DNS Manager)
1. **Move DNS to Cloudflare:** Add your domain in Cloudflare Dashboard, then update your domain's **nameservers** at your registrar to the two `*.ns.cloudflare.com` nameservers Cloudflare assigns.
2. **Custom Domain for Tracker:** In `wrangler.jsonc`, set `"routes": [{ "pattern": "track-email.yourdomain.com", "custom_domain": true }]`—Cloudflare automatically creates the proxied DNS record and SSL certificate on deploy.
3. **Optional — Cloudflare Email Routing (`me@yourdomain.com` → Gmail):**
   - If the domain has an existing `MX` record from an old mail server, delete it first (`wrangler email routing enable` fails with `code: 2008` if non-Cloudflare MX records exist).
   - Enable Email Routing & create your forwarding rule:
     ```bash
     npx wrangler email routing enable yourdomain.com
     npx wrangler email routing addresses create you@gmail.com
     npx wrangler email routing rules create yourdomain.com \
       --name "Forward me@yourdomain.com" \
       --match-type literal --match-field to --match-value "me@yourdomain.com" \
       --action-type forward --action-value "you@gmail.com"
     ```
   - Verify required DNS records (`route1/2/3.mx.cloudflare.net`, SPF `v=spf1 include:_spf.mx.cloudflare.net ~all`, DKIM) with:
     ```bash
     npx wrangler email routing dns get yourdomain.com
     ```

## 2. Install Dependencies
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

## 3. Mint Tokens & Set Secrets
1. **Generate `STATS_TOKEN` locally** (never commit it):
   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   npx wrangler secret put STATS_TOKEN
   ```
2. **Optional — Free Telegram Alert Bot (`WEBHOOK_URL`):**
   - Message `@BotFather` on Telegram → send `/newbot`, choose a name/username, and copy the `<BOT_TOKEN>`.
   - Open a chat with your new bot and send `/start` (or add the bot to a group).
   - Fetch your `<CHAT_ID>` by calling:
     ```bash
     curl "https://api.telegram.org/bot<BOT_TOKEN>/getUpdates"
     ```
     Read `result[0].message.chat.id` from the JSON response.
   - Store the webhook URL as a Cloudflare Worker secret:
     ```bash
     npx wrangler secret put WEBHOOK_URL
     # Paste: https://api.telegram.org/bot<BOT_TOKEN>/sendMessage?chat_id=<CHAT_ID>
     ```
     *(Alternatively, set `WEBHOOK_URL` without `?chat_id=` and set `npx wrangler secret put TELEGRAM_CHAT_ID`.)*
3. **Deploy & Optional Telegram Interactive Commands:**
   ```bash
   npm run deploy

   # Optional: enable /recent, /unopened, /stats <tag> in your Telegram bot
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://track-email.yourdomain.com/telegram-webhook"}'
   ```

## 5. Register Sends, Sign Links & Query Engagement
- **Register send:**
  ```bash
  curl -X POST https://track-email.yourdomain.com/sent \
    -H "Authorization: Bearer $STATS_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"tag":"unique-tag","recipient":"to@example.com","subject":"Subject"}'
  ```
- **Sign a tracked link (optional):**
  ```bash
  curl -X POST https://track-email.yourdomain.com/sign-link \
    -H "Authorization: Bearer $STATS_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"tag":"unique-tag","url":"https://linkedin.com/in/yourhandle"}'
  ```
- **Embed pixel in HTML email** (avoid `display:none` / `visibility:hidden` to reduce spam-filter flags):
  ```html
  <img src="https://track-email.yourdomain.com/p/unique-tag.png" width="1" height="1" alt="" style="border: 0; outline: none;">
  ```
- **Query stats / dashboard / CSV:** `GET /stats?tag=unique-tag`, `GET /dashboard?token=$STATS_TOKEN`, or `GET /dashboard?token=$STATS_TOKEN&format=csv`.
