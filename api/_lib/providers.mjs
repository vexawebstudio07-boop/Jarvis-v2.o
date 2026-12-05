// Unified AI Provider Abstraction for VEXA INTELLIGENCE (J.A.R.V.I.S 2.0)
// Reads credentials strictly from server-side environment variables.

export const MODEL_CATALOG = [
  {
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    name: "Gemini 3.5 Flash-Lite",
    tier: "free",
    latency: "fast",
    strengths: ["voice", "general", "search"],
  },
  {
    id: "gemini-3.8-flash",
    provider: "gemini",
    name: "Gemini 3.8 Flash",
    tier: "free",
    latency: "fast",
    strengths: ["reasoning", "coding", "search"],
  },
  {
    id: "gemini-3.6-flash",
    provider: "gemini",
    name: "Gemini 3.6 Flash",
    tier: "free",
    latency: "medium",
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

const GEMINI_FALLBACKS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
const GROQ_FALLBACKS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
const OPENROUTER_FALLBACKS = [
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-3-27b-it:free",
];
const OPENAI_FALLBACKS = ["gpt-4o-mini", "gpt-4o"];

export function getConfiguredProviders() {
  const gemini = process.env.GEMINI_API_KEY?.trim() || "";
  const groq = process.env.GROQ_API_KEY?.trim() || "";
  const openrouter = process.env.OPENROUTER_API_KEY?.trim() || "";
  const openai = process.env.OPENAI_API_KEY?.trim() || "";
  return {
    gemini: Boolean(gemini),
    groq: Boolean(groq),
    openrouter: Boolean(openrouter),
    openai: Boolean(openai),
    keys: { gemini, groq, openrouter, openai },
  };
}

export function getAvailableModels() {
  const avail = getConfiguredProviders();
  return MODEL_CATALOG.map((m) => ({
    ...m,
    available: Boolean(avail[m.provider]),
  }));
}

function buildMessages(systemPrompt, history, message, language) {
  const langHint =
    language === "ta-IN"
      ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English."
      : "";
  const messages = [{ role: "system", content: systemPrompt + langHint }];
  for (const h of history || []) {
    if (h && typeof h.text === "string" && h.text.trim()) {
      messages.push({
        role: h.role === "assistant" || h.role === "model" ? "assistant" : "user",
        content: h.text.trim(),
      });
    }
  }
  messages.push({ role: "user", content: message });
  return messages;
}

async function invokeGemini({ apiKey, systemPrompt, history, message, language, model, useSearch, signal, maxTokens = 1024 }) {
  const contents = (history || [])
    .filter((h) => h && typeof h.text === "string" && h.text.trim())
    .map((h) => ({
      role: h.role === "assistant" || h.role === "model" ? "model" : "user",
      parts: [{ text: h.text.trim() }],
    }));
  contents.push({ role: "user", parts: [{ text: message }] });

  const langHint =
    language === "ta-IN"
      ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English."
      : "";

  const common = {
    systemInstruction: { parts: [{ text: systemPrompt + langHint }] },
    contents,
  };
  // "low" thinking is supported by Gemini 3.8 Flash, 3.6 Flash and 3.5 Flash-Lite and keeps replies fast.
  // ("minimal" is rejected by 3.8 Flash, so it is not used here.)
  const outTokens = Math.max(maxTokens, 2048);
  const fastConfig = { maxOutputTokens: outTokens, thinkingConfig: { thinkingLevel: "low" } };
  const plainConfig = { maxOutputTokens: outTokens };

  // Try the fastest/richest request first; if the model rejects it (HTTP 400), fall back to simpler ones.
  const variants = [];
  if (useSearch) variants.push({ ...common, generationConfig: fastConfig, tools: [{ google_search: {} }] });
  variants.push({ ...common, generationConfig: fastConfig });
  variants.push({ ...common, generationConfig: plainConfig });

  const modelsToTry = Array.from(new Set([model || GEMINI_FALLBACKS[0], ...GEMINI_FALLBACKS]));
  let lastStatus = 502;

  for (const modelName of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    let upstream = null;
    for (const payload of variants) {
      upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
      if (upstream.status !== 400) break;
    }

    if (upstream.ok) {
      const data = await upstream.json();
      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const reply = parts
        .filter((p) => !p?.thought)
        .map((p) => p?.text || "")
        .join("")
        .trim();
      if (!reply) {
        lastStatus = 502;
        continue; // try the next model instead of failing immediately
      }
      const chunks = candidate?.groundingMetadata?.groundingChunks || [];
      const sources = chunks.map((c) => c?.web?.uri).filter(Boolean).slice(0, 5);
      const usageMeta = data?.usageMetadata || {};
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
      };
    }

    lastStatus = upstream.status;
    // Wrong key: no point trying other models. Anything else (404, 400, 429, 5xx): try the next model.
    if (lastStatus === 401 || lastStatus === 403) break;
  }

  const error =
    lastStatus === 401 || lastStatus === 403
      ? "Invalid Gemini API key in Vercel environment variables."
      : lastStatus === 429
      ? "Gemini rate limit reached. Please wait a moment and try again."
      : lastStatus === 400
      ? "Gemini rejected the request (400). Try another Gemini model."
      : `Gemini API failed with status ${lastStatus}.`;
  return { ok: false, status: lastStatus >= 500 ? 502 : lastStatus, error };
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
  extraHeaders = {},
  signal,
  maxTokens = 1024,
}) {
  const messages = buildMessages(systemPrompt, history, message, language);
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
      ? `Invalid ${provider.toUpperCase()} API key in Vercel environment variables.`
      : lastStatus === 429
      ? `${provider.toUpperCase()} rate limit reached. Please wait a moment and try again.`
      : `${provider.toUpperCase()} API failed with status ${lastStatus}.`;
  return { ok: false, status: lastStatus >= 500 ? 502 : lastStatus, error };
}

export async function runProviderCompletion({
  provider = "auto",
  model = "",
  systemPrompt,
  history = [],
  message,
  language = "auto",
  useSearch = true,
  timeoutMs = 18000,
  maxTokens = 1024,
}) {
  const avail = getConfiguredProviders();
  const order = [];

  if (provider && provider !== "auto") {
    if (!avail[provider]) {
      return {
        ok: false,
        status: 503,
        error: `${provider.toUpperCase()}_API_KEY is not configured in Vercel Environment Variables.`,
      };
    }
    order.push(provider);
  } else {
    if (avail.gemini) order.push("gemini");
    if (avail.groq) order.push("groq");
    if (avail.openrouter) order.push("openrouter");
    if (avail.openai) order.push("openai");
  }

  if (!order.length) {
    return {
      ok: false,
      status: 503,
      error:
        "AI backend is not configured. Add GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY in Vercel Environment Variables.",
    };
  }

  const startedAt = Date.now();
  let lastErr = { ok: false, status: 502, error: "AI request failed." };

  for (let idx = 0; idx < order.length; idx++) {
    const p = order[idx];
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining < 1500) break;

    // In auto mode a slow provider only gets part of the time, so the next provider can still answer.
    const isLast = idx === order.length - 1;
    const budget = provider !== "auto" || isLast ? remaining : Math.floor(remaining * 0.55);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    const chosenModel = provider === p || provider === "auto" ? model : "";
    // A model chosen for another provider (e.g. a Groq model while falling back to Gemini) must not be reused.
    const modelForProvider = chosenModel && modelBelongsTo(p, chosenModel) ? chosenModel : "";

    let res;
    try {
      if (p === "gemini") {
        res = await invokeGemini({
          apiKey: avail.keys.gemini,
          systemPrompt,
          history,
          message,
          language,
          model: modelForProvider,
          useSearch,
          signal: controller.signal,
          maxTokens,
        });
      } else if (p === "groq") {
        res = await invokeOpenAICompat({
          provider: "groq",
          endpoint: "https://api.groq.com/openai/v1/chat/completions",
          fallbackModels: GROQ_FALLBACKS,
          apiKey: avail.keys.groq,
          systemPrompt,
          history,
          message,
          language,
          model: modelForProvider,
          signal: controller.signal,
          maxTokens,
        });
      } else if (p === "openrouter") {
        res = await invokeOpenAICompat({
          provider: "openrouter",
          endpoint: "https://openrouter.ai/api/v1/chat/completions",
          fallbackModels: OPENROUTER_FALLBACKS,
          apiKey: avail.keys.openrouter,
          systemPrompt,
          history,
          message,
          language,
          model: modelForProvider,
          extraHeaders: {
            "HTTP-Referer": "https://jarvis-v2o.vercel.app",
            "X-Title": "J.A.R.V.I.S 2.0",
          },
          signal: controller.signal,
          maxTokens,
        });
      } else {
        res = await invokeOpenAICompat({
          provider: "openai",
          endpoint: "https://api.openai.com/v1/chat/completions",
          fallbackModels: OPENAI_FALLBACKS,
          apiKey: avail.keys.openai,
          systemPrompt,
          history,
          message,
          language,
          model: modelForProvider,
          signal: controller.signal,
          maxTokens,
        });
      }
    } catch (err) {
      const isTimeout = err && err.name === "AbortError";
      res = {
        ok: false,
        status: isTimeout ? 504 : 502,
        error: isTimeout
          ? `${p.toUpperCase()} took too long to answer.`
          : `Could not reach ${p.toUpperCase()}.`,
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) return res;
    lastErr = res;
    if (provider !== "auto") break;
  }

  return lastErr;
}

function modelBelongsTo(provider, model) {
  const entry = MODEL_CATALOG.find((m) => m.id === model);
  if (entry) return entry.provider === provider;
  // Unknown model id: allow it only for the provider that was explicitly requested.
  return true;
}
