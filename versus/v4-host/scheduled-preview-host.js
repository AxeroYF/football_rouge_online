import {matchEventVisible} from '../match-tactics-privacy.js';
import {unwrapTracked} from '../league-shard-store.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createCanonicalStreamHost} from './canonical-host.js';
import {openArchive} from '../v4-stream/archive.js';
import {decodeFrames} from '../v4-stream/codec.js';
import {handlePreviewAssets} from './preview-assets.js';
import {readGoalFile} from './settled-tactical-review.js';
import {createBroadcastSummary} from './broadcast-summary.js';
import {isReplayEvent} from '../public/goal-event.js';

function finalMinute(report){
  return report.stoppedAtMinute??Math.max(report.extraTimePlayed?120:90,...report.importantEvents.map(e=>Math.floor(e.minute)));
}

// Register the committed round before workers create their archives. Lazy opens
// occur only behind the existing account authorization and request limits.
export async function openScheduledPreviewHost({root,rooms,league,enabled=false,now=Date.now,lifecycle=null,scheduled=false,replayUnavailable=()=>false}){
  if(enabled!==true)return createCanonicalStreamHost();
  const directory=await fs.realpath(root);
  if(scheduled){
    if(directory!==(await fs.realpath(league.statePath))+'.v4-schedule')throw new Error('录像与赛程目录不匹配');
  }else if(JSON.parse(await fs.readFile(path.join(directory,'v4-local-storage.json'),'utf8')).format!=='yffm-v4-canonical-local-settlement-1')throw new Error('动态预览仅允许标记本地副本');
  const host=createCanonicalStreamHost({enabled:true,rooms,league,now,lifecycle,requestsPerMinute:600,maxConcurrent:16}),rounds=new Map();
  return {
    enabled:true,scope:scheduled?'scheduled':'shadow-preview',
    registerRound(round,{publicWatch=false,allowedAccountIds=[]}={}){
      if(!/^[a-f0-9]{64}$/.test(round?.key)||!Number.isSafeInteger(round.startedAt)||!Number.isFinite(round.releaseRate)||round.releaseRate<.25||round.releaseRate>64||!round.enginePin||!/^[a-f0-9]{64}$/.test(round.enginePin.sourceDigest)||!Array.isArray(round.tasks)||round.tasks.length<1||round.tasks.length>16)throw new Error('动态预览轮次配置无效');
      const startAt=round.startedAt,releaseRate=round.releaseRate,competition=round.competition??'league';
      if(!['league','cup'].includes(competition))throw new Error('动态预览赛事类型无效');
      const entries=round.tasks.map(task=>{
        const envelope=task.envelope,teams=envelope?.input?.teams?.map(({id,name})=>({id,name}));
        if(!/^[a-zA-Z0-9_-]{1,100}$/.test(task.fixture?.id)||envelope?.engineVersion!==round.enginePin.engineVersion||!/^[a-f0-9]{64}$/.test(envelope.fingerprint)||teams?.length!==2)throw new Error('动态预览比赛身份无效');
        let competitionInfo=null;
        if(competition==='cup'){
          const event=task.context?.event,aggregate=envelope.input.competition?.aggregate;
          if(!['league','swiss','roundOf16','quarterfinals','semifinals','final'].includes(event?.stage)||![1,2].includes(event?.leg)||!Array.isArray(aggregate)||aggregate.length!==2||aggregate.some(n=>!Number.isSafeInteger(n)||n<0))throw new Error('杯赛公开赛制无效');
          competitionInfo={kind:'cup',stage:event.stage,leg:event.leg,aggregate:[...aggregate]};
        }
        return {matchId:task.fixture.id,engineVersion:envelope.engineVersion,inputFingerprint:envelope.fingerprint,sourceDigest:round.enginePin.sourceDigest,teams,competition:competitionInfo};
      });
      const identity=JSON.stringify({entries,competition,startAt:round.startedAt,releaseRate:round.releaseRate,publicWatch,allowedAccountIds});
      if(rounds.has(round.key)){if(rounds.get(round.key).identity!==identity)throw new Error('预览轮次已经锁定');return;}
      if([...rounds.values()].reduce((n,r)=>n+r.ids.length,0)+entries.length>16)throw new Error('预览保留比赛已满，请先移除旧轮次');
      const registered=[],finished=new Map();
      const registration={identity,ids:registered,finished,readers:new Set(),retired:false};
      try{
        for(const entry of entries){
          const task=round.tasks.find(task=>task.fixture.id===entry.matchId);
          const summary=createBroadcastSummary(task.envelope.input);
          const folder=path.join(directory,competition+'-queue-'+round.key,'jobs',entry.matchId,'archive');let archive=null,opening=null;
          async function open(){
            try{
              const real=await fs.realpath(folder),relative=path.relative(directory,real);
              if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw new Error('动态归档越出标记副本');
              const reader=await openArchive(real),manifest=reader.manifest;
              for(const key of ['matchId','engineVersion','inputFingerprint','sourceDigest'])if(manifest[key]!==entry[key])throw new Error('动态归档与轮次锁定不一致');
              if(JSON.stringify(manifest.teams)!==JSON.stringify(entry.teams))throw new Error('动态归档球队不一致');
              archive=reader;
            }catch(error){if(error.code!=='ENOENT')throw error;}
          }
          function settledReport(){
            if(!finished.has(entry.matchId)){
              const receipt=league.state.v4LocalSettlements?.receipts?.[entry.matchId];
              if(receipt?.context?.binding?.roundKey===round.key){
                const report=league.state.matches.find(m=>m.id===receipt.matchId)?.report;
                if(report?.fixtureId===entry.matchId)finished.set(entry.matchId,report);
              }
            }
            return finished.get(entry.matchId);
          }
          const pendingHead=()=>({matchId:entry.matchId,engineVersion:entry.engineVersion,teams:structuredClone(entry.teams),publishedThrough:-1,segments:[],complete:false});
          let scoreIndex=-1,scoreRead=null;
          host.register({matchId:entry.matchId,homeId:entry.teams[0].id,awayId:entry.teams[1].id,publicWatch,allowedAccountIds},{
            get manifest(){return archive?.manifest??{...structuredClone(entry),segments:[],complete:false};},
            get publishedThrough(){return archive?.publishedThrough??-1;},
            publishedHead(){return {...(archive?.publishedHead()??pendingHead()),...(registration.retired && finished.has(entry.matchId)?{segments:[],complete:true}:{}),competition:structuredClone(entry.competition)};},
            read(index,ownerSide){
              if(registration.retired && finished.has(entry.matchId))throw Object.assign(new Error('本场全场录像已清理'),{code:'V4_REPLAY_EXPIRED'});
              return archive?.read(index,ownerSide)??null;
            },
            async scoreboard(){
              const report=finished.get(entry.matchId);
              if(report)return {score:report.score,minute:finalMinute(report)};
              const index=archive?.publishedSegmentIndex??-1;
              if(index<0)return {score:[0,0],minute:0};
              if(index!==scoreIndex){
                scoreIndex=index;
                // Public packets are independently decodable. A scoreboard visitor
                // needs only the most recently released frame, even on first visit.
                scoreRead=archive.read(index,null).then(packet=>{
                  const frame=decodeFrames(packet.frames).at(-1);
                  return {score:frame.score,minute:Math.floor((frame.clock.baseSeconds+frame.clock.elapsed)/60)};
                }).catch(error=>{if(scoreIndex===index)scoreIndex=-1;throw error;});
              }
              return scoreRead;
            },
            async broadcast(){
              const report=finished.get(entry.matchId);
              const head = report ? {...pendingHead(), complete:true} : archive?.publishedHead() ?? pendingHead();
              const value = await summary(report ? null : archive, {...head, competition:entry.competition});
              const home = league.state.teams.find(team => team.id === entry.teams[0].id);
              const stadium = home && league.clubBroadcastVenue?.(home);
              if (stadium) value.match.stadium = stadium;
              const matchKits = report?.matchKits ?? task.matchKits;
              if (matchKits) value.match.matchKits = unwrapTracked(matchKits);
              if (!report) {
                if (scheduled && head.complete) value.settlementPending=true;
                return value;
              }
              // Settlement can be published one poll before the goal file is committed.
              const unavailable=replayUnavailable(entry.matchId);
              const archiveExists=!unavailable && await fs.access(folder).then(()=>true,()=>false);
              const saved=unavailable?[]:await readGoalFile(path.join(path.dirname(folder),'goal-clips.json.gz'),{fixtureId:entry.matchId,inputFingerprint:entry.inputFingerprint}).catch(error=>error.code==='ENOENT'?null:[]);
              const keyPlays=saved??(archiveExists?value.match.keyPlays:[]);
              value.replaysPending=saved===null && archiveExists && report.importantEvents.some(isReplayEvent);
              const teams=report.teams.map((team,i)=>{
                const played=new Map(team.players.map(p=>[p.id,p]));
                const players=value.match.teams[i].players.map(row=>{
                  const final=played.get(row.id);
                  return {...row,position:final?.position??row.position,assignedRole:final?.assignedRole??row.assignedRole,active:Boolean(final?.active),stats:{...row.stats,goals:final?.stats.goals??0,assists:final?.stats.assists??0}};
                });
                return {...value.match.teams[i],players,positions:Object.fromEntries(players.map(p=>[p.id,p.position])),stats:team.stats,formation:team.formation,activeCount:players.filter(p=>p.active).length};
              });
              Object.assign(value.match,{phase:'finished',score:report.score,teams,events:report.importantEvents.filter(e=>!e.commentaryHidden && matchEventVisible(e,null)),shotEvents:report.importantEvents.filter(e=>e.type==='shot'),keyPlays,metricDefinitions:report.metricDefinitions,penalties:report.penalties?{score:report.penalties}:null,weather:report.weather??value.match.weather,minute:finalMinute(report)});
              delete value.match.v4Replay;
              return value;
            },
            async refresh({purpose}={}){
              const report=settledReport();
              if(report && (registration.retired || purpose==='scoreboard' || purpose==='broadcast'))return;
              if(!archive){opening??=open().finally(()=>{opening=null;});await opening;}
              if(!archive)return;
              await archive.refresh({snapshot:false});
              archive.publishUntil(Math.max(archive.publishedThrough,Math.min(archive.producedThrough,Math.max(-1,(now()-startAt)/1000*releaseRate))));
            },
          });registered.push(entry.matchId);
        }
        rounds.set(round.key,registration);
      }catch(error){registered.forEach(id=>host.unregister(id));throw error;}
    },
    async finishRound(round,matches){
      const registration=rounds.get(round.key);
      if(!registration)return;
      registration.retired=true;
      const fixtureByMatch=new Map(registration.ids.map(id=>[round.settled?.[id]?.matchId??id,id]));
      for(const match of matches){
        const id=fixtureByMatch.get(match.id);
        if(id && match.report?.fixtureId===id)registration.finished.set(id,match.report);
      }
      await Promise.allSettled([...registration.readers]);
    },
    unregisterRound(key){for(const id of rounds.get(key)?.ids??[])host.unregister(id);rounds.delete(key);},
    broadcastAudience:host.broadcastAudience,
    async scoreboards(request,ids){
      const active=[...rounds.values()].filter(round=>round.ids.some(id=>ids.includes(id)));
      const reading=host.scoreboards(request,ids);
      for(const round of active)round.readers.add(reading);
      try{return await reading;}finally{for(const round of active)round.readers.delete(reading);}
    },
    async handle(request,response){
      if(await handlePreviewAssets(request,response))return true;
      const route=/^\/v4\/matches\/([a-zA-Z0-9_-]{1,100})\//.exec(new URL(request.url,'http://localhost').pathname);
      if(!route)return false;
      const round=Array.from(rounds.values()).find(r=>r.ids.includes(route[1]));
      if(scheduled&&!round)return false;
      response.setHeader('X-YFFM-V4-Scope',scheduled?'scheduled':'shadow-preview');
      const reading=host.handle(request,response);
      round?.readers.add(reading);
      try{return await reading;}finally{round?.readers.delete(reading);}
    },
  };
}
