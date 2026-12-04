import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const sum = xs => xs.reduce((a,b)=>a+b,0);
const total = (row,key) => row.stats[0][key]+row.stats[1][key];
const perMatch = use => row => [use(row),1];
const metrics = {
  goals:perMatch(row=>sum(row.score)), shots:perMatch(row=>total(row,'shots')),
  passes:perMatch(row=>total(row,'passes')),
  shotsOnTarget:perMatch(row=>total(row,'shotsOnTarget')), xg:perMatch(row=>total(row,'xg')),
  passCompletion:row=>[total(row,'completed'),total(row,'passes')],
  fitness:row=>[row.fitnessSum,row.fitnessCount],
  ...Object.fromEntries(['ownThird','middleThird','finalThird'].map((name,i)=>[name,row=>[row.touches[i],sum(row.touches)]])),
};
const styleMetrics = {
  passLength:(s,t)=>[s.passMetres,t.passes], forwardMetres:(s,t)=>[s.forwardMetres,t.passes],
  widePassShare:(s,t)=>[s.widePasses,t.passes], ownThirdPassShare:(s,t)=>[s.earlyPasses,t.passes],
  highRegainShare:s=>[s.highRegains,s.regains], fitness:s=>[s.fitnessSum,s.fitnessCount],
};

function generator(seed) {
  return () => {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
}

function estimate(rows, iterations=1200) {
  const random = generator(387421);
  const aggregate = sample => {
    let an=0, ad=0, bn=0, bd=0;
    for (const [a,b] of sample) {an+=a[0]; ad+=a[1]; bn+=b[0]; bd+=b[1];}
    return ad && bd ? [an/ad,bn/bd] : null;
  };
  const means = aggregate(rows);
  if (!means) return null;
  const draws=[];
  for (let r=0;r<iterations;r++) {
    const sample = Array.from({length:rows.length},()=>rows[Math.floor(random()*rows.length)]);
    const avg=aggregate(sample);
    if (avg) draws.push(avg[1]-avg[0]);
  }
  draws.sort((a,b)=>a-b);
  const bound = p => draws[Math.floor((draws.length-1)*p)];
  return {reference:means[0],candidate:means[1],difference:means[1]-means[0],ci95:[bound(.025),bound(.975)]};
}
export {estimate as pairedEstimate};

function compareStyles(report) {
  const data = report.matches, labels=report.scenario.styles;
  const blockSize=labels.length**2, count=Math.floor(data.length/blockSize);
  if (count<2 || !data.every(r=>r.styles)) return null;
  const blocks=[];
  for (let b=0;b<count;b++) {
    const group = new Map(labels.map(key=>[key,[]]));
    const fixtures = data.slice(b*blockSize,(b+1)*blockSize);
    assert.equal(new Set(fixtures.map(r=>r.home+'/'+r.away)).size,blockSize,'Incomplete tactic block');
    for (const row of fixtures) {
      for (const [side,key] of [row.home,row.away].entries()) group.get(key).push([row.styles[side],row.stats[side]]);
    }
    blocks.push(group);
  }
  const contrasts={};
  for (const key of labels.filter(x=>x!=='balanced')) {
    contrasts[key]={};
    for (const [label,metric] of Object.entries(styleMetrics)) {
      const collect = group => group.map(([s,t])=>metric(s,t)).reduce(([n,d],[a,b])=>[n+a,d+b],[0,0]);
      contrasts[key][label]=estimate(blocks.map(g=>[collect(g.get('balanced')),collect(g.get(key))]));
    }
  }
  return {reference:'balanced',completeBlocks:count,matches:count*blockSize,contrasts};
}

export function compare(reference,candidate) {
  assert.ok(['v4','v5'].includes(reference.engine)); assert.equal(candidate.engine,'v5');
  if (reference.engine==='v5') {
    assert.match(reference.sourceDigest,/^[a-f0-9]{64}$/);
    assert.match(candidate.sourceDigest,/^[a-f0-9]{64}$/);
  }
  assert.deepEqual(reference.scenario,candidate.scenario,'Fixtures differ');
  assert.equal(reference.metricVersion,candidate.metricVersion,'Metric version differs');
  assert.equal(reference.comparisonKernel,candidate.comparisonKernel,'Comparison kernel differs');
  const a=reference.matches,b=candidate.matches;
  assert.ok(a.length>=2 && a.length===b.length,'Different sample sizes');
  for (let i=0;i<a.length;i++) {
    assert.equal(a[i].index,i); assert.equal(b[i].index,i);
    assert.equal(a[i].home,b[i].home); assert.equal(a[i].away,b[i].away);
  }
  const summary=Object.fromEntries(Object.entries(metrics).map(([key,fn])=>[key,estimate(a.map((r,i)=>[fn(r),fn(b[i])] ))]));
  if (a.every(r=>Number.isFinite(r.inPlaySeconds)) && b.every(r=>Number.isFinite(r.inPlaySeconds))) {
    summary.inPlayMinutes=estimate(a.map((r,i)=>[[r.inPlaySeconds/60,1],[b[i].inPlaySeconds/60,1]]));
  }
  return {format:'yffm-v5-paired-1',matches:a.length,scenario:candidate.scenario,
    ...(reference.engine==='v5'?{referenceEngine:'v5'}:{}),
    versions:{reference:reference.sourceDigest??reference.comparisonKernel,candidate:candidate.sourceDigest},
    intervals:'paired fixture bootstrap, 1200 draws, percentile 95%; style contrasts resample complete 16-fixture blocks',
    summary,style:compareStyles(candidate),elapsedP95Ms:[reference.summary.p95SimulationMs,candidate.summary.p95SimulationMs],
    environments:[reference.environment,candidate.environment]};
}

const labels={goals:'进球 / 场',shots:'射门 / 场',passes:'传球 / 场',inPlayMinutes:'活球分钟 / 场',shotsOnTarget:'射正 / 场',xg:'同口径 xG / 场',passCompletion:'传球成功率',fitness:'终场外场球员体能',
  ownThird:'防守三区触球占比',middleThird:'中场三区触球占比',finalThird:'进攻三区触球占比',
  passLength:'平均传球距离（米）',forwardMetres:'平均向前传球距离（米）',widePassShare:'边路传球占比',ownThirdPassShare:'后场传球占比',
  highRegainShare:'前场夺回球权占比'};
const show = x => Number(x.toFixed(4)).toString();
export function markdown(report) {
  const reference=report.referenceEngine==='v5'?'V5 '+report.versions.reference.slice(0,8):'Patch 35';
  const candidate=report.referenceEngine==='v5'?'V5 '+report.versions.candidate.slice(0,8):'V5';
  const lines=[`# ${reference} 与 ${candidate} 配对比赛`, '',
    '相同阵容、种子、战术和主客安排，共 '+report.matches+' 场。比赛时长 '+report.scenario.duration+' 秒。','',
    `| 指标 | ${reference} | ${candidate} | 配对差值 | 95% 区间 |`,'| --- | ---: | ---: | ---: | ---: |'];
  for (const [key,row] of Object.entries(report.summary)) if (row) {
    lines.push('| '+[labels[key],show(row.reference),show(row.candidate),show(row.difference),row.ci95.map(show).join(' 至 ')].join(' | ')+' |');
  }
  lines.push('','区间按整场联合重采样。成功率与触球占比按分子、分母汇总。耗时 P95 分别为 '+report.elapsedP95Ms.map(x=>Math.round(x)+' ms').join('、')+'，受机器负载和并发度影响。');
  if (report.style) {
    lines.push('','## V5 各战术相对均衡的差值','',
      '按完整的 16 场对阵分组，在相同对手和主客场分布下比较。共 '+report.style.matches+' 场，按组重采样。区间为逐指标 95% 描述性区间。','',
      '| 战术 | 指标 | 差值 | 95% 区间 |','| --- | --- | ---: | ---: |');
    for (const [style,rows] of Object.entries(report.style.contrasts)) for (const [key,row] of Object.entries(rows)) {
      if (row) lines.push('| '+[style,labels[key],show(row.difference),row.ci95.map(show).join(' 至 ')].join(' | ')+' |');
    }
  }
  return lines.join('\n')+'\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{reference:{type:'string'},candidate:{type:'string'},out:{type:'string'}}});
  if (!values.reference || !values.candidate || !values.out) throw new Error('需要 --reference、--candidate 和 --out 文件名前缀');
  const inputs=await Promise.all([values.reference,values.candidate].map(async f=>JSON.parse(await readFile(f,'utf8'))));
  const report=compare(...inputs);
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out+'.json',JSON.stringify(report,null,2)+'\n');
  await writeFile(values.out+'.md',markdown(report));
}
