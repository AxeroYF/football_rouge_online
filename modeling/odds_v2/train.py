"""Patch 31 pre-match odds model. Train with --device cuda, or quote with --predict input.json."""
import argparse
import copy
import json
import math
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

HERE = Path(__file__).resolve().parent
WDL = ["home", "draw", "away"]
OPTIONS = {"halfFull":[h+"-"+f for h in WDL for f in WDL], "goals":["0-3","4-5","6+"],
           "winDrawLoss":WDL, "handicap":WDL, "cards":["0","1","2","3","4+"]}


class OddsNet(nn.Module):
    def __init__(self, team_dim, history_dim):
        super().__init__()
        # One encoder for both sides. The product lets the fixture layer learn matchups.
        self.side = nn.Sequential(nn.Linear(team_dim,64), nn.LayerNorm(64), nn.SiLU(),
                                  nn.Linear(64,48), nn.SiLU())
        self.match = nn.Sequential(nn.Linear(3*48,96), nn.LayerNorm(96), nn.SiLU(),
                                   nn.Dropout(.15), nn.Linear(96,64), nn.SiLU())
        self.history = nn.Sequential(nn.Linear(history_dim,48), nn.SiLU(), nn.Dropout(.12),
                                     nn.Linear(48,64), nn.SiLU())
        self.head = nn.Linear(64,35)  # half/full (9), goals band × margin (21), cards (5)
        for key,size in (("side",team_dim),("history",history_dim)):
            self.register_buffer(key+"_mean",torch.zeros(size))
            self.register_buffer(key+"_scale",torch.ones(size))
            self.register_buffer(key+"_active",torch.ones(size))

    def forward(self, home, away, history, is_sim):
        norm = lambda x,mu,sigma,active: ((x-mu)/sigma).clamp(-5,5)*active
        h = self.side(norm(home,self.side_mean,self.side_scale,self.side_active))
        a = self.side(norm(away,self.side_mean,self.side_scale,self.side_active))
        matchup = self.match(torch.cat((h,a,h*a),dim=1))
        form = self.history(norm(history,self.history_mean,self.history_scale,self.history_active))
        return self.head(torch.where(is_sim[:,None],matchup,form))


def handicap_probs(diff, line):
    adjusted = torch.arange(-3,4,device=diff.device)[None,:] + line[:,None]
    return torch.stack([(diff * mask).sum(1) for mask in (adjusted>0,adjusted==0,adjusted<0)],1)


def markets(logits, cup, line):
    joint = logits[:,9:30].softmax(1).reshape(-1,3,7)
    diff = joint.sum(1)
    straight = handicap_probs(diff,torch.zeros_like(line))
    half = logits[:,:9].reshape(-1,3,3)
    # League full-time marginal must agree with the straight-result market.
    league_half = (half.softmax(1)*straight[:,None,:]).reshape(-1,9)
    half_full = torch.where(cup[:,None],half.flatten(1).softmax(1),league_half)
    return {"halfFull":half_full,"goals":joint.sum(2),"winDrawLoss":straight,
            "handicap":handicap_probs(diff,line),"cards":logits[:,30:].softmax(1)}, diff


def targets(y, line):
    def result(v):
        return torch.where(v>0,0,torch.where(v==0,1,2))
    return dict(halfFull=y[:,0],goals=y[:,1],winDrawLoss=result(y[:,2]-3),
                handicap=result(y[:,2]-3+line),cards=y[:,3])


def loss(logits,y,cup,line,w):
    probs,_ = markets(logits,cup,line)
    labels = targets(y,line)
    total = logits.new_zeros(())
    for key,weight in (("halfFull",1.),("goals",1.),("winDrawLoss",.65),("handicap",.65),("cards",.25)):
        t = labels[key]
        valid = w*(t>=0)
        nll = -probs[key].gather(1,t.clamp_min(0)[:,None]).squeeze(1).clamp_min(1e-8).log()
        total += weight * (valid*nll).sum()/valid.sum().clamp_min(1e-8)
    joint = F.cross_entropy(logits[:,9:30],y[:,1]*7+y[:,2],reduction="none")
    return total + .35*(w*joint).sum()/w.sum()


def prior_probs(train_y, line):
    """Training-frequency benchmark, evaluated on the identical fixtures and lines."""
    prior = lambda col,n: (torch.bincount(col[col>=0],minlength=n)+1).float()
    hf = prior(train_y[:,0],9)
    joint = prior(train_y[:,1]*7+train_y[:,2],21).reshape(3,7)
    cards = prior(train_y[:,3],5)
    diff = (joint.sum(0)/joint.sum()).expand(len(line),-1)
    return dict(halfFull=(hf/hf.sum()).expand(len(line),-1),
                goals=(joint.sum(1)/joint.sum()).expand(len(line),-1),
                winDrawLoss=handicap_probs(diff,torch.zeros_like(line)),handicap=handicap_probs(diff,line),
                cards=(cards/cards.sum()).expand(len(line),-1))


def scores(probs, labels):
    metrics = {}
    for key,p in probs.items():
        t=labels[key]; valid=t>=0
        if not valid.any(): continue
        t=t[valid]; p=p[valid]
        metrics[key] = {"n":len(t),"brier":round(float(((p-F.one_hot(t,p.shape[1]))**2).sum(1).mean()),6),
                        "logLoss":round(float(-p.gather(1,t[:,None]).clamp_min(1e-8).log().mean()),6)}
    return metrics


def run(opt):
    dev=torch.device(opt.device)
    if dev.type=="cuda" and not torch.cuda.is_available(): raise RuntimeError("请在 Colab 选择 GPU 运行时")
    if dev.type=="cpu": torch.set_num_threads(min(4,torch.get_num_threads()))
    torch.manual_seed(31); rng=np.random.default_rng(31)
    with np.load(opt.data,allow_pickle=False) as z: data=dict(z)
    tensor=lambda x: torch.as_tensor(x,device=dev)
    table,side,hist,y=[tensor(data[k]) for k in ("table","side","hist","y")]
    y=y.long(); side=side.long()
    fold=data["split"]; sim=data["stage"]!="history"; is_sim=tensor(sim); cup=hist[:,0]>0
    ids = np.flatnonzero(fold==0)
    for k in (0,1,2):
        for j in range(k):
            assert not set(data["groups"][fold==k]).intersection(data["groups"][fold==j])
    model=OddsNet(table.shape[1],hist.shape[1]).to(dev)
    train_side=side[tensor((fold==0)&sim)].flatten()
    for key,array in (("side",table[train_side]),("history",hist[tensor((fold==0)&~sim)])):
        getattr(model,key+"_mean").copy_(array.mean(0))
        sd=array.std(0,unbiased=False)
        getattr(model,key+"_scale").copy_(sd.clamp_min(.25))
        getattr(model,key+"_active").copy_(sd>1e-7)
    counts=np.bincount(data["groups"][ids])
    weights=np.zeros(len(y),dtype="f4")
    for mask,share in ((sim,.8),(~sim,.2)):
        subset=ids[mask[ids]]
        weight=1/np.sqrt(counts[data["groups"][subset]])
        weights[subset]=share*len(ids)*weight/weight.sum()
    weights=tensor(weights)
    def forward(i):
        return model(table[side[i,0]],table[side[i,1]],hist[i],is_sim[i])
    @torch.no_grad()
    def evaluate(k):
        model.eval(); result={}
        for flag,label in ((True,"simulation"),(False,"history")):
            ix=tensor(np.flatnonzero((fold==k)&(sim==flag)))
            # A fixed +1 line gives a common target. Historical booked lines are scored separately.
            line=torch.ones_like(y[ix,0]); logits=forward(ix)
            probs,_=markets(logits,cup[ix],line); truth=targets(y[ix],line)
            baseline=prior_probs(y[tensor((fold==0)&(sim==flag))],line)
            result[label]=dict(matches=len(ix),model=scores(probs,truth),frequency=scores(baseline,truth))
            actual=tensor(data["line"])[ix]; valid=actual!=99
            if valid.any():
                actual=actual[valid]; p,_=markets(logits[valid],cup[ix][valid],actual)
                result[label]["archivedHandicap"]=scores({"handicap":p["handicap"]},targets(y[ix][valid],actual))
        return result
    opt.out.mkdir(parents=True,exist_ok=True)
    optimizer=torch.optim.AdamW(model.parameters(),lr=.0012,weight_decay=.012)
    best=float("inf"); best_epoch=0; saved=None
    for epoch in range(1,opt.epochs+1):
        model.train()
        for idx in np.array_split(rng.permutation(ids),math.ceil(len(ids)/256)):
            i=tensor(idx); line=torch.randint(-2,3,(len(i),),device=dev)
            v=loss(forward(i),y[i],cup[i],line,weights[i])
            optimizer.zero_grad(set_to_none=True); v.backward()
            nn.utils.clip_grad_norm_(model.parameters(),3); optimizer.step()
        val=evaluate(1)
        score=np.mean([np.mean([v["logLoss"] for k,v in group["model"].items() if k!="cards"]) for group in val.values()])
        if score<best-1e-5:
            best=float(score); best_epoch=epoch; saved=copy.deepcopy(model.state_dict())
        if epoch==1 or epoch%5==0: print(f"epoch {epoch}  validation log loss {score:.4f}",flush=True)
        if epoch-best_epoch>=10: break
    if saved is None: raise RuntimeError("Training produced no finite validation score")
    model.load_state_dict(saved)
    metadata=dict(version=2,engine=str(data["engine"]),teamFields=data["fields"].tolist(),
                  historyFields=data["hist_fields"].tolist(),parameterCount=sum(p.numel() for p in model.parameters()),
                  bestEpoch=best_epoch)
    torch.save(dict(metadata=metadata,state=model.cpu().state_dict()),opt.out/"odds-v2.pt")
    model.to(dev)
    report=dict(**metadata,device=str(dev),splitCounts={label:{s:int(((fold==k)&mask).sum()) for s,mask in
                (("simulation",sim),("history",~sim))} for k,label in enumerate(("train","validation","test"))},
                validation=evaluate(1),test=evaluate(2),handicapEvaluation="fixed home +1 unless archivedHandicap")
    (opt.out/"backtest.json").write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False),encoding="utf8")
    print(f"{metadata['parameterCount']:,} parameters, best epoch {best_epoch}. Saved to {opt.out}",flush=True)


@torch.no_grad()
def quote(checkpoint, fixture):
    cp=torch.load(checkpoint,map_location="cpu",weights_only=True)
    meta=cp["metadata"]; fields=meta["teamFields"]; hist_fields=meta["historyFields"]
    model=OddsNet(len(fields),len(hist_fields)); model.load_state_dict(cp["state"]); model.eval()
    has_s="home" in fixture and "away" in fixture; has_h="history" in fixture
    if not (has_s or has_h): raise ValueError("Supply home and away feature dictionaries, or a history vector")
    if ("home" in fixture)!=("away" in fixture): raise ValueError("Both team feature dictionaries are required")
    alpha=float(fixture["simulationWeight"]) if has_s and has_h else float(has_s)
    if not 0<=alpha<=1: raise ValueError("simulationWeight must be between 0 and 1")
    def team(k):
        values=fixture.get(k,{})
        if has_s and not any(key in values for key in fields): raise ValueError("No known team features: "+k)
        return torch.tensor([[values.get(f,0) for f in fields]],dtype=torch.float32)
    h,a=team("home"),team("away")
    x=torch.tensor([fixture.get("history",[0]*len(hist_fields))],dtype=torch.float32)
    if x.shape!=(1,len(hist_fields)) or not all(torch.isfinite(t).all() for t in (h,a,x)): raise ValueError("Invalid pre-match features")
    cup=torch.tensor([bool(fixture.get("cup",x[0,0].item()))])
    experts=[(w,model(h,a,x,torch.tensor([flag]))) for w,flag in ((alpha,True),(1-alpha,False)) if w>0]
    def combined(line):
        ps=[(w,markets(l,cup,torch.tensor([line]))[0]) for w,l in experts]
        return {k:sum(w*p[k] for w,p in ps)[0] for k in OPTIONS}
    line=fixture.get("line")
    if line is None: line=min(range(-2,3),key=lambda n:(float(((combined(n)["handicap"]-1/3)**2).sum()),abs(n)))
    if line not in (-2,-1,0,1,2): raise ValueError("Home handicap must be -2 through +2")
    return dict(homeHandicap=line,markets={k:{label:{"probability":float(v),"fairOdds":round(1/float(v),2)}
                for label,v in zip(OPTIONS[k],p)} for k,p in combined(line).items()})


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data",type=Path,default=HERE/"data.npz")
    parser.add_argument("--out",type=Path,default=HERE/"result")
    parser.add_argument("--device",choices=["cpu","cuda"],default="cpu")
    parser.add_argument("--epochs",type=int,default=60)
    parser.add_argument("--predict",type=Path)
    args=parser.parse_args()
    if args.predict: print(json.dumps(quote(args.out/"odds-v2.pt",json.loads(args.predict.read_bytes())),indent=2))
    else: run(args)
