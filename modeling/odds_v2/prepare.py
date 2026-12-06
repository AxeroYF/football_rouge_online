"""Build the anonymous training tensors. --halftimes all replays every fixture on CPU."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from uuid import uuid4
from zipfile import ZipFile
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARCHIVE = ROOT / "outputs/Colab31-Lite-8864-results/matches.zip"
ENGINE = ROOT / "outputs/YFFM31-Colab-Lite-8864.zip"
HISTORY = ROOT / "modeling/odds/history.json"


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def outcome(a, b):
    return 0 if a > b else 2 if a < b else 1


def build(args):
    def filehash(path):
        with path.open("rb") as f:
            return hashlib.file_digest(f,"sha256").hexdigest()
    if filehash(args.engine)!="0ac42b4bbff7b34cabf4f9171d7cd83456a02b608c142b4d3f3994cac38a7093":
        raise ValueError("Use the locked Patch 31 Lite 8864 engine bundle")
    if filehash(args.matches)!="0af956c56c4cf6d99b42a89be108adee3b01fca85e05ad16ca55dd492766e9f7":
        raise ValueError("Expected the audited 8864 match archive")
    with ZipFile(args.matches) as z:
        meta = json.loads(z.read("result/experiment.json"))
        assert meta["id"] == "015378ba81438b3848cd0ba5d58fcf3604668ec39203ee94b1f8ff2e699d399e"
        rows = []
        for name in z.namelist():
            if not (name.startswith("result/parts/") and name.endswith(".json")):
                continue
            raw = z.read(name).strip()
            part = json.loads(raw)
            assert part["id"] == meta["id"] and hashlib.sha256(raw.split(b'"rows":',1)[1][:-1]).hexdigest() == part["sha"]
            rows.extend(part["rows"])
    rows.sort(key=lambda r: r["id"])
    assert [r["id"] for r in rows] == list(range(8864))
    stages = sorted({r["stage"] for r in rows})
    folds = {}
    for stage in stages:
        keys = sorted({r["seed"] for r in rows if r["stage"] == stage}, key=digest)
        for i, key in enumerate(keys):
            folds[key] = 2 if i < round(.15*len(keys)) else 1 if i < round(.30*len(keys)) else 0
    # Sample labels without looking at goals. Preserve every stage and partition.
    groups = defaultdict(list)
    for r in rows:
        groups[r["stage"], folds[r["seed"]]].append(r)
    for group in groups.values():
        selected = sorted(group, key=lambda r: digest("ht/"+str(r["id"])))
        n = len(group) if args.halftimes == "all" else min(len(group), max(1,round(int(args.halftimes)*len(group)/len(rows))))
        for r in selected[:n]:
            r["replay"] = True
    journal = []
    if args.halftimes == "all":
        cache = args.out.parent/(".halftime-"+meta["id"][:16])
        cache.mkdir(parents=True,exist_ok=True)
        for saved in cache.glob("*.jsonl"):
            for record in saved.read_bytes().splitlines(keepends=True):
                if not record.endswith(b"\n"): continue
                i, ht = json.loads(record)
                if ht is not None and (len(ht)!=2 or any(type(v) is not int or v<0 or v>side["gf"] for v,side in zip(ht,rows[i]["metrics"]))):
                    raise ValueError("Invalid halftime checkpoint")
                rows[i]["cachedHalf"] = ht
                rows[i]["replay"] = False
        journal = [str((cache/(uuid4().hex+".jsonl")).resolve())]
        print("Remaining full-match replays:",sum(bool(r.get("replay")) for r in rows),flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        temp = Path(tmp)
        with ZipFile(args.engine) as z:
            for n in z.namelist():
                rel = Path(n)
                if rel.parts[0] != "Colab31-Lite" or ".." in rel.parts:
                    raise ValueError("Unexpected package path")
                if rel.parts[1:2] == ("engine",) or rel.name in ("match.mjs","design.mjs","snapshot.json","formations.json"):
                    z.extract(n, temp)
        (temp/"jobs.json").write_text(json.dumps(dict(rows=rows,profiles=meta["profiles"])),encoding="utf8")
        subprocess.run(["node",str(HERE/"compile_rows.mjs"),str(temp/"Colab31-Lite"),str(temp/"jobs.json"),
                        str(temp/"features.jsonl"),str(args.workers),*journal],check=True)
        teams, games = {}, {}
        with (temp/"features.jsonl").open(encoding="utf8") as f:
            for line in f:
                entry = json.loads(line)
                if "key" in entry: teams[entry["key"]] = entry["values"]
                else: games[entry["id"]] = entry
    assert len(games) == len(rows)
    fields = sorted({k for t in teams.values() for k in t})
    team_keys = sorted(teams)
    idx = {k:i+1 for i,k in enumerate(team_keys)}
    table = [[0]*len(fields)] + [[teams[k].get(v,0) for v in fields] for k in team_keys]
    hist = json.loads(args.history.read_bytes())
    hrows = hist["rows"]
    seasons = sorted({r["season"] for r in hrows},key=lambda s:min(r["opened"] for r in hrows if r["season"]==s))
    assert len(seasons)>=3
    opened = [min(r["opened"] for r in hrows if r["season"]==s) for s in seasons[-2:]]
    side, y, xhist, split, seed_group, stage, line = [], [], [], [], [], [], []
    seeds = {s:i for i,s in enumerate(sorted(folds))}
    for r in rows:
        a,b = r["metrics"]
        h,v = a["gf"],b["gf"]
        game = games[r["id"]]
        ht = game["ht"]
        y.append([3*outcome(*ht)+outcome(h,v) if ht is not None else -1,
                  int(h+v>=4)+int(h+v>=6), max(-3,min(3,h-v))+3, min(4,a["red"]+a["yellow"]+b["red"]+b["yellow"])])
        side.append([idx[k] for k in game["teams"]])
        xhist.append([0]*len(hist["features"])); split.append(folds[r["seed"]])
        seed_group.append(seeds[r["seed"]]); stage.append(r["stage"]); line.append(99)
    for i,r in enumerate(hrows):
        fold = 2 if r["season"]==seasons[-1] else 1 if r["season"]==seasons[-2] else 0
        if fold < 2 and r["settled"] >= opened[fold]: continue
        y.append(r["y"]); side.append([0,0]); xhist.append(r["x"]); split.append(fold)
        seed_group.append(len(seeds)+i); stage.append("history"); line.append(r["line"] if r["line"] is not None else 99)
    np.savez_compressed(args.out, table=np.asarray(table,'f4'), side=np.asarray(side,'i4'), y=np.asarray(y,'i4'),
                        hist=np.asarray(xhist,'f4'), split=np.array(split), groups=np.array(seed_group), stage=np.array(stage),
                        line=np.array(line), fields=np.array(fields), hist_fields=np.array(hist["features"]), engine=meta["engine"])
    print("Team features",len(fields),"side vectors",len(idx),"matches",Counter(stage),
          "replay half/full labels",sum(v[0]>=0 for v in y[:len(rows)]),flush=True)


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k,d in (("matches",ARCHIVE),("engine",ENGINE),("history",HISTORY),("out",HERE/"data.npz")):
        p.add_argument("--"+k,type=Path,default=d)
    p.add_argument("--halftimes",default="384")
    p.add_argument("--workers",type=int,default=8)
    a=p.parse_args()
    if a.workers < 1 or (a.halftimes!="all" and int(a.halftimes)<1): p.error("Expected positive worker and label counts")
    build(a)
