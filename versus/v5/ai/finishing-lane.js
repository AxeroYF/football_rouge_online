import {clamp} from '../../v4/world.js';

// A free receiving cell can still leave an outfielder in the shooting lane.
// Use both the visible goal angle and the clearance past those outfielders.
export function finishingLane(opponents,dir,x,y,lead=0) {
  const gx=dir===1?105:0,dx=gx-x,dy=34-y;
  const length2=dx*dx+dy*dy;
  if (length2>22**2 || length2<1) return 0;
  let clearance=3;
  for(const q of opponents) {
    if(q.role==='GK') continue;
    const px=q.x+q.vx*lead,py=q.y+q.vy*lead;
    const t=((px-x)*dx+(py-y)*dy)/length2;
    if(t<=0 || t>=1) continue;
    clearance=Math.min(clearance,Math.hypot(px-x-t*dx,py-y-t*dy));
  }
  const angle=Math.atan2(7.32*Math.abs(dx),length2-3.66**2);
  return clamp((angle-.25)/.3,0,1)*clamp((clearance-.6)/2,0,1);
}
