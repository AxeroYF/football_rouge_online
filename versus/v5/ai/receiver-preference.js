import model from '../tactics/weights/receivers.json' with {type:'json'};
import {clamp} from '../../v4/world.js';

const names=['distance20','forward20','ownThirdForward20','finalThirdForward20','lateral20','receiverSpace8','laneSpace4','keeper'];
if (model.format!=='yffm-v5-receivers-1' || names.some((name,i)=>model.featureNames[i]!==name) ||
    model.weights.length!==names.length || !model.weights.every(Number.isFinite)) throw new Error('V5 接球偏好表无效');

// Use the actual release geometry for every candidate, including runners.
// The fitter sees the same instant, without future reception or pass outcome.
export function receiverPreference(carrier, receiver, defenders, range, direction, originX) {
  const dx=receiver.x-carrier.x, dy=receiver.y-carrier.y;
  let space=12,lane=4;
  for (const p of defenders) {
    space=Math.min(space,Math.hypot(receiver.x-p.x,receiver.y-p.y));
    const fraction=((p.x-carrier.x)*dx+(p.y-carrier.y)*dy)/(range*range);
    if (fraction>0 && fraction<1) lane=Math.min(lane,Math.hypot(carrier.x+fraction*dx-p.x,carrier.y+fraction*dy-p.y));
  }
  const forward=dx*direction/20,w=model.weights;
  return w[0]*range/20 + w[1]*forward + (originX<35?w[2]*forward:0) + (originX>=70?w[3]*forward:0)
    + w[4]*Math.abs(dy)/20 + w[5]*space/8 + w[6]*lane/4 + (receiver.role==='GK'?w[7]:0);
}

// Compare ground outlets only. Keep the winning outlet's original score as
// the anchor so a short-pass preference does not suppress a genuine shot.
export function rankGroundOutlets(candidates) {
  let best=null;
  for (const c of candidates) if (Number.isFinite(c.receiverPreference) && (!best || c.utility>best.utility)) best=c;
  if (!best) return;
  const originalPeak=best.utility;
  let adjustedPeak=originalPeak;
  for (const c of candidates) if (Number.isFinite(c.receiverPreference)) {
    const adjustment=clamp((c.receiverPreference-best.receiverPreference)*.30,-.75,.75);
    c.utility+=adjustment;
    c.spatial.receiverAdjustment=adjustment;
    adjustedPeak=Math.max(adjustedPeak,c.utility);
  }
  const uplift=adjustedPeak-originalPeak;
  if (uplift>0) for (const c of candidates) if (Number.isFinite(c.receiverPreference)) {
    c.utility-=uplift;
    c.spatial.receiverAdjustment-=uplift;
  }
}
