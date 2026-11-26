const sum=a=>a.reduce((n,v)=>n+v,0);
const mean=a=>a.length?sum(a)/a.length:null;
const ratio=(n,d)=>d?n/d:null;
function quantile(values,p){
  const a=[...values].sort((x,y)=>x-y),i=(a.length-1)*p,lo=Math.floor(i);
  return a[lo]+(a[Math.ceil(i)]-a[lo])*(i-lo);
}
function measures(r){
  const stat=k=>sum(r.sides.map(s=>s.stats[k]??0));
  return {goals:sum(r.check.score),shots:stat('shots'),onTarget:stat('shotsOnTarget'),
    fouls:stat('fouls'),reds:stat('redCards'),yellows:stat('yellowCards'),passes:stat('passes'),completed:stat('completed'),
    substitutions:stat('substitutions'),interceptions:stat('interceptions'),...r.diagnostics};
}
function describe(rows){
  const vals=rows.map(x=>measures(x.result)), stats={};
  for(const key of Object.keys(vals[0])){
    const a=vals.map(v=>v[key]).filter(Number.isFinite);
    stats[key]=a.length?{n:a.length,mean:mean(a),median:quantile(a,.5),p95:quantile(a,.95),max:a.reduce((x,y)=>Math.max(x,y))}:null;
  }
  const total=k=>sum(vals.map(v=>v[k]));
  const bins=Array.from({length:5},(_,i)=>{
    const b=rows.map(x=>x.result.bins[i]),n=sum(b.map(v=>v.n));
    return {from:i/5,to:(i+1)/5,shots:n,xg:sum(b.map(v=>v.xg)),goals:sum(b.map(v=>v.goals)),brier:ratio(sum(b.map(v=>v.brier)),n)};
  });
  const teams={};
  function tally(key,s,opp){
    const t=teams[key]??={appearances:0,wins:0,draws:0,losses:0,goals:0,against:0,netShots:0};
    t.appearances++;t[s.goals>opp.goals?'wins':s.goals===opp.goals?'draws':'losses']++;
    t.goals+=s.goals;t.against+=opp.goals;t.netShots+=s.stats.shots-opp.stats.shots;
  }
  for(const {result:{sides}} of rows) for(const [i,s] of sides.entries()){
    const opp=sides[1-i],gap=s.overall-opp.overall;
    for(const key of [i?'away':'home','team/'+s.id,'preset/'+s.preset,'formation/'+s.formation,'duels/'+(s.duelIntensity??'unknown'),'coach/'+(s.coach??'none'),
      'strength/'+(gap>=5?'5+':gap>=2?'2..5':gap>-2?'within2':gap>-5?'-5..-2':'-5 or lower'),
      'fitness/'+(s.fitness>=90?'90+':s.fitness>=80?'80..90':'below80')]) tally(key,s,opp);
  }
  const top=key=>[...rows].sort((a,b)=>measures(b.result)[key]-measures(a.result)[key]).slice(0,5)
    .map(x=>({fixture:x.fixture.id,seed:x.seed,value:measures(x.result)[key],checkpoint:x.key}));
  const observed=vals.filter(v=>v.boxAttempts!==null);
  const rates={shotConversion:ratio(total('goals'),total('shots')),shotOnTarget:ratio(total('onTarget'),total('shots')),
    passCompletion:ratio(total('completed'),total('passes')),penaltyConversion:ratio(total('penaltyGoals'),total('penaltyShots')),
    penaltyGoalShare:ratio(total('penaltyGoals'),total('goals'))};
  // Screening ranges for full matches from scripts/calibrate-v4.mjs.
  const screens={goals:[stats.goals.mean,1.8,4],shots:[stats.shots.mean,20,40],fouls:[stats.fouls.mean,15,35],
    reds:[stats.reds.mean,0,.25],yellows:[stats.yellows.mean,2,6],passes:[stats.passes.mean,700,1300],
    shotConversion:[rates.shotConversion,.06,.16],shotOnTarget:[rates.shotOnTarget,.25,.60],passCompletion:[rates.passCompletion,.7,.9]};
  const signals=Object.entries(screens).filter(([, [v,lo,hi]])=>Number.isFinite(v)&&(v<lo||v>hi))
    .map(([metric,[value,min,max]])=>({metric,value,min,max}));
  return {matches:rows.length,distinctFixtures:new Set(rows.map(x=>x.fixture.id)).size,stats,
    rates,signals:rows.some(r=>r.result.duration!==5400)?[]:signals,
    shotsPerShootingPossession:ratio(total('shots'),total('shootingPossessions')),
    attemptsPerBoxPossession:ratio(sum(observed.map(v=>v.boxAttempts)),sum(observed.map(v=>v.boxPossessions))),
    foulRatePerBoxAttempt:ratio(sum(observed.map(v=>v.boxFouls)),sum(observed.map(v=>v.boxAttempts))),
    nilNil:vals.filter(v=>v.goals===0).length,sixPlus:vals.filter(v=>v.goals>=6).length,
    xgBins:bins,teamBalance:teams,extremes:Object.fromEntries(['shots','awardedPenalties','repeatShots','keeperStolen','reds'].map(k=>[k,top(k)]))};
}
export function summarize(rows,checks){
  const grouped=new Map();
  for(const r of rows) for(const split of ['all',r.fixture.season+'/'+r.fixture.competition+'/'+(r.fixture.division??'cup')]){
    const key=[r.role,r.scenario,split].join('|');
    if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(r);
  }
  const groups=Object.fromEntries([...grouped].map(([k,rs])=>[k,describe(rs)]));
  const pairs={},byKey=new Map(rows.map(r=>[JSON.stringify([r.role,r.fixture.id,r.seed,r.scenario]),r]));
  for(const r of rows){
    if(r.role==='historical')continue;
    const otherRole=r.role==='candidate'?'baseline':r.role;
    const otherScenario=r.role==='candidate'?r.scenario:'original';
    if(r.role===otherRole && r.scenario===otherScenario)continue;
    const b=byKey.get(JSON.stringify([otherRole,r.fixture.id,r.seed,otherScenario]));
    if(!b)continue;
    const key=r.role+'/'+r.scenario+' vs '+otherRole+'/'+otherScenario;
    const v=measures(r.result),w=measures(b.result), pair=pairs[key]??={};
    for(const metric of ['shots','goals','awardedPenalties','repeatShots','corners','offsides','reds']){
      (pair[metric]??=[]).push(v[metric]-w[metric]);
    }
    const side=r.scenario==='swap'?1:0,baseSide=otherScenario==='swap'?1:0;
    (pair.originalHomeGoalMargin??=[]).push(r.result.sides[side].goals-r.result.sides[1-side].goals-b.result.sides[baseSide].goals+b.result.sides[1-baseSide].goals);
  }
  for(const pair of Object.values(pairs))for(const [key,a] of Object.entries(pair)) pair[key]={
    n:a.length,meanDelta:mean(a),medianDelta:quantile(a,.5),increased:a.filter(n=>n>0).length,decreased:a.filter(n=>n<0).length};
  return {checks,groups,paired:pairs};
}
export function markdown(report){
  const lines=['# V4 全量模拟调查','','正式输入 '+report.fixtures+' 场，实际计算或复用 '+report.uniqueRuns+' 个不同任务。历史复现 '+report.checks.passed+'/'+report.checks.total+' 场通过。',
    '本次新跑 '+report.execution.newMatches+' 场，复用 '+report.execution.cached+' 场，'+report.execution.workers+' 个 worker 用时 '+report.execution.elapsedSeconds.toFixed(1)+' 秒。','',
    '| 版本 / 场景 / 分组 | 场次 | 场均射门 | 射门 P95 | 场均进球 | 点球 | 角球 | 越位 | 两秒连射 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for(const [k,g] of Object.entries(report.groups)){
    const s=g.stats;
    lines.push('| '+[k.replaceAll('|',' / '),g.matches,...[s.shots.mean,s.shots.p95,s.goals.mean,s.awardedPenalties.mean,s.corners.mean,s.offsides.mean,s.repeatShots.mean].map(n=>n.toFixed(2))].join(' | ')+' |');
  }
  lines.push('','固定对阵按原赛前输入重放。种子重复共用球队与对阵。点球为比赛内判罚，排除点球大战。完整的配对差值、强弱与战术分组、xG 分箱和异常场次见 report.json。');
  for(const [k,g] of Object.entries(report.groups))if(k.endsWith('|original|all') && g.signals.length)
    lines.push('',k.replaceAll('|',' / ')+' 超出项目筛查区间的指标为 '+g.signals.map(s=>s.metric+' '+s.value.toFixed(3)+'（'+s.min+'–'+s.max+'）').join('、')+'。');
  return lines.join('\n')+'\n';
}
