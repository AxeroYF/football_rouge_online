import {PHASES} from '../ai/phase-machine.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';
import {STEP} from '../../v4/world.js';

export const CHECKPOINT_FORMAT = 'yffm-v5-checkpoint-1';
const integer = Number.isSafeInteger;
const actorsFor = {
  overlap:['carrier','runner'], pinAndPop:['carrier','pivot','runner'], thirdMan:['carrier','pivot','runner'],
  weakSide:['carrier','pivot','runner'], shiftHandoff:['near','central','far'], pressTrap:['lead','screen','cover'],
};
const onPitch = target => Number.isFinite(target?.x) && target.x>=0 && target.x<=105 &&
  Number.isFinite(target.y) && target.y>=0 && target.y<=68;
const finitePoint = target => Number.isFinite(target?.x) && Number.isFinite(target.y);

// Deep checks run at the storage boundary. The hot loop checks football
// invariants separately. The cache of Float32 maps never enters the save.
export function validateCheckpoint(match) {
  const {state, frames, events, frameInterval, recording} = match;
  if (!Array.isArray(events) || !Array.isArray(frames) || typeof recording !== 'boolean' ||
      !Number.isFinite(frameInterval) || frameInterval < STEP) throw new Error('V5 记录损坏');
  const b = state.brain;
  if (Object.keys(state).some(key => key.startsWith('legacy'))) throw new Error('V5 检查点含历史引擎状态');
  if (!b || !Array.isArray(b.phases) || b.phases.length !== 2 || !b.phases.every(p => PHASES.includes(p)) ||
      !integer(b.lastTick) || b.lastTick < -1 || b.lastTick > state.tick ||
      !integer(b.nextTick) || b.nextTick < 0 || b.nextTick > state.tick + 2 ||
      !Array.isArray(b.planModes) || b.planModes.length !== 2 || !Array.isArray(b.plays) || b.plays.length > 2 ||
      !integer(b.playSerial) || b.playSerial < 0 || !b.cooldown || Array.isArray(b.cooldown) ||
      typeof b.cooldown !== 'object') throw new Error('V5 决策检查点损坏');
  const players = new Map(state.players.map(p => [p.key, p]));
  const validTime=t=>Number.isFinite(t) && t>=0 && t<=state.time+1e-6;
  const validEvent=id=>integer(id) && id>0 && id<state.nextEventId;
  const pass=state.lastPass,receipt=state.lastReception;
  if (pass && (![0,1].includes(pass.side) || players.get(pass.from)?.side!==pass.side ||
      pass.to!=null && players.get(pass.to)?.side!==pass.side || !validTime(pass.at) || typeof pass.backward!=='boolean')) {
    throw new Error('V5 上次传球记录损坏');
  }
  if (receipt && (!players.has(receipt.from) || players.get(receipt.to)?.side!==players.get(receipt.from).side ||
      receipt.to===receipt.from || !validTime(receipt.at) || !validEvent(receipt.decisionId) ||
      !integer(receipt.restart) || receipt.restart<0 || receipt.restart>state.restartSerial)) throw new Error('V5 接应记录损坏');
  if (state.lastKeeperRelease && (!Array.isArray(state.lastKeeperRelease) || state.lastKeeperRelease.length!==2 ||
      !state.lastKeeperRelease.every(t=>t===null || validTime(t)))) throw new Error('V5 门将出球记录损坏');
  const flight=state.ball.flight;
  if (state.ball.mode==='flight' && (![0,1].includes(flight.side) || players.get(flight.from)?.side!==flight.side ||
      flight.to!=null && players.get(flight.to)?.side!==flight.side || !validTime(flight.startedAt) ||
      !Number.isFinite(flight.endsAt) || flight.endsAt<flight.startedAt || !validEvent(flight.decisionId) ||
      !onPitch(flight.start) || !finitePoint(flight.target) || flight.receivePoint && !finitePoint(flight.receivePoint))) {
    throw new Error('V5 在途球路记录损坏');
  }
  for (const [side,team] of state.input.teams.entries()) {
    for (const member of [...team.players,...team.bench]) {
      const p=players.get(side+':'+member.id);
      if (p?.side!==side || p.id!==member.id) throw new Error('V5 比赛名单身份不匹配');
    }
  }
  const summary=b.summary;
  if (b.lastTick >= 0 && (b.nextTick !== b.lastTick+2 || !b.planModes.every(v=>['normal','leading','trailing'].includes(v)) ||
      !['held','flight','loose','dead'].includes(b.mode) || b.holder!==null && !players.has(b.holder) ||
      b.flightId!==null && (!integer(b.flightId)||b.flightId<1) ||
      !integer(b.activeCount) || b.activeCount<0 || b.activeCount>players.size || ![0,1,2].includes(b.third) ||
      !integer(b.restart) || b.restart<0 || b.restart>state.restartSerial || !integer(b.period) || b.period<1 || b.period>4 ||
      !summary || !integer(summary.cell) || summary.cell<0 || summary.cell>=294 || summary.tick!==b.lastTick ||
      ![0,1].includes(summary.side) || ![summary.homeControl,summary.threat].every(v=>Number.isFinite(v)&&v>=0&&v<=1))) {
    throw new Error('V5 决策快照损坏');
  }
  const sides = new Set(), ids = new Set(), participants = new Set();
  for (const play of b.plays) {
    if (!play || !Object.hasOwn(PLAY_LABELS,play.kind) || ![0,1].includes(play.side) || sides.has(play.side) ||
        !integer(play.id) || play.id < 1 || play.id > b.playSerial || ids.has(play.id) || typeof play.attack !== 'boolean' ||
        !integer(play.startTick) || play.startTick < 0 || play.startTick > state.tick ||
        !integer(play.untilTick) || play.untilTick <= play.startTick || ![1,2].includes(play.stage) ||
        play.pivotDecisionId!=null && !validEvent(play.pivotDecisionId) ||
        !play.actors || typeof play.actors !== 'object' || Array.isArray(play.actors)) throw new Error('V5 剧本检查点损坏');
    sides.add(play.side); ids.add(play.id);
    const actors = Object.values(play.actors);
    const roles=actorsFor[play.kind];
    if (actors.length!==roles.length || !roles.every(key=>Object.hasOwn(play.actors,key)) ||
        play.attack!==roles.includes('carrier') || play.untilTick-play.startTick!==(play.kind==='pressTrap'?15:25) ||
        !Number.isFinite(play.startX) || play.startX<0 || play.startX>105 || ![-1,1].includes(play.flank) ||
        !integer(play.restart) || play.restart<0 || play.restart>state.restartSerial) throw new Error('V5 剧本参与者或运行阶段无效');
    if (play.attack) {
      if (!onPitch(play.runnerStart)) throw new Error('V5 剧本跑动起点无效');
      const {carrier,pivot,runner}=play.actors;
      const expected=play.stage===1?[carrier,pivot??runner]:[pivot,runner];
      if (!Array.isArray(play.nextPass) || play.nextPass.length!==2 || !expected.every((key,i)=>key&&key===play.nextPass[i])) throw new Error('V5 剧本传球链无效');
    } else if (play.stage!==1 || play.nextPass!==null) throw new Error('V5 防守剧本阶段无效');
    if (play.watchedRunner!=null && (play.kind!=='shiftHandoff' || players.get(play.watchedRunner)?.side!==1-play.side) ||
        play.handoffTick!=null && (!play.watchedRunner || !integer(play.handoffTick) || play.handoffTick<=play.startTick ||
          play.handoffTick>state.tick || play.handoffTick>=play.untilTick)) throw new Error('V5 远点盯人交接记录损坏');
    for (const key of actors) {
      if (players.get(key)?.side !== play.side || participants.has(key)) throw new Error('V5 剧本占用冲突');
      participants.add(key);
    }
  }
  for (const [key,tick] of Object.entries(b.cooldown)) {
    if (!players.has(key) || !integer(tick) || tick < 0 || tick>state.tick+10) throw new Error('V5 剧本冷却无效');
  }
  for (const p of state.players) {
    if (p.task && (typeof p.task.type !== 'string' || !onPitch(p.task.target))) throw new Error('V5 球员任务损坏');
    const run=p.task?.anticipation;
    if (run && (p.task.type!=='support' || !validEvent(run.flightId) || players.get(run.receiver)?.side!==p.side ||
        run.receiver===p.key || !integer(run.restart) || run.restart<0 || run.restart>state.restartSerial ||
        !validTime(run.at) || !Number.isFinite(run.endsAt) || run.endsAt<=run.at || !onPitch(run.target))) {
      throw new Error('V5 提前接应记录损坏');
    }
    if (p.control && (!onPitch(p.control.target) || !Number.isFinite(p.control.until))) throw new Error('V5 接球记忆损坏');
  }
  if (!state.random || !['decision','execution','availability','competition','contact'].every(k => Object.hasOwn(state.random,k))) {
    throw new Error('V5 随机域缺失');
  }
  let last=0;
  for (const event of events) {
    if (!integer(event?.id) || event.id<=last || event.id>=state.nextEventId || !Number.isFinite(event.time)) throw new Error('V5 事件游标损坏');
    last=event.id;
  }
}
