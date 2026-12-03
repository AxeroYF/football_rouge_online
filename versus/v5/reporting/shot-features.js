import {estimateShotXg as patch35Xg} from '../../v4-stream/shot-xg.js';

// All values are available before the kick. The baseline is the public
// Patch 35 estimator on exactly the same opportunity, without a cached score.
export const FEATURE_NAMES = Object.freeze(['intercept','patch35LogOdds','header','directFreeKick','quickFinish','distanceBeyond18']);

export function shotFeatures(event) {
  if (event.type !== 'shot' || ![0,1].includes(event.side) || !Number.isFinite(event.position?.x) || !Number.isFinite(event.position?.y)) return null;
  const context={...event.shotContext,modelRevision:32,keeperInReach:Boolean(event.shotContext?.keeperInReach),
    defenderInReach:Boolean(event.shotContext?.defenderInReach)};
  delete context.xg;
  const reference=patch35Xg(event.shotContext?{...event,shotContext:context}:event);
  if (!Number.isFinite(reference)) return null;
  const p=Math.max(.0001,Math.min(.9999,reference));
  const direction=event.clock?.attackDirections?.[event.side] ?? (event.side===0?1:-1);
  const metres=Math.hypot(direction===1?105-event.position.x:event.position.x,event.position.y-34);
  const header=event.bodyPart==='head' || Boolean(event.text?.includes('头球'));
  const freeKick=event.restartType==='directFreeKick';
  const features=[1,Math.log(p/(1-p)),Number(header),Number(freeKick),
    event.opportunity?.factors?.quickFinish??0,Math.max(0,Math.min(2,(metres-18)/10))];
  return {reference,features,kind:event.restartType==='penalty'?'penalty':header?'header':freeKick?'directFreeKick':event.firstTime?'firstTime':'openPlay'};
}
