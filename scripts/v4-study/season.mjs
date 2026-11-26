import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {dependencyHashes} from '../v4-source-hashes.mjs';
import {digest,hash,integer,read,write,requireArg} from './io.mjs';
import {packEngine} from './export.mjs';
import {openKernel} from './observe.mjs';
import {summarize} from './report.mjs';

const repo=fileURLToPath(new URL('../../',import.meta.url));
export async function season(args) {
  const demo=!args.initial || args.initial==='demo',out=requireArg(args,'out');
  let initial=demo?null:read(requireArg(args,'initial'));
  const seeds=integer(args.seeds??1,'seeds'),rounds=integer(args.rounds??14,'rounds');
  const duration=integer(args.duration??5400,'duration');
  assert.ok(rounds<=14 && duration>=10 && duration<=5400 && duration%2===0);
  const catalogFiles=['content','studio'].map((arg,i)=>path.resolve(args[arg]??path.join(repo,'data',
    ['ydl-content-overrides.json','ydl-player-card-studio.json'][i])));
  fs.mkdirSync(out,{recursive:true});
  // The service imports a singleton. Set every storage path before importing service modules.
  const sandbox=fs.mkdtempSync(path.join(out,'isolated-'));
  try {
    await runSeasons({args,initial,demo,out,seeds,rounds,duration,catalogFiles,sandbox});
  } finally {
    const target=fs.realpathSync(sandbox);
    if(path.dirname(target)===fs.realpathSync(out) && path.basename(target).startsWith('isolated-'))
      fs.rmSync(target,{recursive:true,force:true});
  }
}
async function runSeasons({args,initial,demo,out,seeds,rounds,duration,catalogFiles,sandbox}){
  const env={YELLOWDOGS_LEAGUE_PATH:'league.json',VERSUS_ACCOUNTS_PATH:'accounts.json',
    YDL_CONTENT_OVERRIDES_PATH:'content.json',YDL_PLAYER_CARD_STUDIO_PATH:'studio.json',YDL_PLAYER_PROFILE_ROOT:'profiles'};
  for(const [key,file] of Object.entries(env))process.env[key]=path.join(sandbox,file);
  process.env.YFFM_AUTO_SHARD='0';
  fs.copyFileSync(catalogFiles[0],process.env.YDL_CONTENT_OVERRIDES_PATH);
  fs.copyFileSync(catalogFiles[1],process.env.YDL_PLAYER_CARD_STUDIO_PATH);
  const {resolveSourceCatalog}=await import('../../versus/v4-adapter/read-source.js');
  const {createS4BondCatalog}=await import('../../versus/public/bond-rules.js');
  const {ROUND_INTERVAL_MS,CUP_OFFSET_MS}=await import('../../versus/league-format.js');
  const leagueOps=await import('../../versus/v4-host/scheduled-league.js');
  const cupOps=await import('../../versus/v4-host/scheduled-cup.js');
  const {applyCanonicalShadowResult}=await import('../../versus/v4-host/shadow-settlement.js');
  const {players,traits}=resolveSourceCatalog({content:read(catalogFiles[0]),studio:read(catalogFiles[1])});
  const catalog={catalog:players,traitCatalog:traits,bondCatalog:createS4BondCatalog(players)};
  await import('../../versus/ydl-content-store.js');
  const {YellowDogsLeagueService}=await import('../../versus/league-service.js');
  const {simulate}=await import('./match.mjs');
  const createService=options=>new YellowDogsLeagueService(options);
  const hostCode=dependencyHashes(['scripts/v4-study/season.mjs','versus/v2/match-parameters-v2.json'],repo);
  const catalogId=catalogFiles.map(f=>hash(fs.readFileSync(f)));
  if(demo){
    const snapshot=path.join(out,'ai-start-'+digest([hostCode,catalogId])+'.json.gz');
    if(!fs.existsSync(snapshot)){
      const at=Date.UTC(2026,0,1,4),service=createService({statePath:null,backupDir:null,now:()=>at,rng:()=>.5});
      service.state.season.firstRoundAt=at;service.state.season.nextRoundAt=at;
      assert.ok(service.state.teams.every(t=>!t.ownerId && t.rosterIds.length>=11),'合成世界未生成 AI 阵容');
      write(snapshot,service.state);
    }
    initial=read(snapshot);
  }
  assert.ok(initial.season.currentRound===0 && initial.matches.length===0 && initial.teams.length===16 &&
    initial.rounds.length===14 && initial.season.status==='active','需要16队、第0轮的完整独立 JSON 快照');
  let baseline=args.baseline;
  if(!baseline && fs.existsSync(path.join(repo,'study.json'))) baseline=path.join(repo,'engines',read(path.join(repo,'study.json')).baseline);
  if(!baseline){
    baseline=path.join(sandbox,'engine');await packEngine(repo,baseline);
    assert.equal(read(path.join(baseline,'manifest.json')).sourceDigest,read(path.join(repo,'versus/v4-rollout/scheduled-kernel.json')).sourceDigest,
      '工作区内核与正式锁不同，请显式指定 --baseline');
  }
  const revision=digest([hostCode,catalogId,digest(initial),process.version]);
  const seasonId=initial.season.id,baseAt=initial.season.firstRoundAt;
  assert.ok(Number.isSafeInteger(baseAt),'赛季开赛时间缺失');
  const summary=[];
  for(const [role,dir] of [['baseline',baseline],['candidate',args.candidate]].filter(([,d])=>d)){
    const kernel=await openKernel(path.resolve(dir),false),{engineVersion,sourceDigest}=kernel.pin;
    for(let seed=0;seed<seeds;seed++){
      const key=digest([revision,sourceDigest,seed,duration]);
      const checkpoint=r=>path.join(out,key,'round-'+String(r).padStart(2,'0')+'.json.gz');
      const latest=Array.from({length:rounds},(_,i)=>rounds-i).find(r=>fs.existsSync(checkpoint(r)));
      let league,rows;
      if(latest){
        const saved=read(checkpoint(latest));assert.equal(saved.key,key);league=saved.league;rows=saved.rows;
        assert.equal(league.season.currentRound,latest);
      }else{
        const service=createService({statePath:null,backupDir:null,now:()=>baseAt,rng:()=>.5});
        service.adoptState(structuredClone(initial));
        if(service.state.cup.status==='waiting') service.startCup();
        league=JSON.parse(JSON.stringify(service.state));rows=[];
      }
      assert.ok(league.season.currentRound<=rounds,'断点已超过指定轮数');
      function play(kind,round,eventId,at){
        const cup=kind==='cup';
        const options={...catalog,createService,league,seasonId,roundNumber:round,eventId,at,duration,releaseRate:64};
        const started=cup?cupOps.beginScheduledCupEvent(options):leagueOps.beginScheduledLeagueRound(options);
        league=started.league;
        const meta=cup?league[cupOps.scheduledCupField]:league[leagueOps.scheduledLeagueField];
        const record=(cup?meta.events:meta.rounds)[meta.active];
        record.enginePin={engineVersion,sourceDigest};
        for(const task of record.tasks){
          const {input}=task.envelope;
          if(seed) input.seed=digest([input.seed,'v4-study',seed]);
          task.envelope.engineVersion=engineVersion;
          task.envelope.fingerprint=digest({engineVersion,input});
          const pinned={fixtureId:task.fixture.id,inputFingerprint:task.envelope.fingerprint,input,engineVersion,sourceDigest};
          const binding=(cup?cupOps.scheduledCupFixtureBinding:leagueOps.scheduledFixtureBinding)(league,task.context,pinned);
          const {report,...result}=simulate(kernel,input,{includeReport:true});
          const settledAt=at+120000;
          const applied=applyCanonicalShadowResult({state:{league,fixtures:{}},pinned,result:{report},descriptor:task.context,
            settledAt,createService,scheduledBinding:binding});
          league=applied.league;
          binding.record.settled[pinned.fixtureId]={matchId:applied.fixtures[pinned.fixtureId].matchId,releaseAt:settledAt};
          meta.revision++;
          rows.push({role:'season',seed,scenario:'original',key:pinned.fixtureId,
            fixture:{id:pinned.fixtureId,season:seasonId,competition:kind,division:binding.fixture.division??null},result});
        }
        const final={...options,league,at:at+120001};
        league=(cup?cupOps.finishScheduledCupEvent(final):leagueOps.finishScheduledLeagueRound(final)).league;
      }
      for(let r=league.season.currentRound+1;r<=rounds;r++){
        const at=baseAt+(r-1)*ROUND_INTERVAL_MS;
        play('league',r,null,at);
        if(r<=7){
          const event=league.cup.events.find(e=>e.status==='pending');
          assert.ok(event,'缺少杯赛阶段 '+r);play('cup',r,event.id,at+CUP_OFFSET_MS);
        }
        write(checkpoint(r),{key,league,rows});console.log(role+' seed='+seed+' round='+r+' matches='+rows.length);
      }
      if(rounds===14){
        assert.equal(league.season.status,'completed');assert.equal(league.cup.status,'completed');
        assert.equal(rows.filter(r=>r.fixture.competition==='league').length,112);
        assert.equal(rows.filter(r=>r.fixture.competition==='cup').length,29);
        assert.ok(league.teams.every(t=>t.table.played===14));
      }
      const result={role,seed,duration,sourceDigest,rounds,matches:rows.length,complete:rounds===14,
        standings:league.teams.map(t=>({id:t.id,division:t.division,table:t.table})),
        cupChampion:league.cup.championId??league.cup.championTeamId??null,
        groups:summarize(rows,null).groups};
      const summaryFile=path.join(key,role+'-round-'+rounds+'-summary.json');
      write(path.join(out,summaryFile),result);summary.push({...result,groups:undefined,summaryFile});
    }
  }
  const comparison=path.join(out,'season-comparison-'+digest(summary)+'.json');
  write(comparison,summary);console.log(comparison);
}
