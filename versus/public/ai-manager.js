import {MENTALITIES,PRINCIPLE_GROUPS,TACTICAL_PRINCIPLE_PRESETS,matchingPrinciplePreset} from './tactical-principles.js';
import {TACTICAL_FLOW_GROUPS} from './tactical-flow.js';
import {EXECUTION_GROUPS} from './tactical-execution.js';
import {showBoardImport} from './lineup-import-preview.js';

const el=id=>document.getElementById(id);
const accountKey='football_test1_versus_account_v1';
const competitions={league:'联赛',cup:'杯赛',friendly:'友谊赛'};
const states={opening:'开局',leading:'领先',trailing:'落后'};
const fields={tactic:{label:'心态',choices:MENTALITIES},...PRINCIPLE_GROUPS,...TACTICAL_FLOW_GROUPS,...EXECUTION_GROUPS};
let context,preview,revision=0,applying=false;

async function post(action,body={}){
  let account;
  try{account=JSON.parse(localStorage.getItem(accountKey));}catch{}
  if(!account?.profile?.id||!account.accountToken)throw new Error('请先返回游戏登录账号。');
  const response=await fetch('/api/versus/league/ai-manager/'+action,{method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,playerId:account.profile.id,accountToken:account.accountToken})});
  if(response.ok&&action==='handoff')return response.blob();
  const data=await response.json();
  if(!response.ok||!data.ok)throw new Error(data.error||'请求失败，请重试');
  return data;
}
function invalidate(){
  revision++;preview=null;el('preview').hidden=true;
  el('inspect').disabled=!context||!el('code').value.trim()||applying;
}
function report(error){el('status').textContent=error.message||String(error);}
function pitch(host,scheme,names){
  const field=document.createElement('div');field.className='pitch';
  scheme.preferredStarterIds.forEach(id=>{
    const point=scheme.positionPresets?.position1?.[id]??scheme.positions?.[id];
    if(!point)return;
    const marker=document.createElement('span');marker.className='marker';
    marker.textContent=names[id]??id;marker.title=marker.textContent+' ('+point.x+', '+point.y+')';
    marker.style.left=point.x+'%';marker.style.top=point.y+'%';field.append(marker);
  });
  host.replaceChildren(field);
}
function row(label,text){
  const title=document.createElement('dt'),value=document.createElement('dd');
  title.textContent=label;value.textContent=text;el('changes').append(title,value);
}
function show(result){
  const multi=!result.after;
  for(const id of ['before','changes','before-data'])el(id).closest(id==='before'?'.comparison':id==='changes'?'dl':'details').hidden=multi;
  el('multi-board').hidden=!multi;
  if(multi){
    el('target').textContent=result.teamName+' · 全赛事战术';
    el('reason').textContent='';el('bindings').textContent='';
    showBoardImport(el('multi-board'),result);el('preview').hidden=false;el('preview').scrollIntoView({block:'start'});return;
  }
  const {before,after,names}=result;
  const name=id=>names[id]??id??'未指定';
  el('target').textContent=result.teamName+' · '+after.name;
  el('bindings').textContent='使用该方案的赛事：'+(result.competitions.map(c=>competitions[c]??c).join('、')||'尚未绑定');
  el('reason').textContent=result.reason?'Agent 说明：'+result.reason:'';
  pitch(el('before'),before,names);pitch(el('after'),after,names);
  el('changes').replaceChildren();
  const outgoing=before.preferredStarterIds.filter(id=>!after.preferredStarterIds.includes(id)).map(name);
  const incoming=after.preferredStarterIds.filter(id=>!before.preferredStarterIds.includes(id)).map(name);
  row('首发调整',incoming.length||outgoing.length?'换下 '+(outgoing.join('、')||'无')+'；换上 '+(incoming.join('、')||'无'):'沿用原首发');
  row('队长',name(before.captainId)+' → '+name(after.captainId));
  row('轮换体能线',before.fitnessThreshold+' → '+after.fitnessThreshold);
  for(const [phase,label] of Object.entries(states)){
    const a=before.tacticalPlans?.[phase]??{},b=after.tacticalPlans?.[phase]??{};
    const change=[];
    for(const [key,spec] of Object.entries(fields))if(a[key]!==b[key]){
      change.push(spec.label+'：'+(spec.choices[a[key]]??a[key]??'默认')+' → '+(spec.choices[b[key]]??b[key]??'默认'));
    }
    if(a.triggerGoalDifference!==b.triggerGoalDifference)change.push('触发分差 '+(a.triggerGoalDifference??1)+' → '+b.triggerGoalDifference);
    const preset=TACTICAL_PRINCIPLE_PRESETS[matchingPrinciplePreset(b)]?.label;
    row(label+(preset?' · '+preset:''),change.join('，')||'沿用原战术');
    const key={opening:'position1',leading:'position2',trailing:'position3'}[phase];
    const points=after.preferredStarterIds.flatMap(id=>{
      const old=before.positionPresets?.[key]?.[id],next=after.positionPresets?.[key]?.[id];
      return next&&(old?.x!==next.x||old?.y!==next.y)?[name(id)+' '+(old?old.x+','+old.y:'入场')+' → '+next.x+','+next.y]:[];
    });
    if(points.length)row(label+'站位',points.join(' ｜ '));
  }
  el('before-data').textContent=JSON.stringify(before,null,2);el('after-data').textContent=JSON.stringify(after,null,2);
  el('preview').hidden=false;el('preview').scrollIntoView({block:'start'});
}
async function init(){
  try{
    context=await post('context');
    el('club').textContent=context.teamName;
    for(const scheme of context.schemes){
      const uses=Object.keys(context.assignments).filter(k=>context.assignments[k]===scheme.id).map(k=>competitions[k]??k);
      el('scheme').add(new Option(scheme.name+' · '+(uses.join(' / ')||'未绑定'),scheme.id));
    }
    el('scheme').add(new Option('全赛事 · 所有方案','all'),0);
    el('scheme').value='all';el('scheme').disabled=false;el('download').disabled=false;invalidate();
  }catch(error){el('club').textContent=error.message;}
}
el('download').onclick=async()=>{
  el('download').disabled=true;
  try{
    const bytes=await post('handoff',{schemeId:el('scheme').value});
    const url=URL.createObjectURL(bytes),link=document.createElement('a');
    link.href=url;link.download='YFFM1-'+context.teamName+'-交接包.zip';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    el('status').textContent='交接包已生成。将包交给 Agent，完成后在这里导入战术码。';
  }catch(error){report(error);}finally{el('download').disabled=false;}
};
el('code').oninput=()=>{invalidate();el('status').textContent='';};
el('file').onchange=async()=>{
  const file=el('file').files[0];if(!file)return;
  el('code').value='';invalidate();const current=revision;
  try{
    if(file.size>131072)throw new Error('方案文件最大为 128 KiB');
    const value=await file.text();if(current!==revision)return;
    el('code').value=value;invalidate();el('status').textContent='文件已读取，请预览。';
  }catch(error){report(error);}finally{el('file').value='';}
};
el('inspect').onclick=async()=>{
  invalidate();const current=revision,code=el('code').value.trim();
  el('inspect').disabled=true;el('status').textContent='正在校验战术板…';
  try{
    const {result}=await post('preview',{code});if(current!==revision)return;
    preview={code,signature:result.signature};show(result);el('status').textContent='';
  }catch(error){if(current===revision)report(error);}
  finally{if(current===revision)el('inspect').disabled=false;}
};
el('cancel').onclick=()=>{invalidate();el('status').textContent='已取消，球队沿用当前方案。';};
el('apply').onclick=async()=>{
  if(!preview||applying)return;
  applying=true;
  for(const id of ['apply','cancel','inspect','file','code'])el(id).disabled=true;
  try{
    const {result}=await post('apply',preview);
    el('status').textContent='已应用「'+(result.after?.name??'全赛事战术')+'」，可返回游戏查看战术板。';el('code').value='';
    if(!result.after){
      el('scheme').replaceChildren();context=null;await init();
    }
  }catch(error){report(error);}
  finally{
    applying=false;for(const id of ['apply','cancel','file','code'])el(id).disabled=false;
    invalidate();
  }
};
window.addEventListener('storage',e=>{if(!e.key||e.key===accountKey)location.reload();});
init();
