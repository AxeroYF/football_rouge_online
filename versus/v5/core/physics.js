import {butterFingersProbability} from '../../v4/special-goal-rules.js';
import {FIELD, STEP, clamp, distance, round, worldPoint, coordinates, scoringSideAt, playerByKey, random} from '../../v4/world.js';
import {snapshot} from './world.js';
import {controlPlan} from '../ai/tempo.js';
import {verticalAt, launchVertical, aerialReach, sweptAerialContact, goalFrameContact, frameRebound, GOAL_HEIGHT} from '../../v4/aerial.js';
import {shotOpportunity} from '../../v4/opportunity.js';
import {controlProfile, looseVelocity, boundaryCrossing, keeperContactRadius, mayHandle, penaltyAreaInterval} from '../../v4/ball-control.js';
import {activePlayers, offsideSnapshot, offsideInvolvement, opponentDeliberatePlay, outRestart, inPenaltyArea} from '../../v4/rules.js';
import {takeControl} from './possession.js';
import {emit, contactRecord} from './events.js';
import {awardRestart} from './restarts.js';
import {release,shotContext} from './kicking.js';
import {actionCandidates} from '../ai/utility-scorer.js';
import {dispatch} from './event-bus.js';
import {finishShootoutAttempt} from './periods.js';

function firstTimeOptions(world, actual, point, flight) {
  if (flight?.kind!=='pass' || flight.side!==actual.side || actual.role==='GK' ||
      world.shootout || point.z>.65) return null;
  const {worldPoint}=coordinates(world),goal=worldPoint({x:105,y:34},actual.side);
  const range=distance(point,goal);
  if (range>19 || range<.15) return null;
  const facing=(Math.cos(actual.facing)*(goal.x-point.x)+Math.sin(actual.facing)*(goal.y-point.y))/range;
  if (facing<.15 || Math.hypot(world.ball.vx-actual.vx,world.ball.vy-actual.vy)>22) return null;
  const shooter=playerByKey(world,actual.key);
  const atContact={...world,ball:{...world.ball,mode:'held',holder:shooter.key,flight:null}};
  const options=actionCandidates(atContact,shooter);
  const shot=options[0];
  return shot.type==='shot' && shot.opportunity.angleDegrees>=18 && !shot.opportunity.blockers.length?options:null;
}

function headBall(match,player,actual,point,time,flight,contact,duel,world){
  const s=match.state,{localPoint,worldPoint}=coordinates(s),local=localPoint(point,player.side);
  let shot=local.x>75&&Math.abs(local.y-34)<22,receiver=null,headerPressure=Infinity;
  {
    const depth=105-local.x,width=local.y-34,d=Math.hypot(depth,width);
    const angle=Math.atan2(7.32*depth,d*d-3.66**2);
    const opponents=activePlayers(world).filter(q=>q.side!==player.side);
    const pressure=Math.min(...opponents.map(q=>distance(q,point)));headerPressure=pressure;
    shot=shot&&angle>.35&&d<12+(player.attributes.heading-65)*.055+clamp(pressure-1,0,3);
    if(!shot&&flight?.side===player.side&&flight.kind==='pass'){
      let best=-Infinity;
      const offside=offsideSnapshot({...world,ball:point},actual,time).candidates;
      for(const q of activePlayers(world)){
        const gap=distance(q,point);
        if(q.side!==player.side||q.key===player.key||q.role==='GK'||gap<2||gap>14||offside.includes(q.key))continue;
        const space=Math.min(...opponents.map(r=>distance(r,q)));
        const value=Math.min(space,6)-gap*.23+(q.task?.type==='secondSupport'?1:0);
        if(space>1.6&&value>best){receiver=q;best=value;}
      }
    }
  }
  const skill=player.attributes.heading,roll=random(s,'execution');
  const contested=clamp((3-headerPressure)/3,0,1);

  const error=shot
    ? 2.70+contested*2.25+clamp((110-skill)/50,.10,1.4)*(1.4+(105-local.x)*.12)
    : (100-skill)/100*(4+(105-local.x)*.16);
  const headerAim=shot?shotOpportunity(world,actual):null;
  const aimY=headerAim?localPoint(headerAim.target,player.side).y:34;
  const target=receiver?{x:clamp(receiver.x+receiver.vx*.3,.3,104.7),y:clamp(receiver.y+receiver.vy*.3+(roll*2-1)*error*.45,.3,67.7)}:worldPoint(shot?{x:105,y:aimY+(roll*2-1)*error}:{x:clamp(local.x+30,5,103),y:clamp(local.y+(local.y<34?-1:1)*10,1,67)},player.side);
  const distanceTo=Math.hypot(target.x-point.x,target.y-point.y),travel=Math.max(.2,distanceTo/(shot?18+skill*.04:receiver?11:16));
  const liftRoll=shot?random(s,'execution')*2-1:0;
  const height=shot?clamp(1+liftRoll*(1.2+clamp((110-skill)*.025,.1,1.4)+contested),0,4):0;
  const source=flight?.decisionId??s.ball.decisionId??null;
  if(flight?.kind==='pass'){if(flight.side===player.side)s.stats[player.side].completed++;else s.stats[player.side].interceptions++;}
  s.stats[player.side].headers++;s.stats[player.side][shot?'shots':'passes']++;
  const event=emit(match,shot?'shot':'pass',player,{time,text:`${player.name}${shot?'头球攻门':receiver?'头球摆渡':'头球解围'}`,bodyPart:'head',actorRole:player.role,
    reason:shot?'实际进入高球触球范围后，用头球把来球送向球门':receiver?'攻门角度或距离欠佳，将球顶向能接应的队友':'实际争到高球后向前场边侧解围，下一次触球仍须争夺',
    ...(shot?{position:{x:point.x,y:point.y}}:{}),target:{...target,z:height},decisionId:source,from:flight?.from??null,...(receiver?{to:receiver.key}:{}),contact,duel,intent:shot?'headerShot':receiver?'knockdown':'clearance',
    ...(shot?{shotContext:shotContext(world,actual,point,time)}:{}),
    ...(headerAim?{opportunity:headerAim.evidence}:{}),aerial:{height:point.z,reach:aerialReach(player),heading:skill,jumping:player.attributes.jumping,roll},execution:{skill,distance:distanceTo,deviation:(roll*2-1)*error}});
  s.ball={mode:'flight',holder:null,x:point.x,y:point.y,...launchVertical(point.z,height,travel),vx:(target.x-point.x)/travel,vy:(target.y-point.y)/travel,
    flight:{kind:shot?'shot':'pass',side:player.side,from:player.key,to:receiver?.key??null,start:{x:point.x,y:point.y},target,startedAt:time,endsAt:time+travel,decisionId:event.id,trajectory:'header'}};
  s.rules.offside=offsideSnapshot({...world,ball:s.ball},actual,time);
  player.nextTouch=time+.45;return event;
}

// A first-time clearance is a kick into space. Its path can be blocked immediately.
function clearRebound(match,world,player,actual,point,time,profile,roll,contact,duel){
  const s=match.state,{localPoint,worldPoint}=coordinates(s),at=localPoint(point,player.side);
  const opponents=activePlayers(world).filter(q=>q.side!==player.side);
  const room=sign=>{
    const exit=worldPoint({x:at.x+3,y:at.y+sign*3},player.side);
    return Math.min(...opponents.map(q=>distance(q,exit)));
  };
  const flank=room(-1)>room(1)?-1:1;
  const skill=(profile.skill+(player.attributes.longPassing??player.attributes.passing))/2;
  const quality=clamp(skill/100*.55+profile.alignment*.2+.25-profile.relativeSpeed*.01,.12,1);
  const angle=flank*.7+(roll-.5)*(2.8-2*quality);
  const length=(10+player.attributes.strength*.22)*quality;
  const target=worldPoint({x:round(at.x+Math.cos(angle)*length),y:round(at.y+Math.sin(angle)*length)},player.side);
  const travel=length/(8+quality*14),source=s.ball.decisionId??null;
  const towardsGoal=-s.ball.vx*coordinates(s).direction(player.side);
  const goalTime=towardsGoal>0?at.x/towardsGoal:Infinity;
  const savingGoalboundBall=goalTime<2&&Math.abs(point.y+s.ball.vy*goalTime-34)<FIELD.goalWidth/2;
  s.stats[player.side].passes++;
  const event=emit(match,'pass',player,{time,text:player.name+'迎球向边路解围',reason:'对手紧逼禁区内的反弹球，第一脚踢离危险区',
    intent:'clearance',bodyPart:'foot',actorRole:player.role,target,decisionId:source,contact,duel,contest:s.ball.contest,
    execution:{skill,quality,roll,pressureDistance:profile.pressureDistance,distance:length}});
  s.ball={mode:'flight',holder:null,x:point.x,y:point.y,...launchVertical(point.z,0,travel),
    vx:(target.x-point.x)/travel,vy:(target.y-point.y)/travel,
    flight:{kind:'pass',side:player.side,from:player.key,to:null,start:{x:point.x,y:point.y},target,startedAt:time,
      endsAt:time+travel,decisionId:event.id,trajectory:'loft',intent:'clearance'}};
  if(!savingGoalboundBall||!s.rules.offside)s.rules.offside=offsideSnapshot({...world,ball:s.ball},actual,time);
  player.nextTouch=round(time+.45);
  return event;
}

// Resolve contacts and rebounds in chronological order within the same fixed step.
export function ballStep(match,oldPlayers) {
  const s=match.state;
  const positionAt=(p,offset)=>{const old=oldPlayers.get(p.key);return {...p,x:old.x+(p.x-old.x)*offset/STEP,y:old.y+(p.y-old.y)*offset/STEP};};
  let offset=0,iterations=0;
  while(offset<STEP-1e-9&&['flight','loose'].includes(s.ball.mode)) {
    if(++iterations>30)throw new Error('V5 单步触球链超过安全上限');
    const b=s.ball,f=b.flight,start={x:b.x,y:b.y},remaining=STEP-offset;
    const duration=f?Math.min(remaining,Math.max(0,f.endsAt-(s.time+offset))):remaining;
    if(f&&duration<1e-9){
      const event=emit(match,'loose',playerByKey(s,f.from),{time:round(s.time+offset),text:'来球无人控制，形成自由球',reason:'落点无人及时接应',decisionId:f.decisionId});
      s.ball={mode:'loose',holder:null,flight:null,x:b.x,y:b.y,z:0,vx:b.vx*.65,vy:b.vy*.65,lastTouch:f.from,
        ...(f.kind==='pass'&&f.trajectory!=='header'?{handsRestrictedFor:f.side}:{}),
        contest:{id:++s.contestSerial,kind:'unclaimed',createdAt:event.time,originEventId:event.id,touches:0}};
      continue;
    }
    const end=f&&f.endsAt<=s.time+offset+duration+1e-9?{...f.target}:{x:b.x+b.vx*duration,y:b.y+b.vy*duration};
    const boundary=boundaryCrossing(start,end),frameHit=goalFrameContact(b,duration),contacts=[];
    for(const p of activePlayers(s)) {
      if(s.shootout?.current&&![s.shootout.current.kicker,s.shootout.current.keeper].includes(p.key))continue;
      if(p.key===f?.from)continue;
      const validFrom=Math.max(offset,p.nextTouch-s.time);
      if(validFrom>offset+duration+1e-9)continue;
      const skip=duration>0?(validFrom-offset)/duration:0;
      const ballFrom={x:start.x+(end.x-start.x)*skip,y:start.y+(end.y-start.y)*skip};
      const old=oldPlayers.get(p.key);
      const from={x:old.x+(p.x-old.x)*validFrom/STEP,y:old.y+(p.y-old.y)*validFrom/STEP};
      const to={x:old.x+(p.x-old.x)*(offset+duration)/STEP,y:old.y+(p.y-old.y)*(offset+duration)/STEP};
      const handInterval=mayHandle(p,b)?penaltyAreaInterval(ballFrom,end,p.side,s):null;
      const penaltyKeeper=f?.restartType==='penalty'||s.shootout?.current?.keeper===p.key;
      let radius=handInterval?keeperContactRadius(p,penaltyKeeper):.72;
      if(handInterval&&f?.kind==='shot'&&!penaltyKeeper&&!f.special){
        // Full lateral extension and maximum vertical reach cannot be used at once.
        const closest=clamp(((from.x-start.x)*b.vx+(from.y-start.y)*b.vy)/(b.vx*b.vx+b.vy*b.vy||1),duration*skip,duration);
        const height=verticalAt(b,closest).z;
        const react=clamp((s.time+offset+closest-f.startedAt-.12)/.38,0,1);
        const high=clamp((height-1.15)/1.3,0,1);
        radius*=(.84+.16*react)*(1-.16*high);
      }
      const contactBall=skip===0?b:{...b,...verticalAt(b,duration*skip)};
      const window=duration*(1-skip);
      // A goal-side outfielder can stretch a leg into a passing lane or a shot.
      let contactRadius=.72;
      if(f&&f.side!==p.side&&p.role!=='GK'&&!f.restartType&&!f.special&&
        (p.x-start.x)*coordinates(s).direction(p.side)<=0) {
        const reading=clamp((p.attributes.positioning+p.attributes.tackling-90)/110,0,1);
        contactRadius+=.14+.37*reading;
      }
      let local=sweptAerialContact(ballFrom,end,from,to,contactRadius,contactBall,window,aerialReach(p));
      if(handInterval){
        const [lo,hi]=handInterval;
        const interp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
        const airborne={...contactBall,...verticalAt(contactBall,window*lo)};
        const hand=sweptAerialContact(interp(ballFrom,end,lo),interp(ballFrom,end,hi),interp(from,to,lo),interp(from,to,hi),radius,airborne,window*(hi-lo),aerialReach(p,true));
        if(hand!==null&&(local===null||lo+(hi-lo)*hand<=local)){local=lo+(hi-lo)*hand;contactRadius=radius;}
      }
      if(local!==null && f?.kind==='pass' && f.side!==p.side && !f.restartType && !f.special &&
         s.time+validFrom+local*window-f.startedAt < .10) {
        // For the first step the kicker's planted body shields the ball from
        // an opponent behind the kick. A foot crossing in front still counts.
        const dx=from.x-ballFrom.x,dy=from.y-ballFrom.y;
        if (dx*b.vx+dy*b.vy < 0 && dx*(b.vx-p.vx)+dy*(b.vy-p.vy)<0) local=null;
      }
      if(local!==null)contacts.push({alpha:skip+(1-skip)*local,p,radius:contactRadius});
    }
    contacts.sort((a,b)=>a.alpha-b.alpha||a.p.key.localeCompare(b.p.key));
    let contact=contacts.find(c=>c.alpha<=boundary&&c.alpha<=(frameHit?.alpha??Infinity)),duel=null;
    if(contact) {
      const tied=contacts.filter(c=>Math.abs(c.alpha-contact.alpha)<1e-8);
      if(tied.length>1) {
        const high=verticalAt(b,duration*contact.alpha).z>1.15;
        const weights=tied.map(c=>high?c.p.attributes.heading*.5+c.p.attributes.jumping*.3+c.p.fitness*.2:c.p.attributes.firstTouch*.5+c.p.attributes.decisions*.3+c.p.fitness*.2);
        const total=weights.reduce((a,b)=>a+b,0),roll=random(s,'execution');let cursor=roll*total;
        contact=tied.at(-1);
        for(let i=0;i<tied.length;i++){cursor-=weights[i];if(cursor<0){contact=tied[i];break;}}
        duel={kind:high?'aerialContact':'simultaneousContact',candidates:tied.map((c,i)=>({key:c.p.key,share:round(weights[i]/total)})),roll:round(roll)};
      }
    }
    if(contact) {
      const {alpha,p,radius}=contact;offset+=duration*alpha;
      const time=round(s.time+offset),vertical=verticalAt(b,duration*alpha),point={x:start.x+(end.x-start.x)*alpha,y:start.y+(end.y-start.y)*alpha,z:vertical.z};
      const actual=positionAt(p,offset),world={...s,players:s.players.map(q=>positionAt(q,offset))};
      s.ball.x=point.x;s.ball.y=point.y;s.ball.z=point.z;
      if(s.pendingPenalty?.kicked&&!(p.side!==s.pendingPenalty.side&&p.role==='GK')){
        s.pendingPenalty=null;
        if(s.clock.extendingPenalty){s.ball={...s.ball,mode:'dead',holder:null,flight:null,vx:0,vy:0};return;}
      }
      const involvement=offsideInvolvement(world,actual,point);
      if(involvement){
        const offender=involvement.player;s.stats[offender.side].offsides++;
        const event=emit(match,'offside',offender,{time,text:`${offender.name}越位参与`,reason:involvement.kind==='touch'?'按队友触球时的位置判定，在实际触球时处罚':'出球时处于越位位置，并近身争抢影响对手',
          offside:structuredClone(involvement.snapshot),involvement:involvement.kind,position:{x:offender.x,y:offender.y}});
        awardRestart(match,'indirectFreeKick',1-offender.side,offender,event.reason,time);
        contactRecord(match,oldPlayers,offset/STEP,point,event);return;
      }
      const restartTouch=s.rules.restartTouch;
      if(restartTouch?.kicker===p.key){
        const event=emit(match,'doubleTouch',p,{time,text:`${p.name}定位球二次触球违例`,reason:'球触及其他球员前，主罚者不能再次触球'});
        awardRestart(match,'indirectFreeKick',1-p.side,point,event.reason,time);contactRecord(match,oldPlayers,offset/STEP,point,event);return;
      }
      if(restartTouch)s.rules.restartTouch=null;
      if(s.shootout?.current&&p.key!==s.shootout.current.keeper){finishShootoutAttempt(match,false,time,'主罚者再次触球，不能补射');return;}
      if(point.z>1.15&&!(mayHandle(p,b)&&inPenaltyArea(point,p.side,s))){
        const event=headBall(match,p,actual,point,time,f,{point,playerPoint:{x:actual.x,y:actual.y},radius},duel,world);
        contactRecord(match,oldPlayers,offset/STEP,point,event);continue;
      }
      const profile=controlProfile(world,actual,b),roll=random(s,'execution');
      profile.probability=round(profile.probability);
      if(b.contest?.shot?.side===1-p.side&&time-b.contest.createdAt<3&&p.role!=='GK'&&
        inPenaltyArea(point,p.side,s)&&profile.pressureDistance<3&&point.z<.85){
        const event=clearRebound(match,world,p,actual,point,time,profile,roll,{point,playerPoint:{x:actual.x,y:actual.y},radius},duel);
        contactRecord(match,oldPlayers,offset/STEP,point,event);continue;
      }
      const guaranteedSave=f?.guaranteedKeeper===p.key;
      const butter=Boolean(!guaranteedSave&&s.incidents&&!s.shootout&&profile.keeper&&profile.shot&&f?.side!==p.side&&
        Math.abs(f.target.y-34)<FIELD.goalWidth/2&&roll<profile.probability&&random(s,'incidents')<butterFingersProbability(p));
      const controlled=guaranteedSave||!butter&&roll<profile.probability;
      const deliberatePlay=s.rules.offside&&p.side!==s.rules.offside.side&&opponentDeliberatePlay(profile,controlled);
      if(deliberatePlay)s.rules.offside=null;
      const contest=b.contest,enemy=f&&p.side!==f.side;
      const type=butter?'keeperSpill':controlled?(contest?'secondBall':enemy?(f.kind==='shot'?(profile.keeper?'save':'block'):'interception'):'receive')
        :profile.keeper&&profile.shot?'parry':profile.shot?'deflection':'miscontrol';
      const labels={keeperSpill:'出现黄油手，皮球从手中滑向自家球门',secondBall:'抢到并控制二点球',save:'稳稳抱住射门',block:'封堵并控制球',interception:'截下并控制传球',receive:'接稳来球',parry:'扑救脱手，球仍可争夺',deflection:'封堵形成反弹球',miscontrol:'第一脚未停稳，球脱离控制'};
      const saveText=guaranteedSave?`${p.name}触发「一夫当关」，扑出本场面对的第一粒点球！`:null;
      const event=emit(match,type,p,{time,text:saveText??`${p.name}${labels[type]}`,from:f?.from??b.lastTouch??null,decisionId:f?.decisionId??null,
        reason:guaranteedSave?'一夫当关保证门将控制本次点球':controlled?'实际先到达触球点，再按来球速度、朝向、压力与接球能力控制':'已碰到球但未能控制：来球速度、朝向、压力与能力共同影响',
        contact:{point,playerPoint:{x:actual.x,y:actual.y},radius},control:profile,roll:round(roll),duel,outcome:controlled?'controlled':'loose',offsideResetByDeliberatePlay:Boolean(deliberatePlay),
        contest:contest?{...contest,challengers:contacts.filter(c=>c.alpha<=alpha+.2).map(c=>({key:c.p.key,arrivalSeconds:round((c.alpha-alpha)*duration)}))}:null});
      p.nextTouch=round(time+(controlled?.2:.45));
      if(controlled) {
        if(s.shootout?.current){contactRecord(match,oldPlayers,offset/STEP,point,event);finishShootoutAttempt(match,false,time,saveText??'门将控制来球',saveText);return;}
        s.pendingPenalty=null;
        if(contest)s.stats[p.side].secondBalls++;
        if(enemy&&f.kind==='pass')s.stats[p.side].interceptions++;
        else if(f?.kind==='pass')s.stats[p.side].completed++;
        contactRecord(match,oldPlayers,offset/STEP,point,event);
        const options=firstTimeOptions(world,actual,point,f);
        takeControl(match,p,time,type);
        if (options) {
          p.control=null;
          event.firstTime=true;event.text=p.name+'迎到来球';event.reason='先触到队友来球，直接完成下一脚射门';
          const shot=release(match,p,options[0],options,null,{world,actual,point,time,
            relativeSpeed:profile.relativeSpeed,supplyId:f.decisionId,contact:event.contact});
          contactRecord(match,oldPlayers,offset/STEP,point,shot);
          continue;
        }
        event.controlPlan=structuredClone(p.control);return;
      }
      // A teammate's new touch sets a new line. Opponent deflections/saves retain the old line.
      if(s.rules.offside?.side===p.side)s.rules.offside=offsideSnapshot({...world,ball:s.ball},actual,time);
      const rebound=looseVelocity(b,actual,profile,random(s,'execution'),s);
      if(butter){
        const net=coordinates(s).worldPoint({x:0,y:34},p.side),d=Math.max(.01,distance(point,net));
        rebound.vx=(net.x-point.x)/d*22;rebound.vy=(net.y-point.y)/d*22;
      }
      rebound.vx=round(rebound.vx);rebound.vy=round(rebound.vy);
      s.stats[p.side][type==='parry'?'parries':type==='deflection'?'deflections':'miscontrols']++;
      const remainingFlight=f?Math.max(0,f.endsAt-time):0;
      const incoming={...b,...point,vz:vertical.vz};
      const tippedOnTarget=enemy&&profile.shot&&Math.abs(f.target.y-34)<FIELD.goalWidth/2
        &&verticalAt(incoming,remainingFlight).z<=GOAL_HEIGHT&&!goalFrameContact(incoming,remainingFlight);
      s.ball={mode:'loose',holder:null,flight:null,x:point.x,y:point.y,z:point.z,vz:0,airborne:point.z>0,vx:rebound.vx,vy:rebound.vy,lastTouch:p.key,...(p.role==='GK'&&!mayHandle(p,b)?{handsRestrictedFor:p.side}:{}),...(butter?{special:'butterFingers',shooter:f.from}:{}),decisionId:f?.decisionId??b.decisionId??null,
        ...(tippedOnTarget?{deflectedShooter:f.from}:{}),
        contest:contest?{...contest,touches:contest.touches+1}:{id:++s.contestSerial,kind:rebound.kind,createdAt:time,originEventId:event.id,touches:1,
          ...(enemy&&f.kind==='shot'?{shot:{side:f.side,from:f.from,start:f.start}}:{})}};
      event.contest=structuredClone(s.ball.contest);event.rebound={vx:rebound.vx,vy:rebound.vy};
      contactRecord(match,oldPlayers,offset/STEP,point,event);
      continue;
    }
    if(frameHit&&frameHit.alpha<=boundary){
      offset+=frameHit.time;const time=round(s.time+offset),point=frameHit.point,rebound=frameRebound(b,frameHit),lastTouch=playerByKey(s,f?.from??b.lastTouch);
      const event=emit(match,'woodwork',lastTouch,{time,text:frameHit.kind==='crossbar'?'球击中横梁反弹':'球击中门柱反弹',reason:'球与球门框实际相交，未判进球，反弹后继续比赛',position:point,decisionId:f?.decisionId??b.decisionId??null,frame:frameHit.kind,normal:frameHit.normal,rebound});
      if(lastTouch)s.stats[lastTouch.side].woodwork++;
      s.ball={mode:'loose',holder:null,flight:null,x:clamp(point.x+frameHit.normal.x*1e-5,0,105),y:clamp(point.y+frameHit.normal.y*1e-5,0,68),z:Math.max(0,point.z+frameHit.normal.z*1e-5),
        ...rebound,airborne:point.z>0||rebound.vz>0,lastTouch:lastTouch?.key??null,decisionId:event.decisionId,
        contest:{id:++s.contestSerial,kind:'woodwork',createdAt:time,originEventId:event.id,touches:0,
          ...(f?.kind==='shot'?{shot:{side:f.side,from:f.from,start:f.start}}:b.contest?.shot?{shot:b.contest.shot}:{})}};
      contactRecord(match,oldPlayers,offset/STEP,point,event);continue;
    }
    if(boundary<=1) {
      offset+=duration*boundary;
      const point={x:clamp(start.x+(end.x-start.x)*boundary,0,105),y:clamp(start.y+(end.y-start.y)*boundary,0,68)};
      const vertical=verticalAt(b,duration*boundary);point.z=vertical.z;s.ball.x=point.x;s.ball.y=point.y;s.ball.z=point.z;
      const atGoalLine=point.x<1e-6||point.x>105-1e-6;
      let goal=atGoalLine&&Math.abs(point.y-34)<=FIELD.goalWidth/2&&point.z<=GOAL_HEIGHT;
      const scoringSide=scoringSideAt(s,point.x),lastTouch=playerByKey(s,f?.from??b.lastTouch);
      const rt=s.rules.restartTouch;
      const prohibitedDirect=goal&&rt&&(scoringSide!==rt.side||['indirectFreeKick','throwIn'].includes(rt.type));
      if(prohibitedDirect)goal=false;
      if(s.shootout?.current){
        const event=emit(match,goal?'shootoutGoal':'shootoutMiss',lastTouch,{time:round(s.time+offset),text:goal?'点球罚入':'点球未罚入',reason:goal?'球实际越过门框内的门线':'球实际越过门框外边界',position:point,decisionId:f?.decisionId??b.decisionId??null});
        contactRecord(match,oldPlayers,offset/STEP,point,event);finishShootoutAttempt(match,goal,event.time,event.reason);return;
      }
      if(goal)s.score[scoringSide]++;
      const special=f?.special??b.special;
      const shooter=playerByKey(s,special==='butterFingers'?b.shooter:b.deflectedShooter);
      const scorer=goal&&shooter?.side===scoringSide?shooter:lastTouch;
      const goalText=special==='superWorldie'?'超级世界波！远射直入球门。':special==='butterFingers'?'黄油手！门将脱手送礼。':special==='backpass'?'回传失误，皮球滚进自家球门！':'进球！球越过球门线';
      const event=emit(match,goal?'goal':'out',scorer,{time:round(s.time+offset),text:goal?goalText:'球出界',...(goal&&special?{special}:{}),
        ...(goal&&f?.trajectory==='header'?{bodyPart:'head'}:{}),
        ...(goal&&special==='butterFingers'?{keeperKey:b.lastTouch}:{}),
        reason:goal?'实际球路穿过球门范围内的门线':prohibitedDirect?'此定位球未经其他球员触球，不能直接计入该球门':'实际球路到达场地边界',decisionId:f?.decisionId??b.decisionId??null,position:point,
        scoringSide:goal?scoringSide:null,ownGoal:Boolean(goal&&scorer&&scorer.side!==scoringSide)});
      contactRecord(match,oldPlayers,offset/STEP,point,event);
      if(goal)dispatch('afterGoal',match,{side:scoringSide,time:event.time});
      s.pendingPenalty=null;
      if(s.clock.extendingPenalty){s.ball={...s.ball,mode:'dead',holder:null,flight:null,vx:0,vy:0};return;}
      const next=goal?{type:'kickoff',side:1-scoringSide,spot:{x:52.5,y:34}}:outRestart(point,lastTouch?.side??s.lastOwner,s);
      awardRestart(match,next.type,next.side,next.spot,event.reason,event.time);return;
    }
    const vertical=verticalAt(b,duration);s.ball.x=end.x;s.ball.y=end.y;s.ball.z=vertical.z;if(s.ball.airborne){s.ball.vz=vertical.vz;if(vertical.z===0)s.ball.airborne=false;}offset+=duration;
    if(f&&offset<STEP-1e-9)continue;
    if(!f&&s.ball.z===0){const drag=Math.exp(-1.5*duration);s.ball.vx=round(s.ball.vx*drag);s.ball.vy=round(s.ball.vy*drag);if(Math.hypot(s.ball.vx,s.ball.vy)<.1){s.ball.vx=0;s.ball.vy=0;}}
    if(s.pendingPenalty?.kicked&&Math.hypot(s.ball.vx,s.ball.vy)<.1)s.pendingPenalty=null;
    if(s.shootout?.current&&Math.hypot(s.ball.vx,s.ball.vy)<.1&&s.ball.z===0){finishShootoutAttempt(match,false,s.time+offset,'球已停止运动');return;}
  }
}
