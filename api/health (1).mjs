import { adapt } from "./_lib/nodeCompat.mjs";
import { getConfiguredProviders, getAvailableModels, probeKimi, probeOllama } from "./_lib/providers.mjs";
import { guard } from "./_lib/security.mjs";

async function handler(req) {
  const g = guard(req, { methods: "GET, POST, OPTIONS", bucket: "health", limit: 120 });
  if (g.response) return g.response;
  const CORS_HEADERS = g.jsonHeaders;

  const avail = getConfiguredProviders();
  let wantsKimiProbe = false;
  let probeParam = "";
  try { probeParam = new URL(req.url).searchParams.get("probe") || ""; } catch {}
  wantsKimiProbe = probeParam === "kimi";
  const wantsOllamaProbe = probeParam === "ollama";
  let ollamaUrl = "";
  try { ollamaUrl = new URL(req.url).searchParams.get("ollamaUrl") || ""; } catch {}
  const hasElevenLabs = Boolean(
    process.env.ELEVENLABS_API_KEY &&
      process.env.ELEVENLABS_API_KEY.trim() &&
      process.env.ELEVENLABS_VOICE_ID &&
      process.env.ELEVENLABS_VOICE_ID.trim()
  );

  return new Response(
    JSON.stringify({
      ok: true,
      version: "2.0",
      engine: "VEXA INTELLIGENCE",
      aiConfigured: avail.kimi || avail.gemini || avail.groq || avail.openrouter || avail.openai || avail.ollama,
      provider: avail.kimi
        ? "kimi"
        : avail.gemini
        ? "gemini"
        : avail.groq
        ? "groq"
        : avail.openrouter
        ? "openrouter"
        : avail.openai
        ? "openai"
        : null,
      providers: {
        kimi: avail.kimi,
        gemini: avail.gemini,
        groq: avail.groq,
        openrouter: avail.openrouter,
        openai: avail.openai,
        ollama: avail.ollama,
      },
      models: getAvailableModels(),
      kimi: wantsKimiProbe ? await probeKimi() : undefined,
      ollama: wantsOllamaProbe ? await probeOllama(ollamaUrl) : undefined,
      ttsConfigured: hasElevenLabs,
      ttsProvider: hasElevenLabs ? "elevenlabs" : "browser",
    }),
    { status: 200, headers: CORS_HEADERS }
  );
};

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
export default adapt(handler);
