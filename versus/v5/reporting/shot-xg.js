import model from './shot-model.json' with {type:'json'};
import {FEATURE_NAMES,shotFeatures} from './shot-features.js';

export const MODEL_REVISION=model.modelRevision;
if (model.weights.length!==FEATURE_NAMES.length || !FEATURE_NAMES.every((v,i)=>v===model.featureNames[i]) ||
    !model.weights.every(Number.isFinite) || !(model.penalty>=0&&model.penalty<=1)) throw new Error('V5 射门模型参数损坏');

export function estimateShotXg(event) {
  if (event?.type!=='shot') return null;
  const cached=event.shotContext;
  if (cached?.modelRevision===MODEL_REVISION && Number.isFinite(cached.xg) && cached.xg>=0 && cached.xg<=1) return cached.xg;
  const data=shotFeatures(event);
  if (!data) return null;
  let p=model.penalty;
  if (data.kind!=='penalty') {
    const logits=data.features.reduce((sum,x,i)=>sum+x*model.weights[i],0);
    p=1/(1+Math.exp(-logits));
  }
  return Math.round(p*10000)/10000;
}
