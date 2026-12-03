import {tacticalMode, effectiveTactics} from '../../v4/tactical-plan.js';
import {emit} from '../core/events.js';

export function syncTacticalPlans(match){
  const s=match.state;
  for(const side of [0,1]){const mode=tacticalMode(s,side);if(mode===s.activePlans[side])continue;
    const before=s.activePlans[side];s.activePlans[side]=mode;
    if(mode==='leading' || mode==='trailing'){
      const name=s.input.teams[side].name;
      const text=mode==='trailing'
        ? `场边变阵！${name}在落后时作出调整，全力寻找扳平机会！`
        : `见好就收！${name}在领先时调整部署，准备把胜果守到终场。`;
      emit(match,'tactical',null,{side,text});
    }
    for(const p of s.players.filter(p=>p.side===side))if(p.anchorPlans){p.anchor={...(p.anchorPlans[mode]??p.anchorPlans.normal)};}
    for(const p of s.players.filter(p=>p.side===side))if(p.rolePlans){p.role=p.rolePlans[mode]??p.rolePlans.normal;p.sourceRole=p.sourceRolePlans?.[mode]??p.sourceRole;}
    emit(match,'tacticalPlanChanged',null,{side,source:s.input.teams[side].preset,plan:mode,previousPlan:before,
      text:`${s.input.teams[side].name}执行${mode==='leading'?'领先':mode==='trailing'?'落后':'默认'}预案`,reason:'达到赛前锁定的比分与时间条件，改变任务和阵型目标；球员按实际跑动到位',instructions:structuredClone(effectiveTactics(s,side))});
  }
}
