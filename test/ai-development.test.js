import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {developAiClub,grantAiReward,replaceAiSponsorTraits} from '../versus/ai-development.js';
import {chooseAiTrait} from '../versus/ai-trait-selection.js';
import {compileRealMatch} from '../versus/v4-adapter/compile-match.js';
import {createMatch,advanceMatch} from '../versus/v4/engine.js';
import {createPlayerReportLedger} from '../versus/v4-host/player-report.js';
import {VERSION} from '../versus/v4/world.js';
import {s4CardBaseOverall} from '../versus/s4-balance.js';
import {seededAiRandom} from '../versus/ai-clubs.js';
import {aiEquippedCard} from '../versus/public/s4-card-priority.js';
import {isS4Legend,REAL_PLAYERS} from '../versus/player-pool.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {createSourceSnapshot} from '../versus/v4-adapter/source-snapshot.js';
import {prepareSourceTeam} from '../versus/v4-adapter/prepare-teams.js';
const service=()=>new YellowDogsLeagueService({statePath:null,now:()=>Date.parse('2026-11-24T11:00:00+08:00'),rng:()=>.31});
test('AI 正式赛按上场卡扣损；换卡、重试、友谊赛和中止不会误扣',()=>{
 const s=service(),fixture=s.state.rounds[0].fixtures[0],team=s.state.teams.find(t=>t.id===fixture.awayId);
 grantAiReward(team,'trial','r1','private-mixed',8);
 const id=team.preferredStarterIds.find(id=>REAL_PLAYERS.find(p=>p.id===id).role==='GK');
 const card=aiEquippedCard(team,id),source=REAL_PLAYERS.find(p=>p.id===id);
 Object.assign(card,{upgradeLevel:4,traitIds:['nine-dragons-coffin']});
 const snapshot=createSourceSnapshot({league:s.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS});
 const input=compileRealMatch(snapshot,{...fixture,fixtureId:'ai-wear',seed:'wear',duration:60}).input;
 const match=createMatch(input),ledger=createPlayerReportLedger(input,VERSION);
 advanceMatch(match,10000);ledger.consume(match.events);
 const report=ledger.finish(match.state),carrier=report.teams[1].players.find(p=>p.nineDragonsActive);
 assert.equal(carrier?.matchCardId,card.id);
 const spare={...card,id:card.id+'-duplicate'};
 team.aiDevelopment.cards[id].push(spare);
 team.aiDevelopment.equipped[id]=spare.id;
 const base=s4CardBaseOverall(source,card);
 for(const [competition,abandoned] of [['friendly',false],['cup',true]]){
   s.settleNineDragons({...fixture,id:'skip',competition,report:{...report,abandoned}});
   assert.equal(s4CardBaseOverall(source,card),base);
 }
 const record=s.finalizeFixture(fixture,1,{report});
 s.settleNineDragons(record);
 assert.equal(card.permanentOverallPenalty,1);
 assert.equal(carrier.nineDragonsWear.after,base-1);
 assert.equal(s.state.ledger.filter(e=>e.type==='nine-dragons'&&e.cardId===card.id).length,1);
 s.settleNineDragons({...record,id:'cup',competition:'cup'});
 assert.equal(card.permanentOverallPenalty,2);
 assert.equal(spare.permanentOverallPenalty,undefined);
 // At the floor a grown card can still lose its last point of growth.
 const ordinary=REAL_PLAYERS.find(p=>p.grade==='B'&&p.overall>50);
 const grown={id:'ai:floor',playerId:ordinary.id,growthBonus:1,permanentOverallPenalty:ordinary.overall-50};
 team.aiDevelopment.cards[ordinary.id]=[grown];
 const floor={...record,competition:'cup',report:{teams:[{players:[]},{players:[{id:ordinary.id,nineDragonsActive:true,matchCardId:grown.id}]}]}};
 for(const id of ['floor1','floor2'])s.settleNineDragons({...floor,id});
 assert.equal(s4CardBaseOverall(ordinary,grown),50);
 assert.equal(grown.permanentOverallPenalty,ordinary.overall-49);
});

test('同一组三选一随前锋职责、高位压迫和队长身份改变',()=>{
 const get=id=>YDL_TRAIT_CARDS.find(t=>t.id===id);
 const player={id:'p',role:'ST',overall:80},team={tacticalPlans:{opening:{playerDuties:{p:'targetForward'}}}};
 const pick=(...ids)=>chooseAiTrait(team,player,ids.map(get)).id;
 const speed='custom-2c1cb6a5-becb-47d2-bad7-1f52b3716c20',aerial='aerial-beacon';
 assert.equal(pick(speed,aerial),aerial);
 team.tacticalPlans.opening.playerDuties.p='advancedForward';
 assert.equal(pick(speed,aerial),speed);
 player.role='DM';team.tacticalPlans.opening.playerDuties.p='ballWinningMidfielder';
 const hound='high-press-hound',immunity='custom-dc038995-c237-4fa4-b29a-b0e5abf0921a';
 team.tacticalPlans.opening.defensiveBlock='lowBlock';
 assert.equal(pick(hound,immunity),immunity);
 team.tacticalPlans.opening.defensiveBlock='highPress';
 assert.equal(pick(hound,immunity),hound);
 const boss='captain-boss';
 assert.equal(pick(boss,immunity),immunity);
 team.captainId='p';assert.equal(pick(boss,immunity),boss);
});

test('AI 卡库重选只改带资槽位，含未装备副卡；可重试且真人保留原选择',()=>{
 const s=service(),team=s.state.teams[0];
 grantAiReward(team,'trial','r1','private-mixed',8);
 const original=aiEquippedCard(team,team.rosterIds[0]);
 const card={...original,id:original.id+'-spare',upgradeLevel:7,traitIds:['sponsor-entry','sweeper-keeper']};
 team.aiDevelopment.cards[card.playerId].push(card);
 const before=structuredClone(team),human=structuredClone({...team,ownerId:'human'});
 assert.deepEqual(replaceAiSponsorTraits(human),[]);
 const [change]=replaceAiSponsorTraits(team);
 assert.equal(change.cardId,card.id);
 assert.ok(!['sweeper-keeper','sponsor-entry'].includes(change.selected));
 assert.deepEqual(replaceAiSponsorTraits(team),[]);
 before.aiDevelopment.cards[card.playerId].at(-1).traitIds[0]=change.selected;
 assert.deepEqual(team,before);
 assert.equal(human.aiDevelopment.cards[card.playerId].at(-1).traitIds[0],'sponsor-entry');
});

test('休赛期合卡到 +4 和 +7 都从合资格特性中选取，二槽保留第一项',()=>{
 for(const level of [3,6]){
   const team=service().state.teams[0];
   grantAiReward(team,'trial','init','private-mixed',0);
   const player=REAL_PLAYERS.find(p=>p.id===team.rosterIds[0]),card=aiEquippedCard(team,player.id);
   const first='sweeper-keeper';
   Object.assign(card,{upgradeLevel:level,traitIds:level===6?[first]:[]});
   team.aiDevelopment.cards[player.id].push({...structuredClone(card),id:card.id+'-material',traitIds:[]});
   let seed=0;
   while(seededAiRandom('ai-offseason:'+team.id+':'+seed)()>=.4)seed++;
   assert.ok(developAiClub(team,String(seed)));
   const upgraded=aiEquippedCard(team,player.id);
   assert.equal(upgraded.upgradeLevel,level+1);
   assert.equal(new Set(upgraded.traitIds).size,level===6?2:1);
   assert.ok(!upgraded.traitIds.includes('sponsor-entry'));
   if(level===6)assert.equal(upgraded.traitIds[0],first);
 }
});
test('AI grants, growth, reload and takeover leave player assets, reservations and RNG independent',()=>{
 const s=service(),team=s.state.teams[0],op=s.state.teams[1],season=s.state.season.id;
 const before=JSON.stringify(s.state.s4Assets),market=s.publicPackCandidates().map(p=>p.id);
 for(let round=1;round<=14;round++){
  s.state.matches.push({id:'growth-test-'+round,homeId:team.id,awayId:op.id,score:[1,0],round,competition:'league'});
  s.payRewards(round);s.payRewards(round);
 }
 assert.equal(Object.values(team.aiDevelopment.grants).flatMap(g=>g.cardIds).length,112);
 const cupEvent={stage:'roundOf16',id:'r16'};
 s.grantCupReward(team.id,cupEvent,'advance');s.grantCupReward(team.id,cupEvent,'advance');
 const won=s.grantCupReward(team.id,{stage:'final',id:'final'},'champion');
 const prize=Object.values(team.aiDevelopment.cards).flat().find(c=>c.id===won.cardIds[0]);
 assert.equal(prize.upgradeLevel,2);assert.ok(isS4Legend(REAL_PLAYERS.find(p=>p.id===prize.playerId)));
 assert.ok(!team.aiDevelopment.privateIds.includes(prize.playerId));
 assert.equal(team.aiDevelopment.privateIds.length,team.rosterIds.filter(id=>!isS4Legend(REAL_PLAYERS.find(p=>p.id===id))).length+1);
 assert.deepEqual(s.publicPackCandidates().map(p=>p.id),market);
 assert.equal(JSON.stringify(s.state.s4Assets),before);
 assert.equal(developAiClub(team,season),true);
 assert.equal(developAiClub(team,season),false);
 assert.equal(team.rosterIds.length,23);assert.equal(new Set(team.rosterIds).size,23);
 const staged=JSON.stringify(team.aiDevelopment.equipped);
 grantAiReward(team,'next','r1','private-mixed',8);
 assert.equal(JSON.stringify(team.aiDevelopment.equipped),staged);
 const snap=createSourceSnapshot({league:s.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS});
 const prepared=prepareSourceTeam(snap,team.id,{opponentTeamId:op.id});
 assert.ok(prepared.players.some(p=>p.upgradeLevel>0));
 for(const p of [...prepared.players,...prepared.substitutes])assert.equal(p.upgradeLevel,aiEquippedCard(team,p.id).upgradeLevel);
 const publicPool=new Set(s.publicPackCandidates().map(p=>p.id));
 assert.ok(team.rosterIds.some(id=>publicPool.has(id)));
 const restored=JSON.parse(JSON.stringify(team));
 assert.deepEqual(grantAiReward(restored,'next','r1','private-mixed',8),restored.aiDevelopment.grants['next:r1']);
 const human={id:'test-real',nickname:'Test'};
 s.beginDraft(human,'测试队');s.autoDraft(human);
 const seat=s.state.teams.find(t=>t.id===s.state.drafts[human.id].teamId);
 grantAiReward(seat,season,'test-takeover','private-mixed',8);
 s.finishDraft(human);
 assert.equal(seat.aiDevelopment,undefined);
 assert.ok(Object.values(s.state.s4Assets.cards).every(c=>!c.id.startsWith('ai:')));
});
test('identical player IDs in human and AI lineups read independent cards and traits',()=>{
 const s=service(),team=s.state.teams[0];
 grantAiReward(team,'trial','r1','private-mixed',8);
 const id=team.rosterIds[0],ai=aiEquippedCard(team,id);ai.upgradeLevel=4;
 const human={...team,id:'other',aiClub:undefined,ownerId:'human',aiDevelopment:undefined};
 const snap=createSourceSnapshot({league:{season:{id:'trial'},teams:[team,human],s4Assets:{cards:{human:{id:'human-card',playerId:id,ownerId:'human',upgradeLevel:2,traitIds:[]}}}},catalog:REAL_PLAYERS,traitCatalog:[]});
 assert.equal(snap.teams[0].roster.find(p=>p.id===id).card.upgradeLevel,4);
 assert.equal(snap.teams[1].roster.find(p=>p.id===id).card.upgradeLevel,2);
 assert.deepEqual(grantAiReward(human,'trial','r1','private-mixed',8),null);
});

test('the last competition opens the offseason once; two season receipts remain valid after reload',()=>{
 const s=service(),team=s.state.teams[0],season=s.state.season.id;
 grantAiReward(team,season,'league:1','private-mixed',8);
 s.state.season.status='completed';s.state.cup.status='active';
 s.developAiTeamsAfterSeason();
 assert.equal(team.aiDevelopment.lastOffseason,undefined);
 s.state.cup.status='completed';s.developAiTeamsAfterSeason();
 assert.equal(team.aiDevelopment.lastOffseason,season);
 grantAiReward(team,'next','league:1','private-mixed',8);
 assert.equal(developAiClub(team,'next'),true);
 const restored=JSON.parse(JSON.stringify(team)),saved=JSON.stringify(restored);
 assert.equal(developAiClub(restored,season),false);
 assert.equal(developAiClub(restored,'next'),false);
 assert.equal(JSON.stringify(restored),saved);
});
