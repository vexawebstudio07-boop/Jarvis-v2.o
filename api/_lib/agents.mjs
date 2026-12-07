// JARVIS agents. Three different roles AND three different workflows, all on the shared provider layer.
//  ZYRON: one fast call (low-latency provider first).
//  AION : two steps: research with live search when available, then a report that separates verified from assumed.
//  AUREX: one engineering call that can return file blocks, then real checks (JS syntax, broken links) on those files.
import vm from "node:vm";
import { runProviderCompletion } from "./providers.mjs";

export const AGENTS = {
  ZYRON: { id: "ZYRON", name: "ZYRON", role: "Fast intelligence", desc: "Quick answers, summaries and everyday help.", prefer: ["groq", "gemini", "openrouter", "openai"], timeoutMs: 12000 },
  AION: { id: "AION", name: "AION", role: "Deep research", desc: "Research, comparisons and structured reports with sources.", prefer: ["gemini", "openrouter", "openai", "groq"], timeoutMs: 24000 },
  AUREX: { id: "AUREX", name: "AUREX", role: "Coding agent", desc: "Builds, debugs and edits code and Creator Studio sites.", prefer: ["gemini", "openrouter", "openai", "groq"], timeoutMs: 26000 },
};

const STRONG_CODE = /```|\b(bug|debug|refactor|stack trace|exception|html|css|website|web site|webpage|landing page|portfolio|navbar|footer)\b|\b(build|create|make|write|generate|fix|implement|modify|edit|update)\b.*\b(code|function|site|page|component|script|app|file|api|error)\b|\b(error|function|code)\b.*\b(in my|this|my)\b/i;
const TECH = /\b(javascript|typescript|python|react|next\.?js|node|api|sql|algorithm|compile|repository|repo)\b/i;
const RESEARCH = /\b(research|compare|comparison|versus|vs\.?|pros and cons|analy[sz]e|analysis|report|in[- ]depth|deep dive|sources?|latest|trends?|market|study|literature)\b/i;

export function routeAgent(message, { hasProject = false } = {}) {
  const t = String(message || "");
  if (STRONG_CODE.test(t)) return "AUREX";
  if (RESEARCH.test(t)) return "AION";
  if (hasProject && /\b(change|add|make|fix|improve|update|remove|theme|background|color|colour)\b/i.test(t)) return "AUREX";
  if (TECH.test(t)) return "AUREX";
  return t.length > 600 ? "AION" : "ZYRON";
}

const OK_EXT = /\.(html|css|js|json|svg|txt|md)$/i;
export function safePath(p) {
  const s = String(p || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  return !s || s.startsWith("/") || s.includes("..") || !/^[\w\-./]+$/.test(s) || !OK_EXT.test(s) ? null : s;
}
export function parseFiles(text) {
  const files = [], re = /=== FILE: (.+?) ===\r?\n([\s\S]*?)\r?\n=== END ===/g;
  let m;
  while ((m = re.exec(text)) && files.length < 12) { const path = safePath(m[1]); if (path && m[2].length <= 60000) files.push({ path, content: m[2] }); }
  return files;
}

// Real, non-AI checks on generated files. Nothing is executed: JS is only compiled.
export function checkProject(files) {
  const issues = [], names = new Set(files.map((f) => f.path));
  for (const f of files) {
    if (f.path.endsWith(".js")) { try { new vm.Script(f.content, { filename: f.path }); } catch (e) { issues.push(`${f.path}: JavaScript syntax error: ${e.message}`); } }
    if (f.path.endsWith(".json")) { try { JSON.parse(f.content); } catch (e) { issues.push(`${f.path}: invalid JSON`); } }
    if (f.path.endsWith(".html")) {
      if (!/<html|<body|<h1|<div|<main/i.test(f.content)) issues.push(`${f.path}: no visible HTML structure found`);
      for (const m of f.content.matchAll(/(?:href|src)=["']([^"'#?:]+\.(?:html|css|js))["']/gi)) if (!names.has(m[1])) issues.push(`${f.path}: links to ${m[1]} which is not in this change (check it exists in the project)`);
    }
  }
  return issues;
}

const log = (o) => console.log("[JARVIS][agent]", JSON.stringify(o)); // never logs message text or keys
const histOf = (h) => (Array.isArray(h) ? h.slice(-10) : []);
const langHint = "Reply in the user's language (English, Tamil or Tanglish).";

export async function runAgent({ agent, message, history, files = [], language = "auto", signal, provider = "auto", model = "" }) {
  const A = AGENTS[agent], t0 = Date.now(), stages = [];
  const call = (o) => runProviderCompletion({ provider, model, language, history: histOf(history), signal, prefer: A.prefer, ...o });
  const done = (r, extra = {}) => { log({ agent, ok: !!r.ok, status: r.status || 200, provider: r.provider, ms: Date.now() - t0, stages: stages.length }); return { ...r, agent, stages, ...extra }; };

  if (agent === "ZYRON") {
    stages.push("answer");
    const r = await call({ useSearch: /\b(weather|news|price|score|today|latest)\b/i.test(message), timeoutMs: A.timeoutMs, message,
      systemPrompt: `You are J.A.R.V.I.S operating in ZYRON mode (fast everyday intelligence). Answer in 1-4 short sentences, no markdown symbols, ready to be spoken. If unsure, say so briefly. ${langHint}` });
    return done(r);
  }

  if (agent === "AION") {
    stages.push("research");
    const r1 = await call({ useSearch: true, timeoutMs: Math.floor(A.timeoutMs * 0.5), message,
      systemPrompt: `You are J.A.R.V.I.S operating in AION mode (deep research stage). Investigate the question thoroughly. List key findings as short factual points. Mark anything you could not confirm with [UNCONFIRMED]. ${langHint}` });
    if (!r1.ok) return done(r1);
    const sources = r1.sources || [];
    stages.push("report");
    const r2 = await call({ useSearch: false, timeoutMs: Math.floor(A.timeoutMs * 0.5), message: `QUESTION: ${message}\n\nFINDINGS:\n${r1.reply}`,
      systemPrompt: `You are J.A.R.V.I.S operating in AION mode (deep reasoning and research). Write a structured report with exactly these sections: Summary, Verified (only points backed by the sources listed below), Assumptions (clearly marked), Open questions. Do not invent sources. ${sources.length ? "Sources available: " + sources.map((s, i) => `[${i + 1}] ${typeof s === "string" ? s : s.title || s.uri || s.url || ""}`).join("; ") : "NO web sources were available, so nothing can be marked as verified; say this at the top."} ${langHint}` });
    if (!r2.ok) return done({ ...r1, degraded: "Report step failed; showing raw findings." }, { webVerified: sources.length > 0, sources });
    return done(r2, { webVerified: sources.length > 0, sources });
  }

  stages.push("engineer");
  const ctx = (Array.isArray(files) ? files : []).slice(0, 12).filter((f) => safePath(f?.path) && typeof f.content === "string").map((f) => `=== FILE: ${f.path} ===\n${f.content.slice(0, 20000)}\n=== END ===`).join("\n");
  const r = await call({ useSearch: false, timeoutMs: A.timeoutMs, message: ctx ? `CURRENT PROJECT:\n${ctx}\n\nREQUEST: ${message}` : `REQUEST: ${message}`,
    systemPrompt: "You are J.A.R.V.I.S operating in AUREX mode (coding and development). If the request needs new or changed files, output each as:\n=== FILE: path ===\n<complete file>\n=== END ===\n(plain HTML/CSS/JS, relative links, only changed files) then one line 'NOTE: summary'. If it is a question, review or debug explanation, answer in plain text and do not claim any file was changed. Be precise and mention risks." });
  if (!r.ok) return done(r);
  const out = parseFiles(r.reply);
  stages.push("verify");
  return done(r, { files: out, checks: out.length ? checkProject(out) : [] });
}
