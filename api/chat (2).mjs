import { adapt } from "./_lib/nodeCompat.mjs";
// /api/chat — simple chat route (kept for backward compatibility; used as fallback by the UI).
// V3 Stage 2a: now shares the provider layer (api/_lib/providers.mjs) instead of a duplicate copy,
// so it gets the same retries, per-provider timeouts and automatic provider fallback.
// Request/response shape is unchanged: { reply, provider, model, sources, diagnostics }.

import { runProviderCompletion, streamProviderCompletion } from "./_lib/providers.mjs";
import { guard } from "./_lib/security.mjs";

const SYSTEM_PROMPT =
  "You are J.A.R.V.I.S inside VEXA, an intelligent, calm, and helpful full-stack AI assistant. " +
  "Give clear, detailed yet conversational answers suitable for both reading in chat and speaking aloud. " +
  "Avoid raw markdown symbols like ** or ### so speech synthesis sounds natural. " +
  "Always reply in the same language the user used: English, Tamil (தமிழ்), or Tanglish.";

const KNOWN_PROVIDERS = new Set(["auto", "kimi", "gemini", "groq", "openrouter", "openai", "ollama"]);
const MAX_MESSAGE_CHARS = 4000;

async function handler(req) {
  const g = guard(req, { methods: "POST, OPTIONS", bucket: "chat", limit: 60 });
  if (g.response) return g.response;
  const H = g.jsonHeaders;

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: H });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers: H });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    return new Response(JSON.stringify({ error: "Message is required" }), { status: 400, headers: H });
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return new Response(JSON.stringify({ error: `Message is too long (max ${MAX_MESSAGE_CHARS} characters).` }), {
      status: 400,
      headers: H,
    });
  }

  const history = Array.isArray(body?.history) ? body.history.slice(-12) : [];
  const asked = typeof body?.provider === "string" ? body.provider.trim().toLowerCase() : "auto";
  const provider = KNOWN_PROVIDERS.has(asked) ? asked : "auto";
  const model = typeof body?.model === "string" && body.model.trim() ? body.model.trim() : "";
  const language = typeof body?.language === "string" ? body.language : "auto";
  const useSearch = /\b(weather|news|price|score|live|stock|forecast|latest news)\b/i.test(message);

  if (body?.stream === true) {
    const encoder = new TextEncoder();
    const sseHeaders = {
      ...g.headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    };
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (obj) => { try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`)); } catch {} };
        try {
          const res = await streamProviderCompletion({
            provider,
            model,
            systemPrompt: SYSTEM_PROMPT,
            history,
            message,
            language,
            useSearch,
            timeoutMs: 24000,
            signal: req.signal,
            onChunk: (delta) => sendEvent({ delta }),
          });
          if (!res.ok) sendEvent({ error: res.error, status: res.status || 502 });
          else sendEvent({ done: true, reply: res.reply, provider: res.provider, model: res.model, sources: res.sources || [] });
        } catch (err) {
          sendEvent({ error: err?.message || "Stream failed" });
        } finally {
          try { controller.close(); } catch {}
        }
      },
    });
    return new Response(stream, { status: 200, headers: sseHeaders });
  }

  const result = await runProviderCompletion({
    provider,
    model,
    systemPrompt: SYSTEM_PROMPT,
    history,
    message,
    language,
    useSearch,
    timeoutMs: 18000,
  });

  if (!result.ok) {
    return new Response(JSON.stringify({ error: result.error, diagnostics: result.diagnostics || null }), {
      status: result.status || 502,
      headers: H,
    });
  }

  return new Response(
    JSON.stringify({
      reply: result.reply,
      provider: result.provider,
      model: result.model,
      sources: result.sources || [],
      diagnostics: result.diagnostics || null,
    }),
    { status: 200, headers: H }
  );
}

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
export default adapt(handler);
