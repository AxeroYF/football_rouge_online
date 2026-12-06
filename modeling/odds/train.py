"""Train on NumPy (CPU) or CuPy (CUDA). Export portable weights and forward-only scores."""
import argparse
import json
from pathlib import Path
import numpy as np

HERE = Path(__file__).resolve().parent
WDL = ["home", "draw", "away"]
LABELS = {"halfFull": [f"{h}-{f}" for h in WDL for f in WDL],
          "goals": ["0-3", "4-5", "6+"], "difference": ["<=-3", "-2", "-1", "0", "1", "2", ">=3"],
          "cards": ["0", "1", "2", "3", "4+"]}
SLICES = (slice(0, 9), slice(9, 12), slice(12, 19), slice(19, 24))


def softmax(logits, xp):
    exp = xp.exp(logits - logits.max(axis=1, keepdims=True))
    return exp / exp.sum(axis=1, keepdims=True)


def fit(rows, xp, include_bets):
    x = np.array([r["x"] for r in rows])
    y = np.array([r["y"] for r in rows])
    mean, deviation = x.mean(0), x.std(0)
    scale = deviation.clip(.25)
    if not include_bets:
        x[:, 11:] = mean[11:]
    x = xp.asarray(((x - mean) / scale).clip(-4, 4))
    rng = np.random.default_rng(310)
    w1 = xp.asarray(rng.normal(0, .18, (x.shape[1], 16)))
    # An unseen signal must not acquire an effect from random initialization.
    w1[xp.asarray(deviation < 1e-8)] = 0
    b1 = xp.zeros(16)
    w2 = xp.asarray(rng.normal(0, .015, (16, 24)))
    b2 = xp.zeros(24)
    targets = []
    for col, sl in enumerate(SLICES):
        classes = sl.stop - sl.start
        mask = y[:, col] >= 0
        counts = np.bincount(y[mask, col], minlength=classes) + 1
        b2[sl] = xp.asarray(np.log(counts / counts.sum()))
        targets.append((xp.asarray(mask), xp.asarray(np.eye(classes)[y[mask, col]])))
    # Full batches, fixed schedule and seed. Missing labels contribute no gradient.
    for _ in range(240):
        hidden = xp.tanh(x @ w1 + b1)
        z = hidden @ w2 + b2
        grad = xp.zeros_like(z)
        for sl, (mask, target), weight in zip(SLICES, targets, (1., 1., 1.5, .25)):
            if len(target):
                grad[mask, sl] = weight * (softmax(z[mask, sl], xp) - target) / len(target)
        dh = (grad @ w2.T) * (1 - hidden**2)
        w2 -= .08 * (hidden.T @ grad + .025 * w2)
        b2 -= .08 * grad.sum(0)
        w1 -= .08 * (x.T @ dh + .025 * w1)
        b1 -= .08 * dh.sum(0)
    if not include_bets:
        w1[11:, :] = 0
    host = lambda v: np.asarray(v) if xp is np else xp.asnumpy(v)
    return dict(mean=mean.tolist(), scale=scale.tolist(), w1=host(w1).tolist(), b1=host(b1).tolist(),
                w2=host(w2).tolist(), b2=host(b2).tolist())


def result(diff, line):
    if line not in (-2, -1, 0, 1, 2):
        raise ValueError("Supported home handicaps are -2 through +2")
    bins = np.arange(-3, 4) + line
    return np.array([diff[bins > 0].sum(), diff[bins == 0].sum(), diff[bins < 0].sum()])


def predict(model, features, line=None):
    x = ((np.asarray(features) - model["mean"]) / model["scale"]).clip(-4, 4)
    hidden = np.tanh(x @ model["w1"] + model["b1"])
    logits = hidden @ model["w2"] + model["b2"]
    hf, goals, diff, cards = [softmax(logits[None, s], np)[0] for s in SLICES]
    wdl = result(diff, 0)
    if features[0] == 0:
        # League half/full and straight-result markets share the same final score.
        joint = hf.reshape(3, 3)
        hf = (joint / joint.sum(axis=0) * wdl).ravel()
    if line is None:
        line = min(range(-2, 3), key=lambda h: (((result(diff, h) - 1/3)**2).sum(), abs(h)))
    return line, dict(halfFull=hf, goals=goals, winDrawLoss=wdl,
                      handicap=result(diff, line), cards=cards)


def quote(model, features, line=None, target_return=1.0):
    """Decimal prices include stake. Default 1 gives fair odds for shadow evaluation."""
    if not 0 < target_return <= 1:
        raise ValueError("target_return must be in (0, 1]")
    line, markets = predict(model, features, line)
    out = {}
    for k, probs in markets.items():
        names = LABELS.get(k, WDL)
        out[k] = {n: dict(probability=float(p), fairOdds=round(1 / float(p), 2),
                          decimalOdds=round(max(1, target_return / float(p)), 2))
                  for n, p in zip(names, probs)}
    return dict(homeHandicap=line, markets=out)


def frequency_model(train):
    heads = []
    for col, sl in enumerate(SLICES):
        labels = [r["y"][col] for r in train if r["y"][col] >= 0]
        counts = np.bincount(labels, minlength=sl.stop - sl.start) + 1
        heads.extend(np.log(counts / counts.sum()))
    width = len(train[0]["x"])
    return dict(mean=np.zeros(width), scale=np.ones(width), w1=np.zeros((width, 1)),
                b1=np.zeros(1), w2=np.zeros((1, 24)), b2=np.array(heads))


def evaluate(model, rows):
    scores = {}

    def add(key, p, actual):
        onehot = np.eye(len(p))[actual]
        scores.setdefault(key, []).append(np.sum((p - onehot)**2))

    for row in rows:
        _, market = predict(model, row["x"], row["line"] if row["line"] is not None else 1)
        half, goals, diff, cards = row["y"]
        line = row["line"] if row["line"] is not None else 1
        sign_index = lambda v: 0 if v > 0 else 2 if v < 0 else 1
        targets = dict(halfFull=half, goals=goals, cards=cards, winDrawLoss=sign_index(diff-3),
                       handicap=sign_index(diff-3+line))
        auto_line, auto = predict(model, row["x"])
        add("handicapAuto", auto["handicap"], sign_index(diff - 3 + auto_line))
        for cat, actual in targets.items():
            if actual < 0:
                continue
            key = "handicapFixedPlusOne" if cat == "handicap" and row["line"] is None else cat
            add(key, market[cat], actual)
            oldcat = "result" if cat == "handicap" else cat
            rates = row["rates"].get(oldcat, {})
            names = LABELS.get(cat, WDL)
            if rates and set(rates) == set(names):
                implied = 1 / np.array([rates[n] for n in names])
                add("old_" + key, implied / implied.sum(), actual)
    return {k: dict(n=len(v), brier=round(float(np.mean(v)), 5)) for k, v in scores.items()}


def run(dataset, output, xp):
    rows = dataset["rows"]
    seasons = sorted(set(r["season"] for r in rows),
                     key=lambda s: min(r["opened"] for r in rows if r["season"] == s))
    report = {}
    for season in seasons[1:]:
        test = [r for r in rows if r["season"] == season]
        cutoff = min(r["opened"] for r in test)
        train = [r for r in rows if r["settled"] < cutoff and r["season"] != season]
        if not train:
            continue
        report[season] = dict(train=len(train), test=len(test))
        report[season]["frequency"] = evaluate(frequency_model(train), test)
        for mode in ("withBets", "withoutBets"):
            model = fit(train, xp, mode == "withBets")
            report[season][mode] = evaluate(model, test)
    model = fit(rows, xp, True)
    model.update(version=1, features=dataset["features"], labels=LABELS, samples=len(rows),
                 trainedThrough=max(r["settled"] for r in rows))
    output.mkdir(parents=True, exist_ok=True)
    for name, data in (("model.json", model), ("backtest.json", report)):
        (output / name).write_text(json.dumps(data, indent=2, allow_nan=False), encoding="utf8")
    return report


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--data", type=Path, default=HERE / "history.json")
    args.add_argument("--out", type=Path, default=HERE)
    args.add_argument("--gpu", action="store_true")
    opt = args.parse_args()
    if opt.gpu:
        import cupy as xp
        if xp.cuda.runtime.getDeviceCount() < 1:
            raise RuntimeError("请在 Colab 选择 GPU 运行时后重新运行。")
        print("CUDA:", xp.cuda.runtime.getDeviceProperties(0)["name"])
    else:
        xp = np
    stats = run(json.loads(opt.data.read_bytes()), opt.out, xp)
    for season, metrics in stats.items():
        print(season, metrics["train"], metrics["test"], metrics["withBets"])
