// Inbox Sentinel — Cloudflare Worker. Static demo page + a JSON API an agent can call.
import { scan, VERSION } from "./engine.js";
import { normalizeInput } from "./parse.js";
import { SAMPLES } from "./samples.js";
import PAGE from "./page.html";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type"
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

const ROUTES = ["GET /", "GET /api/health", "GET /api/samples", "POST /api/scan"];

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/") {
      return new Response(PAGE, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
      });
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true, engine: `inbox-sentinel/${VERSION}`, routes: ROUTES });
    }

    if (url.pathname === "/api/samples") {
      return json({ count: SAMPLES.length, samples: SAMPLES });
    }

    if (url.pathname === "/api/scan") {
      if (request.method !== "POST") return json({ error: "Use POST with a JSON body or a raw email." }, 405);
      const type = request.headers.get("content-type") || "";
      let input;
      try {
        input = type.includes("text/plain") ? { raw: await request.text() } : await request.json();
      } catch {
        return json({ error: "Body is not valid JSON." }, 400);
      }
      if (!input || (!input.raw && !input.from && !input.body)) {
        return json({ error: "Send { raw } with a whole email, or { from, subject, body }.", example: { raw: "From: a@b.example\nSubject: hi\n\nhello" } }, 400);
      }
      const result = scan(normalizeInput(input));
      return json(result);
    }

    return json({ error: "Not found.", routes: ROUTES }, 404);
  }
};
