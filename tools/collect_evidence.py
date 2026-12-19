"""
collect_evidence.py  -  gathers the DATA evidence for the Machine Learning exam, automatically.

For each model it produces (in the output folder):
  * image counts per split, boxes per class per split, images containing each class, negative images
  * label checks: missing label files, orphan labels, invalid coordinates, duplicate boxes, bad class IDs
  * leakage check: identical images appearing in more than one split (by file hash)
  * the class mapping (from data.yaml) and one labelled sample image per class (boxes drawn) + its label file excerpt
  * test-set evaluation with YOLO: precision, recall, F1, mAP50, mAP50-95, per-class values, confusion matrix
  * copies of your training run files (results.csv, args.yaml, results.png, ...) if you give --run
  * environment info: OS, CPU, RAM, GPU, Python / ultralytics / torch versions

Run it ONCE PER MODEL from the Anaconda Prompt (detectorlab environment):

  python collect_evidence.py --name sneaker --data C:\\path\\to\\sneaker\\data.yaml --weights C:\\path\\to\\sneaker.pt --run C:\\path\\to\\runs\\sneaker

  (repeat with --name boots ... and --name sandal ...)

Optional:  --site C:\\ml-lab\\shoe-detector-supabase   -> also writes public/metrics.json + public/metrics/*.png for the website
           --out evidence                              -> output folder (default: evidence)
           --imgsz 320  --conf 0.001  --iou 0.6        -> evaluation settings (defaults shown)
"""
import argparse, hashlib, json, os, platform, shutil, sys
from pathlib import Path

IMG_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def load_yaml(p):
    import yaml
    with open(p, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def resolve_split_dirs(yaml_path, cfg, split):
    """Return list of image directories for a split (train/val/test)."""
    val = cfg.get(split)
    if not val:
        return []
    root = Path(cfg.get("path", yaml_path.parent))
    if not root.is_absolute():
        root = (yaml_path.parent / root).resolve()
    vals = val if isinstance(val, list) else [val]
    out = []
    for v in vals:
        p = Path(v)
        out.append(p if p.is_absolute() else (root / p).resolve())
    return out


def label_path_for(img_path):
    parts = list(img_path.parts)
    for i in range(len(parts) - 1, -1, -1):
        if parts[i] == "images":
            parts[i] = "labels"
            break
    return Path(*parts).with_suffix(".txt")


def list_images(dirs):
    files = []
    for d in dirs:
        if d.is_file() and d.suffix == ".txt":          # a text file listing images
            files += [Path(l.strip()) for l in d.read_text().splitlines() if l.strip()]
        elif d.is_dir():
            files += sorted(p for p in d.rglob("*") if p.suffix.lower() in IMG_EXT)
    return files


def sha1(p):
    h = hashlib.sha1()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_labels(lp):
    rows, bad = [], 0
    if not lp.exists():
        return None, 0
    for line in lp.read_text().splitlines():
        s = line.split()
        if not s:
            continue
        try:
            c = int(float(s[0])); x, y, w, h = map(float, s[1:5])
            if len(s) != 5 or not (0 <= x <= 1 and 0 <= y <= 1 and 0 < w <= 1 and 0 < h <= 1):
                bad += 1
            rows.append((c, x, y, w, h))
        except Exception:
            bad += 1
    return rows, bad


def analyse_dataset(yaml_path, names, out_dir):
    cfg = load_yaml(yaml_path)
    result = {"splits": {}, "checks": {}, "classes": names}
    hashes = {}
    per_class_images = {n: set() for n in names.values()}
    sample = {}   # class name -> (img, label)
    miss_lbl = orphan = invalid = dups = badcls = 0
    for split in ("train", "val", "test"):
        dirs = resolve_split_dirs(yaml_path, cfg, split)
        imgs = list_images(dirs)
        boxes = {n: 0 for n in names.values()}
        imgs_with = {n: 0 for n in names.values()}
        negatives = 0
        for im in imgs:
            hashes.setdefault(sha1(im), []).append((split, im.name))
            lp = label_path_for(im)
            rows, bad = read_labels(lp)
            if rows is None:
                miss_lbl += 1; negatives += 0
                continue
            invalid += bad
            if not rows:
                negatives += 1
            seen = set(); seen_boxes = set()
            for (c, x, y, w, h) in rows:
                if c not in names:
                    badcls += 1; continue
                key = (c, round(x, 4), round(y, 4), round(w, 4), round(h, 4))
                if key in seen_boxes:
                    dups += 1
                seen_boxes.add(key)
                boxes[names[c]] += 1
                if names[c] not in seen:
                    seen.add(names[c]); imgs_with[names[c]] += 1
                    per_class_images[names[c]].add((split, im.name))
                    if names[c] not in sample and split == "train":
                        sample[names[c]] = (im, lp)
        if split != "test" or imgs:
            pass
        lbl_dir = label_path_for(imgs[0]).parent if imgs else None
        # orphan label files = labels without an image
        if lbl_dir and lbl_dir.is_dir():
            stems = {p.stem for p in imgs}
            orphan += sum(1 for t in lbl_dir.glob("*.txt") if t.stem not in stems)
        result["splits"][split] = {
            "image_dirs": [str(d) for d in dirs], "images": len(imgs),
            "boxes": sum(boxes.values()), "boxes_per_class": boxes,
            "images_with_class": imgs_with, "negative_images": negatives,
        }
    total_images = sum(s["images"] for s in result["splits"].values())
    total_boxes = sum(s["boxes"] for s in result["splits"].values())
    leaks = [v for v in hashes.values() if len({s for s, _ in v}) > 1]
    result["total_images"] = total_images
    result["total_boxes"] = total_boxes
    result["split_percent"] = {k: round(100 * v["images"] / total_images, 1) if total_images else 0 for k, v in result["splits"].items()}
    result["images_with_class_unique"] = {n: len(s) for n, s in per_class_images.items()}
    result["checks"] = {
        "images_missing_label_file": miss_lbl, "label_files_without_image": orphan,
        "invalid_coordinates_or_format": invalid, "duplicate_boxes_in_same_image": dups,
        "boxes_with_unknown_class_id": badcls, "identical_images_across_splits": len(leaks),
        "identical_image_examples": [v[:3] for v in leaks[:5]],
    }
    return result, sample, cfg


def draw_sample(img_path, lbl_path, names, dst):
    from PIL import Image, ImageDraw
    im = Image.open(img_path).convert("RGB")
    d = ImageDraw.Draw(im)
    W, H = im.size
    for c, x, y, w, h in read_labels(lbl_path)[0] or []:
        x1, y1, x2, y2 = (x - w / 2) * W, (y - h / 2) * H, (x + w / 2) * W, (y + h / 2) * H
        d.rectangle([x1, y1, x2, y2], outline=(20, 184, 166), width=max(2, W // 250))
        d.text((x1 + 3, max(0, y1 - 12)), f"{c}:{names.get(c, '?')}", fill=(20, 184, 166))
    im.save(dst)


def env_info():
    info = {"os": platform.platform(), "python": sys.version.split()[0], "machine": platform.machine(), "processor": platform.processor()}
    try:
        import psutil
        info["cpu_cores_physical"] = psutil.cpu_count(logical=False); info["cpu_threads"] = psutil.cpu_count()
        info["ram_gb"] = round(psutil.virtual_memory().total / 1e9, 1)
    except Exception:
        info["cpu_threads"] = os.cpu_count()
    try:
        import cpuinfo; info["cpu_name"] = cpuinfo.get_cpu_info().get("brand_raw")
    except Exception:
        pass
    for mod in ("ultralytics", "torch", "torchvision", "onnx", "onnxruntime", "numpy", "PIL"):
        try:
            m = __import__(mod); info[mod] = getattr(m, "__version__", "?")
        except Exception:
            pass
    try:
        import torch
        info["cuda_available"] = bool(torch.cuda.is_available())
        if torch.cuda.is_available():
            info["gpu"] = torch.cuda.get_device_name(0)
    except Exception:
        pass
    return info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True, help="model name, e.g. sneaker / boots / sandal")
    ap.add_argument("--data", required=True, help="that model's data.yaml")
    ap.add_argument("--weights", required=True, help="that model's trained .pt (the chosen best.pt)")
    ap.add_argument("--run", help="that model's training run folder (contains results.csv, args.yaml ...)")
    ap.add_argument("--out", default="evidence")
    ap.add_argument("--site", help="website folder; writes public/metrics.json and public/metrics/")
    ap.add_argument("--imgsz", type=int, default=320)
    ap.add_argument("--conf", type=float, default=0.001)
    ap.add_argument("--iou", type=float, default=0.6)
    ap.add_argument("--split", default="test", choices=["test", "val"])
    a = ap.parse_args()

    out = Path(a.out) / a.name
    out.mkdir(parents=True, exist_ok=True)
    yaml_path = Path(a.data).resolve()
    from ultralytics import YOLO
    model = YOLO(a.weights)
    names = {int(k): v for k, v in model.names.items()}
    print(f"[{a.name}] classes in weights: {names}")

    # 1) dataset accounting ---------------------------------------------------
    ds, sample, cfg = analyse_dataset(yaml_path, names, out)
    ds_names = cfg.get("names")
    if isinstance(ds_names, list): ds_names = dict(enumerate(ds_names))
    ds["names_in_data_yaml"] = ds_names
    ds["class_mapping_matches_weights"] = (ds_names is not None and {int(k): v for k, v in ds_names.items()} == names)
    shutil.copy(yaml_path, out / "data.yaml")
    sdir = out / "labeled_samples"; sdir.mkdir(exist_ok=True)
    ds["samples"] = {}
    for cname, (im, lp) in sample.items():
        dst = sdir / f"{a.name}_{cname}_{im.stem}_boxes.jpg"
        draw_sample(im, lp, names, dst)
        shutil.copy(im, sdir / im.name); shutil.copy(lp, sdir / lp.name)
        ds["samples"][cname] = {"image": im.name, "label_file": lp.name, "split": "train", "label_excerpt": lp.read_text().splitlines()[:5], "annotated": dst.name}

    # 2) evaluation on the held-out split ---------------------------------------
    split = a.split
    if ds["splits"].get(split, {}).get("images", 0) == 0:
        print(f"WARNING: no images in '{split}' split; falling back to 'val'."); split = "val"
    print(f"[{a.name}] evaluating on '{split}' split ({ds['splits'][split]['images']} images) ...")
    # evaluate from a copy of data.yaml with absolute paths, so it works from any folder
    import yaml
    resolved = dict(cfg)
    root_abs = Path(cfg.get("path", yaml_path.parent))
    resolved["path"] = str(root_abs if root_abs.is_absolute() else (yaml_path.parent / root_abs).resolve())
    if ds_names is not None:
        resolved["names"] = ds_names
    resolved_yaml = out / "data_resolved.yaml"
    resolved_yaml.write_text(yaml.safe_dump(resolved))
    res = model.val(data=str(resolved_yaml), split=split, imgsz=a.imgsz, conf=a.conf, iou=a.iou, plots=True,
                    project=str(out.resolve()), name="evaluation", exist_ok=True, verbose=False)
    b = res.box
    p, r = float(b.mp), float(b.mr)
    metrics = {
        "split": split, "test_images": ds["splits"][split]["images"], "checkpoint": os.path.basename(a.weights),
        "conf": a.conf, "iou": a.iou, "imgsz": a.imgsz,
        "precision": round(p, 4), "recall": round(r, 4), "f1": round(2 * p * r / (p + r), 4) if p + r else 0.0,
        "map50": round(float(b.map50), 4), "map5095": round(float(b.map), 4),
        "per_class": {},
        "speed_ms_per_image": {k: round(float(v), 2) for k, v in (res.speed or {}).items()},
    }
    try:
        for i, ci in enumerate(b.ap_class_index):
            metrics["per_class"][names[int(ci)]] = {"precision": round(float(b.p[i]), 4), "recall": round(float(b.r[i]), 4),
                                                   "ap50": round(float(b.ap50[i]), 4), "ap5095": round(float(b.ap[i]), 4)}
    except Exception as e:
        metrics["per_class_error"] = str(e)
    ev = out / "evaluation"
    cm = next((ev / n for n in ("confusion_matrix.png", "confusion_matrix.svg", "confusion_matrix_normalized.png", "confusion_matrix_normalized.svg") if (ev / n).exists()), None)
    metrics["confusion_matrix_file"] = str(cm.name) if cm else None
    try:
        cmat = res.confusion_matrix.matrix
        metrics["confusion_matrix_counts"] = {"axes": [names[i] for i in sorted(names)] + ["background"], "matrix": [[int(v) for v in row] for row in cmat]}
    except Exception:
        pass

    # 3) training run files -------------------------------------------------------
    if a.run and Path(a.run).exists():
        rd = out / "training_run"; rd.mkdir(exist_ok=True)
        for f in ("results.csv", "args.yaml", "results.png", "results.svg", "confusion_matrix.png", "confusion_matrix.svg", "confusion_matrix_normalized.png", "labels.jpg", "train_batch0.jpg", "val_batch0_labels.jpg", "val_batch0_pred.jpg", "BoxPR_curve.png", "BoxF1_curve.png"):
            if (Path(a.run) / f).exists(): shutil.copy(Path(a.run) / f, rd / f)
        if (Path(a.run) / "args.yaml").exists():
            ar = load_yaml(Path(a.run) / "args.yaml")
            metrics["training_args"] = {k: ar.get(k) for k in ("model", "data", "epochs", "batch", "imgsz", "optimizer", "lr0", "lrf", "momentum", "weight_decay", "patience", "device", "seed", "augment", "mosaic", "hsv_h", "hsv_s", "hsv_v", "fliplr", "scale", "translate") if k in ar}
        if (Path(a.run) / "results.csv").exists():
            import csv
            rows = list(csv.DictReader(open(Path(a.run) / "results.csv")))
            rows = [{k.strip(): v for k, v in r.items()} for r in rows]
            metrics["epochs_completed"] = len(rows)
            key = "metrics/mAP50-95(B)"
            if rows and key in rows[0]:
                best = max(rows, key=lambda r: float(r[key]))
                metrics["best_epoch"] = int(float(best["epoch"])); metrics["best_val_map5095"] = round(float(best[key]), 4)
    else:
        print("NOTE: --run not given (or not found); training configuration details will be missing.")

    # 4) save ------------------------------------------------------------------
    summary = {"name": a.name, "weights": os.path.abspath(a.weights), "data_yaml": str(yaml_path), "dataset": ds, "evaluation": metrics, "environment": env_info()}
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    print(f"[{a.name}] images: {ds['total_images']} ({ds['split_percent']}) | boxes: {ds['total_boxes']}")
    print(f"[{a.name}] P={metrics['precision']} R={metrics['recall']} F1={metrics['f1']} mAP50={metrics['map50']} mAP50-95={metrics['map5095']}")
    chk = {k: v for k, v in ds["checks"].items() if k != "identical_image_examples" and v}
    print(f"[{a.name}] data issues found: {chk if chk else 'none'}")
    if not ds["class_mapping_matches_weights"]:
        print("WARNING: class names in data.yaml differ from the names stored in the weights.")

    # 5) website files ------------------------------------------------------------
    if a.site:
        pub = Path(a.site) / "public"; (pub / "metrics").mkdir(parents=True, exist_ok=True)
        mp = pub / "metrics.json"
        try: site = json.loads(mp.read_text())
        except Exception: site = {"models": {}}
        site["note"] = "Generated by collect_evidence.py"
        cmdst = None
        if cm:
            cmdst = f"metrics/{a.name}_confusion_matrix{cm.suffix}"; shutil.copy(cm, pub / cmdst)
        site.setdefault("models", {})[a.name] = {
            **{k: metrics[k] for k in ("split", "checkpoint", "conf", "iou", "precision", "recall", "f1", "map50", "map5095", "test_images")},
            "confusion_matrix": cmdst,
            "dataset": {"total_images": ds["total_images"], "total_boxes": ds["total_boxes"],
                        "train": {"images": ds["splits"]["train"]["images"], "boxes": ds["splits"]["train"]["boxes"]},
                        "val": {"images": ds["splits"]["val"]["images"], "boxes": ds["splits"]["val"]["boxes"]},
                        "test": {"images": ds["splits"]["test"]["images"], "boxes": ds["splits"]["test"]["boxes"]}},
        }
        mp.write_text(json.dumps(site, indent=2))
        print(f"[{a.name}] website metrics updated: {mp}")
    print(f"[{a.name}] DONE. Evidence saved in: {out.resolve()}")


if __name__ == "__main__":
    main()
