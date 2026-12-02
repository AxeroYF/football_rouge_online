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

test('old saves stay out of the archive, even when commentary retained them',()=>{
  const saved={...clip,type:'save',teamIndex:1,minute:42,frames:[{},{}]};
  const entries=keyPlayEntries({events:[],keyPlays:[saved]});
  assert.equal(entries.length,0);
  assert.equal(keyPlayEntries({events:[{id:saved.eventId,type:'save'}],keyPlays:[saved]}).length,0);
});

test('the headed goal uses its own pass, direction and public movement across packets',()=>{
  const goal={...save,type:'goal',actor:actors[1]};
  const take=makeSpatialReplay(clip,[...frames.slice(0,3),...frames.slice(2)], [pass,shot,goal]);
  assert.equal(take.version,1);assert.equal(take.pass.loft,true);
  assert.equal(take.shot.target.x,105);assert.equal(take.head,true);assert.equal(take.end.actor,actors[1]);
  assert.equal(take.frames.filter(f=>f.t===2).length,1);
  assert.doesNotMatch(JSON.stringify(take),/privateInstruction|fitness|task|decision"/);
});

test('an unrelated shot, own goal or incomplete legacy clip falls back to the existing replay',()=>{
  for(const end of [{...save,type:'goal',sourceShotId:11},{...save,type:'goal',ownGoal:true},save])
    assert.equal(makeSpatialReplay(clip,frames,[pass,shot,end]),null);
  assert.equal(makeSpatialReplay(clip,frames.slice(0,2),[pass,shot,save]),null);
});

test('penalty saves and red cards retain the measured outcome without admitting ordinary saves',()=>{
  const kick={...shot,bodyPart:'foot',restartType:'penalty'};
  const penalty=makeSpatialReplay({eventId:'v4-2'},frames,[kick,save]);
  assert.equal(penalty.kind,'penalty');assert.equal(penalty.end.actor,actors[2]);
  const result={...save,type:'shootoutResult',actor:actors[1],id:4};
  assert.equal(makeSpatialReplay({eventId:'v4-4'},frames,[{...kick,type:'shootoutShot'},save,result]).end.type,'parry');
  const red=makeSpatialReplay(clip,frames,[{...save,type:'redCard'}]);
  assert.equal(red.kind,'red');assert.equal(red.pass,null);
});

test('goal footage includes earlier completed passes but starts after the last opposing possession',()=>{
  const motion=Array.from({length:22},(_,i)=>frame(i));
  const regain=event(1,5,'interception',actors[2]);
  const first=event(2,7,'pass',actors[1]),received=event(3,8,'receive',actors[0]);
  const last=event(4,16,'pass',actors[0]),trap=event(5,17,'receive',actors[1]);
  const finish=event(6,18,'shot',actors[1]),goal=event(7,19,'goal',actors[1],{sourceShotId:6});
  const take=makeSpatialReplay({eventId:'v4-7'},motion,[regain,first,received,last,trap,finish,goal]);
  assert.equal(take.frames[0].t,5);assert.equal(take.pass.id,4);assert.equal(take.buildup[0].pass.id,2);
});

test('a standalone finish does not inherit a pass from before a turnover',()=>{
  const block=event(2.5,2,'tackle',actors[2]);
  const finish={...shot,id:4,bodyPart:'foot'},goal={...save,id:5,type:'goal',actor:actors[1],sourceShotId:4};
  const take=makeSpatialReplay({eventId:'v4-5'},frames,[pass,block,finish,goal]);
  assert.equal(take.pass,null);assert.equal(take.head,false);assert.equal(take.end.type,'goal');
});
