const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function detectLanguageCode(text, requestedLang) {
  if (requestedLang === "ta" || requestedLang === "ta-IN") return "ta";
  if (requestedLang === "en" || requestedLang === "en-IN" || requestedLang === "en-US") return "en";
  return /[\u0B80-\u0BFF]/.test(text) ? "ta" : "en";
}

async function handler(req) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (!apiKey || !voiceId) {
    return new Response(
      JSON.stringify({
        error: "ElevenLabs TTS not configured on server.",
        fallback: "browser",
      }),
      { status: 501, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) {
    return new Response(JSON.stringify({ error: "Text is required" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const langCode = detectLanguageCode(text, body?.language);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
        voiceId
      )}/stream?optimize_streaming_latency=3`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: text.slice(0, 2500),
          model_id: "eleven_flash_v2_5",
          language_code: langCode,
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: controller.signal,
      }
    );

    if (!upstream.ok || !upstream.body) {
      return new Response(
        JSON.stringify({
          error: `ElevenLabs TTS failed (${upstream.status})`,
          fallback: "browser",
        }),
        { status: 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const audioBuffer = await upstream.arrayBuffer();
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-Vexa-Voice-Language": langCode,
      },
    });
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return new Response(
      JSON.stringify({
        error: isTimeout ? "TTS timed out" : "TTS upstream unreachable",
        fallback: "browser",
      }),
      { status: isTimeout ? 504 : 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  } finally {
    clearTimeout(timeout);
  }
};

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
export default handler;
