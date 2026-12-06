import assert from 'node:assert/strict';
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
const ratio=(x,n)=>n?100*x/n:null;
const fmt=x=>x==null?'—':x.toFixed(2);
const cellNames=['p56l51','p88l51','p56l76','p88l76'];
function values(r) {
  const side=r.job.homeFocus?0:1, a=r.stats[side], b=r.stats[1-side], p=r.press[side];
  return {points:a.gf>b.gf?3:a.gf===b.gf?1:0,win:Number(a.gf>b.gf),draw:Number(a.gf===b.gf),gd:a.gf-b.gf,gf:a.gf,ga:b.gf,xg:a.xg,xga:b.xg,fitness:a.fitness,
    lateGA:b.lateGoals,oppCounterShots:b.counterShots,pressSeconds:a.pressSeconds,attempt:p.attempt,beaten:p.beaten,regain:p.regain,
    entry:p.entry,alreadyThird:p.alreadyThird,shotChains:p.shotChains,shots:p.shots,breakXg:p.xg};
}
function means(rows) {
  const v=rows.map(values);
  const m=Object.fromEntries(Object.keys(v[0]).map(k=>[k,avg(v.map(row=>row[k]))]));
  return {...m,games:rows.length,breakPer100:ratio(m.beaten,m.attempt),regainPer100:ratio(m.regain,m.attempt),
    entryPer100Break:ratio(m.entry,m.beaten),shotChainsPer100Break:ratio(m.shotChains,m.beaten),
    shotsPer100Break:ratio(m.shots,m.beaten),xgPer100Break:ratio(m.breakXg,m.beaten)};
}
const contrasts={pressAt51:[-1,1,0,0],pressAt76:[0,0,-1,1],lineAt56:[-1,0,1,0],lineAt88:[0,-1,0,1],interaction:[1,-1,-1,1]};
function paired(blocks,fn) {
  const results={};
  for(const [name,w] of Object.entries(contrasts)) {
    const groups=new Map();
    for(const block of blocks) {
      const v=cellNames.map(c=>fn(block,c)),team=block[0].job.focus;
      const diff=Object.fromEntries(Object.keys(v[0]).map(k=>[k,w.reduce((s,a,i)=>s+a*v[i][k],0)]));
      if(!groups.has(team))groups.set(team,[]);
      groups.get(team).push(diff);
    }
    const teams=[...groups.values()],keys=Object.keys(teams[0][0]);
    results[name]=Object.fromEntries(keys.map(k=>{
      const xs=teams.map(t=>avg(t.map(row=>row[k]))),mean=avg(xs);
      const se=xs.length>1?Math.sqrt(xs.reduce((s,x)=>s+(x-mean)**2,0)/(xs.length*(xs.length-1))):null;
      return [k,{mean,teamCount:xs.length,blocks:blocks.length,interval95:xs.length===16?[mean-2.13145*se,mean+2.13145*se]:null}];
    }));
  }
  return results;
}
export function report(rows,replays,meta) {
  rows.sort((a,b)=>a.job.key.localeCompare(b.job.key));
  assert.equal(rows.length,meta.expected);
  const replay={},calibration={},cells={},effects={},blocks=new Map();
  const bucket=(k,s)=>{
    const b=calibration[k]??={n:0,converted:0,xg:0};
    b.n++;b.converted+=Number(s.converted);b.xg+=s.xg;
  };
  const band=ca=>!Number.isFinite(ca)?'unknown':ca<80?'<80':ca<90?'80-89':ca<100?'90-99':'100+';
  for(const {group,shots,goals,people} of replays.sort((a,b)=>a.original-b.original)) {
    const g=replay[group]??={games:0,shots:0,xg:0,goals:0,converted:0,ownGoal:0,special:0,shot:0,unlinked:0,penaltyShots:0};
    g.games++;g.goals+=goals.length;
    for(const goal of goals)g[goal.category]++;
    for(const s of shots) {
      g.shots++;g.xg+=s.xg;g.converted+=Number(s.converted);g.penaltyShots+=Number(s.type==='penalty');
      bucket('type/'+s.type,s);
      const bin=s.xg<.05?'0-.05':s.xg<.1?'.05-.10':s.xg<.2?'.10-.20':s.xg<.4?'.20-.40':'.40-1';
      bucket('xg/'+bin,s);
      bucket('league/'+group+'/'+bin,s);
      for(const [role,key] of [['shooter',s.actor],['keeper',s.keeper]]) {
        bucket(role+'CA/'+band(people[key]?.overall)+'/'+bin,s);
      }
    }
  }
  for(const r of rows.filter(r=>r.job.kind==='press')) {
    const key=r.job.block;
    if(!blocks.has(key))blocks.set(key,[]);
    blocks.get(key).push(r);
  }
  const versions=meta.candidateId?['base','candidate']:['base'];
  for(const block of blocks.values()){
    assert.equal(block.length,4*versions.length);
    for(const r of block) {
      assert.deepEqual([r.starters,r.weather,r.referee,r.job.seed],[block[0].starters,block[0].weather,block[0].referee,block[0].job.seed]);
    }
  }
  for(const style of ['possession','direct']) {
    const groups=[...blocks.values()].filter(b=>b[0].job.style===style);
    for(const v of versions) {
      const sample=groups.flat().filter(r=>r.job.version===v);
      for(const cell of cellNames) cells[[v,style,cell].join('/')]=means(sample.filter(r=>r.job.cell===cell));
      effects[v+'/'+style]=paired(groups,(b,c)=>values(b.find(r=>r.job.cell===c&&r.job.version===v)));
    }
    if(versions.length===2) effects['candidateMinusBase/'+style]=paired(groups,(b,c)=>{
      const v=versions.map(ver=>values(b.find(r=>r.job.cell===c&&r.job.version===ver)));
      return Object.fromEntries(Object.keys(v[0]).map(k=>[k,v[1][k]-v[0][k]]));
    });
  }
  const md=['# .31 本地平衡专项'+(meta.smoke?'（试跑）':''),'','完成 '+rows.length+' 场，其中历史重放 '+replays.length+' 场全部通过比分、环境及技术统计核对。提前结束 '+rows.filter(r=>r.abandoned).length+' 场，按引擎实际结束比分计入。','',
    '## 历史重放与射门校准','','| 层 | 场 | 场均射门（双方） | 每脚 xG | 比分进球合计 | 可归因射门进球 | 乌龙 | 特殊（不含乌龙） | 未归因普通进球 |','|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for(const [k,g] of Object.entries(replay))md.push('| '+[k,g.games,fmt(g.shots/g.games),fmt(g.xg/g.shots),g.goals,g.converted,g.ownGoal,g.special,g.unlinked].join(' | ')+' |');
  md.push('','| 射门分组 | 射门 | 进球 | 每脚 xG | 实际转化率 |','|---|---:|---:|---:|---:|');
  for(const [k,b] of Object.entries(calibration).sort())md.push('| '+[k,b.n,b.converted,fmt(b.xg/b.n),fmt(100*b.converted/b.n)+'%'].join(' | ')+' |');
  md.push('','## 逼抢收益与防守代价','','| 版本 / 对手 / 逼抢与线高 | 场 | 场均积分 | 场均失球 | 场均 xGA | 终场体能 | 每百次施压被破 | 破压后每百次进入前三区 | 破压后每百次射门 | 破压后每百次 xG |','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for(const [k,c] of Object.entries(cells))md.push('| '+[k,c.games,...['points','ga','xga','fitness','breakPer100','entryPer100Break','shotsPer100Break','xgPer100Break'].map(f=>fmt(c[f]))].join(' | ')+' |');
  const adjustments={};
  for(const {job,adjustment} of rows) if(adjustment) {
    const k=[job.version,job.focus,job.cell].join('/');
    const group=adjustments[k]??={...adjustment,games:0};
    group.games++;
  }
  if(Object.keys(adjustments).length) {
    md.push('','表中的逼抢与线高表示球队下达的指令。以下场次的主教练改变了开场生效值，四格比较保留真实教练效果。','',
      '| 版本 / 球队 / 实验格 | 球队 | 教练 | 指令（逼抢 / 防线） | 生效（逼抢 / 防线） | 场数 |','|---|---|---|---:|---:|---:|');
    for(const [k,g] of Object.entries(adjustments)) md.push('| '+[k,g.team,g.coach,[g.requested.press,g.requested.lineHeight].join(' / '),[g.actual.press,g.actual.lineHeight].join(' / '),g.games].join(' | ')+' |');
  }
  md.push('','## 同条件配对差值','','每格为场均差值，括号内为按实验球队聚合的近似 95% 区间。球队共用对手，区间仅作描述。交互项表示高防线下提高逼抢的效果减去普通防线下的同一效果。','','| 版本 / 对手 | 对比 | 积分 | 失球 | xGA | 终场体能 |','|---|---|---:|---:|---:|---:|');
  for(const [k,terms] of Object.entries(effects))for(const [name,fields] of Object.entries(terms)) {
    const val=f=>fmt(f.mean)+(f.interval95?' ('+f.interval95.map(fmt).join(', ')+')':'');
    md.push('| '+[k,name,...['points','ga','xga','fitness'].map(f=>val(fields[f]))].join(' | ')+' |');
  }
  return {data:{...meta,replay,calibration,cells,effects,adjustments,abandoned:rows.filter(r=>r.abandoned).map(r=>r.job.key)},markdown:md.join('\n')+'\n'};
}
