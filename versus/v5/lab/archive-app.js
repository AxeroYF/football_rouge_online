import {createStreamPlayback} from '../../v4-stream/playback.js';
import {formatMatchClock} from '../../v4/period-clock.js';
import {createPitchPainter} from './pitch-painter.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';

const $=id=>document.getElementById(id);
const timeline=$('time'),play=$('play'),role=$('view'),status=$('status');
const draw=createPitchPainter($('pitch'));
const info=await (await fetch('/recording')).json();
let client,operation=0,seeking=false,lastStamp=0;

function render() {
  const frame=client?.frame;
  if(!frame)return;
  const state=client.state;
  draw(frame,state.ownerSide);
  $('score').textContent=frame.score.join(' – ');
  $('clock').textContent=formatMatchClock(frame.clock);
  timeline.max=state.publishedThrough;
  if(!seeking)timeline.value=state.time;
  if(state.complete && state.time>=state.publishedThrough)client.play(false);
  play.textContent=client.state.playing?'暂停':'播放';
  const latest=client.events.findLast(e=>e.text && !['carry','receive','restart'].includes(e.type));
  $('event').textContent=latest?.text??'当前片段暂无事件';
  $('coaching').hidden=state.ownerSide===null;
  $('play-name').textContent=(frame.activePlays??[]).map(p=>PLAY_LABELS[p.kind]??p.kind).join('、') || '当前没有执行中的配合';
  document.body.dataset.owner=String(state.ownerSide);
}

function showError(e) {
  if(e.name!=='AbortError')status.textContent=e.message;
}

async function position(time,changeView=false) {
  const request=++operation;
  seeking=true;
  document.body.dataset.ready='false';
  if(changeView) {
    client?.close();
    client=createStreamPlayback({matchId:info.matchId,token:info.sessions[role.value],settled:true});
    client.slowMotion(false);
    client.setRate(Number($('speed').value));
  }
  const current=client;
  current.play(false);
  try {
    await current.seek(time);
    if(request!==operation)return;
    const [home,away]=current.state.teams;
    $('home').textContent=home.name;
    $('away').textContent=away.name;
    status.textContent='V5 '+info.engineVersion+' · '+info.matchId;
    play.disabled=timeline.disabled=false;
    document.body.dataset.ready='true';
  } catch(e) {
    if(request===operation)showError(e);
  } finally {
    if(request===operation){seeking=false;render();}
  }
}

role.onchange=()=>position(Number(timeline.value),true);
timeline.oninput=()=>position(Number(timeline.value));
$('speed').onchange=()=>client?.setRate(Number($('speed').value));
play.onclick=async ()=>{
  if(client.state.complete && client.state.time>=client.state.publishedThrough)await position(0);
  client.play(!client.state.playing);
  render();
};
setInterval(()=>{
  const current=client;
  if(current && !seeking)current.pump().catch(e=>{if(client===current)showError(e);});
},300);
function animate(now) {
  if(!seeking && client?.state.playing){client.tick(Math.min(.2,(now-lastStamp)/1000));render();}
  lastStamp=now;
  requestAnimationFrame(animate);
}
await position(0,true);
requestAnimationFrame(animate);
