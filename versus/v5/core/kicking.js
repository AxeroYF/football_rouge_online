import {superWorldieProbability, ownGoalCandidateWeight} from '../../v4/special-goal-rules.js';
import {clamp, distance, round, worldPoint, coordinates, playerByKey, random} from '../../v4/world.js';
import {launchVertical} from '../../v4/aerial.js';
import {captainModifiers} from '../../v4/captaincy.js';
import {positionExecution, dutyFor} from '../../v4/execution.js';
import {decisionTrace} from '../ai/decision-trace.js';
import {keeperPassSkill, groundPassSpeed} from '../../v4/goalkeeper.js';
import {keeperContactRadius} from '../../v4/ball-control.js';
import {activePlayers, offsideSnapshot, inPenaltyArea} from '../../v4/rules.js';
import {emit} from './events.js';
import {finishingPassSpeed,groundFlightSpeed} from './pass-flight.js';

// Pre-kick context for the report. No outcome, random draw or simulated trajectory is used.
export function shotContext(state,shooter,point,time){
  const opponents=activePlayers(state).filter(p=>p.side!==shooter.side);
  const keeper=opponents.find(p=>p.role==='GK');
  const reachable=opponents.filter(p=>p.nextTouch<=time);
  const keeperInReach=Boolean(keeper&&keeper.nextTouch<=time&&inPenaltyArea(keeper,keeper.side,state)&&
    distance(keeper,point)<=keeperContactRadius(keeper));
  return {keeperInReach, defenderInReach:reachable.some(p=>p!==keeper&&distance(p,point)<=.72),
    modelRevision:32};
}
export function release(match,player,choice,candidates,restartType=null,touch=null) {
  const carrier=touch?{...touch.actual,x:touch.point.x,y:touch.point.y}:player;
  const {worldPoint}=coordinates(match.state);
  const s=match.state,goal=worldPoint({x:105,y:34},carrier.side);
  const world=touch?.world??s,at=touch?.time??s.time,lift=touch?.point.z??0;
  const guaranteedKeeper=restartType==='penalty'?preparePenaltyKeeper(match,carrier.side):null;
  let target={...(choice.target??goal)};
  const attributes=carrier.attributes;
  let skill=choice.type==='shot'?distance(carrier,target)>22?attributes.finishing*.4+attributes.longShots*.6:attributes.finishing:
    choice.trajectory==='loft'&&choice.intent!=='targetBall'?attributes.passing*.3+attributes.crossing*.7:attributes.passing;
  if(choice.type==='pass'&&carrier.role==='GK')skill=keeperPassSkill(attributes,distance(carrier,target));
  if(['corner','directFreeKick','indirectFreeKick'].includes(restartType))skill=clamp(skill+(attributes.setPieces-75)*.25,1,100);
  skill=clamp(skill*positionExecution(carrier)*(s.input.environment?.execution??1),1,100);
  const pressure=Math.min(...activePlayers(world).filter(p=>p.side!==carrier.side).map(p=>distance(p,carrier)));
  const fatigueError=choice.type==='shot'?(100-carrier.fitness)*(restartType==='penalty'?.02:.06):0;
  const leadership=captainModifiers(s,carrier.side),leadershipEffect=leadership.stage[choice.type==='shot'?'shot':coordinates(s).localPoint(carrier,carrier.side).x<40?'buildUp':'progression']??0;
  // Contact variability remains at elite skill. The skill-dependent part is
  // additive: upgrading finishing must not erase the physical error floor.
  const skillError=choice.type==='shot'?.18+(100-skill)/100*.25:(100-skill)/100;
  const error=(skillError*(choice.type==='shot'?(restartType==='penalty'?4+distance(carrier,target)*.1:12+distance(carrier,target)*.4):distance(carrier,target)*.17)+(pressure<3?.7:0)+fatigueError)*(1+(75-attributes.composure)*.003)*(1-leadershipEffect);
  const shotWindow=choice.opportunity;
  const rushed=choice.type==='shot'&&!restartType&&shotWindow?
    clamp((4-pressure)/4,0,1)*.40+clamp((32-shotWindow.angleDegrees)/28,0,1)*.48:0;
  const cleanFinish=!restartType?(shotWindow?.factors?.quickFinish??0):0;
  const accuracyFactor=choice.type==="shot" && carrier.warmupKing ? .60 : 1;
  const openPlayShot=choice.type==='shot'&&!restartType;
  // A settled finish keeps its normal accuracy. Turning under pressure or
  // shooting across a closed angle adds more dispersion than an open look.
  const movingContact=touch?1+clamp((touch.relativeSpeed-5)/25,0,.48)*(1.3-attributes.firstTouch*.006):1;
  // A balanced receiver can guide a low pass with the inside of the foot.
  // Trading power for control also gives the keeper more time to intervene.
  let placement=0;
  if(touch && openPlayShot && world.ball.flight?.to===carrier.key) {
    const facing=Math.cos(carrier.facing-Math.atan2(goal.y-carrier.y,goal.x-carrier.x));
    placement=clamp((18-distance(carrier,goal))/7,0,1)*clamp((facing-.2)/.55,0,1)
      *clamp((pressure-.8)/2,0,1)*clamp((22-touch.relativeSpeed)/9,0,1)
      *clamp((attributes.firstTouch+attributes.finishing)/170,0,1)*clamp(1-lift/.65,0,1);
  }
  const kickError=error*(1+rushed)*(1-.38*cleanFinish)*accuracyFactor*(openPlayShot?1.20+.35*rushed:1)*movingContact*(1-.48*placement);
  const deviation=(random(s,'execution')*2-1)*kickError;
  if(choice.type==='shot'){const aimed=coordinates(s).localPoint(target,carrier.side);target=worldPoint({x:105,y:aimed.y+(random(s,'execution')*2-1)*.6+deviation},carrier.side);}
  else {const dx=target.x-carrier.x,dy=target.y-carrier.y,d=Math.max(.01,Math.hypot(dx,dy));target={x:clamp(target.x-dy/d*deviation,.2,104.8),y:clamp(target.y+dx/d*deviation,.2,67.8)};}
  // The trait steers this one kick into the keeper's reach. Flight, contact,
  // possession, replay and save attribution still use the normal shot path.
  if(guaranteedKeeper)target={x:goal.x,y:guaranteedKeeper.y};
  let special=null;
  if(s.incidents&&!s.shootout&&!restartType){
    if(choice.type==='shot'&&distance(carrier,goal)>22&&random(s,'incidents')<superWorldieProbability(carrier)){
      special='superWorldie';
      target=worldPoint({x:105,y:34+(target.y<34?-3.2:3.2)},carrier.side);
    }else if(choice.type==='pass'&&s.incidents.backpass&&coordinates(s).localPoint(carrier,carrier.side).x<50&&random(s,'incidents')<ownGoalCandidateWeight(carrier)){
      s.incidents.backpass=false;special='backpass';
      target=worldPoint({x:0,y:34+(random(s,'incidents')-.5)*4},carrier.side);
    }
  }
  const d=distance(carrier,target),toKeeper=!special&&choice.trajectory!=='loft'&&playerByKey(s,choice.to)?.role==='GK';
  const measuredGround=choice.type==='pass' && choice.to && choice.trajectory!=='loft' && !special;
  const speed=special==='superWorldie'?37:choice.type==='shot'?(24+skill*.06)*(1-.16*placement):
    choice.intent==='leadToFinish' && measuredGround?finishingPassSpeed(skill,d,playerByKey(s,choice.to).attributes.firstTouch):
    measuredGround?groundFlightSpeed(skill,d,carrier.role==='GK',toKeeper):groundPassSpeed(skill,d,toKeeper);
  let travel=choice.trajectory==='loft'?Math.max(1.3,d/speed):Math.max(.02,d/speed);
  const loft=choice.trajectory==='loft'&&!special;
  const openShot=choice.type==='shot'&&!restartType&&!special&&shotWindow;
  if(openShot){
    const liftError=(.82+(100-skill)*.019+d*.034)*(1+rushed);
    target.z=Math.max(0,1.05-.38*placement+(random(s,'execution')*2-1)*liftError*accuracyFactor*(1-.35*placement));
    // In a point-blank shot the lift can exceed the horizontal distance.
    // Allow flight time for that lift so a post rebound cannot inherit an unbounded vertical speed.
    travel=Math.max(travel,target.z/speed);
  }
  const vertical=loft?launchVertical(0,1.8,travel):openShot?launchVertical(lift,target.z,travel):null;
  const landing=loft?2*vertical.vz/9.81:travel;
  const landingTarget=loft?{x:carrier.x+(target.x-carrier.x)*landing/travel,y:carrier.y+(target.y-carrier.y)*landing/travel}:target;
  const flight={kind:choice.type,side:carrier.side,from:carrier.key,to:choice.to??null,
    ...(['targetBall','cross','throughBall','leadToFinish','secondOutlet'].includes(choice.intent)?{intent:choice.intent}:{}),
    ...(choice.spatial?.secondOutletValue>0?{secondOutlet:true}:{}),
    start:{x:carrier.x,y:carrier.y},target:landingTarget,receivePoint:target,startedAt:at,endsAt:at+landing,trajectory:choice.trajectory??'ground',restartType,decisionId:s.nextEventId,...(special?{special}:{}),...(guaranteedKeeper?{guaranteedKeeper:guaranteedKeeper.key}:{})};
  if(choice.type==='pass'&&carrier.role==='GK'&&dutyFor(s,carrier)==='ballPlayingGoalkeeper'){
    s.lastKeeperRelease??=[null,null];
    s.lastKeeperRelease[carrier.side]=s.time;
  }
  if(choice.type==='pass')s.lastPass={side:carrier.side,at:s.time,from:carrier.key,to:choice.to,backward:(target.x-carrier.x)*coordinates(s).direction(carrier.side)<-3};
  if(choice.type==='shot')player.nextTouch=Math.max(player.nextTouch,round(at+.45));
  s.ball={mode:'flight',holder:null,x:carrier.x,y:carrier.y,z:lift,vx:(target.x-carrier.x)/travel,vy:(target.y-carrier.y)/travel,flight,
    ...(vertical??{})};
  s.rules.offside=offsideSnapshot(world,carrier,at,restartType);
  s.stats[carrier.side][choice.type==='shot'?'shots':'passes']++;
  if(choice.intent==='cross')s.stats[carrier.side].crosses++;
  const intended=choice.type==='pass' && choice.to ? playerByKey(s,choice.to) : null;
  return emit(match,s.shootout?.active?'shootoutShot':choice.type,carrier,{to:choice.to??null,target:{...target},text:special==='backpass'?carrier.name+'回传失误，球直奔自家球门！':choice.type==='shot'?carrier.name+(touch?'迎球直接射门':'起脚射门'):choice.to?`${carrier.name}传给${playerByKey(s,choice.to)?.name}`:`${carrier.name}大脚解围`,
    ...(touch?{time:at,firstTime:true,bodyPart:'foot',supplyId:touch.supplyId,contact:touch.contact,placement:round(placement)}:{}),
    ...(intended?{receiverAtKick:{x:intended.x,y:intended.y}}:{}),
    reason:choice.reason,task:carrier.task?.type,actorRole:carrier.role,intent:choice.intent??null,trajectory:choice.trajectory??'ground',opportunity:choice.opportunity??null,decision:decisionTrace(choice,candidates),
    ...(choice.type==='shot'?{shotContext:shotContext(world,carrier,carrier,at)}:{}),restartType,offside:structuredClone(s.rules.offside),execution:{skill,leadershipEffect,attributeContext:{passing:attributes.passing,...(carrier.role==='GK'&&choice.type==='pass'?{shortPassing:attributes.shortPassing??attributes.passing,longPassing:attributes.longPassing??attributes.passing,goalkeeperKicking:attributes.goalkeeperKicking??attributes.passing}:{}),crossing:attributes.crossing,finishing:attributes.finishing,longShots:attributes.longShots,setPieces:attributes.setPieces,composure:attributes.composure},fitness:round(carrier.fitness),fatigueError:round(fatigueError),pressureDistance:round(pressure),deviation:round(deviation),errorRange:round(kickError),distance:round(d)}});
}

function preparePenaltyKeeper(match,kickingSide){
  const s=match.state,keeper=s.players.find(p=>p.active&&p.side!==kickingSide&&p.role==='GK');if(!keeper)return;
  const guaranteed=keeper.firstPenaltySave&&!keeper.firstPenaltySaveUsed;
  const roll=random(s,'decision'),sign=guaranteed?0:roll<.45?-1:roll<.9?1:0;
  keeper.penaltyDive={sign,until:s.time+1.5};keeper.vy=sign*.5;
  emit(match,'keeperCommitment',keeper,{text:`${keeper.name}准备扑救点球`,reason:'出球执行误差产生前选择扑救方向，之后仍须实际移动接触球',direction:sign});
  if(guaranteed){keeper.firstPenaltySaveUsed=true;return keeper;}
}
