import {productionCoachRequest,productionCoachRoster} from '../versus/matchday-coach.js';
import {runCoachTurn} from '../scripts/matchday-coach.mjs';
import {coachOffseason} from '../versus/public/coach-catalog.js';

export function startProductionCoaches(service,catalog) {
  const roster=productionCoachRoster();
  let stopped=false;
  const timers=new Set();
  async function check(identity) {
    let delay=60000;
    try {
      const request=(endpoint,body)=>{
        if(stopped)throw new Error('正式服教练已停止');
        return productionCoachRequest(service,catalog,identity,endpoint,body);
      };
      const result=await runCoachTurn({request});
      if(result.nextCheckAt)delay=Math.max(1,result.nextCheckAt-Date.now());
      if(result.attempts.length)console.log('正式服赛前教练',identity.name,result.matchId,result.status,result.receipt??'');
    }catch(cause){console.error('正式服赛前教练',identity.name,cause.message);}
    if(!stopped){
      const timer=setTimeout(()=>{timers.delete(timer);void check(identity);},delay);
      timer.unref();timers.add(timer);
    }
  }
  for(const identity of roster)void check(identity);
  return {
    status:()=>roster.map(({id,ownerId,name})=>({name,status:
      !service.state.teams.some(t=>t.id===id && t.ownerId===ownerId && t.name===name)?'identity-mismatch':
      coachOffseason(service.state)?'offseason':'enabled'})),
    stop(){stopped=true;for(const timer of timers)clearTimeout(timer);timers.clear();}
  };
}
