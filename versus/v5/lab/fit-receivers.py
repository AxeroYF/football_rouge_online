"""Learn ground-pass receiver preferences from positions at kick time, grouped by real match."""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import median

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp


FEATURES = ["distance20", "forward20", "ownThirdForward20", "finalThirdForward20",
            "lateral20", "receiverSpace8", "laneSpace4", "keeper"]
THIRDS = ["own", "middle", "final"]


def features(carrier, receiver, rivals, keeper):
    x, y = carrier
    tx, ty = receiver
    dx, dy = tx-x, ty-y
    d = math.hypot(dx, dy)
    lane = 4.
    for px, py in rivals:
        fraction = ((px-x)*dx+(py-y)*dy)/(d*d)
        if 0 < fraction < 1:
            lane = min(lane, math.hypot(x+fraction*dx-px, y+fraction*dy-py))
    space = min(math.hypot(tx-px,ty-py) for px,py in rivals)
    return [d/20, dx/20, dx/20 if x<35 else 0, dx/20 if x>=70 else 0,
            abs(dy)/20, min(space,12)/8, lane/4, float(keeper)]


def example(event, frame, roster, scale):
    sign = {"left_to_right":1, "right_to_left":-1}[event["attacking_side"]]
    players = {str(p["player_id"]): p for p in frame["player_data"]
               if str(p["player_id"]) in roster and all(isinstance(p.get(k),(int,float)) for k in ("x","y"))}
    holder, target = event["player_id"], event["player_targeted_id"]
    if holder not in players or target not in players or frame["period"] != int(event["period"]):
        return None, "missingParticipant"
    side = roster[holder]["team_id"]
    own = [key for key in players if roster[key]["team_id"]==side]
    if len(own)!=11 or len(players)-len(own)!=11:
        return None, "incompleteTeams"
    at = {k:(52.5+sign*p["x"]*scale[0],34-sign*p["y"]*scale[1]) for k,p in players.items()}
    raw = players[holder]
    if math.hypot(raw["x"]*sign-float(event["x_end"]),raw["y"]*sign-float(event["y_end"]))>1.5:
        return None, "eventTrackingMismatch"
    options, indexes = [], []
    rivals = [at[k] for k in players if k not in own]
    for k in own:
        if k==holder or not 1.5<=math.dist(at[holder],at[k])<=76:
            continue
        keeper = roster[k]["player_role"]["acronym"]=="GK"
        options.append(features(at[holder],at[k],rivals,keeper))
        indexes.append(k)
    if target not in indexes or len(options)<2:
        return None, "outsideCandidateRange"
    thirds=[max(0,min(2,int(at[k][0]//35))) for k in (holder,target)]
    return (options,indexes.index(target),thirds), None


def load(root, match, manifest):
    def path(suffix):
        return root / f"data/matches/{match}/{match}_{suffix}"
    def verified(suffix):
        p=path(suffix)
        if hashlib.sha256(p.read_bytes()).hexdigest()!=manifest["sha256Uncompressed"][p.relative_to(root).as_posix()]:
            raise ValueError(f"Source hash mismatch {p}")
        return p
    meta=json.loads(verified("match.json").read_text(encoding="utf-8"))
    roster={str(p["id"]):p for p in meta["players"]}
    events=defaultdict(list)
    runs=defaultdict(list)
    excluded=Counter()
    with verified("dynamic_events.csv").open(encoding="utf-8-sig",newline="") as stream:
        for event in csv.DictReader(stream):
            if event["event_type"]=="off_ball_run" and event["is_player_possession_start_matched"]=="True":
                start=event["associated_player_possession_frame_start"]
                if start:
                    runs[event["event_subtype"]].append([
                        (int(event["frame_start"])-int(start))/10,
                        (float(event["x_end"])-float(event["x_start"]))*105/meta["pitch_length"],
                        float(event["duration"])])
            if event["event_type"]!="player_possession" or event["end_type"]!="pass":
                continue
            if event["high_pass"]!="False" or not event["player_targeted_id"] or event["is_player_possession_end_matched"]!="True":
                excluded["unlabeledOrNotKnownGroundPass"]+=1
                continue
            events[int(event["frame_end"])].append(event)
    track=path("tracking_extrapolated.jsonl.gz")
    digest=hashlib.sha256()
    examples=[]
    scale=(105/meta["pitch_length"],68/meta["pitch_width"])
    with gzip.open(track,"rb") as frames:
        for line in frames:
            digest.update(line)
            frame=json.loads(line)
            for e in events.pop(frame["frame"],[]):
                row,reason=example(e,frame,roster,scale)
                if row:
                    examples.append(row)
                else:
                    excluded[reason]+=1
    if digest.hexdigest()!=manifest["sha256Uncompressed"][track.relative_to(root).as_posix()]:
        raise ValueError(f"Tracking object hash mismatch {match}")
    excluded["missingFrame"]=sum(len(v) for v in events.values())
    if not examples:
        raise ValueError(f"No passes for {match}")
    return examples,runs,dict(excluded)


def arrays(rows):
    n=len(rows)
    matrix=np.zeros((n,10,len(FEATURES)))
    mask=np.zeros((n,10),dtype=bool)
    labels=np.zeros(n,dtype=int)
    for i,(options,label,_) in enumerate(rows):
        matrix[i,:len(options)]=options
        mask[i,:len(options)]=True
        labels[i]=label
    return matrix,mask,labels


def fit(rows):
    x,mask,y=arrays(rows)
    indices=np.arange(len(y))
    def objective(w):
        scores=np.where(mask,x@w,-np.inf)
        normal=logsumexp(scores,axis=1)
        probs=np.exp(scores-normal[:,None])
        error=probs.copy()
        error[indices,y]-=1
        return (normal-scores[indices,y]).sum()+4*(w@w), np.einsum("ij,ijk->k",error,x)+8*w
    result=minimize(objective,np.zeros(len(FEATURES)),jac=True,method="L-BFGS-B")
    if not result.success:
        raise ValueError(result.message)
    return result.x


def scores(rows,weights):
    x,mask,y=arrays(rows)
    logits=np.where(mask,x@weights,-np.inf)
    order=np.argsort(-logits,axis=1,kind="stable")
    rank=np.argmax(order==y[:,None],axis=1)+1
    return {"passes":len(y),"logLoss":float(np.mean(logsumexp(logits,axis=1)-logits[np.arange(len(y)),y])),
            "top1":float(np.mean(rank==1)),"top3":float(np.mean(rank<=3))}


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    for key in ("input","weights","out"):
        cli.add_argument("--"+key,required=True,type=Path)
    for key in ("train","holdout"):
        cli.add_argument("--"+key,required=True,type=int,nargs="+")
    args=cli.parse_args()
    ids=args.train+args.holdout
    if len(set(ids))!=len(ids) or len(args.train)<2:
        cli.error("Use disjoint whole matches")
    manifest=json.loads((args.input/"sources.json").read_text(encoding="utf-8"))
    data={i:load(args.input,i,manifest) for i in ids}
    training=[row for i in args.train for row in data[i][0]]
    weights=fit(training).round(8)
    # Compare against a separately fitted distance preference, and a uniform
    # candidate baseline whose entropy accounts for varying side sizes.
    reduced=[([[v[0]]+[0.]*(len(FEATURES)-1) for v in opts],target,thirds) for opts,target,thirds in training]
    distance=fit(reduced)
    tables={}
    for i in ids:
        examples,runs,excluded=data[i]
        transitions=[[0]*3 for _ in THIRDS]
        for _,_,(start,end) in examples:
            transitions[start][end]+=1
        tables[i]={"fitted":scores(examples,weights),"distanceOnly":scores(examples,distance),
                   "uniformLogLoss":sum(math.log(len(opts)) for opts,_,_ in examples)/len(examples),
                   "originToTargetThirds":transitions,"excluded":excluded,
                   "runs":{k:{"count":len(vs),"startOffset":median(v[0] for v in vs),
                              "forwardMetres":median(v[1] for v in vs),"duration":median(v[2] for v in vs)}
                           for k,vs in sorted(runs.items())}}
    kinds=("run_ahead_of_the_ball","behind","support","coming_short","overlap","underlap","pulling_wide")
    run_prior={k:{f:round(median(tables[i]["runs"][k][f] for i in args.train),3)
                  for f in ("startOffset","forwardMetres","duration")} for k in kinds}
    run_errors={k:{f:round(median(abs(tables[i]["runs"][k][f]-value) for i in args.holdout),3)
                   for f,value in fit.items()} for k,fit in run_prior.items()}
    model={"format":"yffm-v5-receivers-1","featureNames":FEATURES,"weights":weights.tolist(),"runs":run_prior}
    report={"provider":"SkillCorner","revision":manifest["revision"],"training":args.train,"holdout":args.holdout,
            "trainingPasses":len(training),"candidateSet":"All other current teammates 1.5–76 m away at the release frame, including off-camera provider estimates.",
            "labels":"Intended known ground-pass targets, regardless of success. Coordinates rotate with attacking direction.",
            "thirdOrder":THIRDS,"distanceOnlyWeights":distance.round(8).tolist(),"matches":tables,"model":model,
            "runHoldoutMedianAbsoluteDifference":run_errors}
    for p,value in ((args.weights,model),(args.out,report)):
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes((json.dumps(value,indent=2)+"\n").encode())


if __name__=="__main__":
    main()
