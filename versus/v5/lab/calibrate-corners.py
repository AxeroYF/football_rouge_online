"""Measure corner starting positions only where the tracking shows the actual kick."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from collections import Counter
from pathlib import Path
from statistics import median


def observed_corner(frames, event, meta, teams):
    attack={"left_to_right":1,"right_to_left":-1}[event["attacking_side"]]
    defending_touch=event["start_type"]=="corner_interception"
    if defending_touch:
        attack=-attack
    receiving_team=int(event["team_id"])
    def xy(p):
        return (52.5+attack*p["x"]*105/meta["pitch_length"],34-attack*p["y"]*68/meta["pitch_width"])
    def ball(f):
        data=frames.get(f,{}).get("ball_data") or {}
        return xy(data) if all(isinstance(data.get(k),(float,int)) for k in ("x","y")) else None
    end=int(event["frame_start"])
    for i in range(end-1,end-151,-1):
        if i not in frames or int(event["period"])!=frames[i]["period"]:
            continue
        at=ball(i)
        if not at or at[0]<102.5 or min(abs(at[1]),abs(68-at[1]))>2:
            continue
        history=[ball(j) for j in (i-3,i-2,i-1)]
        future=[ball(j) for j in range(i+1,i+7)]
        if not all(history+future) or max(math.dist(at,p) for p in history)>1.2:
            continue
        if math.dist(at,future[-1])<3.8 or max(math.dist(a,b) for a,b in zip([at]+future[:-1],future))>5.5:
            continue
        near=0 if at[1]<34 else 68
        if abs(future[-1][1]-near)<=abs(at[1]-near) or future[-1][0]>106:
            continue
        frame=frames[i]
        own,opponents=[],[]
        for p in frame["player_data"]:
            saved=teams.get(p["player_id"])
            if not saved or not all(isinstance(p.get(k),(int,float)) for k in ("x","y")):
                continue
            point=xy(p)
            item=(point[0],abs(point[1]-near),saved["player_role"]["acronym"])
            (own if (saved["team_id"]==receiving_team)!=defending_touch else opponents).append(item)
        if len(own)!=11 or len(opponents)!=11:
            return None,"incompleteTeams"
        if min(math.hypot(x-at[0],y-abs(at[1]-near)) for x,y,_ in own)>4:
            return None,"noAttackingTaker"
        occupied=lambda p: p[0]>=88.5 and 13.84<=p[1]<=54.16 and p[2]!="GK"
        runners=sorted((p for p in own if occupied(p)),key=lambda p:p[1])
        observed={"frame":i,"attackersInBox":len(runners),"defendersInBox":sum(occupied(p) for p in opponents),
                  "ballDetected":any(frames[j]["ball_data"].get("is_detected",False) for j in range(i-2,i+5)),
                  "ballTravelNext0_6s":round(math.dist(at,future[-1]),2)}
        if len(runners)>=3:
            slots=[runners[0],runners[len(runners)//2],runners[-1]]
            observed["nearMiddleFar"]=[[round(x,2),round(y,2)] for x,y,_ in slots]
        return observed,None
    return None,"noVerifiedDeparture"


def collect(root,match,manifest):
    def path(suffix):
        return root/f"data/matches/{match}/{match}_{suffix}"
    def checked(suffix):
        p=path(suffix)
        if hashlib.sha256(p.read_bytes()).hexdigest()!=manifest["sha256Uncompressed"][p.relative_to(root).as_posix()]:
            raise ValueError(f"Source hash mismatch {p}")
        return p
    meta=json.loads(checked("match.json").read_text(encoding="utf-8"))
    teams={p["id"]:p for p in meta["players"]}
    with checked("dynamic_events.csv").open(encoding="utf-8-sig",newline="") as stream:
        events=[e for e in csv.DictReader(stream) if e["event_type"]=="player_possession" and
                (e["start_type"],e["game_interruption_before"]) in (("corner_reception","corner_for"),("corner_interception","corner_against"))]
    needed=set()
    for e in events: needed.update(range(int(e["frame_start"])-154,int(e["frame_start"])+7))
    tracking=path("tracking_extrapolated.jsonl.gz")
    frames={}
    digest=hashlib.sha256()
    with gzip.open(tracking,"rb") as stream:
        for line in stream:
            digest.update(line)
            frame=json.loads(line)
            if frame["frame"] in needed: frames[frame["frame"]]=frame
    if digest.hexdigest()!=manifest["sha256Uncompressed"][tracking.relative_to(root).as_posix()]:
        raise ValueError(f"Tracking hash mismatch {match}")
    observations,excluded=[],Counter()
    seen=set()
    for e in events:
        row,reason=observed_corner(frames,e,meta,teams)
        if row and row["frame"] not in seen:
            seen.add(row["frame"]);observations.append(row)
        else: excluded[reason or "duplicateKick"]+=1
    return {"labeledSequences":len(events),"excluded":dict(excluded),"observations":observations}


def summarize(rows):
    samples=[r["nearMiddleFar"] for r in rows if "nearMiddleFar" in r]
    return {"departures":len(rows),"withThreeAttackers":len(samples),
            "medianAttackersInBox":median(r["attackersInBox"] for r in rows) if rows else None,
            "medianDefendersInBox":median(r["defendersInBox"] for r in rows) if rows else None,
            "medianSlots":[[round(median(s[i][k] for s in samples),2) for k in range(2)] for i in range(3)] if samples else None}


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input",type=Path,required=True);cli.add_argument("--out",type=Path,required=True)
    cli.add_argument("--weights",type=Path)
    for label in ("train","holdout"): cli.add_argument("--"+label,type=int,nargs="+",required=True)
    args=cli.parse_args()
    ids=args.train+args.holdout
    if len(ids)!=len(set(ids)): cli.error("Need disjoint matches")
    manifest=json.loads((args.input/"sources.json").read_text(encoding="utf-8"))
    matches={i:collect(args.input,i,manifest) for i in ids}
    output={"provider":"SkillCorner","revision":manifest["revision"],"train":args.train,"holdout":args.holdout,
            "estimate":"At tracked corner departure, count outfield players in the penalty area. Slot x is attacking depth in metres; y is distance from the kicking touchline.",
            "trainingGeometry":summarize([r for i in args.train for r in matches[i]["observations"]]),
            "holdoutGeometry":summarize([r for i in args.holdout for r in matches[i]["observations"]]),"matches":matches}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_bytes((json.dumps(output,indent=2)+"\n").encode())
    if args.weights:
        geometry=output["trainingGeometry"]
        if not geometry["medianSlots"]: raise ValueError("Training corners have no measured slots")
        weights={"format":"yffm-v5-corner-geometry-1","slots":geometry["medianSlots"],
                 "attackers":geometry["medianAttackersInBox"],"defenders":geometry["medianDefendersInBox"]}
        args.weights.parent.mkdir(parents=True,exist_ok=True)
        args.weights.write_bytes((json.dumps(weights,indent=2)+"\n").encode())
    print(output["trainingGeometry"],output["holdoutGeometry"])


if __name__=="__main__":
    main()
