import {round, worldPoint, coordinates, clockSnapshot, playerByKey, random} from '../../v4/world.js';
import {snapshot} from './world.js';
import {resolutionAfterPeriod, createShootout, recordShootoutKick, aggregateScore} from '../../v4/competition.js';
import {shotOpportunity} from '../../v4/opportunity.js';
import {activePlayers} from '../../v4/rules.js';
import {hold} from './possession.js';
import {emit, record} from './events.js';
import {beginRestart} from './restarts.js';
import {release} from './kicking.js';
import {refreshMatchPlayerEffects} from '../plugins/traits-bridge.js';

function startShootout(match){
  const s=match.state;s.phase='shootout';
  refreshMatchPlayerEffects(match);
  s.shootout=createShootout(s);
  emit(match,'shootoutStart',null,{text:'进入点球大战',reason:'常规赛果与总比分仍平局，点球大战单独记录胜负',eligibleCount:s.shootout.eligible[0].length,firstSide:s.shootout.turn,goalX:s.shootout.goalX});
}
export function beginShootoutAttempt(match){
  const s=match.state,shootout=s.shootout,side=shootout.turn,kicker=playerByKey(s,shootout.eligible[side][shootout.taken[side]%shootout.eligible[side].length]);
  const keeper=s.players.find(p=>p.side!==side&&p.active&&p.role==='GK');if(!kicker||!keeper)throw new Error('点球大战缺少合法主罚者或门将');
  shootout.current={side,kicker:kicker.key,keeper:keeper.key,startedAt:s.time,statsBefore:structuredClone(s.stats)};
  const {worldPoint}=coordinates(s);
  for(const [i,p] of activePlayers(s).entries()){p.vx=0;p.vy=0;p.control=null;p.nextTouch=s.time;p.nextDecision=s.time+100;Object.assign(p,{x:48+i%5*2,y:15+Math.floor(i/5)*7});}
  Object.assign(kicker,worldPoint({x:94,y:34},side));Object.assign(keeper,worldPoint({x:105,y:34},side));
  s.phase='playing';s.restartSerial++;s.rules={offside:null,restartTouch:null};s.coordination=[{},{}];s.pendingPenalty=null;hold(s,kicker);
  emit(match,'shootoutReady',kicker,{text:`${kicker.name}准备主罚点球`,reason:'双方交替主罚；所有合格球员轮完后才能再次主罚',attempt:shootout.taken[side]+1,shootoutScore:[...shootout.score]});
  const opportunity=shotOpportunity(s,kicker),choice={type:'shot',target:opportunity.target,utility:opportunity.utility,reason:'点球大战主罚，按实际射门、扑救与球路判定',opportunity:opportunity.evidence};
  release(match,kicker,choice,[choice],'penalty');s.rules.offside=null;record(match);
}
export function finishShootoutAttempt(match,goal,time,reason,resultText=null){
  const s=match.state,current=s.shootout.current;if(!current)return;
  s.stats=structuredClone(current.statsBefore);
  const winner=recordShootoutKick(s.shootout,{side:current.side,kicker:current.kicker,goal,time,reason});
  s.ball={...s.ball,mode:'dead',holder:null,flight:null,vx:0,vy:0,vz:0,airborne:false,z:0};s.phase=winner===null?'shootout':'finished';
  for(const p of s.players){p.vx=0;p.vy=0;}
  emit(match,'shootoutResult',playerByKey(s,current.kicker),{time,text:resultText??(goal?'本轮点球罚入':'本轮点球未罚入'),reason,goal,shootoutScore:[...s.shootout.score],taken:[...s.shootout.taken]});
  if(winner!==null){s.result={winner,method:'penalties',aggregate:aggregateScore(s),shootout:[...s.shootout.score]};emit(match,'fulltime',null,{time,text:'点球大战结束',reason:'一方已提前获胜，或相同轮数的突然死亡决出胜负',winner,shootoutScore:[...s.shootout.score]});}
  if(match.recording){const frame=snapshot(s);frame.time=round(time);frame.clock=clockSnapshot(s,time);match.frames.push(frame);}
}
export function finishPeriod(match,weatherStop=false){
  const s=match.state,c=s.clock,i=c.period-1;
  c.completed.push({period:c.period,elapsed:c.elapsed,announced:c.announced[i],added:c.added[i],lost:c.lost[i],inPlay:c.played[i],dead:c.dead[i],endedAt:s.time});
  s.restart=null;s.pendingPenalty=null;s.transition=null;s.coordination=[{},{}];s.rules={offside:null,restartTouch:null};
  s.ball={...s.ball,mode:'dead',holder:null,flight:null,vx:0,vy:0};
  const resolution=resolutionAfterPeriod(s);
  if(weatherStop){
    const total=aggregateScore(s);
    s.weatherStopped=Math.floor((clockSnapshot(s).baseSeconds+c.elapsed)/60);
    Object.assign(resolution,{nextPeriod:null,shootout:false,finish:true,winner:total[0]===total[1]?null:total[0]>total[1]?0:1,method:'regulation'});
    emit(match,'abandoned',null,{text:'超级雷暴增强，裁判提前终场，按当前比分结算。'});
  }
  for(const p of s.players){p.vx=0;p.vy=0;if(p.active)p.task={type:'interval',target:{x:p.x,y:p.y},partners:[],reason:resolution.finish?'比赛结束':resolution.shootout?'准备点球大战':'阶段休息，等待下一半场'};}
  if(resolution.nextPeriod){
    s.phase='halftime';c.intervalRemaining=c.period===1?c.intervalLength:c.period===2?(s.input.duration===5400?300:2):(s.input.duration===5400?60:1);
    if(resolution.nextPeriod===3){c.extraEndsSwap=random(s,'competition')<.5?0:1;c.extraKickoffSide=random(s,'competition')<.5?0:1;}
    emit(match,'halfTime',null,{text:c.period===1?'上半场结束':c.period===2?'常规时间平局，准备加时赛':'加时赛上半场结束',reason:'本阶段及补时结束，按赛前锁定的赛事方案继续',periodResult:structuredClone(c.completed.at(-1))});
  }else if(resolution.shootout)startShootout(match);
  else {s.phase='finished';s.result={winner:resolution.winner,method:resolution.method,aggregate:aggregateScore(s)};emit(match,'fulltime',null,{text:'全场比赛结束',reason:'比赛及补时结束，按本场及此前总比分确定结果',winner:resolution.winner,periodResult:structuredClone(c.completed.at(-1))});}
  record(match);
}
export function startSecondHalf(match){
  const s=match.state,c=s.clock,previousDirection=coordinates(s).direction(0);c.period++;c.elapsed=0;c.extendingPenalty=false;
  s.phase='playing';s.restartSerial++;
  const switched=previousDirection!==coordinates(s).direction(0),side=c.period===2?1:c.period===3?c.extraKickoffSide:1-c.extraKickoffSide;
  for(const p of s.players){if(switched){p.x=105-p.x;p.y=68-p.y;p.facing+=Math.PI;}p.vx=0;p.vy=0;p.task=null;if(c.period===2)p.fitness=p.fixedFitness??Math.min(100,p.fitness+Math.min(2,c.intervalLength/450));}
  emit(match,'endsChanged',null,{text:`${c.period===2?'双方换边，下半场':c.period===3?'加时赛开始':'加时赛换边'}由${s.input.teams[side].name}开球`,reason:'按半场和加时赛掷币结果安排方向与开球，纪律和比分继续有效',attackDirections:[coordinates(s).direction(0),coordinates(s).direction(1)]});
  if(c.period===3)refreshMatchPlayerEffects(match);
  s.restart={type:'kickoff',side,spot:{x:52.5,y:34},reason:c.period===2?'下半场开球':'加时赛开球',until:s.time};beginRestart(match);
}
