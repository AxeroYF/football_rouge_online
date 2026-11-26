import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_HOME_LAYOUT, normalizeHomeLayout, loadHomeLayout, packHomeSlots} from '../versus/public/club-home-modular.js';

import {clubHomeMarkup} from '../versus/public/club-home.js';

test('saved layouts keep valid order, restore missing modules and repair unknown widths', () => {
  const layout = normalizeHomeLayout([{id:'search',visible:true,span:3},{id:'old'},{id:'search',visible:false},{id:'health',span:99}]);
  assert.deepEqual(layout[0], {id:'search',visible:true,span:3});
  assert.deepEqual(layout[1], {id:'health',visible:false,span:2});
  assert.equal(new Set(layout.map(m=>m.id)).size,12);
  assert.deepEqual(normalizeHomeLayout(null),DEFAULT_HOME_LAYOUT);
  assert.ok(normalizeHomeLayout(layout.map(m=>({...m,visible:false}))).every(m=>!m.visible));
});

test('home reads personal fixtures, published V4 scores, division tables and the stadium wage estimate', () => {
  const ownTeam = {id:'our',name:'测试队',division:'B',roster:[{id:'p1',name:'球员甲',state:{fitness:80,cupSuspension:2}}],
    clubManagement:{stadium:{estimatedMatchWage:870,estimatedTicketIncome:1470}}};
  const league = {ownTeam,season:{status:'active'},serverTime:10000,teams:[
    {...ownTeam,rank:2,table:{played:3,goalsFor:9,goalsAgainst:4,points:7}},
    {id:'other',name:'其他级别球队',division:'A',rank:1,table:{}}
  ]};
  const fixture = {competition:'cup',venue:'away',opponentName:'杯赛对手',status:'live',v4MatchId:'live-cup',startsAt:8000};
  const helpers = {
    fixtures:[fixture], broadcasts:[{v4MatchId:'live-cup',score:[1,2],minute:61}],
    escape:String,time:()=>'',badge:()=>'',standingRows:teams=>teams.map(t=>t.name).join(','),
    countdown:(at,now)=>String(at-now), playerSearch:'<section class="overview-player-search"></section>'
  };
  const base = clubHomeMarkup(league,helpers);
  for (const value of ['home-match-hero is-broadcast-v2','home-main-grid','home-side-column','home-todos','overview-player-search',
    'home-bottom-grid is-dual','home-calendar-brief','home-recent','home-archive','data-division="A"','data-division="B"',
    'data-watch-v4="live-cup"','1 : 2','61′','杯赛对手']) assert.ok(base.includes(value),value);
  assert.doesNotMatch(base,/mod-home-card|home-custom-grid|mod-home-topbar/);
  const layout = DEFAULT_HOME_LAYOUT.map(m=>({...m,visible:m.visible || ['finance','health'].includes(m.id)}));
  const custom = clubHomeMarkup(league,{...helpers,layout});
  for (const value of ['杯赛停赛 2场','-870','+1,470']) assert.ok(custom.includes(value),value);
  assert.ok(custom.indexOf('home-archive')<custom.indexOf('data-home-module="finance"'));
  const next = clubHomeMarkup(league,{...helpers,layout,fixtures:[{...fixture,competition:'league',status:'scheduled',startsAt:13000}]});
  assert.match(next,/data-home-countdown="13000">3000</);
  assert.match(next,/全员健康可用/);
  assert.doesNotMatch(next,/data-watch-v4/);
});

test('legacy defaults restore the original home, deliberate changes survive migration', t => {
  const old = ['nextMatch','headCoach','finance','health','sponsors','standings','recent','search']
    .map((id,i)=>({id,span:[4,2,2,2,2,3,3,6][i],visible:id!=='search'}));
  const descriptor = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>key.endsWith('_v1')?JSON.stringify(old):null}});
  t.after(()=>{ if(descriptor) Object.defineProperty(globalThis,'localStorage',descriptor); else delete globalThis.localStorage; });
  assert.deepEqual(loadHomeLayout(), DEFAULT_HOME_LAYOUT);
  old.reverse();
  assert.equal(loadHomeLayout()[0].id,'search');
  assert.ok(loadHomeLayout().find(m=>m.id==='finance').visible);
  old.forEach(m=>m.visible=false);
  assert.ok(loadHomeLayout().every(m=>!m.visible));
});

test('short cards stack next to a tall card and spanning cards clear every occupied column', () => {
  const result=packHomeSlots([{span:3,height:530},{span:2,height:160},{span:3,height:180},
    {span:3,column:3,height:90},{span:6,height:120}],18);
  assert.deepEqual(result.positions,[
    {column:0,top:0},{column:3,top:0},{column:3,top:178},{column:3,top:376},{column:0,top:548}
  ]);
  assert.equal(result.height,668);
  assert.equal(normalizeHomeLayout([{id:'finance',span:2,column:3}])[0].column,3);
});
