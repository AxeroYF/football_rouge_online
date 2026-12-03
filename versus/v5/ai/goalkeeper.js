import {clamp, distance, localPoint} from '../../v4/world.js';
import {dutyFor} from '../../v4/execution.js';
import {sweeperIntervention} from '../../v4/goalkeeper.js';

export function keeperTask(ctx, keeper) {
  const {state, side, own, opponents, carrier, ball, weights} = ctx;
  const flight = state.ball.flight;
  const duty = dutyFor(state, keeper);
  if (keeper.penaltyDive && state.time<keeper.penaltyDive.until) {
    return {type:'keeper',target:localPoint({x:keeper.x,y:34+keeper.penaltyDive.sign*3},side,state),
      reason:'点球出脚前已经选定扑救方向',partners:[]};
  }
  const ownCarrier=carrier?.side===side && carrier.role!=='GK';
  const contested=ownCarrier && ball.x<10 && Math.abs(ball.y-34)>7 && opponents.some(p=>distance(p,carrier)<6);
  const distributor=duty==='ballPlayingGoalkeeper';
  if (ownCarrier && !contested && ball.x<(distributor?45:28)) {
    const x=distributor?clamp(ball.x-13,7,14):clamp(ball.x*.2,3.8,5.5);
    const flank=ball.y===34?(localPoint(keeper,side,state).y<34?-1:1):Math.sign(ball.y-34);
    const y=34+flank*clamp(Math.abs(ball.y-34)*.45+4.5,5,distributor?15:7);
    return {type:'keeper',target:{x,y},reason:'在持球中卫的斜后方形成安全回传角度',partners:[carrier.key]};
  }
  if (duty === 'sweeperKeeper') {
    const sweep = sweeperIntervention(state, keeper, own.filter(p => p.role === 'CB'), opponents, carrier, weights.tactics, null);
    if (sweep) return {type:'keeper', target:localPoint(sweep.target, side, state), reason:'比较门将、中卫与对手到球时间，保护身后空间', partners:[]};
  }
  let x = clamp(1 + ball.x * .07, 1.3, duty === 'sweeperKeeper' ? 11 : 6);
  const toNear = Math.hypot(ball.x, ball.y - 30.34), toFar = Math.hypot(ball.x, ball.y - 37.66);
  const goalY = (toNear * 37.66 + toFar * 30.34) / (toNear + toFar);
  let y = clamp(goalY + (ball.y - goalY) * clamp(x / Math.max(ball.x, 1), 0, 1), 27, 41);
  let reason = '沿球门张角的平分线保护近柱与远柱';
  if ((contested || carrier && !ownCarrier || flight?.intent==='cross' && flight.side!==side) &&
      !flight?.restartType && ball.x<16 && Math.abs(ball.y-34)>12) {
    x=Math.min(x,clamp(ball.x*3.66/Math.abs(ball.y-34),.65,x));
    y=clamp(34+(ball.y-34)*x/Math.max(x,ball.x),28,40);
    reason='底线附近有对手威胁，留在近柱射门线上';
  }
  if (flight?.side !== side && flight?.kind === 'shot' && state.time - flight.startedAt >= .08 + (100 - keeper.attributes.reflexes) * .0015) {
    const vx = state.ball.vx * ctx.direction, vy = state.ball.vy * ctx.direction;
    if (vx < -.01) {
      const arrival = (x - ball.x) / vx;
      if (arrival >= 0) y = clamp(ball.y + vy * arrival, 28, 40);
      reason = '按可见射门球路与反应时间移动';
    }
  } else if (flight?.intent === 'cross' && flight.side !== side) {
    const landing = localPoint(flight.receivePoint ?? flight.target, side, state);
    if (landing.x < 18) {
      const headerY = 34 + (landing.y - 34) * clamp(x / Math.max(landing.x, 1), 0, 1);
      y += clamp(headerY - y, -2.2, 2.2);
      reason = '兼顾近柱与传中后第一处可争顶落点';
    }
  }
  return {type:'keeper', target:{x, y}, reason, partners:[]};
}
