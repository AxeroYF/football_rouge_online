import {clamp,distance} from '../../v4/world.js';
import {finishingLane,serviceClearance} from './finishing-lane.js';

// Nominate the most promising legal target before checking the passing lane.
// An open first option never triggers a special movement or passing bonus.
export function screenedFirst(carrier,own,opponents,dir,line,preferred) {
  const gx=dir===1?105:0;
  if(!carrier || carrier.role==='GK' || Math.abs(gx-carrier.x)>35) return null;
  let first=null,best=-Infinity;
  for(const p of own) {
    if(p.key===carrier.key || p.role==='GK' || Math.abs(gx-p.x)>29 || (dir===1?p.x:105-p.x)>line) continue;
    const range=distance(carrier,p);
    if(range<2 || range>35) continue;
    const value=(p.key===preferred?60:0)-Math.hypot(gx-p.x,34-p.y)-.18*range;
    if(value>best) {first=p;best=value;}
  }
  return first && serviceClearance(opponents,carrier,first.x,first.y)<.28?first:null;
}

// Find a reachable second angle while the primary receiver occupies the
// marker. A short lateral step can expose the far side of the same screen.
export function secondOutlet(ctx,play) {
  const {carrier,own,opponents,direction:dir,onside}=ctx;
  if(carrier?.side!==ctx.side || ctx.owner!==ctx.side || ctx.state.phase!=='playing' || ctx.state.shootout) return null;
  const first=screenedFirst(carrier,own,opponents,dir,onside,play?.nextPass?.[0]===carrier.key?play.nextPass[1]:null);
  if(!first) return null;
  const gx=dir===1?105:0,fx=first.x-carrier.x,fy=first.y-carrier.y,firstRange=Math.hypot(fx,fy);
  let best=null,bestValue=0;
  for(const p of own) {
    if(p===carrier || p===first || ['GK','CB','DM'].includes(p.role) || distance(p,carrier)>32 ||
        Object.values(play?.actors??{}).includes(p.key)) continue;
    for(const [advance,across] of [[0,0],[2,0],[2,3],[2,-3],[0,4],[0,-4]]) {
      const x=dir===1?Math.min(p.x+advance,onside-.5):Math.max(p.x-advance,105-onside+.5);
      const y=p.y+across,gap=Math.hypot(x-p.x,y-p.y),range=Math.hypot(x-carrier.x,y-carrier.y);
      if(x<1 || x>104 || y<2 || y>66 || gap>5 || range<4 || range>32 || Math.hypot(x-gx,y-34)>26) continue;
      const separation=Math.abs((x-carrier.x)*fy-(y-carrier.y)*fx)/firstRange;
      if(separation<2.5 || Math.hypot(x-first.x,y-first.y)<4) continue;
      const lane=serviceClearance(opponents,carrier,x,y);
      if(lane<.45) continue;
      const space=Math.min(...opponents.map(q=>Math.hypot(q.x+q.vx*.35-x,q.y+q.vy*.35-y)));
      const shot=finishingLane(opponents,dir,x,y,.35);
      const quality=lane*clamp((space-.8)/3,0,1)*(.35+shot+.55*clamp((23-Math.hypot(gx-x,y-34))/14,0,1));
      const value=quality-.065*gap-.012*range;
      if(value>bestValue) {bestValue=value;best={player:p,target:{x,y},first:first.key,quality};}
    }
  }
  return best;
}
