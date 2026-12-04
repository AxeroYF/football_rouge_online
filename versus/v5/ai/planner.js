import {clamp, direction, distance, localPoint, playerByKey, worldPoint} from '../../v4/world.js';
import {dutyFor,roleTask} from '../../v4/execution.js';
import {weightsFor} from '../tactics/compiler.js';
import {cellAt} from '../spatial/grid.js';
import {readPitch} from '../spatial/awareness.js';
import {counterPressActive, phaseFor, possessionSide, pressingTrigger} from './phase-machine.js';
import {updatePlay} from './play-director.js';
import {playAssignment} from './plays/patterns.js';
import {keeperTask} from './goalkeeper.js';
import {arrivalSupport} from './arrival-support.js';
import {secondOutlet} from './second-outlet.js';
import {finishingLane,shadowReceivingLane} from './finishing-lane.js';
import phaseGeometry from '../tactics/weights/phase-shape.json' with {type:'json'};

const offsets = [[0,0],[-4,0],[4,0],[0,-5],[0,5],[-4,-4],[-4,4],[4,-4],[4,4]];
const shadowOffsets=[...offsets,[0,-9],[0,9],[4,-8],[4,8],[-4,-8],[-4,8]];
const layer = {CB:0, LB:2, RB:2, DM:7, CM:13, LW:17, RW:17, ST:23};
const backLine = new Set(['CB','LB','RB']);

export function createBrain() {
  return {phases:['PROGRESSION','MID_LOW_BLOCK'], plays:[], playSerial:0, cooldown:{}, summary:null,
    lastTick:-1, nextTick:0, holder:null, mode:null, flightId:null, restart:-1, period:0, third:-1,
    activeCount:0, planModes:[null,null]};
}

function decisionDue(state, third, activeCount) {
  const b = state.brain, ball = state.ball;
  return state.tick >= b.nextTick || b.plays.some(play=>state.tick>=play.untilTick) || b.holder !== ball.holder || b.mode !== ball.mode ||
    b.flightId !== (ball.flight?.decisionId ?? null) || b.restart !== state.restartSerial ||
    b.period !== state.clock.period || b.third !== third || b.activeCount !== activeCount ||
    b.planModes[0] !== state.activePlans[0] || b.planModes[1] !== state.activePlans[1];
}

function nearestFieldPlayer(team, point) {
  let nearest = null, best = Infinity;
  for (const p of team) {
    if (p.role === 'GK') continue;
    const d = distance(p, point);
    if (d < best) {nearest = p; best = d;}
  }
  return nearest;
}

function context(state, side, owner, teams, field) {
  const own = teams[side], opponents = teams[1-side], ball = localPoint(state.ball, side, state);
  const depths = opponents.map(p => localPoint(p, side, state).x).sort((a,b) => b-a);
  const ballSide = ball.y < 34 ? -1 : 1, carrier = playerByKey(state, state.ball.holder);
  const flight = state.ball.flight, heading = direction(side, state);
  const target = flight ? flight.receivePoint ?? flight.target : state.ball;
  const interceptor = nearestFieldPlayer(own, target);
  const outlets = carrier?.side === side ? own.filter(p => p!==carrier && ['DM','CM','LB','RB'].includes(p.role))
    .sort((a,b) => distance(a,carrier)-distance(b,carrier)).slice(0,2) : [];
  const phase = state.brain.phases[side];
  const observed=phaseGeometry.centerFromBall[phase];
  const center=(coordinate,[intercept,slope,low,high])=>intercept+slope*clamp(coordinate,low,high);
  const ctx={state, side, owner, own, opponents, ball, carrier, ballSide, field,
    weights:weightsFor(state, side), phase, geometry:phaseGeometry.metresAt105x68[phase], direction:heading,
    centerX:center(ball.x-52.5,observed.longitudinal),centerY:center(ball.y-34,observed.lateral),
    onside:Math.max(52.5, ball.x, depths[1] ?? 105), interceptor, outlets,
    challenger:nearestFieldPlayer(own, state.ball)};
  if (flight?.side===side && flight.intent==='targetBall') {
    const at=localPoint(flight.receivePoint??flight.target,side,state);
    const point={x:clamp(at.x-6,4,100),y:clamp(at.y+(at.y<34?5:-5),3,65)};
    const options=own.filter(p=>p.key!==flight.to && p.key!==flight.from && ['CM','DM','LW','RW','ST'].includes(p.role));
    ctx.secondSupport={point,player:nearestFieldPlayer(options,worldPoint(point,side,state))};
  }
  if (side!==owner && ball.x<49) ctx.marks=assignMarks(ctx);
  return ctx;
}

const task = (type, x, y, reason, partners = []) => ({type, target:{x,y}, reason, partners});

function bestSupport(ctx, p, anchor, finish=0,shadow=false) {
  const {state, own, side, weights, field, onside, ball} = ctx;
  let best = -Infinity, targetX = anchor.x, targetY = anchor.y;
  const from = localPoint(p, side, state);
  for (const [dx,dy] of shadow?shadowOffsets:offsets) {
    const x = clamp(anchor.x + dx, 2, Math.min(100, onside - .5)), y = clamp(anchor.y + dy, 2, 66);
    const worldX = ctx.direction === 1 ? x : 105-x, worldY = ctx.direction === 1 ? y : 68-y;
    const cell = cellAt(worldX, worldY);
    const control = side === 0 ? field.control[cell] : 1-field.control[cell];
    let closestSquared = 144;
    for (const q of own) {
      if (q === p) continue;
      const sx = q.x - worldX, sy = q.y - worldY;
      closestSquared = Math.min(closestSquared, sx*sx + sy*sy);
    }
    const d = Math.hypot(from.x-x, from.y-y);
    const freeTime = Math.min(1.8,Math.sqrt(field.arrivals[1-side][cell]));
    let shootingLane=0;
    if(finish) {
      shootingLane=finishingLane(ctx.opponents,ctx.direction,worldX,worldY);
      if(shadow) {
        // Prefer a pocket the runner and the delivery can reach before the
        // defence recovers. A longer diagonal gives the marker time to screen.
        const serviceSeconds=Math.hypot(x-ball.x,y-ball.y)/13;
        const arrival=clamp(Math.max(d/5,serviceSeconds),.2,1);
        const future=shadowReceivingLane(ctx.opponents,ctx.direction,worldX,worldY,arrival);
        shootingLane=.45*shootingLane+1.6*future-.65*clamp(serviceSeconds-.8,0,1.3);
      }
    }
    const value = control * .58 + freeTime*.42 + field.threat[side][cell] * weights.advance + field.openness[side][cell] * .65
      + Math.sqrt(closestSquared) * .045 - d * (.012 + (100-p.fitness)*.00018)
      - (Math.abs(dx)+Math.abs(dy))*.022 - Math.max(0, 5-Math.hypot(x-ball.x,y-ball.y))*.13
      + finish*shootingLane;
    if (value > best) {best=value; targetX=x; targetY=y;}
  }
  return {x:targetX, y:targetY};
}

function attackShape(ctx, p) {
  const {ball, weights, phase} = ctx;
  const transition = phase === 'ATTACK_TRANSITION' ? 5 * weights.run : 0;
  // Apply the phase span to formation slots. Keep the selected shape and
  // tactical width visible when several teams share the same phase target.
  const lengthScale = .18 + .82*ctx.geometry.length/52;
  const widthScale = ctx.geometry.width/50 * (.73+.33*weights.width);
  let x = ctx.centerX + (p.anchor.x-49)*lengthScale + transition + (weights.tactics.mentality-.5)*9;
  let y = ctx.centerY + (p.anchor.y-34)*widthScale;
  const holds = p.role === 'CB' || p.role === 'DM' && weights.tactics.restDefense === 'conservative';
  if (holds) x = Math.min(x, Math.max(ctx.centerX-ctx.geometry.length/2-2, ball.x-12));
  const outletIndex = ctx.outlets.indexOf(p);
  if (outletIndex >= 0 && !holds) {
    const lateral = ball.y < 14 ? 1 : ball.y > 54 ? -1 : p.anchor.y < 34 ? -1 : 1;
    const lead = outletIndex === 0 ? -6.5 : 7;
    x = x*.35 + (ball.x+lead)*.65;
    y = y*.35 + (ball.y+lateral*(outletIndex === 0 ? 9 : 13))*.65;
  }
  const type = holds ? 'hold' : ['LW','RW'].includes(p.role) ? 'width' : p.role === 'ST' ? 'run' : 'support';
  const base = roleTask(ctx.state, p, task(type, x, y, '按职责、球的位置和全队进攻阶段形成接应角度'), ball, true);
  const duty=dutyFor(ctx.state,p);
  if (ctx.carrier?.side===ctx.side && duty==='advancedForward' && ball.x>75 && Math.abs(ball.y-34)>12) {
    // A wide pass can be delivered before the carrier reaches the byline.
    // Stretch the last line until the delivery turns into a cutback.
    const targetDepth=Math.min(ball.x+10,94,ctx.onside-.5);
    const earlyService=clamp((92-ball.x)/7,0,1);
    base.target.x+=Math.max(0,targetDepth-base.target.x)*earlyService;
  }
  let finish=0;
  if ((duty==='shadowStriker' || duty==='insideForward') && base.type!=='hold') {
    // Arrive behind the first striker or cut in from the far side. A winger
    // on the carrier's flank still offers width for the short combination.
    let service=ctx.carrier?.side===ctx.side?ball:null;
    const flight=ctx.state.ball.flight;
    if(!service && duty==='shadowStriker' && flight?.side===ctx.side && flight.kind==='pass' &&
        flight.to && flight.to!==p.key && !flight.restartType && flight.trajectory==='ground') {
      // Keep the second runner moving while the ground pass is on its way to
      // a teammate. Explicit receiving and coordinated play tasks take priority.
      service=localPoint(flight.receivePoint??flight.target,ctx.side,ctx.state);
    }
    if (service && (duty==='shadowStriker' || (p.anchor.y-34)*(service.y-34)<0 || Math.abs(service.y-34)<9)) {
      finish=clamp((service.x-63)/17,0,1);
      const depth=duty==='shadowStriker'?clamp(service.x+15,89,96)-clamp((service.x-91)/6,0,1)*4:clamp(service.x+13,89,96);
      const flank=Math.abs(service.y-34)<3?Math.sign(p.anchor.y-34):Math.sign(service.y-34);
      const lane=duty==='shadowStriker'?34+flank*5:34+Math.sign(p.anchor.y-34)*6;
      base.target.x+=Math.max(0,Math.min(depth,ctx.onside-.5)-base.target.x)*finish;
      base.target.y+=(lane-base.target.y)*finish;
    }
  }
  base.target = bestSupport(ctx, p, base.target,finish,duty==='shadowStriker' && finish>0);
  return base;
}

function defensiveSlot(ctx,p) {
  const {ball,weights}=ctx;
  const tactics=weights.tactics;
  const strategy=tactics.lineStrategy==='drop'?-3:tactics.lineStrategy==='offside'&&ball.x>23?3:0;
  const lineSpan = ctx.geometry.length * (1.12-.21*weights.compactness);
  const depth = clamp(ctx.centerX-lineSpan/2+(weights.depth-.5)*13+strategy,3.5,55);
  const x = depth + layer[p.role]/23 * lineSpan;
  const width=tactics.defensiveWidth==='protectCenter'?.88:tactics.defensiveWidth==='forceWide'?1.1:1;
  const y = ctx.centerY + (p.anchor.y-34) * ctx.geometry.width/50 * (1.12-.2*weights.compactness)*width;
  return {x,y,depth};
}

function assignMarks(ctx) {
  const {ball,state,side,weights:{tactics}}=ctx;
  const threshold=tactics.marking==='man'?21:tactics.marking==='zonal'?9:16;
  const pairs=[];
  for (const q of ctx.opponents) {
    if (q.role==='GK'||q===ctx.carrier) continue;
    const rival=localPoint(q,side,state);
    if (rival.x>=ball.x+8) continue;
    const priority=tactics.defensiveFocus==='striker'&&q.role==='ST'||tactics.defensiveFocus==='creator'&&['CM','DM'].includes(q.role)||
      tactics.defensiveFocus==='wide'&&['LW','RW'].includes(q.role);
    for (const p of ctx.own) {
      if (!backLine.has(p.role)) continue;
      const at=defensiveSlot(ctx,p);
      const cost=Math.abs(rival.y-at.y)*.8+Math.abs(rival.x-at.x)*.45-(priority?3.5:0)-(p.task?.targetPlayer===q.key?1.8:0);
      if (cost<threshold) pairs.push({p,q,rival,cost});
    }
  }
  pairs.sort((a,b)=>a.cost-b.cost);
  const marks=new Map(),covered=new Set();
  for (const pair of pairs) if (!marks.has(pair.p.key)&&!covered.has(pair.q.key)) {
    marks.set(pair.p.key,pair);covered.add(pair.q.key);
  }
  return marks;
}

function defendShape(ctx, p) {
  const {ball,state,weights:{tactics}}=ctx;
  const {x,y,depth}=defensiveSlot(ctx,p),mark=ctx.marks?.get(p.key);
  if (mark && mark.q.key!==ctx.watchedRunner) {
    const lineFloor=tactics.lineStrategy==='offside'&&ball.x>23?Math.max(2,depth-2):2;
    const assignment=task('mark',clamp(mark.rival.x-1.5,lineFloor,x+4),y*.25+mark.rival.y*.75,
      '跟住本侧接应者并保留球门侧距离',[mark.q.key]);
    assignment.targetPlayer=mark.q.key;
    return assignment;
  }
  return roleTask(state, p, task('recover', x, y, '随本队防线同步横移，回到本方防守层次'), ball, false);
}

function ballTask(ctx, p) {
  const {state, side, ball, carrier, owner, phase, challenger, interceptor} = ctx;
  const flight = state.ball.flight;
  if (state.shootout?.current && p.key !== state.shootout.current.keeper) {
    const at = localPoint(p, side, state);
    return task('shootoutWait', at.x, at.y, '点球大战中等待本轮结束');
  }
  if (p === carrier) {
    if (p.control && state.time < p.control.until) {
      const point = localPoint(p.control.target,side,state);
      return task('secure',point.x,point.y,p.control.keeperHands ? '门将持球观察' : '完成第一脚控制，观察最近的接应角度');
    }
    const carryTarget = state.ball.carryTurn ?? state.ball.carryTarget;
    const turn = carryTarget && localPoint(carryTarget, side, state);
    const x = Math.min(101, ball.x+8), y = 34 + (ball.y-34) * (ball.x > 72 ? .79 : .96);
    return task('carry', turn?.x ?? x, turn?.y ?? y, '控制球后朝可推进的纵深移动');
  }
  if (flight?.to === p.key) {
    const at = localPoint(flight.receivePoint ?? flight.target, side, state);
    return task('receive',at.x,at.y,'对准已经出脚的球接应',[flight.from]);
  }
  if (p===ctx.secondSupport?.player) {
    const point=ctx.secondSupport.point;
    return task('secondSupport',point.x,point.y,'向支点侧后方接应争顶后的摆渡或第二落点',[flight.to]);
  }
  if (p===ctx.arrivalSupport?.player) {
    const run=ctx.arrivalSupport.run;
    return {...task('support',Math.min(run.target.x,ctx.onside-.5),run.target.y,'队友接地面球前，提前移动到斜向接应位置',[run.receiver]),anticipation:run};
  }
  if(ctx.secondOutlet?.player===p) {
    const outlet=ctx.secondOutlet,point=localPoint(outlet.target,side,state);
    return {...task('support',point.x,point.y,'第一接应点的地面线路被封，移动到另一条可达线路',[carrier.key,outlet.first]),
      secondOutlet:{carrier:carrier.key,first:outlet.first}};
  }
  if (p.role === 'GK') return keeperTask(ctx, p);
  if (state.ball.mode === 'loose' && interceptor === p) {
    return task('chase',ball.x + state.ball.vx*ctx.direction*.28,ball.y + state.ball.vy*ctx.direction*.28,'争夺下一处可达的自由球');
  }
  if (side !== owner && flight?.kind === 'pass' && interceptor === p) {
    const arrival = localPoint(flight.receivePoint ?? flight.target, side, state);
    const destination = flight.receivePoint ?? flight.target;
    const remaining = Math.max(0, flight.endsAt-state.time);
    const reachable = distance(p,destination) < .8 + remaining * (3.4+p.attributes.pace*.043);
    if (reachable) return task('mark', arrival.x, arrival.y, '在来球到达前能够接近落点，尝试截断传球');
    return task('screen', arrival.x-3, arrival.y+(34-arrival.y)*.12, '来不及先触球，站到接应者与球门之间');
  }
  if (challenger === p && carrier && side !== owner) {
    const d = distance(p, carrier);
    const counterPress=counterPressActive(state,side),tactics=ctx.weights.tactics;
    const triggered=pressingTrigger(state,side,tactics,ball);
    const radius = phase === 'HIGH_PRESS' ? 24 : counterPress ? 20 : 13;
    if (d < radius) {
      const cover = ctx.own.some(q => q !== p && q.role !== 'GK' && distance(q,p) < 13 &&
        (q.x-p.x)*ctx.direction < 1);
      const high = phase === 'HIGH_PRESS' || counterPress;
      const exposed = !carrier.control && (carrier.nextDecision-state.time > .35 || carrier.fitness < 35);
      const challenge = p.nextTackle <= state.time && (triggered && tactics.pressAssignment!=='screen' && cover && (high || exposed) || ball.x < 15 && Math.abs(ball.y-34) < 12);
      if (challenge) return task('press',ball.x,ball.y,'具备身后保护或对手已进入门前，迎向持球人',[carrier.key]);
      const standOff = high ? 1.75 : 2.6 + (1-ctx.weights.press)*1.2;
      return task('screen',ball.x-standOff,ball.y+(34-ball.y)*.065,'留出转身距离，挡住通向球门的线路',[carrier.key]);
    }
  }
  return null;
}

function assign(ctx, p, play) {
  const {state, side} = ctx;
  const priority = ballTask(ctx, p);
  const pattern = play && playAssignment(play,p,ctx);
  let choice = priority ?? pattern;
  if (pattern && priority?.type === 'press') choice = pattern;
  choice ??= side === ctx.owner ? attackShape(ctx,p) : defendShape(ctx,p);
  const point = choice.target;
  let x = clamp(point.x,.3,104.7);
  if (play?.attack && choice.playId && choice.type !== 'receive') x = Math.min(x,ctx.onside-.4);
  choice.target = worldPoint({x, y:clamp(point.y,.3,67.7)},side,state);
  choice.since = p.task?.type === choice.type && p.task?.playId === choice.playId ? p.task.since ?? state.time : state.time;
  choice.until = state.time + .4;
  p.task = choice;
}

export function planTeamMovement(state, report) {
  const third = Math.min(2, Math.floor(state.ball.x/35));
  let count = 0;
  for (const p of state.players) if (p.active) count++;
  if (!decisionDue(state,third,count)) return null;
  const field = readPitch(state), owner = possessionSide(state), b = state.brain;
  const teams = [[],[]];
  for (const p of state.players) {
    if (p.active) teams[p.side].push(p);
    else p.task = task(p.status, p.x, p.y, '当前未在场上');
  }
  for (let side=0; side<2; side++) {
    b.phases[side] = phaseFor(state,side,owner,b.phases[side]);
    const ctx = context(state,side,owner,teams,field);
    const play = updatePlay(ctx,report);
    ctx.watchedRunner=play?.watchedRunner;
    ctx.arrivalSupport=arrivalSupport(ctx,play);
    ctx.secondOutlet=secondOutlet(ctx,play);
    for (const p of ctx.own) assign(ctx,p,play);
  }
  const ball = state.ball, cell = cellAt(ball.x,ball.y);
  b.summary = {cell, homeControl:field.control[cell], threat:field.threat[owner][cell], side:owner, tick:state.tick};
  Object.assign(b,{lastTick:state.tick, nextTick:state.tick+2, holder:ball.holder, mode:ball.mode,
    flightId:ball.flight?.decisionId ?? null, restart:state.restartSerial, period:state.clock.period,
    activeCount:count, third, planModes:[...state.activePlans]});
  return field;
}
