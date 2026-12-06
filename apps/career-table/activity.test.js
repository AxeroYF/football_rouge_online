import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fixture} from './activity-fixture.mjs';
import {settle,daily,flushPending} from './rewards.js';
import {createActivity} from './activity.js';
import {bank} from './bank.js';

test('real YFFM server handles both entries and invitation decisions for the same manager',async()=>{
 const s=await fixture();
 try{
  const [a,b]=s.users;
  const api=body=>s.post('/mini-game/api',body);
  const bridge=(user,action,opts)=>s.post('/api/versus/mini-game',{...user.identity,action,...opts});
  const host=await api({action:'login',name:a.name,password:a.password});
  const {session}=host, {code}=await api({action:'create',session});
  assert.equal((await api({action:'mode'})).activity,true);
  assert((await api({action:'friends',session})).friends.some(f=>f.id===b.identity.playerId));
  assert.equal((await api({action:'join',session:(await bridge(a,'open')).session,code})).players.length,1);
  const invite=()=>api({action:'invite',session,code,targetId:b.identity.playerId});
  await invite();await invite();
  let pending=await bridge(b,'activity');assert.equal(pending.invites.length,1);
  assert.equal(pending.invites[0].badge,'/cosmetic/club/real-madrid');
  assert.equal(pending.invites[0].name,a.name);
  let inviteId=pending.invites[0].id;
  await bridge(b,'declineInvite',{inviteId});
  assert.equal((await bridge(b,'activity')).invites.length,0);
  await s.post('/api/versus/league/cosmetics/equip',{...a.identity,itemId:'club-badge-barcelona',slot:'clubBadge'});
  await invite();const updated=(await bridge(b,'activity')).invites[0];
  assert.equal(updated.badge,'/cosmetic/club/barcelona');inviteId=updated.id;
  const guest=await bridge(b,'acceptInvite',{inviteId});assert.equal(guest.code,code);
  assert.equal((await api({action:'poll',session:guest.session,code})).players.length,2);
  await assert.rejects(bridge(b,'acceptInvite',{inviteId}));
  const standalone=await api({action:'login',name:b.name,password:b.password});
  assert.equal((await api({action:'poll',session:standalone.session,code})).me,1);
  const h=(action,opts)=>api({action,session,code,...opts});
  const g=(action,opts)=>api({action,session:guest.session,code,...opts});
  await g('ready',{game:0});
  await h('leave');
  await assert.rejects(h('leave'));
  const promoted=await g('poll');
  assert.equal(promoted.me,0);
  assert.equal(promoted.players[0].ready,false);
  await g('invite',{targetId:a.identity.playerId});
  const invitation=(await bridge(a,'activity')).invites[0];
  await bridge(a,'acceptInvite',{inviteId:invitation.id});
  await h('ready',{game:promoted.game});
  const playing=await g('ready',{game:promoted.game});
  assert.equal(playing.phase,'play');
  const msg={game:playing.game,round:1,text:'??',requestId:'repeat'};
  const first=await h('guess',msg);
  await new Promise(r=>setTimeout(r,400));
  const second=await h('guess',msg);
  assert.equal(second.log.length,1);
  assert(second.sequence>first.sequence);
  assert.equal((await g('guess',msg)).log.length,2);
  const q=bank.find(q=>JSON.stringify(q.steps)===JSON.stringify(playing.steps)&&q.hint===playing.hint);
  const correct={...msg,requestId:'correct',text:q.name};
  await h('guess',correct);
  const replay=await h('guess',correct);
  assert.equal(replay.players[1].score,1);
  assert.equal(replay.log.length,3);
  await g('leave');
  const reset=await h('poll');
  assert.equal(reset.me,0);
  assert.equal(reset.phase,'waiting');
  assert.equal(reset.players[0].score,0);
  assert.equal(reset.answer,null);
  assert.deepEqual(reset.history,[]);
  assert.equal((await bridge(a,'activity')).daily.played,0);
  await assert.rejects(h('guess',msg));
  await invite();
  const expired=(await bridge(b,'activity')).invites[0];
  await h('leave');
  await assert.rejects(g('join'));
  await assert.rejects(bridge(b,'acceptInvite',{inviteId:expired.id}));
  assert.equal((await bridge(b,'activity')).invites.length,0);
 }finally{await s.stop()}
});

const t=Date.parse('2026-12-06T23:59:59.999+08:00');
const players=(s=2,b=1)=>[{owner:'a',score:s},{owner:'b',score:b}];
test('real sharded league saves both wallets, inventory, ledger, daily caps and receipts together',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mini-ledger-'));
 process.env.YELLOWDOGS_LEAGUE_PATH=path.join(dir,'unused.json');
 try{
  const {YellowDogsLeagueService}=await import('../../versus/league-service.js');
  const create=()=>new YellowDogsLeagueService({statePath:path.join(dir,'league.json'),autoShard:true});
  let l=create();for(let id of ['a','b']){const u={id,nickname:'Manager '+id};l.beginDraft(u,'Team '+id);l.autoDraft(u);l.finishDraft(u);}
  l.state.v4LocalLeagueRounds={rounds:{one:{testPadding:'x'.repeat(8*1024*1024)}}};
  const balance=l.wallet('a').balance; l.save({forceFull:true});l=create();assert(l.shardStore);
  for(let i=0;i<11;i++){settle(l,'w'+i,players(),t);settle(l,'l'+i,players(0,1),t)}
  settle(l,'draw',players(0,0),t);
  l=create();settle(l,'w0',players(),t+1);
  for(const id of ['a','b']){
    assert.deepEqual(daily(l,id,t),{day:'2026-12-06',played:23,wins:11,losses:11,draws:1,coins:10000,packs:10});
    assert.equal(l.s4PackInventory(id).filter(x=>x.packType==='private-mixed'&&x.source==='mini-game').length,10);
    assert.equal(l.state.ledger.filter(x=>x.accountId===id&&x.type==='mini-game').length,20);
  }
  assert.equal(l.wallet('a').balance,balance+10000);
  const save=l.save;l.save=()=>{throw Error('disk')};assert.throws(()=>settle(l,'new',players(),t+1),/disk/);l.save=save;
  assert.equal(daily(l,'a',t+1).played,0);assert.equal(l.wallet('a').balance,balance+10000);
  settle(l,'unbuilt',[{owner:'registered',score:1},{owner:'b',score:0}],t,()=>true);
  l=create();
  const newcomer={id:'registered',nickname:'Registered'};
  assert.equal(daily(l,'registered',t).queued,1);
  l.beginDraft(newcomer,'New Club');l.autoDraft(newcomer);l.finishDraft(newcomer);
  const readyBalance=l.wallet('registered').balance;flushPending(l);l=create();flushPending(l);
  assert.equal(l.s4PackInventory('registered').filter(p=>p.source==='mini-game').length,1);
  assert.equal(l.wallet('registered').balance,readyBalance+500);
  settle(l,'new',players(),t+1);l=create();assert.equal(daily(l,'a',t+1).packs,1);assert.equal(daily(l,'b',t+1).coins,500);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('five rounds, concurrent final polls, rematch, expired and filled invitations',async()=>{
 let time=100000;
 const state={teams:['a','b','c'].map(ownerId=>({ownerId,name:ownerId})),wallets:{},ledger:[],s4Packs:{inventory:{},nextSequence:1}};
 const l={state,save(){},wallet:id=>state.wallets[id]??={balance:0},grantS4Pack(){},accountTeam:id=>state.teams.find(t=>t.ownerId===id),equippedTeamBadge(){},equippedClubBadge(){}};
 const activity=createActivity({account:id=>({id,nickname:id})},l,()=>time);
 const srv=http.createServer(activity.handle);await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 try{
  let code;const call=id=>{const {session}=activity.bridge({action:'open',playerId:id});return async(action,opts={})=>{
    const res=await fetch('http://127.0.0.1:'+srv.address().port+'/mini-game/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({session,action,code,...opts})});
    const body=await res.json();if(!res.ok)throw Error(body.error);return body;
  }};
  const a=call('a'),b=call('b'),c=call('c');
  ({code}=await a('create'));
  await a('invite',{targetId:'b'});time+=120001;assert.equal((await b('activity')).invites.length,0);
  await a('invite',{targetId:'b'});await a('invite',{targetId:'c'});
  await b('acceptInvite',{inviteId:(await b('activity')).invites[0].id});assert.equal((await c('activity')).invites.length,0);
  for(let game=1;game<=2;game++){
   await a('ready',{game:game-1});let snap=await b('ready',{game:game-1});
   for(let round=1;round<=5;round++){
     let q=bank.find(q=>JSON.stringify(q.steps)===JSON.stringify(snap.steps)&&q.hint===snap.hint);
     assert.equal((await a('guess',{text:q.name,game,round})).phase,'reveal');time+=6000;snap=await a('poll');
   }
   assert.equal(snap.phase,'done');assert.equal(snap.reward.packs,1);
   await Promise.all([a('poll'),b('poll')]);assert.equal(daily(l,'a',time).played,game);assert.equal(state.wallets.b.balance,500*game);
  }
 }finally{activity.close();srv.close()}
});
