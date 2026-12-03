import model from './shot-model.json' with {type:'json'};
import {FEATURE_NAMES,shotFeatures} from './shot-features.js';

export const MODEL_REVISION=model.modelRevision;
export const DEFAULT_MODEL=Object.freeze({...model,featureNames:Object.freeze([...model.featureNames]),weights:Object.freeze([...model.weights])});

export function validateModel(spec) {
  if (spec?.modelRevision!==MODEL_REVISION || !/^[a-f0-9]{64}$/.test(spec.modelId) || !/^[a-f0-9]{64}$/.test(spec.simulationDigest) ||
      !Array.isArray(spec.weights) || spec.weights.length!==FEATURE_NAMES.length || !FEATURE_NAMES.every((v,i)=>v===spec.featureNames?.[i]) ||
      !spec.weights.every(Number.isFinite) || !(spec.penalty>=0&&spec.penalty<=1)) throw new Error('V5 射门模型参数损坏');
  return spec;
}
validateModel(DEFAULT_MODEL);

export function estimateShotXg(event,spec=DEFAULT_MODEL) {
  if (event?.type!=='shot') return null;
  const cached=event.shotContext;
  if (cached?.modelRevision===MODEL_REVISION) {
    return cached.modelId===spec.modelId && Number.isFinite(cached.xg) && cached.xg>=0 && cached.xg<=1 ? cached.xg:null;
  }
  const data=shotFeatures(event);
  if (!data) return null;
  let p=spec.penalty;
  if (data.kind!=='penalty') {
    const logits=data.features.reduce((sum,x,i)=>sum+x*spec.weights[i],0);
    p=1/(1+Math.exp(-logits));
  }
  return Math.round(p*10000)/10000;
}
