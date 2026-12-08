import { adapt } from "./_lib/nodeCompat.mjs";
// /api/studio — Creator Studio: prompt / screenshot / URL -> real website files (HTML, React, Vue, Next.js).
import { runProviderCompletion } from "./_lib/providers.mjs";
import { guard } from "./_lib/security.mjs";

const OK_EXT = /\.(html|css|js|jsx|ts|tsx|vue|mjs|json|svg|txt|md)$/i;
const MAX_FILES = 16, MAX_FILE_CHARS = 60000, MAX_CONTEXT_CHARS = 45000;
const ALLOWED_FRAMEWORKS = new Set(["html", "react", "vue", "nextjs"]);
const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const BASE_FORMAT =
  "Reply ONLY with file blocks, each exactly:\n" +
  "=== FILE: path ===\n<complete file content>\n=== END ===\n" +
  "When a CURRENT PROJECT is given, return only the files you change or add, each with its full new content. " +
  "After the blocks add one line: NOTE: <short summary of what you did>.";

const FRAMEWORK_RULES = {
  html:
    "You are the website builder inside JARVIS. " +
    "Rules: plain HTML, CSS and JavaScript only; no external scripts or remote images; styles in style.css, behaviour in script.js; " +
    "link pages to each other with relative links (index.html, about.html); responsive, accessible, modern design. " + BASE_FORMAT,
  react:
    "You are the React website builder inside JARVIS. " +
    "Generate a clean React 18 project with package.json, src/App.jsx, src/style.css, AND a working standalone preview index.html (using React 18 & Babel UMD or inline ESM so it renders directly in an iframe preview). " +
    "Use modern responsive CSS and clean component architecture. " + BASE_FORMAT,
  vue:
    "You are the Vue 3 website builder inside JARVIS. " +
    "Generate a clean Vue 3 project with package.json, src/App.vue, src/main.js, src/style.css, AND a working standalone preview index.html (using Vue 3 global build so it renders directly in an iframe preview). " +
    "Use modern responsive CSS and Composition API. " + BASE_FORMAT,
  nextjs:
    "You are the Next.js App Router website builder inside JARVIS. " +
    "Generate a clean Next.js project with package.json, next.config.mjs, app/layout.jsx, app/page.jsx, app/globals.css, AND a standalone preview index.html that mirrors the exact UI so it can be previewed live in Creator Studio. " + BASE_FORMAT,
};

export function safePath(p) {
  const s = String(p || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!s || s.startsWith("/") || s.includes("..") || !/^[\w\-./]+$/.test(s) || !OK_EXT.test(s)) return null;
  return s;
}

export function parseFiles(text) {
  const files = [];
  const re = /=== FILE: (.+?) ===\r?\n([\s\S]*?)\r?\n=== END ===/g;
  let m;
  while ((m = re.exec(text)) && files.length < MAX_FILES) {
    const path = safePath(m[1]);
    if (path && m[2].length <= MAX_FILE_CHARS) files.push({ path, content: m[2] });
  }
  return { files, note: (/NOTE:\s*(.+)/.exec(text) || [])[1] || "" };
}

function isPrivateHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h || h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^0\./.test(h)) return true;
  const m172 = /^172\.(\d+)\./.exec(h);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

async function fetchUrlSummary(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "").trim()); } catch { throw new Error("Invalid source URL."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http:// and https:// URLs are allowed.");
  if (isPrivateHost(u.hostname)) throw new Error("Private or local network URLs are blocked.");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(u.toString(), { signal: ctrl.signal, headers: { "User-Agent": "JARVIS-Studio/3.0" } });
    if (!res.ok) throw new Error(`Could not fetch URL (HTTP ${res.status}).`);
    const html = (await res.text()).slice(0, 80000);
    const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1]?.trim() || u.hostname;
    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 6000);
    return { url: u.toString(), title, text: stripped };
  } finally {
    clearTimeout(t);
  }
}

async function handler(req) {
  const g = guard(req, { methods: "POST, OPTIONS", bucket: "studio", limit: 20 });
  if (g.response) return g.response;
  const H = g.jsonHeaders, fail = (s, e) => new Response(JSON.stringify({ error: e }), { status: s, headers: H });
  if (req.method !== "POST") return fail(405, "Method not allowed");
  let body;
  try { body = await req.json(); } catch { return fail(400, "Invalid JSON body"); }

  const framework = ALLOWED_FRAMEWORKS.has(String(body?.framework || "").toLowerCase())
    ? String(body.framework).toLowerCase()
    : "html";

  let image = null;
  if (body?.image && typeof body.image === "object") {
    const mime = String(body.image.mimeType || "").toLowerCase();
    const b64 = String(body.image.base64 || "");
    if (!ALLOWED_IMAGE_MIMES.has(mime) || !b64 || b64.length > 1_000_000) {
      return fail(400, "Invalid screenshot image (must be PNG, JPEG, or WebP under 750 KB).");
    }
    image = { mimeType: mime, base64: b64 };
  }

  let urlContext = "";
  if (typeof body?.sourceUrl === "string" && body.sourceUrl.trim()) {
    try {
      const info = await fetchUrlSummary(body.sourceUrl);
      urlContext = `\nSOURCE URL TO CONVERT (${info.url}, title: "${info.title}"):\n${info.text}\n`;
    } catch (err) {
      return fail(400, err.message || "Could not load source URL.");
    }
  }

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : (image ? "Recreate this screenshot as a clean, responsive website." : urlContext ? "Convert this webpage into a modern, clean responsive website." : "");
  if (!prompt) return fail(400, "Prompt is required");
  if (prompt.length > 2000) return fail(400, "Prompt is too long (max 2000 characters).");

  let context = "", used = 0;
  for (const f of Array.isArray(body?.files) ? body.files.slice(0, MAX_FILES) : []) {
    const path = safePath(f?.path);
    if (!path || typeof f.content !== "string") continue;
    used += f.content.length;
    if (used > MAX_CONTEXT_CHARS) break;
    context += `=== FILE: ${path} ===\n${f.content}\n=== END ===\n`;
  }
  const message = `${context ? `CURRENT PROJECT:\n${context}\n` : ""}${urlContext}REQUEST: ${prompt}`;

  const r = await runProviderCompletion({
    provider: typeof body?.provider === "string" ? body.provider : "auto",
    model: typeof body?.model === "string" ? body.model : "",
    systemPrompt: FRAMEWORK_RULES[framework],
    message,
    image,
    maxTokens: framework === "html" && !image ? 2048 : 4096,
    useSearch: false,
    timeoutMs: 26000,
  });
  if (!r.ok) return fail(r.status || 502, r.error);

  const { files, note } = parseFiles(r.reply);
  if (!files.length) return fail(502, "The AI did not return any website files. Please try again or rephrase.");
  return new Response(JSON.stringify({ files, note, framework, provider: r.provider, model: r.model }), { status: 200, headers: H });
}

export async function POST(r) { return handler(r); }
export async function OPTIONS(r) { return handler(r); }
export async function GET(r) { return handler(r); }
export default adapt(handler);
