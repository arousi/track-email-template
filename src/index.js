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
const TAG_RE = /^\/p\/([a-zA-Z0-9_-]{1,64})\.png$/;
const ECHO_WINDOW_MS = 15_000;

function classifyClient(ua) {
  if (!ua) return "scanner";
  if (ua.includes("GoogleImageProxy")) return "gmail-proxy";
  if (ua.includes("AppleMailPrivacyProtection") || ua.includes("Mozilla/5.0") && ua.includes("CFNetwork")) {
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

async function sendWebhookAlert(env, payload) {
  if (!env.WEBHOOK_URL) return;
  const text = [
    `Email opened: ${payload.tag}`,
    payload.recipient ? `To: ${payload.recipient}` : null,
    payload.subject ? `Subject: ${payload.subject}` : null,
    `Type: ${payload.client_type} | Country: ${payload.country}`,
    `Opened: ${payload.opened_at}`,
  ]
    .filter(Boolean)
    .join("\n");

  let body;
  if (env.WEBHOOK_URL.startsWith("https://api.telegram.org/")) {
    body = env.TELEGRAM_CHAT_ID ? { chat_id: env.TELEGRAM_CHAT_ID, text } : { text };
  } else if (env.WEBHOOK_URL.includes("discord.com/api/webhooks/")) {
    body = { content: text };
  } else {
    body = { text, content: text, ...payload };
  }

  await fetch(env.WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function recordOpen(env, tag, openedAt, userAgent, country) {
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

  let shouldAlert = false;
  if (env.WEBHOOK_URL && clientType !== "sender-echo") {
    const prior = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM opens WHERE tag = ? AND client_type != 'sender-echo'"
    )
      .bind(tag)
      .first();
    shouldAlert = (prior?.cnt ?? 0) === 0;
  }

  await env.DB.prepare(
    "INSERT INTO opens (tag, opened_at, user_agent, country, client_type) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(tag, openedAt, userAgent, country, clientType)
    .run();

  if (shouldAlert) {
    await sendWebhookAlert(env, {
      tag,
      recipient: sentRow?.recipient || null,
      subject: sentRow?.subject || null,
      client_type: clientType,
      country,
      opened_at: openedAt,
    });
  }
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
  <title>Email Open Tracker Dashboard</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #111; background: #fff; }
    h1 { font-size: 20px; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafc; }
    code { background: #f1f5f9; padding: 2px 4px; border-radius: 3px; }
  </style>
</head>
<body>
  <h1>Email Open Tracker</h1>
  <table>
    <thead>
      <tr>
        <th>Tag</th><th>Recipient</th><th>Subject</th><th>Sent At (UTC)</th><th>Opens</th><th>Last Opened (UTC)</th><th>Last Client</th>
      </tr>
    </thead>
    <tbody>${trs || '<tr><td colspan="7">No tracked emails yet.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    const pixelMatch = url.pathname.match(TAG_RE);
    if (pixelMatch && request.method === "GET") {
      const tag = pixelMatch[1];
      const openedAt = new Date().toISOString();
      const userAgent = (request.headers.get("user-agent") || "").slice(0, 300);
      const country = request.cf?.country || "unknown";

      ctx.waitUntil(
        recordOpen(env, tag, openedAt, userAgent, country).catch((err) =>
          console.error("Open tracking error:", err)
        )
      );

      return new Response(TRANSPARENT_PNG, { status: 200, headers: PNG_HEADERS });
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
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tag) || !recipient || !subject) {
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
        ? env.DB.prepare("SELECT tag, recipient, subject, sent_at FROM sent_emails WHERE tag = ?").bind(tag)
        : env.DB.prepare("SELECT tag, recipient, subject, sent_at FROM sent_emails ORDER BY id DESC LIMIT 50");
      const opensQuery = tag
        ? env.DB.prepare(
            "SELECT id, tag, opened_at, user_agent, country, client_type FROM opens WHERE tag = ? ORDER BY id DESC LIMIT 100"
          ).bind(tag)
        : env.DB.prepare(
            "SELECT id, tag, opened_at, user_agent, country, client_type FROM opens ORDER BY id DESC LIMIT 100"
          );

      const [sentRes, opensRes] = await Promise.all([sentQuery.all(), opensQuery.all()]);
      const humanOpens = opensRes.results.filter((o) => o.client_type === "human").length;
      return Response.json({
        sent: sentRes.results,
        open_count: opensRes.results.length,
        human_open_count: humanOpens,
        opens: opensRes.results,
      });
    }

    if (url.pathname === "/dashboard" && request.method === "GET") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const { results } = await env.DB.prepare(
        `SELECT s.tag, s.recipient, s.subject, s.sent_at,
                COUNT(o.id) AS open_count,
                SUM(CASE WHEN o.client_type = 'human' THEN 1 ELSE 0 END) AS human_opens,
                MAX(o.opened_at) AS last_opened_at,
                (SELECT o2.client_type FROM opens o2 WHERE o2.tag = s.tag ORDER BY o2.id DESC LIMIT 1) AS last_client_type
         FROM sent_emails s
         LEFT JOIN opens o ON s.tag = o.tag
         GROUP BY s.tag
         ORDER BY s.id DESC
         LIMIT 100`
      ).all();

      return new Response(renderDashboard(results), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    return new Response("Not found", { status: 404 });
  },
};
