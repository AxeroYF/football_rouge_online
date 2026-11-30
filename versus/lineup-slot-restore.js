import {inferElevenBoardRoles} from './public/formation-rules.js';
import {v2OptimalLineupAssignment} from './public/v2-tactical-guidance.js';
import {positionFitScore} from '../shared/football/schema.js';

// A source ID identifies a board slot across all three phases. It is also a
// preference for the previous occupant when that player is still available.
export function fillLineupSlots(scheme,candidates){
  const ids=scheme.preferredStarterIds;
  if(!Array.isArray(ids)||ids.length!==11||new Set(ids).size!==11||ids.some(id=>typeof id!=='string'||!id))
    throw new Error(scheme.name+' 需要 11 个不同的首发槽位');
  if(scheme.captainId&&!ids.includes(scheme.captainId))throw new Error(scheme.name+' 的队长须引用首发槽位');
  for(const plan of Object.values(scheme.tacticalPlans??{})){
    if(Object.keys(plan?.playerDuties??{}).some(id=>!ids.includes(id)))throw new Error(scheme.name+' 的球员职责须引用首发槽位');
  }
  const positions=scheme.positionPresets?.position1??scheme.positions??{};
  const roles=inferElevenBoardRoles(ids.map(id=>({id,position:positions[id]})),scheme.formationLinePresets?.position1);
  if(ids.some(id=>!roles[id])||Object.values(roles).filter(r=>r==='GK').length!==1)throw new Error(scheme.name+' 的站位须含一个门将和十个外场位置');
  const canKeep=p=>p.role==='GK'||p.secondaryRole==='GK';
  if(!candidates.some(canKeep))throw new Error(scheme.name+' 缺少可用门将');
  if(candidates.length<11||candidates.filter(p=>p.role!=='GK').length<10)throw new Error(scheme.name+' 可用球员不足，无法补齐 11 人');
  const rows=v2OptimalLineupAssignment(ids,candidates,(player,id)=>{
    const role=roles[id];
    if(role==='GK'?!canKeep(player):player.role==='GK')return -1e8;
    const fit=positionFitScore(player,role);
    return (id===player.id?10000:0)+(player.role===role?300:player.secondaryRole===role?170:0)+fit*100+player.overall/10+player.fitness/100;
  });
  if(rows.some(row=>row.score<0))throw new Error(scheme.name+' 无法配齐门将和十名外场球员');
  const map=new Map(rows.map(({slot,player})=>[slot,player.id]));
  const remap=values=>Object.fromEntries(Object.entries(values??{}).filter(([id])=>map.has(id)).map(([id,v])=>[map.get(id),v]));
  const result={...scheme,preferredStarterIds:ids.map(id=>map.get(id)),captainId:map.get(scheme.captainId)??null,
    positions:remap(positions),positionPresets:Object.fromEntries(['position1','position2','position3'].map(key=>[key,remap(scheme.positionPresets?.[key]??positions)])),
    tacticalPlans:Object.fromEntries(Object.entries(scheme.tacticalPlans??{}).map(([key,p])=>[key,{...p,...(p.playerDuties?{playerDuties:remap(p.playerDuties)}:{})}]))};
  return {scheme:result,substitutions:rows.filter(r=>r.slot!==r.player.id).map(r=>({role:roles[r.slot],from:r.slot,to:r.player.id}))};
}
