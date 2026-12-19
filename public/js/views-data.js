/* views-data.js — Dashboard, History (+ record, feedback, CSV/PDF report), Analytics, Models, Performance. */
(function () {
  const { $, $$, esc, toast } = U;
  const V = (window.V = window.V || {});
  const isAdmin = () => U.S.profile.role === "admin";
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const ms = (v) => (v == null ? "—" : Math.round(v) + " ms");
  const metricFmt = (v) => (v == null ? "—" : typeof v === "number" ? v.toFixed(3) : esc(v));

  async function fetchJson(url) {
    try { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) return null; return await r.json(); } catch { return null; }
  }
  const objectsOf = (r, cls) => (cls ? (r.counts && r.counts[cls]) || 0 : r.total || 0);

  /* ================= DASHBOARD ================= */
  V.dashboard = async function (root) {
    root.innerHTML = `<h1>Dashboard</h1><p class="sub" id="dsub">Loading…</p><div id="dbody"></div>`;
    let rows;
    try { rows = await API.listDetections(U.S.session.user.id, isAdmin()); }
    catch (e) { $("#dsub", root).textContent = ""; $("#dbody", root).innerHTML = `<div class="msg err">Could not load data: ${esc(U.errText(e))}</div>`; return; }
    const total = rows.reduce((s, r) => s + (r.total || 0), 0);
    const perClass = Object.fromEntries(U.CLASSES.map((c) => [c, rows.reduce((s, r) => s + ((r.counts && r.counts[c]) || 0), 0)]));
    const perModel = {};
    rows.forEach((r) => (perModel[r.model_id] = (perModel[r.model_id] || 0) + 1));
    const mx = Math.max(1, ...Object.values(perClass));
    let users = "";
    if (isAdmin()) { try { users = (await API.listProfiles()).length; } catch { /* ignore */ } }
    $("#dsub", root).textContent = isAdmin() ? "Administrator view: statistics for all users." : "Your detection statistics.";
    const modes = Detector.registry.modes.filter((m) => m.id !== "all");
    $("#dbody", root).innerHTML = `
      <div class="grid g4">
        <div class="card stat"><span class="v" id="sRecords">${rows.length}</span><span class="l">Saved detection runs</span></div>
        <div class="card stat"><span class="v" id="sObjects">${total}</span><span class="l">Objects detected</span></div>
        <div class="card stat"><span class="v">${ms(avg(rows.map((r) => Number(r.inference_ms)).filter((n) => !isNaN(n))))}</span><span class="l">Average inference time</span></div>
        <div class="card stat"><span class="v">${rows[0] ? U.fmtDate(rows[0].created_at) : "—"}</span><span class="l">Last detection</span></div>
      </div>
      <div class="grid g2">
        <div class="card"><h2>Available models</h2>
          ${modes.map((m) => `<div class="row sb" style="padding:8px 0;border-top:1px solid var(--line)">
              <div><strong>${esc(m.title)}</strong><div class="muted small">${perModel[m.id] || 0} saved run(s)</div></div>
              <a class="btn sm" href="#/detect" data-model="${m.id}">Use</a></div>`).join("")}
        </div>
        <div class="card"><h2>System overview</h2>
          <dl class="kv">
            <dt>Inference</dt><dd>In the browser (ONNX Runtime Web, WebAssembly)</dd>
            <dt>Models</dt><dd>3 YOLO11n detectors at 320×320</dd>
            <dt>Database</dt><dd>Supabase (connected ✓)</dd>
            <dt>Your role</dt><dd>${esc(U.S.profile.role)}</dd>
            ${isAdmin() ? `<dt>Accounts</dt><dd>${users}</dd>` : ""}
          </dl></div>
      </div>
      <div class="grid g2">
        <div class="card"><h2>Objects per class</h2>
          ${U.CLASSES.map((c) => `<div class="bar-line"><span style="width:64px"><span class="dot" style="background:${U.colorFor(c)}"></span> ${c}</span>
            <span class="track"><span class="fill" style="display:block;width:${(perClass[c] / mx) * 100}%;background:${U.colorFor(c)}"></span></span><strong>${perClass[c]}</strong></div>`).join("")}
        </div>
        <div class="card"><h2>Recent runs</h2>
          ${rows.length ? `<div class="tbl-wrap"><table><tbody>${rows.slice(0, 5).map((r) => `<tr class="clickable" onclick="location.hash='#/history/${r.id}'">
            <td>${U.fmtDate(r.created_at)}<div class="muted small">${U.fmtTime(r.created_at)}</div></td><td>${esc(r.image_name || "")}</td><td>${U.chips(r.counts)}</td></tr>`).join("")}</tbody></table></div>`
            : `<p class="empty">No saved detections yet. <a href="#/detect">Run your first detection</a>.</p>`}
        </div>
      </div>`;
    $$("a[data-model]", root).forEach((a) => (a.onclick = () => U.ls.set("mode", a.dataset.model)));
  };

  /* ================= HISTORY ================= */
  function applyFilters(rows, f) {
    const q = (f.q || "").trim().toLowerCase();
    const from = f.from ? new Date(f.from + "T00:00:00") : null;
    const to = f.to ? new Date(f.to + "T23:59:59") : null;
    return rows.filter((r) => {
      if (f.model && r.model_id !== f.model) return false;
      if (f.cls && !((r.counts && r.counts[f.cls]) > 0)) return false;
      const d = new Date(r.created_at);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (q) {
        const hay = [r.image_name, r.model_id, r.source, ...Object.keys(r.counts || {}), r.profiles && r.profiles.email].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  V.history = async function (root, arg) {
    if (arg) return recordView(root, arg);
    const f = (U.S.historyFilters = U.S.historyFilters || { q: "", model: "", cls: "", from: "", to: "", all: false });
    root.innerHTML = `
      <h1>History</h1><p class="sub">Your saved detections. Search, filter, reopen, export.</p>
      <div class="card"><div class="filters">
        <label class="field" style="margin:0"><span>Search</span><input type="search" id="fq" placeholder="image name, class…" value="${esc(f.q)}"></label>
        <label class="field" style="margin:0"><span>Model</span><select id="fm"><option value="">All models</option>
          ${Detector.registry.modes.map((m) => `<option value="${m.id}" ${f.model === m.id ? "selected" : ""}>${esc(m.title)}</option>`).join("")}</select></label>
        <label class="field" style="margin:0"><span>Class found</span><select id="fc"><option value="">Any class</option>
          ${U.CLASSES.map((c) => `<option ${f.cls === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
        <label class="field" style="margin:0"><span>From</span><input type="date" id="ff" value="${esc(f.from)}"></label>
        <label class="field" style="margin:0"><span>To</span><input type="date" id="ft" value="${esc(f.to)}"></label>
        <div class="row"><button class="btn sm" id="fclear">Clear</button></div>
      </div>
      ${isAdmin() ? `<label class="check"><input type="checkbox" id="fall" ${f.all ? "checked" : ""}> Show records from all users (administrator)</label>` : ""}
      </div>
      <div class="row sb" style="margin-bottom:10px">
        <span class="muted" id="hcount">Loading…</span>
        <span class="row"><button class="btn sm" id="csvBtn">Export CSV</button><button class="btn sm" id="pdfBtn">Report (PDF)</button></span>
      </div>
      <div class="card"><div class="tbl-wrap" id="htable"></div></div>`;

    let all = [];
    const draw = () => {
      const rows = applyFilters(all, f);
      $("#hcount", root).textContent = `${rows.length} of ${all.length} record(s)`;
      $("#htable", root).innerHTML = rows.length
        ? `<table><thead><tr><th>Date</th><th>Time</th>${f.all ? "<th>User</th>" : ""}<th>Model</th><th>Source</th><th>Image</th><th>Found</th><th class="num">Total</th><th class="num">Time</th><th></th></tr></thead><tbody>
          ${rows.map((r) => `<tr class="clickable" data-id="${r.id}"><td>${U.fmtDate(r.created_at)}</td><td>${U.fmtTime(r.created_at)}</td>${f.all ? `<td>${esc(r.profiles ? r.profiles.email : "")}</td>` : ""}
            <td>${esc(U.modelTitle(r.model_id))}</td><td>${esc(r.source)}</td><td>${esc(r.image_name || "")}</td><td>${U.chips(r.counts)}</td>
            <td class="num">${r.total}</td><td class="num">${ms(Number(r.inference_ms))}</td><td><a class="btn sm" href="#/history/${r.id}">Open</a></td></tr>`).join("")}</tbody></table>`
        : `<p class="empty">${all.length ? "No records match these filters." : 'No saved detections yet. <a href="#/detect">Run a detection</a>.'}</p>`;
      $$("tr.clickable", root).forEach((tr) => (tr.onclick = (e) => { if (e.target.tagName !== "A") location.hash = "#/history/" + tr.dataset.id; }));
      U.S.reportRows = rows;
      U.S.reportMeta = { filters: { ...f }, by: U.S.profile.email, at: new Date().toISOString() };
    };
    const load = async () => {
      try { all = await API.listDetections(U.S.session.user.id, isAdmin() && f.all); draw(); }
      catch (e) { $("#htable", root).innerHTML = `<div class="msg err">Could not load history: ${esc(U.errText(e))}</div>`; }
    };
    const bind = (id, key, ev = "input") => { const n = $(id, root); n[ev === "change" ? "onchange" : "oninput"] = () => { f[key] = n.value; draw(); }; };
    bind("#fq", "q"); bind("#fm", "model", "change"); bind("#fc", "cls", "change"); bind("#ff", "from", "change"); bind("#ft", "to", "change");
    $("#fclear", root).onclick = () => { Object.assign(f, { q: "", model: "", cls: "", from: "", to: "" }); V.history(root); };
    const fall = $("#fall", root);
    if (fall) fall.onchange = () => { f.all = fall.checked; V.history(root); };
    $("#csvBtn", root).onclick = () => {
      if (!U.S.reportRows.length) return toast("There are no records to export.", true);
      U.saveBlob(new Blob([U.recordsToCsv(U.S.reportRows)], { type: "text/csv;charset=utf-8" }), "shoe-detections-" + U.dayKey(new Date().toISOString()) + ".csv");
    };
    $("#pdfBtn", root).onclick = () => {
      if (!U.S.reportRows.length) return toast("There are no records to put in a report.", true);
      location.hash = "#/report";
    };
    load();
  };

  async function recordView(root, id) {
    root.innerHTML = `<p><a href="#/history">← Back to history</a></p><div id="rec"><p class="muted">Loading…</p></div>`;
    let rec;
    try { rec = await API.getDetection(id); }
    catch (e) { $("#rec", root).innerHTML = `<div class="msg err">This record could not be opened: ${esc(U.errText(e))}</div>`; return; }
    const mine = rec.user_id === U.S.session.user.id;
    $("#rec", root).innerHTML = `
      <div class="split">
        <section>
          <div class="card" style="padding:0;overflow:hidden"><div id="cv"></div></div>
          <div class="row"><button class="btn" id="dl">Download annotated image</button>
            ${mine || isAdmin() ? `<button class="btn danger" id="del">Delete record</button>` : ""}</div>
        </section>
        <aside>
          <div class="card"><h2>Detection record</h2>
            <dl class="kv">
              <dt>Model</dt><dd>${esc(U.modelTitle(rec.model_id))}</dd>
              <dt>Date</dt><dd>${U.fmtDate(rec.created_at)}</dd>
              <dt>Time</dt><dd>${U.fmtTime(rec.created_at)}</dd>
              <dt>Image</dt><dd>${esc(rec.image_name || "")} (${esc(rec.source)})</dd>
              <dt>Threshold</dt><dd>${Math.round(rec.threshold * 100)}%</dd>
              <dt>Classes</dt><dd>${U.chips(rec.counts)}</dd>
              <dt>Total</dt><dd>${rec.total} object(s)</dd>
              <dt>Inference</dt><dd>${ms(Number(rec.inference_ms))}</dd>
              ${rec.profiles ? `<dt>User</dt><dd>${esc(rec.profiles.email)}</dd>` : ""}
            </dl>
            ${rec.total === 0 ? `<div class="zero">No objects were detected above the threshold for this run.</div>` : ""}
            <table style="margin-top:10px"><thead><tr><th>Class</th><th class="num">Score</th></tr></thead><tbody>
              ${(rec.detections || []).map((d) => `<tr><td><span class="dot" style="background:${U.colorFor(d.label)}"></span> ${esc(d.label)}</td><td class="num">${Math.round(d.score * 100)}%</td></tr>`).join("")}</tbody></table>
          </div>
          <div class="card" id="fb"><h2>Feedback</h2><div id="fbBody">Loading…</div></div>
        </aside>
      </div>`;
    try {
      const c = await U.renderRecord(rec);
      c.style.width = "100%"; c.style.display = "block";
      $("#cv", root).append(c);
      $("#dl", root).onclick = () => U.download(c, "record-" + rec.id.slice(0, 8) + ".png");
    } catch (e) { $("#cv", root).innerHTML = `<div class="msg err">${esc(U.errText(e))}</div>`; }
    const del = $("#del", root);
    if (del) del.onclick = async () => {
      if (!confirm("Delete this record and its feedback?")) return;
      try { await API.deleteDetection(rec.id); toast("Record deleted."); location.hash = "#/history"; } catch (e) { toast(U.errText(e), true); }
    };
    const KIND = { incorrect_label: "Incorrect label", false_detection: "False detection", missed_object: "Missed object" };
    async function drawFeedback() {
      let list = [];
      try { list = await API.listFeedback(rec.id); } catch (e) { $("#fbBody", root).innerHTML = `<div class="msg err">${esc(U.errText(e))}</div>`; return; }
      $("#fbBody", root).innerHTML = `
        ${mine ? `<label class="field"><span>Problem type</span><select id="fk">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
          <label class="field"><span>What was wrong?</span><textarea id="fc2" maxlength="500" placeholder="e.g. the box labelled sneaker is actually a boot"></textarea></label>
          <button class="btn primary" id="fsend">Submit feedback</button>` : `<p class="muted small">Only the owner of a record can submit feedback on it.</p>`}
        <div style="margin-top:12px">${list.length ? list.map((x) => `<div class="msg"><strong>${KIND[x.kind] || esc(x.kind)}</strong> · <span class="muted small">${U.fmtDate(x.created_at)} ${U.fmtTime(x.created_at)}</span><div>${esc(x.comment)}</div></div>`).join("") : '<p class="muted small">No feedback saved for this record.</p>'}</div>`;
      const send = $("#fsend", root);
      if (send) send.onclick = async () => {
        send.disabled = true;
        try { await API.addFeedback(rec.id, $("#fk", root).value, $("#fc2", root).value.trim()); toast("Feedback saved."); await drawFeedback(); }
        catch (e) { toast("Could not save feedback: " + U.errText(e), true); send.disabled = false; }
      };
    }
    drawFeedback();
  }

  /* ================= REPORT (print / save as PDF) ================= */
  V.report = async function (root) {
    const rows = U.S.reportRows || [];
    if (!rows.length) { root.innerHTML = `<div class="msg warn">No records selected. Open <a href="#/history">History</a>, apply any filters, then press “Report (PDF)”.</div>`; return; }
    const meta = U.S.reportMeta || {};
    const f = meta.filters || {};
    const perClass = Object.fromEntries(U.CLASSES.map((c) => [c, rows.reduce((s, r) => s + ((r.counts && r.counts[c]) || 0), 0)]));
    const used = [f.model && "model: " + U.modelTitle(f.model), f.cls && "class: " + f.cls, f.from && "from " + f.from, f.to && "to " + f.to, f.q && 'search: "' + f.q + '"'].filter(Boolean);
    root.innerHTML = `
      <div class="report">
        <div class="row sb no-print"><a href="#/history">← Back to history</a><button class="btn primary" onclick="window.print()">Print / Save as PDF</button></div>
        <h1>Shoe detection report</h1>
        <p class="muted">Generated ${U.fmtDate(meta.at || new Date().toISOString())} ${U.fmtTime(meta.at || new Date().toISOString())} by ${esc(meta.by || "")}<br>
          Filters: ${used.length ? esc(used.join(" · ")) : "none (all records)"}</p>
        <div class="card"><h2>Summary</h2>
          <p><strong>${rows.length}</strong> record(s) · <strong>${rows.reduce((s, r) => s + r.total, 0)}</strong> object(s) ·
          ${U.CLASSES.map((c) => `${c}: <strong>${perClass[c]}</strong>`).join(" · ")} ·
          average inference <strong>${ms(avg(rows.map((r) => Number(r.inference_ms)).filter((n) => !isNaN(n))))}</strong></p></div>
        <div class="card"><div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Model</th><th>Image</th><th>Threshold</th>${U.CLASSES.map((c) => `<th class="num">${c}</th>`).join("")}<th class="num">Total</th><th class="num">ms</th></tr></thead><tbody>
          ${rows.map((r) => `<tr><td>${U.fmtDate(r.created_at)}</td><td>${U.fmtTime(r.created_at)}</td><td>${esc(r.model_id)}</td><td>${esc(r.image_name || "")}</td><td>${Math.round(r.threshold * 100)}%</td>
            ${U.CLASSES.map((c) => `<td class="num">${(r.counts && r.counts[c]) || 0}</td>`).join("")}<td class="num">${r.total}</td><td class="num">${r.inference_ms == null ? "" : Math.round(r.inference_ms)}</td></tr>`).join("")}</tbody></table></div></div>
      </div>`;
  };

  /* ================= ANALYTICS ================= */
  const charts = [];
  V.analytics = async function (root) {
    root.innerHTML = `
      <h1>Analytics</h1><p class="sub">Charts built from your saved detections.</p>
      <div class="card"><div class="row">
        <label class="field" style="margin:0"><span>Period</span><select id="ap"><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="90">Last 90 days</option><option value="0">All time</option></select></label>
        <label class="field" style="margin:0"><span>Class</span><select id="ac"><option value="">All classes</option>${U.CLASSES.map((c) => `<option>${c}</option>`).join("")}</select></label>
        <span class="muted small" id="asum"></span></div></div>
      <div id="abody"><p class="muted">Loading…</p></div>`;
    let all;
    try { all = await API.listDetections(U.S.session.user.id, isAdmin()); }
    catch (e) { $("#abody", root).innerHTML = `<div class="msg err">Could not load data: ${esc(U.errText(e))}</div>`; return; }

    const draw = () => {
      charts.splice(0).forEach((c) => c.destroy());
      const days = Number($("#ap", root).value), cls = $("#ac", root).value;
      const since = days ? Date.now() - days * 86400000 : 0;
      const rows = all.filter((r) => new Date(r.created_at).getTime() >= since);
      $("#asum", root).textContent = `${rows.length} record(s) in this period`;
      if (!rows.length) { $("#abody", root).innerHTML = `<p class="empty">No saved detections in this period. <a href="#/detect">Run a detection</a>.</p>`; return; }
      const byDay = {};
      rows.forEach((r) => { const k = U.dayKey(r.created_at); (byDay[k] = byDay[k] || { records: 0, objects: 0 }); byDay[k].records++; byDay[k].objects += objectsOf(r, cls); });
      const dayKeys = Object.keys(byDay).sort();
      const perClass = U.CLASSES.map((c) => rows.reduce((s, r) => s + ((r.counts && r.counts[c]) || 0), 0));
      const modelIds = ["sneaker", "boots", "sandal", "all"].filter((m) => rows.some((r) => r.model_id === m));
      const recPerModel = modelIds.map((m) => rows.filter((r) => r.model_id === m).length);
      const msPerModel = modelIds.map((m) => Math.round(avg(rows.filter((r) => r.model_id === m).map((r) => Number(r.inference_ms)).filter((n) => !isNaN(n))) || 0));
      const totalObjs = dayKeys.reduce((s, k) => s + byDay[k].objects, 0);
      $("#abody", root).innerHTML = `
        <div class="grid g2">
          <div class="card"><h2>Objects per day ${cls ? "· " + cls : "· all classes"}</h2><div class="chart-box"><canvas id="c1"></canvas></div></div>
          <div class="card"><h2>Objects per class</h2><div class="chart-box"><canvas id="c2"></canvas></div></div>
          <div class="card"><h2>Saved runs per model</h2><div class="chart-box"><canvas id="c3"></canvas></div></div>
          <div class="card"><h2>Average inference time per model (ms)</h2><div class="chart-box"><canvas id="c4"></canvas></div></div>
        </div>
        <div class="card"><h2>Reconcile chart with records</h2>
          <p class="muted small">Every bar in “Objects per day” equals the sum from the saved records of that day.</p>
          <div class="tbl-wrap"><table><thead><tr><th>Day</th><th class="num">Records</th><th class="num">Objects (${cls || "all classes"})</th></tr></thead><tbody>
            ${dayKeys.map((k) => `<tr><td>${k}</td><td class="num">${byDay[k].records}</td><td class="num">${byDay[k].objects}</td></tr>`).join("")}
            <tr><th>Total</th><th class="num">${rows.length}</th><th class="num">${totalObjs}</th></tr></tbody></table></div></div>`;
      const common = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } };
      const col = U.CLASSES.map(U.colorFor);
      charts.push(new Chart($("#c1", root), { type: "bar", data: { labels: dayKeys, datasets: [{ data: dayKeys.map((k) => byDay[k].objects), backgroundColor: cls ? U.colorFor(cls) : "#0f766e" }] }, options: common }));
      charts.push(new Chart($("#c2", root), { type: "bar", data: { labels: U.CLASSES, datasets: [{ data: perClass, backgroundColor: col }] }, options: common }));
      charts.push(new Chart($("#c3", root), { type: "doughnut", data: { labels: modelIds, datasets: [{ data: recPerModel, backgroundColor: ["#14b8a6", "#f59e0b", "#8b5cf6", "#64748b"] }] }, options: { responsive: true, maintainAspectRatio: false } }));
      charts.push(new Chart($("#c4", root), { type: "bar", data: { labels: modelIds, datasets: [{ data: msPerModel, backgroundColor: "#0f766e" }] }, options: common }));
    };
    $("#ap", root).onchange = draw; $("#ac", root).onchange = draw;
    draw();
    U.S.cleanup = () => charts.splice(0).forEach((c) => c.destroy());
  };

  /* ================= MODEL INFORMATION ================= */
  V.models = async function (root) {
    root.innerHTML = `<h1>Models</h1><p class="sub">What each detector is for, what it was trained on and where it struggles.</p><div id="mbody"><p class="muted">Loading…</p></div>`;
    const [cfg, metrics] = await Promise.all([fetchJson("models.json"), fetchJson("metrics.json")]);
    const mm = (metrics && metrics.models) || {};
    $("#mbody", root).innerHTML = `<div class="grid g3">${cfg.models.map((m) => {
      const info = (cfg.info || {})[m.id] || {};
      const ds = (mm[m.id] || {}).dataset;
      return `<div class="card model-card"><h3><span>${m.code} · ${esc(m.title)}</span><span class="dot" style="background:${U.colorFor(m.labels[0])}"></span></h3>
        <dl class="kv">
          <dt>Purpose</dt><dd>${esc(info.purpose || "")}</dd>
          <dt>Classes</dt><dd>${m.labels.map((l, i) => `${i}: ${esc(l)}`).join(", ")}</dd>
          <dt>Architecture</dt><dd>YOLO11n · 320×320 input · ONNX (${esc(m.file)})</dd>
          <dt>Dataset</dt><dd>${ds ? `${ds.total_images} images — train ${ds.train.images}, val ${ds.val.images}, test ${ds.test.images}<br><span class="muted small">${ds.total_boxes} labelled boxes</span>` : '<span class="muted">Not entered yet. Run collect_evidence.py to fill this.</span>'}</dd>
          <dt>Limitations</dt><dd>${esc(info.limitations || "")}</dd>
        </dl></div>`;
    }).join("")}</div>`;
  };

  /* ================= MODEL PERFORMANCE ================= */
  V.performance = async function (root) {
    root.innerHTML = `<h1>Model performance</h1><p class="sub">Evaluation of each checkpoint on its held-out test set, plus inference time measured on this website.</p><div id="pbody"><p class="muted">Loading…</p></div>`;
    const [cfg, metrics] = await Promise.all([fetchJson("models.json"), fetchJson("metrics.json")]);
    const mm = (metrics && metrics.models) || {};
    let rows = [];
    try { rows = await API.listDetections(U.S.session.user.id, isAdmin()); } catch { /* optional */ }
    const have = cfg.models.some((m) => (mm[m.id] || {}).map50 != null);
    $("#pbody", root).innerHTML = `
      ${have ? "" : `<div class="msg warn">Evaluation values have not been added yet. Run <code>tools/collect_evidence.py</code> (evidence kit) and copy the generated <code>metrics.json</code> and <code>metrics/</code> folder into <code>public/</code>.</div>`}
      <div class="card"><div class="tbl-wrap"><table><thead><tr><th>Model</th><th>Test split</th><th>Checkpoint</th><th class="num">Precision</th><th class="num">Recall</th><th class="num">F1</th><th class="num">mAP@0.50</th><th class="num">mAP@0.50–0.95</th><th class="num">Avg. browser time</th></tr></thead><tbody>
        ${cfg.models.map((m) => {
          const x = mm[m.id] || {};
          const t = avg(rows.filter((r) => r.model_id === m.id).map((r) => Number(r.inference_ms)).filter((n) => !isNaN(n)));
          return `<tr><td><strong>${m.code} · ${esc(m.labels[0])}</strong></td><td>${x.split ? esc(x.split) + (x.test_images ? ` (${x.test_images} img)` : "") : "—"}</td><td>${esc(x.checkpoint || "—")}</td>
            <td class="num">${metricFmt(x.precision)}</td><td class="num">${metricFmt(x.recall)}</td><td class="num">${metricFmt(x.f1)}</td><td class="num">${metricFmt(x.map50)}</td><td class="num">${metricFmt(x.map5095)}</td><td class="num">${ms(t)}</td></tr>`;
        }).join("")}</tbody></table></div>
        <p class="muted small">Values are decimals (0–1). Precision, recall and F1 are taken at the evaluator's operating point${((mm.sneaker || {}).conf != null) ? ` (conf ${mm.sneaker.conf}, IoU ${mm.sneaker.iou})` : ""}. “Avg. browser time” is measured in this website from your saved runs (excludes network).</p></div>
      <div class="grid g3">${cfg.models.map((m) => {
        const x = mm[m.id] || {};
        return `<div class="card"><h3>${m.code} · confusion matrix</h3>${x.confusion_matrix ? `<img class="conf-img" src="${esc(x.confusion_matrix)}" alt="Confusion matrix for ${esc(m.labels[0])} model">` : '<p class="muted small">Not available yet.</p>'}</div>`;
      }).join("")}</div>`;
  };
})();
