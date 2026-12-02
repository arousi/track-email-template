// 1x1 transparent PNG (67 bytes)
const TRANSPARENT_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const PNG_HEADERS = {
  "Content-Type": "image/png",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0",
};

const SCANNER_RE = /(bot|crawler|spider|curl|wget|python-requests|slackbot|discordbot|whatsapp|facebookexternalhit|linkedinbot|headless|preview)/i;
const PIXEL_RE = /^\/p\/([a-zA-Z0-9_-]{1,64})\.png$/;
const CLICK_RE = /^\/c\/([a-zA-Z0-9_-]{1,64})$/;
const TAG_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const ECHO_WINDOW_MS = 15_000;
const HIGH_INTEREST_THRESHOLD = 3;

function classifyClient(ua) {
  if (!ua) return "scanner";
  if (ua.includes("GoogleImageProxy")) return "gmail-proxy";
  if (ua.includes("YahooMailProxy")) return "yahoo-proxy";
  if (ua.includes("AppleMailPrivacyProtection") || (ua.includes("Mozilla/5.0") && ua.includes("CFNetwork"))) {
    return "apple-prefetch";
  }
  if (SCANNER_RE.test(ua)) return "scanner";
  return "human";
}

function getAuthToken(request, url) {
  const auth = request.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7);
  return url.searchParams.get("token") || "";
}

function isAuthorized(request, url, env) {
  return Boolean(env.STATS_TOKEN && getAuthToken(request, url) === env.STATS_TOKEN);
}

function escHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function csvCell(val) {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

async function signPayload(secret, tag, targetUrl) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${tag}:${targetUrl}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

function getAllowedTelegramChatId(env) {
  if (env.TELEGRAM_CHAT_ID) return String(env.TELEGRAM_CHAT_ID);
  if (env.WEBHOOK_URL?.startsWith("https://api.telegram.org/")) {
    try {
      return new URL(env.WEBHOOK_URL).searchParams.get("chat_id");
    } catch {
      return null;
    }
  }
  return null;
}

async function sendWebhookMessage(env, text, extra = {}) {
  if (!env.WEBHOOK_URL) return;
  let body;
  if (env.WEBHOOK_URL.startsWith("https://api.telegram.org/")) {
    body = env.TELEGRAM_CHAT_ID ? { chat_id: env.TELEGRAM_CHAT_ID, text } : { text };
  } else if (env.WEBHOOK_URL.includes("discord.com/api/webhooks/")) {
    body = { content: text };
  } else {
    body = { text, content: text, ...extra };
  }
  await fetch(env.WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function recordOpen(env, tag, openedAt, userAgent) {
  let clientType = classifyClient(userAgent);
  const sentRow = await env.DB.prepare(
    "SELECT recipient, subject, sent_at FROM sent_emails WHERE tag = ?"
  )
    .bind(tag)
    .first();

  if (sentRow?.sent_at) {
    const diff = Date.parse(openedAt) - Date.parse(sentRow.sent_at);
    if (!Number.isNaN(diff) && diff >= 0 && diff < ECHO_WINDOW_MS) {
      clientType = "sender-echo";
    }
  }

  let priorNonEcho = 0;
  if (env.WEBHOOK_URL && clientType !== "sender-echo") {
    const prior = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM opens WHERE tag = ? AND client_type != 'sender-echo'"
    )
      .bind(tag)
      .first();
    priorNonEcho = prior?.cnt ?? 0;
  }

  await env.DB.prepare(
    "INSERT INTO opens (tag, opened_at, user_agent, client_type) VALUES (?, ?, ?, ?)"
  )
    .bind(tag, openedAt, userAgent, clientType)
    .run();

  if (env.WEBHOOK_URL && clientType !== "sender-echo") {
    const newTotal = priorNonEcho + 1;
    if (priorNonEcho === 0) {
      const text = [
        `Email opened: ${tag}`,
        sentRow?.recipient ? `To: ${sentRow.recipient}` : null,
        sentRow?.subject ? `Subject: ${sentRow.subject}` : null,
        `Type: ${clientType}`,
        `Opened: ${openedAt}`,
      ]
        .filter(Boolean)
        .join("\n");
      await sendWebhookMessage(env, text, { tag, client_type: clientType, opened_at: openedAt });
    } else if (newTotal === HIGH_INTEREST_THRESHOLD) {
      const text = [
        `High interest (${newTotal} opens): ${tag}`,
        sentRow?.recipient ? `To: ${sentRow.recipient}` : null,
        sentRow?.subject ? `Subject: ${sentRow.subject}` : null,
        `Latest: ${clientType} at ${openedAt}`,
      ]
        .filter(Boolean)
        .join("\n");
      await sendWebhookMessage(env, text, { tag, event: "high_interest", open_count: newTotal });
    }
  }
}

async function recordClick(env, tag, targetUrl, clickedAt, userAgent) {
  const clientType = classifyClient(userAgent);
  const prior = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM clicks WHERE tag = ?").bind(tag).first();
  await env.DB.prepare(
    "INSERT INTO clicks (tag, url, clicked_at, user_agent, client_type) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(tag, targetUrl, clickedAt, userAgent, clientType)
    .run();

  if (env.WEBHOOK_URL && (prior?.cnt ?? 0) === 0) {
    const sentRow = await env.DB.prepare("SELECT recipient, subject FROM sent_emails WHERE tag = ?").bind(tag).first();
    const text = [
      `Link clicked: ${tag}`,
      sentRow?.recipient ? `To: ${sentRow.recipient}` : null,
      `URL: ${targetUrl}`,
      `Type: ${clientType}`,
      `Clicked: ${clickedAt}`,
    ]
      .filter(Boolean)
      .join("\n");
    await sendWebhookMessage(env, text, { tag, url: targetUrl, client_type: clientType, clicked_at: clickedAt });
  }
}

async function getDashboardRows(env) {
  const { results } = await env.DB.prepare(
    `SELECT s.tag, s.recipient, s.subject, s.sent_at,
            (SELECT COUNT(*) FROM opens o WHERE o.tag = s.tag) AS open_count,
            (SELECT COUNT(*) FROM opens o WHERE o.tag = s.tag AND o.client_type = 'human') AS human_opens,
            (SELECT MAX(o.opened_at) FROM opens o WHERE o.tag = s.tag) AS last_opened_at,
            (SELECT o.client_type FROM opens o WHERE o.tag = s.tag ORDER BY o.id DESC LIMIT 1) AS last_client_type,
            (SELECT COUNT(*) FROM clicks c WHERE c.tag = s.tag) AS click_count
     FROM sent_emails s
     ORDER BY s.id DESC
     LIMIT 150`
  ).all();
  return results;
}

function renderDashboard(rows) {
  const trs = rows
    .map(
      (r) => `<tr>
        <td><code>${escHtml(r.tag)}</code></td>
        <td>${escHtml(r.recipient || "-")}</td>
        <td>${escHtml(r.subject || "-")}</td>
        <td>${escHtml(r.sent_at || "-")}</td>
        <td>${escHtml(r.open_count)} (${escHtml(r.human_opens)} human)</td>
        <td>${escHtml(r.click_count)}</td>
        <td>${escHtml(r.last_opened_at || "-")}</td>
        <td>${escHtml(r.last_client_type || "-")}</td>
      </tr>`
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Email Tracker Dashboard</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #111; background: #fff; }
    .bar { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
    h1 { font-size: 20px; margin: 0 auto 0 0; }
    input { padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 4px; font-size: 13px; min-width: 220px; }
    button { padding: 6px 12px; border: 1px solid #111; background: #111; color: #fff; border-radius: 4px; cursor: pointer; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafc; }
    code { background: #f1f5f9; padding: 2px 4px; border-radius: 3px; }
  </style>
</head>
<body>
  <div class="bar">
    <h1>Email Tracker Dashboard</h1>
    <input id="q" type="search" placeholder="Filter by tag, recipient, subject...">
    <button id="csvBtn" type="button">Export CSV</button>
  </div>
  <table id="tbl">
    <thead>
      <tr>
        <th>Tag</th><th>Recipient</th><th>Subject</th><th>Sent At (UTC)</th><th>Opens</th><th>Clicks</th><th>Last Opened (UTC)</th><th>Last Client</th>
      </tr>
    </thead>
    <tbody>${trs || '<tr><td colspan="8">No tracked emails yet.</td></tr>'}</tbody>
  </table>
  <script>
    const q = document.getElementById('q');
    const rows = Array.from(document.querySelectorAll('#tbl tbody tr'));
    q.addEventListener('input', () => {
      const term = q.value.toLowerCase();
      rows.forEach(r => { r.style.display = r.textContent.toLowerCase().includes(term) ? '' : 'none'; });
    });
    document.getElementById('csvBtn').addEventListener('click', () => {
      const u = new URL(location.href);
      u.searchParams.set('format', 'csv');
      location.href = u.toString();
    });
  </script>
</body>
</html>`;
}

async function handleTelegramCommand(env, text) {
  const cmd = text.trim();
  if (cmd.startsWith("/recent")) {
    const { results } = await env.DB.prepare(
      `SELECT s.tag, s.recipient, s.sent_at,
              (SELECT COUNT(*) FROM opens o WHERE o.tag = s.tag AND o.client_type != 'sender-echo') AS opens,
              (SELECT COUNT(*) FROM clicks c WHERE c.tag = s.tag) AS clicks
       FROM sent_emails s ORDER BY s.id DESC LIMIT 5`
    ).all();
    if (!results.length) return "No sent emails logged yet.";
    return results.map((r) => `• ${r.tag} (${r.recipient}) — ${r.opens} opens, ${r.clicks} clicks`).join("\n");
  }
  if (cmd.startsWith("/unopened")) {
    const { results } = await env.DB.prepare(
      `SELECT s.tag, s.recipient, s.sent_at FROM sent_emails s
       WHERE NOT EXISTS (SELECT 1 FROM opens o WHERE o.tag = s.tag AND o.client_type != 'sender-echo')
         AND NOT EXISTS (SELECT 1 FROM clicks c WHERE c.tag = s.tag)
       ORDER BY s.id DESC LIMIT 10`
    ).all();
    if (!results.length) return "All tracked emails have been opened or clicked.";
    return "Unopened:\n" + results.map((r) => `• ${r.tag} (${r.recipient}, sent ${r.sent_at})`).join("\n");
  }
  if (cmd.startsWith("/stats")) {
    const tag = cmd.split(/\s+/)[1];
    if (!tag || !TAG_RE.test(tag)) return "Usage: /stats <tag>";
    const sent = await env.DB.prepare("SELECT recipient, subject, sent_at FROM sent_emails WHERE tag = ?").bind(tag).first();
    const opens = await env.DB.prepare("SELECT opened_at, client_type FROM opens WHERE tag = ? ORDER BY id DESC LIMIT 5").bind(tag).all();
    const clicks = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM clicks WHERE tag = ?").bind(tag).first();
    return [
      `Tag: ${tag}`,
      sent ? `To: ${sent.recipient} | Sent: ${sent.sent_at}` : "Not registered in sent_emails",
      `Opens: ${opens.results.length} | Clicks: ${clicks?.cnt ?? 0}`,
      ...opens.results.map((o) => `  - ${o.opened_at} (${o.client_type})`),
    ].join("\n");
  }
  return "Commands: /recent, /unopened, /stats <tag>";
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    const pixelMatch = url.pathname.match(PIXEL_RE);
    if (pixelMatch && request.method === "GET") {
      const tag = pixelMatch[1];
      const openedAt = new Date().toISOString();
      const userAgent = (request.headers.get("user-agent") || "").slice(0, 300);

      ctx.waitUntil(
        recordOpen(env, tag, openedAt, userAgent).catch((err) => console.error("Open error:", err))
      );

      return new Response(TRANSPARENT_PNG, { status: 200, headers: PNG_HEADERS });
    }

    const clickMatch = url.pathname.match(CLICK_RE);
    if (clickMatch && request.method === "GET") {
      const tag = clickMatch[1];
      const target = url.searchParams.get("url") || "";
      const sig = url.searchParams.get("sig") || "";
      if (!env.STATS_TOKEN || !/^https?:\/\//i.test(target)) {
        return new Response("Bad request", { status: 400 });
      }
      const expected = await signPayload(env.STATS_TOKEN, tag, target);
      if (sig !== expected) {
        return new Response("Forbidden", { status: 403 });
      }
      const clickedAt = new Date().toISOString();
      const userAgent = (request.headers.get("user-agent") || "").slice(0, 300);
      ctx.waitUntil(
        recordClick(env, tag, target, clickedAt, userAgent).catch((err) => console.error("Click error:", err))
      );
      return Response.redirect(target, 302);
    }

    if (url.pathname === "/sign-link" && request.method === "POST") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Invalid JSON" }, { status: 400 });
      }
      const tag = String(body.tag || "").trim();
      const target = String(body.url || "").trim();
      if (!TAG_RE.test(tag) || !/^https?:\/\//i.test(target)) {
        return Response.json({ error: "Valid tag and http(s) url required" }, { status: 400 });
      }
      const sig = await signPayload(env.STATS_TOKEN, tag, target);
      const clickUrl = `${url.origin}/c/${tag}?url=${encodeURIComponent(target)}&sig=${sig}`;
      return Response.json({ ok: true, click_url: clickUrl });
    }

    if (url.pathname === "/sent" && request.method === "POST") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Invalid JSON" }, { status: 400 });
      }
      const tag = String(body.tag || "").trim();
      const recipient = String(body.recipient || "").trim();
      const subject = String(body.subject || "").trim();
      const sentAt = String(body.sent_at || new Date().toISOString()).trim();
      if (!TAG_RE.test(tag) || !recipient || !subject) {
        return Response.json({ error: "tag, recipient, and subject are required" }, { status: 400 });
      }
      await env.DB.prepare(
        `INSERT INTO sent_emails (tag, recipient, subject, sent_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(tag) DO UPDATE SET recipient = excluded.recipient, subject = excluded.subject, sent_at = excluded.sent_at`
      )
        .bind(tag, recipient, subject, sentAt)
        .run();
      return Response.json({ ok: true, tag, recipient, subject, sent_at: sentAt });
    }

    if (url.pathname === "/stats" && request.method === "GET") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const tag = url.searchParams.get("tag");
      const sentQuery = tag
        ? env.DB.prepare("SELECT tag, recipient, subject, sent_at, reminded_at FROM sent_emails WHERE tag = ?").bind(tag)
        : env.DB.prepare("SELECT tag, recipient, subject, sent_at, reminded_at FROM sent_emails ORDER BY id DESC LIMIT 50");
      const opensQuery = tag
        ? env.DB.prepare("SELECT id, tag, opened_at, user_agent, client_type FROM opens WHERE tag = ? ORDER BY id DESC LIMIT 100").bind(tag)
        : env.DB.prepare("SELECT id, tag, opened_at, user_agent, client_type FROM opens ORDER BY id DESC LIMIT 100");
      const clicksQuery = tag
        ? env.DB.prepare("SELECT id, tag, url, clicked_at, user_agent, client_type FROM clicks WHERE tag = ? ORDER BY id DESC LIMIT 100").bind(tag)
        : env.DB.prepare("SELECT id, tag, url, clicked_at, user_agent, client_type FROM clicks ORDER BY id DESC LIMIT 100");

      const [sentRes, opensRes, clicksRes] = await Promise.all([sentQuery.all(), opensQuery.all(), clicksQuery.all()]);
      return Response.json({
        sent: sentRes.results,
        open_count: opensRes.results.length,
        human_open_count: opensRes.results.filter((o) => o.client_type === "human").length,
        click_count: clicksRes.results.length,
        opens: opensRes.results,
        clicks: clicksRes.results,
      });
    }

    if (url.pathname === "/dashboard" && request.method === "GET") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const rows = await getDashboardRows(env);
      if (url.searchParams.get("format") === "csv") {
        const header = ["tag", "recipient", "subject", "sent_at", "open_count", "human_opens", "click_count", "last_opened_at", "last_client_type"].join(",");
        const lines = rows.map((r) =>
          [r.tag, r.recipient, r.subject, r.sent_at, r.open_count, r.human_opens, r.click_count, r.last_opened_at, r.last_client_type]
            .map(csvCell)
            .join(",")
        );
        return new Response([header, ...lines].join("\n"), {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="email-tracker-export.csv"',
          },
        });
      }
      return new Response(renderDashboard(rows), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname === "/telegram-webhook" && request.method === "POST") {
      const allowedChatId = getAllowedTelegramChatId(env);
      let update;
      try {
        update = await request.json();
      } catch {
        return new Response("Bad request", { status: 400 });
      }
      const chatId = String(update?.message?.chat?.id || "");
      const text = update?.message?.text || "";
      if (!allowedChatId || chatId !== allowedChatId) {
        return Response.json({ ok: true });
      }
      const reply = await handleTelegramCommand(env, text);
      await sendWebhookMessage(env, reply);
      return Response.json({ ok: true });
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(_event, env, _ctx) {
    const days = Number(env.FOLLOWUP_DAYS || 4);
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT tag, recipient, subject, sent_at FROM sent_emails
       WHERE reminded_at IS NULL AND sent_at <= ?
         AND NOT EXISTS (SELECT 1 FROM opens o WHERE o.tag = sent_emails.tag AND o.client_type != 'sender-echo')
         AND NOT EXISTS (SELECT 1 FROM clicks c WHERE c.tag = sent_emails.tag)
       LIMIT 10`
    )
      .bind(cutoff)
      .all();

    if (!results.length || !env.WEBHOOK_URL) return;
    const now = new Date().toISOString();
    const lines = results.map((r) => `• ${r.tag} (${r.recipient}) — sent ${r.sent_at}`);
    await sendWebhookMessage(env, `Follow-up reminder (unopened > ${days}d):\n` + lines.join("\n"));

    for (const r of results) {
      await env.DB.prepare("UPDATE sent_emails SET reminded_at = ? WHERE tag = ?").bind(now, r.tag).run();
    }
  },
};
