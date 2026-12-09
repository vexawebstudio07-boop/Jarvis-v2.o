/* JARVIS Creator Studio UI v3: terminal-style chat agent + live workspace (Preview / Code / History / Deploy).
   Logic (files, versions, preview doc, ZIP) lives in studio.js; this file is the interface only.
   Every line shown in the terminal reports something that really happened. */
(() => {
  const C = () => window.__studioCore, KEY = "jarvisStudioChatV2";
  let log = [], busy = false, ctl = null, last = "", view = "chat", tab = "preview", dev = "100%", cur = "", pointOn = false, t0 = 0, tick = null, hist = [], hi = -1;
  let framework = "html", promptQueue = [], redoStack = [], pendingImage = null, pendingUrl = "";
  let deployState = { repoUrl: "", vercelUrl: "", deploymentId: "", readyState: "", logs: [], domains: [], busy: false, msg: "" };
  try { log = JSON.parse(localStorage.getItem(KEY) || "[]").slice(-80); } catch {}
  const $ = (id) => document.getElementById(id);
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TYPED = new Set(["tool", "res", "code", "note", "done", "check"]);
  let q = [], pos = 0, typer = null, onDrain = null;
  const typingOff = () => { try { return localStorage.getItem("jarvisStudioTypingV1") === "off"; } catch { return false; } };
  const noAnim = () => !$("cs-log") || typingOff() || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion:reduce)").matches);
  const add = (k, x) => {
    if (!q.length) log = log.slice(-120);
    log.push({ k, x: String(x) }); try { localStorage.setItem(KEY, JSON.stringify(log.slice(-80))); } catch {}
    if (TYPED.has(k) && !noAnim()) { q.push(log.length - 1); if (!typer) typer = setInterval(step, 16); }
    paintLog();
  };
  function drain() { clearInterval(typer); typer = null; q = []; pos = 0; const f = onDrain; onDrain = null; paintLog(); if (f) f(); }
  function step() {
    if (!q.length) return drain();
    const e = log[q[0]]; if (!e) { q.shift(); pos = 0; return; }
    pos += (e.k === "code" ? 9 : 3) * (q.length > 40 ? 4 : 1);
    if (pos >= e.x.length) { q.shift(); pos = 0; if (!q.length) return drain(); }
    paintLog();
  }
  const skip = () => { if (q.length) drain(); };
  function autoType(text) {
    const inp = $("cs-input"); if (!inp || noAnim()) return send(text);
    inp.value = ""; let i = 0; const n = Math.max(2, Math.ceil(text.length / 70));
    const iv = setInterval(() => { i += n; inp.value = text.slice(0, i); if (i >= text.length) { clearInterval(iv); setTimeout(() => { inp.value = ""; send(text); }, 250); } }, 18);
  }
  const files = () => C().P().files;
  const lines = (s) => String(s).split("\n").length;
  const CMDS = {
    "/help": "show commands",
    "/files": "list project files",
    "/open": "<file> open in Code",
    "/newfile": "<name> create a file",
    "/new": "start a new project (undoable)",
    "/undo": "restore the previous version",
    "/redo": "redo an undone version",
    "/history": "list versions",
    "/restore": "<n> restore version n",
    "/diff": "[n] compare version n with now",
    "/queue": "<prompt> add prompt to queue",
    "/url": "<https://...> convert URL to website",
    "/framework": "html | react | vue | nextjs",
    "/export": "download ZIP",
    "/import": "import ZIP or files",
    "/device": "desktop | tablet | mobile",
    "/point": "click an element to edit it",
    "/retry": "repeat the last prompt",
    "/clear": "clear this terminal",
    "/stop": "cancel generation",
    "/typing": "on | off  (live typing animation)",
  };

  function lineDiff(a, b) { const A = String(a).split("\n"), B = String(b).split("\n"), sa = new Set(A), sb = new Set(B); return { add: B.filter((x) => !sa.has(x)).length, del: A.filter((x) => !sb.has(x)).length }; }
  function localChecks(map) {
    const out = [], names = new Set(Object.keys(map));
    for (const [n, c] of Object.entries(map)) {
      if (n.endsWith(".js")) { try { new Function(c); } catch (e) { out.push(`${n}: JavaScript syntax error: ${e.message}`); } }
      if (n.endsWith(".json")) { try { JSON.parse(c); } catch { out.push(`${n}: invalid JSON`); } }
      if (n.endsWith(".html")) for (const m of c.matchAll(/(?:href|src)=["']([^"'#?:]+\.(?:html|css|js))["']/gi)) if (!names.has(m[1])) out.push(`${n}: links to ${m[1]} which does not exist`);
    }
    return out;
  }

  // Lightweight zero-dependency syntax highlighter
  function highlightCode(code, filename) {
    const ext = (String(filename || "").split(".").pop() || "").toLowerCase();
    let html = esc(code);
    if (ext === "json") {
      html = html.replace(/(&quot;[^&]*?&quot;)(\s*:)?/g, (m, s, col) => col ? `<span class="hl-key">${s}</span>${col}` : `<span class="hl-str">${s}</span>`);
      html = html.replace(/\b(true|false|null|\d+(?:\.\d+)?)\b/g, `<span class="hl-num">$1</span>`);
      return html;
    }
    if (ext === "html" || ext === "svg" || ext === "vue") {
      html = html.replace(/(&lt;!--[\s\S]*?--&gt;)/g, `<span class="hl-com">$1</span>`);
      html = html.replace(/(&lt;\/?[a-zA-Z0-9-]+)/g, `<span class="hl-tag">$1</span>`);
      html = html.replace(/([a-zA-Z-:]+)=(&quot;[^&]*?&quot;)/g, `<span class="hl-attr">$1</span>=<span class="hl-str">$2</span>`);
      return html;
    }
    if (ext === "css") {
      html = html.replace(/(\/\*[\s\S]*?\*\/)/g, `<span class="hl-com">$1</span>`);
      html = html.replace(/([a-zA-Z-]+)(\s*:)/g, `<span class="hl-attr">$1</span>$2`);
      html = html.replace(/(#[0-9a-fA-F]{3,8}|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms)?\b)/g, `<span class="hl-num">$1</span>`);
      return html;
    }
    // JS / JSX / TS / TSX / MJS
    html = html.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, `<span class="hl-com">$1</span>`);
    html = html.replace(/(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;|`[^`]*?`)/g, `<span class="hl-str">$1</span>`);
    html = html.replace(/\b(const|let|var|function|return|if|else|for|while|import|export|from|default|async|await|try|catch|class|new|true|false|null|undefined)\b/g, `<span class="hl-kw">$1</span>`);
    html = html.replace(/\b(\d+(?:\.\d+)?)\b/g, `<span class="hl-num">$1</span>`);
    return html;
  }

  function updateQueueUI() {
    const el = $("cs-qpill");
    if (el) {
      el.style.display = promptQueue.length ? "inline-flex" : "none";
      el.textContent = `Queue (${promptQueue.length})`;
    }
  }

  async function generate(prompt, opts = {}) {
    if (busy) return add("err", "Already working. Press Esc or use /stop to cancel.");
    last = prompt; busy = true; ctl = new AbortController(); t0 = Date.now(); add("u", prompt); setBusy();
    const before = { ...files() };
    const imgToSend = opts.image || pendingImage;
    const urlToSend = opts.sourceUrl || pendingUrl;
    const fwToUse = opts.framework || framework;
    pendingImage = null; pendingUrl = "";
    try {
      add("tool", "Request(/api/studio)");
      add("res", `${Object.keys(before).length} existing file(s) sent as context${imgToSend ? " + screenshot" : ""}${urlToSend ? " + URL" : ""}`);
      const payload = {
        prompt,
        framework: fwToUse,
        files: Object.entries(before).map(([path, content]) => ({ path, content })),
      };
      if (imgToSend) payload.image = imgToSend;
      if (urlToSend) payload.sourceUrl = urlToSend;

      const res = await fetch("/api/studio", { method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal, body: JSON.stringify(payload) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Server error ${res.status}`);
      add("res", `${d.files.length} file(s) received from ${d.provider}${d.model ? " (" + d.model + ")" : ""} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (d.note) add("note", d.note);
      const P = C().P(); if (Object.keys(before).length) C().snap("Before: " + prompt.slice(0, 40));
      redoStack = [];
      for (const f of d.files) {
        const old = before[f.path]; P.files[f.path] = f.content;
        add("tool", `Write(${f.path})`);
        if (old == null) add("res", `new file · ${lines(f.content)} lines`); else { const df = lineDiff(old, f.content); add("res", `modified · +${df.add} −${df.del} lines`); }
        const ls = f.content.split("\n"); ls.slice(0, 12).forEach((l, i) => add("code", `${String(i + 1).padStart(3)}  ${l.slice(0, 110)}`)); if (ls.length > 12) add("code", `     … +${ls.length - 12} more lines`);
      }
      C().snap(prompt.slice(0, 50)); cur = cur && files()[cur] != null ? cur : (d.files[0]?.path || "");
      add("tool", "Check(project)"); const probs = localChecks(files()); probs.forEach((x) => add("check", `⚠ ${x}`)); if (!probs.length) add("check", "✓ JS syntax, JSON and local links: OK");
      add("tool", "Preview"); add("res", `${Object.keys(files()).filter((n) => n.endsWith(".html")).length} page(s) ready`);
      add("done", `Done. ${d.files.length} file(s) written. /undo reverts.`);
      onDrain = () => { view = "preview"; renderAll(); }; if (!q.length) { const f = onDrain; onDrain = null; f(); }
    } catch (e) { add(e.name === "AbortError" ? "sys" : "err", e.name === "AbortError" ? "Stopped. Project unchanged." : `${e.message}. Project unchanged. Type /retry to try again.`); }
    finally {
      busy = false; ctl = null; setBusy();
      if (promptQueue.length) {
        const nextItem = promptQueue.shift();
        updateQueueUI();
        setTimeout(() => generate(nextItem.prompt, nextItem.opts), 120);
      }
    }
  }

  function snapNow(label) { const P = C().P(), v = P.versions[P.versions.length - 1]; if (!v || JSON.stringify(v.files) !== JSON.stringify(P.files)) C().snap(label); }
  function restore(i, label) { const P = C().P(), v = P.versions[i]; if (!v) return add("err", "No such version."); snapNow("Before " + label); P.files = { ...v.files }; C().save(); renderAll(); add("done", `Restored version ${i + 1} (${v.label}). Current state was saved first.`); }

  function command(raw) {
    const [c, ...r] = raw.trim().split(/\s+/), arg = r.join(" "), P = C().P(); add("u", raw);
    if (c === "/help") return Object.entries(CMDS).forEach(([k, v]) => add("sys", `${k.padEnd(11)} ${v}`));
    if (c === "/files") return add("sys", Object.keys(files()).map((n) => `${n} (${lines(files()[n])} lines)`).join("\n") || "No files yet. Describe a website to start.");
    if (c === "/open") { if (files()[arg] == null) return add("err", `No file "${arg}". Try /files.`); cur = arg; tab = "code"; view = "code"; return renderAll(); }
    if (c === "/newfile") { if (!/^[\w\-./]+\.(html|css|js|jsx|ts|tsx|vue|mjs|json|svg|txt|md)$/i.test(arg) || arg.includes("..") || arg.startsWith("/")) return add("err", "Use a name like about.html, style.css or app.js."); snapNow("Before new file"); P.files[arg] = ""; cur = arg; tab = "code"; view = "code"; C().snap("New file " + arg); C().save(); renderAll(); return add("done", `Created ${arg}.`); }
    if (c === "/new") { snapNow("Before new project"); P.files = {}; cur = ""; C().save(); renderAll(); return add("done", "New project started. /undo brings the old one back."); }
    if (c === "/undo") { for (let i = P.versions.length - 1; i >= 0; i--) if (JSON.stringify(P.versions[i].files) !== JSON.stringify(P.files)) { redoStack.push({ ...P.files }); return restore(i, "undo"); } return add("sys", "Nothing to undo."); }
    if (c === "/redo") { if (!redoStack.length) return add("sys", "Nothing to redo."); const nextFiles = redoStack.pop(); snapNow("Before redo"); P.files = nextFiles; C().save(); renderAll(); return add("done", "Redid last undone state."); }
    if (c === "/history") return add("sys", P.versions.map((v, i) => `${i + 1}. ${new Date(v.t).toLocaleTimeString()} ${v.label}`).join("\n") || "No versions yet.");
    if (c === "/restore") return restore(Number(arg) - 1, "restore");
    if (c === "/diff") { const v = P.versions[(arg ? Number(arg) : P.versions.length - 1 || 1) - 1]; if (!v) return add("err", "No such version."); const rows = []; for (const n of new Set([...Object.keys(v.files), ...Object.keys(P.files)])) { if (v.files[n] === P.files[n]) continue; rows.push(v.files[n] == null ? `+ ${n} (new)` : P.files[n] == null ? `- ${n} (deleted)` : `~ ${n} (+${lineDiff(v.files[n], P.files[n]).add} -${lineDiff(v.files[n], P.files[n]).del})`); } return add("sys", rows.join("\n") || "No differences."); }
    if (c === "/queue") { if (!arg) return add("sys", promptQueue.length ? promptQueue.map((x, i) => `${i + 1}. ${x.prompt}`).join("\n") : "Prompt queue is empty. Use /queue <prompt>."); if (!busy) return generate(arg); promptQueue.push({ prompt: arg, opts: {} }); updateQueueUI(); return add("sys", `Queued (#${promptQueue.length}): ${arg}`); }
    if (c === "/url") { if (!arg) return add("err", "Usage: /url https://example.com"); return generate(`Convert this webpage into a modern responsive website`, { sourceUrl: arg }); }
    if (c === "/framework") { const fw = arg.toLowerCase(); if (!["html", "react", "vue", "nextjs"].includes(fw)) return add("err", "Use /framework html, react, vue, or nextjs."); framework = fw; const sel = $("cs-fw"); if (sel) sel.value = fw; return add("done", `Framework set to ${fw.toUpperCase()}.`); }
    if (c === "/export") { if (!Object.keys(files()).length) return add("err", "Nothing to export yet."); const a = document.createElement("a"); a.href = URL.createObjectURL(C().zip(files())); a.download = "jarvis-website.zip"; a.click(); return add("done", "ZIP downloaded."); }
    if (c === "/import") { $("cs-file").click(); return add("sys", "Choose a ZIP or files."); }
    if (c === "/device") { const m = { desktop: "100%", tablet: "768px", mobile: "390px" }[arg]; if (!m) return add("err", "Use /device desktop, tablet or mobile."); dev = m; tab = "preview"; view = "preview"; renderAll(); return add("done", `Preview width: ${arg}.`); }
    if (c === "/point") return togglePoint();
    if (c === "/retry") return last ? (log.pop(), generate(last)) : add("err", "Nothing to retry.");
    if (c === "/typing") { if (arg !== "on" && arg !== "off") return add("err", "Use /typing on or /typing off."); try { arg === "off" ? localStorage.setItem("jarvisStudioTypingV1", "off") : localStorage.removeItem("jarvisStudioTypingV1"); } catch {} if (arg === "off") skip(); return add("sys", `Live typing ${arg}.`); }
    if (c === "/clear") { skip(); log = []; try { localStorage.removeItem(KEY); } catch {} return paintLog(); }
    if (c === "/stop") { promptQueue = []; updateQueueUI(); return ctl ? ctl.abort() : add("sys", "Nothing is running."); }
    add("err", `Unknown command ${c}. Type /help.`);
  }
  function send(text) { text = String(text || "").trim(); if (!text) return; if (hist[0] !== text) hist.unshift(text); hi = -1; text.startsWith("/") ? command(text) : generate(text); }
  function togglePoint() { pointOn = !pointOn; try { $("js-prev").contentWindow.postMessage({ jarvisPoint: pointOn }, "*"); } catch {} const b = $("cs-pt"); if (b) b.classList.toggle("on", pointOn); view = "preview"; tab = "preview"; renderAll(); add("sys", pointOn ? "Point mode: click an element in the preview." : "Point mode off."); }

  function setBusy() {
    clearInterval(tick); const s = $("js-status"), st = $("cs-stop"); if (st) st.style.display = busy ? "" : "none";
    if (busy) { const f = () => { if (s) s.textContent = `● generating… ${Math.floor((Date.now() - t0) / 1000)}s`; paintLog(); try { typeof state !== "undefined" && VOICE_STATES && (state.voiceState = VOICE_STATES.CODING, typeof render === "function" && render()); } catch {} }; f(); tick = setInterval(f, 1000); }
    else { if (s) s.textContent = "ready"; try { if (typeof state !== "undefined" && state.voiceState === VOICE_STATES.CODING) { state.voiceState = VOICE_STATES.IDLE; render(); } } catch {} }
    paintLog();
  }

  const TAG = { u: ">", tool: "●", res: "⎿", code: "", done: "✔", err: "✗", note: "※", sys: "·", check: "" };
  function paintLog() {
    const el = $("cs-log"); if (!el) return;
    const empty = !log.length ? `<div class="cs-hero"><h2>What are we building?</h2><p>Describe a site, upload a screenshot, or convert a URL.</p></div><div class="cs-sug">${["a premium restaurant website with menu, gallery and contact page", "a dark portfolio site with projects and an about page", "a SaaS landing page with pricing and interactive FAQ"].map((x) => `<button data-s="${esc("Create " + x)}">${esc(x)}</button>`).join("")}</div><div class="k-sys cs-l"><span class="cs-t">·</span><span>Type /help for commands. Esc stops or skips typing.</span></div>` : "";
    const hidden = new Set(q.slice(1));
    el.innerHTML = empty + log.map((l, i) => hidden.has(i) ? "" : `<div class="cs-l k-${l.k}"><span class="cs-t">${TAG[l.k] ?? ""}</span><span>${esc(i === q[0] ? l.x.slice(0, pos) : l.x)}${i === q[0] ? '<i class="cs-cur"></i>' : ""}</span></div>`).join("")
      + (busy ? `<div class="cs-l k-spin"><span class="cs-t">✻</span><span>Waiting for the AI… (${Math.floor((Date.now() - t0) / 1000)}s · Esc to stop)</span></div>` : "");
    const tm = $("cs-term"); if (tm) { tm.textContent = log.slice(-12).map((l) => ((TAG[l.k] ?? "") + " " + String(l.x).split("\n")[0].slice(0, 180)).trim()).join("\n"); tm.scrollTop = tm.scrollHeight; }
    el.scrollTop = el.scrollHeight;
  }

  function paintEditorHighlight() {
    const ed = $("cs-ed"), hl = $("cs-hl"), ln = $("cs-ln");
    if (!ed || !hl || !ln) return;
    const val = ed.value;
    hl.innerHTML = highlightCode(val, cur) + "\n";
    const count = val.split("\n").length;
    ln.textContent = Array.from({ length: count }, (_, i) => i + 1).join("\n");
  }

  function renderDeployPane() {
    const box = $("cs-dp");
    if (!box) return;
    const st = deployState;
    const logsHtml = st.logs.length
      ? st.logs.map((l) => `<div><span style="opacity:.6">${esc(l.time)}</span> [${esc(l.type)}] ${esc(l.text)}</div>`).join("")
      : "<span style='opacity:.6'>No deployment logs yet.</span>";
    const domHtml = st.domains.length
      ? st.domains.map((d) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid #12395a"><span>${esc(d.name)} <small style="color:${d.verified ? "#7fe3a0" : "#ffd27f"}">${d.verified ? "Verified" : "Pending DNS"}</small></span><button data-del-dom="${esc(d.name)}">Remove</button></div>`).join("")
      : "<div style='opacity:.6'>No custom domains loaded.</div>";

    box.innerHTML = `
      <div class="dp-card">
        <b>1. Publish to GitHub</b>
        <div class="dp-row">
          <input id="dp-gh-repo" placeholder="repository-name" value="jarvis-studio-site">
          <label style="display:flex;align-items:center;gap:4px"><input id="dp-gh-priv" type="checkbox"> Private</label>
        </div>
        <input id="dp-gh-tok" type="password" placeholder="GitHub Token (optional if GITHUB_TOKEN set on server)">
        <button id="dp-gh-btn" ${st.busy ? "disabled" : ""}>Publish to GitHub</button>
        ${st.repoUrl ? `<div class="dp-ok">Published: <a href="${esc(st.repoUrl)}" target="_blank" rel="noopener">${esc(st.repoUrl)}</a></div>` : ""}
      </div>
      <div class="dp-card">
        <b>2. Deploy to Vercel</b>
        <div class="dp-row">
          <input id="dp-vc-proj" placeholder="vercel-project-name" value="jarvis-studio-site">
          <button id="dp-vc-btn" ${st.busy ? "disabled" : ""}>Deploy Live</button>
          ${st.deploymentId ? `<button id="dp-vc-ref">Refresh Logs</button>` : ""}
        </div>
        <input id="dp-vc-tok" type="password" placeholder="Vercel Token (optional if VERCEL_TOKEN set on server)">
        ${st.vercelUrl ? `<div class="dp-ok">Status: <b>${esc(st.readyState)}</b> · <a href="${esc(st.vercelUrl)}" target="_blank" rel="noopener">${esc(st.vercelUrl)}</a></div>` : ""}
        <div class="dp-logs">${logsHtml}</div>
      </div>
      <div class="dp-card">
        <b>3. Custom Domain Management</b>
        <div class="dp-row">
          <input id="dp-dom-in" placeholder="app.yourdomain.com">
          <button id="dp-dom-add">Add Domain</button>
          <button id="dp-dom-list">List</button>
        </div>
        <div style="margin-top:6px">${domHtml}</div>
      </div>
      ${st.msg ? `<div style="padding:6px;color:#ffd27f">${esc(st.msg)}</div>` : ""}
    `;

    $("dp-gh-btn").onclick = async () => {
      st.busy = true; st.msg = "Publishing to GitHub…"; renderDeployPane();
      try {
        const res = await fetch("/api/deploy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "github_publish",
            repoName: $("dp-gh-repo").value,
            isPrivate: $("dp-gh-priv").checked,
            githubToken: $("dp-gh-tok").value.trim(),
            files: window.JarvisStudio.getFiles(),
          }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "GitHub publish failed");
        st.repoUrl = d.repoUrl; st.msg = `Published ${d.filesPublished} files to ${d.owner}/${d.repo}.`;
        add("done", `GitHub published: ${d.repoUrl}`);
      } catch (e) { st.msg = e.message; add("err", e.message); }
      finally { st.busy = false; renderDeployPane(); }
    };

    $("dp-vc-btn").onclick = async () => {
      st.busy = true; st.msg = "Deploying to Vercel…"; renderDeployPane();
      try {
        const res = await fetch("/api/deploy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "vercel_deploy",
            projectName: $("dp-vc-proj").value,
            vercelToken: $("dp-vc-tok").value.trim(),
            files: window.JarvisStudio.getFiles(),
          }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Vercel deploy failed");
        st.deploymentId = d.deploymentId; st.vercelUrl = d.url; st.readyState = d.readyState;
        st.msg = `Deployment queued (${d.readyState}).`;
        add("done", `Vercel deploy started: ${d.url}`);
      } catch (e) { st.msg = e.message; add("err", e.message); }
      finally { st.busy = false; renderDeployPane(); }
    };

    const refBtn = $("dp-vc-ref");
    if (refBtn) refBtn.onclick = async () => {
      try {
        const res = await fetch("/api/deploy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "vercel_status", deploymentId: st.deploymentId, vercelToken: $("dp-vc-tok").value.trim() }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Status check failed");
        st.readyState = d.readyState; st.vercelUrl = d.url || st.vercelUrl; st.logs = d.logs || [];
        st.msg = `Deployment state: ${d.readyState}`;
      } catch (e) { st.msg = e.message; }
      renderDeployPane();
    };

    $("dp-dom-add").onclick = async () => {
      try {
        const res = await fetch("/api/deploy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "vercel_domain_add", projectId: $("dp-vc-proj").value, domain: $("dp-dom-in").value, vercelToken: $("dp-vc-tok").value.trim() }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to add domain");
        st.domains.push({ name: d.name, verified: d.verified }); st.msg = `Added domain ${d.name}`;
      } catch (e) { st.msg = e.message; }
      renderDeployPane();
    };

    $("dp-dom-list").onclick = async () => {
      try {
        const res = await fetch("/api/deploy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "vercel_domain_list", projectId: $("dp-vc-proj").value, vercelToken: $("dp-vc-tok").value.trim() }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to list domains");
        st.domains = d.domains || []; st.msg = `Loaded ${st.domains.length} domain(s).`;
      } catch (e) { st.msg = e.message; }
      renderDeployPane();
    };

    box.querySelectorAll("[data-del-dom]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          const dom = btn.getAttribute("data-del-dom");
          const res = await fetch("/api/deploy", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "vercel_domain_remove", projectId: $("dp-vc-proj").value, domain: dom, vercelToken: $("dp-vc-tok").value.trim() }),
          });
          const d = await res.json();
          if (!res.ok) throw new Error(d.error || "Remove failed");
          st.domains = st.domains.filter((x) => x.name !== dom); st.msg = `Removed ${dom}`;
        } catch (e) { st.msg = e.message; }
        renderDeployPane();
      };
    });
  }

  function renderAll() {
    const root = $("js-ov"); if (!root) return;
    const P = C().P(), names = Object.keys(P.files), pages = names.filter((n) => n.endsWith(".html"));
    if (!P.files[P.page]) P.page = pages[0] || "index.html";
    root.dataset.view = view; root.dataset.tab = tab;
    root.querySelectorAll("[data-v]").forEach((b) => b.classList.toggle("on", b.dataset.v === view));
    root.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    $("cs-pages").innerHTML = pages.map((p) => `<option ${p === P.page ? "selected" : ""}>${esc(p)}</option>`).join("") || "<option>no pages</option>";
    const fr = $("js-prev"); fr.style.width = dev; if (!q.length) { const d = C().doc(P.page); if (fr.srcdoc !== d) fr.srcdoc = d; }
    $("cs-files").innerHTML = names.map((n) => `<button data-f="${esc(n)}" class="${n === cur ? "on" : ""}">${esc(n)}<i data-d="${esc(n)}" title="Delete (undoable)">✕</i></button>`).join("") || "<small>No files yet</small>";
    if (cur && P.files[cur] == null) cur = "";
    if (!cur) { const ks = Object.keys(P.files); cur = ks.includes("index.html") ? "index.html" : (ks[0] || ""); } // open the main file automatically
    $("cs-ed").value = cur ? P.files[cur] : ""; $("cs-ed").disabled = !cur; $("cs-cur").textContent = cur || "Select a file";
    paintEditorHighlight();
    $("cs-ver").innerHTML = P.versions.map((v, i) => `<div><span>${i + 1}. ${esc(v.label)}</span><button data-c="${i}">Diff</button><button data-r="${i}">Restore</button></div>`).reverse().join("") || "<small>No versions yet</small>";
    if (tab === "deploy") renderDeployPane();
    updateQueueUI();
    C().save();
  }

  const CSS = `#js-ov{--bg:#070d14;--sf:#0c141d;--rs:#121c28;--ln:rgba(255,255,255,.07);--tx:#d8e4ee;--mt:#7e93a6;--cy:#4cc9f0;--cy2:#0e3a52;display:none;position:fixed;inset:0;z-index:9500;background:var(--bg);color:var(--tx);font:14px/1.5 ui-sans-serif,system-ui,'Segoe UI',Roboto,sans-serif;flex-direction:column}
  #js-ov *{box-sizing:border-box}#js-ov button,#js-ov select,#js-ov summary{background:transparent;color:var(--mt);border:0;border-radius:8px;padding:6px 10px;cursor:pointer;font:inherit;transition:background .15s,color .15s}#js-ov button:hover,#js-ov summary:hover,#js-ov select:hover{background:var(--rs);color:var(--tx)}#js-ov button.on{background:var(--cy2);color:var(--cy)}#js-ov button:disabled{opacity:.45;cursor:default}#js-ov :focus-visible{outline:2px solid var(--cy);outline-offset:1px}
  #js-ov select{background:var(--rs);color:var(--tx);padding:6px 8px}
  .cs-top{display:flex;gap:6px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--ln)}.cs-top b{color:var(--tx);font-weight:600;font-size:15px;white-space:nowrap}.cs-top .sp{flex:1}#js-status{color:var(--mt);font-size:12px;display:inline-flex;align-items:center;gap:6px}#js-status::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--cy)}
  #cs-qpill{background:var(--cy2);color:var(--cy);padding:2px 9px;border-radius:999px;font-size:12px}
  .cs-more{position:relative}.cs-more summary{list-style:none}.cs-more summary::-webkit-details-marker{display:none}.cs-more>div{position:absolute;right:0;top:calc(100% + 6px);z-index:5;min-width:170px;background:var(--rs);border:1px solid var(--ln);border-radius:12px;padding:6px;display:flex;flex-direction:column;box-shadow:0 12px 32px rgba(0,0,0,.45)}.cs-more>div button{text-align:left;color:var(--tx)}
  #cs-stop{color:#ff8f8f!important}#cs-x{color:var(--tx)}
  .cs-main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(340px,40%) 1fr}.cs-chat{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--ln)}
  #cs-log{flex:1;overflow:auto;padding:16px 18px;font:13px/1.65 ui-monospace,'JetBrains Mono',Menlo,monospace}.cs-l{display:flex;gap:10px;white-space:pre-wrap;word-break:break-word}.cs-t{flex:none;min-width:16px;color:var(--mt)}
  .cs-hero{padding:28px 0 10px;font-family:ui-sans-serif,system-ui,'Segoe UI',Roboto,sans-serif}.cs-hero h2{margin:0 0 6px;font-size:24px;font-weight:650;letter-spacing:-.01em;color:#fff}.cs-hero p{margin:0;color:var(--mt)}
  .cs-sug{display:flex;flex-direction:column;margin:14px 0 18px;font-family:ui-sans-serif,system-ui,'Segoe UI',Roboto,sans-serif}.cs-sug button{text-align:left;padding:10px 4px!important;border-radius:0!important;border-top:1px solid var(--ln)!important;color:var(--tx)!important}.cs-sug button:hover{color:var(--cy)!important;background:transparent!important}
  .k-tool{color:#fff;font-weight:600;margin-top:8px}.k-tool .cs-t{color:#7fe3a0}.k-res{color:#9fb6c6}.k-res .cs-t{padding-left:10px}.k-code{color:var(--mt);font-size:12px;padding-left:26px}.k-spin{color:var(--cy)}.cs-cur{display:inline-block;width:7px;height:14px;background:var(--cy);margin-left:1px;vertical-align:-2px;animation:cs-bl 1s steps(1) infinite}@keyframes cs-bl{50%{opacity:0}}
  .k-u{color:#fff;margin-top:12px}.k-u .cs-t{color:var(--cy)}.k-write{color:#7fe3a0}.k-check{color:#ffd27f}.k-err{color:#ff8a8a}.k-done{color:#7fe3a0}.k-note{color:#9fb6c6}.k-sys{color:var(--mt)}
  .cs-in{padding:12px 14px 14px;position:relative}#cs-hint{position:absolute;left:14px;right:14px;bottom:100%;background:var(--rs);border:1px solid var(--ln);border-radius:12px;padding:4px;display:none;max-height:200px;overflow:auto;box-shadow:0 12px 32px rgba(0,0,0,.45)}#cs-hint div{padding:6px 10px;border-radius:8px;cursor:pointer;color:var(--mt)}#cs-hint div b{color:var(--tx)}#cs-hint div:hover{background:var(--cy2)}
  .cs-row{display:flex;gap:6px;align-items:flex-end;background:var(--sf);border:1px solid var(--ln);border-radius:14px;padding:6px}.cs-row:focus-within{border-color:rgba(76,201,240,.5)}.cs-row span{display:none}
  #cs-input{flex:1;background:transparent;color:#fff;border:0;padding:8px 8px;font:inherit;resize:none;min-height:38px;max-height:120px}#cs-input:focus{outline:0}
  #js-ov #cs-send{background:var(--cy);color:#04141c;font-weight:600;padding:8px 16px}#js-ov #cs-send:hover{background:#7ad9f6;color:#04141c}
  .cs-work{display:flex;flex-direction:column;min-height:0}.cs-tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid var(--ln);flex-wrap:nowrap;overflow-x:auto;align-items:center;white-space:nowrap}.cs-tabs>*{flex:none}
  .cs-tabs>button[data-tab]{border-radius:0;padding:12px 12px;border-bottom:2px solid transparent;background:transparent}.cs-tabs>button[data-tab].on{background:transparent;color:var(--tx);border-bottom-color:var(--cy)}
  .cs-tabs .dt{display:inline-flex;background:var(--sf);border-radius:9px;padding:2px;margin:0 6px}.cs-tabs .dt button{padding:4px 10px;font-size:12px}
  .cs-pane{flex:1;min-height:0;display:none;padding:14px}#js-ov[data-tab=preview] #cs-pv,#js-ov[data-tab=code] #cs-cd,#js-ov[data-tab=history] #cs-hs,#js-ov[data-tab=deploy] #cs-dp{display:flex}#cs-pv{flex-direction:column;align-items:center;background:var(--sf)}
  #js-prev{height:100%;max-width:100%;border:0;background:#fff;border-radius:10px;min-height:240px}#cs-cd{gap:14px}#cs-files{width:180px;display:flex;flex-direction:column;gap:2px;overflow:auto}#cs-files button{text-align:left;display:flex;justify-content:space-between;color:var(--mt)}#cs-files button.on{background:var(--cy2);color:var(--cy)}#cs-files i{font-style:normal;opacity:.5}#cs-files i:hover{opacity:1;color:#ff8f8f}#cs-files small{color:var(--mt)}
  #cs-edw{flex:1;display:flex;flex-direction:column;gap:8px;min-width:0}#cs-cur{font-weight:500;color:var(--tx)}
  .cs-edbox{position:relative;flex:1;display:flex;background:var(--sf);border-radius:12px;overflow:hidden;min-height:200px}
  #cs-ln{width:42px;padding:10px 6px;text-align:right;color:#4b6073;font:12px/1.5 ui-monospace,Menlo,monospace;user-select:none;overflow:hidden;white-space:pre}
  .cs-edstack{position:relative;flex:1;overflow:hidden}
  #cs-hl,#cs-ed{position:absolute;inset:0;margin:0;padding:10px;font:12px/1.5 ui-monospace,'JetBrains Mono',Menlo,monospace;tab-size:2;white-space:pre;overflow:auto;border:0;width:100%;height:100%}
  #cs-hl{pointer-events:none;color:#d9e6f0}.hl-kw{color:#ff79c6}.hl-str{color:#a5f3fc}.hl-num{color:#facc15}.hl-com{color:#5f7587;font-style:italic}.hl-tag{color:#4cc9f0}.hl-attr{color:#7fe3a0}.hl-key{color:#93c5fd}
  #cs-ed{background:transparent;color:transparent;caret-color:var(--cy);resize:none;outline:none}
  #cs-hs,#cs-dp{flex-direction:column;gap:0;overflow:auto}#cs-hs div{display:flex;gap:6px;align-items:center;padding:8px 0;border-bottom:1px solid var(--ln)}#cs-hs span{flex:1}#cs-hs small{color:var(--mt)}.cs-nav{display:none}
  .dp-card{padding:18px 0;border-bottom:1px solid var(--ln);display:flex;flex-direction:column;gap:10px;max-width:640px}.dp-card:last-of-type{border-bottom:0}.dp-card>b{font-weight:600;color:#fff}
  .dp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  #js-ov .dp-card button{background:var(--rs);color:var(--tx)}#js-ov .dp-card button:hover{background:var(--cy2);color:var(--cy)}
  .dp-card input[type=text],.dp-card input[type=password],.dp-card input:not([type]){flex:1;min-width:140px;background:var(--sf);color:#fff;border:1px solid var(--ln);border-radius:9px;padding:8px 10px;font:inherit}.dp-card input:focus{outline:0;border-color:rgba(76,201,240,.5)}
  .dp-ok a{color:#7fe3a0;text-decoration:underline}.dp-logs{max-height:120px;overflow:auto;background:var(--sf);border-radius:9px;padding:8px 10px;font:11px/1.5 ui-monospace,Menlo,monospace}
  @media(prefers-reduced-motion:reduce){#js-ov *{transition:none!important;animation:none!important}}
  @media(max-width:820px){.cs-main{grid-template-columns:1fr}.cs-chat,.cs-work{display:none}#js-ov[data-view=chat] .cs-chat{display:flex;border:0}#js-ov:not([data-view=chat]) .cs-work{display:flex}.cs-nav{display:flex;border-top:1px solid var(--ln);padding-bottom:env(safe-area-inset-bottom,0px)}.cs-nav button{flex:1;border-radius:0;padding:14px 4px}.cs-nav button.on{background:transparent;color:var(--cy)}.cs-tabs{display:none}#cs-files{width:110px}.cs-top{padding-top:calc(10px + env(safe-area-inset-top,0px));gap:2px}#js-status{max-width:70px;overflow:hidden;white-space:nowrap}#cs-fw{max-width:92px}}
  #cs-term-wrap{display:none;flex-direction:column;min-height:0;border-top:1px solid var(--ln);background:var(--sf)}.cs-th{padding:8px 14px;color:var(--mt);font-size:12px;font-weight:600}#cs-term{flex:1;margin:0;padding:0 14px 10px;overflow:auto;font:12px/1.55 ui-monospace,'JetBrains Mono',Menlo,monospace;color:#9fb6c6;white-space:pre-wrap}
  .cs-ch{padding:12px 18px;font-weight:600;border-bottom:1px solid var(--ln)}
  #js-ov #cs-mic{padding:8px 10px}#js-ov #cs-mic.on{background:#5b1f2a;color:#ff9aa8}
  @media(min-width:1000px){
    .cs-main{grid-template-columns:minmax(0,1fr) minmax(320px,27%)}.cs-chat{order:2;border-right:0;border-left:1px solid var(--ln)}.cs-work{order:1;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) 150px}
    .cs-tabs{grid-column:1/-1;grid-row:1}.cs-tabs>button[data-tab=code]{display:none}
    #js-ov[data-tab=preview] #cs-cd,#js-ov[data-tab=code] #cs-cd{display:flex}#js-ov[data-tab=preview] #cs-pv,#js-ov[data-tab=code] #cs-pv{display:flex}
    #cs-cd{grid-column:1;grid-row:2}#cs-pv{grid-column:2;grid-row:2/4;border-left:1px solid var(--ln)}#cs-term-wrap{grid-column:1;grid-row:3;display:flex}
    #cs-hs,#cs-dp{grid-column:1/-1;grid-row:2/4}#js-ov[data-tab=history] #cs-term-wrap,#js-ov[data-tab=deploy] #cs-term-wrap{display:none}
  }`;

  function build() {
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const b = document.createElement("button"); b.textContent = "⚡ Creator Studio";
    b.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:9000;padding:10px 14px;border-radius:999px;border:1px solid #38bdf8;background:rgba(8,20,40,.85);color:#7fe3ff;backdrop-filter:blur(8px);cursor:pointer"; b.onclick = () => window.JarvisStudio.open(); document.body.appendChild(b);
    const o = document.createElement("div"); o.id = "js-ov"; o.dataset.view = "chat"; o.dataset.tab = "preview";
    o.innerHTML = `<div class="cs-top"><b>Creator Studio</b><span id="js-status">ready</span><span id="cs-qpill" style="display:none"></span><span class="sp"></span>
      <select id="cs-fw" title="Target Framework"><option value="html">HTML/CSS/JS</option><option value="react">React</option><option value="vue">Vue 3</option><option value="nextjs">Next.js</option></select>
      <button id="cs-stop" style="display:none">■ Stop</button><details class="cs-more"><summary>More</summary><div><button id="cs-shot" title="Screenshot to Website">Screenshot to site</button><button id="cs-url" title="URL to Website">URL to site</button><button id="cs-imp">Import files</button><button id="cs-zip">Export ZIP</button></div></details><button id="cs-x">Close</button></div>
    <div class="cs-main"><div class="cs-chat"><div class="cs-ch">AI Command Center</div><div id="cs-log"></div><div class="cs-in"><div id="cs-hint"></div><div class="cs-row"><textarea id="cs-input" rows="1" placeholder="Speak or type…" autocomplete="off" spellcheck="false"></textarea><button id="cs-mic" title="Speak your request">🎤</button><button id="cs-qbtn" title="Add to prompt queue">Queue</button><button id="cs-send">Run</button></div></div></div>
    <div class="cs-work"><div class="cs-tabs"><button data-tab="preview">Workspace</button><button data-tab="code">Code</button><button data-tab="history">History</button><button data-tab="deploy">Publish</button><span style="flex:1"></span><select id="cs-pages"></select><span class="dt"><button data-dev="100%">Desktop</button> <button data-dev="768px">Tablet</button> <button data-dev="390px">Mobile</button></span><button id="cs-ref">▶ Run</button><button id="cs-pt">Point</button><button id="cs-full">Full</button></div>
    <div class="cs-pane" id="cs-pv"><iframe id="js-prev" sandbox="allow-scripts allow-forms allow-modals allow-popups"></iframe></div>
    <div class="cs-pane" id="cs-cd"><div id="cs-files"></div><div id="cs-edw"><b id="cs-cur"></b><div class="cs-edbox"><div id="cs-ln">1</div><div class="cs-edstack"><pre id="cs-hl"></pre><textarea id="cs-ed" spellcheck="false"></textarea></div></div><span><button id="cs-save">Save file</button> <button id="cs-add">+ New file</button></span></div></div>
    <div id="cs-term-wrap"><div class="cs-th">Terminal · build logs</div><pre id="cs-term"></pre></div>
    <div class="cs-pane" id="cs-hs"><div id="cs-ver" style="flex-direction:column;align-items:stretch"></div></div>
    <div class="cs-pane" id="cs-dp"></div></div></div>
    <div class="cs-nav"><button data-v="chat">Chat</button><button data-v="preview">Preview</button><button data-v="code">Code</button><button data-v="history">History</button><button data-v="deploy">Publish</button></div>
    <input id="cs-file" type="file" multiple accept=".zip,.html,.css,.js,.jsx,.ts,.tsx,.vue,.mjs,.json,.svg,.txt,.md" style="display:none">
    <input id="cs-imgf" type="file" accept="image/png,image/jpeg,image/webp" style="display:none">`;
    document.body.appendChild(o);
    o.querySelector(".cs-more").addEventListener("click", (e) => { if (e.target.closest("button")) e.currentTarget.open = false; });
    const inp = $("cs-input"), hint = $("cs-hint");
    const go = () => { const v = inp.value; inp.value = ""; inp.style.height = ""; hint.style.display = "none"; send(v); };
        $("cs-send").onclick = go;
    (() => { const SR = window.SpeechRecognition || window.webkitSpeechRecognition, mb = $("cs-mic"); let rec = null;
      if (!SR) { mb.style.display = "none"; return; }
      mb.onclick = () => { if (rec) { rec.stop(); return; }
        rec = new SR(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = false; mb.classList.add("on");
        rec.onresult = (e) => { const t = Array.from(e.results).map((r) => r[0].transcript).join(" "); inp.value = t; if (e.results[e.results.length - 1].isFinal) { rec.stop(); setTimeout(go, 150); } };
        rec.onerror = (e) => add("sys", "Mic: " + e.error); rec.onend = () => { rec = null; mb.classList.remove("on"); };
        try { rec.start(); } catch { rec = null; mb.classList.remove("on"); } }; })();
    $("cs-qbtn").onclick = () => { const v = inp.value.trim(); if (!v) return; inp.value = ""; inp.style.height = ""; command("/queue " + v); };
    $("cs-fw").onchange = (e) => { framework = e.target.value; add("sys", `Framework set to ${framework.toUpperCase()}.`); };
    $("cs-shot").onclick = () => $("cs-imgf").click();
    $("cs-imgf").onchange = (e) => {
      const f = e.target.files?.[0]; e.target.value = "";
      if (!f) return;
      if (f.size > 750000) return add("err", "Screenshot must be under 750 KB.");
      const r = new FileReader();
      r.onload = () => {
        const res = String(r.result || "");
        const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(res);
        if (!m) return add("err", "Unsupported image format.");
        pendingImage = { mimeType: m[1], base64: m[2] };
        generate(inp.value.trim() || `Recreate this screenshot (${f.name}) as a responsive ${framework.toUpperCase()} website.`);
        inp.value = "";
      };
      r.readAsDataURL(f);
    };
    $("cs-url").onclick = () => {
      const u = prompt("Enter a public http(s) URL to convert into a website:");
      if (u && u.trim()) command("/url " + u.trim());
    };
    $("cs-stop").onclick = () => { promptQueue = []; updateQueueUI(); ctl && ctl.abort(); };
    $("cs-x").onclick = () => (o.style.display = "none"); $("cs-zip").onclick = () => command("/export"); $("cs-imp").onclick = () => $("cs-file").click();
    inp.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (q.length && !inp.value.trim()) skip(); else go(); }
      else if (e.key === "ArrowUp" && !inp.value.includes("\n") && hist.length) { e.preventDefault(); hi = Math.min(hi + 1, hist.length - 1); inp.value = hist[hi]; }
      else if (e.key === "ArrowDown" && hi >= 0) { e.preventDefault(); hi--; inp.value = hi >= 0 ? hist[hi] : ""; }
      else if (e.key === "Tab" && inp.value.startsWith("/")) { const m = Object.keys(CMDS).find((c) => c.startsWith(inp.value.split(" ")[0])); if (m) { e.preventDefault(); inp.value = m + " "; } }
    };
    inp.oninput = () => { inp.style.height = "auto"; inp.style.height = Math.min(120, inp.scrollHeight) + "px"; const v = inp.value; if (v.startsWith("/") && !v.includes(" ")) { const m = Object.entries(CMDS).filter(([k]) => k.startsWith(v)); hint.innerHTML = m.map(([k, d]) => `<div data-c="${k}"><b>${k}</b> ${esc(d)}</div>`).join(""); hint.style.display = m.length ? "block" : "none"; } else hint.style.display = "none"; };
    hint.onclick = (e) => { const d = e.target.closest("[data-c]"); if (d) { inp.value = d.dataset.c + " "; hint.style.display = "none"; inp.focus(); } };
    $("cs-log").onclick = (e) => { skip(); const s = e.target.closest("[data-s]"); if (s) { inp.value = s.dataset.s; inp.focus(); } };
    o.onclick = (e) => {
      const t = e.target, v = t.closest("[data-v]"), tb = t.closest("[data-tab]"), dv = t.closest("[data-dev]");
      if (v) { view = v.dataset.v; if (view !== "chat") tab = view; renderAll(); }
      if (tb) { tab = tb.dataset.tab; view = tab; renderAll(); }
      if (dv) { dev = dv.dataset.dev; renderAll(); }
      const f = t.closest("[data-f]"); if (f) { if (t.dataset.d) { snapNow("Before delete"); delete C().P().files[t.dataset.d]; C().snap("Deleted " + t.dataset.d); add("done", `Deleted ${t.dataset.d} (/undo restores it).`); } else cur = f.dataset.f; renderAll(); }
      if (t.dataset.c && t.closest("#cs-ver")) command("/diff " + (+t.dataset.c + 1));
      if (t.dataset.r && t.closest("#cs-ver")) restore(+t.dataset.r, "restore");
    };
    const ed = $("cs-ed"), hl = $("cs-hl"), ln = $("cs-ln");
    ed.oninput = paintEditorHighlight;
    ed.onscroll = () => { hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft; ln.scrollTop = ed.scrollTop; };
    ed.onkeydown = (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const s = ed.selectionStart, en = ed.selectionEnd;
        ed.value = ed.value.slice(0, s) + "  " + ed.value.slice(en);
        ed.selectionStart = ed.selectionEnd = s + 2;
        paintEditorHighlight();
      }
    };
    $("cs-pages").onchange = (e) => { C().P().page = e.target.value; renderAll(); };
    $("cs-ref").onclick = () => { const fr = $("js-prev"); fr.srcdoc = ""; renderAll(); }; $("cs-pt").onclick = togglePoint; $("cs-full").onclick = () => $("js-prev").requestFullscreen && $("js-prev").requestFullscreen();
    $("cs-save").onclick = () => { if (!cur) return; snapNow("Before edit " + cur); files()[cur] = $("cs-ed").value; C().snap("Edited " + cur); renderAll(); add("done", `Saved ${cur}, preview refreshed.`); };
    $("cs-add").onclick = () => { inp.value = "/newfile "; view = "chat"; renderAll(); inp.focus(); };
    $("cs-file").onchange = async (e) => {
      const fl = [...e.target.files]; e.target.value = "";
      try { const raw = {}; for (const f of fl) { if (/\.zip$/i.test(f.name)) Object.assign(raw, await window.__jarvisUnzip(await f.arrayBuffer())); else raw[f.name] = await f.text(); }
        const { files: ok, skipped } = window.__jarvisCleanImport(raw), n = Object.keys(ok).length; if (!n) return add("err", "Nothing importable found (html, css, js, jsx, ts, tsx, vue, json, svg, txt, md).");
        snapNow("Before import"); Object.assign(files(), ok); C().snap(`Imported ${n} file(s)`); renderAll(); add("done", `Imported ${n} file(s)${skipped ? `, skipped ${skipped} unsupported or unsafe` : ""}.`);
      } catch (err) { add("err", "Import failed: " + err.message); }
    };
    window.addEventListener("message", (e) => {
      if (e.source !== $("js-prev").contentWindow || !e.data) return;
      if (e.data.jarvisPage && files()[e.data.jarvisPage] != null) { C().P().page = e.data.jarvisPage; renderAll(); }
      if (e.data.jarvisPick) { const k = e.data.jarvisPick; pointOn = false; $("cs-pt").classList.remove("on"); view = "chat"; renderAll(); inp.value = `In ${C().P().page}, for the element "${k.sel}"${k.text ? ` (text: "${k.text}")` : ""}: `; inp.focus(); add("sys", "Element selected. Finish the sentence with the change and press Run."); }
    });
    window.addEventListener("jarvis-studio-files", () => { view = "preview"; renderAll(); });
    window.__studioOnOpen = () => { paintLog(); setTimeout(() => $("cs-input") && view === "chat" && $("cs-input").focus(), 50); };
    document.addEventListener("keydown", (e) => { if (e.key !== "Escape" || o.style.display !== "flex") return; if (q.length) skip(); else if (busy && ctl) ctl.abort(); });
    paintLog(); renderAll();
  }
  window.__studioRender = renderAll; window.__studioSend = (t) => { if ($("js-ov")) { $("js-ov").style.display = "flex"; view = "chat"; renderAll(); } autoType(t); };
  window.__studioUI = { lineDiff, localChecks, highlightCode, command, send, log: () => log, busy: () => busy, queue: () => promptQueue, skip };
  if (document.body) build(); else document.addEventListener("DOMContentLoaded", build);
})();
