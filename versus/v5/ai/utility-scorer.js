import {clamp, direction, distance, localPoint, worldPoint} from '../../v4/world.js';
import {offsideSnapshot, inPenaltyArea} from '../../v4/rules.js';
import {aerialReach} from '../../v4/aerial.js';
import {usesLongBallPlan} from '../../v4/tactical-plan.js';
import {shotOpportunity} from '../../v4/opportunity.js';
import {dutyFor, passIntentBonus, shotIntentBonus} from '../../v4/execution.js';
import {keeperPassSkill, groundPassSpeed, distributionStyle} from '../../v4/goalkeeper.js';
import {cellAt} from '../spatial/grid.js';
import {readPitch} from '../spatial/awareness.js';
import {weightsFor} from '../tactics/compiler.js';
import {carryPath} from './carry.js';
import {finishingLane,shadowReceivingLane,serviceClearance} from './finishing-lane.js';
import {receiverPreference,rankGroundOutlets} from './receiver-preference.js';
import {finishingPassSpeed,groundFlightSpeed} from '../core/pass-flight.js';
import flightModel from '../tactics/weights/ground-flight.json' with {type:'json'};
import receiverModel from '../tactics/weights/receivers.json' with {type:'json'};

function closestDistance(players, point) {
  let best = Infinity;
  for (const p of players) best = Math.min(best, distance(p, point));
  return best;
}

function pursuitSeconds(p,dx,dy,gap,reach) {
  const speed=(3.4+p.attributes.pace*.043)*(.65+.35*p.fitness/100);
  const toward=clamp((p.vx*dx+p.vy*dy)/Math.max(.01,gap),-speed,speed);
  const accel=(2+p.attributes.acceleration*.045)*(.85+p.attributes.agility*.002);
  const remaining=Math.max(0,gap-reach);
  const accelerate=(speed-toward)/accel, sprintDistance=(speed+toward)*accelerate/2;
  return remaining<sprintDistance?(Math.sqrt(toward*toward+2*accel*remaining)-toward)/accel:
    accelerate+(remaining-sprintDistance)/speed;
}

// Solve |receiver + velocity*t - passer| = ballSpeed*t. A capped lead
// prevents extrapolating a current sprint through the touchline.
function receivingPoint(carrier, receiver, range,firm=false) {
  const skill = carrier.role === 'GK' ? keeperPassSkill(carrier.attributes, range) : carrier.attributes.passing;
  const speed = firm?finishingPassSpeed(skill,range,receiver.attributes.firstTouch):
    groundFlightSpeed(skill, range, carrier.role==='GK', receiver.role === 'GK');
  const dot = (receiver.x - carrier.x) * receiver.vx + (receiver.y - carrier.y) * receiver.vy;
  const speedGap = speed ** 2 - receiver.vx ** 2 - receiver.vy ** 2;
  const denominator = Math.sqrt(Math.max(0, dot * dot + speedGap * range * range)) - dot;
  const lead = clamp(denominator > .01 ? range * range / denominator : range / speed, 0, 2.2);
  return {x:clamp(receiver.x + receiver.vx * lead, .5, 104.5), y:clamp(receiver.y + receiver.vy * lead, .5, 67.5), lead};
}

// The grid ranks areas. For a specific outlet, compare the ball's travel time
// with the earliest defender at the crossing or landing point, in seconds.
// Account for existing momentum and allow a short reaction before pursuit.
function groundLane(defenders, carrier, target, travel) {
  const dx = target.x - carrier.x, dy = target.y - carrier.y;
  const squared = dx * dx + dy * dy;
  const length=Math.max(.01,Math.sqrt(squared));
  let earliest = 2, blocked = false, departure=0;
  for (const p of defenders) {
    const projection = ((p.x - carrier.x) * dx + (p.y - carrier.y) * dy) / Math.max(squared,.01);
    if (projection<0 && (p.vx-carrier.vx)*dx+(p.vy-carrier.vy)*dy<length*3) continue;
    const along=projection*length;
    if (along>0 && along<=3) {
      const lateral=Math.abs((p.x-carrier.x)*dy-(p.y-carrier.y)*dx)/length;
      departure=Math.max(departure,clamp(1-lateral/1.3,0,1)*clamp((3.5-along)/1.5,0,1));
    }
    const fraction = clamp(projection, 0, 1);
    const t = fraction * travel;
    const reaction = Math.min(.22, t);
    const x = p.x + p.vx * reaction, y = p.y + p.vy * reaction;
    const sx=carrier.x+fraction*dx-x, sy=carrier.y+fraction*dy-y;
    const gap = Math.hypot(sx,sy);
    const footReach=.86+.37*clamp((p.attributes.positioning+p.attributes.tackling-90)/110,0,1);
    if (projection >= 0 && projection < 1 && t < .36 && gap < footReach) blocked = true;
    const reach=pursuitSeconds(p,sx,sy,gap,footReach);
    earliest = Math.min(earliest, (gap < footReach ? 0 : reaction + reach) - t);
  }
  return {margin:earliest, blocked, departure};
}

// A ball played just off the marker's shoulder must arrive late enough for
// the runner, but before the defender can cover both ball and shooting line.
function shadowLeadPoint(carrier,receiver,defenders,dir,feet) {
  const gx=dir===1?105:0;
  if(Math.hypot(gx-feet.x,34-feet.y)>24 || distance(carrier,receiver)>38) return null;
  let best=null,bestValue=0;
  for(const [forward,across] of [[0,0],[2,0],[1,-2.5],[1,2.5],[-1,-2],[-1,2]]) {
    const x=feet.x+dir*forward,y=feet.y+across;
    if(x<1 || x>104 || y<1 || y>67 || Math.hypot(gx-x,34-y)>19) continue;
    const target={x,y},gap=distance(carrier,target);
    const travel=gap/finishingPassSpeed(carrier.attributes.passing,gap,receiver.attributes.firstTouch);
    const run=pursuitSeconds(receiver,x-receiver.x,y-receiver.y,distance(receiver,target),.72);
    if(run>travel+.05) continue;
    const lane=groundLane(defenders,carrier,target,travel);
    if(lane.blocked || lane.margin<-.35) continue;
    const opening=shadowReceivingLane(defenders,dir,x,y,Math.min(1,travel));
    const value=opening*clamp((lane.margin+.35)/.7,0,1)*clamp((travel-run+.2)/.45,0,1);
    if(value>bestValue) {bestValue=value;best={x,y,lead:travel,shadowLead:true};}
  }
  return best;
}

function throughOption(state,carrier,receiver,defenders,line,skill,utility,field,play) {
  const side=carrier.side,at=localPoint(receiver,side,state),origin=localPoint(carrier,side,state);
  if (at.x<42 || at.x<origin.x+2 || at.x>99 || line-at.x>13 ||
      !['ST','LW','RW','CM'].includes(receiver.role) && play?.actors.runner!==receiver.key) return null;
  const dir=direction(side,state);
  if (receiver.vx*dir<-.7 || receiver.fitness<24) return null;
  const overlap=play?.kind==='overlap' && play.actors.runner===receiver.key;
  const kind=overlap?(play.inside?'underlap':'overlap'):receiver.role==='ST'?'behind':'run_ahead_of_the_ball';
  const x=Math.min(101.5,at.x+flightModel.runLead[kind]);
  if(x<line+.5 || x<at.x+2) return null;
  const y=clamp(at.y+clamp(receiver.vy*dir,-3.5,3.5),2,66);
  const target=worldPoint({x,y},side,state),d=distance(carrier,target);
  if(d>50+(carrier.attributes.vision-75)*.14) return null;
  const travel=d/groundFlightSpeed(skill,d,carrier.role==='GK',false);
  const runnerTime=pursuitSeconds(receiver,target.x-receiver.x,target.y-receiver.y,distance(receiver,target),.72);
  if(runnerTime>travel+.1) return null;
  const lane=groundLane(defenders,carrier,target,travel);
  if(lane.blocked || lane.margin<-.22) return null;
  const cell=cellAt(target.x,target.y), threat=field.threat[side][cell],control=side===0?field.control[cell]:1-field.control[cell];
  const opening=clamp((x-line)/6,0,1)*clamp((48-Math.abs(y-34))/32,0,1);
  const gain=field.threat[side][cell]-field.threat[side][cellAt(receiver.x,receiver.y)];
  const w=receiverModel.lineRun.weights;
  const logOdds=w[0]+w[1]*clamp(receiver.vx*dir,-10,10)/5+w[2]*(line-at.x)/8+
    w[3]*distance(carrier,receiver)/25+w[4]*Math.abs(at.y-34)/25;
  return {type:'pass',to:receiver.key,target,intent:'throughBall',onside:true,leadSeconds:travel,margin:lane.margin,
    utility:utility+.25+opening*.95+gain*2+clamp(lane.margin,-.3,.65)+clamp(travel-runnerTime,-.2,.45)+.75*clamp(logOdds,-5,2.5),
    spatial:{control,threat,openness:field.openness[side][cell],runnerArrival:runnerTime,flightSeconds:travel,
      lineDepth:line,forwardLead:x-at.x,runLogOdds:logOdds},reason:'接应者出球时在合法位置，比较其启动速度、前插时间、穿越防线的球路和身后空间'};
}

function aerialMatchup(state, defenders, receiver, target, travel) {
  let rival = null, cost = 0;
  for (const p of defenders) {
    const lead = Math.min(.65,travel);
    const gap = Math.hypot(target.x-p.x-p.vx*lead,target.y-p.y-p.vy*lead);
    const radius = 2.5+travel*(3.4+p.attributes.pace*.043)*.55;
    const pressure = clamp(1-gap/radius,0,1);
    if (!pressure) continue;
    const keeper = p.role==='GK' && inPenaltyArea(target,p.side,state);
    const reachGap = aerialReach(receiver)-aerialReach(p,keeper);
    const headingGap = receiver.attributes.heading-(keeper?p.attributes.goalkeeping:p.attributes.heading);
    const edge = clamp(reachGap*2.6+headingGap*.025,-1.5,1.5);
    const challenge = pressure*(1.65-edge);
    if (challenge > cost) {
      cost = challenge;
      rival = {rival:p.key,pressure,reachGap,headingGap,band:edge>.25?'favorable':edge<-.25?'unfavorable':'even'};
    }
  }
  return {...(rival ?? {rival:null,band:'free'}),cost};
}

export function actionCandidates(state, carrier, {field=readPitch(state), allowTargetBall=true, restartType=null} = {}) {
  const side = carrier.side, weights = weightsFor(state, side), tactics = weights.tactics;
  const attackDirection=direction(side,state);
  const teammates = state.players.filter(p => p.active && p.side === side && p !== carrier);
  const defenders = state.players.filter(p => p.active && p.side !== side);
  const pressure = closestDistance(defenders, carrier);
  const origin = localPoint(carrier, side, state), originCell = cellAt(carrier.x, carrier.y);
  const goal = worldPoint({x:105, y:34}, side, state), goalRange = distance(carrier, goal);
  const currentValue = field.threat[side][originCell];
  const progress = state.progress;
  const urgency = progress?.side === side ? clamp((state.time-progress.at-5)/8,0,1) : 0;
  const stalled = state.ball.carryMark ? state.time - state.ball.carryMark.at : 0;
  const path = carryPath(state,carrier,defenders,field);
  const carry = 1.35 + .23 * Math.min(pressure, 10) + .20 * Math.min(8,path.laneSpace) - .4 * Math.max(0, stalled - 2)
    - clamp((origin.x - 91) / 10, 0, 1) + (carrier.attributes.dribbling - 75) * .012;
  const candidates = [{type:'carry', target:path.target, utility:carrier.role === 'GK' ? -5 : carry,
    spatial:{pressureMetres:pressure,runningLaneMetres:path.laneSpace},reason:'比较前方与斜向带球通道、贴防距离和连续带球时间'}];
  const offside = ['goalKick','corner','throwIn'].includes(restartType) ? [] : offsideSnapshot(state, carrier).candidates;
  const duty = dutyFor(state, carrier);
  const play = state.brain.plays.find(p => p.side === side && p.attack);
  const direct = usesLongBallPlan(state,side) || carrier.role === 'GK' && distributionStyle(state,side,tactics) === 'direct';
  const depths=defenders.map(p=>localPoint(p,side,state).x).sort((a,b)=>b-a);
  const line=Math.max(52.5,origin.x,depths[1]??105);
  for (const receiver of teammates) {
    const range = distance(carrier, receiver);
    if (range < 1.5 || range > 76 || offside.includes(receiver.key)) continue;
    const feet=receivingPoint(carrier,receiver,range);
    const lead=!restartType && origin.x>65 && carrier.role!=='GK' && dutyFor(state,receiver)==='shadowStriker' &&
      shadowLeadPoint(carrier,receiver,defenders,attackDirection,receivingPoint(carrier,receiver,range,true));
    const points=lead?[feet,lead]:[feet];
    const assignment=receiver.task?.secondOutlet;
    const first=!restartType && assignment?.carrier===carrier.key && teammates.find(p=>p.key===assignment.first);
    const secondary=first && serviceClearance(defenders,carrier,first.x,first.y)<.28;
    if(secondary && distance(feet,receiver.task.target)>.65) {
      const target=receiver.task.target,range=distance(carrier,target);
      const travel=range/groundFlightSpeed(carrier.attributes.passing,range,false,false);
      const run=pursuitSeconds(receiver,target.x-receiver.x,target.y-receiver.y,distance(receiver,target),.72);
      if(run<=travel) points.push({...target,lead:travel,secondRun:true});
    }
    for(const point of points) {
      const target = {x:point.x, y:point.y};
      const local = localPoint(target, side, state), dx = local.x - origin.x;
      const cell = cellAt(target.x, target.y), control = side === 0 ? field.control[cell] : 1 - field.control[cell];
      const open = field.openness[side][cell], receiverSpace = closestDistance(defenders, target);
      const spatial={control,openness:open,threat:field.threat[side][cell],receiverSpaceMetres:receiverSpace};
      const advance = clamp(dx / 21, -1, 1.5);
      const gain = field.threat[side][cell] - currentValue;
      const switchSide = Math.abs(local.y - origin.y) > 25 && pressure < 6;
      const cutback = origin.x > 78 && Math.abs(origin.y - 34) > 12 && local.x > 76 && Math.abs(local.y - 34) < 11 && dx < 3;
      const intent = point.secondRun ? 'secondOutlet' : point.shadowLead ? 'leadToFinish' : cutback ? 'cutback' : switchSide ? 'switch' : dx < -3 ? 'layoff' : dx <= 3 ? 'square' : 'forward';
      const tacticalBias = passIntentBonus(tactics, carrier, receiver, local, origin, pressure, duty);
      const passSkill = carrier.role === 'GK' ? keeperPassSkill(carrier.attributes,range) : carrier.attributes.passing;
      const flightRange=distance(carrier,target);
      const travel = point.shadowLead?point.lead:flightRange / groundFlightSpeed(passSkill,flightRange,carrier.role==='GK',receiver.role === 'GK');
      const {margin,blocked,departure} = groundLane(defenders,carrier,target,travel);
      const sequence = play?.nextPass?.[0] === carrier.key && play.nextPass[1] === receiver.key ? .72 : 0;
      let utility = .88 + .58 * control + open * .65 + .10 * Math.min(receiverSpace, 9)
        + advance * weights.advance * .68 + gain * 1.7 + tacticalBias + sequence - Math.max(0, range - 21) * .034;
      utility += (cutback ? .85 : 0) + (switchSide ? .36 : 0) + (pressure < 3.5 ? .4 : 0);
      utility += urgency * clamp(dx/9,-.4,.55);
      if (local.x > 78 && Math.abs(local.y-34) < 16 && (dx>0 || cutback)) {
        const window = clamp((local.x-76)/16,0,1) * clamp((receiverSpace-1)/4,0,1);
        utility += .95 * window * clamp(margin+.35,0,1);
      }
      if (local.x < 18 && dx < -1) {
        const projectedY = local.y - (local.y - origin.y) * local.x / dx;
        utility -= 2.6 * clamp((6 - Math.abs(projectedY - 34)) / 4, 0, 1);
      }
      const visibleRange=(switchSide?57:48)+(carrier.attributes.vision-75)*.12;
      if (!blocked && range <= visibleRange) {
        // Extra seconds after the receiver can already settle the ball have
        // diminishing value. Otherwise a free centre-back outbids every exit.
        const safety=margin<0?Math.max(-1.6,margin)*2.6/weights.risk:1.1*margin/(.45+margin);
        let finish=0;
        let shadowDelivery=0;
        if (!restartType && origin.x>65 && Math.hypot(105-local.x,34-local.y)<=19) {
          const duty=dutyFor(state,receiver);
          if (duty==='shadowStriker' || duty==='insideForward') {
            const facing=Math.cos(receiver.facing-Math.atan2(goal.y-target.y,goal.x-target.x));
            if(duty==='shadowStriker') {
              const arrivalLane=shadowReceivingLane(defenders,attackDirection,target.x,target.y,Math.min(1,travel));
              shadowDelivery=arrivalLane*clamp((facing+.1)/.65,0,1)*clamp((margin+.4)/.7,0,1)*clamp((receiverSpace-.7)/1.7,0,1);
              finish=3*shadowDelivery;
            } else {
              finish=finishingLane(defenders,attackDirection,target.x,target.y)*clamp((facing-.15)/.55,0,1)
                *clamp((margin+.12)/.5,0,1)*clamp((receiverSpace-1)/2,0,1);
            }
          }
        }
        let secondValue=0;
        if(secondary && margin>-.12) {
          const opening=finishingLane(defenders,attackDirection,target.x,target.y,Math.min(.65,travel));
          const facing=Math.cos(receiver.facing-Math.atan2(goal.y-target.y,goal.x-target.x));
          secondValue=serviceClearance(defenders,carrier,target.x,target.y)*clamp((margin+.12)/.6,0,1)
            *clamp((receiverSpace-.8)/2,0,1)*(.55+1.65*opening*clamp((facing+.35)/.95,0,1));
          spatial.secondOutletValue=secondValue;
        }
        candidates.push({type:'pass', to:receiver.key, target, utility:utility+safety+finish+secondValue,
          spatial:{...spatial,...(finish?{finishingWindow:finish}:{}),...(shadowDelivery?{shadowDelivery}:{})}, tacticalBias, margin, leadSeconds:point.lead,
          receiverPreference:receiverPreference(carrier,receiver,defenders,range,attackDirection,origin.x),
          intent, onside:true, reason:secondValue>0?'首选球路受阻，比较第二接应点的到达时间和射门线路':'比较接球点控场、传球阴影、推进收益和接应职责'});
      }
      if (point.shadowLead || point.secondRun) continue;
      if (!restartType) {
        const through=throughOption(state,carrier,receiver,defenders,line,passSkill,utility,field,play);
        if (through) candidates.push(through);
      }
      const cross = origin.x > 61 && Math.abs(origin.y - 34) > 12 && local.x > 77 && Math.abs(local.y - 34) < 15;
      const playingKeeper = carrier.role === 'GK' && duty === 'ballPlayingGoalkeeper';
      const targetBall = allowTargetBall && origin.x < 67 && range > 24 && (direct || tactics.buildUpOutlet === 'target' || carrier.role === 'GK' && pressure < 5)
        && (receiver.role === 'ST' || dutyFor(state, receiver) === 'targetForward');
      if (!cross && !targetBall) continue;
      const airTravel=Math.max(1.3,flightRange/groundPassSpeed(passSkill,flightRange,false));
      const matchup = aerialMatchup(state,defenders,receiver,target,airTravel);
      const crossingBias = tactics.crossing === 'increase' ? .6 : tactics.crossing === 'reduce' ? -.8 : 0;
      const loftUtility = utility + (1 - open) * 1.3 - .8 - matchup.cost
        + (cross ? crossingBias-1.5*departure : .28 * weights.advance) + (playingKeeper && direct ? 1.3 : 0)
        + (carrier.role === 'GK' && pressure < 3 ? .9 : 0);
      candidates.push({type:'pass', to:receiver.key, target, utility:loftUtility, trajectory:'loft',
        matchup, spatial:{...spatial,crossDeparturePressure:cross?departure:0}, leadSeconds:point.lead, intent:cross ? 'cross' : 'targetBall', onside:true,
        reason:cross ? '地面传球受阻时比较传中落点、接应空间和头球能力' : '比较越过压迫线的高球与地面出球'});
    }
  }
  if (!restartType) rankGroundOutlets(candidates);
  if (carrier.role==='GK' && !candidates.some(c=>c.type==='pass')) {
    // All intended receivers are screened or offside. Punt into an open
    // channel; the normal flight and second-ball rules determine possession.
    const channelY=origin.y<34?12:56;
    const target=worldPoint({x:clamp(origin.x+42,8,99),y:channelY},side,state);
    candidates.push({type:'pass',to:null,target,trajectory:'loft',intent:'clearance',utility:0,
      reason:'地面出球受阻，门将把球踢向边路纵深，队友争取第二落点'});
  }
  if (goalRange < 34 && origin.x > 71) {
    const shot = shotOpportunity(state, carrier), tacticalBias = shotIntentBonus(tactics, goalRange, duty);
    const evidence = shot.evidence;
    const opening = evidence.blockers.length ? 0 : clamp((evidence.angleDegrees-12)/22,0,1)
      * clamp((29-goalRange)/13,0,1) * (1-.5*evidence.keeperCoverage);
    candidates.push({type:'shot', target:shot.target, utility:shot.utility + tacticalBias + opening*(.8+urgency*.4), tacticalBias,
      reason:shot.reason, opportunity:shot.evidence});
  }
  return candidates.sort((a, b) => b.utility - a.utility);
}
