"""Fit a symmetric spatial prior to SkillCorner's pre-possession attacking EPV."""
import argparse
from collections import defaultdict
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import mean


COLS, ROWS = 21, 14
CW, CH = 105/COLS, 68/ROWS


def cell(x,y):
    return max(0,min(ROWS-1,int(y/CH)))*COLS+max(0,min(COLS-1,int(x/CW)))


CENTRES = [((i%COLS+.5)*CW,(i//COLS+.5)*CH) for i in range(COLS*ROWS)]


def load(root,match,manifest):
    def checked(suffix):
        name=f"data/matches/{match}/{match}_{suffix}"
        path=root/name
        if hashlib.sha256(path.read_bytes()).hexdigest()!=manifest["sha256Uncompressed"][name]:
            raise ValueError(f"Invalid source hash for {name}")
        return path
    meta=json.loads(checked("match.json").read_text(encoding="utf-8"))
    rows=[]
    with checked("dynamic_events.csv").open(encoding="utf-8-sig",newline="") as source:
        for e in csv.DictReader(source):
            if e["event_type"]!="player_possession" or not all(e[k] for k in ("possession_epv_for_start","x_start","y_start")):
                continue
            # The provider's event coordinates are already attacking-oriented.
            # Use the supplied third for an independent sign check in both halves.
            x=52.5+105*float(e["x_start"])/meta["pitch_length"]
            y=34-68*float(e["y_start"])/meta["pitch_width"]
            if (e["third_start"]=="defensive_third" and x>53 or
                e["third_start"]=="attacking_third" and x<52):
                raise ValueError(f"Unexpected attacking axis in {match}")
            value=float(e["possession_epv_for_start"])
            if 0<=x<=105 and 0<=y<=68 and math.isfinite(value) and 0<=value<=1:
                rows.append((cell(x,y),value))
    if not rows:
        raise ValueError(f"No labeled possessions for {match}")
    return rows


def smooth(rows,bandwidth):
    # Mirror the two sides before estimating a spatial average over occupied
    # cells. The lookup table then costs a single array read in the engine.
    bins=defaultdict(lambda:[0.,0])
    for i,value in rows:
        mirror=(ROWS-1-i//COLS)*COLS+i%COLS
        for key in (i,mirror):
            bins[key][0]+=value
            bins[key][1]+=1
    fitted=[]
    for x,y in CENTRES:
        numerator,denominator=0.,0.
        for i,(total,count) in bins.items():
            sx,sy=CENTRES[i]
            weight=math.exp(-((x-sx)**2+(y-sy)**2)/(2*bandwidth**2))
            numerator+=weight*total
            denominator+=weight*count
        fitted.append(numerator/denominator)
    return fitted


def heuristic(rows):
    # Fit an intercept and slope for the untrained shape so the old and new
    # surfaces are evaluated in the identical units on held-out matches.
    xs=[.025+(x/105)**2.6*(.16+.69*(1-abs(y-34)/34)) for x,y in CENTRES]
    mx=mean(xs[i] for i,_ in rows)
    my=mean(value for _,value in rows)
    slope=sum((xs[i]-mx)*(v-my) for i,v in rows)/sum((xs[i]-mx)**2 for i,_ in rows)
    return [my+slope*(x-mx) for x in xs]


def error(surface,rows):
    errors=[surface[i]-v for i,v in rows]
    return {"mae":mean(abs(x) for x in errors),"rmse":math.sqrt(mean(x*x for x in errors)),"samples":len(rows)}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for f in ("input","out","weights"):
        parser.add_argument("--"+f,required=True,type=Path)
    for f in ("train","holdout"):
        parser.add_argument("--"+f,required=True,type=int,nargs="+")
    args=parser.parse_args()
    ids=args.train+args.holdout
    if len(set(ids))!=len(ids) or len(args.train)<2:
        parser.error("Use different training and holdout matches")
    manifest=json.loads((args.input/"sources.json").read_text(encoding="utf-8"))
    data={i:load(args.input,i,manifest) for i in ids}
    candidates={}
    for h in (3,5,7,10):
        folds=[]
        for hold in args.train:
            training=[r for i in args.train if i!=hold for r in data[i]]
            folds.append(error(smooth(training,h),data[hold])["rmse"])
        candidates[h]=mean(folds)
    h=min(candidates,key=candidates.get)
    training=[r for i in args.train for r in data[i]]
    fitted=smooth(training,h)
    base=heuristic(training)
    report={"provider":"SkillCorner","revision":manifest["revision"],"target":"possession_epv_for_start",
            "training":args.train,"holdout":args.holdout,"trainingPossessions":len(training),"bandwidthMetres":h,
            "leaveOneTrainingMatchOutRMSE":candidates,"holdoutByMatch":{i:{"fitted":error(fitted,data[i]),
            "scaledHeuristic":error(base,data[i])} for i in args.holdout}}
    ordered=sorted(fitted)
    result={"format":"yffm-v5-area-epv-1","columns":COLS,"rows":ROWS,"lower":round(ordered[int(.02*len(ordered))],7),
            "upper":round(ordered[int(.98*len(ordered))],7),"values":[round(v,7) for v in fitted]}
    for p,d in ((args.out,report),(args.weights,result)):
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes((json.dumps(d,indent=2)+"\n").encode())


if __name__=="__main__":
    main()
