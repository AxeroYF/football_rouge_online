import {SCENARIOS} from '../../v4/scenarios.js';
import {PRESETS} from '../../v4/fixtures.js';
import {sampleReplay} from '../../v4/replay.js';
import {formatMatchClock} from '../../v4/period-clock.js';
import {createAwareness, refreshAwareness} from '../spatial/awareness.js';
import {COLUMNS, ROWS, CELL_WIDTH, CELL_HEIGHT,cellAt} from '../spatial/grid.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';
import {createPitchPainter} from './pitch-painter.js';
import {explainEvent} from './explanation.js';

const $ = id => document.getElementById(id);
const config = $('config'), canvas = $('pitch'), ctx = canvas.getContext('2d');
const field = createAwareness();
const drawPitch=createPitchPainter(canvas);
const phaseNames = {BUILD_UP:'后场组织',PROGRESSION:'中场推进',FINAL_THIRD:'进攻三区',
  ATTACK_TRANSITION:'由守转攻',HIGH_PRESS:'高位逼抢',MID_LOW_BLOCK:'中低位防守',DEFENSE_TRANSITION:'由攻转守'};
const legends = {control:['对手先到','本方先到'],threat:['低威胁','高威胁'],openness:['受阻','畅通'],none:['','']};
for (const [id,scenario] of Object.entries(SCENARIOS)) config.elements.scenario.add(new Option(scenario.name,id));
for (const [id,preset] of Object.entries(PRESETS)) {
  for (const key of ['home','away']) config.elements[key].add(new Option(preset.name,id));
}
config.elements.home.value='left';
config.elements.away.value='press';
let frames=[], events=[], pace={}, worker=null, playing=false, previousTime=0, cursor=0;
let lastFieldFrame=null, lastDecisionId=null, renderedLayer=null;
let decisions=[[],[]], selectedIndex=-1;
let starts=[[],[]], reserveReplay=false;

function baseFrame(time) {
  let lo=0, hi=frames.length-1;
  while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(frames[mid].time<=time)lo=mid;else hi=mid-1;}
  return frames[lo];
}

function gridLayer(layer,side) {
  if (layer === 'none') return;
  const values = layer==='control' ? field.control : field[layer][side];
  const colors = ['#c46f4c','#c78059','#bc8862','#aa8c64','#958a66','#807f69','#758878','#69958b','#639e9e','#62a9b5','#66b3cc'];
  ctx.globalAlpha=.68;
  for(let row=0;row<ROWS;row++) for(let col=0;col<COLUMNS;col++) {
    const value = values[row*COLUMNS+col];
    const relative = layer==='control' && side===1 ? 1-value : value;
    ctx.fillStyle=colors[Math.max(0,Math.min(10,Math.round(relative*10)))];
    ctx.fillRect(col*CELL_WIDTH,row*CELL_HEIGHT,CELL_WIDTH+.01,CELL_HEIGHT+.01);
  }
  ctx.globalAlpha=1;
}


function displayCandidates(decision,frame) {
  const nodes=(decision?.decision.candidates??[]).map((c,i)=>{
    const li=document.createElement('li'), receiver=frame.players.find(p=>p.key===c.to);
    const action=c.type==='shot'?'射门':c.type==='carry'?'带球':receiver?'传给 '+receiver.number+' 号':'传球';
    const evidence=[];
    if (Number.isFinite(c.arrivalMargin)) evidence.push('到球优势 '+c.arrivalMargin.toFixed(2)+' 秒');
    if (Number.isFinite(c.spatial?.control)) evidence.push('接球点控场 '+Math.round(c.spatial.control*100)+'%');
    li.textContent=(i===0?'已选 · ':'备选 · ')+action+' · '+c.utility.toFixed(2)+(evidence.length?' · '+evidence.join('，'):'');
    return li;
  });
  $('candidates').replaceChildren(...nodes);
}

function jumpEvent(target) {
  if (!target) return;
  const visible=frames.find(f=>f.time>=target.time && f.eventCursor>=target.id);
  if (visible) {setPlaying(false);cursor=visible.time;render();}
}

function updatePlayList() {
  const list=starts[Number($('side').value)];
  const counts=new Map();
  for (const e of list) counts.set(e.playKind,(counts.get(e.playKind)??0)+1);
  const select=$('play-kind'),previous=select.value;
  select.replaceChildren(...Array.from(counts,([key,count])=>new Option(PLAY_LABELS[key]+' · '+count+' 段',key)));
  if (counts.has(previous)) select.value=previous;
  if (!counts.size) select.add(new Option('本队在此片段未触发配合',''));
  select.disabled=!counts.size;
  $('seek-play').disabled=!counts.size;
  $('play-search').hidden=!reserveReplay;
}

function render() {
  if(!frames.length)return;
  const side=Number($('side').value), layer=$('layer').value;
  const base=baseFrame(cursor), frame=sampleReplay(frames,cursor);
  if(base!==lastFieldFrame && layer!=='none'){
    const players=base.players.map(p=>({...p,attributes:{pace:pace[p.key]}}));
    refreshAwareness(field,{...base,players});
    lastFieldFrame=base;
  }
  drawPitch(frame,side,()=>gridLayer(layer,side));
  $('time').value=cursor;
  $('score').textContent=frame.score.join(' – ');
  $('clock').textContent=formatMatchClock(frame.clock);
  $('phase').textContent=frame.tacticalPhase ? phaseNames[frame.tacticalPhase[side]] : 'Patch 35 回放';
  const plays=frame.activePlays?.filter(p=>p.side===side) ?? [];
  $('plays').textContent=plays.map(p=>{
    const numbers=Object.values(p.actors).map(key=>frame.players.find(player=>player.key===key)?.number);
    return PLAY_LABELS[p.kind]+' · 第 '+p.stage+' 步 · '+numbers.join('、')+' 号';
  }).join('；') || (reserveReplay?'当前无剧本':'Patch 35 未记录剧本');
  const list=decisions[side];
  selectedIndex=list.findLastIndex(e=>e.id<=frame.eventCursor && e.time<=cursor);
  const decision=list[selectedIndex];
  $('previous').disabled=selectedIndex<=0;
  $('next').disabled=selectedIndex+1>=list.length;
  const cell=cellAt(base.ball.x,base.ball.y);
  $('cell').textContent=layer==='none'?'':'球所在网格 · '+(layer==='control'?'本方控场 '+Math.round((side===0?field.control[cell]:1-field.control[cell])*100)+'%':
    (layer==='threat'?'区域威胁 ':'通道畅通度 ')+field[layer][side][cell].toFixed(2));
  if(decision?.id!==lastDecisionId){
    const chain=decision && explainEvent(events,decision.id,cursor);
    $('decision').textContent=chain?.decision?.comparison ?? '等待本方持球决策';
    displayCandidates(decision,frame);
    lastDecisionId=decision?.id;
  }
  if(renderedLayer!==layer){
    [$('low').textContent,$('high').textContent]=legends[layer];
    document.querySelector('.legend').hidden=layer==='none';
    renderedLayer=layer;
  }
}

function setPlaying(value) {
  playing=value;
  $('play').textContent=playing?'暂停':'播放';
  if(playing){previousTime=performance.now();requestAnimationFrame(tick);}
}

function tick(now) {
  if(!playing)return;
  cursor=Math.min(frames.at(-1).time,cursor+Math.min(.25,(now-previousTime)/1000)*parseFloat($('speed').value));
  previousTime=now;render();
  if(cursor>=frames.at(-1).time)setPlaying(false);else requestAnimationFrame(tick);
}

function generate(event) {
  event?.preventDefault();setPlaying(false);
  worker?.terminate();
  const current=new Worker(new URL('./simulation-worker.js',import.meta.url),{type:'module'});
  worker=current;
  for (const id of ['play','time','previous','next','seek-play','play-kind']) $(id).disabled=true;
  $('status').textContent='正在模拟比赛…';document.body.dataset.ready='false';
  const {engine,scenario,home,away,seed}=Object.fromEntries(new FormData(config));
  const failed=message=>{if(worker===current){$('status').textContent=message;current.terminate();worker=null;}};
  current.onerror=event=>failed('模拟失败 · '+event.message);
  current.onmessage=({data})=>{
    if(current!==worker)return;
    if(data.error){failed('模拟失败 · '+data.error);return;}
    ({frames,events,pace}=data);
    decisions=[0,1].map(side=>events.filter(e=>e.side===side&&e.decision));
    starts=[0,1].map(side=>events.filter(e=>e.side===side&&e.type==='playStart'));
    reserveReplay=engine==='v5';updatePlayList();
    cursor=0;lastDecisionId=null;lastFieldFrame=null;
    $('time').max=frames.at(-1).time;$('play').disabled=false;$('time').disabled=false;
    $('status').textContent=(engine==='v5'?'V5 开发版':'V4 Patch 35')+' · '+SCENARIOS[scenario].name+' · 种子 '+seed;
    document.body.dataset.ready='true';render();current.terminate();worker=null;
  };
  current.postMessage({engine,scenario,options:{seed,home,away,duration:180}});
}

config.addEventListener('submit',generate);
$('play').onclick=()=>{if(cursor>=frames.at(-1).time)cursor=0;setPlaying(!playing);};
$('time').oninput=()=>{setPlaying(false);cursor=Number($('time').value);render();};
$('side').onchange=()=>{lastDecisionId=null;updatePlayList();render();};
$('layer').onchange=render;
$('previous').onclick=()=>jumpEvent(decisions[Number($('side').value)][selectedIndex-1]);
$('next').onclick=()=>jumpEvent(decisions[Number($('side').value)][selectedIndex+1]);
$('seek-play').onclick=()=>{
  const candidates=starts[Number($('side').value)].filter(e=>e.playKind===$('play-kind').value);
  const visible=baseFrame(cursor).eventCursor;
  jumpEvent(candidates.find(e=>e.id>visible)??candidates[0]);
};
generate();
