import test from 'node:test';
import assert from 'node:assert/strict';
import {secondOutlet,screenedFirst} from '../versus/v5/ai/second-outlet.js';
import {thirdSpells} from '../versus/v5/lab/third-entries.js';

test('a screened first outlet draws a second teammate onto a different onside line',()=>{
  for(const dir of [1,-1]) {
    const player=(key,role,x,y,side=0)=>({key,role,x:dir===1?x:105-x,y:dir===1?y:68-y,vx:0,vy:0,side});
    const ball=player('carrier','LW',83,20),first=player('first','ST',97,33);
    const second=player('second','CM',90,39),marker=player('marker','CB',90,26.5,1);
    const own=[ball,first,second],ctx={state:{phase:'playing'},side:0,owner:0,carrier:ball,own,opponents:[marker],direction:dir,onside:99};
    assert.equal(screenedFirst(ball,own,[marker],dir,99,null),first);
    const runner=secondOutlet(ctx,null);
    assert.equal(runner.player,second);assert.equal(runner.first,'first');
    assert.ok((dir===1?runner.target.x:105-runner.target.x)<=98.5);
    assert.equal(secondOutlet(ctx,{actors:{runner:'second'}}),null);
    assert.equal(secondOutlet({...ctx,opponents:[]},null),null);
    assert.equal(secondOutlet({...ctx,onside:94},null),null);
  }
});

test('controlled final-third visits distinguish continued possession, re-entry, regains, restarts and changing ends',()=>{
  const stats=[{entries:0,advancedEntries:0},{entries:0,advancedEntries:0}],v=thirdSpells(stats);
  assert.equal(v.touch(0,69.99,1),null);
  const first=v.touch(0,70,1);
  assert.equal(v.touch(0,92,1),first);
  assert.equal(v.touch(0,69,1),null);
  assert.notEqual(v.touch(0,88,1),first);
  v.touch(1,88,-1);
  v.touch(0,87,1);
  v.reset();
  v.touch(0,30,-1);
  v.touch(1,80,1);
  assert.deepEqual(stats,[{entries:4,advancedEntries:2},{entries:1,advancedEntries:0}]);
});
