import {readFileSync} from 'node:fs';

const checkpoint = JSON.parse(readFileSync(new URL('./checkpoint.json', import.meta.url)));
export const modelId = checkpoint.sha256;
export const modelVersion = 'YFFM1-Odds-V2';
const weights = Object.fromEntries(Object.entries(checkpoint.weights).map(([name, encoded]) => {
  const bytes = Buffer.from(encoded, 'base64');
  return [name, Float32Array.from({length:bytes.length / 4}, (_, i) => bytes.readFloatLE(i * 4))];
}));
const wdl = ['home','draw','away'];
const choices = {
  halfFull:wdl.flatMap(h => wdl.map(f => h + '-' + f)), goals:['0-3','4-5','6+'],
  winDrawLoss:wdl, result:wdl, cards:['0','1','2','3','4+'],
};
const sum = a => a.reduce((v,x) => v+x,0);
const silu = x => x / (1 + Math.exp(-x));
function normalize(x,key) {
  return x.map((v,i) => Math.max(-5,Math.min(5,(v-weights[key+'_mean'][i])/weights[key+'_scale'][i]))*weights[key+'_active'][i]);
}
function linear(x,key) {
  const weight=weights[key+'.weight'];
  return Array.from(weights[key+'.bias'], (bias,i) => {
    let y=bias;
    for(let j=0;j<x.length;j++) y+=x[j]*weight[i*x.length+j];
    return y;
  });
}
function layerNorm(x,key) {
  const mean=sum(x)/x.length, sd=Math.sqrt(sum(x.map(v=>(v-mean)**2))/x.length+1e-5);
  return x.map((v,i)=>(v-mean)/sd*weights[key+'.weight'][i]+weights[key+'.bias'][i]);
}
function side(features) {
  const x=checkpoint.teamFields.map(f=>features[f]??0);
  return linear(layerNorm(linear(normalize(x,'side'),'side.0'),'side.1').map(silu),'side.3').map(silu);
}
function softmax(x) {
  const max=Math.max(...x), e=x.map(v=>Math.exp(v-max)), total=sum(e);
  return e.map(v=>v/total);
}
function handicap(diff,line) {
  const p=[0,0,0];
  diff.forEach((mass,i)=>{const d=i-3+line; p[d>0?0:d===0?1:2]+=mass;});
  return p;
}
function distributions(logits,cup) {
  const joint=softmax(logits.slice(9,30));
  const diff=joint.slice(0,7).map((v,i)=>v+joint[7+i]+joint[14+i]);
  const winDrawLoss=handicap(diff,0);
  const halfFull=cup?softmax(logits.slice(0,9)):Array(9);
  if(!cup) for(let i=0;i<3;i++) softmax([logits[i],logits[3+i],logits[6+i]])
    .forEach((v,k)=>{halfFull[3*k+i]=v*winDrawLoss[i];});
  return {diff,winDrawLoss,halfFull,goals:[0,7,14].map(i=>sum(joint.slice(i,i+7))),cards:softmax(logits.slice(30))};
}
export function quote({home,away,history,cup,simulationWeight,line}) {
  const experts=[];
  if(simulationWeight>0) {
    const h=side(home), a=side(away);
    const x=linear([...h,...a,...h.map((v,i)=>v*a[i])],'match.0');
    const y=linear(layerNorm(x,'match.1').map(silu),'match.4').map(silu);
    experts.push([simulationWeight,distributions(linear(y,'head'),cup)]);
  }
  if(simulationWeight<1) {
    if(history?.length!==checkpoint.historyFields.length) throw Error('预测历史特征维度无效');
    const x=linear(normalize(history,'history'),'history.0').map(silu);
    const y=linear(x,'history.3').map(silu);
    experts.push([1-simulationWeight,distributions(linear(y,'head'),cup)]);
  }
  const mix=key=>experts[0][1][key].map((_,i)=>sum(experts.map(([w,d])=>w*d[key][i])));
  const diff=mix('diff');
  if(line==null) {
    const imbalance=n=>sum(handicap(diff,n).map(v=>(v-1/3)**2));
    line=[0,-1,1,-2,2].sort((a,b)=>imbalance(a)-imbalance(b))[0];
  }
  const probabilities={};
  for(const [key,labels] of Object.entries(choices)) {
    const p=key==='result'?handicap(diff,line):mix(key);
    if(!p.every(v=>Number.isFinite(v)&&v>=0)||Math.abs(sum(p)-1)>1e-5) throw Error('预测市场概率无效');
    probabilities[key]=Object.fromEntries(labels.map((label,i)=>[label,p[i]]));
  }
  return {line,probabilities};
}
