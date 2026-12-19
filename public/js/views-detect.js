/* views-detect.js — the Detect page: single image, batch upload and live camera. */
(function () {
  const { $, esc, toast } = U;
  const V = (window.V = window.V || {});
  const MAX_BYTES = 15 * 1024 * 1024;
  const OK_TYPES = ["image/jpeg", "image/png", "image/webp"];
  const warmed = new Set();

  /* Run the selected detector. Timing covers pre-processing + model run + post-processing in the
     browser. It does NOT include downloading the model or saving to the database. */
  async function runDetect(canvas, modeId, thrPct) {
    const mode = Detector.registry.modes.find((m) => m.id === modeId);
    await Promise.all(mode.models.map((id) => Detector.loadModel(id)));
    if (!warmed.has(modeId)) {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      await Detector.detect(c, 64, 64, { modelIds: mode.models, conf: 0.99, oneLabelPerObject: false });
      warmed.add(modeId);
    }
    if (U.S.simulateFail) throw new Error("Simulated processing failure (diagnostic switch is on).");
    const t = performance.now();
    const dets = await Detector.detect(canvas, canvas.width, canvas.height, {
      modelIds: mode.models, conf: thrPct / 100, oneLabelPerObject: modeId === "all",
    });
    return { dets, ms: performance.now() - t };
  }
  V.runDetect = runDetect;

  function toRecord(item, modeId, thrPct, source) {
    return {
      model_id: modeId,
      source,
      image_name: item.name,
      threshold: thrPct / 100,
      img_w: item.src.width,
      img_h: item.src.height,
      counts: U.countBy(item.dets),
      total: item.dets.length,
      detections: item.dets.map((d) => ({ label: d.label, score: +d.score.toFixed(4), box: d.box.map((v) => Math.round(v * 10) / 10) })),
      inference_ms: +item.ms.toFixed(1),
      thumb: U.thumb(item.src),
    };
  }

  function loadImageToCanvas(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 1600;
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("could not be read as an image (the file may be damaged)")); };
      img.src = url;
    });
  }

  V.detect = async function (root) {
    const modes = Detector.registry.modes;
    const isAdmin = U.S.profile.role === "admin";
    root.innerHTML = `
      <h1>Detect shoes</h1>
      <p class="sub">Pick a model, then upload one or more images or use the live camera. Detection runs in your browser.</p>
      <div class="split">
        <section>
          <div class="tabs inline" role="tablist" style="margin-bottom:14px">
            <button role="tab" id="t-img" aria-selected="true">Images</button>
            <button role="tab" id="t-cam" aria-selected="false">Live camera</button>
          </div>

          <div id="pane-img">
            <div class="row" style="margin-bottom:10px">
              <label class="btn primary file">Choose image(s)<input type="file" id="files" multiple accept="image/jpeg,image/png,image/webp"></label>
              <span class="muted small">JPG, PNG or WebP · max 15 MB each · choose several for a batch</span>
            </div>
            <div id="imgMsgs"></div>
            <div class="results" id="results"></div>
            <p class="empty" id="imgEmpty">No images yet. Choose one or more images to start.</p>
          </div>

          <div id="pane-cam" hidden>
            <div class="stage" id="stage">
              <canvas id="live" width="1280" height="720" aria-label="Live camera with detections"></canvas>
              <div class="placeholder"><p class="big">Point your camera at a shoe</p><p>Press <strong>Start camera</strong> and allow access. Video stays on this device.</p></div>
              <div class="hud" id="hud" hidden><span id="hudFps">– FPS</span><span id="hudMs">– ms</span></div>
            </div>
            <div class="row" style="margin-top:12px">
              <button class="btn primary" id="camBtn">Start camera</button>
              <button class="btn" id="camSave" disabled>Save this detection</button>
              <select id="camSel" aria-label="Camera" disabled><option>Default camera</option></select>
            </div>
            <div id="camMsgs"></div>
          </div>
        </section>

        <aside>
          <div class="card">
            <h2>Settings</h2>
            <label class="field"><span>Model</span>
              <select id="mode">${modes.map((m) => `<option value="${m.id}">${esc(m.title)}</option>`).join("")}</select></label>
            <label class="field"><span>Confidence threshold <output id="thrOut"></output></span>
              <input type="range" id="thr" min="5" max="95" step="5"></label>
            <label class="check" id="autoRow"><input type="checkbox" id="auto"> Save image results to history automatically</label>
            <label class="check" id="mirRow" hidden><input type="checkbox" id="mirror"> Mirror camera view</label>
            ${isAdmin ? `<label class="check"><input type="checkbox" id="sim"> Diagnostics: simulate a processing failure</label>` : ""}
          </div>
          <div class="card">
            <h2>Current detections <span class="badge" id="liveTotal">0</span></h2>
            <div id="liveCounts" class="legend"><span class="muted small">Nothing detected yet.</span></div>
            <p class="muted small" id="timeNote">Inference time = pre-processing + model + post-processing in this browser. It excludes network and database time.</p>
          </div>
        </aside>
      </div>`;

    const el = {
      tImg: $("#t-img", root), tCam: $("#t-cam", root), paneImg: $("#pane-img", root), paneCam: $("#pane-cam", root),
      files: $("#files", root), results: $("#results", root), imgMsgs: $("#imgMsgs", root), imgEmpty: $("#imgEmpty", root),
      mode: $("#mode", root), thr: $("#thr", root), thrOut: $("#thrOut", root), auto: $("#auto", root), mirror: $("#mirror", root),
      mirRow: $("#mirRow", root), autoRow: $("#autoRow", root), liveCounts: $("#liveCounts", root), liveTotal: $("#liveTotal", root),
      stage: $("#stage", root), live: $("#live", root), hud: $("#hud", root), hudFps: $("#hudFps", root), hudMs: $("#hudMs", root),
      camBtn: $("#camBtn", root), camSave: $("#camSave", root), camSel: $("#camSel", root), camMsgs: $("#camMsgs", root), sim: $("#sim", root),
    };

    el.mode.value = modes.some((m) => m.id === U.ls.get("mode", "sneaker")) ? U.ls.get("mode", "sneaker") : modes[0].id;
    el.thr.value = U.ls.get("thr", "40");
    el.thrOut.textContent = el.thr.value + "%";
    el.auto.checked = U.ls.get("auto", "1") === "1";
    if (el.sim) { el.sim.checked = U.S.simulateFail; el.sim.onchange = () => (U.S.simulateFail = el.sim.checked); }

    const thr = () => Number(el.thr.value);
    const showCounts = (dets) => {
      el.liveTotal.textContent = String(dets.length);
      el.liveCounts.innerHTML = dets.length ? U.chips(U.countBy(dets)) : '<span class="muted small">Nothing detected yet.</span>';
    };
    const msg = (box, text, kind, retry) => {
      const d = document.createElement("div");
      d.className = "msg " + (kind || "err");
      d.textContent = text;
      if (retry) { const b = document.createElement("button"); b.className = "btn sm"; b.style.marginLeft = "10px"; b.textContent = "Try again"; b.onclick = retry; d.append(b); }
      box.append(d);
    };

    /* ---------- IMAGES / BATCH ---------- */
    let items = [];
    let nextId = 1;

    function renderCard(item) {
      let card = item.card;
      if (!card) {
        card = item.card = document.createElement("article");
        card.className = "res-card";
        el.results.append(card);
      }
      const out = document.createElement("canvas");
      out.width = item.src.width; out.height = item.src.height;
      const ctx = out.getContext("2d");
      ctx.drawImage(item.src, 0, 0);
      U.drawBoxes(ctx, out.width, out.height, item.dets);
      item.out = out;
      const counts = U.countBy(item.dets);
      card.innerHTML = `
        <div class="cv"></div>
        <div class="body">
          <h3>${esc(item.name)}</h3>
          <div class="muted small">${esc(U.modelTitle(item.modeId))} · threshold ${item.thr}% · <strong>${Math.round(item.ms)} ms</strong></div>
          ${item.dets.length
            ? `<div class="legend" style="margin-top:6px">${U.chips(counts)}</div><div class="small">${item.dets.length} object${item.dets.length === 1 ? "" : "s"} detected</div>`
            : `<div class="zero"><strong>No shoes detected</strong> above the ${item.thr}% threshold. 0 objects displayed. Try a lower threshold or a clearer image.</div>`}
          <div class="row" style="margin-top:10px">
            <span class="status small ${item.saved ? "" : "muted"}">${item.saved ? "✓ Saved to history" : "Not saved"}</span>
            <button class="btn sm" data-a="save" ${item.saved ? "disabled" : ""}>Save to history</button>
            <button class="btn sm" data-a="dl">Download annotated image</button>
          </div>
        </div>`;
      card.querySelector(".cv").append(out);
      card.querySelector('[data-a="dl"]').onclick = () => U.download(out, "detected-" + item.name.replace(/\.[^.]+$/, "") + ".png");
      card.querySelector('[data-a="save"]').onclick = () => saveItem(item);
    }

    async function saveItem(item) {
      try {
        const rec = toRecord(item, item.modeId, item.thr, item.source);
        await API.saveDetection(rec);
        item.saved = true;
        renderCard(item);
      } catch (e) {
        toast("Could not save: " + U.errText(e), true);
      }
    }

    async function detectItem(item, autosave) {
      item.modeId = el.mode.value;
      item.thr = thr();
      const r = await runDetect(item.src, item.modeId, item.thr);
      item.dets = r.dets; item.ms = r.ms; item.saved = false;
      renderCard(item);
      if (autosave) await saveItem(item);
    }

    function syncSummary() {
      el.imgEmpty.hidden = items.length > 0;
      const all = items.flatMap((i) => i.dets || []);
      showCounts(all);
    }

    async function handleFiles(fileList) {
      el.imgMsgs.innerHTML = "";
      const files = Array.from(fileList);
      if (!files.length) return;
      const good = [];
      for (const f of files) {
        if (!OK_TYPES.includes(f.type)) msg(el.imgMsgs, `"${f.name}" was skipped: unsupported file type. Use JPG, PNG or WebP images.`);
        else if (f.size > MAX_BYTES) msg(el.imgMsgs, `"${f.name}" was skipped: larger than 15 MB.`);
        else if (f.size === 0) msg(el.imgMsgs, `"${f.name}" was skipped: the file is empty.`);
        else good.push(f);
      }
      if (!good.length) return;
      el.results.innerHTML = "";
      items = [];
      const source = good.length > 1 ? "batch" : "upload";
      const failed = [];
      for (const f of good) {
        const item = { id: nextId++, name: f.name, source, dets: [], ms: 0 };
        try {
          item.src = await loadImageToCanvas(f);
        } catch (e) {
          msg(el.imgMsgs, `"${f.name}" ${U.errText(e)}.`);
          continue;
        }
        items.push(item);
        const ph = (item.card = document.createElement("article"));
        ph.className = "res-card";
        ph.innerHTML = `<div class="body"><h3>${esc(item.name)}</h3><p class="muted small">Detecting…</p></div>`;
        el.results.append(ph);
        try {
          await detectItem(item, el.auto.checked);
        } catch (e) {
          console.error(e);
          failed.push(item);
          ph.innerHTML = `<div class="body"><h3>${esc(item.name)}</h3><div class="msg err">Processing failed: ${esc(U.errText(e))}</div></div>`;
        }
      }
      if (failed.length) {
        msg(el.imgMsgs, `${failed.length} image(s) could not be processed. Nothing was lost; you can retry.`, "err", async () => {
          el.imgMsgs.innerHTML = "";
          for (const it of failed.splice(0)) {
            try { await detectItem(it, el.auto.checked); } catch (e) { failed.push(it); msg(el.imgMsgs, `Still failing: ${U.errText(e)}`); }
          }
          syncSummary();
        });
      }
      syncSummary();
      if (good.length > 1) toast(`Batch finished: ${items.length} image(s).`);
    }

    async function rerunAll() {
      if (!items.length) return;
      el.imgMsgs.innerHTML = "";
      for (const it of items) {
        try { await detectItem(it, false); } catch (e) { msg(el.imgMsgs, `Processing failed for "${it.name}": ${U.errText(e)}`); }
      }
      syncSummary();
    }

    el.files.onchange = () => { handleFiles(el.files.files); el.files.value = ""; };

    /* ---------- LIVE CAMERA ---------- */
    const video = document.createElement("video");
    video.playsInline = true; video.muted = true;
    const frame = document.createElement("canvas");
    const fctx = frame.getContext("2d");
    const lctx = el.live.getContext("2d");
    const cam = { stream: null, running: false, dets: [], raf: 0, mirror: true, frames: 0, t0: 0, ms: 0 };

    function paint() {
      if (!cam.running) return;
      const W = el.live.width, H = el.live.height;
      if (video.readyState >= 2) {
        fctx.save();
        if (cam.mirror) { fctx.translate(W, 0); fctx.scale(-1, 1); }
        fctx.drawImage(video, 0, 0, W, H);
        fctx.restore();
        lctx.drawImage(frame, 0, 0);
        U.drawBoxes(lctx, W, H, cam.dets);
      }
      cam.raf = requestAnimationFrame(paint);
    }

    async function inferLoop() {
      const mode0 = el.mode.value;
      while (cam.running) {
        if (video.readyState < 2 || document.hidden) { await new Promise((r) => setTimeout(r, 100)); continue; }
        try {
          const r = await runDetect(frame, el.mode.value, thr());
          cam.dets = r.dets; cam.ms = r.ms;
        } catch (e) {
          console.error(e);
          el.camMsgs.innerHTML = "";
          msg(el.camMsgs, "Live detection stopped: " + U.errText(e), "err", () => { el.camMsgs.innerHTML = ""; startCam(); });
          await stopCam(true);
          return;
        }
        cam.frames++;
        const now = performance.now();
        if (now - cam.t0 >= 1000) {
          el.hudFps.textContent = Math.round((cam.frames * 1000) / (now - cam.t0)) + " FPS";
          el.hudMs.textContent = Math.round(cam.ms) + " ms";
          cam.frames = 0; cam.t0 = now;
        }
        showCounts(cam.dets);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    async function fillCams() {
      try {
        const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
        const cur = cam.stream && cam.stream.getVideoTracks()[0].getSettings().deviceId;
        el.camSel.innerHTML = "";
        devs.forEach((d, i) => {
          const o = document.createElement("option");
          o.value = d.deviceId; o.textContent = d.label || "Camera " + (i + 1);
          if (d.deviceId === cur) o.selected = true;
          el.camSel.append(o);
        });
        el.camSel.disabled = devs.length < 2;
      } catch { /* optional */ }
    }

    async function startCam(deviceId) {
      el.camMsgs.innerHTML = "";
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        msg(el.camMsgs, "The camera needs a secure page. Open this site with https:// (or http://localhost). You can still upload images.");
        return;
      }
      el.camBtn.disabled = true;
      try {
        cam.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                          : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (e) {
        el.camBtn.disabled = false;
        const m = {
          NotAllowedError: "Camera access was denied. Allow the camera in your browser's address bar, then press Start camera again. You can still upload images.",
          NotFoundError: "No camera was found on this device. You can upload images instead.",
          NotReadableError: "The camera is being used by another app. Close that app and try again.",
          OverconstrainedError: "That camera is not available. Pick another camera.",
        }[e.name] || "The camera could not be started: " + U.errText(e);
        msg(el.camMsgs, m, "err", () => startCam());
        return;
      }
      video.srcObject = cam.stream;
      try { await video.play(); } catch { /* muted autoplay is allowed */ }
      await new Promise((r) => (video.videoWidth ? r() : video.addEventListener("loadedmetadata", r, { once: true })));
      const s = cam.stream.getVideoTracks()[0].getSettings();
      el.live.width = frame.width = video.videoWidth;
      el.live.height = frame.height = video.videoHeight;
      const back = s.facingMode === "environment";
      el.mirror.checked = U.ls.get("mirror-" + (back ? "b" : "f"), back ? "0" : "1") === "1";
      cam.mirror = el.mirror.checked;
      el.stage.classList.add("on"); el.hud.hidden = false;
      el.camBtn.textContent = "Stop camera"; el.camBtn.classList.remove("primary"); el.camBtn.classList.add("danger");
      el.camBtn.disabled = false; el.camSave.disabled = false;
      cam.running = true; cam.dets = []; cam.frames = 0; cam.t0 = performance.now();
      await fillCams();
      paint();
      msg(el.camMsgs, "Loading the detector…", "ok");
      try { await runDetect(frame, el.mode.value, thr()); } catch (e) { /* surfaced by the loop */ }
      el.camMsgs.innerHTML = "";
      inferLoop();
    }

    async function stopCam(keepMsgs) {
      cam.running = false;
      cancelAnimationFrame(cam.raf);
      if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop());
      cam.stream = null; video.srcObject = null;
      el.stage.classList.remove("on"); el.hud.hidden = true;
      el.camBtn.textContent = "Start camera"; el.camBtn.classList.add("primary"); el.camBtn.classList.remove("danger");
      el.camBtn.disabled = false; el.camSave.disabled = true;
      cam.dets = [];
      if (!keepMsgs) el.camMsgs.innerHTML = "";
      showCounts([]);
    }

    el.camBtn.onclick = () => (cam.running ? stopCam() : startCam(!el.camSel.disabled && el.camSel.value ? el.camSel.value : undefined));
    el.camSel.onchange = async () => { if (cam.running) { await stopCam(); await startCam(el.camSel.value); } };
    el.mirror.onchange = () => {
      cam.mirror = el.mirror.checked;
      const back = cam.stream && cam.stream.getVideoTracks()[0].getSettings().facingMode === "environment";
      U.ls.set("mirror-" + (back ? "b" : "f"), el.mirror.checked ? "1" : "0");
    };
    el.camSave.onclick = async () => {
      if (!cam.running) return;
      const snap = document.createElement("canvas");
      snap.width = frame.width; snap.height = frame.height;
      snap.getContext("2d").drawImage(frame, 0, 0);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const item = { name: "camera-" + stamp, src: snap, dets: cam.dets.slice(), ms: cam.ms };
      try {
        await API.saveDetection(toRecord(item, el.mode.value, thr(), "camera"));
        toast(`Saved: ${item.dets.length} object(s) from the camera frame.`);
      } catch (e) { toast("Could not save: " + U.errText(e), true); }
    };

    /* ---------- shared controls ---------- */
    el.mode.onchange = async () => {
      U.ls.set("mode", el.mode.value);
      showCounts([]);
      if (cam.running) { cam.dets = []; try { await runDetect(frame, el.mode.value, thr()); } catch (e) { /* loop reports */ } }
      else rerunAll();
    };
    el.thr.oninput = () => { el.thrOut.textContent = el.thr.value + "%"; U.ls.set("thr", el.thr.value); };
    el.thr.onchange = () => { if (!cam.running) rerunAll(); };
    el.auto.onchange = () => U.ls.set("auto", el.auto.checked ? "1" : "0");

    function showTab(which) {
      const camTab = which === "cam";
      el.tImg.setAttribute("aria-selected", String(!camTab));
      el.tCam.setAttribute("aria-selected", String(camTab));
      el.paneImg.hidden = camTab; el.paneCam.hidden = !camTab;
      el.mirRow.hidden = !camTab; el.autoRow.hidden = camTab;
      if (!camTab && cam.running) stopCam();
      showCounts(camTab ? [] : items.flatMap((i) => i.dets || []));
    }
    el.tImg.onclick = () => showTab("img");
    el.tCam.onclick = () => showTab("cam");
    if (location.hash.includes("camera")) showTab("cam");

    U.S.cleanup = () => { cam.running = false; cancelAnimationFrame(cam.raf); if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop()); };
  };
})();
