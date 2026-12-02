import fs from 'node:fs/promises';
import {existsSync, realpathSync, rmSync} from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {decodeFrames} from '../v4-stream/codec.js';
import {replaceCommittedFile} from '../v4-stream/atomic-file.js';
import {openArchive} from '../v4-stream/archive.js';
import {readSettledMetrics} from './settled-tactical-review.js';
import {isReplayEvent,replayClipDetails} from '../public/goal-event.js';
import {REPLAY_LOOKBACK,makeSpatialReplay,replayMotionEvent,replayMotionFrame} from '../public/replay-spatial.js';

const DAY = 86_400_000;
export function historyDayStart(now) {
  const offset = 8 * 3_600_000;
  return Math.floor((now + offset) / DAY) * DAY - offset;
}

export function stripHistoricalReplay(report) {
  let changed = false;
  for (const field of ['dotReplay','dotReplayFrames','keyPlays','v4Replay']) {
    if (report?.[field] != null) {
      delete report[field];
      changed = true;
    }
  }
  return changed;
}

export function trimMatchReplays(state, cutoff) {
  let changed = false;
  for (const m of [...state.matches ?? [], ...state.seasonFinalTournament?.matches ?? []]) {
    if (Number(m.playedAt ?? state.archivedAt ?? 0) < cutoff && stripHistoricalReplay(m.report)) changed = true;
  }
  return changed;
}

export function completedRounds(state) {
  return [...Object.values(state.v4LocalLeagueRounds?.rounds ?? {}), ...Object.values(state.v4LocalCupEvents?.events ?? {})].filter(r=>r.status==='complete');
}

function jobFor(root,record,id) {
  const kind=record.competition ?? 'league';
  if(!['cup','league'].includes(kind)||!/^[a-f0-9]{64}$/.test(record.key)||!/^v4-(?:cup-)?[a-f0-9]{32}-\d+$/.test(id))throw new Error('无效的比赛录像索引');
  return path.join(root,kind+'-queue-'+record.key,'jobs',id);
}

export function appendGoalFrames(clip,frames) {
  for(const f of frames){
    if(f.time<clip.replayTime-13||f.time>clip.replayTime+2||f.time<(clip.frames.at(-1)?.time??-1))continue;
    // A restart can emit a dead-ball frame and the kick at the same timestamp.
    if (f.time === clip.frames.at(-1)?.time) clip.frames.pop();
    clip.frames.push({time:f.time,ball:{x:f.ball.y/68*100,y:(1-f.ball.x/105)*100},players:f.players.filter(p=>p.active).map(p=>({id:p.key.slice(2),teamIndex:p.side,name:p.name,x:p.y/68*100,y:(1-p.x/105)*100}))});
  }
}

export async function collectGoalClips(reader,events) {
  const goals=events.filter(e=>isReplayEvent(e) && Number.isFinite(e.replayTime));
  if(!goals.length)return [];
  const clips=goals.map(e=>({eventId:e.id,...replayClipDetails(e),replayTime:e.replayTime,frames:[]}));
  const windows=new Map();
  reader.publishUntil(reader.producedThrough);
  let previous=0;
  const segments=reader.publishedHead().segments;
  for(const segment of segments){
    const active=clips.filter(c=>previous<=c.replayTime+2 && segment.through>=c.replayTime-REPLAY_LOOKBACK);
    previous=segment.through;
    if(!active.length)continue;
    const packet=await reader.read(segment.index,null);
    const frames=decodeFrames(packet.frames);
    const motion=frames.map(replayMotionFrame), events=packet.events.map(replayMotionEvent).filter(Boolean);
    for(const c of active){
      appendGoalFrames(c,frames);
      if(c.spatial)continue;
      const window=windows.get(c)??{frames:[],events:[]};
      window.frames.push(...motion.filter(f=>f.t>=c.replayTime-REPLAY_LOOKBACK && f.t<=c.replayTime+2));
      window.events.push(...events.filter(e=>e.time>=c.replayTime-REPLAY_LOOKBACK && e.time<=c.replayTime+2));
      windows.set(c,window);
      if(segment.through>=c.replayTime+2 || segment===segments.at(-1)){
        const spatial=makeSpatialReplay(c,window.frames,window.events);
        if(spatial)c.spatial=spatial;
        windows.delete(c);
      }
    }
  }
  if(clips.some(c=>c.frames.length<2))throw new Error('进球片段不完整，保留原录像供重试');
  return clips;
}

export async function compactFixture(root,service,record,task,match) {
  const id=task.fixture.id,job=jobFor(root,record,id),archive=path.join(job,'archive'),trash=path.join(job,'archive-finished');
  if(!existsSync(job))return;
  if(await fs.realpath(job)!==job)throw new Error('录像目录不可重定向');
  await fs.rm(trash,{recursive:true,force:true,maxRetries:3});
  if(!existsSync(archive)||existsSync(path.join(archive,'retired.json')))return;
  let report=match?.report;
  const receipt=service.state.v4LocalSettlements?.receipts?.[id];
  if(!report||!receipt||receipt.context?.binding?.roundKey!==record.key||report.inputFingerprint!==receipt.inputFingerprint||receipt.releaseAt>service.now())return;
  if(report.fixtureId!==id)throw new Error('战报与录像的比赛编号不一致');
  if(await fs.realpath(archive)!==archive)throw new Error('录像目录不可重定向');
  const reader=await openArchive(archive,{cacheBytes:0}),manifest=reader.manifest;
  if(!manifest.complete||manifest.matchId!==id||manifest.inputFingerprint!==receipt.inputFingerprint||manifest.sourceDigest!==receipt.sourceDigest)throw new Error('录像与结算回执不一致');
  if(!report.metricDefinitions?.model){
    const metrics=await readSettledMetrics({...report.v4ReviewArchive,statePath:service.statePath,fixtureId:id,engineVersion:report.engineVersion,inputFingerprint:report.inputFingerprint,teamIds:[match.homeId,match.awayId],side:null});
    const total=metrics.stats.reduce((n,t)=>n+t.possession,0);
    const old=report.importantEvents;
    const updated={...report,
      teams:report.teams.map((team,i)=>({...team,stats:{...team.stats,possessionSeconds:metrics.stats[i].possession,
        possession:total?Number((metrics.stats[i].possession*100/total).toFixed(1)):null,xg:metrics.stats[i].xg}})),
      metricDefinitions:{...report.metricDefinitions,...metrics.metricDefinitions},
      importantEvents:[...metrics.events.map(e=>({...e,...old.find(o=>o.id===e.id)})),...old.filter(o=>!metrics.events.some(e=>e.id===o.id))].sort((a,b)=>a.minute-b.minute)
    };
    const manifestBeforeSave=service.shardStore?.manifest;
    match.report=updated;
    try{service.save({forceFull:true,skipDailyBackup:true});}
    catch(error){
      if(manifestBeforeSave===service.shardStore?.manifest)match.report=report;
      throw error;
    }
    report=updated;
  }
  if (match.playedAt < historyDayStart(service.now())) {
    removeSeasonReplayFiles(service.statePath,[{...record,tasks:[task]}]);
    return;
  }
  const clips=await collectGoalClips(reader,report.importantEvents);
  const target=path.join(job,'goal-clips.json.gz'),tmp=target+'.pending';
  const data=gzipSync(JSON.stringify({version:1,fixtureId:id,inputFingerprint:report.inputFingerprint,clips}));
  const file=await fs.open(tmp,'w');
  try{await file.writeFile(data);await file.sync();}finally{await file.close();}
  await replaceCommittedFile(tmp,target);
  await fs.rename(archive,trash);
  await fs.rm(trash,{recursive:true,force:true,maxRetries:3});
}

// The small fixture index can survive a full reset and be retried after a crash.
export function seasonReplayJobs(state, seasonId) {
  return completedRounds(state).filter(record => record.seasonId === seasonId).map(record => ({
    competition:record.competition, key:record.key, tasks:record.tasks.map(task => ({fixture:{id:task.fixture.id}})),
  }));
}

// Transfer only the remaining file identifiers to the durable cleanup queue.
// The retired round's team snapshots and worker inputs can then leave the save.
export function retirePastRounds(state) {
  const queued = new Set((state.pendingSeasonReplayCleanup ?? []).flatMap(r=>r.tasks.map(t=>t.fixture.id)));
  for (const [meta, records] of [[state.v4LocalLeagueRounds, 'rounds'], [state.v4LocalCupEvents, 'events']]) {
    for (const [key, record] of Object.entries(meta?.[records] ?? {})) {
      if (record.status !== 'complete' || record.seasonId === state.season.id || meta.active === key) continue;
      const tasks = record.tasks.filter(t=>!queued.has(t.fixture.id)).map(t=>({fixture:{id:t.fixture.id}}));
      if (tasks.length) (state.pendingSeasonReplayCleanup ??= []).push({key:record.key,competition:record.competition,tasks});
      delete meta[records][key];
    }
  }
}

export function expireSeasonReplays(service, seasonId) {
  removeSeasonReplayFiles(service.statePath, seasonReplayJobs(service.state, seasonId));
}

export function removeSeasonReplayFiles(statePath, records) {
  if (!statePath || !existsSync(statePath)) return;
  const root=realpathSync.native(statePath)+'.v4-schedule';
  for (const record of records) {
    for (const task of record.tasks) {
      const job=jobFor(root,record,task.fixture.id);
      if(!existsSync(job))continue;
      if(realpathSync.native(job)!==job)throw new Error('录像目录不可重定向');
      for(const name of ['goal-clips.json.gz','goal-clips.json.gz.pending','archive-finished','archive']){
        const target=path.join(job,name);
        if(!existsSync(target))continue;
        if(realpathSync.native(target)!==target)throw new Error('录像路径不可重定向');
        rmSync(target,{force:true,recursive:name.startsWith('archive'),maxRetries:3});
      }
    }
  }
}

export function removeInlineSeasonReplays(state) {
  const reports=[...state.matches,...(state.seasonFinalTournament?.matches??[])].map(match=>match.report);
  for(const broadcast of state.completedBroadcasts??[])reports.push(broadcast.match,broadcast.match?.report);
  for(const report of reports) if(report?.keyPlays) delete report.keyPlays;
}
