import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {REAL_PLAYERS,isXPlayer} from '../versus/player-pool.js';
import {createSourceSnapshot} from '../versus/v4-adapter/source-snapshot.js';
import {prepareSourceTeam} from '../versus/v4-adapter/prepare-teams.js';
import {assertS4AssetInvariants} from '../versus/s4-assets.js';
import {computeLoanFeeBounds,validateLoanFee} from '../versus/public/loan-market-rules.js';

function join(service,id) {
  const user={id,nickname:id};
  service.beginDraft(user,id);service.autoDraft(user);service.finishDraft(user);
  return user;
}

test('single-season loan preserves ownership, wallet, eligibility and roster across save, reload and return',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'yffm-loans-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const statePath=path.join(dir,'league.json');
  let service=new YellowDogsLeagueService({statePath,rng:()=>.4});
  const parent=join(service,'parent'), borrower=join(service,'borrower');
  const home=service.accountTeam(parent.id),away=service.accountTeam(borrower.id);
  const card=service.playerCards(parent.id).find(c=>!isXPlayer(c.playerId) && !away.rosterIds.includes(c.playerId));
  assert.ok(card);
  const {minFee,maxFee,suggestedFee:fee}=service.loanFeeBoundsForCard(card);
  const create=()=>service.createLoanOffer(parent,{targetOwnerId:borrower.id,cardId:card.id,fee}).offer;
  const respond=(offer,action)=>service.respondLoanOffer(borrower,{offerId:offer.id,action});
  const before=[service.wallet(parent.id).balance,service.wallet(borrower.id).balance];
  assert.throws(()=>service.createLoanOffer(parent,{targetOwnerId:borrower.id,cardId:card.id,fee:maxFee+1}),/租借费/);
  assert.ok(fee>=minFee);
  let offer=create();
  assert.equal(service.cardLockedByTrade(card.id),true);
  service.withdrawLoanOffer(parent,{offerId:offer.id});
  offer=create();respond(offer,'reject');
  offer=create();
  assert.throws(()=>service.respondLoanOffer(parent,{offerId:offer.id,action:'accept'}),/未找到/);
  service.wallet(borrower.id).balance=0;
  assert.throws(()=>respond(offer,'accept'),/金币不足/);
  service.wallet(borrower.id).balance=before[1];
  const save=service.save;
  service.save=()=>{throw new Error('test write failure');};
  assert.throws(()=>respond(offer,'accept'),/test write failure/);
  service.save=save;
  assert.equal(service.state.activeLoans.length,0);
  assert.ok(!away.rosterIds.includes(card.playerId));
  assert.equal(service.loanMarketView(borrower.id).loanOffers.find(o=>o.id===offer.id).status,'pending');
  assert.deepEqual([service.wallet(parent.id).balance,service.wallet(borrower.id).balance],before);
  respond(offer,'accept');
  assert.throws(()=>respond(offer,'accept'),/已处理/);
  assert.deepEqual([service.wallet(parent.id).balance,service.wallet(borrower.id).balance],[before[0]+fee,before[1]-fee]);
  assert.ok(assertS4AssetInvariants(service.state));
  assert.equal(service.loanMarketView('spectator').loanOffers.length,0);
  assert.equal(service.loanMarketView('spectator').loanLockedCardIds.length,0);
  service=new YellowDogsLeagueService({statePath});
  const tenant=service.accountTeam(borrower.id);
  assert.ok(tenant.rosterIds.includes(card.playerId));
  assert.equal(service.representativeCard(parent.id,card.playerId),null);
  assert.equal(service.representativeCard(borrower.id,card.playerId)?.id,card.id);
  assert.equal(service.ownTeamView(borrower).roster.find(p=>p.id===card.playerId).activeCardId,card.id);
  assert.equal(service.state.s4Assets.cards[card.id].ownerId,parent.id);
  service.synchronizeRosterAfterCardTrade(tenant);
  const loanSnapshot=createSourceSnapshot({league:JSON.parse(JSON.stringify(service.state)),catalog:REAL_PLAYERS,traitCatalog:Object.values(service.state.s4Assets.cards).flatMap(c=>c.traitIds??[]).map(id=>({id,rules:[]}))});
  const capture=loanSnapshot.teams.find(t=>t.id===away.id).roster.find(p=>p.id===card.playerId);
  assert.equal(capture.card.id,card.id);
  assert.equal(capture.loanParentTeamId,home.id);
  const selected=(opponentTeamId)=>prepareSourceTeam(loanSnapshot,away.id,{competition:'league',side:1,seed:2,opponentTeamId});
  const ids=side=>[...(side.players??side.lineup),...side.substitutes].map(p=>p.id);
  assert.ok(ids(selected('other')).includes(card.playerId));
  assert.ok(!ids(selected(home.id)).includes(card.playerId));
  assert.ok(!ids(service.selectActualLineup(tenant,1,'cup',{opponentTeamId:home.id})).includes(card.playerId));
  const season=service.state.season.id;
  assert.equal(service.returnSeasonLoans('another-season'),0);
  assert.equal(service.returnSeasonLoans(season),1);
  assert.equal(service.returnSeasonLoans(season),0);
  assert.ok(!tenant.rosterIds.includes(card.playerId));
  assert.equal(service.cardLockedByTrade(card.id),false);
  assert.equal(service.representativeCard(parent.id,card.playerId).id,card.id);
  assert.ok(assertS4AssetInvariants(service.state));
});

test('loan fees use reinforced value and integer limits, with floors for low-value cards',()=>{
  const low=computeLoanFeeBounds(100);
  assert.deepEqual(low,{referenceValue:100,minFee:100,maxFee:1000,suggestedFee:100});
  const high=computeLoanFeeBounds(10000,2);
  assert.deepEqual(high,{referenceValue:20000,minFee:1000,maxFee:8000,suggestedFee:3000});
  for(const value of [999,8001,1000.5,NaN]) assert.equal(validateLoanFee(value,high).ok,false);
});

test('accept rechecks both active limits when several offers were made before the fifth signing',()=>{
  const service=new YellowDogsLeagueService({statePath:null,rng:()=>.4});
  const parent=join(service,'parent'), borrower=join(service,'borrower'), other=join(service,'other');
  const candidates=service.playerCards(parent.id).filter(card=>!isXPlayer(card.playerId) &&
    !service.accountTeam(borrower.id).rosterIds.includes(card.playerId) &&
    !service.accountTeam(other.id).rosterIds.includes(card.playerId));
  assert.ok(candidates.length>=7);
  service.wallet(borrower.id).balance=100000;
  const send=(sender,receiver,card)=>service.createLoanOffer(sender,{targetOwnerId:receiver.id,cardId:card.id,fee:service.loanFeeBoundsForCard(card).minFee}).offer;
  const accept=(account,offer)=>service.respondLoanOffer(account,{offerId:offer.id,action:'accept'});
  const pendingOut=send(parent,other,candidates[5]);
  const otherCard=service.playerCards(other.id).find(card=>!isXPlayer(card.playerId) && !service.accountTeam(borrower.id).rosterIds.includes(card.playerId) && !candidates.slice(0,5).some(c=>c.playerId===card.playerId));
  const pendingIn=send(other,borrower,otherCard);
  for (const card of candidates.slice(0,5)) accept(borrower,send(parent,borrower,card));
  assert.throws(()=>accept(other,pendingOut),/租出上限/);
  assert.throws(()=>accept(borrower,pendingIn),/租入上限/);
  assert.equal(service.state.activeLoans.length,5);
  assert.equal(service.state.ledger.filter(e=>e.type==='loan-fee-paid').length,5);
  assert.equal(service.returnSeasonLoans(service.state.season.id),5);
  assert.equal(service.state.loanOffers.filter(o=>o.status==='expired').length,2);
});
