import { getConfiguredProviders, getAvailableModels } from "./_lib/providers.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const avail = getConfiguredProviders();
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
      aiConfigured: avail.gemini || avail.groq || avail.openrouter || avail.openai,
      provider: avail.gemini
        ? "gemini"
        : avail.groq
        ? "groq"
        : avail.openrouter
        ? "openrouter"
        : avail.openai
        ? "openai"
        : null,
      providers: {
        gemini: avail.gemini,
        groq: avail.groq,
        openrouter: avail.openrouter,
        openai: avail.openai,
      },
      models: getAvailableModels(),
      ttsConfigured: hasElevenLabs,
      ttsProvider: hasElevenLabs ? "elevenlabs" : "browser",
    }),
    { status: 200, headers: CORS_HEADERS }
  );
};
