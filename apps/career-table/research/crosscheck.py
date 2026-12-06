"""Extract possible independent transfer records by unique name. Never auto-approve."""
import csv,json,re,unicodedata,collections,pathlib
here=pathlib.Path(__file__).resolve().parent
src=here.parents[2]/'outputs/career-quiz/research'
def norm(n):return re.sub('[^a-z0-9]','',unicodedata.normalize('NFKD',n.lower().replace('ø','o').replace('ł','l')))
index=collections.defaultdict(set)
profiles={}
def read(f):return csv.DictReader((src/f).open(encoding='utf-8-sig'))
for p in read('profiles.csv'):
    name=re.sub(r'\s*\(\d+\)$','',p['player_name'])
    profiles[p['player_id']]={'name':name,'dob':p['date_of_birth'],'position':p['position']}
    for k in [name,p['player_slug'],p['name_in_home_country']]:
        if norm(k):index[norm(k)].add(p['player_id'])
obs={p['id']:p for p in map(json.loads,(here/'observations.jsonl').open(encoding='utf8'))}
ids={}
for c in json.loads((here/'cards.json').read_text(encoding='utf8')):
    rec=obs.get(c['cardId'],{})
    for n in [re.sub(r'\s*\(.*','',rec.get('title','')),c.get('sourceName') or '']:
        matches=index.get(norm(n),set())
        if len(matches)==1:
            ids[c['cardId']]=next(iter(matches));break
overrides={'Alisson Becker':'105470','Dani Carvajal':'138927','Neymar':'68290','Diogo Costa':'357153','Casemiro':'16306','Xavi (footballer, born 1980)':'7607'}
for id,p in obs.items():
    if p.get('title') in overrides: ids[id]=overrides[p['title']]
moves={k:[] for k in ids.values()}
for p in read('transfers.csv'):
    k=p['player_id']
    if k in moves:moves[k].append([p[f] for f in ('transfer_date','from_team_name','to_team_name','transfer_type')])
with (here/'transfers.jsonl').open('w',encoding='utf8') as out:
    for id,k in ids.items():
        if moves[k]:out.write(json.dumps(dict(id=id,tm=k,**profiles[k],moves=sorted(moves[k])),ensure_ascii=False)+'\n')

performance={k:{} for k in ids.values()}
for p in read('perf.csv'):
    k=p['player_id']
    if k in performance and float(p['nb_on_pitch'] or 0)>0:
        team=p['team_name'];season=p['season_name']
        row=performance[k].setdefault(team,[])
        if season not in row:row.append(season)
with (here/'appearances.jsonl').open('w',encoding='utf8') as out:
    for id,k in ids.items():
        if performance[k]:out.write(json.dumps(dict(id=id,tm=k,teams=performance[k]),ensure_ascii=False)+'\n')

