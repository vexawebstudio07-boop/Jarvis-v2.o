/* JARVIS local account: email -> create account (name + password) -> unlock screen, profile page, history.
   IMPORTANT: this is a LOCAL account stored in this browser (password hashed with PBKDF2). It is not synced between devices,
   cannot send emails and cannot recover a forgotten password. Server-side accounts need a database (not available here). */
(() => {
  const ACC = "jarvisAccountV1", HIS = "jarvisHistoryV1", LOCK = "jarvisLockV1", SES = "jarvisSessionV1", ITER = 150000;
  const $ = (id) => document.getElementById(id);
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const b64 = (u8) => btoa(String.fromCharCode(...u8)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function derive(pw, salt) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(salt), iterations: ITER, hash: "SHA-256" }, k, 256)));
  }
  const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
  const okEmail = (e) => /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 120;
  const account = () => rd(ACC, null), signedIn = () => { try { return sessionStorage.getItem(SES) === "1"; } catch { return false; } };

  async function createAccount({ email, name, password }) {
    email = String(email || "").trim().toLowerCase(); name = String(name || "").trim();
    if (!okEmail(email)) return { ok: false, error: "Enter a valid email address." };
    if (!name || name.length > 40) return { ok: false, error: "Enter your name (1 to 40 characters)." };
    if (String(password || "").length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return { ok: false, error: "Password needs 8+ characters with a letter and a number." };
    if (account()) return { ok: false, error: "An account already exists on this device. Sign in or erase it first." };
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    wr(ACC, { email, name, bio: "", salt, hash: await derive(password, salt), created: Date.now(), voiceLock: { on: false, phrase: "" } });
    try { sessionStorage.setItem(SES, "1"); } catch {} return { ok: true };
  }
  async function login(password) {
    const a = account(); if (!a) return { ok: false, error: "No account on this device." };
    const lk = rd(LOCK, { n: 0, until: 0 });
    if (Date.now() < lk.until) return { ok: false, error: `Too many attempts. Try again in ${Math.ceil((lk.until - Date.now()) / 1000)}s.` };
    if (same(await derive(String(password || ""), a.salt), a.hash)) { wr(LOCK, { n: 0, until: 0 }); try { sessionStorage.setItem(SES, "1"); } catch {} return { ok: true }; }
    const n = lk.n + 1; wr(LOCK, { n, until: n >= 5 ? Date.now() + 30000 : 0 });
    return { ok: false, error: n >= 5 ? "Too many attempts. Locked for 30 seconds." : `Wrong password (${5 - n} tries left).` };
  }
  const logout = () => { try { sessionStorage.removeItem(SES); } catch {} location.reload && typeof location.reload === "function" && location.reload(); };
  function updateProfile({ name, bio }) {
    const a = account(); if (!a) return { ok: false, error: "No account." };
    name = String(name || "").trim(); if (!name || name.length > 40) return { ok: false, error: "Name must be 1 to 40 characters." };
    wr(ACC, { ...a, name, bio: String(bio || "").slice(0, 200) }); return { ok: true };
  }
  async function changePassword(oldPw, newPw) {
    const a = account(); if (!a) return { ok: false, error: "No account." };
    if (!same(await derive(String(oldPw || ""), a.salt), a.hash)) return { ok: false, error: "Current password is wrong." };
    if (String(newPw).length < 8 || !/[A-Za-z]/.test(newPw) || !/\d/.test(newPw)) return { ok: false, error: "New password needs 8+ characters with a letter and a number." };
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))); wr(ACC, { ...a, salt, hash: await derive(newPw, salt) }); return { ok: true };
  }
  function eraseAll() { for (const k of [ACC, HIS, LOCK]) try { localStorage.removeItem(k); } catch {} try { sessionStorage.removeItem(SES); } catch {} }
  function setVoiceLock(on, phrase) {
    const a = account(); if (!a) return { ok: false, error: "No account." }; phrase = norm(phrase);
    if (on && phrase.split(" ").filter(Boolean).length < 2) return { ok: false, error: "Use a phrase of at least 2 words (for example: jarvis wake up)." };
    wr(ACC, { ...a, voiceLock: { on: !!on, phrase } }); return { ok: true };
  }
  const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  // Spoken-passphrase gate (NOT voice-print recognition): voice input is answered only if it starts with the phrase.
  function voiceGate(text) {
    const a = account(), vl = a && a.voiceLock; if (!vl || !vl.on || !vl.phrase) return { allow: true, text };
    const t = norm(text); if (!t.startsWith(vl.phrase)) return { allow: false, text: "" };
    const rest = t.slice(vl.phrase.length).trim(); return rest ? { allow: true, text: rest } : { allow: false, text: "", wakeOnly: true };
  }

  function syncHistory() { // copies the app's chat into the account history (kept on this device)
    if (!account() || !signedIn() || typeof state === "undefined" || !Array.isArray(state.chatMessages)) return;
    const h = rd(HIS, []), seen = new Set(h.map((m) => m.id)); let ch = false;
    for (const m of state.chatMessages) if (m && m.id && !seen.has(m.id) && m.text) { h.push({ id: m.id, role: m.role, text: String(m.text).slice(0, 4000), source: m.source || "", ts: Date.now() }); ch = true; }
    if (ch) wr(HIS, h.slice(-500));
  }

  // ---------- UI ----------
  function auth() {
    if (account() && signedIn()) return; const a = account(), o = document.createElement("div"); o.id = "ac-auth";
    o.style.cssText = "position:fixed;inset:0;z-index:99990;background:radial-gradient(ellipse at 50% 35%,#07475c,#010a11 70%);display:flex;align-items:center;justify-content:center;padding:16px;color:#dff6ff;font:14px Inter,system-ui,sans-serif";
    document.body.appendChild(o); ["keydown","keyup","keypress"].forEach((t) => o.addEventListener(t, (e) => e.stopPropagation())); let email = "";
    const card = (h, body) => (o.innerHTML = `<div style="width:min(400px,100%);background:rgba(3,14,24,.92);border:1px solid #1d6f96;border-radius:16px;padding:22px;box-shadow:0 0 40px rgba(56,189,248,.2)"><div style="font:700 18px Orbitron,sans-serif;letter-spacing:.25em;color:#5cecff;text-align:center">J.A.R.V.I.S</div><h2 style="margin:14px 0 4px;font-size:16px">${h}</h2>${body}<div id="ac-err" style="color:#ff8a8a;min-height:18px;margin-top:8px;font-size:12px"></div></div>`);
    const css = "width:100%;margin:6px 0;padding:10px;border-radius:8px;border:1px solid #1d4f7a;background:#06101f;color:#fff;box-sizing:border-box", btn = "width:100%;margin-top:8px;padding:11px;border-radius:8px;border:1px solid #38bdf8;background:#0b3a5f;color:#dff6ff;cursor:pointer";
    const err = (m) => { $("ac-err").textContent = m; }, done = () => { o.remove(); syncHistory(); };
    const stepEmail = () => { card("Step 1 of 2: your email", `<p style="opacity:.7;margin:0 0 8px">This email identifies your account on this device.</p><input id="ac-e" type="email" placeholder="you@example.com" style="${css}"><button id="ac-n" style="${btn}">Continue</button>`);
      $("ac-n").onclick = () => { const v = $("ac-e").value.trim().toLowerCase(); if (!okEmail(v)) return err("Enter a valid email address."); email = v; stepCreate(); }; $("ac-e").onkeydown = (e) => { if (e.key === "Enter") $("ac-n").click(); }; };
    const stepCreate = () => { card("Step 2 of 2: create your account", `<div style="opacity:.7;font-size:12px">${esc(email)}</div><input id="ac-nm" placeholder="Your name" maxlength="40" style="${css}"><input id="ac-p1" type="password" placeholder="Set password (8+ chars, letter and number)" style="${css}"><input id="ac-p2" type="password" placeholder="Confirm password" style="${css}"><button id="ac-c" style="${btn}">Create account</button><button id="ac-b" style="${btn};background:none;border-color:#1d4f7a">Back</button>`);
      $("ac-b").onclick = stepEmail; $("ac-c").onclick = async () => { if ($("ac-p1").value !== $("ac-p2").value) return err("Passwords do not match."); const r = await createAccount({ email, name: $("ac-nm").value, password: $("ac-p1").value }); r.ok ? done() : err(r.error); }; };
    const stepLogin = () => { card(`Welcome back, ${esc(a.name)}`, `<div style="position:relative"><input id="ac-pw" type="password" autocomplete="current-password" placeholder="Password" style="${css};padding-right:128px"><span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);display:flex;gap:4px"><button id="ac-sh" type="button" style="background:#0b3a5f;color:#dff6ff;border:1px solid #1d6f96;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:12px">Show</button><button id="ac-cl" type="button" style="background:#0b3a5f;color:#dff6ff;border:1px solid #1d6f96;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:12px">Clear</button></span></div><button id="ac-u" style="${btn}">Unlock</button><button id="ac-f" style="${btn};background:none;border-color:#1d4f7a">Forgot password?</button>`);
      let busyLogin = false; const pw = $("ac-pw");
      $("ac-u").onclick = async () => { if (busyLogin) return; busyLogin = true; try { const r = await login(pw.value); if (r.ok) done(); else { err(r.error); pw.focus(); pw.select(); } } finally { busyLogin = false; } };
      pw.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("ac-u").click(); } };
      $("ac-sh").onclick = () => { const show = pw.type === "password"; pw.type = show ? "text" : "password"; $("ac-sh").textContent = show ? "Hide" : "Show"; pw.focus(); };
      $("ac-cl").onclick = () => { pw.value = ""; err(""); pw.focus(); }; $("ac-f").onclick = stepForgot; $("ac-pw").focus(); };
    const stepForgot = () => { card("Forgot password", `<p style="opacity:.8;line-height:1.5">This is a local account, so there is no email reset. The only way back in is to erase the account and its saved history on this device and create a new one.</p><label style="font-size:12px"><input id="ac-ok" type="checkbox"> I understand my saved history here will be deleted</label><button id="ac-er" style="${btn};border-color:#ff8a8a">Erase and start over</button><button id="ac-bk" style="${btn};background:none;border-color:#1d4f7a">Back</button>`);
      $("ac-bk").onclick = stepLogin; $("ac-er").onclick = () => { if (!$("ac-ok").checked) return err("Tick the box to confirm."); eraseAll(); stepEmail(); }; };
    a ? stepLogin() : stepEmail();
  }


  /* ---- Profile card: holographic foil + glitter (tilt) and a 3D flip card (click / drag / flick, spring settle). Profile tab only. ---- */
  function holoCss() {
    if (document.getElementById("acx-css")) return;
    const st = document.createElement("style"); st.id = "acx-css";
    st.textContent = `
    .acx-wrap{perspective:900px;width:100%;max-width:340px;margin:2px auto 14px;aspect-ratio:1.586;cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none;outline:none}
    .acx-wrap:active{cursor:grabbing}.acx-wrap:focus-visible .acx-card{box-shadow:0 0 0 2px #5cecff}
    .acx-card{position:relative;width:100%;height:100%;transform-style:preserve-3d;will-change:transform;--mx:50;--my:50;--o:0}
    .acx-face{position:absolute;inset:0;border-radius:16px;overflow:hidden;backface-visibility:hidden;-webkit-backface-visibility:hidden;border:1px solid #2b8fb8;box-shadow:0 10px 30px rgba(0,0,0,.5),0 0 22px rgba(56,189,248,.18);color:#e9fdff;padding:14px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between}
    .acx-front{background:radial-gradient(120% 90% at 20% 0%,#0f4766 0%,#06192b 55%,#040d18 100%)}
    .acx-back{transform:rotateY(180deg);background:linear-gradient(160deg,#071a2d 0%,#0b2a46 100%)}
    .acx-foil,.acx-glit,.acx-glare{position:absolute;inset:0;border-radius:inherit;pointer-events:none}
    .acx-foil{mix-blend-mode:color-dodge;opacity:calc(.22 + var(--o)*.5);background:repeating-linear-gradient(115deg,#ff5fd2 0%,#ffd86b 9%,#5cffb0 18%,#5cecff 27%,#8a7bff 36%,#ff5fd2 45%);background-size:260% 260%;background-position:calc(var(--mx)*1%) calc(var(--my)*1%);filter:saturate(1.25) brightness(.85)}
    .acx-glit{mix-blend-mode:overlay;opacity:calc(.15 + var(--o)*.85);background-image:radial-gradient(circle at 20% 30%,#fff 0 1px,transparent 1.6px),radial-gradient(circle at 70% 60%,#fff 0 1px,transparent 1.6px),radial-gradient(circle at 45% 82%,#fff 0 .8px,transparent 1.4px),radial-gradient(circle at 85% 15%,#fff 0 .9px,transparent 1.5px);background-size:23px 19px,31px 27px,17px 23px,37px 33px;background-position:calc(var(--mx)*.45px) calc(var(--my)*.35px),calc(var(--mx)*-.3px) calc(var(--my)*.5px),calc(var(--mx)*.6px) calc(var(--my)*-.4px),calc(var(--mx)*-.5px) calc(var(--my)*-.3px)}
    .acx-glare{mix-blend-mode:soft-light;opacity:var(--o);background:radial-gradient(circle at calc(var(--mx)*1%) calc(var(--my)*1%),rgba(255,255,255,.7),rgba(255,255,255,0) 45%)}
    .acx-row{display:flex;justify-content:space-between;align-items:center;position:relative;z-index:1}
    .acx-brand{font:700 11px Orbitron,sans-serif;letter-spacing:.3em;color:#5cecff}
    .acx-av{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;font:700 20px Orbitron,sans-serif;color:#021720;background:conic-gradient(from 200deg,#5cecff,#8a7bff,#ff8fd8,#ffd86b,#5cecff);box-shadow:0 0 14px rgba(92,236,255,.5)}
    .acx-name{font:700 18px Inter,system-ui,sans-serif;line-height:1.15;word-break:break-word}
    .acx-sub{font-size:11px;opacity:.7;word-break:break-all}
    .acx-lbl{font:600 9px Orbitron,sans-serif;letter-spacing:.2em;opacity:.6}
    .acx-bio{font-size:12px;line-height:1.45;opacity:.92;max-height:3.7em;overflow:hidden;word-break:break-word}
    .acx-stat{background:rgba(2,23,32,.6);border:1px solid #1d4f7a;border-radius:8px;padding:5px 8px;font-size:11px}
    .acx-hint{text-align:center;font-size:10px;opacity:.55;margin:-8px 0 12px}
    @media (prefers-reduced-motion:reduce){.acx-card{transition:none}}`;
    document.head.appendChild(st);
  }
  function holoMarkup(a) {
    const n = rd(HIS, []).length, v = a.voiceLock && a.voiceLock.on;
    const layers = '<div class="acx-foil"></div><div class="acx-glit"></div><div class="acx-glare"></div>';
    return `<div class="acx-wrap" tabindex="0" role="button" aria-label="Profile card. Press Enter to flip">
      <div class="acx-card">
        <div class="acx-face acx-front">
          <div class="acx-row"><span class="acx-brand">J.A.R.V.I.S</span><span class="acx-lbl">MEMBER</span></div>
          <div class="acx-row" style="justify-content:flex-start;gap:12px"><div class="acx-av">${esc((a.name || "?").trim().charAt(0).toUpperCase() || "?")}</div><div><div class="acx-name">${esc(a.name)}</div><div class="acx-sub">${esc(a.email)}</div></div></div>
          <div class="acx-row"><span class="acx-lbl">SINCE ${esc(new Date(a.created).toLocaleDateString())}</span><span class="acx-lbl">TAP OR DRAG TO FLIP</span></div>
          ${layers}
        </div>
        <div class="acx-face acx-back">
          <div class="acx-row"><span class="acx-brand">ABOUT</span><span class="acx-lbl">LOCAL ACCOUNT</span></div>
          <div class="acx-bio">${a.bio ? esc(a.bio) : "<i style='opacity:.6'>No bio yet. Add one below and save.</i>"}</div>
          <div class="acx-row" style="gap:8px"><div class="acx-stat">💬 ${n} messages</div><div class="acx-stat">🎙 Voice lock ${v ? "on" : "off"}</div></div>
          ${layers}
        </div>
      </div></div><div class="acx-hint">Move over the card for the holo effect</div>`;
  }
  function holoCard(root) {
    const wrap = root.querySelector(".acx-wrap"); if (!wrap) return;
    const card = wrap.querySelector(".acx-card"), reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let ang = 0, target = 0, vel = 0, tiltX = 0, tiltY = 0, tx = 0, ty = 0, raf = 0, drag = null;
    const apply = () => (card.style.transform = `rotateX(${tiltX.toFixed(2)}deg) rotateY(${(ang + tiltY).toFixed(2)}deg)`);
    const step = () => {
      raf = 0;
      if (!drag) { vel += (target - ang) * 0.16; vel *= 0.8; ang += vel; }
      tiltX += (tx - tiltX) * 0.15; tiltY += (ty - tiltY) * 0.15; apply();
      if (drag || Math.abs(target - ang) > 0.05 || Math.abs(vel) > 0.05 || Math.abs(tx - tiltX) > 0.05 || Math.abs(ty - tiltY) > 0.05) raf = requestAnimationFrame(step);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
    const flip = () => { target = (Math.round(ang / 180) + 1) * 180; if (reduce) { ang = target; vel = 0; } kick(); };
    const light = (e) => {
      const r = wrap.getBoundingClientRect(), px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      card.style.setProperty("--mx", (px * 100).toFixed(1)); card.style.setProperty("--my", (py * 100).toFixed(1)); card.style.setProperty("--o", "1");
      if (!reduce) { tx = (0.5 - py) * 14; ty = (px - 0.5) * 14; }
    };
    wrap.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, a0: ang, moved: 0, lx: e.clientX, lt: performance.now(), v: 0 }; vel = 0; try { wrap.setPointerCapture(e.pointerId); } catch {} light(e); kick(); });
    wrap.addEventListener("pointermove", (e) => {
      light(e);
      if (drag) {
        const dx = e.clientX - drag.x, now = performance.now(); drag.moved = Math.max(drag.moved, Math.abs(dx));
        if (drag.moved > 6) { ang = drag.a0 + dx * 0.7; const dt = Math.max(1, now - drag.lt); drag.v = (e.clientX - drag.lx) * 0.7 / dt; drag.lx = e.clientX; drag.lt = now; }
      }
      kick();
    });
    const end = () => {
      if (!drag) return; const d = drag; drag = null;
      if (d.moved <= 6) { ang = d.a0; flip(); return; }
      target = Math.round((ang + d.v * 140) / 180) * 180; if (reduce) { ang = target; vel = 0; } kick(); // flick pushes it to the next side
    };
    wrap.addEventListener("pointerup", end); wrap.addEventListener("pointercancel", end);
    wrap.addEventListener("pointerleave", () => { if (!drag) { tx = ty = 0; card.style.setProperty("--o", "0"); kick(); } });
    wrap.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
  }
  function panel() {
    const p = document.createElement("div"); p.id = "ac-ov";
    p.style.cssText = "display:none;position:fixed;inset:0;z-index:9400;overflow:auto;background:radial-gradient(ellipse at 50% 0%,#06384a,#020a12 65%);color:#dff6ff;font:14px Inter,system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 40px";
    document.body.appendChild(p); let tab = "profile", q = "";
    const S = "width:100%;box-sizing:border-box;margin:4px 0 8px;padding:8px;border-radius:8px;border:1px solid #1d4f7a;background:#06101f;color:#fff", B = "padding:7px 12px;border-radius:8px;border:1px solid #1d4f7a;background:#0b2545;color:#7fe3ff;cursor:pointer";
    const paint = () => {
      const a = account(); if (!a) return; syncHistory(); let body = "";
      if (tab === "profile") body = holoMarkup(a) + `<label>Email</label><input style="${S}" value="${esc(a.email)}" disabled><label>Name</label><input id="ac-nm2" style="${S}" maxlength="40" value="${esc(a.name)}"><label>About you</label><textarea id="ac-bio" style="${S}" rows="3" maxlength="200">${esc(a.bio)}</textarea><button id="ac-sv" style="${B}">Save profile</button> <button id="ac-lo" style="${B}">Sign out</button><div style="opacity:.6;font-size:11px;margin-top:8px">Account created ${new Date(a.created).toLocaleDateString()} · stored on this device only</div>`;
      if (tab === "security") body = `<label>Current password</label><input id="ac-o" type="password" style="${S}"><label>New password</label><input id="ac-n1" type="password" style="${S}"><button id="ac-cp" style="${B}">Change password</button><hr style="border-color:#12395a;margin:14px 0"><label>Erase account and history on this device (type DELETE)</label><input id="ac-d" style="${S}"><button id="ac-del" style="${B};border-color:#ff8a8a;color:#ff9a9a">Erase everything</button>`;
      if (tab === "voice") { const v = a.voiceLock || {}; body = `<label><input id="ac-vl" type="checkbox" ${v.on ? "checked" : ""}> Voice lock: answer spoken requests only if they start with my phrase</label><input id="ac-ph" style="${S}" placeholder="e.g. jarvis wake up" value="${esc(v.phrase || "")}"><button id="ac-vs" style="${B}">Save</button> <button id="ac-vt" style="${B}">Test by speaking</button><div id="ac-vr" style="margin:8px 0;min-height:18px"></div><p style="opacity:.7;font-size:12px;line-height:1.5">Honest note: this is a spoken passphrase, not voice-print recognition. Browsers cannot tell who is speaking, so anyone who says the phrase is accepted. Typed messages are never affected.</p>`; }
      if (tab === "history") { const h = rd(HIS, []).slice().reverse().filter((m) => !q || m.text.toLowerCase().includes(q)), sv = (window.__studioCore ? window.__studioCore.P().versions : []).slice().reverse();
        body = `<input id="ac-q" placeholder="Search history" value="${esc(q)}" style="${S}"><div style="margin-bottom:8px"><button id="ac-ex" style="${B}">Export JSON</button> <button id="ac-ch" style="${B}">Clear chat history</button></div><b>Chat (${h.length})</b><div style="max-height:30vh;overflow:auto">${h.slice(0, 100).map((m) => `<div style="margin:6px 0;padding:6px 8px;border-radius:8px;background:${m.role === "user" ? "#0b3a5f" : "#0a1f36"}"><small style="opacity:.6">${m.role === "user" ? "You" : "JARVIS"} · ${new Date(m.ts).toLocaleString()}${m.source === "voice" ? " · voice" : ""}</small><br>${esc(m.text.slice(0, 400))}</div>`).join("") || "<i style='opacity:.6'>No messages yet.</i>"}</div><b>Creator Studio versions (${sv.length})</b><div>${sv.slice(0, 15).map((v) => `<div style="font-size:12px;opacity:.85">${new Date(v.t).toLocaleString()} · ${esc(v.label)}</div>`).join("") || "<i style='opacity:.6'>None yet.</i>"}</div>`; }
      p.innerHTML = `<div style="max-width:780px;margin:0 auto"><div style="display:flex;gap:6px;margin-bottom:14px;align-items:center;flex-wrap:wrap"><button id="ac-x" style="${B}">← Back</button><b style="color:#38bdf8;flex:1;font-size:16px;min-width:120px">${esc(a.name)} · Profile</b>${["profile", "security", "voice", "history"].map((t) => `<button data-t="${t}" style="${B};${t === tab ? "background:#0e4a73" : ""}">${t}</button>`).join("")}</div>${body}<div id="ac-m" style="margin-top:8px;min-height:16px;font-size:12px"></div></div>`;
      if (tab === "profile") { holoCss(); holoCard(p); }
      const m = (t, bad) => { const e = $("ac-m"); if (e) { e.textContent = t; e.style.color = bad ? "#ff8a8a" : "#7fe3a0"; } }, on = (id, f) => { const e = $(id); if (e) e.onclick = f; };
      p.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => { tab = b.dataset.t; paint(); })); on("ac-x", () => (p.style.display = "none"));
      on("ac-sv", () => { const r = updateProfile({ name: $("ac-nm2").value, bio: $("ac-bio").value }); r.ok ? (paint(), m("Profile saved.")) : m(r.error, 1); }); on("ac-lo", logout);
      on("ac-cp", async () => { const r = await changePassword($("ac-o").value, $("ac-n1").value); m(r.ok ? "Password changed." : r.error, !r.ok); });
      on("ac-del", () => { if ($("ac-d").value !== "DELETE") return m("Type DELETE to confirm.", 1); eraseAll(); location.reload(); });
      on("ac-vs", () => { const r = setVoiceLock($("ac-vl").checked, $("ac-ph").value); m(r.ok ? "Voice lock saved." : r.error, !r.ok); });
      on("ac-vt", () => { const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return m("Speech recognition is not supported in this browser.", 1); const r = new SR(); r.lang = "en-IN"; r.onresult = (e) => { const heard = e.results[0][0].transcript, g = voiceGate(heard); $("ac-vr").textContent = `Heard: "${heard}" → ${g.allow ? "ACCEPTED" : "IGNORED (phrase not at the start)"}`; }; r.onerror = (e) => ($("ac-vr").textContent = "Mic error: " + e.error); try { r.start(); $("ac-vr").textContent = "Listening… say your phrase."; } catch { m("Could not start the microphone.", 1); } });
      const qi = $("ac-q"); if (qi) qi.oninput = () => { q = qi.value.toLowerCase(); paint(); const n = $("ac-q"); n.focus(); n.setSelectionRange(99, 99); };
      on("ac-ex", () => { const b = new Blob([JSON.stringify({ account: { name: a.name, email: a.email }, chat: rd(HIS, []) }, null, 2)], { type: "application/json" }), l = document.createElement("a"); l.href = URL.createObjectURL(b); l.download = "jarvis-history.json"; l.click(); });
      on("ac-ch", () => { wr(HIS, []); paint(); });
    };
    window.JarvisAccount.toggle = () => { for (const id of ["ag-ov", "ms-ov"]) { const e = $(id); if (e) e.style.display = "none"; } p.style.display = p.style.display === "block" ? "none" : "block"; if (p.style.display === "block") paint(); };
  }
  window.JarvisAccount = { createAccount, login, logout, updateProfile, changePassword, setVoiceLock, voiceGate, syncHistory, eraseAll, isSignedIn: signedIn, hasAccount: () => !!account(), getAccount: () => { const a = account(); return a && { email: a.email, name: a.name, bio: a.bio, voiceLock: a.voiceLock }; }, history: () => rd(HIS, []) };
  const start = () => { panel(); auth(); setInterval(syncHistory, 3000); addEventListener("pagehide", syncHistory); };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
