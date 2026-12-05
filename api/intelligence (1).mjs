import { getConfiguredProviders, runProviderCompletion } from "./_lib/providers.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

function parseJsonBlock(text) {
  const cleaned = String(text || "").trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : cleaned;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function selectMinds(avail) {
  const pool = [];
  if (avail.gemini) pool.push({ role: "Research Mind", provider: "gemini", model: "gemini-3.5-flash-lite" });
  if (avail.groq) pool.push({ role: "Technical Mind", provider: "groq", model: "openai/gpt-oss-120b" });
  if (avail.openrouter) pool.push({ role: "Creative Mind", provider: "openrouter", model: "openrouter/free" });
  if (avail.openai && pool.length < 3) pool.push({ role: "Analyst Mind", provider: "openai", model: "gpt-4o-mini" });

  // If only 1 provider is configured, run 2 fast specialist roles to stay well within serverless 10s timeout
  if (pool.length === 1) {
    const base = pool[0];
    return [
      { ...base, role: "Analyst Mind" },
      { ...base, role: "Technical Mind" },
    ];
  }
  return pool.slice(0, 3);
}

async function handleParallelMinds({ query, memories, language }) {
  const avail = getConfiguredProviders();
  const minds = selectMinds(avail);
  if (!minds.length) {
    return { ok: false, status: 503, error: "No AI provider configured in Vercel Environment Variables." };
  }

  const memoryContext = memories.length
    ? `\nRelevant Knowledge Universe memory:\n${memories.slice(0, 5).map((m) => `- [${m.type}] ${m.title}: ${m.content}`).join("\n")}`
    : "";

  const runs = await Promise.allSettled(
    minds.map(async (m) => {
      const res = await runProviderCompletion({
        provider: m.provider,
        model: m.model,
        language,
        useSearch: false,
        systemPrompt: `You are ${m.role} inside VEXA INTELLIGENCE. Analyze the user's request concisely from your specialist perspective in 2-4 crisp bullet points. Never fabricate facts.${memoryContext}`,
        message: query,
        timeoutMs: 15000,
      });
      return { role: m.role, provider: m.provider, model: res.model || m.model, ...res };
    })
  );

  const mindResults = runs.map((r, idx) => {
    const meta = minds[idx];
    if (r.status === "fulfilled" && r.value.ok) {
      return {
        role: meta.role,
        provider: r.value.provider,
        model: r.value.model,
        status: "completed",
        analysis: r.value.reply,
        usage: r.value.usage || {},
      };
    }
    const errMsg = r.status === "fulfilled" ? r.value.error : "Execution failed";
    return {
      role: meta.role,
      provider: meta.provider,
      model: meta.model,
      status: "error",
      analysis: errMsg,
      usage: {},
    };
  });

  const successful = mindResults.filter((m) => m.status === "completed");
  if (!successful.length) {
    return { ok: false, status: 502, error: mindResults[0]?.analysis || "All minds failed." };
  }

  const synthPrompt =
    `You are the Verification Mind of VEXA INTELLIGENCE. Compare these specialist analyses for: "${query}".\n\n` +
    successful.map((m) => `### ${m.role} (${m.provider}/${m.model}):\n${m.analysis}`).join("\n\n") +
    `\n\nReturn strict JSON:\n{"disagreements":["..."],"verification":"...","finalAnswer":"..."}`;

  const synth = await runProviderCompletion({
    provider: "auto",
    language,
    useSearch: false,
    systemPrompt: "Synthesize and verify multi-mind analyses into strict JSON only.",
    message: synthPrompt,
    timeoutMs: 8000,
  });

  const parsed = synth.ok ? parseJsonBlock(synth.reply) : null;
  const fallbackCombined = successful.map((m) => `${m.role}: ${m.analysis}`).join("\n\n");
  return {
    ok: true,
    mode: "parallel_minds",
    minds: mindResults,
    disagreements: Array.isArray(parsed?.disagreements) ? parsed.disagreements : [],
    verification: parsed?.verification || "Verified across active specialist minds.",
    finalAnswer: parsed?.finalAnswer || (synth.ok ? synth.reply : fallbackCombined),
    usage: synth.usage || {},
  };
}

async function handleWhatIf({ scenario, assumptions, language }) {
  const assumptionText = Array.isArray(assumptions) && assumptions.length
    ? `\nUser-specified assumptions:\n${assumptions.map((a) => `- ${a}`).join("\n")}`
    : "";

  const prompt =
    `Analyze this scenario: "${scenario}"${assumptionText}\n\n` +
    `Return strict JSON ONLY with this exact schema:\n` +
    `{\n` +
    `  "assumptions": ["..."],\n` +
    `  "scenarios": [\n` +
    `    {"label": "Scenario A", "title": "...", "outcome": "...", "pros": ["..."], "cons": ["..."], "confidence": "Low|Medium|High"},\n` +
    `    {"label": "Scenario B", "title": "...", "outcome": "...", "pros": ["..."], "cons": ["..."], "confidence": "Low|Medium|High"},\n` +
    `    {"label": "Scenario C", "title": "...", "outcome": "...", "pros": ["..."], "cons": ["..."], "confidence": "Low|Medium|High"}\n` +
    `  ],\n` +
    `  "risks": ["..."],\n` +
    `  "recommendation": "..."\n` +
    `}\n` +
    `Never present speculative projections as guaranteed facts.`;

  const res = await runProviderCompletion({
    provider: "auto",
    language,
    useSearch: false,
    systemPrompt: "You are the What If Engine inside VEXA INTELLIGENCE. Respond with valid JSON only.",
    message: prompt,
    timeoutMs: 15000,
  });

  if (!res.ok) return res;
  const parsed = parseJsonBlock(res.reply);
  if (!parsed || !Array.isArray(parsed.scenarios)) {
    return {
      ok: true,
      mode: "what_if",
      provider: res.provider,
      model: res.model,
      assumptions: Array.isArray(assumptions) ? assumptions : [],
      scenarios: [
        {
          label: "Scenario A",
          title: "Primary Outcome",
          outcome: res.reply,
          pros: ["Actionable next step identified"],
          cons: ["Requires validation with real-world data"],
          confidence: "Medium",
        },
      ],
      risks: ["Unverified market or execution assumptions"],
      recommendation: res.reply,
    };
  }

  return {
    ok: true,
    mode: "what_if",
    provider: res.provider,
    model: res.model,
    assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions : [],
    scenarios: parsed.scenarios.slice(0, 3),
    risks: Array.isArray(parsed.risks) ? parsed.risks : [],
    recommendation: parsed.recommendation || "",
  };
}

async function handleMissionPlan({ objective, memories, language }) {
  const memHint = memories.length
    ? `\nKnown context:\n${memories.slice(0, 4).map((m) => `- ${m.title}: ${m.content}`).join("\n")}`
    : "";

  const prompt =
    `Create an execution plan for objective: "${objective}"${memHint}\n\n` +
    `Assign each subtask to one of: ZYRON, AION, AUREX, NOVA, SENTINEL.\n` +
    `Mark requiresApproval: true ONLY for consequential external actions (deploying to prod, deleting data, sending external messages, paid purchases).\n` +
    `Return strict JSON ONLY:\n` +
    `{\n` +
    `  "title": "...",\n` +
    `  "summary": "...",\n` +
    `  "subtasks": [\n` +
    `    {"title": "...", "agent": "ZYRON|AION|AUREX|NOVA|SENTINEL", "requiresApproval": false, "detail": "..."}\n` +
    `  ]\n` +
    `}`;

  const res = await runProviderCompletion({
    provider: "auto",
    language,
    useSearch: false,
    systemPrompt: "You are Mission Control inside VEXA INTELLIGENCE. Respond with valid JSON only.",
    message: prompt,
    timeoutMs: 15000,
  });

  if (!res.ok) return res;
  const parsed = parseJsonBlock(res.reply);
  const subtasks = Array.isArray(parsed?.subtasks) && parsed.subtasks.length
    ? parsed.subtasks.slice(0, 6)
    : [
        { title: "Analyze objective & constraints", agent: "ZYRON", requiresApproval: false, detail: objective },
        { title: "Research architecture & dependencies", agent: "AION", requiresApproval: false, detail: "Verify stack and tools" },
        { title: "Implement solution", agent: "AUREX", requiresApproval: false, detail: "Build core modules" },
        { title: "Verify & review before external release", agent: "SENTINEL", requiresApproval: true, detail: "Confirm deployment safety" },
      ];

  return {
    ok: true,
    mode: "mission_plan",
    provider: res.provider,
    model: res.model,
    title: parsed?.title || objective.slice(0, 64),
    summary: parsed?.summary || "Structured mission plan ready for execution.",
    subtasks,
  };
}

async function handleShadowScan({ projects, missions, memories, permissions, language }) {
  const permitted = [];
  if (permissions?.monitorProjects) permitted.push(`Approved Projects: ${JSON.stringify(projects.slice(0, 5))}`);
  if (permissions?.monitorMissions) permitted.push(`Active Missions: ${JSON.stringify(missions.slice(0, 5))}`);
  if (permissions?.monitorMemory) permitted.push(`Recent Memories: ${JSON.stringify(memories.slice(0, 5))}`);

  if (!permitted.length) {
    return {
      ok: true,
      mode: "shadow_scan",
      suggestions: [],
      blockers: [],
      message: "Shadow Mode has no permitted data sources enabled.",
    };
  }

  const prompt =
    `Review the user-permitted context below and identify incomplete tasks, potential blockers before execution, and concrete next steps.\n\n` +
    permitted.join("\n") +
    `\n\nReturn strict JSON ONLY:\n{"suggestions":["..."],"blockers":["..."],"nextStep":"..."}`;

  const res = await runProviderCompletion({
    provider: "auto",
    language,
    useSearch: false,
    systemPrompt: "You are Shadow Mode inside VEXA INTELLIGENCE. Never invent facts not in the provided context. Respond with JSON only.",
    message: prompt,
    timeoutMs: 15000,
  });

  if (!res.ok) return res;
  const parsed = parseJsonBlock(res.reply);
  return {
    ok: true,
    mode: "shadow_scan",
    provider: res.provider,
    model: res.model,
    suggestions: Array.isArray(parsed?.suggestions) ? parsed.suggestions : [res.reply],
    blockers: Array.isArray(parsed?.blockers) ? parsed.blockers : [],
    nextStep: parsed?.nextStep || "",
  };
}

// ---------- LIVE WEATHER (Open-Meteo, no API key needed) ----------
const WEATHER_INTENT = /\b(weather|forecast|temperature|climate|vaanilai|veyil|mazhai)\b|வானிலை|மழை|வெயில்/i;
const CITY_STOP = new Set([
  "today", "now", "tomorrow", "tonight", "current", "currently", "right", "the", "what", "whats", "what's",
  "how", "is", "are", "report", "like", "please", "tell", "me", "give", "show", "live", "latest", "outside",
  "in", "at", "for", "of", "la", "ல", "ku", "க்கு", "enna", "epdi", "eppadi", "irukku", "iruku", "sollu", "pathi",
  "weather", "forecast", "temperature", "vaanilai", "வானிலை", "a", "an", "and", "my", "city", "there",
]);

function extractCity(text) {
  const t = String(text || "").replace(/[?!.,]/g, " ");
  const patterns = [
    /\b(?:weather|forecast|temperature|climate)\s+(?:in|at|for|of)\s+([A-Za-z\u0B80-\u0BFF][A-Za-z\u0B80-\u0BFF .'-]{1,40})/i,
    /([A-Za-z\u0B80-\u0BFF][A-Za-z\u0B80-\u0BFF .'-]{1,40}?)\s+(?:la|ல|ku|க்கு)?\s*(?:weather|vaanilai|வானிலை|forecast|temperature)/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (!m) continue;
    const words = m[1].split(/\s+/).filter((w) => w && !CITY_STOP.has(w.toLowerCase()));
    const city = words.slice(0, 3).join(" ").trim();
    if (city.length >= 2) return city;
  }
  return "";
}

function weatherCodeText(code) {
  if (code === 0) return "clear sky";
  if (code === 1) return "mainly clear";
  if (code === 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code === 45 || code === 48) return "foggy";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code >= 61 && code <= 67) return "rain";
  if (code >= 71 && code <= 77) return "snow";
  if (code >= 80 && code <= 82) return "rain showers";
  if (code === 85 || code === 86) return "snow showers";
  if (code === 95) return "thunderstorm";
  if (code === 96 || code === 99) return "thunderstorm with hail";
  return "unknown conditions";
}

async function fetchJsonWithTimeout(url, ms = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getLiveWeather(city) {
  const geo = await fetchJsonWithTimeout(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`
  );
  const place = geo?.results?.[0];
  if (!place) return null;

  const wx = await fetchJsonWithTimeout(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
      `&timezone=auto&forecast_days=3`
  );
  const c = wx?.current;
  if (!c) return null;

  const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
  const days = (wx.daily?.time || []).map((d, i) =>
    `${d}: ${weatherCodeText(wx.daily.weather_code?.[i])}, ${wx.daily.temperature_2m_min?.[i]}°C to ${wx.daily.temperature_2m_max?.[i]}°C, rain chance ${wx.daily.precipitation_probability_max?.[i] ?? "n/a"}%`
  );
  return (
    `Live weather for ${label} (Open-Meteo, local time ${c.time}):\n` +
    `Now: ${weatherCodeText(c.weather_code)}, ${c.temperature_2m}°C (feels like ${c.apparent_temperature}°C), ` +
    `humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h, precipitation ${c.precipitation} mm.\n` +
    `Next days:\n${days.join("\n")}`
  );
}

// ---------- WEBSITE BUILDER (one-page, self-contained HTML) ----------
const SITE_SYSTEM_PROMPT =
  "You are the Website Builder inside J.A.R.V.I.S (VEXA INTELLIGENCE), a senior front-end designer. " +
  "Produce ONE complete, self-contained HTML5 file: <!DOCTYPE html> with inline <style> and inline <script> only. " +
  "Rules: mobile-first and fully responsive; modern premium design with a consistent colour palette, good typography, " +
  "spacing, smooth CSS animations and hover effects; semantic sections (hero, features/services, about, gallery or " +
  "pricing if relevant, testimonials, contact/footer); real, specific copy that fits the request (no lorem ipsum); " +
  "use the language the user asked for (English, Tamil or Tanglish). Do not use external images or JS libraries: " +
  "use CSS gradients, inline SVG and emoji for visuals. A Google Fonts <link> is allowed. " +
  "Contact forms must work without a backend (for example open a WhatsApp or mailto link from JavaScript). " +
  "Output ONLY the raw HTML document, with no explanations and no markdown fences.";

function extractHtml(reply) {
  let t = String(reply || "").trim();
  const fence = t.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fence && /<html|<!doctype/i.test(fence[1])) t = fence[1].trim();
  else t = t.replace(/^```(?:html)?\s*/i, "");
  const start = t.search(/<!doctype html|<html/i);
  if (start === -1) return { html: "", truncated: false };
  t = t.slice(start);
  const endIdx = t.toLowerCase().lastIndexOf("</html>");
  if (endIdx === -1) {
    // Output was cut off: close the document so the preview still renders.
    return { html: t + "\n</body>\n</html>", truncated: true };
  }
  return { html: t.slice(0, endIdx + 7), truncated: false };
}

async function handleBuildSite({ prompt, currentHtml, language, provider, model }) {
  const canEdit = typeof currentHtml === "string" && currentHtml.length > 200 && currentHtml.length <= 45000;
  const message = canEdit
    ? `Here is the current page:\n\n${currentHtml}\n\nApply this change and return the COMPLETE updated HTML file:\n${prompt}`
    : `Build this website: ${prompt}`;

  const res = await runProviderCompletion({
    provider,
    model,
    language,
    useSearch: false,
    systemPrompt: SITE_SYSTEM_PROMPT,
    message,
    maxTokens: 8192,
    timeoutMs: 80000,
  });
  if (!res.ok) return res;

  const { html, truncated } = extractHtml(res.reply);
  if (!html) return { ok: false, status: 502, error: "The AI did not return a web page. Please try again or pick another model." };
  return {
    ok: true,
    mode: "build_site",
    html,
    truncated,
    provider: res.provider,
    model: res.model,
    usage: res.usage || {},
  };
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

  const mode = typeof body?.mode === "string" ? body.mode.trim() : "unified";
  const language = typeof body?.language === "string" ? body.language : "auto";
  const memories = Array.isArray(body?.memories) ? body.memories : [];

  let result;
  if (mode === "parallel_minds") {
    const query = typeof body?.query === "string" ? body.query.trim() : "";
    if (!query) return new Response(JSON.stringify({ error: "Query is required" }), { status: 400, headers: CORS_HEADERS });
    result = await handleParallelMinds({ query, memories, language });
  } else if (mode === "what_if") {
    const scenario = typeof body?.scenario === "string" ? body.scenario.trim() : "";
    if (!scenario) return new Response(JSON.stringify({ error: "Scenario is required" }), { status: 400, headers: CORS_HEADERS });
    result = await handleWhatIf({ scenario, assumptions: body?.assumptions, language });
  } else if (mode === "mission_plan") {
    const objective = typeof body?.objective === "string" ? body.objective.trim() : "";
    if (!objective) return new Response(JSON.stringify({ error: "Objective is required" }), { status: 400, headers: CORS_HEADERS });
    result = await handleMissionPlan({ objective, memories, language });
  } else if (mode === "build_site") {
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
    if (!prompt) return new Response(JSON.stringify({ error: "Describe the website you want." }), { status: 400, headers: CORS_HEADERS });
    result = await handleBuildSite({
      prompt,
      currentHtml: typeof body?.currentHtml === "string" ? body.currentHtml : "",
      language,
      provider: typeof body?.provider === "string" ? body.provider : "auto",
      model: typeof body?.model === "string" ? body.model : "",
    });
  } else if (mode === "shadow_scan") {
    result = await handleShadowScan({
      projects: Array.isArray(body?.projects) ? body.projects : [],
      missions: Array.isArray(body?.missions) ? body.missions : [],
      memories,
      permissions: body?.permissions || {},
      language,
    });
  } else {
    // Unified VEXA Intelligence voice/command router
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message) return new Response(JSON.stringify({ error: "Message is required" }), { status: 400, headers: CORS_HEADERS });

    const memBlock = memories.length
      ? `\nRelevant Knowledge Universe memory (verified user-stored only):\n${memories.slice(0, 5).map((m) => `- [${m.type}] ${m.title}: ${m.content}`).join("\n")}`
      : "";

    let weatherBlock = "";
    let weatherAskCity = false;
    if (WEATHER_INTENT.test(message)) {
      const city = extractCity(message);
      if (city) {
        const live = await getLiveWeather(city);
        if (live) weatherBlock = `\n\nUse ONLY this live weather data to answer (do not invent numbers). Give a short spoken-style report with temperature, conditions, rain chance and one practical tip:\n${live}`;
      } else {
        weatherAskCity = true;
      }
    }

    if (weatherAskCity) {
      result = {
        ok: true,
        reply: language === "ta-IN"
          ? "எந்த ஊரின் வானிலை வேண்டும்? ஊர் பெயரை சொல்லுங்கள்."
          : "Which city's weather do you want? Please tell me the city name.",
        provider: "vexa",
        model: "weather",
      };
    } else {
      result = await runProviderCompletion({
        provider: typeof body?.provider === "string" ? body.provider : "auto",
        model: typeof body?.model === "string" ? body.model : "",
        language,
        history: Array.isArray(body?.history) ? body.history : [],
        useSearch: !weatherBlock && /\b(today|news|weather|price|score|latest|search|live|current|2026)\b/i.test(message),
        systemPrompt:
          "You are J.A.R.V.I.S, powered by VEXA INTELLIGENCE. Respond conversationally in 1-4 clear sentences without raw markdown symbols so speech sounds natural. Reply in English, Tamil (தமிழ்), or Tanglish matching the user." +
          memBlock +
          weatherBlock,
        message,
        timeoutMs: 15000,
      });
    }
  }

  if (!result.ok) {
    return new Response(JSON.stringify({ error: result.error }), {
      status: result.status || 502,
      headers: CORS_HEADERS,
    });
  }

  return new Response(JSON.stringify(result), { status: 200, headers: CORS_HEADERS });
}

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
