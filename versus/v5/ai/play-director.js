import {attackingPattern, defendingPattern} from './plays/patterns.js';

function stopReason(play, ctx) {
  const {state, owner, side, own, carrier, ball} = ctx;
  if (state.restartSerial !== play.restart) return 'restart';
  if ((owner === side) !== play.attack) return 'turnover';
  if (Object.values(play.actors).some(key => !own.some(p => p.key === key))) return 'playerExit';
  if (state.tick >= play.untilTick) return 'timeout';
  if (play.attack && carrier?.side === side) {
    if (carrier.key === play.actors.runner) return 'completed';
    if (!Object.values(play.actors).includes(carrier.key)) return 'newCarrier';
  }
  if (play.kind === 'pressTrap' && ball.x < play.startX - 9) return 'pressBroken';
  if (play.kind === 'shiftHandoff' && (ball.y - 34) * play.flank < -6) return 'switch';
  return null;
}

export function updatePlay(ctx, report) {
  const {state, side, owner, carrier, ball} = ctx;
  const brain = state.brain;
  let play = brain.plays.find(p => p.side === side);
  if (play) {
    const reason = stopReason(play, ctx);
    if (reason) {
      for (const key of Object.values(play.actors)) brain.cooldown[key] = state.tick + 10;
      brain.plays = brain.plays.filter(p => p !== play);
      report?.('playEnd', play, reason);
      play = null;
    }
  }
  if (!play) {
    const proposed = side === owner ? attackingPattern(ctx) : defendingPattern(ctx);
    if (!proposed || Object.values(proposed.actors).some(key => (brain.cooldown[key] ?? 0) > state.tick)) return null;
    play = {...proposed, id:++brain.playSerial, side, restart:state.restartSerial, stage:1,
      startTick:state.tick, untilTick:state.tick + (proposed.kind === 'pressTrap' ? 15 : 25),
      startX:ball.x, flank:ball.y < 34 ? -1 : 1, nextPass:null};
    brain.plays.push(play);
    report?.('playStart', play, 'trigger');
  }
  const {actors} = play;
  if (play.attack && actors.pivot && carrier?.key === actors.pivot && play.stage === 1) {
    play.stage = 2;
    report?.('playStage', play, 'pivotReceived');
  }
  if (play.attack) play.nextPass = play.stage === 1 ? [actors.carrier, actors.pivot ?? actors.runner] : [actors.pivot, actors.runner];
  return play;
}
