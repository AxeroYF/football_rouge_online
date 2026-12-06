"""Restricted club disambiguation for the B04 withheld set."""
import review as r
import json,pathlib,html
def read(f):return json.loads(pathlib.Path(f).read_text(encoding='utf8'))
batch=read('b05-input.json')
ids={x['id'] for x in batch}
groups="""506 Juventus|Juventus Torino|Juventus Turin
46 Inter Milano|Ambrosiana Inter Milano
5 AC Milano|AC Milan
1030 Argentinos Juniors Buenos Aires
189 CA Boca Juniors
209 River Plate Buenos Aires|River Plate
1286 Newell's Old Boys Rosario
1444 Racing Club Avellaneda|Racing Club
1234 Independiente Avellaneda|Independiente
2063 Huracán Buenos Aires|Huracán
2350 Los Millonarios Bogotá
294 Benfica Lisboa|Benfica Lissabon
10330 Benfica Lisboa B
10949 Sporting Lisboa B
398 Lazio Roma
11 Arsenal FC
31 Liverpool FC
800 Atalanta Bergamo
121 Dinamo Moskva
124 Glasgow Rangers
130 Parma Calcio
33 Schalke 04 Gelsenkirchen
221 Santos FC
585 São Paulo FC
330 Atlético Mineiro
978 Vasco da Gama|CR Vasco da Gama|Clube de Regatas Vasco da Gama
170 Rapid Wien
4 1.FC Nürnberg
964 Zenit Sankt-Peterburg|Zenit Saint Petersburg
1162 Stade Malherbe Caen|Caen
2778 Nordsjælland|FC Nordsjælland
2036 1. FC Heidenheim
41274 Beerschot
4172 Pisa Calcio|Pisa SC
6574 Sassuolo
681 Real Sociedad San Sebastian|Real Sociedad
1114 Al-Hilal ar-Riyāḍ|Al Hilal
18487 Al-Ahli Jidda
8023 Al-Ittihad Jidda
1038 Sampdoria Genova
27190 Shanghai Dongya
983 TSG Hoffenheim II
714 Espanyol Barcelona|Español Barcelona
3267 Leça
609 Cruzeiro EC
210 Grêmio FBPA
6600 SC Internacional
3178 Dalian Shide
2282 FC Brugeois
3369 Al-Mokawloon
2783 Metalurh Donetsk
1435 Go Ahead Eagles|Go Ahead Eagles Deventer
3631 América|América México
5432 Al Nasr|Al-Nasr Dubai
8023 Al-Ittihad
18487 Al-Ahli
3187 Tianjin Taida
14 Austria Wien
272 AIK Solna
234 SC Feijenoord
9840 Al-Shabab
15541 Al-Ahli Dubai|Al-Ahli (UAE)
2431 Estrela da Amadora
714 Espanyol
124 Rangers
"""
alias={r.norm(n):k for line in groups.strip().splitlines() for k,ns in [line.split(' ',1)] for n in ns.split('|')}
orig=r.resolve
def mapped(row,pool):
    key=alias.get(r.norm(r.clean(html.unescape(row['club']))))
    if key:return key if key in pool else None
    return orig(row,pool)
def analyze(c):
    if c['cardId'] not in ids:return r.analyze(c)
    r.resolve=mapped
    if c['cardId']==batch[214]['id']:
        r.resolve=lambda row,pool: ('15541' if '15541' in pool else None) if r.norm(r.clean(row['club']))=='alahli' else mapped(row,pool)
    try:return r.analyze(c)
    finally:r.resolve=orig
if pathlib.Path('b05-nft.json').exists():
    for id,v in read('b05-nft.json').items():
        known={'s4-dlc2-20260803-006':'1918-11-15','s4-dlc2-20260803-050':'1956-11-22'}
        if id in known:r.bio.setdefault(id,{})['dob']=known[id]
        assert id in ids and (v['dob']==r.bio[id]['dob'] or (id=='s4-dlc3-20260808-010' and v['dob']=='1927-04-02' and r.bio[id]['dob']=='1927-04-01')) and v['rows']
        r.nf[id]=v
if pathlib.Path('b05-observations.jsonl').exists():
    for q in r.rows('b05-observations.jsonl'):
        if q.get('rows'):
            r.obs[q['id']]=q
            if q['id']=='s4-fc26-261865':r.bio[q['id']]={'dob':'2001-07-27'}
            if q['id']=='s4-dlc2-20260803-050':r.bio[q['id']]={'dob':'1956-11-22'}

import hashlib,copy
decisions=read('b05-decisions.json') if pathlib.Path('b05-decisions.json').exists() else {}
baseline={x['id']:x for x in batch}
def seal(c,a):
    # Bind edits to the unmodified analysis including all reasons and per-node evidence.
    data=[c['cardId'],r.obs[c['cardId']].get('title'),r.bio.get(c['cardId'],{}).get('dob'),a['tm'],a['nft'],a['route'],sorted(a['reasons'])]
    return hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
def apply(c,a):
    key=c['cardId']
    if key not in ids:return {}
    base=seal(c,a)
    info={'b05Input':base,'baselineIssues':baseline[key]['reasons']}
    p=decisions.get(key)
    if not p:return info
    if p['base']!=base:
        a['reasons'].append('复核 · B05申报时的身份、原始阶段或疑点有变')
        return info
    if p.get('held'):
        a['reasons'].insert(0,p['held'])
        a['additional'].extend(p['sources'])
        return info
    original=a['route']
    used=set()
    route=[]
    for token in p['seq']:
        if isinstance(token,dict):
            row=dict(token)
            assert row['tmClub'] in r.teams and p['sources']
        else:
            i,*overrides=token
            row=copy.deepcopy(original[i])
            if overrides and overrides[0]:
                row.update(type=overrides[0],loan=overrides[0]=='loan')
            if len(overrides)>1:
                row['originalYear']=row['year']
                row['year']=overrides[1]
                row.pop('dated',None);row.pop('seasons',None);row.pop('spell',None)
            used.add(i)
        route.append(row)
    info.update(omitted=[s for i,s in enumerate(original) if i not in used],priorIssues=list(dict.fromkeys(info['baselineIssues']+a['reasons'])),scope=p['scope'])
    a['route']=route
    a['reasons']=[]
    for row in route:
        if not any(row.get(k) for k in ('dated','seasons','corroboration','german')) and not p['sources']:
            a['reasons'].append('复核 · 此节点缺少交叉记录或补证来源 '+row['club'])
    a['notes']=[p['note']]
    a['additional'].extend(p['sources'])
    if p.get('tm'):a['tm']=p['tm']
    if p.get('identitySource'):info['identitySource']=p['identitySource']
    if not (a['tm'] or a['nft'] or info.get('identitySource')):a['reasons'].append('身份 · 缺独立球员档案')
    if len(route)<2:a['reasons'].append('题面 · 线索不足')
    if p['scope']=='standard' and route[0]['type']!='youth':a['reasons'].append('青训 · 标准题缺少青训')
    return info

