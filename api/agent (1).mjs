import { adapt } from "./_lib/nodeCompat.mjs";
// /api/agent: routes a request to ZYRON, AION or AUREX (auto or manual) and runs that agent's own workflow.
import { AGENTS, routeAgent, runAgent } from "./_lib/agents.mjs";
import { guard } from "./_lib/security.mjs";

async function handler(req) {
  const g = guard(req, { methods: "POST, GET, OPTIONS", bucket: "agent", limit: 30 });
  if (g.response) return g.response;
  const H = g.jsonHeaders, send = (s, o) => new Response(JSON.stringify(o), { status: s, headers: H });
  if (req.method === "GET") return send(200, { agents: Object.values(AGENTS).map(({ id, name, role, desc }) => ({ id, name, role, desc })) });
  if (req.method !== "POST") return send(405, { error: "Method not allowed" });
  let b; try { b = await req.json(); } catch { return send(400, { error: "Invalid JSON body" }); }
  const message = typeof b?.message === "string" ? b.message.trim() : "";
  if (!message) return send(400, { error: "Message is required" });
  if (message.length > 4000) return send(400, { error: "Message is too long (max 4000 characters)." });
  const files = Array.isArray(b?.files) ? b.files : [];
  const wanted = typeof b?.agent === "string" ? b.agent.toUpperCase() : "AUTO";
  const manual = AGENTS[wanted] ? wanted : null;
  const agent = manual || routeAgent(message, { hasProject: files.length > 0 });
  try {
    const r = await runAgent({ agent, message, history: b?.history, files, language: typeof b?.language === "string" ? b.language : "auto",
      provider: typeof b?.provider === "string" ? b.provider : "auto", model: typeof b?.model === "string" ? b.model : "", signal: req.signal });
    if (!r.ok) return send(r.status || 502, { error: r.error, agent, routed: !manual, stages: r.stages });
    return send(200, { agent, routed: !manual, reply: r.reply, provider: r.provider, model: r.model, stages: r.stages, sources: r.sources || [],
      webVerified: r.webVerified, files: r.files || [], checks: r.checks || [], degraded: r.degraded || "" });
  } catch (e) { return send(500, { error: "Agent failed unexpectedly. Other agents are unaffected.", agent }); }
}
export async function GET(r) { return handler(r); }
export async function POST(r) { return handler(r); }
export async function OPTIONS(r) { return handler(r); }
export default adapt(handler);
