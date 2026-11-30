const labels={league:'联赛',cup:'杯赛',friendly:'友谊赛'};
import {MENTALITIES,PRINCIPLE_GROUPS} from './tactical-principles.js';
import {inferElevenBoardRoles} from './formation-rules.js';
function element(tag,text){
  const node=document.createElement(tag);node.textContent=text;return node;
}
export function showBoardImport(host,result){
  const name=id=>result.names[id]??id??'未设置';
  const frag=document.createDocumentFragment();
  frag.append(element('strong',result.kind));
  if(result.reason)frag.append(element('p',result.reason));
  for(const {before,after,substitutions=[]} of result.changes){
    const uses=Object.keys(labels).filter(k=>result.assignments[k]===after.id).map(k=>labels[k]);
    const section=document.createElement('section');
    section.append(element('h3',after.name+' · '+(uses.join(' / ')||'未绑定')));
    section.append(element('p','首发：'+after.preferredStarterIds.map(name).join('、')));
    section.append(element('p','队长：'+name(after.captainId)+'　轮换体能线：'+after.fitnessThreshold));
    for(const [key,title] of Object.entries({opening:'开局',leading:'领先',trailing:'落后'})){
      const plan=after.tacticalPlans?.[key];if(!plan)continue;
      const values=[MENTALITIES[plan.tactic],PRINCIPLE_GROUPS.possessionStyle.choices[plan.possessionStyle],PRINCIPLE_GROUPS.defensiveBlock.choices[plan.defensiveBlock]].filter(Boolean);
      if(key!=='opening')values.push('分差 '+(plan.triggerGoalDifference??1));
      section.append(element('p',title+'：'+values.join(' / ')));
    }
    for(const row of substitutions)section.append(element('p',row.role+' 补位：'+name(row.from)+' → '+name(row.to)));
    const positions=document.createElement('details');
    positions.append(element('summary','查看首发在三个阶段的位置'));
    positions.addEventListener('toggle',()=>{
      if(!positions.open||positions.querySelector('table'))return;
      const phases=['position1','position2','position3'];
      const roles=phases.map(key=>inferElevenBoardRoles(after.preferredStarterIds.map(id=>({id,position:after.positionPresets[key][id]})),after.formationLinePresets?.[key]));
      const table=document.createElement('table'),head=table.createTHead().insertRow();
      for(const label of ['首发','开局','领先','落后'])head.append(element('th',label));
      const body=table.createTBody();
      for(const id of after.preferredStarterIds){
        const tr=body.insertRow();tr.append(element('th',name(id)));
        for(const phase of roles)tr.append(element('td',phase[id]??'—'));
      }
      positions.append(table);
    });
    section.append(positions);
    const details=document.createElement('details');
    details.append(element('summary','对照三阶段站位、阵型线与战术'));
    details.addEventListener('toggle',()=>{
      if(details.open&&!details.querySelector('pre')){
        details.append(element('pre','当前方案\n'+(before?JSON.stringify(before,null,2):'新增')+'\n\n即将应用\n'+JSON.stringify(after,null,2)));
      }
    });
    section.append(details);frag.append(section);
  }
  if(result.removed?.length)frag.append(element('p','将移除方案：'+result.removed.join('、')));
  host.replaceChildren(frag);
}
