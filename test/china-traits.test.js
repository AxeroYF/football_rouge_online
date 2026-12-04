import test from 'node:test';
import assert from 'node:assert/strict';
import {planChinaTraits,planWageEvent} from '../versus/v4/china-traits.js';
import {applyKickoffTraits,kickoffTraitAnnouncements} from '../versus/v4/kickoff-traits.js';
import {createMatch,advanceMatch,penalizeFoul} from '../versus/v4/engine.js';
import {createMatchCommentary} from '../versus/v4-host/match-commentary.js';
import {publicEvent} from '../versus/v4-stream/codec.js';
import {inboxStructuredMarkup} from '../versus/public/inbox-content.js';
import {createS4Card} from '../versus/s4-assets.js';
import {SPECIAL_ATTRIBUTE_GRADE_WEIGHTS,SPECIAL_ATTRIBUTE_KEYS} from '../versus/public/s4-special-attributes.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {YDL_TRAIT_BY_ID,KUNGFU_DRAFT_ID,traitAllowsSeries} from '../versus/trait-pool.js';
import {CHINA_PLAYERS,REAL_PLAYERS} from '../versus/player-pool.js';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {shotDiagnostics} from '../versus/v4/diagnostics.js';
const wage=YDL_TRAIT_BY_ID['china-wage-dispute'];
const warmup=YDL_TRAIT_BY_ID['china-warmup-king'];
const redemption=YDL_TRAIT_BY_ID['china-redemption'];

test('同场回放复用同一句开场解说，不同种子可抽全四句',()=>{
  for(const flag of ['redemption','warmupKing']){
    const p={id:'cn-test',name:'测试中锋',[flag]:true},seen=new Set();
    for(let i=0;i<64;i++){
      const [line]=kickoffTraitAnnouncements(p,'测试队',i,0);
      assert.deepEqual(kickoffTraitAnnouncements(p,'测试队',i,0),[line]);
      assert.ok(line.text.includes(p.name));
      seen.add(line.text);
    }
    assert.equal(seen.size,4);
  }
});

test('中国功夫遇到免伤对手时，直播只播报冲撞与自身伤退',()=>{
  const match=createMatch(demoInput(),{recording:false});
  const s=match.state,actor=s.players.find(p=>p.key==='0:p10');
  for(const p of s.players.filter(p=>p.side===1))p.injuryImmune=true;
  s.kungfu={count:1,pending:[{key:actor.key,due:0,victim:0,delay:0}]};
  advanceMatch(match,5);
  const victim=s.players.find(p=>p.side===1);
  assert.equal(victim.injury,undefined);
  const collision=match.events.find(e=>e.traitNarration);
  assert.ok(collision.text.includes(actor.name) && collision.text.includes(victim.name));
  assert.match(collision.text,/发生冲撞/);
  const live=createMatchCommentary();
  live.consume([publicEvent(collision)],s.input.teams);
  assert.equal(live.feed()[0].text,collision.text);
});

test('所有中国球员的四项均在新卡生成时按个人权重抽取',()=>{
  for (const p of CHINA_PLAYERS) {
    const count=Object.fromEntries(SPECIAL_ATTRIBUTE_KEYS.map(k=>[k,{S:0,A:0,B:0,C:0}]));
    const state={s4Assets:{cards:{},nextCardSequence:1}};
    for(let i=0;i<100;i++) {
      const card=createS4Card(state,{ownerId:'sample',playerId:p.id,rng:()=>(i+.5)/100});
      for (const key of SPECIAL_ATTRIBUTE_KEYS) count[key][card.specialAttributes[key]]++;
    }
    for (const key of SPECIAL_ATTRIBUTE_KEYS) {
      assert.deepEqual(count[key],p.specialWeights[key]);
      const base=SPECIAL_ATTRIBUTE_GRADE_WEIGHTS[p.grade];
      const advantage=count[key].S+count[key].A-base.S-base.A;
      assert.ok(advantage>=2 && advantage<=6);
    }
  }
});

test('知耻后勇仅在实际犯规吃牌时加播，直播保留判罚和专属台词',()=>{
  const match=createMatch(demoInput()),s=match.state;
  const defender=s.players.find(p=>p.key==='1:p2'),carrier=s.players.find(p=>p.key==='0:p10');
  defender.redemption=true;
  const profile={speed:0,behind:false,penalty:false,dogso:false};
  penalizeFoul(match,defender,carrier,profile,{card:null,severity:'careless'});
  assert.ok(!match.events.some(e=>e.traitNarration));
  penalizeFoul(match,defender,carrier,profile,{card:'red',severity:'excessive'});
  const event=match.events.find(e=>e.type==='redCard');
  const live=createMatchCommentary();
  live.consume([publicEvent(event)],s.input.teams);
  assert.equal(live.feed()[0].text,event.text);
  assert.match(event.text,/被红牌罚下.*脸都不要了/);
});

test('工资结算邮件按到账金额和实际下降的球员填词',()=>{
  const mail=wageEvent=>inboxStructuredMarkup({type:'matchweek',payload:{settlementVersion:1,
    starterWage:{totalWage:900,paidWage:300,wageEvent}}});
  assert.match(mail({kind:'arrears',refund:300,losses:[]}),/欠薪生效】情怀到位，钱包不累。本场已为俱乐部省下并返还工资 300 金币/);
  const html=mail({kind:'strike',refund:900,losses:[{name:'郑智',before:71,after:70},{name:'武磊',before:80,after:79},{name:'范志毅',before:50,after:50}]});
  assert.match(html,/罢工爆发】返还三倍工资 900 金币，但郑智、武磊因薪资风波心态受损/);
  assert.doesNotMatch(html,/范志毅因薪资风波心态受损/);
});

test('中国专属、官方名称和多人赛前概率边界',()=>{
  for(const trait of [wage,warmup,redemption,YDL_TRAIT_BY_ID[KUNGFU_DRAFT_ID]]){
    assert.equal(traitAllowsSeries(trait,CHINA_PLAYERS[0]),true);
    assert.equal(traitAllowsSeries(trait,REAL_PLAYERS[0]),false);
    assert.deepEqual(trait.eligibleRoleGroups,['ANY']);
  }
  assert.equal(wage.name,'讲奉献越讲越宽');
  const starters=Array.from({length:11},(_,i)=>({id:String(i),matchCardId:'card'+i,traitDefinitions:i<2?[wage]:[]}));
  assert.equal(planWageEvent(starters,()=>.03999).kind,'strike');
  assert.equal(planWageEvent(starters,()=>.04).kind,'arrears');
  assert.equal(planWageEvent(starters,()=>.2),null);
  const full=starters.map(p=>({...p,traitDefinitions:[wage]}));
  assert.equal(planWageEvent(full,()=>.99999).kind,'arrears');
  assert.equal(new Set(planWageEvent(full,()=>.01).targets.map(p=>p.cardId)).size,3);
});

test('罢工按实扣工资结算，损耗绑定三张出场卡，重试无重复；单卡战绩跨赛事',()=>{
  const svc=new YellowDogsLeagueService({statePath:null,rng:()=>.37}),user={id:'cn-traits',nickname:'专属测试'};
  svc.beginDraft(user,'专属测试队');svc.autoDraft(user);svc.finishDraft(user);
  const team=svc.accountTeam(user.id);
  const cards=CHINA_PLAYERS.slice(0,4).map(p=>svc.grantS4Card(team,p.id,{grantOwnership:false}));
  const players=cards.map(c=>({id:c.playerId,matchCardId:c.id,overall:85,startedMatch:true}));
  const event={kind:'strike',holders:1,targets:players.slice(0,3).map(p=>({playerId:p.id,cardId:p.matchCardId}))};
  const record={id:'cn-test',division:'B',competition:'cup',playedAt:100,score:[1,4],report:{teams:[{players,wageEvent:event},{players:[]}]}};
  svc.wallet(user.id).balance=100;
  const summary=svc.settleStarterWagesAfterMatch(team,record,0);
  assert.equal(summary.chargedWage,440);
  assert.equal(summary.paidWage,100);
  assert.equal(summary.wageEvent.refund,300);
  assert.equal(svc.wallet(user.id).balance,-40);
  assert.deepEqual(svc.settleStarterWagesAfterMatch(team,record,0),summary);
  assert.equal(svc.wallet(user.id).balance,-40);
  const entries=svc.state.ledger.filter(entry=>entry.matchId===record.id);
  assert.deepEqual(entries.map(entry=>[entry.type,entry.amount]),[['starter-wage',-440],['wage-dispute',300]]);
  const next={id:'cn-next',division:'B',competition:'cup',report:{teams:[{players,wageEvent:{kind:'arrears',holders:1}}]}};
  const arrears=svc.settleStarterWagesAfterMatch(team,next,0);
  assert.equal(arrears.paidWage,0);
  assert.equal(arrears.wageEvent.refund,0);
  assert.equal(svc.wallet(user.id).balance,-480);
  for(const [i,c] of cards.entries())assert.equal(svc.state.s4Assets.cards[c.id].permanentOverallPenalty??0,i<3?1:0);
  svc.recordChinaAppearances(record);
  const card=svc.state.s4Assets.cards[cards[0].id];
  assert.equal(card.lastOfficialAppearance.goalDifference,-3);
  svc.recordChinaAppearances({...record,competition:'friendly',score:[4,0]});
  assert.equal(card.lastOfficialAppearance.goalDifference,-3);
  const attrs={finishing:60,aggression:60,workRate:60,discipline:60};
  const player={attributes:attrs,lastOfficialAppearance:card.lastOfficialAppearance};
  const boosted=applyKickoffTraits(player,[redemption],1,0,'cup',false);
  assert.deepEqual(boosted.attributes,{finishing:66,aggression:81,workRate:81,discipline:51});
  svc.recordChinaAppearances({...record,id:'next',playedAt:101,competition:'league',score:[0,2]});
  assert.equal(applyKickoffTraits({...player,lastOfficialAppearance:card.lastOfficialAppearance},[redemption],1,0,'league',true).redemption,undefined);
  assert.deepEqual(player.attributes,attrs);
});

test('中国功夫每场跨队合计最多两人，自己固定伤停两场',()=>{
  const match=createMatch(demoInput({duration:180,format:'full'}),{recording:false});
  const s=match.state;
  for(const p of s.players)p.traitDefinitions=[YDL_TRAIT_BY_ID[KUNGFU_DRAFT_ID]];
  planChinaTraits(match,()=>{});
  assert.ok(s.kungfu.pending.length>2);
  for(const p of s.kungfu.pending)p.due=0;
  for(let i=0;i<1200 && s.kungfu;i++)advanceMatch(match,1);
  assert.equal(s.players.filter(p=>p.injury?.cause==='kungfuSelf' && p.injury.injuryRounds===2).length,2);
  assert.equal(s.players.filter(p=>p.injury?.cause==='kungfuOpponent').length,2);
  assert.equal(match.events.filter(e=>e.type==='traitActivated' && /中国功夫/.test(e.text)).length,2);
});

test('热身赛之王仅在热身类型触发，同种子同射位实测射门转化',t=>{
  const totals=[{shots:0,goals:0},{shots:0,goals:0}];
  for(let seed=0;seed<180;seed++) for(const variant of [0,1]){
    const match=createMatch(demoInput({duration:30,seed:'paired-finish-'+seed}),{recording:false}),s=match.state;
    for(const p of s.players)Object.assign(p,{x:35,y:4+p.number,vx:0,vy:0});
    const shooter=s.players.find(p=>p.key==='0:p10');
    Object.assign(shooter,{x:91+seed%7,y:30+seed%9,facing:0,nextDecision:0});
    Object.assign(s.players.find(p=>p.key==='1:p1'),{x:101,y:32+seed%6});
    Object.assign(shooter,applyKickoffTraits(shooter,[warmup],seed,0,variant?'friendly':'league',true));
    assert.equal(Boolean(shooter.warmupKing),Boolean(variant));
    s.ball={mode:'held',holder:shooter.key,x:shooter.x,y:shooter.y,z:0,vx:0,vy:0,flight:null};
    s.rules={offside:null,restartTouch:null};
    advanceMatch(match,1);
    const shot=match.events.find(e=>e.type==='shot' && e.actor===shooter.key);
    if(!shot)continue;
    advanceMatch(match,14);
    const result=shotDiagnostics([shot,...match.events.filter(e=>e.decisionId===shot.id && e!==shot)]);
    totals[variant].shots++;
    totals[variant].goals+=result.total.goals;
  }
  t.diagnostic(JSON.stringify(totals));
  assert.ok(totals[0].shots>=150 && totals[1].shots>=150);
  assert.ok(totals[1].goals/totals[1].shots > totals[0].goals/totals[0].shots+.08);
});
