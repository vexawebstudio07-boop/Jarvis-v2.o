// Unified AI Provider Abstraction for VEXA INTELLIGENCE (J.A.R.V.I.S 2.0)
// Reads credentials strictly from server-side environment variables.

export const MODEL_CATALOG = [
  {
    id: "gemini-3.8-flash",
    provider: "gemini",
    name: "Gemini 3.8 Flash",
    tier: "free",
    latency: "fast",
    strengths: ["reasoning", "coding", "search"],
  },
  {
    id: "openai/gpt-oss-120b",
    provider: "groq",
    name: "Groq • GPT-OSS 120B",
    tier: "free",
    latency: "ultra-fast",
    strengths: ["coding", "logic", "analysis"],
  },
  {
    id: "qwen/qwen3.8-27b",
    provider: "groq",
    name: "Groq • Qwen 3.8 27B",
    tier: "free",
    latency: "ultra-fast",
    strengths: ["coding", "debugging"],
  },
  {
    id: "openrouter/free",
    provider: "openrouter",
    name: "OpenRouter • Free Auto",
    tier: "free",
    latency: "medium",
    strengths: ["general", "creative"],
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    provider: "openrouter",
    name: "OpenRouter • Llama 3.3 70B",
    tier: "free",
    latency: "medium",
    strengths: ["general", "writing", "creative"],
  },
  {
    id: "gpt-4o-mini",
    provider: "openai",
    name: "OpenAI • GPT-4o Mini",
    tier: "paid",
    latency: "fast",
    strengths: ["general", "voice"],
  },
  {
    id: "gpt-4o",
    provider: "openai",
    name: "OpenAI • GPT-4o",
    tier: "paid",
    latency: "medium",
    strengths: ["reasoning", "coding", "creative"],
  },
];

const GEMINI_FALLBACKS = ["gemini-3.8-flash"];
const GROQ_FALLBACKS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
const OPENROUTER_FALLBACKS = [
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-3-27b-it:free",
];
const OPENAI_FALLBACKS = ["gpt-4o-mini", "gpt-4o"];

export function ollamaBaseUrl() {
  const raw = (process.env.OLLAMA_BASE_URL || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1";
    if (u.protocol === "https:" || (u.protocol === "http:" && isLocal)) {
      return raw.replace(/\/+$/, "");
    }
    return null;
  } catch {
    return null;
  }
}

export function getConfiguredProviders() {
  const gemini = process.env.GEMINI_API_KEY?.trim() || "";
  const groq = process.env.GROQ_API_KEY?.trim() || "";
  const openrouter = process.env.OPENROUTER_API_KEY?.trim() || "";
  const openai = process.env.OPENAI_API_KEY?.trim() || "";
  const kimi = process.env.KIMI_API_KEY?.trim() || "";
  const ollama = ollamaBaseUrl() || "";
  return {
    gemini: Boolean(gemini),
    groq: Boolean(groq),
    openrouter: Boolean(openrouter),
    openai: Boolean(openai),
    kimi: Boolean(kimi),
    ollama: Boolean(ollama),
    keys: { gemini, groq, openrouter, openai, kimi, ollama },
  };
}

export function getAvailableModels() {
  const avail = getConfiguredProviders();
  const list = MODEL_CATALOG.map((m) => ({
    ...m,
    available: Boolean(avail[m.provider]),
  }));
  // Kimi: the model ID comes only from KIMI_MODEL (never guessed).
  const kimiModel = process.env.KIMI_MODEL?.trim();
  if (kimiModel) {
    list.unshift({ id: kimiModel, provider: "kimi", name: `Kimi (${kimiModel})`, tier: "paid", latency: "standard", strengths: ["general", "reasoning"], available: avail.kimi });
  }
  const ollamaModel = process.env.OLLAMA_MODEL?.trim();
  if (avail.ollama && ollamaModel) {
    list.push({ id: ollamaModel, provider: "ollama", name: `Ollama • ${ollamaModel}`, tier: "local", latency: "local", strengths: ["privacy", "offline", "coding"], available: true });
  }
  return list;
}

const MAX_HISTORY_TURNS = 12;
const MAX_HISTORY_CHARS = 12000;
const MAX_TRANSIENT_RETRIES = 2;

function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function sanitizeHistory(history, maxTurns = MAX_HISTORY_TURNS, maxChars = MAX_HISTORY_CHARS) {
  const valid = (Array.isArray(history) ? history : [])
    .filter((h) => h && !h.failed && typeof h.text === "string" && h.text.trim())
    .slice(-maxTurns);

  // Enforce alternating roles and char budget from newest backwards
  const normalized = [];
  let charCount = 0;
  for (let i = valid.length - 1; i >= 0; i--) {
    const h = valid[i];
    const text = h.text.trim().slice(0, 3000);
    if (charCount + text.length > maxChars && normalized.length > 0) break;
    charCount += text.length;
    const role = h.role === "assistant" || h.role === "model" ? "model" : "user";
    normalized.unshift({ role, text });
  }

  const merged = [];
  for (const item of normalized) {
    if (merged.length && merged[merged.length - 1].role === item.role) {
      merged[merged.length - 1].text += "\n" + item.text;
    } else {
      merged.push({ ...item });
    }
  }
  // Gemini requires conversation history to start with a user turn if non-empty
  while (merged.length && merged[0].role !== "user") {
    merged.shift();
  }
  return merged;
}

function classifyGeminiError(status, errBody) {
  const errObj = errBody?.error || {};
  const code = errObj.status || errObj.code || status;
  const message = String(errObj.message || "").trim();
  const lower = message.toLowerCase();

  const isInvalidKey =
    status === 401 ||
    status === 403 ||
    (status === 400 && (lower.includes("api key") || lower.includes("api_key_invalid")));

  const isDailyQuotaExhausted =
    status === 429 &&
    (lower.includes("perday") ||
      lower.includes("per day") ||
      lower.includes("daily") ||
      lower.includes("generaterequestsperday"));

  const isRetryable =
    !isInvalidKey &&
    !isDailyQuotaExhausted &&
    (status === 429 || status === 500 || status === 502 || status === 503 || status === 504);

  let userMessage;
  if (isInvalidKey) {
    userMessage = "Invalid Gemini API key in server environment variables.";
  } else if (isDailyQuotaExhausted) {
    userMessage = "Gemini daily quota exhausted. Please check your Google AI Studio quota or try again later.";
  } else if (status === 429) {
    userMessage = "Gemini rate limit reached. Please wait a moment and try again.";
  } else if (status === 404) {
    userMessage = `Configured Gemini model was not found (404).`;
  } else if (status === 400) {
    userMessage = message ? `Gemini rejected the request: ${message.slice(0, 140)}` : "Gemini rejected the request (400).";
  } else {
    userMessage = `Gemini service is temporarily unavailable (HTTP ${status}).`;
  }

  return {
    code: String(code),
    message: message.slice(0, 300),
    isInvalidKey,
    isDailyQuotaExhausted,
    isRetryable,
    userMessage,
  };
}

function buildMessages(systemPrompt, history, message, language) {
  const langHint =
    language === "ta-IN"
      ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English."
      : "";
  const messages = [{ role: "system", content: systemPrompt + langHint }];
  for (const h of sanitizeHistory(history)) {
    messages.push({
      role: h.role === "model" ? "assistant" : "user",
      content: h.text,
    });
  }
  messages.push({ role: "user", content: message });
  return messages;
}

async function invokeGemini({ apiKey, systemPrompt, history, message, language, model, useSearch, image = null, maxOutputTokens = 1024, signal }) {
  const startedAt = Date.now();
  const modelName = model || GEMINI_FALLBACKS[0];
  const cleanHistory = sanitizeHistory(history);
  const contents = cleanHistory.map((h) => ({
    role: h.role,
    parts: [{ text: h.text }],
  }));
  const userParts = [{ text: message }];
  if (image && image.base64 && image.mimeType) {
    userParts.push({ inlineData: { mimeType: image.mimeType, data: image.base64 } });
  }
  if (contents.length && contents[contents.length - 1].role === "user" && !image) {
    contents[contents.length - 1].parts[0].text += "\n" + message;
  } else {
    contents.push({ role: "user", parts: userParts });
  }

  const langHint =
    language === "ta-IN"
      ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English."
      : "";

  const basePayload = {
    systemInstruction: { parts: [{ text: systemPrompt + langHint }] },
    contents,
    generationConfig: { maxOutputTokens },
  };
  const groundedPayload = useSearch ? { ...basePayload, tools: [{ google_search: {} }] } : basePayload;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent`;
  const geminiHeaders = { "Content-Type": "application/json", "x-goog-api-key": apiKey };

  let attempts = 0;
  let lastStatus = 502;
  let lastInfo = { code: "502", message: "", userMessage: "Gemini request failed." };
  let emptyResponse = false;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
    attempts = attempt + 1;
    try {
      let upstream = await fetch(url, {
        method: "POST",
        headers: geminiHeaders,
        body: JSON.stringify(groundedPayload),
        signal,
      });

      if (upstream.status === 400 && useSearch) {
        upstream = await fetch(url, {
          method: "POST",
          headers: geminiHeaders,
          body: JSON.stringify(basePayload),
          signal,
        });
      }

      if (upstream.ok) {
        const data = await upstream.json();
        const candidate = data?.candidates?.[0];
        const parts = candidate?.content?.parts || [];
        const reply = parts.map((p) => p?.text || "").join("").trim();
        const durationMs = Date.now() - startedAt;

        if (!reply) {
          emptyResponse = true;
          const finishReason = candidate?.finishReason || "EMPTY";
          const diagnostics = {
            httpStatus: upstream.status,
            geminiErrorCode: finishReason,
            geminiErrorMessage: "Gemini returned an empty response.",
            modelId: modelName,
            durationMs,
            timedOut: false,
            emptyResponse: true,
            attempts,
          };
          console.error("[JARVIS][Gemini]", JSON.stringify(diagnostics));
          return { ok: false, status: 502, error: "Gemini returned an empty response. Please try rephrasing.", diagnostics };
        }

        const chunks = candidate?.groundingMetadata?.groundingChunks || [];
        const sources = chunks.map((c) => c?.web?.uri).filter(Boolean).slice(0, 5);
        const usageMeta = data?.usageMetadata || {};
        const diagnostics = {
          httpStatus: upstream.status,
          geminiErrorCode: null,
          geminiErrorMessage: null,
          modelId: modelName,
          durationMs,
          timedOut: false,
          emptyResponse: false,
          attempts,
        };
        return {
          ok: true,
          reply,
          provider: "gemini",
          model: modelName,
          sources,
          usage: {
            promptTokens: usageMeta.promptTokenCount || 0,
            completionTokens: usageMeta.candidatesTokenCount || 0,
            totalTokens: usageMeta.totalTokenCount || 0,
          },
          diagnostics,
        };
      }

      lastStatus = upstream.status;
      const errBody = await upstream.json().catch(() => ({}));
      lastInfo = classifyGeminiError(lastStatus, errBody);

      if (!lastInfo.isRetryable || attempt === MAX_TRANSIENT_RETRIES) {
        break;
      }

      const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await sleepWithSignal(backoffMs, signal);
    } catch (err) {
      if (err && err.name === "AbortError") {
        const durationMs = Date.now() - startedAt;
        const diagnostics = {
          httpStatus: 504,
          geminiErrorCode: "TIMEOUT",
          geminiErrorMessage: "Request to Gemini timed out.",
          modelId: modelName,
          durationMs,
          timedOut: true,
          emptyResponse: false,
          attempts,
        };
        console.error("[JARVIS][Gemini]", JSON.stringify(diagnostics));
        return {
          ok: false,
          status: 504,
          error: "Gemini request timed out. Please try again.",
          diagnostics,
        };
      }
      lastStatus = 502;
      lastInfo = {
        code: "NETWORK_ERROR",
        message: String(err?.message || "Network error").slice(0, 200),
        userMessage: "Temporary network error reaching Gemini. Please try again.",
        isRetryable: true,
      };
      if (attempt === MAX_TRANSIENT_RETRIES) break;
      const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await sleepWithSignal(backoffMs, signal);
    }
  }

  const durationMs = Date.now() - startedAt;
  const diagnostics = {
    httpStatus: lastStatus,
    geminiErrorCode: lastInfo.code,
    geminiErrorMessage: lastInfo.message,
    modelId: modelName,
    durationMs,
    timedOut: false,
    emptyResponse,
    attempts,
  };
  console.error("[JARVIS][Gemini]", JSON.stringify(diagnostics));
  return {
    ok: false,
    status: lastStatus >= 500 ? 502 : lastStatus,
    error: lastInfo.userMessage,
    diagnostics,
  };
}

async function invokeOpenAICompat({
  provider,
  endpoint,
  fallbackModels,
  apiKey,
  systemPrompt,
  history,
  message,
  language,
  model,
  image = null,
  maxTokens = 1024,
  extraHeaders = {},
  signal,
}) {
  const messages = buildMessages(systemPrompt, history, message, language);
  if (image && image.base64 && image.mimeType) {
    messages[messages.length - 1] = {
      role: "user",
      content: [
        { type: "text", text: message },
        { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.base64}` } },
      ],
    };
  }
  const modelsToTry = Array.from(new Set([model || fallbackModels[0], ...fallbackModels]));
  let lastStatus = 502;

  for (const modelName of modelsToTry) {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: modelName,
        messages,
        temperature: 0.6,
        max_tokens: maxTokens,
      }),
      signal,
    });

    if (upstream.ok) {
      const data = await upstream.json();
      const reply = data?.choices?.[0]?.message?.content?.trim() || "";
      if (!reply) return { ok: false, status: 502, error: `${provider} returned an empty response.` };
      const u = data?.usage || {};
      return {
        ok: true,
        reply,
        provider,
        model: modelName,
        sources: [],
        usage: {
          promptTokens: u.prompt_tokens || 0,
          completionTokens: u.completion_tokens || 0,
          totalTokens: u.total_tokens || 0,
        },
      };
    }

    lastStatus = upstream.status;
    if (lastStatus !== 404 && lastStatus !== 400) break;
  }

  const error =
    lastStatus === 401 || lastStatus === 403
      ? `Invalid ${provider.toUpperCase()} API key in server environment variables.`
      : lastStatus === 429
      ? `${provider.toUpperCase()} rate limit reached. Please wait a moment and try again.`
      : `${provider.toUpperCase()} API failed with status ${lastStatus}.`;
  return { ok: false, status: lastStatus >= 500 ? 502 : lastStatus, error };
}

// ---------- Kimi (Moonshot AI), OpenAI-compatible Chat Completions ----------
const KIMI_DEFAULT_BASE = "https://api.moonshot.ai/v1";
const KIMI_MAX_RESPONSE_BYTES = 1_000_000; // cap on what we read from upstream
const KIMI_MAX_REPLY_CHARS = 30_000;
let kimiModelCache = { at: 0, ids: [] };

export function kimiBaseUrl() {
  const raw = (process.env.KIMI_BASE_URL || "").trim() || KIMI_DEFAULT_BASE;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null; // never send the key over plain http
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function readCapped(res, maxBytes) {
  const text = await res.text();
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}

const scrub = (text, key) => (key ? String(text).split(key).join("[hidden]") : String(text));

export async function listKimiModels({ signal, force = false } = {}) {
  const key = process.env.KIMI_API_KEY?.trim();
  const base = kimiBaseUrl();
  if (!key || !base) return { ok: false, status: 503, error: "KIMI_API_KEY or KIMI_BASE_URL is not valid.", ids: [] };
  if (!force && Date.now() - kimiModelCache.at < 300_000 && kimiModelCache.ids.length) return { ok: true, ids: kimiModelCache.ids };
  try {
    const res = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${key}` }, signal });
    if (!res.ok) return { ok: false, status: res.status, error: `Model list request failed with status ${res.status}.`, ids: [] };
    const data = JSON.parse(await readCapped(res, KIMI_MAX_RESPONSE_BYTES));
    const ids = (Array.isArray(data?.data) ? data.data : []).map((m) => m?.id).filter(Boolean);
    kimiModelCache = { at: Date.now(), ids };
    return { ok: true, ids };
  } catch (e) {
    return { ok: false, status: e?.name === "AbortError" ? 504 : 502, error: "Could not reach Kimi to list models.", ids: [] };
  }
}

export async function probeKimi() {
  const configured = Boolean(process.env.KIMI_API_KEY?.trim());
  const model = process.env.KIMI_MODEL?.trim() || "";
  const base = kimiBaseUrl();
  if (!configured) return { configured: false, error: "KIMI_API_KEY is not set." };
  if (!base) return { configured: true, error: "KIMI_BASE_URL must be a valid https URL." };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await listKimiModels({ signal: ctrl.signal, force: true });
    if (!r.ok) return { configured: true, connected: false, baseUrl: base, model, error: r.error, status: r.status };
    return { configured: true, connected: true, baseUrl: base, model, models: r.ids, modelAvailable: model ? r.ids.includes(model) : null, hint: model ? undefined : "Set KIMI_MODEL to one of the models listed." };
  } finally {
    clearTimeout(t);
  }
}

async function invokeKimi({ apiKey, systemPrompt, history, message, language, model, signal }) {
  const base = kimiBaseUrl();
  if (!base) return { ok: false, status: 503, error: "KIMI_BASE_URL must be a valid https URL." };
  const modelName = (process.env.KIMI_MODEL || "").trim() || (model || "").trim();
  if (!modelName) {
    return { ok: false, status: 503, error: "KIMI_MODEL is not set. Call /api/health?probe=kimi to see the models your account supports, then set KIMI_MODEL." };
  }
  const maxTokens = Math.min(8192, Math.max(256, Number(process.env.KIMI_MAX_TOKENS) || 2048));
  const upstream = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    // No temperature on purpose: some Kimi models only accept their own fixed value.
    body: JSON.stringify({ model: modelName, messages: buildMessages(systemPrompt, history, message, language), max_tokens: maxTokens }),
    signal,
  });

  if (upstream.ok) {
    let data;
    try { data = JSON.parse(await readCapped(upstream, KIMI_MAX_RESPONSE_BYTES)); } catch { return { ok: false, status: 502, error: "Kimi returned an unreadable response." }; }
    const reply = String(data?.choices?.[0]?.message?.content || "").trim().slice(0, KIMI_MAX_REPLY_CHARS);
    if (!reply) return { ok: false, status: 502, error: "Kimi returned an empty response. Please try again." };
    const u = data?.usage || {};
    return { ok: true, reply, provider: "kimi", model: modelName, sources: [], usage: { promptTokens: u.prompt_tokens || 0, completionTokens: u.completion_tokens || 0, totalTokens: u.total_tokens || 0 } };
  }

  const status = upstream.status;
  let detail = "";
  try { detail = scrub(String(JSON.parse(await readCapped(upstream, 20000))?.error?.message || ""), apiKey).slice(0, 200); } catch {}
  if (status === 401 || status === 403) return { ok: false, status, error: "Invalid KIMI_API_KEY (or no access) in the server environment variables." };
  if (status === 429) return { ok: false, status, error: "Kimi rate limit or quota reached. Please wait a moment, or pick another configured provider." };
  if (status === 404 || status === 400) {
    const list = await listKimiModels({ signal });
    const known = list.ok && list.ids.length ? list.ids : [];
    if (known.length && !known.includes(modelName)) {
      return { ok: false, status: 400, error: `Model "${modelName}" is not available on your Kimi account. Set KIMI_MODEL to one of: ${known.slice(0, 12).join(", ")}.` };
    }
    return { ok: false, status: 400, error: `Kimi rejected the request (status ${status}).${detail ? " " + detail : ""}` };
  }
  return { ok: false, status: status >= 500 ? 502 : status, error: `Kimi API failed with status ${status}.` };
}

const MIN_PROVIDER_MS = 3000;
const FIRST_SLICE = 0.6; // share of the remaining time a provider may use before we try the next one

function openRouterReferer() {
  const explicit = process.env.OPENROUTER_REFERER?.trim();
  if (explicit) return explicit;
  const vercelUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return vercelUrl ? `https://${vercelUrl}` : "https://jarvis-v2o-r9ru.vercel.app";
}

// Only send the requested model to the provider that owns it (avoids sending a Gemini ID to Groq).
function modelForProvider(requested, requestedProvider, p) {
  if (!requested) return "";
  if (requestedProvider === p) return requested;
  if (requestedProvider !== "auto") return "";
  const owner = MODEL_CATALOG.find((m) => m.id === requested)?.provider;
  return !owner || owner === p ? requested : "";
}

// ---------- Ollama (Optional Local AI) ----------
export async function probeOllama(customUrl = "") {
  const raw = (customUrl || "").trim() || ollamaBaseUrl();
  if (!raw) return { configured: false, connected: false, models: [], error: "OLLAMA_BASE_URL is not set." };
  let base;
  try {
    const u = new URL(raw);
    const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1";
    if (!(u.protocol === "https:" || (u.protocol === "http:" && isLocal))) {
      return { configured: true, connected: false, models: [], error: "Ollama URL must be localhost HTTP or HTTPS." };
    }
    base = raw.replace(/\/+$/, "");
  } catch {
    return { configured: true, connected: false, models: [], error: "Invalid Ollama URL." };
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) return { configured: true, connected: false, baseUrl: base, models: [], error: `Ollama returned ${res.status}` };
    const data = await res.json();
    const models = (Array.isArray(data?.models) ? data.models : []).map((m) => m?.name).filter(Boolean);
    return { configured: true, connected: true, baseUrl: base, models, selectedModel: process.env.OLLAMA_MODEL?.trim() || models[0] || "" };
  } catch (e) {
    return { configured: true, connected: false, baseUrl: base, models: [], error: e?.name === "AbortError" ? "Ollama connection timed out." : "Ollama is not reachable." };
  } finally {
    clearTimeout(t);
  }
}

async function invokeOllama({ baseUrl, systemPrompt, history, message, language, model, signal }) {
  const base = baseUrl || ollamaBaseUrl();
  if (!base) return { ok: false, status: 503, error: "OLLAMA_BASE_URL is not configured." };
  const modelName = (model || process.env.OLLAMA_MODEL || "llama3.2").trim();
  try {
    const upstream = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelName, messages: buildMessages(systemPrompt, history, message, language), stream: false }),
      signal,
    });
    if (!upstream.ok) return { ok: false, status: upstream.status >= 500 ? 502 : upstream.status, error: `Ollama failed with status ${upstream.status}.` };
    const data = await upstream.json();
    const reply = String(data?.message?.content || "").trim();
    if (!reply) return { ok: false, status: 502, error: "Ollama returned an empty response." };
    return {
      ok: true,
      reply,
      provider: "ollama",
      model: modelName,
      sources: [],
      usage: { promptTokens: data?.prompt_eval_count || 0, completionTokens: data?.eval_count || 0, totalTokens: (data?.prompt_eval_count || 0) + (data?.eval_count || 0) },
    };
  } catch (e) {
    return { ok: false, status: e?.name === "AbortError" ? 504 : 502, error: e?.name === "AbortError" ? "Ollama request timed out." : "Could not reach local Ollama." };
  }
}

function callProvider(p, ctx, signal) {
  const { avail, systemPrompt, history, message, language, model, useSearch, image, maxTokens } = ctx;
  if (p === "gemini") {
    return invokeGemini({ apiKey: avail.keys.gemini, systemPrompt, history, message, language, model, useSearch, image, maxOutputTokens: maxTokens || 1024, signal });
  }
  if (p === "kimi") {
    return invokeKimi({ apiKey: avail.keys.kimi, systemPrompt, history, message, language, model, signal });
  }
  if (p === "ollama") {
    return invokeOllama({ baseUrl: avail.keys.ollama, systemPrompt, history, message, language, model, signal });
  }
  const common = { systemPrompt, history, message, language, model, image, maxTokens: maxTokens || 1024, signal };
  if (p === "groq") {
    return invokeOpenAICompat({
      provider: "groq",
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      fallbackModels: GROQ_FALLBACKS,
      apiKey: avail.keys.groq,
      ...common,
    });
  }
  if (p === "openrouter") {
    return invokeOpenAICompat({
      provider: "openrouter",
      endpoint: "https://openrouter.ai/api/v1/chat/completions",
      fallbackModels: OPENROUTER_FALLBACKS,
      apiKey: avail.keys.openrouter,
      extraHeaders: { "HTTP-Referer": openRouterReferer(), "X-Title": "J.A.R.V.I.S 2.0" },
      ...common,
    });
  }
  return invokeOpenAICompat({
    provider: "openai",
    endpoint: "https://api.openai.com/v1/chat/completions",
    fallbackModels: OPENAI_FALLBACKS,
    apiKey: avail.keys.openai,
    ...common,
  });
}

export async function runProviderCompletion({
  provider = "auto",
  model = "",
  systemPrompt,
  history = [],
  message,
  language = "auto",
  useSearch = true,
  image = null,
  maxTokens = 1024,
  timeoutMs = 18000,
  prefer = [],
  signal = null,
}) {
  const avail = getConfiguredProviders();
  const order = [];

  if (provider && provider !== "auto") {
    if (!avail[provider]) {
      return {
        ok: false,
        status: 503,
        error: `${provider.toUpperCase()}_API_KEY is not configured in the server environment variables.`,
      };
    }
    order.push(provider);
  } else {
    if (avail.kimi) {
      order.push("kimi"); // primary: no silent switch to other (possibly paid) providers
    } else {
    if (avail.gemini) order.push("gemini");
    if (avail.groq) order.push("groq");
    if (avail.openrouter) order.push("openrouter");
    if (avail.ollama) order.push("ollama");
    // Paid-API guard: do not fall back to OpenAI automatically when free providers exist unless ALLOW_PAID_FALLBACK=true
    const hasFree = avail.gemini || avail.groq || avail.openrouter || avail.ollama;
    if (avail.openai && (!hasFree || process.env.ALLOW_PAID_FALLBACK === "true")) order.push("openai");
    }
  }

  if (provider === "auto" && prefer.length) {
    order.sort((a, b) => (prefer.indexOf(a) + 1 || 99) - (prefer.indexOf(b) + 1 || 99));
  }

  if (!order.length) {
    return {
      ok: false,
      status: 503,
      error:
        "AI backend is not configured. Add GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY in the server environment variables.",
    };
  }

  // One overall deadline. EACH provider gets its own AbortController, so a slow provider
  // (for example Gemini) no longer cancels the fallback providers.
  const deadline = Date.now() + timeoutMs;
  let lastErr = { ok: false, status: 502, error: "AI request failed." };
  const attempted = [];

  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const isLast = i === order.length - 1;
    const slice = isLast ? remaining : Math.min(remaining, Math.max(MIN_PROVIDER_MS, Math.floor(remaining * FIRST_SLICE)));

    if (signal?.aborted) return { ok: false, status: 499, error: "Request cancelled.", attempted };
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => controller.abort(), slice);
    attempted.push(p);
    let res;
    try {
      res = await callProvider(
        p,
        {
          avail,
          systemPrompt,
          history,
          message,
          language,
          useSearch,
          image,
          maxTokens,
          model: modelForProvider(model, provider, p),
        },
        controller.signal
      );
    } catch (err) {
      const isTimeout = err && err.name === "AbortError";
      res = {
        ok: false,
        status: isTimeout ? 504 : 502,
        error: isTimeout ? "AI request timed out. Please try again." : "Could not reach AI provider.",
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    if (res.ok) return attempted.length > 1 ? { ...res, fallbackFrom: attempted.slice(0, -1) } : res;
    lastErr = res;
    if (provider !== "auto") break;
  }

  if (provider === "auto" && order[0] === "kimi") {
    const others = ["gemini", "groq", "openrouter", "openai"].filter((k) => avail[k]).map((k) => k.toUpperCase());
    const hint = others.length ? ` You can choose another configured provider yourself: ${others.join(", ")}.` : "";
    return { ...lastErr, error: `${lastErr.error}${hint}`, alternatives: others.map((k) => k.toLowerCase()), attempted };
  }
  return { ...lastErr, attempted };
}


// ---------- Genuine SSE Streaming Completion ----------
export async function streamProviderCompletion({
  provider = "auto",
  model = "",
  systemPrompt,
  history = [],
  message,
  language = "auto",
  useSearch = false,
  timeoutMs = 25000,
  prefer = [],
  signal = null,
  onChunk,
}) {
  const avail = getConfiguredProviders();
  const order = [];
  if (provider && provider !== "auto") {
    if (!avail[provider]) return { ok: false, status: 503, error: `${provider.toUpperCase()}_API_KEY is not configured.` };
    order.push(provider);
  } else if (avail.kimi) {
    order.push("kimi");
  } else {
    if (avail.gemini) order.push("gemini");
    if (avail.groq) order.push("groq");
    if (avail.openrouter) order.push("openrouter");
    if (avail.ollama) order.push("ollama");
    const hasFree = avail.gemini || avail.groq || avail.openrouter || avail.ollama;
    if (avail.openai && (!hasFree || process.env.ALLOW_PAID_FALLBACK === "true")) order.push("openai");
  }
  if (provider === "auto" && prefer.length) {
    order.sort((a, b) => (prefer.indexOf(a) + 1 || 99) - (prefer.indexOf(b) + 1 || 99));
  }
  if (!order.length) return { ok: false, status: 503, error: "AI backend is not configured." };

  const p = order[0];
  const chosenModel = modelForProvider(model, provider, p);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    if (p === "gemini") {
      const m = chosenModel || GEMINI_FALLBACKS[0];
      const cleanHistory = sanitizeHistory(history);
      const contents = cleanHistory.map((h) => ({ role: h.role, parts: [{ text: h.text }] }));
      contents.push({ role: "user", parts: [{ text: message }] });
      const langHint = language === "ta-IN" ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English." : "";
      const payload = { systemInstruction: { parts: [{ text: systemPrompt + langHint }] }, contents, generationConfig: { maxOutputTokens: 1024 } };
      if (useSearch) payload.tools = [{ google_search: {} }];
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": avail.keys.gemini },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "", full = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === "[DONE]") continue;
            try {
              const d = JSON.parse(jsonStr);
              const txt = (d?.candidates?.[0]?.content?.parts || []).map((x) => x?.text || "").join("");
              if (txt) { full += txt; onChunk && onChunk(txt); }
            } catch {}
          }
        }
        if (full.trim()) return { ok: true, reply: full.trim(), provider: "gemini", model: m, sources: [] };
      }
    } else if (p === "groq" || p === "openrouter" || p === "openai" || p === "kimi") {
      const endpoints = {
        groq: "https://api.groq.com/openai/v1/chat/completions",
        openrouter: "https://openrouter.ai/api/v1/chat/completions",
        openai: "https://api.openai.com/v1/chat/completions",
        kimi: `${kimiBaseUrl() || KIMI_DEFAULT_BASE}/chat/completions`,
      };
      const defaults = { groq: GROQ_FALLBACKS[0], openrouter: OPENROUTER_FALLBACKS[0], openai: OPENAI_FALLBACKS[0], kimi: (process.env.KIMI_MODEL || "").trim() };
      const m = chosenModel || defaults[p];
      if (m) {
        const headers = { "Content-Type": "application/json", Authorization: `Bearer ${avail.keys[p]}` };
        if (p === "openrouter") { headers["HTTP-Referer"] = openRouterReferer(); headers["X-Title"] = "J.A.R.V.I.S 2.0"; }
        const body = { model: m, messages: buildMessages(systemPrompt, history, message, language), max_tokens: 1024, stream: true };
        if (p !== "kimi") body.temperature = 0.6;
        const res = await fetch(endpoints[p], { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
        if (res.ok && res.body) {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "", full = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            for (const line of lines) {
              if (!line.startsWith("data:")) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr || jsonStr === "[DONE]") continue;
              try {
                const d = JSON.parse(jsonStr);
                const txt = d?.choices?.[0]?.delta?.content || "";
                if (txt) { full += txt; onChunk && onChunk(txt); }
              } catch {}
            }
          }
          if (full.trim()) return { ok: true, reply: full.trim(), provider: p, model: m, sources: [] };
        }
      }
    } else if (p === "ollama") {
      const m = chosenModel || process.env.OLLAMA_MODEL || "llama3.2";
      const res = await fetch(`${avail.keys.ollama}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: m, messages: buildMessages(systemPrompt, history, message, language), stream: true }),
        signal: ctrl.signal,
      });
      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "", full = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const d = JSON.parse(line);
              const txt = d?.message?.content || "";
              if (txt) { full += txt; onChunk && onChunk(txt); }
            } catch {}
          }
        }
        if (full.trim()) return { ok: true, reply: full.trim(), provider: "ollama", model: m, sources: [] };
      }
    }
  } catch (e) {
    if (e?.name === "AbortError" && signal?.aborted) return { ok: false, status: 499, error: "Request cancelled." };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }

  // Fallback to non-streaming completion with full fallback chain
  const res = await runProviderCompletion({ provider, model, systemPrompt, history, message, language, useSearch, timeoutMs, prefer, signal });
  if (res.ok && res.reply && onChunk) onChunk(res.reply);
  return res;
}
