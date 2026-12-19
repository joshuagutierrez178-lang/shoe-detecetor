"""Re-export your trained .pt files to ONNX for the website (run after retraining).

    pip install ultralytics onnx
    python tools/export_models.py sneaker.pt boots.pt sandal.pt

Writes public/models/sneaker.onnx, boots.onnx, sandal.onnx  (320x320, opset 17, fixed batch 1, no NMS).
The file name must match the model id in public/models.json.
"""
import shutil, sys
from pathlib import Path
from ultralytics import YOLO

out = Path(__file__).resolve().parent.parent / "public" / "models"
out.mkdir(parents=True, exist_ok=True)
for src in sys.argv[1:]:
    m = YOLO(src)
    p = m.export(format="onnx", imgsz=320, opset=17, batch=1, dynamic=False, simplify=False, nms=False)
    dst = out / (Path(src).stem + ".onnx")
    shutil.move(p, dst)
    print("wrote", dst, "classes:", m.names)
