"""Build a portable offline Node distribution from the verified Lite archive."""
from pathlib import Path
from hashlib import sha256
from collections import defaultdict
import json
import zipfile

src = Path(__file__).resolve().parent
root = src.parents[1]
frozen = root / ".ai/colab31-lite/calibrated/Colab31-Lite"
out = root / "outputs/YFFM31-local"
out.mkdir(exist_ok=True)
hashes = json.loads((frozen / "bundle-hashes.json").read_bytes())
files = []

def write(name, data):
    p = out / name
    p.parent.mkdir(exist_ok=True, parents=True)
    p.write_bytes(data)
    files.append(name)

for name, expected in hashes.items():
    data = (frozen / name).read_bytes()
    assert sha256(data).hexdigest() == expected, name
    if name.startswith("engine/") or name in ("snapshot.json", "formations.json", "design.mjs"):
        write(name, data)
    if name == "match.mjs":
        code = data.decode().split("if(parentPort)parentPort.on(")[0]
        assert code.count("function metrics(") == 1 and len(code) < len(data.decode())
        write("fixture.mjs", code.replace("function metrics(", "export function metrics(").encode())

division = {t["id"]: t["division"] for t in json.loads((out / "snapshot.json").read_bytes())["snapshot"]["teams"]}
groups = defaultdict(list)
with zipfile.ZipFile(root / "outputs/Colab31-Lite-8864-results/matches.zip") as z:
    meta = json.loads(z.read("result/experiment.json"))
    assert meta["id"] == "015378ba81438b3848cd0ba5d58fcf3604668ec39203ee94b1f8ff2e699d399e"
    for k in z.namelist():
        if "/parts/part-" not in k:
            continue
        raw = z.read(k)
        part = json.loads(raw)
        assert part["id"] == meta["id"] and sha256(raw.split(b',"rows":', 1)[1][:-1]).hexdigest() == part["sha"]
        for r in part["rows"]:
            if r["stage"] == "baseline":
                group = "".join(sorted((division[r["home"]], division[r["away"]])))
                groups[group].append(dict(r, group=group))
assert sum(map(len, groups.values())) == 960
def rank(r):
    return sha256(f"replay-v1/{r['id']}".encode()).digest()
samples = [row for triplet in zip(*(sorted(groups[g], key=rank)[:32] for g in ("AA", "AB", "BB"))) for row in triplet]
assert len({r["id"] for r in samples}) == 96
write("references.json", json.dumps(dict(experiment=meta["id"], rows=samples), ensure_ascii=False, separators=(",", ":")).encode())
for name in ("run.mjs", "events.mjs", "report.mjs", "schedule.mjs", "worker.mjs", "README.md", "start.cmd"):
    write(name, (src / name).read_bytes())
manifest = {name: sha256((out / name).read_bytes()).hexdigest() for name in sorted(files)}
write("manifest.json", json.dumps(manifest, indent=1).encode())
with zipfile.ZipFile(out.with_suffix(".zip"), "w", zipfile.ZIP_DEFLATED) as z:
    for n in files:
        z.write(out / n, n)
print(out.with_suffix(".zip"), len(files), "files")
