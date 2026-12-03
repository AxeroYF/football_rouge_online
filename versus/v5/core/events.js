import {dispatch} from './event-bus.js';
import {STEP, round, clockSnapshot} from '../../v4/world.js';
import {snapshot} from './world.js';

export function emit(match,type,actor,details={}) {
  const s=match.state;
  dispatch('beforeSignal',match,{type,time:details.time ?? s.time});
  const event={id:s.nextEventId++,time:round(s.time),tick:s.tick,type,actor:actor?.key??null,side:actor?.side??null,
    position:{x:s.ball.x,y:s.ball.y},score:[...s.score],source:actor?s.input.teams[actor.side].preset:null,plan:actor?s.activePlans[actor.side]:null,
    sequence:{possession:s.transitionSerial,restart:s.restartSerial},...details,clock:clockSnapshot(s,details.time??s.time)};
  dispatch('beforeEvent',match,{event,actor});
  if (event.decision && actor) {
    const play = s.brain.plays.find(p => p.side === actor.side && Object.values(p.actors).includes(actor.key));
    if (play) event.playContext = {id:play.id, kind:play.kind, stage:play.stage};
  }
  match.events.push(event);return event;
}
export function record(match) {if(match.recording)match.frames.push(snapshot(match.state));}

export function contactRecord(match,oldPlayers,alpha,point,event) {
  if(!match.recording)return;
  const frame=snapshot(match.state);
  frame.time=round(match.state.time+STEP*alpha);
  frame.clock=clockSnapshot(match.state,frame.time);
  frame.contact=true;
  frame.players=frame.players.map(p=>{const old=oldPlayers.find(q=>q.key===p.key);return {...p,x:old.x+(p.x-old.x)*alpha,y:old.y+(p.y-old.y)*alpha};});
  frame.ball={...structuredClone(match.state.ball),x:point.x,y:point.y};
  if(frame.ball.mode==='held'){frame.ball.mode='loose';frame.ball.holder=null;}
  frame.score=[...event.score];frame.eventCursor=event.id;
  match.frames.push(frame);
}
