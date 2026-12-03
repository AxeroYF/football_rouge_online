import {PHASES} from '../ai/phase-machine.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';
import {STEP} from '../../v4/world.js';

export const CHECKPOINT_FORMAT = 'yffm-v5-checkpoint-1';
const integer = Number.isSafeInteger;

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
  const sides = new Set(), ids = new Set(), participants = new Set();
  for (const play of b.plays) {
    if (!play || !Object.hasOwn(PLAY_LABELS,play.kind) || ![0,1].includes(play.side) || sides.has(play.side) ||
        !integer(play.id) || play.id < 1 || play.id > b.playSerial || ids.has(play.id) || typeof play.attack !== 'boolean' ||
        !integer(play.startTick) || play.startTick < 0 || play.startTick > state.tick ||
        !integer(play.untilTick) || play.untilTick <= play.startTick || ![1,2].includes(play.stage) ||
        !play.actors || typeof play.actors !== 'object' || Array.isArray(play.actors)) throw new Error('V5 剧本检查点损坏');
    sides.add(play.side); ids.add(play.id);
    const actors = Object.values(play.actors);
    if (actors.length < 2 || actors.length > 3) throw new Error('V5 剧本参与者数量无效');
    for (const key of actors) {
      if (players.get(key)?.side !== play.side || participants.has(key)) throw new Error('V5 剧本占用冲突');
      participants.add(key);
    }
  }
  for (const [key,tick] of Object.entries(b.cooldown)) {
    if (!players.has(key) || !integer(tick) || tick < 0) throw new Error('V5 剧本冷却无效');
  }
  for (const p of state.players) {
    if (p.task && (typeof p.task.type !== 'string' || !Number.isFinite(p.task.target?.x) ||
      !Number.isFinite(p.task.target?.y))) throw new Error('V5 球员任务损坏');
  }
  if (!state.random || !['decision','execution','availability','competition','contact'].every(k => Object.hasOwn(state.random,k))) {
    throw new Error('V5 随机域缺失');
  }
}
