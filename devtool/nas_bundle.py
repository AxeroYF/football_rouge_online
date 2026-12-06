"""Offline NAS source bundle builder. Matches the release console's bundle format."""
from pathlib import Path
import subprocess
import tarfile
import sys
ROOT = Path(__file__).resolve().parents[1]
RUNTIME={"src","shared","versus","admin","A_profile","legendary_profile","x_profile","player_profiles",
         "package.json","package-lock.json","server.mjs","match-parameters-v2.json"}
TOOLS={"devtool","scripts","offline"}

def bundle(version, dest):
    resolved=subprocess.check_output(["git","rev-parse","--verify",version+"^{commit}"],cwd=ROOT,text=True).strip()
    if version!=resolved: raise ValueError("请选择完整的 Git 提交")
    roots=set(subprocess.check_output(["git","ls-tree","--name-only",version],cwd=ROOT,text=True).splitlines())
    selected=sorted(roots & (RUNTIME|TOOLS|{"data"}))
    if "apps" in roots and subprocess.check_output(["git","ls-tree",version,"--","apps/career-table"],cwd=ROOT):
        selected.append("apps/career-table")
    with subprocess.Popen(["git","archive","--format=tar",version,"--",*selected],cwd=ROOT,stdout=subprocess.PIPE) as git:
        with tarfile.open(fileobj=git.stdout, mode="r|") as src, tarfile.open(dest,"w:gz",compresslevel=1) as out:
            for ent in src:
                if not ent.isfile(): continue
                p=Path(ent.name)
                top=p.parts[0]
                keep=top in RUNTIME or (top in TOOLS and p.suffix in (".js",".mjs",".json"))
                if p.parts[:2]==("apps","career-table"):
                    rel="/".join(p.parts[2:])
                    keep=(rel in {"activity.js","rewards.js","server.js","profiles.js","friends.js","bank.js","engine.js","card-catalog.js","pools.js","pools.json","released.json","research/primary-roles.json","index.html","client.js","style.css","invite-ui.js","sfx.js","package.json"} or (p.parent.as_posix()=="apps/career-table/badges" and p.suffix==".webp"))
                if top=="data":
                    # The clean frontend build uses the committed player grades to validate portrait coverage.
                    keep=(p.as_posix()=="data/ydl-content-overrides.json" or
                          (p.suffix==".json" and ((len(p.parts)==2 and p.name.startswith(("s4-","china-player","player-","promoted-a","v2-review-demo"))) or p.parts[1:-1]==("player-art-batches",))))
                if keep and not set(p.parts)&{".git","node_modules","__pycache__","dist"}:
                    with src.extractfile(ent) as file: out.addfile(ent,file)
        if git.wait(): raise RuntimeError("Git 版本打包失败")

if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: python devtool/nas_bundle.py FULL_COMMIT DEST.tar.gz')
    bundle(sys.argv[1],sys.argv[2])
