"""Fit ground-pass travel time from consecutive, matched kick and reception frames."""
import argparse
import csv
import hashlib
import json
import math
from collections import Counter,defaultdict
from pathlib import Path
from statistics import mean,median

import numpy as np
from scipy.optimize import least_squares


KNOTS=[2,4,6,8,10,14,18,24,32,42,55,76]


def load(root,match,manifest):
    def checked(suffix):
        name=f"data/matches/{match}/{match}_{suffix}"
        p=root/name
        if hashlib.sha256(p.read_bytes()).hexdigest()!=manifest["sha256Uncompressed"][name]:
            raise ValueError(f"Source hash mismatch for {match}")
        return p
    meta=json.loads(checked("match.json").read_text(encoding="utf-8"))
    with checked("dynamic_events.csv").open(encoding="utf-8-sig",newline="") as stream:
        events=list(csv.DictReader(stream))
    possessions=sorted((e for e in events if e["event_type"]=="player_possession"),key=lambda e:int(e["frame_start"]))
    by_id={e["event_id"]:e for e in possessions if e["end_type"]=="pass" and e["high_pass"]=="False"}
    leads=defaultdict(list)
    for run in events:
        if run["event_type"]!="off_ball_run" or run["targeted"]!="True" or run["received"]!="True": continue
        p=by_id.get(run["associated_player_possession_event_id"])
        if not p or run["player_id"]!=p["player_targeted_id"] or not p["player_targeted_x_reception"] or not p["player_targeted_x_pass"]: continue
        leads[run["event_subtype"]].append((float(p["player_targeted_x_reception"])-float(p["player_targeted_x_pass"]))*105/meta["pitch_length"])
    rows=[]
    exclusions=Counter()
    for kick,receipt in zip(possessions,possessions[1:]):
        if kick["end_type"]!="pass":continue
        if (kick["high_pass"]!="False" or kick["pass_outcome"]!="successful" or kick["period"]!=receipt["period"] or
            kick["team_id"]!=receipt["team_id"] or kick["player_targeted_id"]!=receipt["player_id"] or receipt["start_type"]!="pass_reception"):
            exclusions["unmatchedGroundPassToNextHolder"]+=1
            continue
        if kick["is_player_possession_end_matched"]!="True" or receipt["is_player_possession_start_matched"]!="True":
            exclusions["unmatchedTrackingBoundary"]+=1
            continue
        d=math.hypot((float(kick["x_end"])-float(receipt["x_start"]))*105/meta["pitch_length"],
                     (float(kick["y_end"])-float(receipt["y_start"]))*68/meta["pitch_width"])
        dt=(int(receipt["frame_start"])-int(kick["frame_end"]))/10
        if not .2<=dt<=5 or not 2<=d<=76 or not 2<=d/dt<=40:
            exclusions["outsideMeasurementRange"]+=1
            continue
        rows.append((d,dt,kick["player_position"]=="GK",receipt["player_position"]=="GK"))
    rates=meta["home_team_playing_time"]
    return rows,{"matchedFlights":len(rows),"totalTaggedPasses":sum(p["end_type"]=="pass" for p in possessions),
                 "totalTaggedShots":sum(p["end_type"]=="shot" for p in possessions),
                 "providerInPlayMinutes":rates["minutes_tip"]+rates["minutes_otip"],"excluded":dict(exclusions)},leads


def features(d,origin,recipient):
    return [1.,math.log(d/15),float(origin),float(recipient)]


def score(rows,model):
    errors=[]
    for d,dt,gk_from,gk_to in rows:
        kind="keeperTo" if gk_to else "keeperFrom" if gk_from else "outfield"
        speed=np.interp(d,KNOTS,model[kind])
        ref=min(22+75*.035,10+d*.34) if gk_to else 22+75*.035
        errors.append((abs(d/speed-dt),abs(d/ref-dt)))
    return {"medianObservedMps":median(d/t for d,t,_,_ in rows),"medianObservedSeconds":median(r[1] for r in rows),
            "meanAbsoluteSecondsFitted":mean(r[0] for r in errors),"meanAbsoluteSecondsPatch35At75Passing":mean(r[1] for r in errors)}


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    for name in ("input","weights","out"):cli.add_argument("--"+name,type=Path,required=True)
    for name in ("train","holdout"):cli.add_argument("--"+name,type=int,nargs="+",required=True)
    args=cli.parse_args()
    ids=args.train+args.holdout
    if len(set(ids))!=len(ids) or len(args.train)<2:cli.error("Need disjoint matches")
    manifest=json.loads((args.input/"sources.json").read_text(encoding="utf-8"))
    samples={i:load(args.input,i,manifest) for i in ids}
    training=[r for i in args.train for r in samples[i][0]]
    x=np.asarray([features(d,g,h) for d,dt,g,h in training])
    y=np.asarray([math.log(d/dt) for d,dt,g,h in training])
    fit=least_squares(lambda w:x@w-y,np.array([2.4,.25,0.,0.]),loss="huber",f_scale=.15)
    if not fit.success:raise ValueError(fit.message)
    tables={k:[round(math.exp(np.dot(features(d,g,h),fit.x)),5) for d in KNOTS]
            for k,g,h in (("outfield",False,False),("keeperFrom",True,False),("keeperTo",False,True))}
    kinds=["behind","run_ahead_of_the_ball","overlap","underlap"]
    leads={k:[v for i in args.train for v in samples[i][2][k]] for k in kinds}
    weights={"format":"yffm-v5-ground-flight-1","metres":KNOTS,**tables,
             "runLead":{k:round(median(v),3) for k,v in leads.items()}}
    report={"provider":"SkillCorner","revision":manifest["revision"],"training":args.train,"holdout":args.holdout,
            "trainingFlights":len(training),"method":"Robust regression of average log speed on log distance and goalkeeper indicators. Kick and next intended receiver positions at 10 Hz.",
            "runLeadDefinition":"Forward travel between kick and reception, in metres, for the targeted player on a received ground pass linked to an observed run.",
            "runLeadTrainingCounts":{k:len(v) for k,v in leads.items()},
            "matches":{i:{**stats,**score(rows,tables),"runLead":{k:{"count":len(runs[k]),"median":round(median(runs[k]),3)} for k in kinds if runs[k]}}
                       for i,(rows,stats,runs) in samples.items()},"weights":weights}
    for p,obj in ((args.out,report),(args.weights,weights)):
        p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes((json.dumps(obj,indent=2)+"\n").encode())


if __name__=="__main__":main()
