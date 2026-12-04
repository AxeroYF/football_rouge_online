import {clamp} from '../../v4/world.js';

// A good shooting angle is useful only if the incoming ground pass can
// reach it. Project each defender to the time the pass crosses their path.
export function serviceClearance(opponents,from,x,y) {
  const dx=x-from.x,dy=y-from.y,squared=dx*dx+dy*dy;
  if(squared<1) return 0;
  const seconds=Math.sqrt(squared)/15;
  let space=2.5;
  for(const p of opponents) {
    const u=((p.x-from.x)*dx+(p.y-from.y)*dy)/squared;
    if(u<=0 || u>=1) continue;
    const t=Math.min(.5,u*seconds);
    space=Math.min(space,Math.hypot(p.x+p.vx*t-from.x-u*dx,p.y+p.vy*t-from.y-u*dy));
  }
  return clamp((space-.7)/1.8,0,1);
}

// A free receiving cell can still leave an outfielder in the shooting lane.
// Use both the visible goal angle and the clearance past those outfielders.
export function finishingLane(opponents,dir,x,y,lead=0,aimY=34) {
  const gx=dir===1?105:0,dx=gx-x,dy=aimY-y;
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
  const angle=Math.atan2(7.32*Math.abs(dx),dx*dx+(34-y)**2-3.66**2);
  return clamp((angle-.25)/.3,0,1)*clamp((clearance-.6)/2,0,1);
}

// At the receiving end a marker can close from beside or behind the runner.
// The projection onto the shot line alone ignores those players.
export function shadowReceivingLane(opponents,dir,x,y,lead) {
  const dx=(dir===1?105:0)-x,range=Math.hypot(dx,34-y);
  if(range>22 || range<1) return 0;
  let space=4,keeper;
  for(const q of opponents) {
    if(q.role==='GK') keeper=q;
    const dx=q.x+q.vx*lead-x,dy=q.y+q.vy*lead-y;
    if(Math.abs(dx)<space && Math.abs(dy)<space) space=Math.min(space,Math.hypot(dx,dy));
  }
  let opening=0;
  for(const aimY of [31.6,36.4]) {
    const lane=finishingLane(opponents,dir,x,y,lead,aimY);
    const dy=aimY-y,kx=keeper?keeper.x+keeper.vx*Math.min(.35,lead)-x:0;
    const ky=keeper?keeper.y+keeper.vy*Math.min(.35,lead)-y:0;
    const u=clamp((kx*dx+ky*dy)/(dx*dx+dy*dy || 1),0,1);
    const gap=keeper?Math.hypot(kx-u*dx,ky-u*dy):4;
    opening=Math.max(opening,lane*(.55+.75*clamp((gap-.65)/2.1,0,1)));
  }
  return opening*clamp((space-.6)/2.5,0,1)*(1+.9*clamp((18-range)/8,0,1));
}
