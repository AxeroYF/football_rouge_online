"""Fit a regularized V5 shot model on whole matches and score it on unseen fixtures."""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import random


NAMES = ["intercept","patch35LogOdds","header","directFreeKick","quickFinish","distanceBeyond18"]
PRIOR = [0.,1.,0.,0.,0.,0.]
RIDGE = [5.,15.,12.,12.,15.,12.]


def sigmoid(z):
    return 1/(1+math.exp(-max(-40.,min(40.,z))))


def predict(weights, xs):
    return sigmoid(sum(w*x for w,x in zip(weights,xs)))


def loss(p,y):
    return -math.log(max(1.e-12,p if y else 1-p))


def solve(a, b):
    n=len(b)
    matrix=[row[:]+[v] for row,v in zip(a,b)]
    for i in range(n):
        pivot=max(range(i,n),key=lambda j:abs(matrix[j][i]))
        matrix[i],matrix[pivot]=matrix[pivot],matrix[i]
        scale=matrix[i][i]
        if abs(scale)<1.e-11:
            raise ValueError("Ill-conditioned logistic fit")
        matrix[i]=[v/scale for v in matrix[i]]
        for j in range(n):
            if j!=i:
                scale=matrix[j][i]
                matrix[j]=[v-scale*w for v,w in zip(matrix[j],matrix[i])]
    return [row[-1] for row in matrix]


def fit(shots):
    weights=PRIOR[:]
    open_shots=[s for s in shots if s["kind"]!="penalty"]
    if len(open_shots)<200 or not 10<=sum(s["goal"] for s in open_shots)<=len(open_shots)-10:
        raise ValueError("Insufficient non-penalty attempts or outcomes")

    def objective(w):
        penalty=sum(r*(x-p)**2 for r,x,p in zip(RIDGE,w,PRIOR))/2
        return penalty+sum(loss(predict(w,s["features"]),s["goal"]) for s in open_shots)
    n=len(weights)
    for _ in range(40):
        h=[[float(i==j)*RIDGE[i] for j in range(n)] for i in range(n)]
        gradient=[r*(w-p) for r,w,p in zip(RIDGE,weights,PRIOR)]
        for s in open_shots:
            xs=s["features"]
            p=predict(weights,xs)
            for i,x in enumerate(xs):
                gradient[i]+=(p-s["goal"])*x
                for j in range(n):
                    h[i][j]+=p*(1-p)*x*xs[j]
        step=solve(h,gradient)
        if max(abs(x) for x in step)<1.e-8:
            break
        scale=1
        before=objective(weights)
        while scale>1.e-6:
            candidate=[w-scale*x for w,x in zip(weights,step)]
            if objective(candidate)<=before+1.e-10:
                weights=candidate
                break
            scale/=2
        else:
            break
    penalties=[s["goal"] for s in shots if s["kind"]=="penalty"]
    probability=(sum(penalties)+20*.76)/(len(penalties)+20)
    return {"modelRevision":501,"featureNames":NAMES,"weights":[round(w,9) for w in weights],
            "penalty":round(probability,9),"penaltyPriorAttempts":20}


def scores(rows):
    if not rows:
        return None
    n=len(rows)
    bins=defaultdict(list)
    edges=[.02,.05,.1,.2,.4,.65,.85]
    for p,y in rows:
        bins[sum(p>=e for e in edges)].append((p,y))
    reliability=[{"lower":([0]+edges)[i],"upper":(edges+[1])[i],"count":len(rs),
                  "predicted":sum(p for p,_ in rs)/len(rs),"observed":sum(y for _,y in rs)/len(rs)} for i,rs in sorted(bins.items())]
    return {"shots":n,"goals":sum(y for _,y in rows),"meanXg":sum(p for p,_ in rows)/n,
            "brier":sum((p-y)**2 for p,y in rows)/n,"logLoss":sum(loss(p,y) for p,y in rows)/n,
            "ece":sum(r["count"]*abs(r["predicted"]-r["observed"]) for r in reliability)/n,"bins":reliability}


def score_match(model,match):
    rows=[]
    for s in match["shots"]:
        p=model["penalty"] if s["kind"]=="penalty" else predict(model["weights"],s["features"])
        # Keep the same published precision used by the JS reporting API.
        rows.append((round(p,4),s["reference"],s["goal"],s["kind"]))
    return rows


def evaluation(model,matches):
    groups=defaultdict(list)
    per_match=[]
    for m in matches:
        rows=score_match(model,m)
        for r in rows:
            groups["all"].append(r)
            groups[r[3]].append(r)
        per_match.append((len(rows),sum((p-y)**2-(b-y)**2 for p,b,y,_ in rows),sum(loss(p,y)-loss(b,y) for p,b,y,_ in rows)))
    metrics={k:{"v5":scores([(p,y) for p,_,y,_ in rows]),"patch35":scores([(b,y) for _,b,y,_ in rows])} for k,rows in groups.items()}
    rng=random.Random(37501)
    bounds=[[],[]]
    for _ in range(1200):
        sample=rng.choices(per_match,k=len(per_match))
        n=sum(r[0] for r in sample)
        if n:
            for i in (1,2):
                bounds[i-1].append(sum(r[i] for r in sample)/n)
    def ci(values):
        values.sort()
        return [values[int((len(values)-1)*q)] for q in (.025,.975)]
    return {"metrics":metrics,"pairedFixtureBootstrap95":{"brierDifference":ci(bounds[0]),"logLossDifference":ci(bounds[1])}}


def fixture_ids(r):
    prefix=r["scenario"]["seedPrefix"]
    return {prefix+str(m["index"]) for m in r["matches"]}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for flag in ("weights","out"):
        parser.add_argument("--"+flag,required=True,type=Path)
    for flag in ("train","holdout","club-holdout"):
        parser.add_argument("--"+flag,type=Path)
    args=parser.parse_args()
    if args.club_holdout:
        if args.train or args.holdout: parser.error("Club transfer validation reads an already fitted model")
        report=json.loads(args.club_holdout.read_text(encoding="utf-8"))
        model=json.loads(args.weights.read_text(encoding="utf-8"))
        if (report["format"]!="yffm-reserve-friendly-soak-1" or report["engine"]!="v5" or
                model["simulationDigest"]!=report["sourceDigest"] or model["modelId"]!=report["reportModelId"]):
            raise ValueError("Club fixtures and the evaluated model must use the same sealed kernel")
        matches=report["rows"]
        if len(set(m["i"] for m in matches))!=report["matches"] or any(len(m["shots"])!=m["shotAttempts"] for m in matches):
            raise ValueError("Incomplete club shot observations")
        result={"format":"yffm-v5-club-xg-transfer-1","sourceDigest":report["sourceDigest"],"modelId":model["modelId"],
                "seedPrefix":report["seedPrefix"],"clubs":report["clubs"],"distinctPairings":report["distinctPairings"],
                "fixtures":len(matches),"method":"Frozen synthetic-fixture model evaluated on independent simulations of the shipped club rosters. Own goals are excluded from shot conversion; weather-shortened matches are retained.",
                "sourceFingerprint":report["sourceFingerprint"],"overall":evaluation(model,matches),"weather":{}}
        for weather in sorted({m["weather"] for m in matches}):
            cases=[m for m in matches if m["weather"]==weather]
            scores=evaluation(model,cases)
            result["weather"][weather]={"fixtures":len(cases),"allShots":scores["metrics"].get("all"),
                                        "pairedFixtureBootstrap95":scores["pairedFixtureBootstrap95"]}
        args.out.parent.mkdir(parents=True,exist_ok=True)
        args.out.write_bytes((json.dumps(result,indent=2)+"\n").encode())
        return
    if not args.train or not args.holdout: parser.error("Need both training and held-out synthetic fixtures")
    train,holdout=[json.loads(p.read_text(encoding="utf-8")) for p in (args.train,args.holdout)]
    if any(r["engine"]!="v5" or r["scenario"]["format"]!="full" or not r.get("sourceDigest") for r in (train,holdout)):
        raise ValueError("Expected complete V5 benchmark data and kernel digests")
    if train["sourceDigest"]!=holdout["sourceDigest"] or fixture_ids(train)&fixture_ids(holdout):
        raise ValueError("Need disjoint fixtures from the same kernel")
    for report in (train,holdout):
        if len(fixture_ids(report))!=len(report["matches"]):
            raise ValueError("Duplicate fixtures")
        for m in report["matches"]:
            if len(m["shots"])!=sum(s["shots"] for s in m["stats"]):
                raise ValueError("Shot observations disagree with ledger")
            for s in m["shots"]:
                if (len(s["features"])!=len(NAMES) or not all(math.isfinite(x) for x in s["features"])
                    or s["goal"] not in (0,1) or not 0<=s["reference"]<=1):
                    raise ValueError("Malformed training observation")
    examples=[s for m in train["matches"] for s in m["shots"]]
    model=fit(examples)
    model["simulationDigest"]=train["sourceDigest"]
    model["modelId"]=hashlib.sha256(json.dumps(model,sort_keys=True,separators=(",",":")).encode()).hexdigest()
    result={"model":model,"trainingFixtures":len(train["matches"]),"holdoutFixtures":len(holdout["matches"]),
            "trainingSeedPrefix":train["scenario"]["seedPrefix"],"holdoutSeedPrefix":holdout["scenario"]["seedPrefix"],
            "trainingShots":len(examples),"trainingGoals":sum(s["goal"] for s in examples),"holdout":evaluation(model,holdout["matches"])}
    for p,data in ((args.weights,model),(args.out,result)):
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes((json.dumps(data,indent=2)+"\n").encode())


if __name__=="__main__":
    main()
