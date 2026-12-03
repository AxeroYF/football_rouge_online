import {clamp, direction, localPoint, worldPoint} from '../../v4/world.js';
import {cellAt} from '../spatial/grid.js';

// A marker on the ball carrier's shoulder is different from a defender in
// the running lane. Compare short reachable paths before committing a touch.
export function carryPath(state, carrier, defenders, field) {
  const side = carrier.side, dir = direction(side,state), at = localPoint(carrier,side,state);
  const center = 34-at.y;
  const inside = center >= 0 ? 1 : -1;
  const step = at.x > 90 ? 4 : 7.5;
  const overlap=state.brain.plays.find(p=>p.kind==='overlap' && p.actors.carrier===carrier.key);
  let best = null;
  for (const dy of [clamp(center*.15,-2.5,2.5),inside*4.8,-inside*4.8]) {
    const point = {x:clamp(at.x+step,1,102), y:clamp(at.y+dy,2,66)};
    if (at.x > 96 && Math.abs(center) > 7) point.x = at.x-1.5;
    const target = worldPoint(point,side,state);
    const dx = target.x-carrier.x, wy = target.y-carrier.y;
    const length = Math.max(.01,Math.hypot(dx,wy));
    let laneSpace = 12;
    for (const q of defenders) {
      const rx=q.x-carrier.x, ry=q.y-carrier.y, along=(rx*dx+ry*wy)/length;
      if (along < -.25 || along > length+3) continue;
      const nearest = clamp(along/length,0,1);
      const gap = Math.hypot(rx-dx*nearest,ry-wy*nearest);
      laneSpace = Math.min(laneSpace,gap+.17*Math.max(0,along));
    }
    const cell=cellAt(target.x,target.y);
    const progress = dx*dir;
    const lateralGain=Math.abs(center)-Math.abs(point.y-34);
    const separation=overlap ? (overlap.inside?-1:1)*lateralGain*.16 : 0;
    const value = Math.min(laneSpace,8)*.26 + field.threat[side][cell]*1.5 + progress*.06
      - Math.abs(dy)*.045 + lateralGain*.045 + separation;
    if (!best || value > best.value) best={target, laneSpace, value};
  }
  return best;
}
