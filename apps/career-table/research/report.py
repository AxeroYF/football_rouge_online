"""Build a searchable offline report from the actual release and the batch audit."""
from prepare import *
from html import escape
def read(f):return json.load(open(f,encoding='utf8'))
bank={q['id']:q for q in read('../released.json')}
audit=read('batch-audit.json')
out=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>轨迹俱乐部 · 逐卡复核</title><style>*{box-sizing:border-box}body{max-width:900px;margin:auto;padding:24px;background:#f6f4ed;color:#183b36;font:16px/1.65 system-ui,sans-serif}header{padding:24px;background:#163e3a;color:white;border-radius:14px}h1{margin:0}.filter{position:sticky;top:0;background:#f6f4ed;padding:12px 0;display:flex;gap:8px;flex-wrap:wrap}input,select{font:inherit;padding:5px}details{border-bottom:1px solid #cad3ce;background:white;padding:12px}summary{cursor:pointer}small{color:#536966}strong{font-size:13px;padding:3px 7px;background:#e6f5ef}details[data-status="held"] strong{background:#fff1cd;color:#704200}a{color:#14695d;margin-right:10px}li{margin:4px 0}img{vertical-align:middle;object-fit:contain}</style><header>轨迹俱乐部 / 2026.12.05<h1>逐卡复核记录</h1>''']
n=sum(d['id'] in bank for d in audit)
out.append(f'本批 {len(audit)} 张 · 已接入 {n} 张 · 暂缓 {len(audit)-n} 张 · 题库累计 {len(bank)} 张</header>')
out.append('''<p>展开球员可查看阶段、处理依据和资料入口。年份保留资料中的原始跨度，可能横跨租期。待核条目的路径可能有缺项，不能用作答案。</p><div class="filter"><select id="round" aria-label="复核轮次"><option value="">全部轮次</option><option value="b05">B05 · 238 张</option></select><select id="status" aria-label="状态"><option value="">全部状态</option><option value="held">暂缓</option><option value="ok">已接入</option></select><select id="batch" aria-label="批次"><option value="">全部批次</option><option value="1">优先 41 张</option><option value="0">其余 483 张</option></select><select id="scope" aria-label="题面"><option value="">全部题面</option><option value="highlights">精选轨迹</option><option value="standard">标准轨迹</option></select><input id="query" aria-label="检索" placeholder="球员、球队或疑点"><output></output></div>''')
for d in audit:
 q=bank.get(d['id']);status='ok' if q else 'held';label='已接入' if q else '暂缓'
 assert bool(q)==(not d['reasons'])
 scope=q.get("scope","standard") if q else ""
 if scope=="highlights":label="已接入 · 精选"
 out.append(f'<details data-round="{"b05" if d.get("b05Input") else ""}" data-scope="{scope}" data-status="{status}" data-batch="{int(d["priority"])}"><summary><strong>{label}</strong> {escape(d["grade"]+" · "+d["name"])} <small>{escape(d["title"] or "")}</small></summary>')
 out.append('<small>'+escape(d['id']+' · '+(d.get('dob') or '生日待核'))+'</small>')
 for s in d['reasons']+d['notes']:out.append('<div>'+escape(s)+'</div>')
 if d.get('priorIssues'):
    out.append('<b>'+('精选轨迹 · 省略或未纳入的争议阶段' if d.get('scope')=='highlights' else '补证前的疑点')+'</b>')
    for reason in d['priorIssues']:out.append('<div>'+escape(reason)+'</div>')
    if d.get('omitted'):out.append('<div>原候选中移除 '+escape('、'.join(s['club']+' '+s['year'] for s in d['omitted']))+'</div>')
 out.append('<b>'+('游戏题面' if q else '候选阶段（待核）')+'</b><ol>')
 for i,s in enumerate(d['route']):
    tag={'reserve':'预备队','youth':'青训','loan':'租借','first':'一队'}[s['type']]+(' · 租借' if s['loan'] and s['type']!='loan' else '')
    name=s['club'];img=''
    if q:
       t=q['steps'][i];nm=t['name'];name=nm if name==nm else nm+' / '+name
       f=pathlib.Path('../badges')/(t['badge']+'.webp')
       if not f.exists():f=pathlib.Path('../../../versus/public/assets/club-badges')/f.name
       assert f.exists()
       img=f'<img loading="lazy" alt="" width="24" height="24" src="{escape(f.as_posix())}"> '
    out.append('<li>'+img+escape(name+' · '+tag+' · '+s['year'])+'</li>')
 out.append('</ol>')
 links=[('英文履历',('https://en.wikipedia.org/w/index.php?oldid='+str(d['revision'])) if d.get('revision') else d['wiki']),('德文履历',d['german']),('赛季表',d['nft']),('转会表',('https://www.transfermarkt.com/-/transfers/spieler/'+str(d['tm'])) if d['tm'] else '')]+[('补证 '+str(i+1),url) for i,url in enumerate(d['additional'])]
 for title,url in links:
    if url and url.startswith('https://'):out.append(f'<a href="{escape(url)}" target="_blank" rel="noreferrer">{title}</a>')
 out.append('</details>')
out.append('''<script>const val=id=>document.getElementById(id).value;function filter(){let n=0;for(const d of document.querySelectorAll('details')){d.hidden=['status','batch','scope','round'].some(k=>val(k)&&val(k)!==d.dataset[k])||!d.textContent.toLowerCase().includes(val('query').trim().toLowerCase());if(!d.hidden)n++}document.querySelector('output').textContent=n+' 张'}document.addEventListener('input',filter);filter()</script></html>''')
pathlib.Path('report.html').write_text('\n'.join(out),encoding='utf8')

