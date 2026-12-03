import {dispatch} from './event-bus.js';
import {matchPlugins} from '../plugins/registry.js';
import {VERSION, assertWorld} from './world.js';
import {STEP, clamp, distance, round, worldPoint, seedState} from '../../v4/world.js';
import {createClock, advanceClock, announceAllowance, periodDue} from '../../v4/period-clock.js';
import {updateProgress} from '../ai/tempo.js';
import {compileInput} from '../../v4/fixtures.js';
import {planTeamMovement, createBrain} from '../ai/planner.js';
import {steerPlayers} from '../ai/steering.js';
import {hold} from './possession.js';
import {emit, record} from './events.js';
import {syncTacticalPlans} from '../tactics/plans.js';
import {awardRestart, beginRestart} from './restarts.js';
import {decide} from '../ai/decide.js';
import {ballStep} from './physics.js';
import {heldStep} from './challenges.js';
import {injurePlayer, checkInjuryAbandonment} from '../plugins/availability.js';
import {dismiss} from './discipline.js';
import {beginShootoutAttempt, finishPeriod, startSecondHalf} from './periods.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';
import {CHECKPOINT_FORMAT, validateCheckpoint} from './checkpoint.js';
export {awardRestart} from './restarts.js';
export {penalizeFoul} from './discipline.js';
export {injurePlayer} from '../plugins/availability.js';
export {refreshMatchPlayerEffects} from '../plugins/traits-bridge.js';

export function refreshTeamDecisions(match) {
  return planTeamMovement(match.state, (type, play, reason) => {
    emit(match,type,null,{side:play.side,playId:play.id,playKind:play.kind,stage:play.stage,
      actors:{...play.actors},reason,text:type==='playHandoff'?'中卫接过远点盯人':PLAY_LABELS[play.kind],
      ...(type==='playHandoff'?{runner:play.watchedRunner,fromMarker:play.actors.far,toMarker:play.actors.central}:{})});
  });
}

function freeze(value) {
  if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;
}

export function createMatch(input,{recording=true,frameInterval=input.format==='full'||input.duration===5400?1:STEP}={}) {
  const locked=freeze(compileInput(input));
  const state={version:VERSION,uncappedAttributes:true,chinaTeamBonds:true,input:locked,inputFingerprint:seedState(JSON.stringify(locked)),tick:0,time:0,score:[0,0],phase:'playing',restartSerial:0,
    clock:createClock(locked),brain:createBrain(),activePlans:['normal','normal'],progress:null,pendingPenalty:null,shootout:null,result:null,lastOwner:0,restart:null,nextEventId:1,transition:null,transitionSerial:0,contestSerial:0,coordination:[{},{}],rules:{offside:null,restartTouch:null},
    random:Object.fromEntries(['decision','execution','availability','competition','contact'].map(name=>[name,{value:seedState(`${locked.seed}:${name}`),draws:0}])),
    stats:[0,1].map(()=>({passes:0,completed:0,shots:0,interceptions:0,tackles:0,distance:0,pressSeconds:0,
      miscontrols:0,parries:0,deflections:0,secondBalls:0,transitions:0,counterPressRecoveries:0,fouls:0,offsides:0,yellowCards:0,redCards:0,headers:0,crosses:0,woodwork:0,injuries:0,substitutions:0})),
    players:locked.teams.flatMap((team,side)=>[...team.players,...team.bench].map((p,index)=>({...structuredClone(p),key:`${side}:${p.id}`,side,
      ...worldPoint(p.anchor,side),active:index<team.players.length,status:index<team.players.length?'playing':'bench',yellowCards:0,vx:0,vy:0,facing:side===0?0:Math.PI,task:null,control:null,nextDecision:0,nextTackle:0,nextTouch:0}))),
    ball:{mode:'dead',x:52.5,y:34,z:0,vx:0,vy:0,holder:null,flight:null}};
  if(!Number.isFinite(frameInterval)||frameInterval<STEP)throw new Error('录制间隔无效');
  const match=matchPlugins.attach({state,recording:Boolean(recording),frameInterval,events:[],frames:[]});
  if(locked.teams.some(team=>team.staffForfeit || team.players.length<7)){
    state.phase='finished';state.abandoned=true;state.preKickoffForfeit=true;
    emit(match,'abandoned',null,{text:locked.teams.some(t=>t.staffForfeit)?'球队受到纪律处罚，本场未开球。':'首发不足七人，比赛未开球。'});
    record(match);assertWorld(state);return match;
  }
  dispatch('rosterReady', match);
  const carrier=state.players.find(p=>p.side===0&&p.active&&p.role==='DM')??state.players.find(p=>p.side===0&&p.active&&p.role!=='GK');
  carrier.x=52.5;carrier.y=34;hold(state,carrier);carrier.nextDecision=.6;
  dispatch('kickoffLineup', match);
  emit(match,'kickoff',carrier,{text:`开球：${locked.teams[0].name}开始组织`,reason:'双方按赛前锁定的阵容与战术，采用同一套空间规则'});
  state.restart={type:'kickoff',side:0,spot:{x:52.5,y:34},reason:'比赛开始，双方遵守中圈开球站位',until:0};
  beginRestart(match);
  refreshTeamDecisions(match);
  record(match);assertWorld(state);return match;
}

const incidentActions={emit,awardRestart,injurePlayer,checkInjuryAbandonment,dismiss,finishWeather:match=>finishPeriod(match,true)};
// Previous positions last for one physics tick. They are recreated from the
// live roster after a restore and are never retained by replay frames.
const movementBuffers = new WeakMap();
function capturePositions(state) {
  let positions = movementBuffers.get(state);
  if (!positions) {positions = new Map();movementBuffers.set(state,positions);}
  for (const p of state.players) {
    const old = positions.get(p.key);
    if (old) {old.x=p.x;old.y=p.y;}
    else positions.set(p.key,{x:p.x,y:p.y});
  }
  return positions;
}
export function advanceMatch(match,steps=1) {
  if (match?.state?.version !== VERSION) throw new Error('V5 比赛版本不匹配');
  if(!Number.isSafeInteger(steps)||steps<0||steps>100000)throw new Error('推进步数无效');
  const s=match.state;
  for(let i=0;i<steps&&s.phase!=='finished';i++) {
    if(s.phase==='halftime'&&s.clock.intervalRemaining<=0)startSecondHalf(match);
    if(s.phase==='shootout'&&s.shootout.active&&s.time>=s.shootout.nextAt)beginShootoutAttempt(match);
    if(s.phase!=='halftime')syncTacticalPlans(match);
    dispatch('beforeTick',match);
    if(s.phase==='restart') {
      if(s.time>=s.restart.until)beginRestart(match);
      else for(const p of s.players){p.vx=0;p.vy=0;}
    }
    const start=s.time,phase=s.phase;
    if(s.phase==='playing') {
      updateProgress(s);
      if(s.transition&&s.time>=s.transition.until){emit(match,'transitionEnd',null,{text:'攻守转换窗口结束',reason:'按当前球权进入常规组织或防守',transitionId:s.transition.id});s.transition=null;}
      const field = refreshTeamDecisions(match);
      if (field) {
        const held = s.ball.holder;
        decide(match, field);
        if (s.ball.holder !== held) refreshTeamDecisions(match);
      }
      const old=capturePositions(s);
      steerPlayers(s);
      for(const p of s.players){s.stats[p.side].distance+=distance(p,old.get(p.key));if(p.task?.type==='press'||p.task?.type==='counterPress')s.stats[p.side].pressSeconds+=STEP;}
      if(['flight','loose'].includes(s.ball.mode))ballStep(match,old);
      else if(s.ball.mode==='held')heldStep(match);
    }
    const inPlay=phase==='playing'?clamp((s.restart?.startedAt??start+STEP)-start,0,STEP):0;
    const r=s.restart,loss=r?Math.max(0,Math.min(start+STEP,r.until)-Math.max(start,r.lossStart??Infinity)):0;
    if(r)r.lossAccrued=round((r.lossAccrued??0)+loss);
    advanceClock(s,STEP,inPlay,loss,r?.lossCause);
    s.tick++;s.time=round(s.tick*STEP);
    dispatch('afterTick',match,incidentActions);
    if(s.phase!=='finished'&&!s.shootout&&s.clock.mode==='full'&&s.phase!=='halftime'){
      const allowance=announceAllowance(s.clock);
      if(allowance)emit(match,'addedTime',null,{text:`${['上半场','下半场','加时上半场','加时下半场'][s.clock.period-1]}至少补时${allowance.seconds/60}分钟`,reason:'按本半场已经发生的庆祝、判罚等额外损失时间计算；常规重启不全部补回',allowance});
      if(periodDue(s.clock)){
        if(s.pendingPenalty){if(!s.clock.extendingPenalty){s.clock.extendingPenalty=true;emit(match,'penaltyExtension',null,{text:'延长本半场，完成点球',reason:'点球须罚完；不是允许额外一次普通进攻'});}}
        else finishPeriod(match);
      }
    }else if(s.clock.mode==='clip'&&s.time>=s.input.duration){s.phase='finished';emit(match,'fulltime',null,{text:'演示片段结束',reason:'达到片段时长；未冒充完整比赛'});}
    assertWorld(s);
    const last=match.frames.at(-1);
    if(phase!=='halftime'&&(s.time-(last?.time??-Infinity)>=match.frameInterval-1e-7||s.phase==='finished'))record(match);
  }
  return match;
}

export function exportCheckpoint(match) {
  if (match?.state?.version !== VERSION) throw new Error('V5 比赛版本不匹配');
  return JSON.stringify({...match, format:CHECKPOINT_FORMAT});
}
export function restoreCheckpoint(json) {
  const parsed=typeof json==='string'?JSON.parse(json):structuredClone(json);
  if(parsed?.format!==CHECKPOINT_FORMAT)throw new Error('未知V5检查点');
  if(parsed.state?.version!==VERSION)throw new Error('V5检查点引擎版本不匹配，须使用原版本恢复');
  const compiled=compileInput(parsed.state.input);
  if(seedState(JSON.stringify(compiled))!==parsed.state.inputFingerprint||JSON.stringify(compiled)!==JSON.stringify(parsed.state.input))throw new Error('V5 锁定配置损坏');
  parsed.state.input=freeze(compiled);assertWorld(parsed.state);
  validateCheckpoint(parsed);
  const {format,...match}=parsed;return matchPlugins.attach(match);
}
export function simulateMatch(input,options) {
  const match=createMatch(input,options);
  while(match.state.phase!=='finished'){
    advanceMatch(match,250);
    if(match.state.time>input.duration*3+1800)throw new Error('V5 比赛未在合理时长内结束');
  }
  return match;
}
