import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {readRecord,publishRecord} from './record-file.js';
import {divisionStandings} from '../../league-format.js';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {openFriendlyKernel,reserveResult,sampleLeague} from './friendly.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function standings(snapshot,matches) {
  const teams=snapshot.teams.map(({id,division})=>({id,division,table:{played:0,won:0,drawn:0,lost:0,points:0,goalsFor:0,goalsAgainst:0}}));
  const byId=new Map(teams.map(t=>[t.id,t.table]));
  for(const m of matches) {
    if(m.abandoned) continue;
    for(const [side,id] of [m.homeId,m.awayId].entries()) {
      const t=byId.get(id),gf=m.score[side],ga=m.score[1-side];
      t.played++;t.goalsFor+=gf;t.goalsAgainst+=ga;
      if(gf===ga){t.drawn++;t.points++;} else if(gf>ga){t.won++;t.points+=3;} else t.lost++;
    }
  }
  return divisionStandings(teams).map(({division,rank,id})=>({division,rank,id,...byId.get(id)}));
}

function playRound(kernel,snapshot,round,seed,duration) {
  return round.fixtures.map((fixture,index)=>{
    const fixtureId='reserve-league-'+round.number+'-'+(index+1);
    const {input}=compileRealMatch(snapshot,{...fixture,fixtureId,seed:seed+'/'+fixtureId,duration,competition:'league'});
    const m=kernel.api.simulateMatch(input,{recording:false});
    const r=reserveResult(kernel,m);
    assert.equal(r.settlementAllowed,false);
    return {...fixture,fixtureId,score:r.score,abandoned:r.abandoned,inputDigest:r.inputDigest,
      shots:r.stats.map(s=>s.shots),xg:r.stats.map(s=>s.xg),eventDigest:hash(m.events)};
  });
}

export async function runReserveSeason({out,engine='v5',seed='reserve-season-1',duration=5400,rounds,onlyRound,bundle,digest}) {
  const {snapshot,schedule}=await sampleLeague(),kernel=await openFriendlyKernel(engine,{bundle,digest});
  const limit=rounds??schedule.length;
  if(!out || !seed || !Number.isSafeInteger(limit) || limit<1 || limit>schedule.length ||
      !Number.isSafeInteger(duration) || duration<60 || duration>5400 ||
      onlyRound!==undefined && (rounds!==undefined || !Number.isSafeInteger(onlyRound) || onlyRound<1 || onlyRound>schedule.length)) throw new Error('实验联赛参数无效');
  const manifest={format:'yffm-reserve-season-1',engine,engineVersion:kernel.engineVersion,sourceDigest:kernel.sourceDigest,
    reportModel:kernel.reportModel?.modelId??kernel.engineVersion,seed,duration,sourceFingerprint:snapshot.fingerprint,
    scheduleDigest:hash(schedule),scheduledRounds:schedule.length,settlementAllowed:false};
  await mkdir(out,{recursive:true});
  const manifestPath=path.join(out,'manifest'),stored=await readRecord(manifestPath);
  if(stored) assert.deepEqual(stored,manifest,'存档与本次实验联赛条件不一致');
  else await publishRecord(manifestPath,manifest);
  const identity=hash(manifest),all=[];
  const selected=onlyRound===undefined?schedule.slice(0,limit):schedule.slice(onlyRound-1,onlyRound);
  for(const r of selected) {
    const file=path.join(out,'round-'+String(r.number).padStart(2,'0'));
    let record=await readRecord(file);
    if(record) {
      assert.equal(record.identity,identity);assert.equal(record.round,r.number);
      assert.equal(hash(record.matches),record.digest,'实验轮次校验失败');
      assert.deepEqual(record.matches.map(({homeId,awayId,division})=>({homeId,awayId,division})),r.fixtures);
    } else {
      const matches=playRound(kernel,snapshot,r,seed,duration);
      record={identity,round:r.number,digest:hash(matches),matches};
      await publishRecord(file,record);
    }
    all.push(...record.matches);
  }
  // Club inputs are fixed for this experiment. A worker can prepare one
  // immutable round. Only a run reading every preceding round publishes a table.
  if(onlyRound!==undefined)return {round:onlyRound,fixtures:all.length,roundDigest:hash(all),sourceDigest:kernel.sourceDigest};
  const report={...manifest,completedRounds:limit,fixtures:all.length,resultsDigest:hash(all),abandoned:all.filter(m=>m.abandoned).length,
    goals:all.reduce((n,m)=>n+m.score[0]+m.score[1],0),shots:all.reduce((n,m)=>n+m.shots[0]+m.shots[1],0),standings:standings(snapshot,all)};
  const file=path.join(out,'standings-after-'+limit);
  await publishRecord(file,report);
  return report;
}

if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values}=parseArgs({options:Object.fromEntries(['out','engine','seed','duration','rounds','only-round','bundle','digest'].map(k=>[k,{type:'string'}]))});
  const result=await runReserveSeason({...values,duration:values.duration?Number(values.duration):5400,rounds:values.rounds?Number(values.rounds):undefined,onlyRound:values['only-round']===undefined?undefined:Number(values['only-round'])});
  console.log(JSON.stringify(result,null,2));
}
