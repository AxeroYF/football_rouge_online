from prepare import *
import gzip
cache=json.load(open(D/'cache.json',encoding='utf8'));players=cache['profiles']
def get(f):return csv.DictReader(gzip.open(D/('match-'+f+'.csv.gz'),'rt',encoding='utf8'))
dates=collections.defaultdict(lambda:collections.defaultdict(list))
for r in get('appearances'):
 if r['player_id'] in players and r['date']<='2026-12-05':
    dates[r['player_id']][r['player_club_id']].append(r['date'])
for p in dates.values():
 for k,v in p.items():p[k]=sorted(set(v))
moves=collections.defaultdict(list)
for r in get('transfers'):
 if r['player_id'] in players and r['transfer_date']<='2026-12-05':
    moves[r['player_id']].append([r['transfer_date'],r['from_club_id'],r['to_club_id']])
    for s in ('from','to'):
        k=r[s+'_club_id'];v=r[s+'_club_name']
        if v and v not in cache['teams'].setdefault(k,[]):cache['teams'][k].append(v)
cache['dates']=dates;cache['moreMoves']=moves
dump(D/'cache.json',cache)

