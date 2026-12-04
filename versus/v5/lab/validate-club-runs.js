import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {sampleLeague,openFriendlyKernel,startFriendly} from './friendly.js';
import {pairedEstimate} from './compare.js';

const required=['v4-season','v5-season','friendlies','out'];
const {values}=parseArgs({options:Object.fromEntries([...required,'bundle','previous-v5-season','previous-friendlies'].map(k=>[k,{type:'string'}]))});
if(required.some(k=>!values[k]))throw new Error('需要两份赛季目录、友谊赛报告和输出文件');
const hash=v=>createHash('sha256').update(v).digest('hex');
const json=async file=>JSON.parse(await readFile(file,'utf8'));
async function readSeason(engine,directory=values[engine+'-season']) {
  const read=name=>json(path.join(directory,name,'result.json'));
  const manifest=await read('manifest');
  assert.equal(manifest.engine,engine);
  assert.equal(manifest.settlementAllowed,false);
  const rounds=[];
  for(let n=1;n<=manifest.scheduledRounds;n++) {
    const round=await read('round-'+String(n).padStart(2,'0'));
    assert.equal(round.round,n);
    assert.equal(round.identity,hash(JSON.stringify(manifest)));
    assert.equal(round.digest,hash(JSON.stringify(round.matches)));
    rounds.push(...round.matches);
  }
  const report=await read('standings-after-'+manifest.scheduledRounds);
  assert.equal(report.resultsDigest,hash(JSON.stringify(rounds)));
  assert.equal(report.fixtures,rounds.length);
  assert.equal(report.standings.reduce((n,t)=>n+t.played,0),2*(rounds.length-report.abandoned));
  return {report,rounds};
}
const [v4,v5]=await Promise.all([readSeason('v4'),readSeason('v5')]);
for(const field of ['seed','duration','scheduleDigest','sourceFingerprint','fixtures']) assert.equal(v4.report[field],v5.report[field]);
const inputs=s=>s.rounds.map(({fixtureId,homeId,awayId,inputDigest})=>[fixtureId,homeId,awayId,inputDigest]);
assert.deepEqual(inputs(v4),inputs(v5),'配对赛季的阵容或赛程有差异');
const raw=await readFile(values.friendlies),{rows,...friendlies}=JSON.parse(raw);
assert.equal(friendlies.sourceDigest,v5.report.sourceDigest);
assert.equal(friendlies.sourceFingerprint,v5.report.sourceFingerprint);
assert.equal(friendlies.reportModelId,v5.report.reportModel);
assert.equal(rows.length,friendlies.matches);
const restoredByPhase={},weather={};
for(const r of rows) {
  if(r.restored)restoredByPhase[r.restored]=(restoredByPhase[r.restored]??0)+1;
  const group=weather[r.weather]??={matches:0,shortened:0,abandoned:0};
  group.matches++;group.shortened+=Number(r.stoppedByWeather);group.abandoned+=Number(r.abandoned);
  assert.ok(r.abandoned || r.stoppedByWeather || r.periods===2);
}
const summary={format:'yffm-v5-club-validation-1',pairedInputDigest:hash(JSON.stringify(inputs(v5))),
  roster:'Fixed shipped club squads, two 8-team divisions and 14 rounds. No cross-round finance, transfers, injuries or fatigue settlement.',
  seasons:{patch35:v4.report,v5:v5.report},friendlies:{...friendlies,rawSha256:hash(raw),restoredByPhase,weather}};
if (values['previous-v5-season']) {
  const previous=await readSeason('v5',values['previous-v5-season']);
  assert.deepEqual(inputs(previous),inputs(v5),'两个储备版本的比赛输入有差异');
  const measures={};
  for (const [label,key] of [['goals','score'],['shots','shots']]) {
    measures[label]=pairedEstimate(previous.rounds.map((r,i)=>[r,v5.rounds[i]].map(m=>[m[key][0]+m[key][1],1])));
  }
  summary.reserveComparison={previous:previous.report.sourceDigest,candidate:v5.report.sourceDigest,matches:v5.rounds.length,measures};
}
if (values['previous-friendlies']) {
  const previous=await json(values['previous-friendlies']);
  for (const key of ['format','engine','seedPrefix','sourceFingerprint']) assert.equal(previous[key],friendlies[key]);
  if (summary.reserveComparison) assert.equal(previous.sourceDigest,summary.reserveComparison.previous);
  const byIndex=new Map(previous.rows.map(r=>[r.i,r]));
  assert.equal(byIndex.size,previous.rows.length);
  assert.equal(new Set(rows.map(r=>r.i)).size,rows.length);
  const pairs=rows.map(current=>{
    const prior=byIndex.get(current.i);
    assert.ok(prior);
    assert.match(current.inputDigest,/^[a-f0-9]{64}$/);
    assert.equal(prior.inputDigest,current.inputDigest);
    assert.ok([prior,current].every(r=>Number.isSafeInteger(r.shotAttempts) && r.shotAttempts>=0),'缺少逐场射门统计');
    return [prior,current];
  });
  summary.friendlyComparison={previous:previous.sourceDigest,candidate:friendlies.sourceDigest,matches:pairs.length,
    shots:pairedEstimate(pairs.map(pair=>pair.map(r=>[r.shotAttempts,1]))),
    goals:pairedEstimate(pairs.map(pair=>pair.map(r=>[r.score[0]+r.score[1],1])))};
  if (pairs.every(pair=>pair.every(r=>Array.isArray(r.shots)))) {
    for (const pair of pairs) for(const r of pair) assert.equal(r.shots.length,r.shotAttempts);
    summary.friendlyComparison.firstTimeFootShots=pairedEstimate(pairs.map(pair=>pair.map(r=>[r.shots.filter(s=>s.kind==='firstTime').length,1])));
  }
}
const abnormal=rows.filter(r=>r.abandoned);
if(abnormal.length) {
  const {snapshot}=await sampleLeague(),ids=snapshot.teams.map(t=>t.id);
  const k=await openFriendlyKernel('v5',{bundle:values.bundle,digest:friendlies.sourceDigest});
  assert.equal(k.sourceDigest,friendlies.sourceDigest);
  assert.equal(snapshot.fingerprint,friendlies.sourceFingerprint);
  summary.friendlies.abandonmentReplays=abnormal.map(r=>{
    const match=startFriendly(k,snapshot,{homeId:ids[r.clubs[0]],awayId:ids[r.clubs[1]],seed:friendlies.seedPrefix+r.i,
      fixtureId:'reserve-soak-'+r.i,duration:5400,environment:{weather:r.weather,referee:r.referee}});
    while(match.state.phase!=='finished')k.api.advanceMatch(match,250);
    assert.equal(hash(JSON.stringify(match.events)),r.eventsHash);
    const ending=match.events.findLast(e=>e.type==='abandoned');
    assert.ok(ending);
    return {fixture:r.i,active:[0,1].map(side=>match.state.players.filter(p=>p.side===side && p.active).length),
      explanation:ending.text,eventsDigest:r.eventsHash};
  });
}
await mkdir(path.dirname(values.out),{recursive:true});
await writeFile(values.out,JSON.stringify(summary,null,2)+'\n');
