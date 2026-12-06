"""Compare each candidate to independent player, club, transfer and appearance records."""
from prepare import *
from datetime import date
cache=json.load(open(D/'cache.json',encoding='utf8'))
teams=cache['teams'];parent=cache['parent'];profiles=cache['profiles']
cards=json.load(open('cards.json',encoding='utf8'))
obs={x['id']:x for x in rows('observations.jsonl')}
bio={x['id']:x for x in rows('biographies.jsonl')}
prior={l.split('|')[0] for l in open('decisions.txt',encoding='utf8')}
def clean(s):return re.sub(r'\s*\((?:loan|Leihe|Leihgabe|loan return)\)|→|\s*\(-?\s*\d{4}\)','',s,flags=re.I).strip()
def short(s):
 s=re.sub(r'\b(?:football club|futebol clube|fútbol club|calcio|f\.?c\.?|s\.?c\.?|a\.?c\.?|s\.?s\.?|c\.?f\.?|afc|as|cd|fk|sk|sv|vfb|vfl|scd|club|us|ud|rcd|rc|ca|ssc|ssv|nk|gnk|bk|if|ff|ks|kv|fk|rsc|sl|ac[fr]|cs|cfb|sad|sa|de|1\.)\b',' ',clean(s),flags=re.I)
 return norm(re.sub(r'\bII$','B',s))
def youth(n):return bool(re.search(r'\b(?:U[- ]?\d+|Under[- ]?\d+|Youth|Yth\.?|Jgd\.?|Sub[- ]?\d+|Primavera|Academy|Acad\.?|Jugend|U\.?\d+|Juniores|Junio[ru]s? [AB]|Juvenil)\b',n,re.I))
def resname(n):return clean(n)!='Willem II' and bool(re.search(r'(?:\b(?:B|C|II|III|reserves?|amateurs?|Castilla|Atlètic|Mestalla|Primavera|U[- ]?23|U[- ]?21|Next Gen)$|^Dynamo-2 Kyiv|^Jong\b|^Bilbao Athletic|^Sevilla Atlético|^Juventus Next Gen)',clean(n),re.I))
def isy(k):return any(youth(n) for n in teams.get(k,[]))
def isreserve(k):return k in {"46721","62074"} or any(resname(n) for n in teams.get(k,[]))
def seasons(s): 
 y=int(s.split('/')[0]);return y if y>=1000 else (1900+y if y>40 else 2000+y)
def start(r):
 a=re.search(r'\d{4}',r['year']);return int(a[0]) if a else None
def last(r):
 a=re.findall(r'\d{4}',r['year']);return (2026 if r['year'].endswith(('–','-')) else int(a[-1])) if a else None
def league(r):
 n=re.search(r'\d+',r.get('leagueApps',''));return int(n[0]) if n else None
byname=collections.defaultdict(set);byshort=collections.defaultdict(set)
overrides=json.load(open('club-aliases.json',encoding='utf8')) if pathlib.Path('club-aliases.json').exists() else {}
for k,ns in teams.items():
 for n in ns+overrides.get(k,[]):
    byname[norm(clean(n))].add(k)
    if len(short(n))>=4:byshort[short(n)].add(k)
def resolve(r,pool):
 vals=[clean(r['club']),re.sub(r' \((?:youth|football|football club)\)$','',r.get('article') or '')]
 if resname(vals[0]) and not resname(vals[1]):vals=vals[:1]
 forced={'acmilan':'5','acmailand':'5','asmonacob':'9668','monacob':'9668','benficalissabonb':'10330','fcwinterthurii':'14156','guangzhoufc':'10948','guangzhouevergrande':'10948','basconia':'6665','realmadridc':'2868','argentinoracing':'1444'}
 k=forced.get(norm(vals[0]))
 if k in pool:return k
 for ix,fn in [(byname,norm),(byshort,short)]:
    for v in vals:
        a=ix.get(fn(v),set())&pool
        if len(a)==1:return next(iter(a))
 return None
byplayer=collections.defaultdict(set);bydob=collections.defaultdict(set)
for k,p in profiles.items():
 for n in p[3]:byplayer[n].add(k)
 bydob[p[1]].add(k)
def identify(o,c,b):
 ids=set();title=re.sub(r' \(.*','',o.get('title',''))
 for n in [title,c.get('sourceName') or '']:ids.update(byplayer[norm(n)])
 linked=set(b.get('tm',[]))| (set(b.get('deTM',[])) if b.get('linked') else set())
 dob=b.get('dob')
 if dob:
    hits=(ids|linked)&bydob[dob]
    if len(hits)==1:return next(iter(hits)),True
 if len(ids)==1:return next(iter(ids)),False
 return None,False
allteams=set(teams)
nf={x['id']:x for x in rows('national.jsonl') if x.get('rows')} if pathlib.Path('national.jsonl').exists() else {}
def nftrows(id):
 return [{'club':re.sub(r' \([A-Z]{2}\)$','',r[1].split('National team')[0]).strip(),'season':int(r[0][:4]),'apps':r[4]} for r in nf.get(id,{}).get('rows',[]) if len(r)>=5 and r[0][:4].isdigit()]
def analyze(c):
 id=c['cardId'];o=obs[id];b=bio.get(id,{});tm,solid=identify(o,c,b)
 reasons=[]; trace=[]
 def flag(field,detail):reasons.append(field+' · '+detail)
 events=cache['events'].get(tm,[]);perf=cache['apps'].get(tm,{})
 dates={k:ds for k,ds in cache.get('dates',{}).get(tm,{}).items() if k in teams}
 more=cache.get('moreMoves',{}).get(tm,[])
 own=set(perf)|set(dates)|{k for e in events+more for k in e[1:3]}
 pool=own|{parent[k] for k in own if k in parent}
 ns=nftrows(id);nperf=collections.defaultdict(set);nm={}
 for n in ns:
    k=resolve(n,pool) or resolve(n,allteams)
    if k and n['apps'].isdigit() and int(n['apps'])>0:nperf[k].add(n['season']);nm[k]=n['club']
 pool.update(nperf)
 if not solid and id in nf:
    tm=None;events=[];dates={};perf={};pool=set(nperf);solid=True
 if not solid:flag('身份','姓名、生日或外部ID未能在独立名录唯一对应')
 if tm and ((profiles[tm][2]=='Goalkeeper')!=(c['role']=='GK')):flag('身份','卡片位置与外部身份不符')
 if not events and not nperf:flag('转会','缺少独立转会记录')
 if not perf and not nperf:flag('出场','缺少独立赛季记录')
 rs=o.get('rows',[]);young=[r for r in rs if r['phase']=='youth'];senior=[r for r in rs if r['phase']=='senior']
 german=b.get('rows',[]) if b.get('linked') else []
 dy=[r for r in german if r['phase']=='youth']
 ds=[r for r in german if r['phase']=='senior']
 dr=[resolve(r,pool) or resolve(r,allteams) for r in ds]
 unresolved={}
 def resolve_row(r):
    k=resolve(r,pool) or resolve(r,allteams)
    if not k:unresolved[clean(r['club'])]=r.get('article')
    return k
 if not senior:flag('成年','无可用生涯表')
 route=[]
 def node(k,r,stage,**more):return dict(tmClub=k,club=clean(r['club']),type=stage,loan=r['loan'],year=r['year'],**more)
 if young:
    r=young[-1];k=resolve_row(r);dk=(resolve(dy[-1],pool) or resolve(dy[-1],allteams)) if dy else None
    youth_events=[v for e in events for v in e[1:3] if isy(v) and (not senior or not start(senior[0]) or int(e[0][:4])<=start(senior[0])+1)]
    def family(v):
        if k==parent.get(v) or v==k:return True
        return any(short(re.sub(r' (?:U[- ]?\d+|Youth|Yth\.?|Jgd\.?|Sub[- ]?\d+|Primavera|Academy).*','',n,flags=re.I))==short(r['club']) for n in teams.get(v,[]))
    if dk and dk!=k:flag('青训','英德最后阶段不一致 '+r['club']+' / '+dy[-1]['club'])
    if not k or not (dk==k or (youth_events and family(youth_events[-1]))):flag('青训','最后青训队缺印证 '+r['club'])
    route.append(node(k,r,'youth',corroboration='de' if dk and dk==k else 'transfer'))
 else:flag('青训','无明确出道青训')
 keys=[resolve_row(r) for r in senior]
 represented=set(keys)
 for r,k in zip(ds,dr):
    if not k and resname(r['club']) and not youth(r['club']) and not any(resname(x['club']) and start(x)==start(r) for x in senior):flag('预备队','德文另列 '+r['club']+' '+r['year'])
    if k and k not in represented and not isy(k) and not re.match(r'^0\b',r['apps']):flag('差异','德文多列 '+r['club'])
 for k in nperf:
    if k not in represented and not isy(k):flag('差异','国家队资料库另列 '+nm[k])
 for n in ns:
    if n['apps'].isdigit() and int(n['apps'])>0 and resname(n['club']) and not (resolve(n,pool) or resolve(n,allteams)) and not any(resname(x['club']) and (start(x) or 0)-1<=n['season']<=(last(x) or 0) for x in senior):
        flag('预备队','国家队资料库另列 '+n['club'])
 for k in perf:
    if k not in represented and not isy(k):
        # English development squads with no place in an adult league.
        if any('Reserves' in n for n in teams[k]):continue
        flag('差异','出场表多列 '+teams[k][0])
 for e in events:
    if e[3]=='Loan' and e[2] not in represented and not isy(e[2]):flag('租借','转会表另有租借 '+teams[e[2]][0])
 # Gather loan intervals belonging to the contract-holder, sorted as in the source.
 placement={};additions=collections.defaultdict(list)
 for i,(r,k) in enumerate(zip(senior,keys)):
    if not k:flag('俱乐部','未对应独立记录 '+r['club']);continue
    y=start(r);z=last(r)
    if not y or not z:flag('年份','缺起止年 '+r['club']);continue
    if y>2026:flag('年份','尚未开始 '+r['club'])
    if i and start(senior[i-1]) and y<start(senior[i-1]):flag('年份','起始年逆序 '+r['club'])
    played=sorted({s for s in ({seasons(v) for v in perf.get(k,[])} | nperf.get(k,set())) if y-1<=s<=z})
    deagree=any(v==k and start(h) is not None and abs(start(h)-y)<=1 and h['loan']==r['loan'] for h,v in zip(ds,dr))
    moved=any(e[2]==k and abs(int(e[0][:4])-y)<=1 for e in events)
    dd=[d for d in dates.get(k,[]) if y<=int(d[:4])<=z]
    if not played and not dd and not (league(r) and moved and deagree):flag('出场','此阶段未交叉证实 '+r['club']+' '+r['year'])
    if league(r)==0 and (not (played or dd) or keys.count(k)>1):flag('出场','联赛0场，需查杯赛 '+r['club'])
    if r['loan'] and not any(e[3]=='Loan' and e[2]==k and abs(int(e[0][:4])-y)<=1 for e in events):flag('租借','未印证借入 '+r['club'])
    if not r['loan'] and any(e[3]=='Loan' and e[2]==k and abs(int(e[0][:4])-y)<=1 for e in events) and not any(v==k and h['loan'] for h,v in zip(senior,keys)):flag('租借','转会表标租借 '+r['club'])
    placement[i]=node(k,r,'reserve' if resname(r['club']) or isreserve(k) else 'loan' if r['loan'] else 'first',seasons=played,dated=[dd[0],dd[-1]] if dd else [],german=deagree)
    if r['loan']:continue
    loans=[]
    for j in range(i+1,len(keys)):
        h=senior[j]
        if not h['loan']:break
        if not keys[j] or not start(h):continue
        es=[e for e in events if e[3]=='Loan' and e[2]==keys[j] and abs(int(e[0][:4])-start(h))<=1]
        if len(es)!=1:flag('租借','借出日期不唯一 '+h['club']);continue
        e=es[0]
        if e[1]!=k and parent.get(e[1])!=k:flag('租借','母队归属需确认 '+h['club']);continue
        ends=[v[0] for v in events if v[1]==keys[j] and (v[2]==k or parent.get(v[2])==k) and v[3]=='Return from loan' and v[0]>=e[0]]
        if not ends:flag('回归','缺租期结束记录 '+h['club']);continue
        loans.append((j,e[0],ends[0]))
    if not loans:continue
    # Assign actual parent-team seasons to periods outside loans. A season spanning
    # more than one possible spell needs match dates, never an inferred return.
    incoming=[e[0] for e in events if e[2]==k and e[0]<=loans[0][1] and e[3]!='Return from loan']
    outgoing=[e[0] for e in events if e[1]==k and e[0]>=loans[-1][2] and e[3]!='Loan']
    lo=min(incoming[-1],str(y)+'-01-01') if incoming and (not isy(k)) and not any(e[0]==incoming[-1] and e[1]!=k and not isy(e[1]) for e in events if e[2]==k) else incoming[-1] if incoming else str(y)+'-01-01';hi=outgoing[0] if outgoing else str(z)+'-12-31'
    spells=list(zip([i]+[l[0] for l in loans],[lo]+[l[2] for l in loans],[l[1] for l in loans]+[hi]))
    present=set()
    for j,l,h in spells:
        if any(l<=d<h for d in dd):present.add(j)
    uncertain=[]
    for season in played:
        if season<y and str(season+1)+'-07-01'<lo:continue
        calendar=str(season) in perf.get(k,[]) and not any('/' in n and seasons(n)==season for n in perf.get(k,[]))
        first=str(season)+('-01-01' if calendar else '-07-01');limit=str(season+1)+('-01-01' if calendar else '-07-01')
        hits=[j for j,l,h in spells if (date.fromisoformat(h)-date.fromisoformat(l)).days>2 and l<limit and h>first]
        if not hits and (limit<=lo or first>=hi) and any(j!=i and v==k for j,v in enumerate(keys)):continue
        if len(hits)==1:present.add(hits[0])
        else:uncertain.append((season,hits))
    for season,hits in uncertain:
        if not hits or not set(hits)<=present:flag('回归','赛季无法唯一定位母队出场 '+r['club']+' '+str(season))
    if not present:flag('回归','母队实际出场阶段未知 '+r['club'])
    original=placement.pop(i)
    for j in sorted(present):additions[j].append({**original,'spell':next([l,h] for index,l,h in spells if index==j)})
 for i in range(len(keys)):
    if i in placement:route.append(placement[i])
    route.extend(additions[i])
 for a,h in zip(route[1:],route[2:]):
    if a.get('dated') and h.get('dated') and not (a.get('spell') or h.get('spell')) and a['dated'][0]>h['dated'][-1]:
        flag('顺序','比赛日期与排序相反 '+a['club']+' / '+h['club'])
 for e in events:
    if e[3]=='Loan' and not isy(e[2]) and not any(s['loan'] and s['tmClub']==e[2] for s in route):flag('租借','题面缺租期 '+teams[e[2]][0]+' '+e[0])
 return dict(id=id,nft=nf.get(id,{}).get("url"),tm=tm,identity=profiles.get(tm,[])[:3],route=route,reasons=list(dict.fromkeys(reasons)),unresolved=unresolved,pool=sorted(pool))
if __name__=='__main__':
 result=[analyze(c) for c in cards if obs[c['cardId']].get('title') not in prior]
 dump(D/'review.json',result)
 print(len(result),sum(not v['reasons'] for v in result),collections.Counter(s.split(' · ')[0] for p in result for s in set(p['reasons'])).most_common())

