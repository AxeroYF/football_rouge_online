"""Screen unplayed V4 configurations with CatBoost and return cases for real replays."""
import argparse
import heapq
import json
import os
import time
from pathlib import Path

import numpy as np
from catboost import CatBoostRegressor
from catboost.utils import get_gpu_device_count


def dump(file, value):
    tmp = file.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    tmp.replace(file)


def encode(vectors, axes):
    """Preserve order for numeric levels. Nominal IDs get no artificial ordering."""
    blocks = []
    for i, axis in enumerate(axes):
        levels = axis["levels"]
        if all(type(x) in (float, int) for x in levels):
            blocks.append(np.asarray(levels, dtype=np.float32)[vectors[:, i], None])
        else:
            blocks.append((vectors[:, i, None] == np.arange(len(levels))).astype(np.float32))
    return np.concatenate(blocks, axis=1)


def correlation(a, b):
    if min(np.std(a), np.std(b)) == 0:
        return None
    return float(np.corrcoef(a, b)[0, 1])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", type=Path, nargs="+", required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--device", choices=["GPU", "CPU"], default="GPU")
    p.add_argument("--candidates", type=int, default=1_000_000)
    p.add_argument("--batch", type=int, default=4096)
    p.add_argument("--pick", type=int, default=8, help="每个可用筛查方向选多少配置")
    p.add_argument("--controls", type=int, default=32)
    p.add_argument("--iterations", type=int, default=300)
    p.add_argument("--seed", type=int, default=1729)
    p.add_argument("--smoke", action="store_true", help="允许用缩时试验检查管线")
    args = p.parse_args()
    if min(args.pick, args.controls, args.batch, args.iterations) < 1 or args.candidates <= args.controls:
        p.error("无效的筛选规模")
    if args.device == "GPU" and get_gpu_device_count() == 0:
        p.error("没有可用 CUDA 设备，请在 Colab 选择 GPU 运行时")
    args.out.mkdir(parents=True, exist_ok=True)
    records, known = {}, set()
    contract = None
    for file in args.data:
        data = json.loads(file.read_text(encoding="utf-8"))
        if data.get("format") != "v4-matrix-truth-1" or data["phase"] != "train":
            p.error("训练输入必须来自 matrix 训练阶段")
        if data["duration"] != 5400 and not args.smoke:
            p.error("缩时赛不能训练正式筛选模型")
        if contract is not None and data["contract"] != contract:
            p.error("数据内核、生成器、Node 版本或时长不一致")
        axes, contract = data["axes"], data["contract"]
        for r in data["rows"]:
            key = tuple(r["vector"])
            # Overlapping/resumed shards share the same first seeds. Keep the longest prefix.
            previous = records.get(key)
            if previous:
                n = min(len(previous["values"]), len(r["values"]))
                if previous["values"][:n] != r["values"][:n]:
                    p.error("同一配置和种子的真实赛果冲突")
            if previous is None or len(previous["values"]) < len(r["values"]):
                records[key] = r
            known.add(bytes(key))
    if len(records) < 16:
        p.error("至少需要 16 个不同真实配置以分组留出验证集；建议使用数百至数千个")
    rows = [records[k] for k in sorted(records)]
    vectors = np.asarray([r["vector"] for r in rows], dtype=np.uint8)
    x = encode(vectors, axes)
    rng = np.random.default_rng(args.seed)
    shuffled = rng.permutation(len(rows))
    split = max(4, len(rows) // 5)
    valid, train = shuffled[:split], shuffled[split:]
    directions = {"shots": ["high"], "netShots": ["high", "low"], "penalties": ["high"],
                  "repeats": ["high"], "corners": ["low"], "offsides": ["low"], "reds": ["high"],
                  "goals": ["low","high"], "goalDifference": ["low","high"], "keeperStolen": ["high"]}
    scores, models, heaps = {}, {}, {}
    factors = {}
    observed_metrics = [*directions, "homeWinRate", "drawRate", "awayWinRate"]
    observations = []
    for row in rows:
        margin = np.asarray([seed["goalDifference"] for seed in row["values"]])
        observations.append([*(row["mean"][k] for k in directions),
                             np.mean(margin > 0), np.mean(margin == 0), np.mean(margin < 0)])
    truth = np.asarray(observations)
    for i, axis in enumerate(axes):
        levels = []
        for code, level in enumerate(axis["levels"]):
            subset = truth[vectors[:, i] == code]
            levels.append({"level": level, "configurations": len(subset),
                           "observedMean": dict(zip(observed_metrics, subset.mean(axis=0))) if len(subset) else None})
        factors[axis["name"]] = levels
    dump(args.out/"observed-factors.json", {"contract":contract, "factors":factors})
    start = time.monotonic()
    for metric, modes in directions.items():
        y = np.asarray([r["mean"][metric] for r in rows], dtype=np.float32)
        if np.ptp(y[train]) == 0:
            scores[metric] = {"used": False, "reason": "constant training labels"}
            continue
        model = CatBoostRegressor(iterations=args.iterations, depth=5, learning_rate=.06,
                                  loss_function="RMSE", task_type=args.device, thread_count=2,
                                  allow_writing_files=False, verbose=False, random_seed=args.seed)
        model.fit(x[train], y[train])
        yhat = model.predict(x[valid], task_type=args.device, thread_count=2)
        rmse = float(np.sqrt(np.mean((y[valid]-yhat)**2)))
        baseline = float(np.sqrt(np.mean((y[valid]-y[train].mean())**2)))
        corr = correlation(y[valid], yhat)
        used = rmse < baseline and corr is not None and corr > 0
        scores[metric] = {"used": used, "rmse": rmse, "meanBaselineRmse": baseline, "correlation": corr}
        if used:
            models[metric] = model
            for mode in modes:
                heaps[(metric, mode)] = []
    print(f"{len(rows)} 个真实配置，留出 {len(valid)} 个，{len(models)} 项指标进入筛选", flush=True)
    sizes = np.asarray([len(a["levels"]) for a in axes])
    control_rows = []
    tested_triples = set()
    axes_idx = [next(i for i,a in enumerate(axes) if a["name"] == name)
                for name in ("home.formation", "away.formation", "weather")]
    generated = 0
    while generated < args.candidates:
        n = min(args.batch, args.candidates-generated)
        v = rng.integers(sizes, size=(n, len(axes)), dtype=np.int32).astype(np.uint8)
        weather = axes_idx[2]
        competition = next(i for i,a in enumerate(axes) if a["name"] == "competition")
        v[v[:,weather] == axes[weather]["levels"].index("superStorm"),competition] = axes[competition]["levels"].index("league")
        v = np.asarray([row for row in v if row.tobytes() not in known], dtype=np.uint8)
        if not len(v):
            continue
        generated += len(v)
        tested_triples.update(map(tuple,v[:,axes_idx].tolist()))
        # Reserve random controls before any model ranking or candidate selection.
        count = min(args.controls-len(control_rows), len(v))
        for row in v[:count]:
            known.add(row.tobytes())
            control_rows.append({"reason":"random-control","vector":row.tolist()})
        v = v[count:]
        if not len(v) or not models:
            continue
        batch = encode(v, axes)
        for metric, model in models.items():
            predictions = model.predict(batch, task_type=args.device, thread_count=2)
            for mode in directions[metric]:
                rank = predictions if mode == "high" else -predictions
                take = min(args.pick, len(rank))
                positions = np.argpartition(rank, len(rank)-take)[-take:]
                heap = heaps[(metric, mode)]
                for pos in positions:
                    item = (float(rank[pos]), v[pos].tobytes(), float(predictions[pos]))
                    if len(heap) < args.pick:
                        heapq.heappush(heap, item)
                    elif item > heap[0]:
                        heapq.heapreplace(heap, item)
    shortlist = control_rows[:]
    for (metric, mode), heap in heaps.items():
        for _, vector, prediction in sorted(heap, reverse=True):
            if vector in known:
                continue
            known.add(vector)
            shortlist.append({"reason":f"{mode}-{metric}","vector":list(vector),"prediction":prediction})
    report = {"contract":contract,"device":args.device,"seed":args.seed,"generated":generated,
              "scored":generated-len(control_rows) if models else 0,"validConfigs":len(valid),
              "trainingConfigs":len(train),"validation":scores,"seconds":time.monotonic()-start,
              "formationWeatherTriples":len(tested_triples),"selected":len(shortlist),"randomControls":len(control_rows),
              "duration":data["duration"],"holdoutIds":[rows[i]["caseId"] for i in valid]}
    dump(args.out/"validation.json", report)
    dump(args.out/"shortlist.json", {"format":"v4-gpu-selection-1","contract":contract,"rows":shortlist})
    print(json.dumps({k:v for k,v in report.items() if k not in ("holdoutIds","validation")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
