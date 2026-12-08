import { adapt } from "./_lib/nodeCompat.mjs";
import { getConfiguredProviders, runProviderCompletion, streamProviderCompletion } from "./_lib/providers.mjs";
import { routeAgent, runAgent } from "./_lib/agents.mjs";
import { guard } from "./_lib/security.mjs";

const MAX_TEXT_CHARS = 4000;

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
  if (avail.gemini) pool.push({ role: "Research Mind", provider: "gemini", model: "gemini-3.8-flash" });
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
    return { ok: false, status: 503, error: "No AI provider configured in the server environment variables." };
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
        timeoutMs: 7500,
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
    timeoutMs: 4200,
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
    timeoutMs: 7500,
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
    timeoutMs: 7500,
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
    timeoutMs: 7500,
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

async function handler(req) {
  const g = guard(req, { methods: "POST, OPTIONS", bucket: "intelligence", limit: 60 });
  if (g.response) return g.response;
  const CORS_HEADERS = g.jsonHeaders;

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
    if (message.length > MAX_TEXT_CHARS) return new Response(JSON.stringify({ error: `Message is too long (max ${MAX_TEXT_CHARS} characters).` }), { status: 400, headers: CORS_HEADERS });

    const memBlock = memories.length
      ? `\nRelevant Knowledge Universe memory (verified user-stored only):\n${memories.slice(0, 5).map((m) => `- [${m.type}] ${m.title}: ${m.content}`).join("\n")}`
      : "";
    const reqOpMode = typeof body?.operatingMode === "string" ? body.operatingMode.toUpperCase() : "AUTO";
    const resolvedMode = ["ZYRON", "AION", "AUREX"].includes(reqOpMode) ? reqOpMode : routeAgent(message, { hasProject: false });
    const modeHints = {
      ZYRON: "Operating in ZYRON mode (fast everyday intelligence). Be concise, accurate, and conversational in 1-4 clear sentences without raw markdown symbols.",
      AION: "Operating in AION mode (deep reasoning and research). Provide structured, thorough, well-reasoned analysis while clearly separating verified facts from assumptions.",
      AUREX: "Operating in AUREX mode (coding and development). Provide precise technical guidance, clean code or debugging steps, and mention key edge cases.",
    };
    const unifiedPrompt =
      `You are J.A.R.V.I.S, powered by VEXA INTELLIGENCE. ${modeHints[resolvedMode]} Reply in English, Tamil (தமிழ்), or Tanglish matching the user.` +
      memBlock;
    const reqProvider = typeof body?.provider === "string" ? body.provider : "auto";
    const reqModel = typeof body?.model === "string" ? body.model : "";
    const reqHistory = Array.isArray(body?.history) ? body.history : [];
    const useSearch = resolvedMode === "AION" || /\b(weather|news|price|score|live|stock|forecast|latest news)\b/i.test(message);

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
              provider: reqProvider,
              model: reqModel,
              language,
              history: reqHistory,
              useSearch,
              systemPrompt: unifiedPrompt,
              message,
              timeoutMs: 24000,
              signal: req.signal,
              onChunk: (delta) => sendEvent({ delta }),
            });
            if (!res.ok) sendEvent({ error: res.error, status: res.status || 502 });
            else sendEvent({ done: true, reply: res.reply, provider: res.provider, model: res.model, operatingMode: resolvedMode, sources: res.sources || [] });
          } catch (err) {
            sendEvent({ error: err?.message || "Stream failed" });
          } finally {
            try { controller.close(); } catch {}
          }
        },
      });
      return new Response(stream, { status: 200, headers: sseHeaders });
    }

    result = await runProviderCompletion({
      provider: reqProvider,
      model: reqModel,
      language,
      history: reqHistory,
      useSearch,
      systemPrompt: unifiedPrompt,
      message,
      timeoutMs: 20000,
    });
    if (result.ok) result.operatingMode = resolvedMode;
  }

  if (!result.ok) {
    return new Response(JSON.stringify({ error: result.error, diagnostics: result.diagnostics || null }), {
      status: result.status || 502,
      headers: CORS_HEADERS,
    });
  }

  return new Response(JSON.stringify(result), { status: 200, headers: CORS_HEADERS });
};

export async function GET(request) { return handler(request); }
export async function POST(request) { return handler(request); }
export async function OPTIONS(request) { return handler(request); }
export default adapt(handler);
