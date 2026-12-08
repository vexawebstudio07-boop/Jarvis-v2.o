import { adapt } from "./_lib/nodeCompat.mjs";
// /api/tools — Free-first external intelligence tools for JARVIS:
// Weather (Open-Meteo), News (free Algolia/HN & optional GNews), Wikipedia, Maps/Directions links, Safe Calculator, Date/Time.
import { guard } from "./_lib/security.mjs";

const WMO_CODES = {
  0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Foggy", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle",
  61: "Light rain", 63: "Moderate rain", 65: "Heavy rain", 71: "Light snow",
  73: "Moderate snow", 75: "Heavy snow", 80: "Rain showers", 81: "Moderate showers",
  82: "Violent showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Severe thunderstorm",
};

// Safe recursive-descent math expression evaluator (no eval, no Function)
export function safeEvaluateMath(expr) {
  const src = String(expr || "")
    .toLowerCase()
    .replace(/\bpi\b/g, String(Math.PI))
    .replace(/\be\b/g, String(Math.E))
    .replace(/\s+/g, "");
  if (!src || src.length > 160 || !/^[0-9+\-*/%^().a-z]+$/.test(src)) {
    throw new Error("Invalid math expression.");
  }
  let pos = 0;
  const peek = () => src[pos] || "";
  const next = () => src[pos++];

  function parseExpr() {
    let val = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = parseTerm();
      val = op === "+" ? val + r : val - r;
    }
    return val;
  }
  function parseTerm() {
    let val = parsePower();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = parsePower();
      if ((op === "/" || op === "%") && r === 0) throw new Error("Division by zero.");
      val = op === "*" ? val * r : op === "/" ? val / r : val % r;
    }
    return val;
  }
  function parsePower() {
    let val = parseUnary();
    if (peek() === "^") {
      next();
      val = Math.pow(val, parsePower());
    }
    return val;
  }
  function parseUnary() {
    if (peek() === "-") { next(); return -parseUnary(); }
    if (peek() === "+") { next(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    if (peek() === "(") {
      next();
      const v = parseExpr();
      if (next() !== ")") throw new Error("Mismatched parentheses.");
      return v;
    }
    if (/[a-z]/.test(peek())) {
      let fn = "";
      while (/[a-z]/.test(peek())) fn += next();
      if (next() !== "(") throw new Error(`Expected '(' after ${fn}.`);
      const arg = parseExpr();
      if (next() !== ")") throw new Error("Mismatched parentheses.");
      const fns = {
        sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos,
        tan: Math.tan, log: Math.log10, ln: Math.log, round: Math.round,
        floor: Math.floor, ceil: Math.ceil,
      };
      if (!fns[fn]) throw new Error(`Unsupported function: ${fn}`);
      return fns[fn](arg);
    }
    const start = pos;
    while (/[0-9.]/.test(peek())) next();
    if (pos === start) throw new Error("Unexpected token in expression.");
    const num = Number(src.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Invalid number.");
    return num;
  }

  const result = parseExpr();
  if (pos < src.length || !Number.isFinite(result)) throw new Error("Invalid math expression.");
  return Math.round(result * 1e10) / 1e10;
}

async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "JARVIS-V3/1.0" } });
    if (!res.ok) throw new Error(`Upstream returned ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export async function getWeather(location) {
  const loc = String(location || "Chennai").trim().slice(0, 80);
  const geo = await fetchJsonWithTimeout(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc)}&count=1&language=en&format=json`
  );
  const place = geo?.results?.[0];
  if (!place) return { ok: false, error: `Could not find location "${loc}".` };
  const wx = await fetchJsonWithTimeout(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`
  );
  const cur = wx?.current || {};
  const desc = WMO_CODES[cur.weather_code] || "Clear";
  return {
    ok: true,
    tool: "weather",
    location: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    temperatureC: cur.temperature_2m,
    feelsLikeC: cur.apparent_temperature,
    humidity: cur.relative_humidity_2m,
    windKmh: cur.wind_speed_10m,
    condition: desc,
    summary: `In ${place.name}, it is currently ${cur.temperature_2m}°C (${desc}), feels like ${cur.apparent_temperature}°C, humidity ${cur.relative_humidity_2m}%, wind ${cur.wind_speed_10m} km/h.`,
  };
}

export async function getWikipedia(query) {
  const q = String(query || "").trim().slice(0, 120);
  if (!q) return { ok: false, error: "Wikipedia query is required." };
  const search = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=3&namespace=0&format=json`
  );
  const title = search?.[1]?.[0];
  if (!title) return { ok: false, error: `No Wikipedia article found for "${q}".` };
  const summary = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  );
  return {
    ok: true,
    tool: "wikipedia",
    title: summary.title || title,
    extract: summary.extract || "",
    url: summary?.content_urls?.desktop?.page || search?.[3]?.[0] || "",
    summary: summary.extract || `Found Wikipedia article: ${title}`,
  };
}

export async function getNews(topic = "") {
  const q = String(topic || "").trim().slice(0, 80);
  const gnewsKey = process.env.GNEWS_API_KEY?.trim();
  if (gnewsKey) {
    try {
      const endpoint = q
        ? `https://gnews.io/api/v4/search?q=${encodeURIComponent(q)}&lang=en&max=5&apikey=${encodeURIComponent(gnewsKey)}`
        : `https://gnews.io/api/v4/top-headlines?category=general&lang=en&max=5&apikey=${encodeURIComponent(gnewsKey)}`;
      const data = await fetchJsonWithTimeout(endpoint);
      const articles = (data?.articles || []).slice(0, 5).map((a) => ({
        title: a.title,
        source: a.source?.name || "GNews",
        url: a.url,
        publishedAt: a.publishedAt,
      }));
      if (articles.length) {
        return {
          ok: true,
          tool: "news",
          source: "GNews",
          articles,
          summary: `Top headlines: ${articles.map((a, i) => `${i + 1}. ${a.title}`).join(" ")}`,
        };
      }
    } catch {}
  }

  // Free-first fallback: Hacker News Algolia API (no key required)
  const hnUrl = q
    ? `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=5`
    : `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=5`;
  const hn = await fetchJsonWithTimeout(hnUrl);
  const articles = (hn?.hits || []).slice(0, 5).map((h) => ({
    title: h.title,
    source: "Hacker News",
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    publishedAt: h.created_at,
  }));
  return {
    ok: true,
    tool: "news",
    source: "Hacker News (free)",
    articles,
    summary: articles.length
      ? `Here are the top headlines: ${articles.map((a, i) => `${i + 1}. ${a.title}`).join(" ")}`
      : "No headlines found right now.",
  };
}

export function getMapsInfo({ query = "", origin = "", destination = "" }) {
  if (destination) {
    const dirUrl = `https://www.google.com/maps/dir/?api=1&${origin ? `origin=${encodeURIComponent(origin)}&` : ""}destination=${encodeURIComponent(destination)}`;
    return {
      ok: true,
      tool: "directions",
      origin: origin || "Current location",
      destination,
      url: dirUrl,
      summary: `Directions to ${destination} are ready. Click the link to open Google Maps.`,
    };
  }
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "Location or destination is required." };
  const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  return {
    ok: true,
    tool: "maps",
    query: q,
    url,
    summary: `Opened Google Maps search for ${q}.`,
  };
}

async function handler(req) {
  const g = guard(req, { methods: "GET, POST, OPTIONS", bucket: "tools", limit: 60 });
  if (g.response) return g.response;
  const H = g.jsonHeaders;
  const send = (s, o) => new Response(JSON.stringify(o), { status: s, headers: H });

  let params = {};
  if (req.method === "GET") {
    const u = new URL(req.url);
    params = Object.fromEntries(u.searchParams.entries());
  } else if (req.method === "POST") {
    try { params = await req.json(); } catch { return send(400, { error: "Invalid JSON body" }); }
  } else {
    return send(405, { error: "Method not allowed" });
  }

  const tool = String(params?.tool || "").trim().toLowerCase();
  try {
    if (tool === "weather") return send(200, await getWeather(params.location || params.query));
    if (tool === "wikipedia") return send(200, await getWikipedia(params.query));
    if (tool === "news") return send(200, await getNews(params.topic || params.query));
    if (tool === "maps" || tool === "directions") return send(200, getMapsInfo(params));
    if (tool === "calc" || tool === "calculate") {
      const value = safeEvaluateMath(params.expression || params.query);
      return send(200, { ok: true, tool: "calc", expression: params.expression || params.query, value, summary: `The answer is ${value}.` });
    }
    if (tool === "datetime" || tool === "time") {
      const tz = typeof params.timezone === "string" && params.timezone.trim() ? params.timezone.trim() : "Asia/Kolkata";
      const now = new Date();
      let formatted;
      try {
        formatted = now.toLocaleString("en-IN", { timeZone: tz, dateStyle: "full", timeStyle: "short" });
      } catch {
        formatted = now.toUTCString();
      }
      return send(200, { ok: true, tool: "datetime", iso: now.toISOString(), formatted, summary: `It is currently ${formatted}.` });
    }
    return send(400, { error: "Unknown tool. Supported: weather, news, wikipedia, maps, directions, calc, datetime." });
  } catch (err) {
    return send(502, { ok: false, error: err?.message || "Tool execution failed." });
  }
}

export async function GET(r) { return handler(r); }
export async function POST(r) { return handler(r); }
export async function OPTIONS(r) { return handler(r); }
export default adapt(handler);
