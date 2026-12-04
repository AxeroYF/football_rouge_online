"""Pool paired final-third studies while keeping each cohort's opponent mix."""
import argparse
from collections import defaultdict
import json
from pathlib import Path


def compare(strata, numerator, denominator):
    blocks = []
    for games in strata:
        opponents = defaultdict(list)
        for game in games:
            opponents[tuple(sorted((game["home"], game["away"])))].append(game)
        cohort = []
        for pair in opponents.values():
            totals = []
            for arm in ("reference", "candidate"):
                teams = [team for game in pair for team in game[arm]]
                totals.extend((sum(t[numerator] for t in teams) * (100 if denominator else 1),
                               sum(t[denominator] for t in teams) if denominator else len(pair)))
            cohort.append(totals)
        blocks.append(cohort)
    seed = 387421
    draws = []
    for _ in range(1200):
        sample = []
        for cohort in blocks:
            for _ in cohort:
                seed = (1664525 * seed + 1013904223) % 2**32
                sample.append(cohort[seed * len(cohort) // 2**32])
        a, b, c, d = map(sum, zip(*sample))
        draws.append(c / d - a / b)
    draws.sort()
    a, b, c, d = map(sum, zip(*(v for cohort in blocks for v in cohort)))
    return dict(reference=a/b, candidate=c/d, difference=c/d-a/b,
                ci95=[draws[int(p * (len(draws)-1))] for p in (.025, .975)])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--development", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("reports", type=Path, nargs="+")
    args = parser.parse_args()
    dev = json.loads(args.development.read_bytes())
    reports = [json.loads(f.read_bytes()) for f in args.reports]
    pairs = {tuple(p) for p in dev["opponents"]}
    inputs = set(dev["inputs"])
    metrics = dict(boxShotsPer100=("boxShots","entries"), xgPer100=("xg","entries"),
                   advancedBoxShotsPer100=("advancedBoxShots","advancedEntries"), advancedXgPer100=("advancedXg","advancedEntries"),
                   boxXgPer100=("boxXg","entries"), entriesPerMatch=("entries",None),
                   boxShotsPerMatch=("boxShots",None), xgPerMatch=("xg",None), goalsPerMatch=("goals",None))
    for report in reports:
        assert report["split"] == "holdout"
        for field in ("reference", "candidate", "source", "modelId"):
            assert report[field] == dev[field]
        cohort_pairs = set()
        for game in report["data"]:
            pair = tuple(sorted((game["home"],game["away"])))
            assert pair not in pairs and game["inputDigest"] not in inputs
            inputs.add(game["inputDigest"])
            cohort_pairs.add(pair)
        pairs.update(cohort_pairs)
        for key,fields in metrics.items():
            result = compare([report["data"]],*fields)
            original = report["estimates"][key]
            assert all(abs(result[k]-original[k])<1.e-8 for k in ("reference","candidate","difference"))
            assert all(abs(a-b)<1.e-8 for a,b in zip(result["ci95"], original["ci95"]))
    strata = [report["data"] for report in reports]
    totals = {arm:{k:sum(t[k] for games in strata for game in games for t in game[arm])
                   for k in strata[0][0][arm][0]} for arm in ("reference","candidate")}
    result = dict(reference=dev["reference"], candidate=dev["candidate"], modelId=dev["modelId"],
                  fixtures=sum(map(len,strata)), cohorts=[r["division"] for r in reports], totals=totals,
                  estimates={key:compare(strata,*fields) for key,fields in metrics.items()})
    args.out.write_bytes((json.dumps(result,indent=2)+"\n").encode())


if __name__ == "__main__":
    main()
