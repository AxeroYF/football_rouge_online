import {STEP, distance, playerByKey, round, snapshot as replaySnapshot} from '../../v4/world.js';
export {STEP, FIELD, matchAbility, clamp, distance, round, physicalSide, direction, localPoint,
  worldPoint, coordinates, scoringSideAt, playerByKey, seedState, random, sweptContact, clockSnapshot} from '../../v4/world.js';
export const VERSION = '5.0.0-prototype.2';

export function snapshot(state) {
  const frame = replaySnapshot(state);
  frame.tacticalPhase = [...state.brain.phases];
  frame.activePlays = structuredClone(state.brain.plays);
  frame.spatialSummary = state.brain.summary ? {...state.brain.summary} : null;
  return frame;
}

export function assertWorld(state) {
  if (state.version !== VERSION || !Number.isInteger(state.tick) || state.tick < 0 || state.time !== round(state.tick*STEP)) throw new Error('V5 时间或版本损坏');
  const rosterSize=state.input.teams.reduce((n,t)=>n+t.players.length+(t.bench?.length??0),0);
  if (state.players.length !== rosterSize || new Set(state.players.map(p=>p.key)).size !== rosterSize) throw new Error('V5 球员实例必须唯一且与名单一致');
  if (!['playing','restart','halftime','shootout','finished'].includes(state.phase)) throw new Error('V5 比赛阶段损坏');
  if(!Array.isArray(state.activePlans)||state.activePlans.length!==2||state.activePlans.some(p=>!['normal','leading','trailing'].includes(p)))throw new Error('V5 战术预案状态损坏');
  if(state.progress&&(![0,1].includes(state.progress.side)||![state.progress.at,state.progress.maxX,state.progress.restartSerial].every(Number.isFinite)||state.progress.at>state.time||state.progress.maxX<0||state.progress.maxX>105))throw new Error('V5 推进记忆损坏');
  const c=state.clock;
  const periods=c?.periodLengths?.length??0;
  if(!c||!['full','clip'].includes(c.mode)||!Number.isInteger(c.period)||c.period<1||c.period>periods||!['lost','added','played','dead','announced','lostByCause'].every(key=>Array.isArray(c[key])&&c[key].length===Math.max(2,periods))||
    ![c.elapsed,c.halfLength,c.intervalLength,c.intervalRemaining,...c.lost,...c.added,...c.played,...c.dead].every(n=>Number.isFinite(n)&&n>=0)||
    !c.announced.every(n=>n===null||Number.isFinite(n)&&n>=0)||!Array.isArray(c.completed)||typeof c.extendingPenalty!=='boolean'||
    c.mode!==state.input.format||c.halfLength!==(c.mode==='full'?state.input.duration/2:state.input.duration)||
    c.intervalRemaining>c.intervalLength||state.phase==='halftime'&&(c.mode!=='full'||c.period===periods)||
    !c.periodLengths.every(n=>Number.isFinite(n)&&n>0))throw new Error('V5 半场时钟损坏');
  for (const p of state.players) {
    if (![p.x,p.y,p.vx,p.vy,p.facing,p.fitness].every(Number.isFinite) || p.x<0 || p.x>105 || p.y<0 || p.y>68 || p.fitness<0 || p.fitness>100) throw new Error('V5 球员空间状态损坏');
  }
  const shootout=state.shootout;
  if(shootout){
    const pair=v=>Array.isArray(v)&&v.length===2;
    if(typeof shootout.active!=='boolean'||![0,1].includes(shootout.turn)||![0,105].includes(shootout.goalX)||!Number.isFinite(shootout.nextAt)||
      !pair(shootout.eligible)||shootout.eligible.some((keys,side)=>!Array.isArray(keys)||keys.length===0||new Set(keys).size!==keys.length||keys.some(key=>{const p=playerByKey(state,key);return !p?.active||p.side!==side;}))||
      shootout.eligible[0].length!==shootout.eligible[1].length||!pair(shootout.score)||!pair(shootout.taken)||
      [...shootout.score,...shootout.taken].some(n=>!Number.isSafeInteger(n)||n<0)||shootout.score.some((n,i)=>n>shootout.taken[i])||Math.abs(shootout.taken[0]-shootout.taken[1])>1||
      !Array.isArray(shootout.kicks)||shootout.kicks.length!==shootout.taken[0]+shootout.taken[1]||
      (shootout.active?shootout.winner!==null:![0,1].includes(shootout.winner)))throw new Error('V5 点球大战状态损坏');
    const kick=shootout.current;
    if(kick&&(kick.side!==shootout.turn||kick.kicker!==shootout.eligible[kick.side][shootout.taken[kick.side]%shootout.eligible[kick.side].length]||playerByKey(state,kick.keeper)?.side!==1-kick.side))throw new Error('V5 点球主罚状态损坏');
  }else if(state.phase==='shootout')throw new Error('V5 点球大战状态缺失');
  const b = state.ball;
  if (![b.x,b.y,b.vx,b.vy,b.z].every(Number.isFinite) || b.x<0 || b.x>105 || b.y<0 || b.y>68) throw new Error('V5 球状态损坏');
  if(b.z<0||b.z>100||b.airborne&&!Number.isFinite(b.vz))throw new Error('V5 球高度状态损坏');
  if (!['held','flight','loose','dead'].includes(b.mode)) throw new Error('V5 球阶段损坏');
  const holder = playerByKey(state,b.holder);
  if (b.mode==='held' ? !holder || distance(holder,b)>1e-5 : b.holder!==null) throw new Error('V5 持球归属损坏');
  if (b.mode==='flight' && (!b.flight || !['pass','shot'].includes(b.flight.kind))) throw new Error('V5 球路缺失');
  if (!Array.isArray(state.coordination)||state.coordination.length!==2||!Number.isSafeInteger(state.transitionSerial)||!Number.isSafeInteger(state.contestSerial)) throw new Error('V5 协同状态损坏');
  if(!state.rules||!Object.hasOwn(state.rules,'offside')||!Object.hasOwn(state.rules,'restartTouch'))throw new Error('V5 规则状态损坏');
  const offside=state.rules.offside,rt=state.rules.restartTouch;
  if(offside&&(![0,1].includes(offside.side)||![offside.at,offside.line,offside.ballX,offside.secondLastX].every(Number.isFinite)||!Array.isArray(offside.candidates)||offside.candidates.some(key=>playerByKey(state,key)?.side!==offside.side)))throw new Error('V5 越位状态损坏');
  const restartTypes=['kickoff','throwIn','goalKick','corner','directFreeKick','indirectFreeKick','penalty'];
  if(rt&&(!restartTypes.includes(rt.type)||playerByKey(state,rt.kicker)?.side!==rt.side))throw new Error('V5 定位球触球状态损坏');
  if(state.phase==='restart'&&(!state.restart||!restartTypes.includes(state.restart.type)||![0,1].includes(state.restart.side)||![state.restart.until,state.restart.spot?.x,state.restart.spot?.y].every(Number.isFinite)))throw new Error('V5 定位球状态损坏');
  for(const p of state.players)if(typeof p.active!=='boolean'||!Number.isInteger(p.yellowCards)||p.yellowCards<0||p.yellowCards>1000)throw new Error('V5 纪律状态损坏');
  if (state.transition && (![0,1].includes(state.transition.from)||state.transition.to!==1-state.transition.from||!Number.isFinite(state.transition.until)||state.transition.until<=state.transition.at)) throw new Error('V5 转换状态损坏');
  for(const p of state.players) if(!Number.isFinite(p.nextTouch)||!Number.isFinite(p.nextDecision)||!Number.isFinite(p.nextTackle))throw new Error('V5 行动冷却损坏');
  for (const stream of Object.values(state.random)) if (!Number.isInteger(stream.value)||stream.value<0||stream.value>0xffffffff||!Number.isSafeInteger(stream.draws)||stream.draws<0) throw new Error('V5 随机状态损坏');
  return true;
}
