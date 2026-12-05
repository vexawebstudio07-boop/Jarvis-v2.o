const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function handler() {
  const providers = {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    groq: Boolean(process.env.GROQ_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
  };
  const provider = Object.keys(providers).find((k) => providers[k]) || null;
  const ttsConfigured = Boolean(
    process.env.ELEVENLABS_API_KEY?.trim() && process.env.ELEVENLABS_VOICE_ID?.trim()
  );
  return new Response(
    JSON.stringify({
      aiConfigured: Boolean(provider),
      provider,
      providers,
      ttsConfigured,
      ttsProvider: ttsConfigured ? "elevenlabs" : "browser",
    }),
    { status: 200, headers: HEADERS }
  );
}

export async function GET() { return handler(); }
export async function POST() { return handler(); }
