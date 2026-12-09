/* JARVIS Mission Control: real, step-by-step web-dev missions with agent hand-offs, approvals and an activity log.
   No fake progress: each step is marked done only after the real operation succeeded and was read back. */
(() => {
  const ORB_END = { SUCCESS: 1800 };
  let M = null, ctl = null, askOk = null;
  const $ = (id) => document.getElementById(id);
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const S = () => window.JarvisStudio;

  function orb(name) {
    try {
      if (typeof state === "undefined" || typeof VOICE_STATES === "undefined" || !VOICE_STATES[name]) return;
      state.voiceState = VOICE_STATES[name]; if (typeof render === "function") render();
      if (ORB_END[name]) setTimeout(() => { if (state.voiceState === VOICE_STATES[name]) { state.voiceState = VOICE_STATES.IDLE; if (typeof render === "function") render(); } }, ORB_END[name]);
    } catch {}
  }
  const log = (t, bad) => { if (M) { M.log.push({ t: Date.now(), x: t, bad: !!bad }); paint(); } };
  function st(i, status, detail = "") {
    const s = M.steps[i]; s.status = status; if (detail) s.detail = detail;
    if (status === "running") s.t0 = Date.now(); if (["done", "failed", "rejected"].includes(status)) s.ms = Date.now() - (s.t0 || Date.now());
    log(`${s.name}: ${status}${detail ? " — " + detail.slice(0, 140) : ""}`, status === "failed"); paint();
  }
  async function callAgent(agent, message, files) {
    const res = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal, body: JSON.stringify({ message, agent, files: files || [] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || "Server error " + res.status);
    return d;
  }
  const approval = (title, body) => new Promise((resolve) => { M.pending = { title, body }; askOk = resolve; paint(); });

  async function run(text) {
    if (M && M.busy) return { ok: false, error: "A mission is already running." };
    ctl = new AbortController();
    M = { title: String(text).slice(0, 70), busy: true, pending: null, log: [], result: "",
      steps: ["Plan", "Generate files", "Review changes", "Apply files", "Open preview"].map((name) => ({ name, status: "pending", detail: "" })) };
    open(); log("Mission started");
    const before = S() && S().getFiles ? S().getFiles() : [];
    try {
      if (!S() || !S().applyFiles) throw new Error("Creator Studio is not available.");
      orb("PROCESSING"); st(0, "running", "Planning"); M.agent = "Planner";
      const plan = await callAgent("ZYRON", `In 3-5 short numbered steps, plan how to do this web task. Task: ${text}`);
      st(0, "done", plan.reply);
      orb("CODING"); st(1, "running", "Generating"); M.agent = "Builder";
      const b = await callAgent("AUREX", text, before);
      if (!b.files || !b.files.length) { st(1, "done", "No file changes were produced"); for (let i = 2; i < 5; i++) st(i, "skipped"); M.result = b.reply || "The model answered without changing any files."; return finish(true, false); }
      st(1, "done", `${b.files.length} file(s) generated via ${b.provider}`);
      (b.checks || []).forEach((c) => log("Check: " + c, true)); if (!(b.checks || []).length) log("Checks passed (JS syntax, JSON, local links)");
      const have = new Map(before.map((f) => [f.path, f.content]));
      const lines = b.files.map((f) => have.has(f.path) ? `~ ${f.path} (modified, ${f.content.split("\n").length} lines)` : `+ ${f.path} (new)`);
      if (b.files.some((f) => have.has(f.path))) {
        M.agent = "You"; st(2, "awaiting", "Approval needed to modify existing files"); orb("PROCESSING");
        if (!(await approval("Approve these file changes?", lines.join("\n")))) { st(2, "rejected", "You rejected the changes"); for (let i = 3; i < 5; i++) st(i, "skipped"); M.result = "Rejected. Nothing was modified."; return finish(true, false); }
        st(2, "done", "Approved: " + lines.join("; "));
      } else st(2, "done", "New files only: " + lines.join("; "));
      orb("EXECUTING"); st(3, "running");
      const n = S().applyFiles(b.files, text), now = new Map(S().getFiles().map((f) => [f.path, f.content]));
      if (n !== b.files.length || !b.files.every((f) => now.get(f.path) === f.content)) throw new Error("File write could not be verified.");
      st(3, "done", `${n} file(s) written and read back`);
      orb("PREVIEWING"); st(4, "running"); S().open(); await wait(400);
      const fr = $("js-prev"); if (!fr || !fr.srcdoc || fr.srcdoc.length < 40) throw new Error("Preview did not load.");
      st(4, "done", "Preview opened");
      M.result = `Done. ${n} file(s) written to Creator Studio and the preview is open. Deployment was not performed and needs your approval.`;
      return finish(true, true);
    } catch (e) {
      const aborted = e.name === "AbortError", i = M.steps.findIndex((s) => s.status === "running" || s.status === "awaiting");
      if (i >= 0) st(i, "failed", aborted ? "Stopped by you" : e.message);
      M.steps.forEach((s) => { if (s.status === "pending") s.status = "skipped"; });
      M.result = aborted ? "Stopped. Your project is unchanged except for steps already marked done." : "Failed: " + e.message;
      return finish(false, false, aborted);
    }
  }
  function finish(ok, success, aborted) {
    M.busy = false; M.pending = null; askOk = null; log(M.result, !ok); orb(ok ? (success ? "SUCCESS" : "IDLE") : aborted ? "IDLE" : "ERROR");
    if (!ok && !aborted) setTimeout(() => orb("IDLE"), 2500);
    if (success) try { if (typeof speakResponse === "function") speakResponse(M.result); } catch {}
    paint(); return { ok, success, result: M.result };
  }
  function stopAll() {
    if (ctl) ctl.abort(); if (askOk) askOk(false);
    try { window.JarvisAgents && window.JarvisAgents.stop && window.JarvisAgents.stop(); } catch {}
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch {}
    try { typeof stopSpeechOnly === "function" && stopSpeechOnly(); typeof stopListeningOnly === "function" && stopListeningOnly(); } catch {}
  }

  const ICON = { pending: "○", running: "◉", awaiting: "⏸", done: "✔", failed: "✖", rejected: "✖", skipped: "–" };
  const COL = { running: "#7fe3ff", awaiting: "#ffd27f", done: "#7fe3a0", failed: "#ff8a8a", rejected: "#ff8a8a" };
  function paint() {
    const el = $("ms-body"); if (!el) return;
    if (!M) { el.innerHTML = "<i style='opacity:.6'>No mission yet. Say: “JARVIS, build a portfolio website.”</i>"; return; }
    el.innerHTML = `<div><b>${esc(M.title)}</b> ${M.busy ? `<span style="color:#7fe3ff">● ${esc(M.agent || "")}</span>` : ""}</div>` +
      M.steps.map((s) => `<div style="margin:6px 0;color:${COL[s.status] || "#8fb4c9"}">${ICON[s.status]} <b>${esc(s.name)}</b>${s.ms ? ` <small>(${(s.ms / 1000).toFixed(1)}s)</small>` : ""}<div style="font-size:11px;opacity:.85;white-space:pre-wrap;color:#cfeaf5">${esc(s.detail || "")}</div></div>`).join("") +
      (M.pending ? `<div style="border:1px solid #ffd27f;border-radius:8px;padding:8px;margin:8px 0"><b>${esc(M.pending.title)}</b><pre style="white-space:pre-wrap;font-size:11px;margin:6px 0">${esc(M.pending.body)}</pre><button id="ms-yes">Approve</button> <button id="ms-no">Reject</button></div>` : "") +
      (M.result ? `<div style="margin:8px 0;padding:8px;border-radius:8px;background:#0a1f36">${esc(M.result)}</div>` : "") +
      `<details><summary>Activity log (${M.log.length})</summary>${M.log.map((l) => `<div style="font-size:11px;color:${l.bad ? "#ff8a8a" : "#8fb4c9"}">${new Date(l.t).toLocaleTimeString()} ${esc(l.x)}</div>`).join("")}</details>`;
    const y = $("ms-yes"), n = $("ms-no"); if (y) y.onclick = () => { const f = askOk; M.pending = null; askOk = null; f && f(true); }; if (n) n.onclick = () => { const f = askOk; M.pending = null; askOk = null; f && f(false); };
  }
  function open() { const a = $("ag-ov"); if (a) a.style.display = "none"; const p = $("ms-ov"); if (p) p.style.display = "flex"; paint(); }

  function build() {
    const p = document.createElement("div"); p.id = "ms-ov";
    p.style.cssText = "display:none;position:fixed;right:10px;bottom:62px;z-index:9400;width:min(430px,calc(100vw - 20px));max-height:68vh;background:rgba(3,8,18,.97);border:1px solid #1d4f7a;border-radius:14px;color:#dff6ff;font:13px Inter,system-ui,sans-serif;padding:10px;flex-direction:column;gap:8px";
    p.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="color:#38bdf8">Mission Control</b><span><button id="ms-stop" style="background:#3a1010;color:#ff9a9a;border:1px solid #7a2a2a;border-radius:6px;cursor:pointer">■ STOP ALL</button> <button id="ms-x" style="background:none;border:0;color:#7fe3ff;cursor:pointer">✕</button></span></div><div id="ms-body" style="overflow:auto"></div>`;
    document.body.appendChild(p);
    window.JarvisMission.toggle = () => { // opened from the menu bar
      const a = document.getElementById("ag-ov"); if (a) a.style.display = "none";
      p.style.display = p.style.display === "flex" ? "none" : "flex"; paint();
    };
    $("ms-x").onclick = () => (p.style.display = "none"); $("ms-stop").onclick = stopAll;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && M && M.busy) stopAll(); });
    paint();
  }
  const BUILD = /\b(build|create|make|generate|design)\b.*\b(website|web site|site|portfolio|landing page|dashboard|store|e-?commerce|web ?app)\b/i;
  const EDIT = /\b(add|change|fix|improve|update|upgrade|make|remove)\b.*\b(page|site|website|navbar|nav bar|footer|form|mobile|responsive|animation|animations|header|homepage|theme|background|dashboard|contact)\b/i;
  window.JarvisMission = {
    run, stopAll, state: () => M, approve: (v) => { const f = askOk; if (M) M.pending = null; askOk = null; f && f(!!v); },
    handleVoice(text) {
      if (window.JarvisStudio) return false; // Creator Studio is the single build controller; Mission Control stays available from its own panel
      const has = S() && S().getFiles && S().getFiles().length > 0;
      if (BUILD.test(text) || (has && EDIT.test(text))) { run(text); return true; }
      return false;
    },
  };
  if (document.body) build(); else document.addEventListener("DOMContentLoaded", build);
})();
