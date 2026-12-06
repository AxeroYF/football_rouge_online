"""Prepare identity and club indices from the pinned independent dataset."""
import csv,collections,json,re,unicodedata,pathlib,sys
D=pathlib.Path('../../../outputs/career-quiz/research')
def csvrows(s):return csv.DictReader((D/(s+'.csv')).open(encoding='utf8'))
def rows(f):return [json.loads(l) for l in open(f,encoding='utf8') if l.strip()]
def norm(s):return re.sub('[^a-z0-9]','',unicodedata.normalize('NFKD',s.lower().translate(str.maketrans('øłđı','oldi'))))
def dump(f,x):pathlib.Path(f).write_text(json.dumps(x,ensure_ascii=False,separators=(',',':')),encoding='utf8')
def plain(s):return re.sub(r'\s*\(\d+\)$','',s).strip()
if __name__=='__main__':
 profiles={};teams=collections.defaultdict(set);parent={};events=collections.defaultdict(list);apps=collections.defaultdict(lambda:collections.defaultdict(set))
 obs=rows('observations.jsonl');cards=json.load(open('cards.json',encoding='utf8'));bio=rows('biographies.jsonl')
 possible={norm(n) for n in [re.sub(r' \(.*','',x.get('title') or '') for x in obs]+[x.get('sourceName') or '' for x in cards]}-{''}
 known={v for x in bio for v in x['tm']+x['deTM']};dobs={x['dob'] for x in bio if x['dob']}
 for x in csvrows('profiles'):
    k=x['player_id'];n=plain(x['player_name']);aliases={norm(n),norm(x['name_in_home_country']),norm(x['player_slug'])}
    if k in known or aliases&possible or x['date_of_birth'] in dobs:profiles[k]=[n,x['date_of_birth'],x['position'],sorted(aliases-{''})]
 for x in csvrows('teams'):teams[x['club_id']].add(plain(x['club_name']))
 for x in csvrows('children'):
    k=x['child_team_id'];teams[k].add(x['child_team_name'])
    if k!=x['parent_team_id']:parent[k]=x['parent_team_id']
 for x in csvrows('transfers'):
    k=x['player_id'];a=x['from_team_id'];b=x['to_team_id']
    for i,n in [(a,x['from_team_name']),(b,x['to_team_name'])]:teams[i].add(n.strip())
    if k in profiles:events[k].append([x['transfer_date'],a,b,x['transfer_type']])
 for x in csvrows('perf'):
    k=x['player_id'];a=x['team_id'];teams[a].add(x['team_name'])
    if k in profiles and float(x['nb_on_pitch'] or 0)>0:apps[k][a].add(x['season_name'])
 dump(D/'cache.json',dict(profiles=profiles,teams={k:sorted(v) for k,v in teams.items()},parent=parent,events={k:sorted(v) for k,v in events.items()},apps={k:{a:sorted(v) for a,v in m.items()} for k,m in apps.items()}))

