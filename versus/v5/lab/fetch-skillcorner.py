"""Fetch selected public SkillCorner matches into a local, untracked data directory."""
import argparse
import concurrent.futures
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import time
import urllib.request


REVISION = "4340d274572876239c154c90bc507a9b3250a656"
PROJECT = "SkillCorner/opendata"
RAW = f"https://raw.githubusercontent.com/{PROJECT}/{REVISION}"
MEDIA = f"https://media.githubusercontent.com/media/{PROJECT}/{REVISION}"


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "YFFM1-offline-analysis"})
    return urllib.request.urlopen(req, timeout=60)


def save(directory, relative, tracking=False):
    target = directory / (relative + (".gz" if tracking else ""))
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + f".{os.getpid()}.part")
    for attempt in range(3):
        try:
            with fetch(f"{RAW}/{relative}") as remote:
                data = remote.read()
            if not tracking:
                digest = hashlib.sha256(data).hexdigest()
                temporary.write_bytes(data)
            else:
                digest = re.search(rb"oid sha256:([0-9a-f]{64})", data).group(1).decode()
                expected_size = int(re.search(rb"size (\d+)", data).group(1))
                output_hash = hashlib.sha256()
                size = 0
                with fetch(f"{MEDIA}/{relative}") as remote, gzip.open(temporary, "wb", compresslevel=2) as output:
                    while chunk := remote.read(1024 * 1024):
                        output.write(chunk)
                        output_hash.update(chunk)
                        size += len(chunk)
                if output_hash.hexdigest() != digest or size != expected_size:
                    raise ValueError(f"Incomplete Git LFS object for {relative}: {size} bytes")
            os.replace(temporary, target)
            return str(target.relative_to(directory)).replace(os.sep, "/"), digest
        except (OSError, ValueError):
            temporary.unlink(missing_ok=True)
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out", required=True, type=Path)
    cli.add_argument("--matches", required=True, nargs="+", type=int)
    cli.add_argument("--tracking", action="store_true", help="Include compressed tracking frames, verified against Git LFS")
    args = cli.parse_args()
    jobs = [("LICENSE", False)]
    for match in sorted(set(args.matches)):
        if match <= 0:
            cli.error("Invalid match ID")
        prefix = f"data/matches/{match}/{match}_"
        jobs.extend((prefix + name, False) for name in ("match.json", "phases_of_play.csv", "dynamic_events.csv"))
        if args.tracking:
            jobs.append((prefix + "tracking_extrapolated.jsonl", True))
    manifest = args.out / "sources.json"
    existing=json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else {}
    if existing and (existing.get("provider")!="SkillCorner" or existing.get("revision")!=REVISION):
        raise ValueError("Choose a different output directory for a different data revision")
    files = dict(existing.get("sha256Uncompressed",{}))
    pending_jobs=[]
    for name,tracking in jobs:
        relative=name+(".gz" if tracking else "")
        target=args.out/relative
        if target.is_file() and relative in files:
            digest=hashlib.sha256()
            with (gzip.open(target,"rb") if tracking else target.open("rb")) as stream:
                while chunk:=stream.read(1024*1024): digest.update(chunk)
            if digest.hexdigest()==files[relative]:
                continue
        pending_jobs.append((name,tracking))
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(save,args.out,name,tracking) for name,tracking in pending_jobs]
        for result in concurrent.futures.as_completed(pending):
            name, digest = result.result()
            files[name] = digest
            print(f"{name} {digest}", flush=True)
    record = {"provider":"SkillCorner","revision":REVISION,"sha256Uncompressed":dict(sorted(files.items()))}
    temporary = manifest.with_suffix(f".json.{os.getpid()}.part")
    temporary.write_text(json.dumps(record,indent=2)+"\n", encoding="utf-8")
    os.replace(temporary,manifest)


if __name__ == "__main__":
    main()
