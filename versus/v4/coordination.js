import {distance,coordinates,playerByKey,clamp,round} from './world.js';
import {activePlayers,offsideSnapshot} from './rules.js';
import {effectiveTactics,highPressEffort,usesLongBallPlan,tacticalMode} from './tactical-plan.js';
import {sweeperIntervention} from './goalkeeper.js';
import {dutyFor} from './execution.js';

export const activeTransition = state => state.transition && state.time < state.transition.until ? state.transition : null;
export const possessionSide = state => playerByKey(state,state.ball.holder)?.side ?? state.ball.flight?.side ?? state.lastOwner;
const ranked = (players,point) => [...players].sort((a,b)=>distance(a,point)-distance(b,point)||a.key.localeCompare(b.key));
const wideMidfieldModes=new WeakMap();
export function hasWideMidfield(team,mode){
  if(!wideMidfieldModes.has(team)){
    const eligible=new Set();
    for(const phase of ['normal','leading','trailing']){
      const roles=team.players.map(p=>p.sourceRolePlans?.[phase]??p.sourceRole??p.role);
      if(roles.includes('LM')&&roles.includes('RM')&&!roles.includes('LW')&&!roles.includes('RW')&&roles.filter(r=>r==='ST').length===1)
        eligible.add(phase);
    }
    wideMidfieldModes.set(team,eligible);
  }
  return wideMidfieldModes.get(team).has(mode);
}
const retain = (old,candidates,point,until,now) => {
  const best=ranked(candidates,point)[0],previous=candidates.find(p=>p.key===old);
  return previous&&until>now&&distance(previous,point)<distance(best??previous,point)+7?previous:best;
};

// Team-local coordinates, shared by the player moving to support and the handoff check.
export function supportPosition(ball,index,keeper){
  if(keeper)return {x:clamp(ball.x+(index===0?18:28),15,45),y:clamp(ball.y+(index===0?-12:12),8,60)};
  if(index===1&&ball.x>75&&Math.abs(ball.y-34)>12)return {x:clamp(ball.x-10,65,90),y:34};
  return {x:clamp(ball.x+(index===0?-8:8),12,92),y:clamp(ball.y+(ball.y<34?1:-1)*(index===0?10:8),7,61)};
}

export function openShortPass(holder,receiver,opponents){
  const dx=receiver.x-holder.x,dy=receiver.y-holder.y,length=dx*dx+dy*dy;
  if(length<9)return false;
  return !opponents.some(p=>{
    const along=clamp(((p.x-holder.x)*dx+(p.y-holder.y)*dy)/length,.12,1);
    return Math.hypot(p.x-holder.x-along*dx,p.y-holder.y-along*dy)<1.6;
  });
}

// Pure group planning. The engine commits it once per step; both teams see the same world.
export function planCoordination(state) {
  const {localPoint,worldPoint}=coordinates(state);
  const owner=possessionSide(state),holder=playerByKey(state,state.ball.holder),transition=activeTransition(state);
  return [0,1].map(side=>{
    const own=activePlayers(state).filter(p=>p.side===side),outfield=own.filter(p=>p.role!=='GK');
    const opponents=activePlayers(state).filter(p=>p.side!==side),old=state.coordination?.[side]??{};
    const tactics=effectiveTactics(state,side),ball=localPoint(state.ball,side),attacking=owner===side;
    const keeper=own.find(p=>p.role==='GK');
    const sweeper=keeper&&dutyFor(state,keeper)==='sweeperKeeper';
    const intervention=sweeper?sweeperIntervention(state,keeper,outfield,opponents,holder,tactics,old.keeperDefense):null;
    const excluded=new Set([holder?.key,state.ball.flight?.to].filter(Boolean));
    const midfield=outfield.filter(p=>['DM','CM'].includes(p.role)&&!excluded.has(p.key));
    let overlap=old.overlap?structuredClone(old.overlap):null;
    if(overlap&&(!own.some(p=>p.key===overlap.runner)||!own.some(p=>p.key===overlap.cover)))overlap=null;
    const dutyRunner=own.find(p=>dutyFor(state,p)==='overlappingFullback'&&p.role===(ball.y>34?'RB':'LB'));
    const flank=dutyRunner?dutyRunner.role==='RB'?'right':'left':tactics.route==='right'?'right':'left';
    const runner=dutyRunner??own.find(p=>p.role===(flank==='right'?'RB':'LB'));
    const coverPoint=worldPoint({x:clamp(ball.x-17,18,58),y:flank==='right'?50:18},side);
    const pivot=midfield.find(p=>p.role==='DM');
    let candidateCover=pivot??ranked(midfield,coverPoint)[0];
    if(pivot&&dutyFor(state,pivot)==='anchor'){
      const helper=ranked(midfield.filter(p=>dutyFor(state,p)!=='anchor'),coverPoint)[0];
      if(helper&&distance(helper,coverPoint)<=distance(pivot,coverPoint)+4)candidateCover=helper;
    }
    const requested=(tactics.overlap||dutyRunner)&&!['holdingFullback','invertedFullback'].includes(dutyFor(state,runner??{}))&&attacking&&state.ball.mode!=='loose'&&ball.x>35&&(flank==='right'?ball.y>34:ball.y<34);
    if(!overlap&&requested&&runner&&candidateCover&&runner.key!==holder?.key)overlap={runner:runner.key,cover:candidateCover.key,flank,phase:'outbound',since:state.time,lastWanted:state.time};
    if(overlap) {
      const r=playerByKey(state,overlap.runner),cover=playerByKey(state,overlap.cover);
      const sameFlank=(overlap.flank??'left')===flank;
      if(requested&&sameFlank)overlap.lastWanted=state.time;
      if(!attacking||state.time-overlap.lastWanted>2)overlap.phase='returning';
      else if(requested&&sameFlank)overlap.phase='outbound';
      if((!cover||excluded.has(cover.key))&&candidateCover)overlap.cover=candidateCover.key;
      // Cover is released only after the overlapping fullback physically gets back.
      const local=localPoint(r,side);
      if(overlap.phase==='returning'&&local.x<=r.anchor.x+5&&Math.abs(local.y-r.anchor.y)<10)overlap=null;
    }
    const reservedSupport=new Set(overlap?[overlap.runner,overlap.cover]:[]);
    const restCount=tactics.restDefense==='conservative'?4:tactics.restDefense==='adventurous'?2:3;
    const roleRank=p=>p.role==='CB'?0:dutyFor(state,p)==='anchor'?.5:p.role==='DM'?1:['LB','RB'].includes(p.role)?2:3;
    // The midfielder covering a fullback is already committed to the flank.
    const restDefense=outfield.filter(p=>!excluded.has(p.key)&&!reservedSupport.has(p.key)).sort((a,b)=>roleRank(a)-roleRank(b)||a.anchor.x-b.anchor.x||a.key.localeCompare(b.key)).slice(0,restCount).map(p=>p.key);
    // Keep one outlet on the far side rather than sending both wide midfielders
    // short to a ball carrier who already has central support.
    let wideOutlet=null;
    if(!state.legacyOpenPlay&&attacking&&ball.x>27&&hasWideMidfield(state.input.teams[side],tacticalMode(state,side))){
      const wide=ball.y<34?'RM':'LM';
      wideOutlet=midfield.find(p=>p.sourceRole===wide&&!reservedSupport.has(p.key)&&!restDefense.includes(p.key))?.key??null;
    }
    const supportPool=midfield.filter(p=>p.key!==wideOutlet&&!reservedSupport.has(p.key)&&!restDefense.includes(p.key));
    if(supportPool.length<2)supportPool.push(...outfield.filter(p=>['LW','RW'].includes(p.role)&&!excluded.has(p.key)&&!reservedSupport.has(p.key)&&!restDefense.includes(p.key)));
    const support1=retain(old.support?.[0],supportPool,state.ball,old.supportUntil,state.time);
    const support2=retain(old.support?.[1],supportPool.filter(p=>p.key!==support1?.key),state.ball,old.supportUntil,state.time);
    const support=[support1?.key,support2?.key].filter(Boolean);
    const supportHandoffs=[];
    if(holder?.side===side&&transition?.to===side&&tactics.counterAttack>=.4){
      const free=outfield.filter(p=>!excluded.has(p.key)&&!reservedSupport.has(p.key)&&!restDefense.includes(p.key));
      // Keep both original wingers in their own slots until a playable replacement arrives.
      const previous=(old.supportHandoffs??[]).filter(h=>h.index<support.length&&h.carrier===holder.key&&h.transitionId===transition.id&&free.some(p=>p.key===h.wing));
      for(const h of previous){
        const duplicate=support.indexOf(h.wing);
        if(duplicate>=0&&duplicate!==h.index)support[duplicate]=support[h.index];
        support[h.index]=h.wing;
      }
      for(const [index,key] of support.entries()){
        const wing=free.find(p=>p.key===key);
        if(!wing||!['LW','RW'].includes(wing.role))continue;
        const point=worldPoint(supportPosition(ball,index,holder.role==='GK'),side);
        const options=free.filter(p=>['CM','DM','LB','RB'].includes(p.role)&&!support.includes(p.key)&&
          distance(p,point)<=6&&openShortPass(holder,p,opponents));
        const offside=options.length?offsideSnapshot(state,holder).candidates:[];
        const relief=retain(previous.find(h=>h.index===index)?.relief,options.filter(p=>!offside.includes(p.key)),point,Infinity,state.time);
        if(relief)support[index]=relief.key;
        supportHandoffs.push({index,wing:key,relief:relief?.key??null,carrier:holder.key,transitionId:transition.id});
      }
    }
    const supportUntil=JSON.stringify(support)===JSON.stringify(old.support)?old.supportUntil:state.time+1.4;

    const lost=transition?.from===side,won=transition?.to===side;
    const counterPress=lost&&transition.lossMode==='counterPress'&&state.time<transition.at+(transition.counterPressSeconds??3);
    const regroup=lost&&!counterPress;
    const recentPass=state.lastPass?.side===owner&&state.time-state.lastPass.at<4?state.lastPass:null;
    const instructionTrigger=tactics.pressTrigger==='balanced'||tactics.pressTrigger==='wide'&&(ball.y<15||ball.y>53)||tactics.pressTrigger==='ownHalf'&&ball.x<52.5||tactics.pressTrigger==='backPass'&&recentPass?.backward;
    // Protect the shooting lane even when the team's midfield pressing trigger is inactive.
    const advancing=holder&&holder.vx*coordinates(state).direction(side)<-2;
    let goalThreat=false;
    if(!state.legacyShotSelection&&holder?.side===1-side){
      // A direct opponent can reach the striker from farther out. Against a
      // slower buildup keep the block until the carrier threatens goal.
      const previousRange=ball.x<(advancing?44:32)&&Math.abs(ball.y-34)<21;
      if(previousRange){
        const immediate=Math.hypot(ball.x,ball.y-34)<(advancing?31:23)&&Math.abs(ball.y-34)<17;
        const protectedLane=()=>outfield.some(q=>{
          const at=localPoint(q,side),depth=ball.x-at.x;
          const laneY=ball.y+(34-ball.y)*depth/Math.max(.1,ball.x);
          return depth>0&&depth<9&&Math.abs(at.y-laneY)<3.5;
        });
        goalThreat=state.legacyReceivingLanes||immediate||usesLongBallPlan(state,holder.side)||!protectedLane();
      }
    }
    // A forward press needs a nearby first defender and a second covering the outlet.
    const reach=state.legacyOpenPlay?tactics.press:Math.min(tactics.press,.60)+.30*Math.max(0,tactics.press-.60);
    const supported=state.legacyOpenPlay||ball.x<68||outfield.filter(p=>distance(p,state.ball)<15).length>=2;
    const trigger=!attacking&&state.ball.mode!=='loose'&&(goalThreat||!regroup&&((instructionTrigger&&supported&&ball.x<40+reach*58)||counterPress));
    const beaten=old.press?.presser&&holder?.side!==side&&holder&&localPoint(playerByKey(state,old.press.presser),side).x>ball.x+3?old.press.presser:null;
    const effort=highPressEffort(state,tactics);
    const recovering=new Set(old.recoverers??[]);
    if(beaten){
      recovering.add(beaten);
      // Helpers caught ahead of the ball cannot immediately form a second press.
      if(effort>0)for(const key of [old.press.screen,old.press.cover]){
        const helper=own.find(p=>p.key===key);
        if(helper&&localPoint(helper,side).x>ball.x+1)recovering.add(key);
      }
    }
    let recoverers=[...recovering].filter(key=>{
      const p=own.find(p=>p.key===key);
      return !attacking&&p&&localPoint(p,side).x>ball.x+1-(state.legacyOpenPlay?4:9)*effort;
    });
    const reserved=new Set(overlap?[overlap.cover,overlap.runner]:[]);
    // A cross keeps its delivery side even while the ball traverses the middle.
    const flight=state.ball.flight;
    const aerial=flight?.kind==='pass'&&flight.trajectory==='loft'&&flight.side!==side&&!flight.restartType;
    // Tight man marking has its own pressure handoff during a ground switch.
    const keepGroundMarks=tactics.marking!=='man'&&old.centralMarks?.length&&flight?.kind==='pass'
      &&flight.trajectory==='ground'&&flight.side!==side&&!flight.restartType;
    const deliverySide=(aerial||keepGroundMarks)&&flight.start?localPoint(flight.start,side):ball;
    let farPost=null;
    const wideThreat=!state.legacyTacticalDecisions&&!attacking&&deliverySide.x<38&&Math.abs(deliverySide.y-34)>(old.farPost?7:10)&&
      (holder||flight?.kind==='pass');
    if(wideThreat){
      // Protect the receiving lane before assigning the press helpers.
      const threats=opponents.filter(p=>{
        const q=localPoint(p,side);
        return p.key!==intervention?.threat&&p.role!=='GK'&&p!==holder&&q.x<25&&Math.abs(q.y-34)<22&&(q.y-34)*(deliverySide.y-34)<0;
      });
      const post=worldPoint({x:5,y:34-Math.sign(deliverySide.y-34)*7},side);
      const threat=retain(old.farPost?.runner,threats,post,Infinity,state.time);
      if(threat){
        const backs=outfield.filter(p=>['CB','LB','RB'].includes(p.role)&&!reserved.has(p.key)&&
            (localPoint(p,side).y-34)*Math.sign(deliverySide.y-34)<6&&distance(p,worldPoint(deliverySide,side))>8);
        const marker=retain(old.farPost?.runner===threat.key?old.farPost.marker:null,backs,threat,Infinity,state.time);
        if(marker){
          farPost={marker:marker.key,runner:threat.key};reserved.add(marker.key);
          recoverers=recoverers.filter(key=>key!==marker.key);
        }
      }
    }
    const centralMarks=[];
    const centralThreat=!attacking&&!state.legacyTacticalDecisions&&ball.x<40&&(holder||keepGroundMarks);
    if((wideThreat&&(holder||aerial||keepGroundMarks))||centralThreat){
      const central=worldPoint({x:11,y:34},side);
      const offside=!wideThreat&&holder?offsideSnapshot(state,holder).candidates:state.rules.offside?.candidates??[];
      const firstToBall=!wideThreat&&goalThreat?ranked(outfield.filter(p=>!reserved.has(p.key)),holder)[0]:null;
      const runners=opponents.filter(p=>{
        const at=localPoint(p,side);
        if(p.key===intervention?.threat||p.role==='GK'||p===holder||p.key===farPost?.runner)return false;
        if(keepGroundMarks&&!old.centralMarks.some(mark=>mark.runner===p.key))return false;
        return wideThreat?at.x<25&&Math.abs(at.y-34)<16:
          !offside.includes(p.key)&&at.x<=19&&at.x<ball.x-1&&Math.abs(at.y-34)<14;
      });
      // Keep responsibility through small changes in the runners' relative
      // depth. Give the landing zone priority once a high ball is in flight.
      const priority=p=>(aerial||keepGroundMarks)&&p.key===flight.to?-1:
        distance(p,central)-(old.centralMarks?.some(mark=>mark.runner===p.key)?3:0);
      runners.sort((a,b)=>priority(a)-priority(b)||a.key.localeCompare(b.key));
      for(const runner of runners){
        const backs=outfield.filter(p=>['CB','DM','LB','RB','CM'].includes(p.role)&&p!==firstToBall&&!reserved.has(p.key)&&
          distance(p,runner)<16&&(!holder||distance(p,holder)>4));
        const previous=old.centralMarks?.find(mark=>mark.runner===runner.key);
        const nearest=ranked(backs,runner)[0];
        // A midfielder who can take the runner in time leaves the covering CB goal-side.
        const helpers=nearest&&dutyFor(state,nearest)==='coverDefender'
          ?backs.filter(p=>['DM','CM'].includes(p.role)&&distance(p,runner)<=distance(nearest,runner)+2):[];
        const keepMarker=previous&&backs.some(p=>p.key===previous.marker);
        const marker=retain(previous?.marker,helpers.length&&!keepMarker?helpers:backs,runner,Infinity,state.time);
        if(marker){
          centralMarks.push({marker:marker.key,runner:runner.key});reserved.add(marker.key);
          recoverers=recoverers.filter(key=>key!==marker.key);
          if(centralMarks.length===2)break;
        }
      }
    }
    const landing={x:clamp(state.ball.x+state.ball.vx*.45,1,104),y:clamp(state.ball.y+state.ball.vy*.45,1,67)};
    const contest=state.ball.contest;
    const shot=flight?.kind==='shot'?flight:state.ball.mode==='loose'&&state.time-contest?.createdAt<3?contest?.shot:null;
    let reboundChaser=null;
    if(shot?.side===1-side&&!intervention&&!state.shootout?.current&&ball.x<21&&Math.abs(ball.y-34)<22){
      const shooter=opponents.find(p=>p.key===shot.from);
      const arrivalCost=p=>Math.max(distance({x:p.x+p.vx*.25,y:p.y+p.vy*.25},landing),Math.max(0,p.nextTouch-state.time)*6);
      reboundChaser=own.filter(p=>!reserved.has(p.key)&&(p.role!=='GK'||ball.x<12&&distance(p,landing)<4))
        .sort((a,b)=>arrivalCost(a)-arrivalCost(b)||a.key.localeCompare(b.key))[0];
      const shotY=localPoint(shot.start??shooter??state.ball,side).y;
      const farTarget=worldPoint({x:6,y:shotY<34?40:28},side);
      const farRunner=ranked(opponents.filter(p=>{
        const at=localPoint(p,side);
        return p!==shooter&&p.role!=='GK'&&at.x<18&&Math.abs(at.y-34)<17&&(at.y-34)*(shotY-34)<=0;
      }),farTarget)[0];
      for(const runner of [shooter,farRunner]){
        if(!runner||localPoint(runner,side).x>23)continue;
        const backs=outfield.filter(p=>p!==reboundChaser&&!reserved.has(p.key)&&distance(p,runner)<15);
        const previous=[old.farPost,...(old.centralMarks??[])].find(mark=>mark?.runner===runner.key);
        const marker=retain(previous?.marker,backs,runner,Infinity,state.time);
        if(!marker)continue;
        const mark={runner:runner.key,marker:marker.key,rebound:true};
        if(runner===shooter)centralMarks.push(mark);else farPost=mark;
        reserved.add(marker.key);
      }
      recoverers=recoverers.filter(key=>key!==reboundChaser?.key&&!reserved.has(key));
    }
    if(goalThreat)recoverers=recoverers.filter(key=>distance(playerByKey(state,key),holder)>7);
    for(const key of recoverers)reserved.add(key);
    let press=null;
    if(trigger&&!intervention) {
      const pool=outfield.filter(p=>!reserved.has(p.key));
      const near=pool.filter(p=>distance(p,state.ball)<(counterPress?16:28)*(1+(p.attributes.workRate-75)*.003));
      const preferred=near.filter(p=>p.role!=='CB'||dutyFor(state,p)==='stopper');
      // Leave the anchor screening the centre when another player can press just as soon.
      const closest=preferred.some(p=>dutyFor(state,p)==='anchor')?ranked(preferred,state.ball)[0]:null;
      const alternatives=dutyFor(state,closest??{})==='anchor'
        ?preferred.filter(p=>dutyFor(state,p)!=='anchor'&&distance(p,state.ball)<=distance(closest,state.ball)+3):[];
      const eager=preferred.filter(p=>['stopper','ballWinningMidfielder'].includes(dutyFor(state,p))&&distance(p,state.ball)<12);
      const presser=goalThreat?ranked(near,state.ball)[0]:retain(old.press?.presser,eager.length?eager:alternatives.length?alternatives:preferred.length?preferred:near,state.ball,old.press?.until,state.time);
      if(presser) {
        const outlets=opponents.filter(p=>p.key!==holder?.key&&p.role!=='GK'&&distance(p,state.ball)>4&&distance(p,state.ball)<40);
        const outlet=outlets.sort((a,b)=>{
          const focus=p=>tactics.defensiveFocus==='striker'&&p.role==='ST'||tactics.defensiveFocus==='wide'&&['LW','RW','LB','RB'].includes(p.role)||tactics.defensiveFocus==='creator'&&['DM','CM'].includes(p.role);
          const score=p=>{
            let danger=0;
            if(!state.legacyReceivingLanes){
              const at=localPoint(p,side);
              if(at.x<32&&Math.abs(at.y-34)<19&&at.x<ball.x-2){
                const space=Math.min(...outfield.map(q=>distance(q,p)));
                danger=clamp((34-at.x)/16,0,1)*clamp(space/5,0,1)*28;
              }
            }
            return danger+(['DM','CM'].includes(p.role)?12:0)+(focus(p)?20:0)-distance(p,state.ball)*.15;
          };
          return score(b)-score(a)||a.key.localeCompare(b.key);
        })[0];
        const lane=outlet?{x:state.ball.x+(outlet.x-state.ball.x)*.48,y:state.ball.y+(outlet.y-state.ball.y)*.48}
          :worldPoint({x:clamp(ball.x-7,5,100),y:34},side);
        // The press group must not consume both centre-backs: their goal-side marking is the last line.
        const screen=retain(old.press?.screen,pool.filter(p=>p.role!=='CB'&&p.key!==presser.key),lane,old.press?.until,state.time);
        const cover=ranked(pool.filter(p=>p.role!=='CB'&&p.key!==presser.key&&p.key!==screen?.key),worldPoint({x:ball.x-12,y:34},side))[0];
        const same=old.press?.presser===presser.key&&old.press?.screen===screen?.key&&old.press?.outlet===(outlet?.key??null);
        press={presser:presser.key,screen:screen?.key??null,cover:cover?.key??null,outlet:outlet?.key??null,
          lane,until:same?old.press.until:state.time+1.2,counterPress,source:counterPress?'lossTransition':'defensiveBlock'};
      }
    }
    if(tactics.marking==='man'&&!attacking&&!state.legacyTacticalDecisions){
      const previous=old.farPost?.handoff?old.farPost:old.centralMarks?.find(mark=>mark.handoff);
      if(previous){
        const retained=[farPost,...centralMarks].find(mark=>mark?.marker===previous.marker&&mark.runner===previous.runner);
        if(retained)retained.handoff=true;
      }
      const groundSwitch=flight?.kind==='pass'&&flight.trajectory==='ground'&&!flight.restartType;
      const points=holder?[holder]:groundSwitch||aerial?[flight.start,flight.receivePoint??flight.target]:[];
      const flank=points.find(point=>{
        if(!point)return false;
        const at=localPoint(point,side);
        return at.x<42&&Math.abs(at.y-34)>10;
      });
      if(flank&&!farPost?.handoff&&!centralMarks.some(mark=>mark.handoff)){
        const jobs=['presser','screen','cover'];
        const available=outfield.filter(p=>!reserved.has(p.key));
        for(const marker of available){
          if(marker.task?.type!=='mark'||!['CB','DM','CM'].includes(marker.role))continue;
          const runner=opponents.find(p=>p.key===marker.task.targetPlayer);
          if(!runner||runner.key===intervention?.threat||runner===holder||runner.role==='GK'||runner.key===farPost?.runner||
            centralMarks.some(mark=>mark.runner===runner.key))continue;
          const at=localPoint(runner,side);
          if(at.x>=25||Math.abs(at.y-34)>=18||distance(marker,runner)>6)continue;
          const job=jobs.find(job=>press?.[job]===marker.key);
          const handoff={marker:marker.key,runner:runner.key,handoff:true};
          if(job){
            // Transfer the actual job only if a free teammate can reach its
            // destination about as soon. Never leave the carrier unopposed.
            const point=job==='presser'?state.ball:job==='screen'?press.lane:
              worldPoint({x:clamp(ball.x-12,5,90),y:clamp(34+(ball.y-34)*.3,10,58)},side);
            const relief=ranked(available.filter(p=>p.role!=='CB'&&!jobs.some(key=>press[key]===p.key)),point)[0];
            if(!relief||distance(relief,point)>Math.min(14,distance(marker,point)+3))continue;
            press[job]=relief.key;
            handoff.relief=relief.key;
          }else{
            const continuing=previous?.marker===marker.key&&previous.runner===runner.key;
            if(!continuing&&!(groundSwitch&&marker.role==='CB'))continue;
            if(!available.some(p=>p!==marker&&distance(p,flank)<14))continue;
          }
          centralMarks.push(handoff);
          reserved.add(marker.key);
          break;
        }
      }
    }
    if(holder?.side===1-side&&press&&ball.x<=40&&tactics.lineStrategy!=='offside'){
      const backs=outfield.filter(p=>p.role==='CB'),stepping=backs.find(p=>p.key===press.presser);
      if(backs.length===2&&stepping&&dutyFor(state,stepping)==='stopper'){
        const partner=backs.find(p=>p!==stepping);
        if(dutyFor(state,partner)==='coverDefender'&&!reserved.has(partner.key)&&!centralMarks.some(m=>m.marker===partner.key)){
          const offside=offsideSnapshot(state,holder).candidates;
          const candidates=opponents.filter(p=>{
            if(p===holder||p.role==='GK'||offside.includes(p.key)||farPost?.runner===p.key||centralMarks.some(m=>m.runner===p.key))return false;
            const at=localPoint(p,side);
            return at.x<=23&&at.x<ball.x-1&&Math.abs(at.y-34)<15&&distance(partner,p)<17
              &&!outfield.some(other=>other!==partner&&other!==stepping&&distance(other,p)<3);
          });
          // A reachable central receiver takes precedence over covering empty grass.
          const goal=worldPoint({x:0,y:34},side);
          const rank=p=>distance(p,goal)+.6*distance(p,partner)-(partner.task?.targetPlayer===p.key?3:0);
          const threat=candidates.sort((a,b)=>rank(a)-rank(b)||a.key.localeCompare(b.key))[0];
          if(threat)centralMarks.push({marker:partner.key,runner:threat.key,stepCover:true});
        }
      }
    }
    // A loose ball must not pull the temporary fullback cover out of its responsibility.
    const chasers=ranked(own.filter(p=>p!==reboundChaser&&!reserved.has(p.key)&&(p.role!=='GK'||!sweeper&&ball.x<17)),landing);
    if(reboundChaser)chasers.unshift(reboundChaser);
    if(intervention){
      // Keep existing far-post and central assignments on other runners.
      const protect=[farPost,...centralMarks].filter(mark=>mark&&mark.runner!==intervention.threat);
      const free=outfield.filter(p=>['CB','LB','RB','DM'].includes(p.role)&&!protect.some(mark=>mark.marker===p.key)
        &&p.key!==overlap?.cover&&p.key!==overlap?.runner);
      const at=localPoint(intervention.target,side);
      intervention.coverTarget=worldPoint({x:clamp(at.x*.4,2,9),y:34+(at.y<34?2.4:-2.4)},side);
      const previous=free.find(p=>p.key===old.keeperDefense?.cover),best=ranked(free,intervention.coverTarget)[0];
      intervention.cover=previous&&distance(previous,intervention.coverTarget)<=distance(best,intervention.coverTarget)+2?previous.key:best?.key??null;
    }
    return {side,owner,support,supportUntil,...(wideOutlet?{wideOutlet}:{}),...(supportHandoffs.length?{supportHandoffs}:{}),overlap,press,restDefense,recoverers,...(intervention?{keeperDefense:intervention}:{}),...(farPost?{farPost}:{}),...(centralMarks.length?{centralMarks}:{}),transition:lost?(counterPress?'counterPress':'regroup'):won?(tactics.counterAttack<.4?'retain':'counterAttack'):null,
      secondBall:state.ball.mode==='loose'&&!intervention?{primary:chasers[0]?.key,backup:chasers[1]?.key,landing}:null};
  });
}

export function changePossession(state,side,time,cause) {
  if(state.lastOwner===side)return null;
  const from=state.lastOwner;
  const nearby=activePlayers(state).filter(p=>p.side===from&&p.role!=='GK'&&distance(p,state.ball)<16);
  const tactics=effectiveTactics(state,from);
  const automatic=state.legacyOpenPlay?tactics.press>=.7:tactics.press>=.7&&nearby.filter(p=>distance(p,state.ball)<9).length>=3;
  const lossMode=tactics.lossReaction!=='regroup'&&(tactics.lossReaction==='counterPress'||automatic)&&nearby.length>=2?'counterPress':'regroup';
  const coach=state.input.teams[from].headCoach;
  const coachPress=coach?.tacticEnabled && coach.id==='klopp' && lossMode==='counterPress';
  const transition={id:++state.transitionSerial,from,to:side,at:round(time),until:round(time+(coachPress?6:5)),lossMode,...(coachPress?{counterPressSeconds:6}:{}),
    point:{x:state.ball.x,y:state.ball.y},cause};
  state.transition=transition;state.lastOwner=side;return transition;
}

export function coordinationChanges(previous,next) {
  const changes=[];
  for(let side=0;side<2;side++) {
    const before=previous?.[side]??{},after=next[side];
    const a=before.overlap,b=after.overlap;
    if(b&&(!a||a.phase!==b.phase||a.cover!==b.cover))changes.push({side,type:'overlapCoordination',actor:b.runner,partners:[b.cover],
      text:b.phase==='outbound'?'边卫套上，中场接管身后保护':'套上球员回追，中场继续守住空位',reason:b.phase==='outbound'?'前插与保护分配给不同球员':'补位职责持续到边卫实际回到防守位置'});
    if(a&&!b)changes.push({side,type:'coverReleased',actor:a.cover,partners:[a.runner],text:'边卫回位，解除临时补位',reason:'回位距离满足条件后才交还防守区域'});
    for(const key of after.recoverers??[])if(!(before.recoverers??[]).includes(key))changes.push({side,type:'pressBeaten',actor:key,text:'压迫被越过，先回到球门侧',reason:'持球者已越过施压球员，实际回追后才能重新上抢'});
    if(after.press&&(!before.press||after.press.presser!==before.press.presser||after.press.screen!==before.press.screen||after.press.outlet!==before.press.outlet))changes.push({side,type:'pressCoordination',actor:after.press.presser,
      partners:[after.press.screen,after.press.cover].filter(Boolean),targetPlayer:after.press.outlet,lineTarget:after.press.lane,
      text:after.press.counterPress?'丢球后就近反抢，队友封住接应线':'一人上抢，队友封线并保护身后',reason:'分配持球施压、实际传球线路与纵深保护，避免全员追球'});
  }
  return changes;
}
