import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { YellowDogsLeagueService } from '../versus/league-service.js';
import { computeHomeTicketIncome, cupAppearanceFeeForStage, estimateLineupMatchWage, leagueMatchRewardForDivision, playerMatchWage } from '../versus/public/club-finance-rules.js';
import { inboxStructuredMarkup } from '../versus/public/inbox-content.js';

function fixture(statePath=null) {
  const service = new YellowDogsLeagueService({statePath,backupDir:null,rng:()=>.4});
  const user = {id:'finance-owner',nickname:'薪资验收'};
  service.beginDraft(user,'薪资测试队');
  service.autoDraft(user);
  service.finishDraft(user);
  const home = service.accountTeam(user.id);
  const away = service.state.teams.find(t=>t.id!==home.id);
  return {service,user,home,away};
}

test('finance brackets, broadcast rewards and attendance use the division and last five league results', () => {
  const ovrs=[75,76,82,83,88,89,93,94];
  assert.deepEqual(ovrs.map(n=>playerMatchWage(n,'B')),[30,60,60,110,110,180,180,260]);
  assert.deepEqual(ovrs.map(n=>playerMatchWage(n,'A')),[40,80,80,150,150,245,245,350]);
  for(const [division,expected] of [['A',[2200,1900,1600]],['B',[1600,1400,1200]]]) {
    assert.deepEqual(['win','draw','loss'].map(r=>leagueMatchRewardForDivision(division,r)),expected);
  }
  assert.deepEqual(['league','swiss','roundOf16','quarterfinals','semifinals','final'].map(cupAppearanceFeeForStage),[1200,1200,1500,2000,2500,3500]);
  assert.deepEqual(computeHomeTicketIncome({division:'A',form:['L','W','W','W','W','W']},.4),
    {capacity:30000,attendanceRate:1,attendance:30000,unitPrice:.15,amount:6300});
  assert.equal(computeHomeTicketIncome({division:'B',form:['W','L','L','L','L','L']}).amount,1575);
  assert.equal(computeHomeTicketIncome({division:'B',form:['D']}).amount,2236);
});

test('only the actual starting eleven incur wages, with one full debit even across zero', () => {
  const {service,user,home}=fixture();
  const players=Array.from({length:11},(_,i)=>({id:String(i),overall:70,effectiveOverall:94,startedMatch:true}));
  players.unshift({id:'sub',overall:99,enteredAsSubstitute:true});
  const record={id:'finance-wages',division:'A',competition:'league',report:{teams:[{players}]}};
  const wallet=service.wallet(user.id);
  wallet.balance=100;
  const result=service.settleStarterWagesAfterMatch(home,record,0);
  assert.deepEqual(result,{division:'A',starterCount:11,totalWage:3850,chargedWage:3850,paidWage:100,unpaidWage:3750});
  assert.equal(wallet.balance,-3750);
  assert.deepEqual(service.settleStarterWagesAfterMatch(home,record,0),result);
  assert.equal(wallet.balance,-3750);
  assert.equal(service.state.ledger.find(e=>e.matchId===record.id).amount,-3850);
  assert.equal(service.state.ledger.filter(e=>e.matchId===record.id).length,1);
  assert.equal(service.settleStarterWagesAfterMatch(home,{...record,competition:'friendly'},0),null);
  assert.equal(service.settleStarterWagesAfterMatch(home,{...record,report:{abandoned:true}},0),null);
});

test('awards offset a wage deficit, purchases require the full price, and fines preserve outstanding debt', () => {
  const {service,user,home,away}=fixture();
  const wallet=service.wallet(user.id);
  const players=Array.from({length:11},()=>({overall:85,startedMatch:true}));
  const report={teams:[{players,headCoach:{id:'infantino',tacticEnabled:true,settlementModifiers:{scandalChance:1,scandalFine:4000}}}]};
  const game={id:'debt-game',competition:'league',division:'B',report};
  wallet.balance=300;
  service.settleStarterWagesAfterMatch(home,game,0);
  assert.equal(wallet.balance,-910);
  service.settleHeadCoachPostMatchEffects(home,game,0);
  assert.equal(wallet.balance,-910);
  const buy=()=>service.buyS4Packs(user,'private-mixed',1);
  assert.throws(buy,/金币不足/);
  for (const round of [1,2]) {
    service.state.matches.push({id:'debt-reward-'+round,division:'B',competition:'league',round,homeId:away.id,awayId:home.id,score:[1,0]});
    service.payRewards(round);
    service.payRewards(round);
    if (round===1) {
      assert.equal(wallet.balance,290);
      assert.throws(buy,/金币不足/);
      assert.equal(wallet.balance,290);
    }
  }
  assert.equal(wallet.balance,1490);
  buy();
  assert.equal(wallet.balance,490);
});

test('a saved wage deficit survives reopening the world and settlement is not repeated', t => {
  const dir=mkdtempSync(join(tmpdir(),'ydl-wage-debt-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'league.json');
  const {service,user,home,away}=fixture(file);
  const record={id:'saved-wage',competition:'cup',homeId:home.id,awayId:away.id,report:{teams:[{players:[{overall:85,startedMatch:true}]}]}};
  service.state.matches.push(record);
  service.wallet(user.id).balance=0;
  service.settleStarterWagesAfterMatch(home,record,0);
  service.save({forceFull:true,skipDailyBackup:true});
  const reopened=new YellowDogsLeagueService({statePath:file,backupDir:null});
  reopened.settleStarterWagesAfterMatch(reopened.accountTeam(user.id),reopened.state.matches.find(m=>m.id===record.id),0);
  assert.equal(reopened.wallet(user.id).balance,-110);
});

test('a played cup tie reconciles both cash entries and the ticket receipt in one mail, even on retry', () => {
  const {service,user,home,away}=fixture();
  service.state.season.status='active';
  service.startCup();
  const event={id:'finance-cup',stage:'quarterfinals',round:2,leg:1};
  const matchFixture={id:'finance-cup-tie',homeId:home.id,awayId:away.id};
  const created=service.createFixtureMatch(matchFixture,event.round,service.now(),{competitionMode:'cup',matchEngine:'v2'});
  // The public simulator uses the normal settlement entry point. Build one short
  // report from the locked seats without playing an entire match in this test.
  const teams=created.match.teams.map(t=>({id:t.id,name:t.name,formation:'4-4-2',players:t.players.slice(0,11).map(p=>({
    id:p.id,name:p.name,overall:p.overall,role:p.role,startedMatch:true,rating:6,fitness:100,
    stats:{goals:0,assists:0,saves:0,yellowCards:0,redCards:0},position:{x:50,y:50}
  }))}));
  const match={report:{score:[1,0],teams,importantEvents:[]},winnerIndex:0};
  const wallet=service.wallet(user.id), before=wallet.balance;
  const record=service.finalizeCupFixture(matchFixture,event,match);
  const actual=service.state.ledger.filter(e=>e.matchId===record.id && e.accountId===user.id);
  const tickets = actual.find(e=>e.type==='home-ticket-income');
  assert.equal(tickets.unitPrice, home.division === 'A' ? .15 : .105);
  assert.equal(tickets.amount, Math.floor(tickets.attendance * (home.division === 'A' ? 150 : 105) / 1000));
  assert.equal(actual.find(e=>e.type==='cup-appearance-fee').amount,2000);
  assert.equal(actual.find(e=>e.type==='starter-wage').amount,-estimateLineupMatchWage(teams[0].players,home.division));
  assert.equal(wallet.balance,before+actual.reduce((sum,e)=>sum+e.amount,0));
  const mail=service.state.inbox[home.id].find(m=>m.matchId===record.id);
  const markup=inboxStructuredMarkup(mail);
  for(const label of ['冠军杯出场费','主力球员工资','主场门票']) assert.ok(markup.includes(label));
  const after=wallet.balance;
  service.finalizeCupFixture(matchFixture,event,match);
  assert.equal(wallet.balance,after);
});

test('promotion sends one wage plan and new top-flight league rewards use the match division', () => {
  const {service,user,home,away}=fixture();
  const wageB=service.clubManagementView(user).stadium.estimatedMatchWage;
  assert.equal(home.division,'B');
  home.table.points=100;
  service.state.season.status='completed';
  service.state.season.currentRound=14;
  service.state.rounds.forEach(round=>{round.status='complete';});
  service.applyDivisionMovement();
  assert.equal(home.division,'A');
  const wageA=service.clubManagementView(user).stadium.estimatedMatchWage;
  assert.ok(wageA>wageB);
  service.applyDivisionMovement();
  const plans=service.state.inbox[home.id].filter(m=>m.id.startsWith('wage-plan:'));
  assert.equal(plans.length,1);
  for (const w of [wageB,wageA]) assert.ok(plans[0].body.includes(w.toLocaleString('zh-CN')));
  for(const [i,score] of [[0,[2,0]],[1,[0,0]],[2,[0,3]]]) {
    const record={id:'top-flight-'+i,division:'A',competition:'league',round:i+1,homeId:away.id,awayId:home.id,score};
    service.state.matches.push(record);
    service.payRewards(i+1);
    service.payRewards(i+1);
    const cash=service.state.ledger.filter(e=>e.type==='league-match-reward' && e.matchId===record.id && e.accountId===user.id);
    assert.deepEqual(cash.map(e=>e.amount),[[1600,1900,2200][i]]);
  }
});

test('stadium naming opens at sixth in the top division after three rounds', () => {
  const {service,user,home}=fixture();
  home.division='A';
  const rivals=service.state.teams.filter(t=>t!==home && t.division==='A');
  rivals.slice(0,5).forEach(t=>{t.table.points=10;});
  home.table.points=5;
  const view=()=>service.clubManagementView(user);
  const naming=()=>view().contractTypes.find(c=>c.id==='stadium');
  home.table.played=2;
  assert.equal(naming().unlocked,false);
  home.table.played=3;
  assert.equal(naming().currentRank,6);
  assert.equal(naming().unlocked,true);
  assert.equal(view().sponsorTiers.T4.multiplier,1.65);
  rivals[5].table.points=6;
  assert.equal(naming().unlocked,false);
});
