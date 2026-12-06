from review import *
local={};enr={}
# Reuse existing club IDs for consistent artwork, hints and duplicate checks.
for q in json.load(open('../released.json',encoding='utf8')):
 if q['status']!='reviewed' or obs[q['id']].get('title') not in prior:continue
 p=analyze(next(c for c in cards if c['cardId']==q['id']))
 byclub={}
 # For old decisions read the original exact source clubs, with explicit order exceptions.
 rs=obs[q['id']]['rows'];rs=[next(r for r in reversed(rs) if r['phase']=='youth')]+[r for r in rs if r['phase']=='senior']
 idx={'Federico Valverde':[0,1,2,4,3],'Thibaut Courtois':[0,1,3,2,4],'David Beckham':[0,1,2,1,3,4,5,4,6,4,7],'Toni Kroos':[0,1,2,3,2,4]}.get(obs[q['id']]['title'],list(range(len(rs))))
 for s,i in zip(q['steps'],idx):
    k=resolve(rs[i],set(p['pool']))
    if k and s['type']!='reserve':local[k]=[s['badge'],s['name']]
    if k:enr[k]=s['name']
known={'148':'tottenham-hotspur','631':'chelsea','543':'wolverhampton-wanderers','610':'ajax','383':'psv-eindhoven','234':'feyenoord','336':'sporting-cp','1041':'lyon','1082':'lille','1481':'besiktas','141':'galatasaray','6195':'napoli','681':'real-sociedad','150':'real-betis','1050':'villarreal','131':'barcelona','23826':'rb-leipzig','29':'everton','1237':'brighton','931':'fulham','873':'crystal-palace','399':'leeds-united','180':'southampton','1148':'brentford','989':'bournemouth','418':'real-madrid'}
existing=json.load(open('../badges/index.json',encoding='utf8'))
for v in existing:
 if v.startswith("tm-"):continue
 hits=byname.get(norm(existing[v]['name']),set())
 if len(hits)==1:known.setdefault(next(iter(hits)),v)
known.update({'409':'salzburg','656':'al-sadd','6600':'internacional','199':'corinthians','2440':'dc-united','41':'hamburg','472':'las-palmas','347':'metz','1286':'newells','209':'river-plate','63321':'vancouver','3911':'brest'})
for k,v in known.items():
 if k not in local and (pathlib.Path('../badges/'+v+'.webp').exists() or pathlib.Path('../../../versus/public/assets/club-badges/'+v+'.webp').exists()):local[k]=[v,None]
def logo(k):return parent.get(k,k) if isreserve(k) or isy(k) else k
if __name__=='__main__':
 targets={"62074":teams["62074"]}
 allclubs=set(teams)
 for c in sorted(cards,key=lambda c:c['cardId'] not in json.load(open('priority.json'))):
    id=c['cardId'];rec=analyze(c);o=obs[id];rs=o.get('rows',[]);ys=[r for r in rs if r['phase']=='youth']
    for r in ys[-1:]+[r for r in rs if r['phase']=='senior']:
        k=resolve(r,set(rec['pool'])) or resolve(r,allclubs)
        if k and logo(k) not in local:targets[logo(k)]=teams[logo(k)]
 dump(D/'targets.json',targets);print(len(targets))

