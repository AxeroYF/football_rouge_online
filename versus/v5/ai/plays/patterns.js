import {clamp, distance, localPoint} from '../../../v4/world.js';
import {dutyFor} from '../../../v4/execution.js';
import {counterPressActive,pressingTrigger} from '../phase-machine.js';
import receiverModel from '../../tactics/weights/receivers.json' with {type:'json'};

export const PLAY_LABELS = Object.freeze({
  overlap:'边路套插', pinAndPop:'中锋回撤与斜插', thirdMan:'第三人前插', weakSide:'弱侧出口与三角接应',
  shiftHandoff:'防线横移与远点交接', pressTrap:'逼抢与身后保护',
});

function nearest(players, point, eligible) {
  let chosen = null, best = Infinity;
  for (const p of players) {
    if (!eligible(p)) continue;
    const gap = distance(p, point);
    if (gap < best) {best = gap; chosen = p;}
  }
  return chosen;
}

// The lock table is owned by the director. Patterns propose real active
// participants and never change possession, velocity or the ball's path.
export function attackingPattern(ctx) {
  const {state, own, opponents, side, carrier, ball, weights} = ctx;
  if (!carrier || carrier.side !== side || carrier.role === 'GK') return null;
  const local = p => localPoint(p, side, state);
  const wide = Math.abs(ball.y - 34) > 14;
  const forward = nearest(own, carrier, p => p !== carrier && p.role === 'ST');
  const nearestMarker = nearest(opponents, carrier, () => true);
  if (wide && ball.x > 34 && weights.tactics.overlap && ['LW','RW','CM'].includes(carrier.role)) {
    const back = nearest(own, carrier, p => ['LB','RB'].includes(p.role) && p.fitness > 35 &&
      (p.anchor.y - 34) * (ball.y - 34) > 0 && dutyFor(state, p) !== 'holdingFullback');
    if (back && distance(back, carrier) < 38) return {
      kind:'overlap', actors:{carrier:carrier.key, runner:back.key}, attack:true,
      inside:dutyFor(state, back) === 'invertedFullback' || Math.abs(ball.y - 34) > 27,
    };
  }
  if (wide && ball.x > 53 && nearestMarker && distance(nearestMarker, carrier) < 11) {
    const outlet = nearest(own, {x:carrier.x, y:68-carrier.y}, p => p !== carrier &&
      ['LW','RW','CM'].includes(p.role) && (local(p).y-34)*(ball.y-34) < 0);
    const pivot = nearest(own, carrier, p => p !== carrier && p !== outlet && ['CM','DM','LB','RB'].includes(p.role));
    if (outlet && pivot) return {kind:'weakSide', attack:true, actors:{carrier:carrier.key, pivot:pivot.key, runner:outlet.key}};
  }
  if (!forward || ball.x < 35 || ball.x > 86 || wide) return null;
  const runner = nearest(own, forward, p => p !== carrier && ['CM','LW','RW'].includes(p.role) && p.fitness > 30);
  if (!runner) return null;
  const marker = nearest(opponents, forward, p => p.role !== 'GK');
  if (marker && distance(marker, forward) < 6) {
    return {kind:'pinAndPop', attack:true, actors:{carrier:carrier.key, pivot:forward.key, runner:runner.key}};
  }
  if (['DM','CM'].includes(carrier.role) && distance(carrier, forward) <= 30 && distance(runner, forward) < 23) {
    return {kind:'thirdMan', attack:true, actors:{carrier:carrier.key, pivot:forward.key, runner:runner.key}};
  }
  return null;
}

export function defendingPattern(ctx) {
  const {state, own, carrier, side, ball, phase} = ctx;
  if (!carrier || carrier.side === side) return null;
  const wide = Math.abs(ball.y - 34) > 13;
  if ((phase === 'HIGH_PRESS' || counterPressActive(state,side)) && pressingTrigger(state,side,ctx.weights.tactics,ball)) {
    const backPass = state.lastPass?.to === carrier.key && state.lastPass.backward && state.time - state.lastPass.at < 4;
    if (!wide && !backPass) return null;
    const lead = nearest(own, carrier, p => p.role !== 'GK' && p.role !== 'CB');
    const screen = nearest(own, carrier, p => p !== lead && p.role !== 'GK' && p.role !== 'CB');
    const cover = nearest(own, carrier, p => p !== lead && p !== screen && ['DM','CM','LB','RB'].includes(p.role));
    if (lead && screen && cover && distance(lead, carrier) <= 20) return {
      kind:'pressTrap', attack:false, actors:{lead:lead.key, screen:screen.key, cover:cover.key},
    };
  }
  if (!wide || ball.x > 45) return null;
  const near = nearest(own, carrier, p => ['RB','LB'].includes(p.role));
  const central = nearest(own, carrier, p => p.role === 'CB');
  const far = nearest(own, {x:carrier.x, y:68-carrier.y}, p => p !== near && ['RB','LB'].includes(p.role));
  if (near && central && far) return {kind:'shiftHandoff', attack:false, actors:{near:near.key, central:central.key, far:far.key}};
  return null;
}

export function updateFarPostMark(play,ctx) {
  if (play.kind!=='shiftHandoff') return false;
  const {state,side,opponents,carrier,ball}=ctx;
  const at=p=>localPoint(p,side,state);
  let runner=opponents.find(p=>p.key===play.watchedRunner);
  if (!runner) {
    delete play.watchedRunner;delete play.handoffTick;
    if (ball.x>31) return false;
    let best=Infinity;
    for (const candidate of opponents) {
      if (candidate===carrier || candidate.role==='GK') continue;
      const q=at(candidate),weak=(q.y-34)*play.flank;
      if (q.x>28 || weak>-2 || weak< -21) continue;
      const distanceToPost=Math.hypot(q.x-5,q.y-(34-play.flank*4));
      if(distanceToPost<best){best=distanceToPost;runner=candidate;}
    }
    if (runner) play.watchedRunner=runner.key;
    return false;
  }
  if (play.handoffTick!=null || state.tick<=play.startTick || (at(runner).y-34)*play.flank<-.5) return false;
  const central=ctx.own.find(p=>p.key===play.actors.central),far=ctx.own.find(p=>p.key===play.actors.far);
  if (!central || !far || distance(central,runner)>5.5 || distance(central,runner)>distance(far,runner)+.8) return false;
  play.handoffTick=state.tick;
  return true;
}

export function playAssignment(play, p, ctx) {
  const {ball} = ctx;
  const {actors, kind} = play;
  const flank = play.flank;
  const reason = PLAY_LABELS[kind];
  let type, x, y;
  const marker=play.handoffTick!=null?actors.central:actors.far;
  if (kind==='shiftHandoff' && play.watchedRunner && p.key===marker) {
    const runner=ctx.opponents.find(q=>q.key===play.watchedRunner);
    if (runner) {
      const at=localPoint(runner,ctx.side,ctx.state);
      return {type:'mark',target:{x:Math.max(.7,at.x-1.3),y:at.y+(34-at.y)*.12},playId:play.id,
        targetPlayer:runner.key,reason:play.handoffTick!=null?'中卫接过内切跑动者，边后卫补回远柱':'远端边后卫站在弱侧接应者与球门之间',
        partners:[...Object.values(actors).filter(k=>k!==p.key),runner.key]};
    }
  }
  if (kind === 'overlap' && p.key === actors.runner) {
    const run=receiverModel.runs[play.inside?'underlap':'overlap'];
    type = 'overlap'; x = Math.max(ball.x+3,play.runnerStart.x+run.forwardMetres); y = play.inside ? 34 + flank * 13 : 34 + flank * 29;
  } else if (kind === 'weakSide' && p.key === actors.runner) {
    type = 'width'; x = ball.x + 3; y = 34 - flank * 25;
  } else if (kind === 'weakSide' && p.key === actors.pivot) {
    type = 'support'; x = ball.x - 8; y = ball.y - flank * 10;
  } else if (['pinAndPop','thirdMan'].includes(kind) && p.key === actors.pivot) {
    type = 'support'; x = ball.x + 8; y = 34 + flank * 4;
  } else if (['pinAndPop','thirdMan'].includes(kind) && p.key === actors.runner) {
    const run=receiverModel.runs[kind==='pinAndPop'?'behind':'run_ahead_of_the_ball'];
    type = 'run'; x = Math.max(ball.x+5,play.runnerStart.x+run.forwardMetres); y = 34 - flank * 9;
  } else if (kind === 'pressTrap' && p.key === actors.lead) {
    const screen=ctx.weights.tactics.pressAssignment==='screen';
    type = screen?'screen':'press'; x = ball.x-(screen?3:0); y = ball.y;
  } else if (kind === 'pressTrap' && p.key === actors.screen) {
    type = 'screen'; x = ball.x + 3; y = ball.y - flank * 4;
  } else if (kind === 'pressTrap' && p.key === actors.cover) {
    type = 'pressCover'; x = ball.x - 7; y = ball.y - flank * 6;
  } else if (kind === 'shiftHandoff' && p.key === actors.near) {
    type = 'press'; x = Math.max(2, ball.x - 1.1); y = ball.y - flank * 1.3;
  } else if (kind === 'shiftHandoff' && p.key === actors.central) {
    type = 'mark'; x = clamp(ball.x - 5, 3, 18); y = 34 + flank * 6;
  } else if (kind === 'shiftHandoff' && p.key === actors.far) {
    type = 'mark'; x = clamp(ball.x - 8, 3, 18); y = 34 - flank * 4;
  } else return null;
  return {type, target:{x, y}, reason, playId:play.id, partners:Object.values(actors).filter(k => k !== p.key)};
}
