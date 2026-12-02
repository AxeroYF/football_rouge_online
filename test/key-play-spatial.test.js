import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSpatialReplay,replayMotionEvent,replayMotionFrame} from '../versus/public/replay-spatial.js';
import {keyPlayEntries} from '../versus/public/broadcast-key-plays.js';

const actors=['0:wing','0:forward','1:keeper'];
function frame(time){
  return replayMotionFrame({time,ball:{x:88+time,y:35,z:time===3?2:0},players:actors.map((key,i)=>({
    key,side:i===2?1:0,active:true,number:i+1,role:i===2?'GK':'ST',name:key,x:88+i,y:35,vx:0,vy:0,facing:0,
    task:{privateInstruction:'private'},fitness:91
  }))});
}
function event(id,time,type,actor,extra={}){
  return replayMotionEvent({id,time,type,actor,side:Number(actor[0]),position:{x:88+time,y:35},
    clock:{attackDirections:[1,-1]},decision:{privateInstruction:'private'},...extra});
}
const frames=[0,1,2,3,4,5].map(frame);
const pass=event(1,1,'pass',actors[0]),shot=event(2,3,'shot',actors[1],{bodyPart:'head'});
const save=event(3,3.6,'parry',actors[2],{sourceShotId:2});
const clip={eventId:'v4-3',replayTime:3.6};

test('a save merged into the rebound commentary stays available in the clip list',()=>{
  const saved={...clip,type:'save',teamIndex:1,minute:42,frames:[{},{}]};
  const entries=keyPlayEntries({events:[],keyPlays:[saved]});
  assert.equal(entries.length,1);
  assert.equal(entries[0].event.id,saved.eventId);
  assert.equal(entries[0].event.minute,42);
  assert.equal(entries[0].clip.eventId,saved.eventId);
});

test('the saved header uses its own pass, direction, keeper and public movement across packets',()=>{
  const take=makeSpatialReplay(clip,[...frames.slice(0,3),...frames.slice(2)], [pass,shot,save]);
  assert.equal(take.version,1);assert.equal(take.pass.loft,true);
  assert.equal(take.shot.target.x,105);assert.equal(take.head,true);assert.equal(take.end.actor,actors[2]);
  assert.equal(take.frames.filter(f=>f.t===2).length,1);
  assert.doesNotMatch(JSON.stringify(take),/privateInstruction|fitness|task|decision"/);
});

test('an unrelated shot, own goal or incomplete legacy clip falls back to the existing replay',()=>{
  for(const end of [{...save,sourceShotId:11},{...save,ownGoal:true}, {...save,type:'redCard'}])
    assert.equal(makeSpatialReplay(clip,frames,[pass,shot,end]),null);
  assert.equal(makeSpatialReplay(clip,frames.slice(0,2),[pass,shot,save]),null);
});

test('a standalone finish does not inherit a pass from before a turnover',()=>{
  const block=event(2.5,2,'tackle',actors[2]);
  const finish={...shot,id:4,bodyPart:'foot'},goal={...save,id:5,type:'goal',actor:actors[1],sourceShotId:4};
  const take=makeSpatialReplay({eventId:'v4-5'},frames,[pass,block,finish,goal]);
  assert.equal(take.pass,null);assert.equal(take.head,false);assert.equal(take.end.type,'goal');
});
