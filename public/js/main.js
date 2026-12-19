/* main.js — boot, sign-in / registration screens, shell and hash router. */
(function () {
  const { $, $$, esc } = U;
  const S = U.S;
  const authEl = $("#auth"), shell = $("#shell"), app = $("#app");

  /* ---------- screens shown before sign-in ---------- */
  function showSetup() {
    shell.hidden = true; authEl.hidden = false;
    authEl.innerHTML = `<div class="auth-card"><a class="brand"><span class="logo"></span>Shoe detector</a>
      <h1>Supabase is not connected</h1>
      <p class="muted">This site needs two values from your Supabase project. Set <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> (Vercel: Project → Settings → Environment Variables), or copy <code>public/config.example.js</code> to <code>public/config.js</code> and fill it in. See README.md.</p></div>`;
  }

  let sticky = ""; // notice that must survive the SIGNED_OUT redraw
  function showAuth(notice) {
    if (notice) sticky = notice;
    S.session = null; S.profile = null;
    if (S.cleanup) { try { S.cleanup(); } catch { /* ignore */ } S.cleanup = null; }
    shell.hidden = true; authEl.hidden = false;
    let mode = "in";
    const draw = () => {
      authEl.innerHTML = `<div class="auth-card">
        <a class="brand"><span class="logo"></span>Shoe detector</a>
        <div class="tabs" role="tablist"><button role="tab" id="ti" aria-selected="${mode === "in"}">Sign in</button><button role="tab" id="tr" aria-selected="${mode === "up"}">Create account</button></div>
        <form id="af" novalidate>
          ${mode === "up" ? `<label class="field"><span>Full name</span><input type="text" id="an" autocomplete="name" required></label>` : ""}
          <label class="field"><span>Email</span><input type="email" id="ae" autocomplete="email" required></label>
          <label class="field"><span>Password${mode === "up" ? " (at least 8 characters)" : ""}</span><input type="password" id="ap" autocomplete="${mode === "up" ? "new-password" : "current-password"}" required></label>
          <div id="am">${sticky ? `<div class="msg warn">${esc(sticky)}</div>` : ""}</div>
          <button class="btn primary" style="width:100%" id="as">${mode === "up" ? "Create account" : "Sign in"}</button>
        </form></div>`;
      $("#ti").onclick = () => { mode = "in"; sticky = ""; draw(); };
      $("#tr").onclick = () => { mode = "up"; sticky = ""; draw(); };
      $("#af").onsubmit = async (ev) => {
        ev.preventDefault();
        sticky = "";
        const email = $("#ae").value.trim(), pw = $("#ap").value, name = mode === "up" ? $("#an").value.trim() : "";
        const say = (t, k) => ($("#am").innerHTML = `<div class="msg ${k || "err"}">${esc(t)}</div>`);
        if (!/^\S+@\S+\.\S+$/.test(email)) return say("Enter a valid email address.");
        if (mode === "up" && !name) return say("Enter your full name.");
        if (pw.length < (mode === "up" ? 8 : 1)) return say(mode === "up" ? "The password must be at least 8 characters." : "Enter your password.");
        const btn = $("#as"); btn.disabled = true;
        try {
          if (mode === "up") {
            const d = await API.signUp(email, pw, name);
            if (d.user && d.user.identities && d.user.identities.length === 0) { say("That email is already registered. Sign in instead."); btn.disabled = false; return; }
            if (!d.session) { mode = "in"; sticky = "Account created. Check your email to confirm it, then sign in."; draw(); return; }
          } else {
            await API.signIn(email, pw);
          }
          // onAuthStateChange(SIGNED_IN) opens the app
        } catch (e) {
          const m = U.errText(e);
          say(/invalid login/i.test(m) ? "Wrong email or password." : /not confirmed/i.test(m) ? "Please confirm your email first (check your inbox)." : m);
          btn.disabled = false;
        }
      };
    };
    draw();
  }

  /* ---------- signed-in shell ---------- */
  let entering = false;
  async function enter(session) {
    if (entering) return;
    entering = true;
    try {
      let profile;
      try { profile = await API.profile(session.user.id); }
      catch (e) { await API.signOut(); showAuth("Your profile could not be loaded: " + U.errText(e)); return; }
      if (!profile.is_active) { await API.signOut(); showAuth("This account has been deactivated. Contact an administrator."); return; }
      S.session = session; S.profile = profile;
      $("#who").innerHTML = `<span class="email" title="${esc(profile.email)}">${esc(profile.email)}</span><span class="badge ${profile.role === "admin" ? "admin" : ""}">${esc(profile.role)}</span><button class="btn sm" id="out">Sign out</button>`;
      $("#out").onclick = async () => { await API.signOut(); };
      $("#navAdmin").hidden = profile.role !== "admin";
      authEl.hidden = true; shell.hidden = false;
      if (!location.hash || location.hash === "#/") location.hash = "#/dashboard";
      route();
    } finally { entering = false; }
  }

  async function route() {
    if (!S.session) return;
    if (S.cleanup) { try { S.cleanup(); } catch { /* ignore */ } S.cleanup = null; }
    const parts = (location.hash || "#/dashboard").slice(1).split("/").filter(Boolean);
    let name = (parts[0] || "dashboard").split("?")[0];
    if (!V[name]) name = "dashboard";
    $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === name || (name === "report" && a.dataset.r === "history")));
    $("#nav").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", "false");
    app.innerHTML = "";
    try { await V[name](app, parts[1]); }
    catch (e) { console.error(e); app.innerHTML = `<div class="msg err">Something went wrong while opening this page: ${esc(U.errText(e))}</div>`; }
    window.scrollTo(0, 0);
  }
  const V = window.V;

  /* ---------- boot ---------- */
  (async function boot() {
    $("#menuBtn").onclick = () => { const o = $("#nav").classList.toggle("open"); $("#menuBtn").setAttribute("aria-expanded", String(o)); };
    window.addEventListener("hashchange", route);
    if (!API.configured) return showSetup();
    try { await Detector.init(); }
    catch (e) { authEl.innerHTML = `<div class="auth-card"><div class="msg err">The model list could not be loaded: ${esc(U.errText(e))}</div></div>`; return; }
    API.onAuth((event, session) => {
      if (event === "SIGNED_OUT") showAuth();
      else if (event === "SIGNED_IN" && session && (!S.session || S.session.user.id !== session.user.id)) setTimeout(() => enter(session), 0);
    });
    try {
      const s = await API.session();
      if (s) await enter(s); else showAuth();
    } catch (e) { showAuth("Could not check your session: " + U.errText(e)); }
  })();
})();
