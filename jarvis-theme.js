/* JARVIS "Iron Man HUD" theme layer. Visual only: no change to chat, voice, agents or Studio logic.
   Toggle with the ◐ HUD button: IRON (new) or CLASSIC (your original look). All readouts are real data. */
(() => {
  const KEY = "jarvisThemeV1", root = document.documentElement;
  let mode = "iron"; try { mode = localStorage.getItem(KEY) || "iron"; } catch {}
  const css = `
  html.iron{--bg:#010d16;--bg2:#04202e;--panel:#052a3a;--line:#2fd3ff;--cy:#5cecff;--tx:#a8f1ff}
  html.iron body{background:radial-gradient(ellipse at 50% 38%,#07475c 0%,#021a27 48%,#010a11 100%)}
  html.iron body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:.5;
    background-image:linear-gradient(rgba(47,211,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(47,211,255,.07) 1px,transparent 1px);background-size:44px 44px;
    -webkit-mask-image:radial-gradient(ellipse at center,#000 30%,transparent 78%);mask-image:radial-gradient(ellipse at center,#000 30%,transparent 78%)}
  html.iron svg.hud-core-svg{filter:drop-shadow(0 0 14px rgba(92,236,255,.38))}
  html.iron .hud-active svg.hud-core-svg{filter:drop-shadow(0 0 28px rgba(92,236,255,.75))}
  html.iron .hud-panel{background:linear-gradient(90deg,rgba(5,42,58,.78),rgba(4,30,42,.6));backdrop-filter:blur(5px);border-color:rgba(47,211,255,.45);
    clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
  html.iron .hud-panel:hover,html.iron .hud-panel.on{box-shadow:0 0 2cqw rgba(92,236,255,.45)}
  html.iron .wire{stroke-dasharray:6 5;animation:jt-flow 1.6s linear infinite}
  html.iron .wire.on{stroke-dasharray:none;animation:none}
  .jt-ui{display:none}html.iron .jt-ui{display:block}
  .jt-corner{position:fixed;width:26px;height:26px;border:2px solid #5cecff;opacity:.75;pointer-events:none;z-index:50;filter:drop-shadow(0 0 4px #5cecff)}
  .jt-corner.tl{top:8px;left:8px;border-right:0;border-bottom:0}.jt-corner.tr{top:8px;right:8px;border-left:0;border-bottom:0}
  .jt-corner.bl{bottom:8px;left:8px;border-right:0;border-top:0}.jt-corner.br{bottom:8px;right:8px;border-left:0;border-top:0}
  .jt-scan{position:fixed;left:0;right:0;top:0;height:90px;pointer-events:none;z-index:49;opacity:.5;
    background:linear-gradient(180deg,transparent,rgba(92,236,255,.09),transparent);animation:jt-scan 7s linear infinite}
  .jt-tele{position:fixed;left:14px;bottom:10px;z-index:50;pointer-events:none;font:10px/1.5 'JetBrains Mono',monospace;color:#7fdcef;letter-spacing:.06em;text-shadow:0 0 6px rgba(92,236,255,.5);max-width:62vw}
  .jt-tele b{color:#e9fdff;font-weight:500}
  #jt-btn{position:fixed;left:14px;top:14px;z-index:9000;padding:6px 10px;border-radius:6px;border:1px solid #2fd3ff;background:rgba(2,23,32,.8);color:#7fe3ff;font:11px Orbitron,sans-serif;cursor:pointer;letter-spacing:.08em}
  #jt-boot{position:fixed;inset:0;z-index:99999;background:#010a11;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#8fe9f6;font:12px 'JetBrains Mono',monospace;transition:opacity .6s;cursor:pointer}
  #jt-boot .core{width:96px;height:96px;border-radius:50%;border:2px solid #5cecff;box-shadow:0 0 28px #5cecff,inset 0 0 22px #2fd3ff;position:relative;animation:jt-spin 2.4s linear infinite}
  #jt-boot .core::before,#jt-boot .core::after{content:"";position:absolute;inset:14px;border-radius:50%;border:2px dashed #2fd3ff}#jt-boot .core::after{inset:32px;border-style:solid;background:radial-gradient(circle,#e9fdff,#5cecff 60%,transparent 70%)}
  #jt-boot h1{font:700 20px Orbitron,sans-serif;letter-spacing:.35em;margin:0;color:#e9fdff;text-shadow:0 0 12px #5cecff}
  #jt-boot .l{min-height:96px;text-align:left;line-height:1.7}
  #jt-chip{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9001;display:none;align-items:center;gap:8px;padding:5px 12px;border-radius:999px;border:1px solid #2fd3ff;background:rgba(2,23,32,.85);color:#bff6ff;font:11px Orbitron,sans-serif;letter-spacing:.12em;backdrop-filter:blur(6px)}
  #jt-chip button{background:none;border:1px solid #ff8a8a;color:#ff9a9a;border-radius:6px;font:10px Orbitron,sans-serif;cursor:pointer;padding:2px 6px}
  html[data-act=CODING] svg.hud-core-svg{filter:drop-shadow(0 0 26px rgba(255,190,80,.75))!important}
  html[data-act=PREVIEWING] svg.hud-core-svg{filter:drop-shadow(0 0 26px rgba(120,160,255,.8))!important}
  html[data-act=SUCCESS] svg.hud-core-svg{filter:drop-shadow(0 0 30px rgba(90,255,160,.85))!important}
  html[data-act=ERROR] svg.hud-core-svg{filter:drop-shadow(0 0 30px rgba(255,90,90,.85))!important}
  @keyframes jt-scan{from{transform:translateY(-100px)}to{transform:translateY(100vh)}}
  @keyframes jt-flow{to{stroke-dashoffset:-22}}@keyframes jt-spin{to{transform:rotate(360deg)}}
  @media (prefers-reduced-motion:reduce){.jt-scan,html.iron .wire,#jt-boot .core{animation:none}}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  const apply = () => { root.classList.toggle("iron", mode === "iron"); const b = document.getElementById("jt-btn"); if (b) b.textContent = mode === "iron" ? "◐ IRON HUD" : "◐ CLASSIC"; try { localStorage.setItem(KEY, mode); } catch {} };

  function build() {
    const ui = document.createElement("div"); ui.className = "jt-ui";
    ui.innerHTML = `<i class="jt-corner tl"></i><i class="jt-corner tr"></i><i class="jt-corner bl"></i><i class="jt-corner br"></i><div class="jt-scan"></div><div class="jt-tele" id="jt-tele"></div>`;
    document.body.appendChild(ui);
    const b = document.createElement("button"); b.id = "jt-btn"; b.setAttribute("aria-label", "Switch HUD theme");
    b.onclick = () => { mode = mode === "iron" ? "classic" : "iron"; apply(); }; document.body.appendChild(b); apply();

    const chip = document.createElement("div"); chip.id = "jt-chip"; document.body.appendChild(chip);
    window.addEventListener("jarvis-activity", (e) => {
      const { state: st, agent } = e.detail || {}; root.dataset.act = st || "IDLE";
      if (!st || st === "IDLE") { chip.style.display = "none"; return; }
      const busy = ["THINKING", "RESEARCHING", "CODING", "EXECUTING", "PREVIEWING"].includes(st);
      chip.style.display = "flex"; chip.innerHTML = `<span>${agent ? agent + " · " : ""}${st}</span>${busy ? '<button id="jt-stop">■ STOP</button>' : ""}`;
      const b = document.getElementById("jt-stop"); if (b) b.onclick = () => { window.JarvisAgents && window.JarvisAgents.stopAll(); window.JarvisStudio && window.JarvisStudio.cancel && window.JarvisStudio.cancel(); };
    });
    let ai = "checking…", bat = "";
    const health = () => fetch("/api/health").then((r) => r.json()).then((d) => { const p = d.providers || {}; const on = Object.keys(p).filter((k) => p[k]); ai = on.length ? on.join(" · ").toUpperCase() : "NO PROVIDER KEY"; return { ok: true, on, tts: !!d.ttsConfigured }; }).catch(() => { ai = "BACKEND UNREACHABLE"; return { ok: false, on: [] }; });
    const tick = () => { const n = new Date(); const el = document.getElementById("jt-tele"); if (el) el.innerHTML = `J.A.R.V.I.S · <b>${navigator.onLine ? "NET ONLINE" : "NET OFFLINE"}</b> · <b>${n.toLocaleTimeString()}</b> · ${n.toLocaleDateString()}<br>AI CORE: <b>${ai}</b>${bat ? " · PWR " + bat : ""}`; };
    if (navigator.getBattery) navigator.getBattery().then((x) => { const u = () => (bat = Math.round(x.level * 100) + "%" + (x.charging ? "+" : "")); u(); x.onlevelchange = u; x.onchargingchange = u; }).catch(() => {});
    setInterval(tick, 1000); tick(); const h = health(); setInterval(health, 60000);

    let seen = false; try { seen = sessionStorage.getItem("jtBoot") === "1"; } catch {}
    if (mode !== "iron" || seen || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    try { sessionStorage.setItem("jtBoot", "1"); } catch {}
    const o = document.createElement("div"); o.id = "jt-boot";
    o.innerHTML = `<div class="core"></div><h1>J.A.R.V.I.S</h1><div class="l" id="jt-l">Initializing…</div><div style="opacity:.5">tap to skip</div>`;
    document.body.appendChild(o);
    const close = () => { o.style.opacity = 0; setTimeout(() => o.remove(), 600); }; o.onclick = close;
    const add = (t) => { const l = document.getElementById("jt-l"); if (l) l.innerHTML += (l.dataset.f ? "<br>" : "") + t; if (l) l.dataset.f = 1; };
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    setTimeout(() => add(`Speech input: <b>${SR ? "available" : "not supported in this browser"}</b>`), 350);
    setTimeout(() => add(`Speech output: <b>${"speechSynthesis" in window ? "available" : "not supported"}</b>`), 700);
    h.then((r) => setTimeout(() => { add(`AI backend: <b>${r.ok ? (r.on.length ? r.on.join(", ").toUpperCase() + " ready" : "reachable, no provider key set") : "unreachable"}</b>`); setTimeout(close, 900); }, 1000));
    setTimeout(close, 5000);
  }
  if (document.body) build(); else document.addEventListener("DOMContentLoaded", build);
  root.classList.toggle("iron", mode === "iron"); // apply early to avoid a flash
})();
