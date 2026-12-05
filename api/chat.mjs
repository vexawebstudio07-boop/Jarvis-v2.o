const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

const SYSTEM_PROMPT =
  "You are J.A.R.V.I.S inside VEXA, an intelligent, calm, and helpful full-stack AI assistant. " +
  "Give clear, detailed yet conversational answers suitable for both reading in chat and speaking aloud. " +
  "Avoid raw markdown symbols like ** or ### so speech synthesis sounds natural. " +
  "Always reply in the same language the user used: English, Tamil (தமிழ்), or Tanglish.";

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-flash-latest"];
const GROQ_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
const OPENAI_MODELS = ["gpt-4o-mini", "gpt-4o"];
const OPENROUTER_MODELS = ["openrouter/free", "meta-llama/llama-3.3-70b-instruct:free", "google/gemma-3-27b-it:free"];

function buildMessages(history, message, language) {
  const langHint =
    language === "ta-IN"
      ? " User selected Tamil (ta-IN); respond naturally in Tamil unless they spoke English."
      : "";
  const messages = [{ role: "system", content: SYSTEM_PROMPT + langHint }];
  for (const h of history) {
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

async function callGemini({ apiKey, message, history, language, model, signal }) {
  const contents = history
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

  const basePayload = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT + langHint }] },
    contents,
    generationConfig: { maxOutputTokens: 1024 },
  };
  const groundedPayload = { ...basePayload, tools: [{ google_search: {} }] };

  const modelsToTry = Array.from(new Set([model || GEMINI_MODELS[0], ...GEMINI_MODELS]));
  let lastStatus = 502;

  for (const modelName of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    let upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(groundedPayload),
      signal,
    });

    // If a model/key rejects tools, retry cleanly without google_search
    if (upstream.status === 400) {
      upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(basePayload),
        signal,
      });
    }

    if (upstream.ok) {
      const data = await upstream.json();
      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const reply = parts.map((p) => p?.text || "").join("").trim();
      if (!reply) return { ok: false, status: 502, error: "AI returned an empty response." };
      const chunks = candidate?.groundingMetadata?.groundingChunks || [];
      const sources = chunks.map((c) => c?.web?.uri).filter(Boolean).slice(0, 5);
      return { ok: true, reply, provider: "gemini", model: modelName, sources };
    }

    lastStatus = upstream.status;
    if (lastStatus !== 404) break;
  }

  const error =
    lastStatus === 400 || lastStatus === 401 || lastStatus === 403
      ? "Invalid Gemini API key in Netlify environment variables."
      : lastStatus === 429
      ? "Gemini rate limit reached. Please wait a moment and try again."
      : `Gemini API failed with status ${lastStatus}.`;
  return { ok: false, status: lastStatus >= 500 ? 502 : lastStatus, error };
}

async function callOpenAICompat({ provider, endpoint, fallbackModels, apiKey, message, history, language, model, extraHeaders = {}, signal }) {
  const messages = buildMessages(history, message, language);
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
        max_tokens: 1024,
      }),
      signal,
    });

    if (upstream.ok) {
      const data = await upstream.json();
      const reply = data?.choices?.[0]?.message?.content?.trim() || "";
      if (!reply) return { ok: false, status: 502, error: `${provider} returned an empty response.` };
      return { ok: true, reply, provider, model: modelName };
    }

    lastStatus = upstream.status;
    if (lastStatus !== 404 && lastStatus !== 400) break;
  }

  const error =
    lastStatus === 401 || lastStatus === 403
      ? `Invalid ${provider.toUpperCase()} API key in Netlify environment variables.`
      : lastStatus === 429
      ? `${provider.toUpperCase()} rate limit reached. Please wait a moment and try again.`
      : `${provider.toUpperCase()} API failed with status ${lastStatus}.`;
  return { ok: false, status: lastStatus >= 500 ? 502 : lastStatus, error };
}

async function handler(req) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    return new Response(JSON.stringify({ error: "Message is required" }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  const history = Array.isArray(body?.history) ? body.history.slice(-12) : [];
  const requestedProvider = typeof body?.provider === "string" ? body.provider.trim().toLowerCase() : "auto";
  const requestedModel = typeof body?.model === "string" && body.model.trim() ? body.model.trim() : "";
  const language = typeof body?.language === "string" ? body.language : "auto";

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();

  if (!geminiKey && !groqKey && !openaiKey && !openrouterKey) {
    return new Response(
      JSON.stringify({
        error:
          "AI backend is not configured. Add GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY in Netlify Environment Variables.",
      }),
      { status: 503, headers: CORS_HEADERS }
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);

  try {
    let result;
    if (requestedProvider === "openrouter") {
      if (!openrouterKey) {
        return new Response(
          JSON.stringify({ error: "OPENROUTER_API_KEY is not set in Netlify Environment Variables." }),
          { status: 503, headers: CORS_HEADERS }
        );
      }
      result = await callOpenAICompat({
        provider: "openrouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        fallbackModels: OPENROUTER_MODELS,
        apiKey: openrouterKey,
        message,
        history,
        language,
        model: requestedModel,
        extraHeaders: { "HTTP-Referer": "https://enchanting-mooncake-0d4b84.netlify.app", "X-Title": "J.A.R.V.I.S" },
        signal: controller.signal,
      });
    } else if (requestedProvider === "openai") {
      if (!openaiKey) {
        return new Response(
          JSON.stringify({ error: "OPENAI_API_KEY is not set in Netlify Environment Variables." }),
          { status: 503, headers: CORS_HEADERS }
        );
      }
      result = await callOpenAICompat({
        provider: "openai",
        endpoint: "https://api.openai.com/v1/chat/completions",
        fallbackModels: OPENAI_MODELS,
        apiKey: openaiKey,
        message,
        history,
        language,
        model: requestedModel,
        signal: controller.signal,
      });
    } else if (requestedProvider === "groq") {
      if (!groqKey) {
        return new Response(
          JSON.stringify({ error: "GROQ_API_KEY is not set in Netlify Environment Variables." }),
          { status: 503, headers: CORS_HEADERS }
        );
      }
      result = await callOpenAICompat({
        provider: "groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        fallbackModels: GROQ_MODELS,
        apiKey: groqKey,
        message,
        history,
        language,
        model: requestedModel,
        signal: controller.signal,
      });
    } else if (requestedProvider === "gemini") {
      if (!geminiKey) {
        return new Response(
          JSON.stringify({ error: "GEMINI_API_KEY is not set in Netlify Environment Variables." }),
          { status: 503, headers: CORS_HEADERS }
        );
      }
      result = await callGemini({ apiKey: geminiKey, message, history, language, model: requestedModel, signal: controller.signal });
    } else if (geminiKey) {
      result = await callGemini({ apiKey: geminiKey, message, history, language, model: requestedModel, signal: controller.signal });
    } else if (groqKey) {
      result = await callOpenAICompat({
        provider: "groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        fallbackModels: GROQ_MODELS,
        apiKey: groqKey,
        message,
        history,
        language,
        model: requestedModel,
        signal: controller.signal,
      });
    } else if (openrouterKey) {
      result = await callOpenAICompat({
        provider: "openrouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        fallbackModels: OPENROUTER_MODELS,
        apiKey: openrouterKey,
        message,
        history,
        language,
        model: requestedModel,
        extraHeaders: { "HTTP-Referer": "https://enchanting-mooncake-0d4b84.netlify.app", "X-Title": "J.A.R.V.I.S" },
        signal: controller.signal,
      });
    } else {
      result = await callOpenAICompat({
        provider: "openai",
        endpoint: "https://api.openai.com/v1/chat/completions",
        fallbackModels: OPENAI_MODELS,
        apiKey: openaiKey,
        message,
        history,
        language,
        model: requestedModel,
        signal: controller.signal,
      });
    }

    if (!result.ok) {
      return new Response(JSON.stringify({ error: result.error }), {
        status: result.status,
        headers: CORS_HEADERS,
      });
    }

    return new Response(
      JSON.stringify({ reply: result.reply, provider: result.provider, model: result.model, sources: result.sources || [] }),
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return new Response(
      JSON.stringify({
        error: isTimeout
          ? "AI request timed out. Please try again."
          : "Could not reach AI provider.",
      }),
      { status: isTimeout ? 504 : 502, headers: CORS_HEADERS }
    );
  } finally {
    clearTimeout(timeout);
  }
};

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
export default handler;
