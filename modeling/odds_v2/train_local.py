"""Run the V2 training pack on a local CUDA device and export a standalone result."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import zipfile

import numpy as np
import torch

from train import HERE, quote, run


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--epochs", type=int, default=60)
    parser.add_argument("--data", type=Path, default=HERE / "data.npz")
    parser.add_argument("--runs-dir", type=Path, default=HERE.parents[1] / "outputs/odds-v2-local")
    opt = parser.parse_args()
    if opt.epochs < 1:
        parser.error("--epochs must be positive")
    if not torch.cuda.is_available():
        raise SystemExit("此解释器无法使用 CUDA。请将 YFFM_TORCH_PYTHON 指向可使用显卡的 Python。")
    device = torch.cuda.get_device_name(0)
    print(f"训练设备  {device} | PyTorch {torch.__version__} | CUDA {torch.version.cuda}", flush=True)
    with np.load(opt.data, allow_pickle=False) as data:
        sim = data["stage"] != "history"
        print(f"训练包  {sim.sum()} 场模拟，{(~sim).sum()} 场历史比赛（含验证集和测试集）")
        row = np.flatnonzero(sim & (data["split"] == 2))[0]
        fixture = {"line": 0}
        for key, team in zip(("home", "away"), data["side"][row]):
            fixture[key] = {str(k): float(v) for k, v in zip(data["fields"], data["table"][team]) if v != 0}

    directory = opt.runs_dir.resolve() / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    directory.mkdir(parents=True, exist_ok=False)
    print(f"结果目录  {directory}", flush=True)
    run(argparse.Namespace(device="cuda", data=opt.data, epochs=opt.epochs, out=directory))
    prediction = quote(directory / "odds-v2.pt", fixture)
    for name, obj in (("example-fixture.json", fixture), ("example-quote.json", prediction)):
        (directory / name).write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf8")

    archive = directory / "YFFM1-Odds-V2-local.zip"
    partial = archive.with_suffix(".partial")
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as z:
        for name in ("odds-v2.pt", "backtest.json", "example-quote.json"):
            z.write(directory / name, "result/" + name)
        z.write(directory / "example-fixture.json", "example-fixture.json")
        for name in ("train.py", "team_features.mjs", "README.md"):
            z.write(HERE / name, name)
    partial.replace(archive)
    print(f"训练结果包  {archive}", flush=True)


if __name__ == "__main__":
    main()
