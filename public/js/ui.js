/* ui.js — small shared helpers (escaping, toasts, drawing, CSV, thumbnails, state). */
(function () {
  const COLORS = { sneaker: "#14b8a6", boots: "#f59e0b", sandal: "#8b5cf6" };
  const CLASSES = ["sneaker", "boots", "sandal"];

  const U = {
    CLASSES,
    colorFor: (l) => COLORS[l] || "#ef4444",
    $: (sel, root) => (root || document).querySelector(sel),
    $$: (sel, root) => Array.from((root || document).querySelectorAll(sel)),
    esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },
    ls: {
      get(k, d) { try { const v = localStorage.getItem("shoe." + k); return v === null ? d : v; } catch { return d; } },
      set(k, v) { try { localStorage.setItem("shoe." + k, v); } catch { /* ignore */ } },
    },
    toast(msg, isErr) {
      const t = document.createElement("div");
      t.className = "toast" + (isErr ? " err" : "");
      t.textContent = msg;
      document.getElementById("toasts").append(t);
      setTimeout(() => t.remove(), isErr ? 7000 : 3500);
    },
    errText(e) { return (e && (e.message || e.error_description)) || String(e); },
    fmtDate: (iso) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    fmtTime: (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    dayKey: (iso) => { const d = new Date(iso); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); },
    chips(counts) {
      const e = Object.entries(counts || {}).filter(([, n]) => n > 0);
      if (!e.length) return '<span class="muted small">none</span>';
      return e.map(([l, n]) => `<span class="chip"><span class="dot" style="background:${U.colorFor(l)}"></span>${U.esc(l)} × ${n}</span>`).join("");
    },
    countBy(dets) { const c = {}; for (const d of dets) c[d.label] = (c[d.label] || 0) + 1; return c; },
    modelTitle(id) {
      const m = (Detector.registry.modes || []).find((x) => x.id === id);
      return m ? m.title : id;
    },

    /* Draw boxes + "label 87%" tags onto a canvas context. */
    drawBoxes(ctx, W, H, dets) {
      const lw = Math.max(2, Math.round(W / 320));
      const fs = Math.max(13, Math.round(W / 55));
      ctx.lineWidth = lw;
      ctx.font = `700 ${fs}px system-ui, sans-serif`;
      ctx.textBaseline = "middle";
      for (const d of dets) {
        const [x1, y1, x2, y2] = d.box;
        const color = U.colorFor(d.label);
        ctx.strokeStyle = color;
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        const text = `${d.label} ${Math.round(d.score * 100)}%`;
        const tw = ctx.measureText(text).width + 12;
        const th = fs + 8;
        const ty = y1 - th >= 0 ? y1 - th : y1;
        const tx = Math.min(x1, W - tw);
        ctx.fillStyle = color;
        ctx.fillRect(tx, ty, tw, th);
        ctx.fillStyle = "#06120f";
        ctx.fillText(text, tx + 6, ty + th / 2 + 1);
      }
    },

    /* Small JPEG data-URL of a canvas (saved with the record so it can be reopened). */
    thumb(canvas, maxW = 480) {
      const s = Math.min(1, maxW / canvas.width);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(canvas.width * s));
      c.height = Math.max(1, Math.round(canvas.height * s));
      c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.72);
    },

    /* Rebuild an annotated canvas from a saved record (thumbnail + stored boxes). */
    renderRecord(rec) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const k = c.width / (rec.img_w || c.width);
          const dets = (rec.detections || []).map((d) => ({ ...d, box: d.box.map((v) => v * k) }));
          U.drawBoxes(ctx, c.width, c.height, dets);
          resolve(c);
        };
        img.onerror = () => reject(new Error("The saved image could not be opened."));
        img.src = rec.thumb || "";
      });
    },

    download(canvas, name) {
      canvas.toBlob((blob) => {
        if (!blob) return U.toast("Could not create the file.", true);
        U.saveBlob(blob, name);
      }, "image/png");
    },
    saveBlob(blob, name) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    },

    csv(rows) {
      const q = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      return rows.map((r) => r.map(q).join(",")).join("\r\n");
    },
    recordsToCsv(rows) {
      const head = ["record_id", "date", "time", "user", "model", "source", "image", "threshold_%", ...CLASSES.map((c) => "count_" + c), "total_objects", "inference_ms"];
      const body = rows.map((r) => [
        r.id, U.fmtDate(r.created_at), U.fmtTime(r.created_at), r.profiles ? r.profiles.email : "", r.model_id, r.source, r.image_name,
        Math.round(r.threshold * 100), ...CLASSES.map((c) => (r.counts && r.counts[c]) || 0), r.total, r.inference_ms == null ? "" : Math.round(r.inference_ms),
      ]);
      return "\ufeff" + U.csv([head, ...body]);
    },

    /* App-wide state shared between views */
    S: { session: null, profile: null, cleanup: null, reportRows: [], reportMeta: null, historyFilters: null, simulateFail: false },
  };
  window.U = U;
})();
