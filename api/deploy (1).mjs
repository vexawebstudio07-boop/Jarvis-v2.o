import { adapt } from "./_lib/nodeCompat.mjs";
// /api/deploy — GitHub Publishing, Vercel Deployment, Custom Domain Management & Logs
import { guard } from "./_lib/security.mjs";
import { safePath } from "./studio.mjs";

const REPO_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const DOMAIN_RE = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,24}$/;

function cleanFiles(files) {
  const out = [];
  for (const f of Array.isArray(files) ? files.slice(0, 30) : []) {
    const p = safePath(f?.path);
    if (p && typeof f.content === "string" && f.content.length <= 150000) {
      out.push({ path: p, content: f.content });
    }
  }
  return out;
}

async function githubPublish({ token, repoName, description, files, isPrivate }) {
  if (!token) return { ok: false, status: 400, error: "GitHub token is required (set GITHUB_TOKEN or provide one in Publish settings)." };
  const repo = String(repoName || "").trim();
  if (!REPO_RE.test(repo)) return { ok: false, status: 400, error: "Invalid repository name (letters, numbers, ., _, - only)." };
  const clean = cleanFiles(files);
  if (!clean.length) return { ok: false, status: 400, error: "No valid project files to publish." };

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "JARVIS-Studio/3.0",
  };

  const userRes = await fetch("https://api.github.com/user", { headers: ghHeaders });
  if (!userRes.ok) return { ok: false, status: userRes.status, error: "Invalid GitHub token or GitHub API unreachable." };
  const user = await userRes.json();
  const owner = user.login;

  // Create repository if it does not already exist
  const checkRepo = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { headers: ghHeaders });
  if (checkRepo.status === 404) {
    const createRes = await fetch("https://api.github.com/user/repos", {
      method: "POST",
      headers: ghHeaders,
      body: JSON.stringify({ name: repo, description: String(description || "Built with JARVIS Creator Studio").slice(0, 200), private: Boolean(isPrivate), auto_init: false }),
    });
    if (!createRes.ok) {
      const err = await createRes.json().catch(() => ({}));
      return { ok: false, status: createRes.status, error: err.message || "Could not create GitHub repository." };
    }
  }

  let published = 0;
  for (const f of clean) {
    const apiPath = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${f.path.split("/").map(encodeURIComponent).join("/")}`;
    let sha;
    const existing = await fetch(apiPath, { headers: ghHeaders });
    if (existing.ok) {
      const exData = await existing.json().catch(() => ({}));
      sha = exData.sha;
    }
    const putRes = await fetch(apiPath, {
      method: "PUT",
      headers: ghHeaders,
      body: JSON.stringify({
        message: `Update ${f.path} via JARVIS Creator Studio`,
        content: Buffer.from(f.content, "utf8").toString("base64"),
        ...(sha ? { sha } : {}),
      }),
    });
    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      return { ok: false, status: putRes.status, error: err.message || `Failed to push ${f.path}` };
    }
    published++;
  }

  return {
    ok: true,
    owner,
    repo,
    filesPublished: published,
    repoUrl: `https://github.com/${owner}/${repo}`,
  };
}

async function vercelDeploy({ token, projectName, files }) {
  if (!token) return { ok: false, status: 400, error: "Vercel token is required (set VERCEL_TOKEN or provide one in Publish settings)." };
  const name = String(projectName || "jarvis-studio-site").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 52) || "jarvis-studio-site";
  const clean = cleanFiles(files);
  if (!clean.length) return { ok: false, status: 400, error: "No valid project files to deploy." };

  const res = await fetch("https://api.vercel.com/v13/deployments", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      files: clean.map((f) => ({ file: f.path, data: f.content })),
      projectSettings: { framework: null },
      target: "production",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, error: data?.error?.message || "Vercel deployment failed." };
  return {
    ok: true,
    deploymentId: data.id,
    projectId: data.projectId || name,
    name,
    url: data.url ? `https://${data.url}` : "",
    readyState: data.readyState || "QUEUED",
    inspectorUrl: data.inspectorUrl || "",
  };
}

async function vercelStatus({ token, deploymentId }) {
  if (!token) return { ok: false, status: 400, error: "Vercel token is required." };
  if (!deploymentId || !/^[a-zA-Z0-9_-]{4,80}$/.test(deploymentId)) return { ok: false, status: 400, error: "Valid deploymentId is required." };
  const h = { Authorization: `Bearer ${token}` };
  const [depRes, evRes] = await Promise.all([
    fetch(`https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}`, { headers: h }),
    fetch(`https://api.vercel.com/v2/deployments/${encodeURIComponent(deploymentId)}/events?limit=30`, { headers: h }).catch(() => null),
  ]);
  const dep = await depRes.json().catch(() => ({}));
  if (!depRes.ok) return { ok: false, status: depRes.status, error: dep?.error?.message || "Could not fetch deployment status." };
  let logs = [];
  if (evRes && evRes.ok) {
    const ev = await evRes.json().catch(() => []);
    logs = (Array.isArray(ev) ? ev : []).map((e) => ({
      time: e.created ? new Date(e.created).toLocaleTimeString() : "",
      type: e.type || "log",
      text: e.payload?.text || e.text || e.type || "",
    })).filter((l) => l.text);
  }
  return {
    ok: true,
    deploymentId: dep.id,
    readyState: dep.readyState || "UNKNOWN",
    url: dep.url ? `https://${dep.url}` : "",
    inspectorUrl: dep.inspectorUrl || "",
    logs,
  };
}

async function vercelDomains({ token, projectId, domain, action }) {
  if (!token) return { ok: false, status: 400, error: "Vercel token is required." };
  const proj = String(projectId || "").trim();
  if (!proj || !/^[a-zA-Z0-9._-]{2,80}$/.test(proj)) return { ok: false, status: 400, error: "Valid Vercel project name or ID is required." };
  const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  if (action === "vercel_domain_list") {
    const r = await fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(proj)}/domains`, { headers: h });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: d?.error?.message || "Could not list domains." };
    return { ok: true, domains: (d.domains || []).map((x) => ({ name: x.name, verified: !!x.verified })) };
  }

  const dom = String(domain || "").trim().toLowerCase();
  if (!DOMAIN_RE.test(dom)) return { ok: false, status: 400, error: "Enter a valid domain name (e.g. app.example.com)." };
  if (action === "vercel_domain_remove") {
    const r = await fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(proj)}/domains/${encodeURIComponent(dom)}`, { method: "DELETE", headers: h });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: d?.error?.message || "Could not remove domain." };
    return { ok: true, removed: dom };
  }

  const r = await fetch(`https://api.vercel.com/v10/projects/${encodeURIComponent(proj)}/domains`, {
    method: "POST",
    headers: h,
    body: JSON.stringify({ name: dom }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, status: r.status, error: d?.error?.message || "Could not add domain." };
  return { ok: true, name: d.name, verified: !!d.verified, verification: d.verification || [] };
}

async function handler(req) {
  const g = guard(req, { methods: "GET, POST, OPTIONS", bucket: "deploy", limit: 20 });
  if (g.response) return g.response;
  const H = g.jsonHeaders;
  const send = (s, o) => new Response(JSON.stringify(o), { status: s, headers: H });

  try {
    if (req.method === "GET") {
      const u = new URL(req.url);
      const action = u.searchParams.get("action") || "";
      const vToken = req.headers.get("x-vercel-token") || process.env.VERCEL_TOKEN?.trim() || "";
      if (action === "vercel_status") {
        const r = await vercelStatus({ token: vToken, deploymentId: u.searchParams.get("id") || "" });
        return send(r.ok ? 200 : r.status || 400, r);
      }
      if (action === "vercel_domain_list") {
        const r = await vercelDomains({ token: vToken, projectId: u.searchParams.get("project") || "", action });
        return send(r.ok ? 200 : r.status || 400, r);
      }
      return send(200, {
        ok: true,
        githubConfigured: Boolean(process.env.GITHUB_TOKEN?.trim()),
        vercelConfigured: Boolean(process.env.VERCEL_TOKEN?.trim()),
      });
    }

    if (req.method !== "POST") return send(405, { error: "Method not allowed" });
    let body;
    try { body = await req.json(); } catch { return send(400, { error: "Invalid JSON body" }); }

    const action = String(body?.action || "").trim();
    const ghToken = String(body?.githubToken || req.headers.get("x-github-token") || process.env.GITHUB_TOKEN || "").trim();
    const vToken = String(body?.vercelToken || req.headers.get("x-vercel-token") || process.env.VERCEL_TOKEN || "").trim();

    if (action === "github_publish") {
      const r = await githubPublish({ token: ghToken, repoName: body.repoName, description: body.description, files: body.files, isPrivate: body.isPrivate });
      return send(r.ok ? 200 : r.status || 400, r);
    }
    if (action === "vercel_deploy") {
      const r = await vercelDeploy({ token: vToken, projectName: body.projectName, files: body.files });
      return send(r.ok ? 200 : r.status || 400, r);
    }
    if (action === "vercel_status") {
      const r = await vercelStatus({ token: vToken, deploymentId: body.deploymentId });
      return send(r.ok ? 200 : r.status || 400, r);
    }
    if (action === "vercel_domain_add" || action === "vercel_domain_remove" || action === "vercel_domain_list") {
      const r = await vercelDomains({ token: vToken, projectId: body.projectId, domain: body.domain, action });
      return send(r.ok ? 200 : r.status || 400, r);
    }
    return send(400, { error: "Unknown deploy action." });
  } catch (err) {
    return send(502, { ok: false, error: err?.message || "Deployment request failed." });
  }
}

export async function GET(r) { return handler(r); }
export async function POST(r) { return handler(r); }
export async function OPTIONS(r) { return handler(r); }
export default adapt(handler);
