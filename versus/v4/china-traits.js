import {random, seedState} from './world.js';
import {chinaTraitLine} from './china-trait-commentary.js';

import {periodLength} from './period-clock.js';
const hasHook = (p,hook) => p.traitDefinitions?.some(t => t.rules?.some(r => r.hook === hook));
function traitRandom(seed, key) {
  const domain = {random:{trait:{value:seedState(JSON.stringify([seed,key])),draws:0}}};
  return () => random(domain,'trait');
}

export function planWageEvent(starters, rng) {
  const holders = starters.filter(p => hasHook(p,'wageDispute')).length;
  if (!holders) return null;
  const unit = rng() * Math.max(100, holders * 10);
  if (unit >= holders * 10) return null;
  if (unit >= holders * 2) return {kind:'arrears',holders};
  const remaining = [...starters], targets = [];
  while (remaining.length && targets.length < 3) {
    const [player] = remaining.splice(Math.floor(rng()*remaining.length),1);
    targets.push({playerId:player.id,cardId:player.matchCardId});
  }
  return {kind:'strike',holders,targets};
}

export function planChinaTraits(match, emit) {
  const s = match.state;
  for (const side of [0,1]) {
    const starters = s.players.filter(p => p.active && p.side === side);
    if (['league','cup'].includes(s.input.competitionMode)) {
      const event = planWageEvent(starters,traitRandom(s.input.seed,'wage:'+side));
      if (event) {
        (s.wageEvents ??= [null,null])[side] = event;
        const speaker = starters.find(p=>hasHook(p,'wageDispute'));
        const victims = event.targets?.map(target=>starters.find(p=>p.id===target.playerId).name).join('、');
        emit(match,'traitActivated',speaker,{side,traitOpening:true,level:event.kind==='strike'?'critical':'highlight',
          text:chinaTraitLine(event.kind,s.input.seed,side,speaker.id,{team:s.input.teams[side].name,player:speaker.name,victims})});
      }
    }
  }
  const pending = [];
  for (const p of s.players.filter(p => hasHook(p,'chinaKungfu'))) {
    const roll = traitRandom(s.input.seed,'kungfu:'+p.key);
    if (roll() < .25) pending.push({key:p.key,delay:roll(),victim:roll(),due:null});
  }
  if (pending.length) s.kungfu = {pending,count:0};
}

export function runKungfu(match, actions) {
  const s = match.state, plan = s.kungfu;
  if (!plan || s.phase !== 'playing' || s.shootout || s.pendingPenalty) return;
  const minute = s.clock.period <= 2 ? (s.clock.period-1)*45+45*s.clock.elapsed/s.clock.halfLength
    : 90+(s.clock.period-3)*15+15*s.clock.elapsed/periodLength(s.clock);
  const end = s.clock.period <= 2 ? 90 : 120;
  const ready = [];
  for (const entry of plan.pending) {
    const actor = s.players.find(p => p.key === entry.key);
    if (!actor.active) continue;
    entry.due ??= minute + entry.delay * Math.max(0,end-minute-1);
    if (minute >= entry.due) ready.push(entry);
  }
  const entry = ready.sort((a,b)=>a.due-b.due || a.key.localeCompare(b.key))[0];
  if (!entry) return;
  const actor = s.players.find(p=>p.key===entry.key);
  const opponents = s.players.filter(p=>p.active && p.side!==actor.side);
  if (!opponents.length) return;
  const victim = opponents[Math.floor(entry.victim * opponents.length)];
  plan.pending.splice(plan.pending.indexOf(entry),1);
  if (++plan.count >= 2 || !plan.pending.length) delete s.kungfu;
  const collision = actions.emit(match,'traitActivated',actor,{traitNarration:true,text:`${actor.name}发动「中国功夫」，与${victim.name}发生冲撞，自己也搭上了两场病假！`});
  actions.awardRestart(match,'directFreeKick',victim.side,s.ball,'中国功夫造成犯规');
  actions.injurePlayer(match,actor,{cause:'kungfuSelf',injuryRounds:2,deferAbandonment:true});
  actions.injurePlayer(match,victim,{cause:'kungfuOpponent',deferAbandonment:true});
  if (victim.injury?.cause === 'kungfuOpponent') {
    collision.text = chinaTraitLine('kungfu',s.input.seed,actor.side,actor.id,{player:actor.name,target:victim.name});
  }
  actions.checkInjuryAbandonment(match);
}
