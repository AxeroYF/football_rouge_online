import {createHash,createHmac,randomBytes} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {MENTALITIES, PRINCIPLE_GROUPS, TACTICAL_PRINCIPLE_PRESETS, applyPrinciplePreset, upgradeToPrinciples} from './public/tactical-principles.js';
import {V2_PLAYER_DUTY_OPTIONS} from './public/v2-player-duty-options.js';
import {TACTICAL_FLOW_GROUPS} from './public/tactical-flow.js';
import {EXECUTION_GROUPS} from './public/tactical-execution.js';
import {resolvePositionPresetLinks} from './public/position-preset-links.js';
import {defaultElevenPositions} from './rules.js';

export const phases = ['opening','leading','trailing'];
const phaseOptions = {tactic:{label:'攻守心态',choices:MENTALITIES},...PRINCIPLE_GROUPS,...TACTICAL_FLOW_GROUPS,...EXECUTION_GROUPS};
export const tacticsDictionary = {
  presets:Object.fromEntries(Object.entries(TACTICAL_PRINCIPLE_PRESETS).map(([key,p])=>[key,p.label])),
  fields:Object.fromEntries(Object.entries(phaseOptions).map(([key,p])=>[key,{label:p.label,choices:p.choices}])),
  playerDuties:V2_PLAYER_DUTY_OPTIONS,
};
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const previewSecret=randomBytes(32);
export const agentPreviewSignature=value=>createHmac('sha256',previewSecret).update(JSON.stringify(value)).digest('hex');

function keys(value, allowed, label){
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label+'必须是对象');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(label+'包含未知字段 '+key);
}
function integer(value,min,max,label){
  if (!Number.isInteger(value)||value<min||value>max) throw new Error(label+'须为 '+min+'–'+max+' 的整数');
}
export function readTacticCode(input){
  if(typeof input!=='string'||input.length>131072) throw new Error('战术码或方案文件过大');
  const code=input.trim();
  try{
    if(code.startsWith('{')) return JSON.parse(code);
    if(/^YFT[12]\.[A-Za-z0-9_-]+$/.test(code)){
      const plan=JSON.parse(inflateRawSync(Buffer.from(code.slice(5),'base64url'),{maxOutputLength:131072}).toString('utf8'));
      if(plan?.format!==code.slice(0,4))throw new Error();
      return plan;
    }
  } catch {throw new Error('战术码损坏或 JSON 格式错误');}
  throw new Error('请粘贴 YFT1、YFT2 战术码或上传方案 JSON');
}
export function planTemplate(snapshot,scheme){
  const lookup=new Map(snapshot.roster.map(p=>[p.id,p]));
  const starters=scheme.preferredStarterIds.filter(id=>lookup.has(id));
  const fallback=defaultElevenPositions(starters.map(id=>lookup.get(id)));
  return {format:'YFT1',teamId:snapshot.teamId,seasonId:snapshot.seasonId,snapshot:snapshot.revision,schemeId:scheme.id,
    starters:starters.map(id=>({id,...(scheme.positionPresets?.position1?.[id]??scheme.positions?.[id]??fallback[id])})),
    captainId:starters.includes(scheme.captainId)?scheme.captainId:null,fitnessThreshold:scheme.fitnessThreshold??65,
    phases:{opening:{},leading:{},trailing:{}},reason:''};
}
export function proposalBody(snapshot,scheme,plan){
  keys(plan,['format','teamId','seasonId','snapshot','schemeId','starters','captainId','fitnessThreshold','phases','reason'],'战术方案');
  if(plan.format!=='YFT1'||plan.teamId!==snapshot.teamId||plan.seasonId!==snapshot.seasonId||plan.snapshot!==snapshot.revision)
    throw new Error('球队、赛季或阵容数据已改变，请重新下载本队交接包');
  if(!scheme||scheme.id!==plan.schemeId) throw new Error('目标阵容方案不存在');
  if(typeof plan.reason!=='string'||plan.reason.length>500) throw new Error('方案理由须为 500 字内的文本');
  if(!Array.isArray(plan.starters)||plan.starters.length!==11) throw new Error('请提交 11 名首发');
  const eligible=new Set(snapshot.roster.filter(p=>!p.locked&&!p.loanedOut).map(p=>p.id));
  for(const entry of plan.starters){
    keys(entry,['id','x','y'],'首发');
    if(!eligible.delete(entry.id)) throw new Error('首发中有重复、未注册、外租或被锁定的球员');
    integer(entry.x,8,92,'横坐标');integer(entry.y,6,94,'纵坐标');
  }
  const starterIds=plan.starters.map(p=>p.id);
  if(plan.captainId!==null&&!starterIds.includes(plan.captainId)) throw new Error('队长须来自首发名单');
  integer(plan.fitnessThreshold,45,100,'轮换体能线');
  keys(plan.phases,phases,'比分预案');
  const tacticalPlans=structuredClone(scheme.tacticalPlans??{});
  const previous=scheme.preferredStarterIds;
  const linked=resolvePositionPresetLinks(scheme);
  const positionPresets={position1:Object.fromEntries(plan.starters.map(({id,x,y})=>[id,{x,y}]))};
  for(const key of ['position2','position3']){
    positionPresets[key]=Object.fromEntries(plan.starters.map(({id,x,y},i)=>
      [id,linked.positionPresetOverrides[key]?(linked.positionPresets[key][previous[i]]??{x,y}):{x,y}]));
  }
  for(const phase of phases){
    const edit=plan.phases[phase];
    keys(edit,['preset','playerDuties',...Object.keys(phaseOptions),...(phase==='opening'?[]:['triggerGoalDifference','positions'])],phase);
    if(Object.hasOwn(edit,'positions')){
      const key=phase==='leading'?'position2':'position3';
      if(edit.positions==='follow'){
        linked.positionPresetOverrides[key]=false;
        positionPresets[key]=positionPresets.position1;
      }else{
        keys(edit.positions,starterIds,'比分站位');
        for(const id of starterIds){
          const point=edit.positions[id];
          keys(point,['x','y'],'比分站位坐标');
          integer(point.x,8,92,'横坐标');integer(point.y,6,94,'纵坐标');
        }
        linked.positionPresetOverrides[key]=true;
        positionPresets[key]=edit.positions;
      }
    }
    let next=tacticalPlans[phase]??{};
    if(Object.hasOwn(edit,'preset')){
      if(!Object.hasOwn(tacticsDictionary.presets,edit.preset))throw new Error('未知战术预设');
      next=applyPrinciplePreset(next,edit.preset);
    }
    if(Object.keys(phaseOptions).some(k=>Object.hasOwn(edit,k))) next=upgradeToPrinciples(next,next.tacticalDimensions);
    for(const [k,spec] of Object.entries(phaseOptions)){
      if(!Object.hasOwn(edit,k))continue;
      if(typeof edit[k]!=='string'||!Object.hasOwn(spec.choices,edit[k]))throw new Error(spec.label+'选项无效');
      next[k]=edit[k];
      for(const dimension of spec.dimensions??[])delete next.dimensionOverrides?.[dimension];
    }
    if(Object.hasOwn(edit,'playerDuties')){
      keys(edit.playerDuties,starterIds,'球员职责');
      for(const duty of Object.values(edit.playerDuties)){
        if(typeof duty!=='string'||!Object.hasOwn(V2_PLAYER_DUTY_OPTIONS,duty))throw new Error('球员职责无效');
      }
      next.playerDuties={...next.playerDuties,...edit.playerDuties};
    }
    if(Object.hasOwn(edit,'triggerGoalDifference')){
      integer(edit.triggerGoalDifference,1,5,'触发分差');next.triggerGoalDifference=edit.triggerGoalDifference;
    }
    tacticalPlans[phase]=next;
  }
  return {lineupSchemeId:scheme.id,lineupSchemeRevision:scheme.revision,starterIds,positionPresets,
    formationLinePresets:linked.formationLinePresets,positionPresetOverrides:linked.positionPresetOverrides,
    captainId:plan.captainId,captainStyle:scheme.captainStyle,fitnessThreshold:plan.fitnessThreshold,tacticalPlans};
}
