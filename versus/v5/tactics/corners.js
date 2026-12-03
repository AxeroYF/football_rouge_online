import geometry from './weights/corners.json' with {type:'json'};
import {coordinates, distance} from '../../v4/world.js';
import {effectiveTactics} from '../../v4/tactical-plan.js';

// The three central slots and balanced commitment are training-match medians.
// Roles, marking distances and protection outside the box are coaching choices.
export function arrangeCorner(state, restart, taker) {
  const {localPoint,worldPoint}=coordinates(state), side=restart.side;
  const sameFlank=localPoint(restart.spot,side).y<34;
  const tactics=effectiveTactics(state,side), routine=tactics.setPieceRoutine;
  const place=(p,x,y)=>{
    const target=worldPoint({x,y:sameFlank?y:68-y},side);
    Object.assign(p,target);
    p.task={...p.task,target:{...target}};
  };
  const own=state.players.filter(p=>p.active && p.side===side && p.role!=='GK' && p!==taker);
  const support=own.toSorted((a,b)=>distance(a,restart.spot)-distance(b,restart.spot))[0];
  const ranked=own.filter(p=>p!==support).sort((a,b)=>
    b.attributes.heading+b.attributes.jumping-a.attributes.heading-a.attributes.jumping || a.key.localeCompare(b.key));
  const budget=geometry.attackers+({protect:-3,attack:1,balanced:0}[tactics.setPieceCommitment]??0);
  const count=Math.max(0,Math.min(budget,ranked.length-1));
  const slots=[...geometry.slots,[93,26],[93,41],[89.5,32],[90,37]];
  if (routine==='far') [slots[0],slots[2]]=[slots[2],slots[0]];
  if (support) place(support,98,5);
  const runners=ranked.slice(0,count);
  runners.forEach((p,i)=>place(p,...slots[i]));
  const cover=ranked.slice(count).sort((a,b)=>a.anchor.x-b.anchor.x);
  cover.forEach((p,i)=>place(p,i<2?53:73,i<2?(cover.length===1?34:24+i*20):16+(i-2)*9));

  const opponents=state.players.filter(p=>p.active && p.side!==side);
  const keeper=opponents.find(p=>p.role==='GK');
  if (keeper) place(keeper,103.5,32.5);
  const markers=opponents.filter(p=>p!==keeper).sort((a,b)=>
    b.attributes.positioning+b.attributes.heading-a.attributes.positioning-a.attributes.heading || a.key.localeCompare(b.key));
  // The nearest marker stays the required 9.15 m from the corner arc.
  // One can challenge the short pass once the ball has actually been kicked.
  if (markers.length) place(markers.pop(),96,7);
  const spare=[[100,26],[101,42],[94,33],[90,29],[89.5,39],[92,21],[92,47],[89,34],[87,37]];
  markers.forEach((p,i)=>{
    if(i<runners.length) {
      const [x,y]=slots[i];
      place(p,Math.min(103,x+1.25),y+(i%2?1.4:-1.4));
    } else if(i<geometry.defenders-1) place(p,...spare[i-runners.length]);
    else place(p,77,34);
  });
  return {routine,support,runners};
}

export function cornerChoice(plan, candidates) {
  if (plan.routine==='balanced') return null;
  const short=plan.routine==='short', receiver=short?plan.support:plan.runners[0];
  if (!receiver) return null;
  const trajectory=short?'ground':'loft';
  const candidate=candidates.find(c=>c.type==='pass' && c.to===receiver.key && (c.trajectory??'ground')===trajectory);
  return {...candidate,type:'pass',to:receiver.key,target:{x:receiver.x,y:receiver.y},trajectory,
    intent:short?'shortCorner':'cross',utility:candidate?.utility??0,
    reason:short?'执行短角球，接应队员在边线内形成地面出球角度':
      plan.routine==='far'?'角球送往远点，接应队员与防守者争夺高球':'角球送往近点，接应队员与防守者争夺高球'};
}
