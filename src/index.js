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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    // Tracking pixel endpoint: /p/<tag>.png
    const pixelMatch = url.pathname.match(/^\/p\/([a-zA-Z0-9_-]{1,64})\.png$/);
    if (pixelMatch && request.method === "GET") {
      const tag = pixelMatch[1];
      const openedAt = new Date().toISOString();
      const userAgent = (request.headers.get("user-agent") || "").slice(0, 300);
      const country = request.cf?.country || "unknown";

      ctx.waitUntil(
        env.DB.prepare(
          "INSERT INTO opens (tag, opened_at, user_agent, country) VALUES (?, ?, ?, ?)"
        )
          .bind(tag, openedAt, userAgent, country)
          .run()
          .catch((err) => console.error("D1 insert failed:", err))
      );

      return new Response(TRANSPARENT_PNG, { status: 200, headers: PNG_HEADERS });
    }

    // Protected stats endpoint: GET /stats?tag=...
    if (url.pathname === "/stats" && request.method === "GET") {
      const authHeader = request.headers.get("authorization") || "";
      const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
      const token = bearer || url.searchParams.get("token") || "";

      if (!env.STATS_TOKEN || token !== env.STATS_TOKEN) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      const tag = url.searchParams.get("tag");
      const sentQuery = tag
        ? env.DB.prepare("SELECT tag, recipient, subject, sent_at FROM sent_emails WHERE tag = ?").bind(tag)
        : env.DB.prepare("SELECT tag, recipient, subject, sent_at FROM sent_emails ORDER BY id DESC LIMIT 50");
      const opensQuery = tag
        ? env.DB.prepare(
            "SELECT id, tag, opened_at, user_agent, country FROM opens WHERE tag = ? ORDER BY id DESC LIMIT 100"
          ).bind(tag)
        : env.DB.prepare(
            "SELECT id, tag, opened_at, user_agent, country FROM opens ORDER BY id DESC LIMIT 100"
          );

      const [sentRes, opensRes] = await Promise.all([sentQuery.all(), opensQuery.all()]);
      return Response.json({
        sent: sentRes.results,
        open_count: opensRes.results.length,
        opens: opensRes.results,
      });
    }

    return new Response("Not found", { status: 404 });
  },
};
