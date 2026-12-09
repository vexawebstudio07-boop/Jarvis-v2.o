/* JARVIS Creator Studio (client). Real files -> sandboxed iframe preview. No keys in the browser. */
(() => {
  const KEY = "jarvisStudioV1";
  let P = { files: {}, versions: [], page: "index.html" }, busy = false;
  try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s && s.files) P = s; } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {} };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let cur = "", gctl = null;
  const act = (st) => { try { window.dispatchEvent(new CustomEvent("jarvis-activity", { detail: { state: st, agent: "STUDIO" } })); } catch {} };

  function crc(b) {
    const t = crc.t || (crc.t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
    let r = -1; for (const x of b) r = t[(r ^ x) & 255] ^ (r >>> 8); return (r ^ -1) >>> 0;
  }
  function zip(files) {
    const E = new TextEncoder(), L = [], C = []; let o = 0;
    for (const [n, c] of Object.entries(files)) {
      const nb = E.encode(n), d = E.encode(c), k = crc(d), lh = new DataView(new ArrayBuffer(30)), ch = new DataView(new ArrayBuffer(46));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint32(14, k, true); lh.setUint32(18, d.length, true); lh.setUint32(22, d.length, true); lh.setUint16(26, nb.length, true);
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint32(16, k, true); ch.setUint32(20, d.length, true); ch.setUint32(24, d.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, o, true);
      L.push(new Uint8Array(lh.buffer), nb, d); C.push(new Uint8Array(ch.buffer), nb); o += 30 + nb.length + d.length;
    }
    const n = Object.keys(files).length, eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true); eo.setUint16(8, n, true); eo.setUint16(10, n, true); eo.setUint32(12, C.reduce((a, b) => a + b.length, 0), true); eo.setUint32(16, o, true);
    return new Blob([...L, ...C, new Uint8Array(eo.buffer)], { type: "application/zip" });
  }
  window.__jarvisZip = zip;

  function doc(page) {
    let h = P.files[page] || "<p style='font:16px sans-serif;padding:24px'>No page yet.</p>";
    h = h.replace(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/gi, (m, f) => P.files[f] != null ? `<style>${P.files[f].replace(/<\/style/gi, "<\\/style")}</style>` : m);
    h = h.replace(/<script[^>]+src=["']([^"']+\.js)["'][^>]*>\s*<\/script>/gi, (m, f) => P.files[f] != null ? `<script>${P.files[f].replace(/<\/script/gi, "<\\/script")}<\/script>` : m);
    return h + `<script>(function(){var pt=false;addEventListener("message",function(e){if(e.data&&e.data.jarvisPoint!=null){pt=!!e.data.jarvisPoint;document.documentElement.style.cursor=pt?"crosshair":""}});function sel(el){var p=[];while(el&&el.nodeType===1&&p.length<4){var s=el.tagName.toLowerCase();if(el.id){p.unshift(s+"#"+el.id);break}if(typeof el.className==="string"&&el.className.trim())s+="."+el.className.trim().split(/\\s+/)[0];p.unshift(s);el=el.parentElement}return p.join(" > ")}document.addEventListener("mouseover",function(e){if(pt)e.target.style.outline="2px solid #38bdf8"});document.addEventListener("mouseout",function(e){if(pt)e.target.style.outline=""});document.addEventListener("click",function(e){if(pt){e.preventDefault();e.stopPropagation();e.target.style.outline="";parent.postMessage({jarvisPick:{sel:sel(e.target),text:(e.target.textContent||"").trim().slice(0,80)}},"*");return}var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var u=a.getAttribute("href");if(/^(https?:|mailto:|tel:|#)/.test(u))return;e.preventDefault();parent.postMessage({jarvisPage:u.split("#")[0]},"*")},true)})()<\/script>`;
  }
  async function unzip(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf), D = new TextDecoder();
    let e = -1; for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("Not a ZIP file");
    const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = {};
    for (let k = 0; k < n && k < 400; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const method = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lho = v.getUint32(p + 42, true);
      const name = D.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + el + cl;
      if (name.endsWith("/")) continue;
      const ds = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true), data = u8.subarray(ds, ds + cs);
      if (method === 0) out[name] = D.decode(data);
      else if (method === 8) {
        if (typeof DecompressionStream !== "undefined") {
          try {
            out[name] = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
          } catch (err) {
            if (typeof process !== "undefined" && process.versions && process.versions.node) {
              const zlib = await import("node:zlib");
              out[name] = D.decode(zlib.inflateRawSync(data));
            } else throw err;
          }
        }
      }
    }
    return out;
  }
  window.__jarvisUnzip = unzip;
  const OKF = /^[\w\-./]+\.(html|css|js|jsx|ts|tsx|vue|mjs|json|svg|txt|md)$/i;
  function cleanImport(raw) { // drops unsafe/unsupported files, strips one shared top folder; returns { files, skipped }
    let names = Object.keys(raw);
    const roots = new Set(names.map((n) => n.split("/")[0]));
    const strip = roots.size === 1 && names.every((n) => n.includes("/"));
    const files = {}; let skipped = 0;
    for (const n of names) {
      const path = strip ? n.split("/").slice(1).join("/") : n;
      if (!OKF.test(path) || path.includes("..") || path.startsWith("/") || raw[n].length > 200000 || Object.keys(files).length >= 40) { skipped++; continue; }
      files[path] = raw[n];
    }
    return { files, skipped };
  }
  window.__jarvisCleanImport = cleanImport; window.__jarvisDoc = (pg) => doc(pg);
  async function importFiles(fileList) {
    try {
      const raw = {};
      for (const f of fileList) {
        if (/\.zip$/i.test(f.name)) Object.assign(raw, await unzip(await f.arrayBuffer()));
        else raw[f.name] = await f.text();
      }
      const { files, skipped } = cleanImport(raw), n = Object.keys(files).length;
      if (!n) return say("Nothing importable found (allowed: html, css, js, json, svg, txt, md).", true);
      if (Object.keys(P.files).length) snap("Before import");
      Object.assign(P.files, files); snap("Imported " + n + " file(s)"); render();
      say(`Imported ${n} file(s)${skipped ? `, skipped ${skipped} unsupported/unsafe` : ""}.`);
    } catch (e) { say("Import failed: " + e.message, true); }
  }
  function snap(label) { P.versions.push({ label, t: Date.now(), files: { ...P.files } }); P.versions = P.versions.slice(-20); }
  function diff(a, b) {
    const out = [];
    for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[n] === b[n]) continue;
      out.push(a[n] == null ? `+ ${n} (new)` : b[n] == null ? `- ${n} (deleted)` : `~ ${n} (${a[n].split("\n").length} → ${b[n].split("\n").length} lines)`);
    }
    return out.join("\n") || "No changes";
  }
  function say(m, bad) { const s = $("js-status"); s.textContent = m; s.style.color = bad ? "#ff8a8a" : "#7fe3ff"; }

  function renderLegacy() {
    const names = Object.keys(P.files), pages = names.filter((n) => n.endsWith(".html"));
    if (!P.files[P.page]) P.page = pages[0] || "index.html";
    $("js-pages").innerHTML = pages.map((p) => `<option ${p === P.page ? "selected" : ""}>${esc(p)}</option>`).join("");
    pointOn = false; if ($("js-pt")) $("js-pt").style.background = ""; $("js-prev").srcdoc = doc(P.page);
    $("js-files").innerHTML = names.map((n) => `<div style="display:flex;gap:4px"><button data-f="${esc(n)}" style="flex:1;text-align:left">${esc(n)}</button><button data-d="${esc(n)}" title="Delete">✕</button></div>`).join("") || "<i>No files yet</i>";
    if (cur && P.files[cur] == null) cur = "";
    $("js-ed").value = cur ? P.files[cur] : ""; $("js-ed").disabled = !cur; $("js-cur").textContent = cur || "Select a file";
    $("js-ver").innerHTML = P.versions.map((v, i) => `<div style="display:flex;gap:4px;align-items:center"><span style="flex:1">${i + 1}. ${esc(v.label)}</span><button data-c="${i}">Diff</button><button data-r="${i}">Restore</button></div>`).reverse().join("") || "<i>No versions yet</i>";
    save();
  }

  function render() { if (window.__studioRender) window.__studioRender(); else renderLegacy(); }

  async function generate(prompt) {
    if (busy || !prompt.trim()) return;
    busy = true; gctl = new AbortController(); say("Generating real files…"); window.dispatchEvent(new CustomEvent("jarvis-studio", { detail: "generating" })); act("CODING");
    try {
      const res = await fetch("/api/studio", { method: "POST", headers: { "Content-Type": "application/json" }, signal: gctl.signal,
        body: JSON.stringify({ prompt, files: Object.entries(P.files).map(([path, content]) => ({ path, content })) }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Server error ${res.status}`);
      if (Object.keys(P.files).length) snap("Before: " + prompt.slice(0, 40));
      for (const f of d.files) P.files[f.path] = f.content;
      snap(prompt.slice(0, 50)); render();
      say(`Done via ${d.provider}${d.note ? " — " + d.note : ""}`); act("PREVIEWING"); act("SUCCESS"); setTimeout(() => act("IDLE"), 2200);
    } catch (e) { const ab = e.name === "AbortError"; say(ab ? "Cancelled (your project is unchanged)" : "Failed: " + e.message + " (your project is unchanged)", !ab); act(ab ? "IDLE" : "ERROR"); if (!ab) setTimeout(() => act("IDLE"), 3000); }
    finally { busy = false; window.dispatchEvent(new CustomEvent("jarvis-studio", { detail: "idle" })); }
  }

  function build() {
    const b = document.createElement("button");
    b.textContent = "⚡ Creator Studio";
    b.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:9000;padding:10px 14px;border-radius:999px;border:1px solid #38bdf8;background:rgba(8,20,40,.85);color:#7fe3ff;backdrop-filter:blur(8px);cursor:pointer";
    b.onclick = open; document.body.appendChild(b);
    const o = document.createElement("div"); o.id = "js-ov";
    o.style.cssText = "display:none;position:fixed;inset:0;z-index:9500;background:rgba(3,8,18,.96);color:#dff6ff;font:14px Inter,system-ui,sans-serif;flex-direction:column;padding:10px;gap:8px";
    o.innerHTML = `<style>#js-ov button,#js-ov select{background:#0b2545;color:#7fe3ff;border:1px solid #1d4f7a;border-radius:8px;padding:6px 10px;cursor:pointer}#js-ov textarea,#js-ov input{background:#06101f;color:#dff6ff;border:1px solid #1d4f7a;border-radius:8px;padding:8px}#js-main{display:flex;gap:8px;flex:1;min-height:0}#js-main>div{background:rgba(255,255,255,.04);border:1px solid #16395a;border-radius:12px;padding:8px;overflow:auto}@media(max-width:800px){#js-main{flex-direction:column;overflow:auto}#js-main>div{flex:none!important;min-height:300px}}</style>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><b style="color:#38bdf8;margin-right:8px">JARVIS Creator Studio</b>
        <input id="js-in" placeholder="Describe a website, or an edit to the current one…" style="flex:1;min-width:200px"><button id="js-go">Generate</button>
        <button id="js-imp">Import</button><input id="js-imf" type="file" multiple accept=".zip,.html,.css,.js,.json,.svg,.txt,.md" style="display:none"><button id="js-zip">ZIP</button><button id="js-new">New</button><button id="js-x">Close</button></div>
      <div id="js-status" style="min-height:18px">Ready.</div>
      <div id="js-main"><div style="flex:3;display:flex;flex-direction:column;gap:6px"><div style="display:flex;gap:6px;flex-wrap:wrap"><select id="js-pages"></select>
        <button data-w="100%">Desktop</button><button data-w="768px">Tablet</button><button data-w="390px">Mobile</button><button id="js-ref">Refresh</button><button id="js-pt">Point &amp; edit</button><button id="js-full">Full screen</button></div>
        <iframe id="js-prev" sandbox="allow-scripts allow-forms allow-modals allow-popups" style="flex:1;width:100%;max-width:100%;margin:auto;border:0;border-radius:8px;background:#fff;min-height:260px"></iframe></div>
        <div style="flex:2;display:flex;flex-direction:column;gap:6px"><b>Files</b><div id="js-files"></div><button id="js-add">+ New file</button>
          <b id="js-cur"></b><textarea id="js-ed" spellcheck="false" style="flex:1;min-height:160px;font:12px monospace"></textarea><button id="js-save">Save file</button>
          <b>Versions</b><div id="js-ver" style="font-size:12px"></div></div></div>`;
    document.body.appendChild(o);
    $("js-go").onclick = () => { const v = $("js-in").value; $("js-in").value = ""; generate(v); };
    $("js-in").onkeydown = (e) => { if (e.key === "Enter") $("js-go").click(); };
    $("js-x").onclick = () => (o.style.display = "none");
    $("js-pages").onchange = (e) => { P.page = e.target.value; render(); };
    $("js-ref").onclick = render;
    $("js-imp").onclick = () => $("js-imf").click();
    $("js-imf").onchange = (e) => { importFiles([...e.target.files]); e.target.value = ""; };
    $("js-pt").onclick = () => { pointOn = !pointOn; $("js-pt").style.background = pointOn ? "#0e5a86" : ""; try { $("js-prev").contentWindow.postMessage({ jarvisPoint: pointOn }, "*"); } catch {} say(pointOn ? "Point mode: click an element in the preview, then describe the change." : "Point mode off."); };
    $("js-full").onclick = () => $("js-prev").requestFullscreen && $("js-prev").requestFullscreen();
    o.querySelectorAll("[data-w]").forEach((x) => (x.onclick = () => ($("js-prev").style.width = x.dataset.w)));
    $("js-files").onclick = (e) => { const t = e.target; if (t.dataset.f) { cur = t.dataset.f; render(); } if (t.dataset.d && confirm("Delete " + t.dataset.d + "?")) { snap("Before delete " + t.dataset.d); delete P.files[t.dataset.d]; render(); } };
    $("js-save").onclick = () => { if (!cur) return; snap("Before edit " + cur); P.files[cur] = $("js-ed").value; render(); say("Saved " + cur); };
    $("js-add").onclick = () => { const n = (prompt("File name (e.g. about.html, style.css)") || "").trim(); if (/^[\w\-./]+\.(html|css|js|json|svg|txt|md)$/i.test(n) && !n.includes("..") && !n.startsWith("/")) { P.files[n] = ""; cur = n; render(); } else if (n) say("Invalid file name", true); };
    $("js-ver").onclick = (e) => {
      const t = e.target;
      if (t.dataset.c != null) alert(diff(P.versions[t.dataset.c].files, P.files));
      if (t.dataset.r != null) { snap("Before restore (current protected)"); P.files = { ...P.versions[t.dataset.r].files }; render(); say("Restored version " + (+t.dataset.r + 1)); }
    };
    $("js-zip").onclick = () => { if (!Object.keys(P.files).length) return say("Nothing to export yet.", true); const a = document.createElement("a"); a.href = URL.createObjectURL(zip(P.files)); a.download = "jarvis-website.zip"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
    $("js-new").onclick = () => { if (confirm("Start a new project? The current one is saved in versions.")) { snap("Before new project"); P.files = {}; cur = ""; render(); } };
    window.addEventListener("message", (e) => {
      if (e.source === $("js-prev").contentWindow && e.data && e.data.jarvisPick) {
        const k = e.data.jarvisPick; pointOn = false; $("js-pt").style.background = "";
        $("js-in").value = `In ${P.page}, for the element "${k.sel}"${k.text ? ` (text: "${k.text}")` : ""}: `; $("js-in").focus(); say("Element selected. Finish the sentence with what to change, then press Generate."); return;
      }
    });
    window.addEventListener("message", (e) => { if (e.source === $("js-prev").contentWindow && e.data && P.files[e.data.jarvisPage]) { P.page = e.data.jarvisPage; render(); } });
  }
  function open() { $("js-ov").style.display = "flex"; render(); if (window.__studioOnOpen) window.__studioOnOpen(); }

  window.JarvisStudio = {
    open,
    cancel() { if (gctl) gctl.abort(); },
    getFiles: () => Object.entries(P.files).map(([path, content]) => ({ path, content })),
    // Real file operation used by the AI: returns how many files were actually written.
    applyFiles(files, label) {
      const ok = (files || []).filter((f) => f && /^[\w\-./]+\.(html|css|js|jsx|ts|tsx|vue|mjs|json|svg|txt|md)$/i.test(f.path) && !f.path.includes("..") && !f.path.startsWith("/") && typeof f.content === "string");
      if (!ok.length) return 0;
      if (Object.keys(P.files).length) snap("Before AI edit: " + String(label || "").slice(0, 40));
      for (const f of ok) P.files[f.path] = f.content;
      snap("AI edit: " + String(label || "").slice(0, 40));
      if ($("js-ov")) render(); else save();
      if (typeof window.dispatchEvent === "function" && typeof CustomEvent !== "undefined") window.dispatchEvent(new CustomEvent("jarvis-studio-files", { detail: ok.map((f) => f.path) }));
      return ok.length;
    },
    handleVoice(text) {
      const t = String(text || "").toLowerCase().trim(), has = Object.keys(P.files).length > 0, el = $("js-ov"), isOpen = !!el && el.style.display === "flex";
      if (/open (the )?creator studio|creator studio (open|kholo)|studio (open|thira)/.test(t)) { open(); return true; }
      if (/(show|restore|open).*(previous|last) (project|version)/.test(t) && P.versions.length) { open(); snap("Before voice restore"); P.files = { ...P.versions[Math.max(0, P.versions.length - 2)].files }; render(); return true; }
      const question = /^(what|why|how|who|when|where|which|explain|define|tell me|enna|eppadi|yaar|yen)\b/.test(t) && !/\b(can|could|will|would) you\b|\bplease\b/.test(t);
      if (question) return false; // "how do I build a website?" is a question, not a build order
      const NOUN = /\b(web ?site|web ?page|site|portfolio|landing ?page|dashboard|e-?commerce|store|shop|blog|web ?app|app|application|page|ui|frontend|front-end)\b/;
      const VERB = /\b(create|build|make|generate|design|develop|code|write|prepare|set up|need|want|venum|pannu|panni|panunga|seiyu|seyyu|uruvakku|uruvaakku|podu|kudu)\b/;
      if (NOUN.test(t) && VERB.test(t)) { window.__studioVoiceTask = true; open(); (window.__studioSend || generate)(text); return true; }
      if (/\b(fix|debug|repair|improve|refactor)\b.*\b(code|bug|error|project|site|website|page|app)\b/.test(t)) { window.__studioVoiceTask = true; open(); (window.__studioSend || generate)(text); return true; }
      if (has && /\b(change|add|make|fix|improve|update|remove|replace)\b/.test(t) && (isOpen || /\b(page|site|website|navbar|nav bar|footer|form|mobile|responsive|animation|header|homepage|theme|background|contact|button|section|color|colour|font)\b/.test(t))) { window.__studioVoiceTask = true; open(); (window.__studioSend || generate)(text); return true; }
      return false;
    },
  };
  window.__studioCore = { P: () => P, snap, diff, doc, zip, save, say: (m, b) => { const e = $("js-status"); if (e) say(m, b); } };
  window.__studioLegacyBuild = build; // the old overlay is replaced by studio-ui.js
})();
