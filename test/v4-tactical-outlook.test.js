import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreTeamTactics} from '../versus/v4-adapter/team-tactical-radar.js';
import {buildV4TacticalOutlook} from '../versus/v4-adapter/tactical-outlook.js';

test('diagnoses measured lanes, paired cover and goal-side recovery independently of instruction strength',()=>{
  const point=(key,x,y,task,extra={})=>({key,x,y,task,active:true,target:{x,y},partners:[],...extra});
  const home=[point('h',50,50,0),point('a',35,50,1),point('b',50,35,2,{partners:['a']})];
  const away=[point('q',90,50),point('r',90,80)];
  const tasks=['carry','overlap','coverOverlap','press','screen'].map(type=>({type}));
  const roster=[...home,...away].map(({key},i)=>({key,side:i<3?0:1,name:key,role:'CM'}));
  const clip=(scenario,players,holder,owner,extra={})=>({scenario,tasks,roster,clipId:scenario,dimensions:{},frames:[
    {time:1.2,players,ball:{...players.find(p=>p.key===holder),holder},owner,...extra},
  ]});
  const attack=clip('attack',[...home,...away],'h',0);
  const defense=clip('defense',[point('h',85,50,3),point('a',90,65,4,{partners:['h'],opponent:'r'}),home[2],...away],'q',1);
  const loss=clip('loss',[...home,...away],'r',1,{transitionId:1,lossResponse:'regroup'});
  const assess=()=>Object.fromEntries(buildV4TacticalOutlook({attack,left:attack,defense,loss},'leading',0).diagnostics.map(d=>[d.id,d]));
  let d=assess();
  assert.equal(d.pass.status,'covered'); // Two clear directions, at right angles.
  assert.equal(d.press.status,'covered');
  assert.equal(d.overlap.status,'covered');
  assert.equal(d.loss.status,'attention'); // Nobody is goal-side of the ball.
  assert.equal(d.press.evidence.playerKey,'a');

  attack.frames[0].players[3]=point('q',42,50); // Block one of the two passes.
  defense.frames[0].players[1].x=75;
  home[2].target={x:75,y:65};
  d=assess();
  assert.equal(d.pass.status,'attention');
  assert.equal(d.press.status,'attention');
  assert.equal(d.overlap.status,'attention');
  assert.equal(d.overlap.evidence.playerKey,'b');

  home[1].task=0;
  assert.equal(assess().overlap.status,'unobserved');
});

test('unobserved tactical characteristics have no score and preserve their denominators',()=>{
  const axes=scoreTeamTactics(()=>({roster:[],tasks:[],frames:[]}));
  assert.equal(axes.length,6);
  assert.ok(axes.every(a=>a.value===null && a.criteria.every(c=>c.hits===0 && c.samples===0)));
});

test('radar evidence counts separate starts and weights each admitted start equally',()=>{
  const point=(key,x,y)=>({key,x,y,active:true,target:{x,y}});
  const pass={type:'pass',side:0,id:8,actor:'h',position:{x:27,y:34},time:0.4};
  const receive={type:'receive',side:0,actor:'a',from:'h',decisionId:8,contact:{point:{x:32,y:34}},time:0.8};
  function assess(count) {
    let seen=0;
    return scoreTeamTactics((scenario,trial)=>{
      if(scenario!=='build' || ++seen>count) return {roster:[],frames:[]};
      const players=[point('h',50,65),point('a',trial.y===18?40:0,65)];
      const frames=Array.from({length:seen===1?30:3},(_,i)=>({time:i*0.4,owner:0,ball:{holder:'h'},players}));
      const events=seen===1?[pass,receive]:seen===2?[pass,{...receive,decisionId:9}]:[pass,{type:'transition',side:1,time:0.6},receive];
      return {roster:players.map(p=>({...p,side:0,role:'CM'})),tasks:[],frames,events};
    }).find(a=>a.id==='build');
  }
  const one=assess(1), two=assess(2), three=assess(3);
  assert.deepEqual([one.value,one.coverage,one.maturity],[null,1,'待观察']);
  assert.deepEqual([two.coverage,two.maturity],[2,'初步观察']);
  assert.deepEqual([three.coverage,three.maturity],[3,'随场景变化']);
  assert.deepEqual(three.criteria.map(c=>c.percent),[33,0,33]);
  assert.equal(three.value,22);
  assert.deepEqual([three.outcome.hits,three.outcome.trials,three.outcome.example],[1,3,{name:'左路出球',time:0.8}]);
});
