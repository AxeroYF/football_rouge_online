import {clamp, distance, localPoint, worldPoint} from '../../v4/world.js';
import {offsideSnapshot} from '../../v4/rules.js';
import {shotOpportunity} from '../../v4/opportunity.js';
import {dutyFor, passIntentBonus, shotIntentBonus} from '../../v4/execution.js';
import {keeperPassSkill, groundPassSpeed, distributionStyle} from '../../v4/goalkeeper.js';
import {cellAt} from '../spatial/grid.js';
import {readPitch} from '../spatial/awareness.js';
import {weightsFor} from '../tactics/compiler.js';
import {carryPath} from './carry.js';

function closestDistance(players, point) {
  let best = Infinity;
  for (const p of players) best = Math.min(best, distance(p, point));
  return best;
}

// Solve |receiver + velocity*t - passer| = ballSpeed*t. A capped lead
// prevents extrapolating a current sprint through the touchline.
function receivingPoint(carrier, receiver, range) {
  const skill = carrier.role === 'GK' ? keeperPassSkill(carrier.attributes, range) : carrier.attributes.passing;
  const speed = groundPassSpeed(skill, range, receiver.role === 'GK');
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
  let earliest = 2, blocked = false;
  for (const p of defenders) {
    const projection = ((p.x - carrier.x) * dx + (p.y - carrier.y) * dy) / Math.max(squared,.01);
    const fraction = clamp(projection, 0, 1);
    const t = fraction * travel;
    const reaction = Math.min(.22, t);
    const x = p.x + p.vx * reaction, y = p.y + p.vy * reaction;
    const gap = Math.hypot(carrier.x + fraction * dx - x, carrier.y + fraction * dy - y);
    if (projection >= 0 && projection < 1 && t < .36 && gap < .95) blocked = true;
    const speed = (3.4 + p.attributes.pace * .043) * (.65 + .35 * p.fitness / 100);
    const reach = Math.max(0, gap - .72) / speed;
    earliest = Math.min(earliest, (gap < .72 ? 0 : reaction + reach) - t);
  }
  return {margin:earliest, blocked};
}

export function actionCandidates(state, carrier, {field=readPitch(state), allowTargetBall=true, goalKick=false} = {}) {
  const side = carrier.side, weights = weightsFor(state, side), tactics = weights.tactics;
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
  const candidates = [{type:'carry', target:path.target, utility:carrier.role === 'GK' ? -5 : carry, reason:'比较前方与斜向带球通道、贴防距离和连续带球时间'}];
  const offside = goalKick ? [] : offsideSnapshot(state, carrier).candidates;
  const duty = dutyFor(state, carrier);
  const play = state.brain.plays.find(p => p.side === side && p.attack);
  for (const receiver of teammates) {
    const range = distance(carrier, receiver);
    if (range < 1.5 || range > 76 || offside.includes(receiver.key)) continue;
    const point = receivingPoint(carrier, receiver, range);
    const target = {x:point.x, y:point.y};
    const local = localPoint(target, side, state), dx = local.x - origin.x;
    const cell = cellAt(target.x, target.y), control = side === 0 ? field.control[cell] : 1 - field.control[cell];
    const open = field.openness[side][cell], receiverSpace = closestDistance(defenders, target);
    const advance = clamp(dx / 21, -1, 1.5);
    const gain = field.threat[side][cell] - currentValue;
    const switchSide = Math.abs(local.y - origin.y) > 25 && pressure < 6;
    const cutback = origin.x > 78 && Math.abs(origin.y - 34) > 12 && local.x > 76 && Math.abs(local.y - 34) < 11 && dx < 3;
    const intent = cutback ? 'cutback' : switchSide ? 'switch' : dx < -3 ? 'layoff' : dx <= 3 ? 'square' : 'forward';
    const tacticalBias = passIntentBonus(tactics, carrier, receiver, local, origin, pressure, duty);
    const passSkill = carrier.role === 'GK' ? keeperPassSkill(carrier.attributes,range) : carrier.attributes.passing;
    const travel = distance(carrier,target) / groundPassSpeed(passSkill,range,receiver.role === 'GK');
    const {margin,blocked} = groundLane(defenders,carrier,target,travel);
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
    if (!blocked && (range <= 48 || switchSide && range <= 57)) {
      const safety = clamp(margin,-1.6,1.5) * (margin < 0 ? 2.6 / weights.risk : 1.55);
      candidates.push({type:'pass', to:receiver.key, target, utility:utility+safety, tacticalBias, margin, leadSeconds:point.lead,
        intent, onside:true, reason:'比较接球点控场、传球阴影、推进收益和接应职责'});
    }
    const cross = origin.x > 61 && Math.abs(origin.y - 34) > 12 && local.x > 77 && Math.abs(local.y - 34) < 15;
    const playingKeeper = carrier.role === 'GK' && duty === 'ballPlayingGoalkeeper';
    const direct = distributionStyle(state, side, tactics) === 'direct';
    const targetBall = allowTargetBall && origin.x < 67 && range > 24 && (direct || tactics.buildUpOutlet === 'target' || carrier.role === 'GK' && pressure < 5)
      && (receiver.role === 'ST' || dutyFor(state, receiver) === 'targetForward');
    if (!cross && !targetBall) continue;
    const headingEdge = ((receiver.attributes.heading ?? 75) - 75) * .014;
    const crossingBias = tactics.crossing === 'increase' ? .6 : tactics.crossing === 'reduce' ? -.8 : 0;
    const loftUtility = utility + (1 - open) * 1.3 - .8 + headingEdge
      + (cross ? crossingBias : .28 * weights.advance) + (playingKeeper && direct ? 1.3 : 0)
      - clamp((4 - receiverSpace) / 4, 0, 1) * .65;
    candidates.push({type:'pass', to:receiver.key, target, utility:loftUtility, trajectory:'loft',
      leadSeconds:point.lead, intent:cross ? 'cross' : 'targetBall', onside:true,
      reason:cross ? '地面传球受阻时比较传中落点、接应空间和头球能力' : '比较越过压迫线的高球与地面出球'});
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
