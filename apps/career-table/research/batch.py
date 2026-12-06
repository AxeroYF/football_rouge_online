from adjudicate import *
import b05
from b05 import analyze
import hashlib,shutil
from PIL import Image
def jsonfile(file):return json.load(open(file,encoding='utf8'))
resources=jsonfile(D/'resources.json')
manifest=jsonfile(D/'crests/manifest.json')
priority=jsonfile('priority.json')
labels=jsonfile('labels.json') if pathlib.Path('labels.json').exists() else {}
approved=jsonfile('approvals.json') if pathlib.Path('approvals.json').exists() else {}
def artfor(id):return resources['art'].get(id)
def checksum(path):return hashlib.sha256(path.read_bytes()).hexdigest()
plans=jsonfile('selections.json')
def candidate(c):
 id=c['cardId'];a=adjudicate(c,analyze(c));info=b05.apply(c,a);why=a['reasons']
 title=obs[id].get('title','')
 detail=dict(id=id,name=c['displayName'],grade=c['grade'],title=title,priority=id in priority,tm=a['tm'],dob=bio.get(id,{}).get('dob'),wiki=obs[id].get('url'),revision=obs[id].get('revision'),german=bio.get(id,{}).get('de') if bio.get(id,{}).get('linked') else None,nft=a['nft'],additional=a['additional'],reasons=why,notes=a['notes'],route=a['route'])
 steps=[]
 for row in a['route']:
    k=row['tmClub'];stage=row['type']
    if not k:
        why.append('队徽 · 未确认球队身份 '+row['club']);steps.append(None);continue
    lid=logo(k);key,zh=local.get(lid,('tm-'+lid,None))
    if key.startswith('tm-') and not manifest.get(lid,{}).get('sha256'):why.append('队徽 · 未取得 '+row['club']+' #'+lid)
    zh=zh or resources['club'].get(key) or labels.get(lid)
    level='C' if re.search(r'\b(C|III)$',row['club']) else 'B'
    name=(zh+' '+level+' 队' if stage=='reserve' else zh) if zh else row['club']
    if k=='6767':name='皇马卡斯蒂亚'
    if k=='2464':name='巴塞罗那 B 队'
    steps.append(dict(id='cast' if k=='6767' else key+('-'+level if stage=='reserve' else ''),name=name,badge=key,type=stage,loan=row['loan'],level=level if stage=='reserve' else None))
    row['badge']=key
 # Fingerprint orders and identity to prevent newly retrieved facts from silently entering the pool.
 fingerprint=lambda:hashlib.sha256(json.dumps([id,a['tm'],detail['dob'],[(s['tmClub'],s['type'],s['loan'],s['year'],s.get('badge')) for s in a['route']]],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
 detail.update(info);plan=None if id in b05.decisions else plans.get(id);scope=info.get('scope','standard')
 if plan:
    if plan['base']!=fingerprint() or sorted(why)!=sorted(plan['issues']) or title!=plan['title']:
       why.append('复核 · 精选前资料或疑点变化')
    else:
       scope=plan['scope'];skip=plan['skip']
       detail['priorIssues']=list(why);why.clear()
       detail['omitted']=[s for i,s in enumerate(a['route']) if i in skip]
       a['route'][:]=[s for i,s in enumerate(a['route']) if i not in skip]
       steps=[s for i,s in enumerate(steps) if i not in skip]
       if plan.get('source'):detail['additional'].append(plan['source'])
       detail['notes'].append('精选轨迹，仅展示可确认的阶段。原始疑点涉及的未确认阶段未用于出题。' if scope=='highlights' else '已按补充比赛记录或俱乐部档案复核原疑点。')
       if any(not s or (s['badge'].startswith('tm-') and not manifest.get(s['badge'][3:],{}).get('sha256')) for s in steps):why.append('队徽 · 精选题面仍缺队徽')
       if len({s['badge'] for s in steps if s})<2:why.append('题面 · 精选线索不足')
 if scope=='highlights' and len({s['badge'] for s in steps if s})<2 and '题面 · 精选线索不足' not in why:why.append('题面 · 精选线索不足')
 detail['fingerprint']=fingerprint();detail['scope']=scope
 name=re.sub(r' \(.*','',title)
 aliases=[s for s in [c['displayName'],c['sourceName'],name] if s]
 aliases+=jsonfile('alias-extras.json').get(name,[]) if pathlib.Path('alias-extras.json').exists() else []
 q=dict(id=id,name=c['displayName'],grade=c['grade'],role=c['role'],art=artfor(id),aliases=list(dict.fromkeys(aliases)),steps=steps,status='reviewed')
 if scope=='highlights':q['scope']=scope
 return detail,q
def process():
 eligible=[];results=[];new=[];proof={}
 for c in sorted(cards,key=lambda x:x['cardId'] not in priority):
    if obs[c['cardId']].get('title') in prior:continue
    d,q=candidate(c);id=d['id'];results.append(d)
    if d['reasons']:continue
    eligible.append(d)
    if approved.get(id)!=d['fingerprint']:d['reasons'].append('复核 · 最终题面或队徽未验收');continue
    new.append(q)
    proof[id]={k:d[k] for k in ['tm','dob','title','wiki','revision','german','nft','additional','fingerprint','scope']}
    if d.get('identitySource'):proof[id]['identitySource']=d['identitySource']
    proof[id].update(reviewed='2026-12-05',note=' '.join(d['notes']) or '按实名、生日和俱乐部履历比对，逐段证据见 batch-audit.json。')
 dump(D/'eligible.json',eligible)
 held=[{k:r[k] for k in ['id','name','grade','title','priority','reasons','wiki','nft']} for r in results if r['reasons']]
 dump('batch-audit.json',results);dump('withheld.json',held)
 dump('batch.json',dict(bank=new,proof=proof))
 dest=pathlib.Path('../badges');existing=jsonfile(dest/'index.json')
 used=set(s['badge'] for q in new for s in q['steps'])
 for key in used:
    if key.startswith('tm-'):
        k=key[3:];src=D/('crests/'+k+'.webp');assert checksum(src)==manifest[k]['sha256']
        with Image.open(src) as im:im.verify()
        shutil.copyfile(src,dest/(key+'.webp'));existing[key]=dict(manifest[k],id=k,name=teams[k][-1])
 dump(dest/'index.json',existing)
 print('eligible',len(eligible),'approved',len(new),'priority',sum(r['priority'] for r in eligible),'held',len(held))
if __name__=='__main__':process()

