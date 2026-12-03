import test from 'node:test';
import assert from 'node:assert/strict';
import {demoInput} from '../versus/v4/fixtures.js';
import {localPoint,playerByKey,worldPoint} from '../versus/v4/world.js';
import {advanceMatch,createMatch,exportCheckpoint,restoreCheckpoint} from '../versus/v5/core/engine.js';
import {createBrain,planTeamMovement} from '../versus/v5/ai/planner.js';
import {actionCandidates} from '../versus/v5/ai/utility-scorer.js';
import {steerPlayers} from '../versus/v5/ai/steering.js';
import {createScenario} from '../versus/v5/lab/scenarios.js';

function placed(period) {
  const m=createMatch(demoInput({home:'left',duration:30}),{recording:false}),s=m.state;
  s.clock.period=period;s.rules={offside:null,restartTouch:null};s.brain=createBrain();
  const put=(key,x,y)=>Object.assign(playerByKey(s,key),worldPoint({x,y},0,s),{vx:0,vy:0});
  for(const p of s.players) put(p.key,52,64);
  const hold=(key,x,y)=>{
    const p=put(key,x,y);
    s.ball={x:p.x,y:p.y,z:0,vx:0,vy:0,holder:key,mode:'held',flight:null};
    s.lastOwner=p.side;s.brain.nextTick=s.tick;
    return p;
  };
  return {m,s,put,hold};
}

for (const period of [1,2]) {
  test('an onside runner can meet a pass behind the line, period '+period,()=>{
    const {s,put,hold}=placed(period),carrier=hold('0:p7',57,34);
    const dir=period===1?1:-1,runner=put('0:p10',79,33);runner.vx=dir*4.3;
    put('1:p1',102,34);put('1:p3',83,47);put('1:p4',82,19);
    const options=()=>actionCandidates(s,carrier).filter(c=>c.intent==='throughBall' && c.to===runner.key);
    const [open]=options();assert.ok(open);
    assert.ok(localPoint(open.target,0,s).x>83 && open.spatial.runnerArrival<=open.spatial.flightSeconds+.1);
    put('1:p2',68,34);assert.equal(options().length,0);
    put('1:p2',53,65);put(runner.key,85,33);assert.equal(options().length,0);
    put(runner.key,79,33);runner.vx=-dir*4;assert.equal(options().length,0);
  });

  test('open-play cross penalizes a marker in the first three metres of flight, period '+period,()=>{
    const {s,put,hold}=placed(period),wing=hold('0:p9',89,12);
    put('0:p10',89,34);put('1:p1',102,34);put('1:p4',98,58);
    const cross=()=>actionCandidates(s,wing).find(c=>c.intent==='cross' && c.to==='0:p10');
    put('1:p2',91,12);const clear=cross();
    put('1:p2',89,14);const blocked=cross();
    assert.equal(clear.spatial.crossDeparturePressure,0);
    assert.ok(blocked.spatial.crossDeparturePressure>.9);
    assert.ok(blocked.utility<clear.utility);
  });

  test('the keeper protects the near-post line under byline pressure and becomes available after relief, period '+period,()=>{
    for(const y of [12,56]) {
      const {s,put,hold}=placed(period);
      const pos=()=>{s.brain.nextTick=s.tick;planTeamMovement(s);return localPoint(playerByKey(s,'0:p1').task.target,0,s);};
      hold('0:p2',4,y);put('1:p9',5,y+1);
      const covered=pos(),post=y<34?30.34:37.66;
      assert.ok(covered.x<1.5 && Math.abs(covered.y-post)<1);
      put('1:p9',20,y);assert.ok(pos().x>covered.x+2);
      hold('1:p9',5,y);const opponent=pos();
      const miss=Math.abs(5*(opponent.y-post)-(y-post)*opponent.x)/Math.hypot(5,y-post);
      assert.ok(miss<1.2 && opponent.x<2);
    }
  });

  test('a centre-back matches a checking runner and can accelerate when beaten, period '+period,()=>{
    const vel=gap=>{
      const {s,put,hold}=placed(period);hold('1:p9',35,40);planTeamMovement(s);
      const dir=period===1?1:-1,cb=put('0:p3',12,32),runner=put('1:p10',12+gap,35);
      cb.vx=-3*dir;runner.vx=-dir;
      cb.task={type:'mark',target:worldPoint({x:6,y:32},0,s),targetPlayer:runner.key};
      steerPlayers(s);return cb.vx*dir;
    };
    assert.ok(vel(3)>-3);
    assert.ok(vel(-6)<-3);
  });
}

test('a high delivery meets the head in flight, while the bar and wide shots resolve independently',()=>{
  const cross=createScenario('aerialCross',{duration:20});
  advanceMatch(cross,2);
  const again=restoreCheckpoint(exportCheckpoint(cross));
  advanceMatch(cross,16);advanceMatch(again,16);
  assert.deepEqual(again,cross);
  const head=cross.events.find(e=>e.bodyPart==='head');
  assert.equal(head?.type,'shot');assert.ok(head.aerial.height>1.15);
  assert.equal(head.decisionId,1);
  assert.ok(cross.frames.some(f=>f.contact && f.eventCursor===head.id && f.ball.z>1.15));
  const post=createScenario('postRebound'),high=createScenario('highMiss');
  advanceMatch(post);advanceMatch(high);
  assert.ok(post.events.some(e=>e.type==='woodwork'));assert.ok(post.state.ball.vx<0);
  assert.ok(high.events.some(e=>e.type==='out'));assert.deepEqual(high.state.score,[0,0]);
});
