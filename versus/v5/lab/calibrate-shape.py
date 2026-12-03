"""Estimate V5 phase geometry from match-separated SkillCorner tracking samples."""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import median


ATTACK = {"build_up":"BUILD_UP","create":"PROGRESSION","finish":"FINAL_THIRD",
          "transition":"ATTACK_TRANSITION","quick_break":"ATTACK_TRANSITION"}
DEFENSE = {"high_block":"HIGH_PRESS","medium_block":"MID_LOW_BLOCK","low_block":"MID_LOW_BLOCK",
           "defending_transition":"DEFENSE_TRANSITION","defending_quick_break":"DEFENSE_TRANSITION"}


def csv_rows(file):
    with file.open(encoding="utf-8-sig",newline="") as stream:
        yield from csv.DictReader(stream)


def profile(root, match, manifest):
    prefix = root / "data" / "matches" / str(match) / (str(match)+"_")
    def file(suffix):
        return prefix.with_name(prefix.name+suffix)
    def checked(suffix):
        path = file(suffix)
        expected = manifest["sha256Uncompressed"][path.relative_to(root).as_posix()]
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Source hash mismatch: {path}")
        return path
    info = json.loads(checked("match.json").read_text(encoding="utf-8"))
    roster = {p["id"]:p["team_id"] for p in info["players"] if p["player_role"]["acronym"] != "GK"}
    phases = sorted(csv_rows(checked("phases_of_play.csv")), key=lambda r:int(r["frame_start"]))
    shapes = defaultdict(lambda:defaultdict(list))
    detection, excluded = Counter(), Counter()
    tracking = file("tracking_extrapolated.jsonl.gz")
    digest = hashlib.sha256()
    cursor = 0
    with gzip.open(tracking, "rb") as frames:
        for line in frames:
            digest.update(line)
            # Match files contain one JSON object per frame, but the absolute
            # frame can skip or start above zero. Join on recorded frame IDs.
            frame = json.loads(line)
            at = frame["frame"]
            if at % 20:
                continue
            while cursor < len(phases) and int(phases[cursor]["frame_end"]) < at:
                cursor += 1
            if cursor == len(phases):
                continue
            ph = phases[cursor]
            if int(ph["frame_start"]) > at or int(ph["period"]) != frame["period"]:
                continue
            teams = defaultdict(list)
            for p in frame["player_data"]:
                if p["player_id"] in roster and all(isinstance(p.get(k),(int,float)) and math.isfinite(p[k]) for k in ("x","y")):
                    teams[roster[p["player_id"]]].append(p)
            for side, players in teams.items():
                owner = side == int(ph["team_in_possession_id"])
                phase = (ATTACK if owner else DEFENSE).get(ph["team_in_possession_phase_type" if owner else "team_out_of_possession_phase_type"])
                if not phase:
                    excluded["unmapped_team_frames"] += 1
                    continue
                if len(players) != 10 or len({p["player_id"] for p in players}) != 10:
                    excluded["incomplete_team_frames"] += 1
                    continue
                xs = [p["x"]*105/info["pitch_length"] for p in players]
                ys = [p["y"]*68/info["pitch_width"] for p in players]
                if any(abs(x)>54.5 for x in xs) or any(abs(y)>36 for y in ys):
                    excluded["outside_pitch_team_frames"] += 1
                    continue
                shapes[phase]["length"].append(max(xs)-min(xs))
                shapes[phase]["width"].append(max(ys)-min(ys))
                detection["players"] += len(players)
                detection["detected"] += sum(bool(p["is_detected"]) for p in players)
    if digest.hexdigest() != manifest["sha256Uncompressed"][tracking.relative_to(root).as_posix()]:
        raise ValueError(f"Tracking hash mismatch: {tracking}")
    starts = Counter()
    run_leads = []
    for e in csv_rows(checked("dynamic_events.csv")):
        if e["event_type"]=="player_possession" and e["end_type"]=="pass":
            starts[e["third_end"]] += 1
        if e["event_type"]=="off_ball_run" and e["associated_player_possession_frame_start"]:
            run_leads.append((int(e["frame_start"])-int(e["associated_player_possession_frame_start"]))/10)
    return {"shape":{phase:{**{k:round(median(v),3) for k,v in values.items()},
                           "teamFrames":len(values["length"])} for phase,values in sorted(shapes.items())},
            "passOriginCounts":dict(starts),"offBallRunCount":len(run_leads),
            "runStartVsPossessionSecondsMedian":median(run_leads) if run_leads else None,
            "trackedPlayerPoints":detection["players"],"observedPlayerPoints":detection["detected"],
            "excluded":dict(excluded)}


def fit(profiles, ids):
    keys = sorted(set.intersection(*(set(profiles[i]["shape"]) for i in ids)))
    return {phase:{metric:round(median(profiles[i]["shape"][phase][metric] for i in ids),3)
                   for metric in ("length","width")} for phase in keys}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for flag in ("input","out","weights"):
        parser.add_argument("--"+flag,required=True,type=Path)
    for flag in ("train","holdout"):
        parser.add_argument("--"+flag,required=True,nargs="+",type=int)
    args=parser.parse_args()
    ids=args.train+args.holdout
    if len(set(ids))!=len(ids) or len(args.train)<2:
        parser.error("Need at least two training matches and distinct holdout matches")
    manifest=json.loads((args.input/"sources.json").read_text(encoding="utf-8"))
    results={i:profile(args.input,i,manifest) for i in ids}
    fitted=fit(results,args.train)
    if set(fitted)!=set(ATTACK.values())|set(DEFENSE.values()):
        raise ValueError("Incomplete phase coverage")
    holdout={phase:{k:round(median(abs(results[i]["shape"][phase][k]-value) for i in args.holdout if phase in results[i]["shape"]),3)
                    for k,value in values.items()} for phase,values in fitted.items()}
    weights={"format":"yffm-v5-phase-shape-1","metresAt105x68":fitted}
    report={"provider":"SkillCorner","revision":manifest["revision"],"train":args.train,"holdout":args.holdout,
            "sample":"Every two seconds of mapped in-play phases with ten outfield players. Includes provider-extrapolated locations. High block is a proxy for high press.",
            "estimate":"Within-match phase medians, then median across training matches. Holdout errors compare match medians.",
            "holdoutMedianAbsoluteErrorMetres":holdout,"fitted":fitted,"matches":results}
    for p,data in [(args.out,report),(args.weights,weights)]:
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes((json.dumps(data,ensure_ascii=False,indent=2)+"\n").encode())


if __name__=="__main__":
    main()
