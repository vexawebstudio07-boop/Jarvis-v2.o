// Shared request guard for JARVIS API routes (added in V3 Stage 2a).
// - Origin check: blocks other websites from calling your API from a visitor's browser.
// - Best-effort rate limit: stops quota burning (in-memory, per serverless instance).
// - Size limit: rejects huge request bodies early.
// Backward compatible: same-origin requests and requests with no Origin header keep working.

const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim().replace(/\/$/, "").toLowerCase())
  .filter(Boolean);

const MAX_BODY_BYTES = 1_500_000;
const buckets = new Map();

function isLocalOrigin(origin) {
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1";
  } catch {
    return false;
  }
}

export function checkOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return { allowed: true, origin: "" }; // same-origin GET, curl, server-to-server
  const clean = origin.replace(/\/$/, "").toLowerCase();
  let reqHost = "";
  try {
    reqHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || new URL(req.url).host).toLowerCase();
  } catch {}
  let originHost = "";
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {}
  const allowed =
    (originHost && originHost === reqHost) || EXTRA_ORIGINS.includes(clean) || isLocalOrigin(origin);
  return { allowed, origin };
}

function clientKey(req) {
  const fwd = req.headers.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
}

export function rateLimit(req, bucket, limitPerMin) {
  const now = Date.now();
  const key = `${bucket}:${clientKey(req)}`;
  let entry = buckets.get(key);
  if (!entry || entry.reset <= now) {
    entry = { count: 0, reset: now + 60_000 };
    buckets.set(key, entry);
  }
  entry.count += 1;
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
  }
  return { ok: entry.count <= limitPerMin, retryAfter: Math.max(1, Math.ceil((entry.reset - now) / 1000)) };
}

/**
 * guard(req, { methods, bucket, limit })
 * returns { headers, jsonHeaders, response? }  — if response is set, return it immediately.
 */
export function guard(req, { methods = "POST, OPTIONS", bucket = "api", limit = 60 } = {}) {
  const { allowed, origin } = checkOrigin(req);
  const headers = {
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
  if (allowed && origin) headers["Access-Control-Allow-Origin"] = origin;
  const jsonHeaders = { ...headers, "Content-Type": "application/json" };

  if (!allowed) {
    return {
      headers,
      jsonHeaders,
      response: new Response(JSON.stringify({ error: "Origin not allowed." }), { status: 403, headers: jsonHeaders }),
    };
  }
  if (req.method === "OPTIONS") {
    return { headers, jsonHeaders, response: new Response(null, { status: 204, headers }) };
  }

  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) {
    return {
      headers,
      jsonHeaders,
      response: new Response(JSON.stringify({ error: "Request body too large." }), { status: 413, headers: jsonHeaders }),
    };
  }

  const envLimit = Number(process.env.RATE_LIMIT_PER_MIN || 0);
  const rl = rateLimit(req, bucket, envLimit > 0 ? envLimit : limit);
  if (!rl.ok) {
    const h = { ...jsonHeaders, "Retry-After": String(rl.retryAfter) };
    return {
      headers,
      jsonHeaders: h,
      response: new Response(JSON.stringify({ error: "Too many requests. Please wait a moment and try again." }), {
        status: 429,
        headers: h,
      }),
    };
  }
  return { headers, jsonHeaders };
}
