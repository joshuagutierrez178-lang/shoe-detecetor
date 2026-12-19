/* detector.js — runs YOLO11 ONNX models in the browser with onnxruntime-web.
 *
 * Pipeline (same as the deployment manual, pages 16-17):
 *   letterbox to 320x320 (gray padding) -> RGB /255 -> [1,3,320,320] float32
 *   -> model -> output [1, 4+classes, 2100] (cx, cy, w, h, class scores)
 *   -> threshold -> undo padding/scale -> per-class NMS (IoU 0.45)
 */
(function () {
  const ort = window.ort;
  const SIZE = 320;
  const AREA = SIZE * SIZE;

  ort.env.wasm.wasmPaths = new URL("vendor/", document.baseURI).href;
  ort.env.wasm.proxy = false;
  // Multiple threads only work on cross-origin-isolated pages (npm start enables this).
  ort.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2))
    : 1;

  const registry = { models: {}, modes: [] };
  const sessions = new Map(); // model id -> Promise<InferenceSession>

  const lbCanvas = document.createElement("canvas");
  lbCanvas.width = lbCanvas.height = SIZE;
  const lbCtx = lbCanvas.getContext("2d", { willReadFrequently: true });
  const inputData = new Float32Array(3 * AREA);

  async function init() {
    const res = await fetch("models.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("Could not load models.json");
    const json = await res.json();
    registry.modes = json.modes;
    registry.models = Object.fromEntries(json.models.map((m) => [m.id, m]));
    return registry;
  }

  function loadModel(id) {
    if (!sessions.has(id)) {
      const model = registry.models[id];
      const p = ort.InferenceSession.create(model.file, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      }).catch((err) => {
        sessions.delete(id); // allow a retry
        throw err;
      });
      sessions.set(id, p);
    }
    return sessions.get(id);
  }

  function prepare(source, sw, sh) {
    const scale = Math.min(SIZE / sw, SIZE / sh);
    const nw = Math.round(sw * scale);
    const nh = Math.round(sh * scale);
    const padX = Math.floor((SIZE - nw) / 2);
    const padY = Math.floor((SIZE - nh) / 2);
    lbCtx.fillStyle = "rgb(114,114,114)";
    lbCtx.fillRect(0, 0, SIZE, SIZE);
    lbCtx.imageSmoothingEnabled = true;
    lbCtx.imageSmoothingQuality = "high";
    lbCtx.drawImage(source, 0, 0, sw, sh, padX, padY, nw, nh);
    const px = lbCtx.getImageData(0, 0, SIZE, SIZE).data;
    for (let i = 0, p = 0; i < AREA; i++, p += 4) {
      inputData[i] = px[p] / 255;
      inputData[AREA + i] = px[p + 1] / 255;
      inputData[2 * AREA + i] = px[p + 2] / 255;
    }
    return { scale, padX, padY, sw, sh };
  }

  function iou(a, b) {
    const x1 = Math.max(a[0], b[0]);
    const y1 = Math.max(a[1], b[1]);
    const x2 = Math.min(a[2], b[2]);
    const y2 = Math.min(a[3], b[3]);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
    return union <= 0 ? 0 : inter / union;
  }

  // Greedy NMS. If `perClass` is true, only boxes of the same class suppress each other.
  function nms(dets, threshold, perClass) {
    const sorted = dets.slice().sort((a, b) => b.score - a.score);
    const keep = [];
    for (const d of sorted) {
      let ok = true;
      for (const k of keep) {
        if (perClass && (k.modelId !== d.modelId || k.cls !== d.cls)) continue;
        if (iou(k.box, d.box) > threshold) {
          ok = false;
          break;
        }
      }
      if (ok) keep.push(d);
    }
    return keep;
  }

  function decode(output, model, prep, conf) {
    const dims = output.dims; // [1, 4+nc, N]
    const data = output.data;
    const channels = dims[1];
    const n = dims[2];
    const nc = channels - 4;
    const out = [];
    for (let i = 0; i < n; i++) {
      let best = -1;
      let bestScore = conf;
      for (let c = 0; c < nc; c++) {
        const s = data[(4 + c) * n + i];
        if (s >= bestScore) {
          bestScore = s;
          best = c;
        }
      }
      if (best < 0) continue;
      const cx = data[i];
      const cy = data[n + i];
      const w = data[2 * n + i];
      const h = data[3 * n + i];
      let x1 = (cx - w / 2 - prep.padX) / prep.scale;
      let y1 = (cy - h / 2 - prep.padY) / prep.scale;
      let x2 = (cx + w / 2 - prep.padX) / prep.scale;
      let y2 = (cy + h / 2 - prep.padY) / prep.scale;
      x1 = Math.max(0, Math.min(prep.sw, x1));
      x2 = Math.max(0, Math.min(prep.sw, x2));
      y1 = Math.max(0, Math.min(prep.sh, y1));
      y2 = Math.max(0, Math.min(prep.sh, y2));
      if (x2 - x1 < 2 || y2 - y1 < 2) continue;
      out.push({
        box: [x1, y1, x2, y2],
        score: bestScore,
        cls: best,
        label: model.labels[best] || "class " + best,
        modelId: model.id,
      });
    }
    return nms(out, 0.45, true);
  }

  /**
   * Detect objects in `source` (canvas / image / video).
   * opts: { modelIds: string[], conf: number, oneLabelPerObject: boolean }
   */
  async function detect(source, sw, sh, opts) {
    const prep = prepare(source, sw, sh);
    let all = [];
    for (const id of opts.modelIds) {
      const session = await loadModel(id);
      const tensor = new ort.Tensor("float32", inputData, [1, 3, SIZE, SIZE]);
      const result = await session.run({ [session.inputNames[0]]: tensor });
      all = all.concat(decode(result[session.outputNames[0]], registry.models[id], prep, opts.conf));
    }
    if (opts.oneLabelPerObject && (opts.modelIds.length > 1 || all.length > 1)) {
      // class-agnostic NMS: if two labels sit on the same object keep the best one
      all = nms(all, 0.6, false);
    }
    return all.sort((a, b) => b.score - a.score);
  }

  window.Detector = { init, loadModel, detect, registry };
})();
