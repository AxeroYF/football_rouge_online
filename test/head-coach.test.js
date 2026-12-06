import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import { YellowDogsLeagueService } from '../versus/league-service.js';
import { HEAD_COACH_BY_ID, HEAD_COACH_CATALOG, coachTerminationFee, proratedCoachSalary } from '../versus/public/coach-catalog.js';
import { REAL_PLAYERS } from '../versus/player-pool.js';
import { YDL_TRAIT_CARDS } from '../versus/trait-pool.js';
import { createSourceSnapshot } from '../versus/v4-adapter/source-snapshot.js';
import { compileRealMatch } from '../versus/v4-adapter/compile-match.js';
import { matchIncidentRules } from '../versus/match-conditions.js';
import { random } from '../versus/v4/world.js';
import { createMatch, advanceMatch, penalizeFoul } from '../versus/v4/engine.js';
import { createPlayerReportLedger } from '../versus/v4-host/player-report.js';
import { applyMatchCoach } from '../versus/v4-adapter/head-coach.js';
import { effectiveTactics } from '../versus/v4/tactical-plan.js';
import { s4EnhancementProtectionCost } from '../versus/s4-balance.js';
import { demoInput } from '../versus/v4/fixtures.js';

function join(service, id) {
  const account = { id, nickname:id };
  service.beginDraft(account, id + '-team');
  service.autoDraft(account);
  service.finishDraft(account);
  return account;
}

for (const filename of ['league.json', 'league.shards']) {
  test('coach contracts survive reload, release and expire in ' + filename, t => {
    const root = mkdtempSync(path.join(tmpdir(), 'yffm-coach-'));
    t.after(() => rmSync(root,{recursive:true,force:true}));
    const options = { statePath:path.join(root,filename), rng:() => .4 };
    let service = new YellowDogsLeagueService(options);
    const owner = join(service,'coach-home'), other = join(service,'coach-away');
    const season = service.state.season;
    season.currentRound = 7;
    const request = { coachId:'klopp', seasonId:season.id };
    assert.throws(() => service.hireHeadCoach(owner,request),/仅限黄超/);
    service.accountTeam(owner.id).division = service.accountTeam(other.id).division = 'A';
    const balance = service.wallet(owner.id).balance;
    const hired = service.hireHeadCoach(owner,request);
    assert.equal(hired.ownTeam.headCoach.id,'klopp');
    assert.equal(hired.wallet.balance,balance-4300);
    assert.throws(() => service.hireHeadCoach(other,request),/已被/);
    assert.throws(() => service.hireHeadCoach(owner,{...request,coachId:'pep'}),/现任/);
    assert.throws(() => service.toggleHeadCoachTactic(owner,{...request,enabled:'false'}),/开关/);
    service.toggleHeadCoachTactic(owner,{...request,enabled:false});
    service = new YellowDogsLeagueService(options);
    const team = service.accountTeam(owner.id);
    assert.equal(service.teamDetail(other,team.id).headCoach.tacticEnabled,false);
    const save = service.save;
    service.save = () => { throw Error('write failed'); };
    assert.throws(() => service.fireHeadCoach(owner,request),/write failed/);
    assert.equal(service.headCoachShopView(owner.id).firesRemaining,1);
    assert.equal(service.wallet(owner.id).balance,balance-4300);
    service.save = save;
    assert.equal(service.fireHeadCoach(owner,request).wallet.balance,balance-5600);
    service.hireHeadCoach(other,request);
    const next = {...request,coachId:'wenger'};
    service.hireHeadCoach(owner,next);
    assert.throws(() => service.fireHeadCoach(owner,next),/额度/);
    service.state.season.status = 'completed';
    service.state.cup.status = 'completed';
    assert.equal(service.headCoachShopView(owner.id).activeCoach,null);
    assert.equal(service.ownTeamView(owner).headCoach,null);
    service.state.season = {...season,id:'next-season',status:'active',currentRound:0,headCoachFires:{}};
    assert.throws(() => service.hireHeadCoach(owner,request),/赛季/);
    assert.equal(service.headCoachShopView(owner.id).firesRemaining,1);
    assert.ok(service.headCoachShopView(owner.id).catalog.every(c => c.status==='available'));
  });
}

function endCoachSeason(service) {
  Object.assign(service.state.season, { status:'completed', currentRound:service.state.season.totalRounds, completedAt:service.now() });
  service.state.rounds.forEach(r => { r.status = 'complete'; });
  service.state.cup.status = 'completed';
}

for (const filename of ['league.json', 'league.shards']) {
  test('offseason hires, consecutive salaries and dismissal quotas survive rollover in ' + filename, t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'yffm-offseason-'));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const options = {statePath:path.join(dir,filename),rng:() => .4};
    let service = new YellowDogsLeagueService(options);
    const owner = join(service,'repeat-owner'), other = join(service,'other-owner');
    const shop = (who = owner) => service.headCoachShopView(who.id);
    const req = (id = 'conte') => ({coachId:id,seasonId:shop().seasonId});
    const offer = (id = 'conte',who = owner) => shop(who).catalog.find(c => c.id === id);
    service.wallet(owner.id).balance = 150000;
    const base = HEAD_COACH_BY_ID.conte.seasonSalary;
    const lastSeason = req();
    service.hireHeadCoach(owner,lastSeason);
    endCoachSeason(service);
    service.state.cup.status = 'active';
    assert.equal(shop().hiringOpen,false);
    assert.equal(shop().activeCoach.id,'conte');
    service.state.cup.status = 'completed';
    assert.equal(shop().activeCoach,null);
    assert.equal(shop().remainingRounds,14);
    assert.equal(offer().proratedFee,2*base);
    assert.equal(offer('conte',other).proratedFee,base);
    assert.throws(() => service.hireHeadCoach(owner,lastSeason),/赛季/);
    const start = service.wallet(owner.id).balance;
    const pending = req();
    service.hireHeadCoach(owner,pending);
    assert.equal(service.wallet(owner.id).balance,start-2*base);
    assert.equal(service.ownTeamView(owner).headCoach,null);
    assert.throws(() => service.hireHeadCoach(other,pending),/已被/);
    service.fireHeadCoach(owner,pending);
    assert.equal(offer().proratedFee,2*base);
    service.hireHeadCoach(owner,pending);
    service = new YellowDogsLeagueService(options);
    assert.equal(shop().activeCoach.id,'conte');
    const beforeRollover = service.state.ledger.filter(row => row.type === 'head-coach-hire').length;
    if (filename === 'league.json') service.startNewSeason();
    else service.resetDailyCompetitions({manual:true});
    service = new YellowDogsLeagueService(options);
    assert.equal(service.ownTeamView(owner).headCoach.id,'conte');
    assert.equal(shop().firesRemaining,0);
    assert.equal(service.state.ledger.filter(row => row.type === 'head-coach-hire').length,beforeRollover);
    assert.throws(() => service.fireHeadCoach(owner,pending),/赛季/);
    assert.throws(() => service.fireHeadCoach(owner,req()),/额度/);
    endCoachSeason(service);
    assert.equal(offer().proratedFee,3*base);
    service.startNewSeason();
    service.state.season.currentRound = 7;
    assert.equal(offer().proratedFee,proratedCoachSalary(3*base,8,14));
    endCoachSeason(service);
    assert.equal(offer().proratedFee,base);
    assert.equal(offer().consecutiveSeasons,1);
  });
}

test('legacy receipts include departed coaches, and offseason eligibility follows promotion and relegation', () => {
  const service = new YellowDogsLeagueService({statePath:null,rng:() => .4});
  const owner = join(service,'legacy-owner');
  service.state.archives = [{archivedAt:100,reason:'new-season',season:{status:'completed'}}];
  service.state.ledger.push(...[90,105,115].map(createdAt => ({type:'head-coach-hire',accountId:owner.id,coachId:'conte',createdAt})));
  delete service.state.coachHiringHistory;
  service.adoptState(service.state);
  endCoachSeason(service);
  const offer = id => service.headCoachShopView(owner.id).catalog.find(row => row.id === id);
  assert.equal(offer('conte').consecutiveSeasons,3);
  const team = service.accountTeam(owner.id);
  team.division = 'B';
  team.table.points = 1000;
  assert.equal(offer('klopp').eligibleForTeam,true);
  team.division = 'A';
  team.table.points = -1;
  assert.equal(offer('klopp').eligibleForTeam,false);
});

test('all twenty staff compile for the scheduled engine and keep their kickoff identity in the report', () => {
  const service = new YellowDogsLeagueService({ statePath:null, rng:() => .4 });
  const owner = join(service,'coach-team'), other = join(service,'opponent');
  const home = service.accountTeam(owner.id), away = service.accountTeam(other.id);
  const compile = () => compileRealMatch(createSourceSnapshot({
    league:service.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS
  }),{ homeId:home.id,awayId:away.id,fixtureId:'coach-fixture',seed:'coach-test',duration:12 }).input;
  assert.equal(HEAD_COACH_CATALOG.length,20);
  for (const coach of HEAD_COACH_CATALOG) {
    const baseline = compile();
    home.headCoachContract = { id:coach.id, ownerId:owner.id, seasonId:service.state.season.id, tacticEnabled:false };
    const off = compile().teams[0];
    assert.deepEqual(off.instructions,baseline.teams[0].instructions);
    assert.deepEqual(off.players,baseline.teams[0].players);
    home.headCoachContract.tacticEnabled = true;
    const input = compile(), team = input.teams[0];
    assert.equal(team.headCoach.id,coach.id);
    assert.equal(team.players[0].headCoachLoyaltySlumpMultiplier,coach.engineModifiers.loyaltySlumpMultiplier ?? 1);
    if (coach.id==='klopp') assert.equal(team.instructions.lossReaction,'counterPress');
    if (coach.id==='simeone') assert.equal(team.instructions.duelIntensity,'roughPlay');
    if (coach.id==='bielsa') assert.equal(team.instructions.marking,'man');
    assert.equal(team.headCoach.growthMinMinutes,coach.engineModifiers.growthMinMinutes ?? 30);
    assert.equal(team.headCoach.injuryMaxRoundsDelta,coach.engineModifiers.injuryMaxRoundsDelta ?? 0);
    assert.equal(team.players[0].injuryRateMultiplier,off.players[0].injuryRateMultiplier*(coach.engineModifiers.injuryRateMultiplier ?? 1));
    const match = createMatch(input);
    const ledger = createPlayerReportLedger(match.state.input,match.state.version);
    home.headCoachContract = null;
    while(match.state.phase !== 'finished') {
      ledger.consume(match.events.splice(0));
      advanceMatch(match,100);
    }
    ledger.consume(match.events);
    const report = ledger.finish(match.state);
    assert.deepEqual(report.teams[0].headCoach,team.headCoach);
    const played = report.teams[0].players.find(p=>p.specialAttributes);
    const result = service.settlePlayerSpecialAttributesForMatch(home,{id:'coach-fixture',report},0,played,20);
    const stamina = {S:.70,A:.85,B:1,C:1.25}[played.specialAttributes.stamina];
    assert.equal(result.drainMultiplier,stamina * (coach.engineModifiers.staminaDrainMultiplier ?? 1));
  }
});

test('the tactics board previews the currently enabled coach', () => {
  const service = new YellowDogsLeagueService({statePath:null, rng:() => .4});
  const owner = join(service,'coach-preview');
  service.accountTeam(owner.id).division = 'A';
  const request = {coachId:'klopp',seasonId:service.state.season.id};
  const preview = () => service.tacticalShapePreview(owner,{scenario:'loss'});
  const before = preview();
  service.hireHeadCoach(owner,request);
  assert.equal(preview().lossReaction,'counterPress');
  service.toggleHeadCoachTactic(owner,{...request,enabled:false});
  assert.equal(preview().clipId,before.clipId);
});

test('salary rounding, underdog threshold, cup bonus and 75th-minute comeback are conditional', () => {
  assert.equal(proratedCoachSalary(6000,14,14),500);
  assert.equal(coachTerminationFee(6000,14,14),500);
  const input = demoInput({duration:5400});
  for (const team of input.teams) {
    team.players.forEach(p=>{p.overall=80;});
    team.instructions = {width:.8,press:.5,compactness:.5,lineHeight:.5,tempo:.5,counterAttack:.5,directness:.5,mentality:.5};
    team.scorePlans = {leading:{...team.instructions},trailing:{...team.instructions}};
    team.bench = [];
  }
  const [home,away] = input.teams;
  const compile = (id,mode='league') => applyMatchCoach({...home,headCoach:{id,tacticEnabled:true}},away,mode);
  away.players.forEach(p=>{p.overall=82.9;});
  assert.equal(compile('ranieri').players[0].coachAllAttributes,1);
  away.players.forEach(p=>{p.overall=83;});
  assert.equal(compile('ranieri').players[0].coachAllAttributes,1.035);
  assert.equal(compile('zidane').players[0].coachAllAttributes,1);
  assert.equal(compile('zidane','cup').players[0].coachAllAttributes,1.03);
  for (const team of input.teams) team.players.forEach(p=>{p.overall=85;});
  for (const mode of ['league','friendly','season-final']) {
    assert.equal(compile('zidane',mode).players[0].coachAllAttributes,1);
    assert.equal(compile('zidane',mode).players[0].coachAttributeBonuses.finishing,1.03);
  }
  const conte = compile('conte');
  assert.equal(conte.players[0].coachAttributeBonuses,null);
  assert.equal(conte.players[1].coachAttributeBonuses.crossing,1.05);
  const mourinho = compile('mourinho');
  assert.equal(mourinho.instructions.lineHeight,home.instructions.lineHeight);
  assert.ok(mourinho.scorePlans.leading.lineHeight < home.instructions.lineHeight);
  input.teams[0] = compile('ferguson');
  const {state} = createMatch(input);
  state.clock.period=2;
  state.clock.elapsed=29*60;
  assert.equal(effectiveTactics(state,0).mentality,.5);
  state.clock.elapsed=30*60;
  assert.equal(effectiveTactics(state,0).mentality,.5+HEAD_COACH_BY_ID.ferguson.engineModifiers.mentalityDelta);
  state.score[0]=1;
  assert.equal(effectiveTactics(state,0).mentality,.5);
});

function staffFixture() {
  const service = new YellowDogsLeagueService({statePath:null, rng:()=>.4});
  const owner = join(service,'staff-home'), other = join(service,'staff-away');
  const home = service.accountTeam(owner.id), away = service.accountTeam(other.id);
  function compile(competition) {
    return compileRealMatch(createSourceSnapshot({league:service.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS}),
      {homeId:home.id,awayId:away.id,fixtureId:'discipline',seed:'staff',duration:12,competition}).input;
  }
  return {service,owner,home,away,compile};
}

test('disciplinary sanctions use the kickoff staff, produce a no-play official result and expire once', () => {
  const {service,owner,home,away,compile} = staffFixture();
  const balance = service.wallet(owner.id).balance;
  let fineRecord;
  for (let i=0;i<200 && !home.leagueBanRounds;i++) {
    fineRecord={id:'staff-fine-'+i,competition:'league',report:{teams:[{headCoach:{id:'infantino',tacticEnabled:true}},{}]}};
    service.settleHeadCoachPostMatchEffects(home,fineRecord,0);
  }
  assert.equal(home.leagueBanRounds,1);
  assert.equal(service.wallet(owner.id).balance,balance-4000);
  service.settleHeadCoachPostMatchEffects(home,fineRecord,0);
  assert.equal(service.wallet(owner.id).balance,balance-4000);
  assert.equal(compile('cup').teams[0].staffForfeit,undefined);
  const input=compile('league'), {state,events}=createMatch(input);
  assert.equal(state.phase,'finished');
  const ledger=createPlayerReportLedger(state.input,state.version);
  ledger.consume(events);
  const report=ledger.finish(state);
  assert.deepEqual(report.score,[0,3]);
  assert.deepEqual(report.staffForfeitSides,[0]);
  assert.ok(report.teams.every(t=>!t.players.length));
  const fixture={homeId:home.id,awayId:away.id};
  const before=structuredClone(home.playerState);
  const official=service.simulateFixture(fixture,2);
  assert.deepEqual(official.report.staffForfeitSides,[0]);
  assert.deepEqual(home.playerState,before);
  assert.deepEqual(official.score,[0,3]);
  assert.equal(home.leagueBanRounds,0);
  assert.equal(service.finalizeFixture(fixture,2,{report}).id,official.id);
  assert.equal(compile('league').teams[0].staffForfeit,undefined);
});

test('staff economics use kickoff identity and the same single-card quote for batch recycling', () => {
  const {service,owner,home,away} = staffFixture();
  const seasonId=service.state.season.id;
  home.headCoachContract={ownerId:owner.id,id:'monchi',seasonId,tacticEnabled:true};
  const wallet=service.wallet(owner.id), start=wallet.balance;
  const record={id:'dividend',competition:'league',homeId:home.id,awayId:away.id,
    report:{teams:[{headCoach:{id:'florentino',tacticEnabled:true}},{}]}};
  service.settleHeadCoachPostMatchEffects(home,record,0);
  service.settleHeadCoachPostMatchEffects(home,record,0);
  assert.equal(wallet.balance,start+450);
  const ticket=service.settleHomeTicketIncome(record);
  assert.equal(ticket.amount,Math.floor(ticket.attendance * 105 * 140 / 100_000));
  service.settleHeadCoachPostMatchEffects(home,{id:'legacy-no-staff',report:{teams:[{},{}]}},0);
  assert.equal(wallet.balance,start+450+ticket.amount);
  const quoted=service.ownTeamView(owner).roster.flatMap(p=>p.cards);
  home.headCoachContract.tacticEnabled=false;
  const base=service.ownTeamView(owner).roster.flatMap(p=>p.cards);
  assert.ok(base.length);
  assert.deepEqual(quoted.map(c=>c.systemRecoveryValue),base.map(c=>c.systemRecoveryValue+Math.floor(c.systemRecoveryValue*15/100)));
  home.headCoachContract.tacticEnabled=true;
  const player=service.ownTeamView(owner).roster.find(p=>p.specialAttributes && !home.preferredStarterIds.includes(p.id));
  const mint=level=>service.grantS4Card(home,player.id,{grantOwnership:false,upgradeLevel:level,acquisitionSource:'staff-test'});
  const duplicates=[mint(0),mint(0)];
  const coins=wallet.balance;
  service.releaseCards(owner,duplicates.map(c=>c.id),{compact:true});
  assert.equal(wallet.balance-coins,player.cards[0].systemRecoveryValue*2);
  const sale=mint(1);
  const sellerView=service.ownTeamView(owner).roster.find(p=>p.id===player.id);
  const price=sellerView.cards.find(c=>c.id===sale.id).minimumListingPrice;
  const listing=service.listCard(owner,sale.id,price,{compact:true}).listing;
  const beforeSale=wallet.balance;
  service.wallet(away.ownerId).balance+=price;
  service.buyListing({id:away.ownerId},listing.id);
  assert.equal(wallet.balance-beforeSale,Math.floor(price*(1-.025)));
  home.headCoachContract.id='florentino';
  for (const enabled of [true,false]) {
    home.headCoachContract.tacticEnabled=enabled;
    const result=service.enhanceS4Card(owner,mint(5).id,mint(5).id,true,{compact:true});
    const entry=result.enhancementHistory[0];
    assert.equal(entry.protectionCost,Math.ceil(s4EnhancementProtectionCost(entry.chance)*(enabled ? .85 : 1)));
  }
});

test('cup scandal replaces the official result before standings and qualification, while Platini only pays a fine', () => {
  const {service,owner,home,away} = staffFixture();
  service.state.season.status='active';
  service.startCup();
  const seedRoll=(id,coach)=>createHash('sha256').update(JSON.stringify([id,home.id,coach,'coach-scandal'])).digest().readUInt32BE(0)/2**32;
  let round=1;
  const recordId=()=>[service.state.season.id,'CUP','league',round,'L1',home.id,away.id].join('-');
  while (seedRoll(recordId(),'infantino')>=.25) round++;
  const event={stage:'league',round,leg:1,id:'discipline-cup'};
  const fixture={homeId:home.id,awayId:away.id,id:'cup-discipline'};
  const match={winnerIndex:0,report:{score:[5,1],importantEvents:[],teams:[home,away].map(t=>({
    id:t.id,name:t.name,formation:'4-4-2',players:[],headCoach:t===home?{id:'infantino',tacticEnabled:true}:null
  }))}};
  const settled=service.finalizeCupFixture(fixture,event,match);
  assert.deepEqual(settled.report.playedScore,[5,1]);
  assert.deepEqual(settled.report.score,[0,3]);
  assert.deepEqual(fixture.score,settled.score);
  assert.equal(fixture.winnerId,away.id);
  assert.equal(service.state.cup.table[home.id].status,'eliminated');
  assert.equal(home.leagueBanRounds,undefined);
  assert.equal(service.finalizeCupFixture(fixture,event,match).id,settled.id);
  const before=service.wallet(owner.id).balance;
  let id='platini';
  while(seedRoll(id,'platini')>=.20) id+='x';
  service.settleHeadCoachPostMatchEffects(home,{id,competition:'league',report:{teams:[{headCoach:{id:'platini',tacticEnabled:true}},{}]}},0);
  assert.equal(service.wallet(owner.id).balance,before-2200);
  assert.equal(home.leagueBanRounds,undefined);
});

test('referee staff shift the disputed penalty to the hiring team and reduce sanctions at the configured threshold', () => {
  const {service,owner,home,compile} = staffFixture();
  for (const id of ['platini','infantino']) {
    home.headCoachContract={id,ownerId:owner.id,seasonId:service.state.season.id,tacticEnabled:true};
    const input=compile('league');
    input.duration=180;
    input.matchIncidents={...matchIncidentRules,blackWhistle:1};
    const match=createMatch(input);
    while(match.state.phase!=='finished') advanceMatch(match,200);
    assert.ok(match.events.some(e=>e.type==='blackWhistle' && e.side===0));
    const threshold=HEAD_COACH_BY_ID[id].engineModifiers.cardToleranceMultiplier;
    for(const protect of [true,false]) {
      const game=createMatch(input), state=game.state;
      while((random(structuredClone({random:state.random}),'decision')>=threshold)!==protect) random(state,'decision');
      const defender=state.players.find(p=>p.side===0 && p.role!=='GK');
      const carrier=state.players.find(p=>p.side===1 && p.role!=='GK');
      penalizeFoul(game,defender,carrier,{penalty:false,dogso:false,speed:0,behind:false},{card:'red',severity:'excessive'});
      assert.equal(game.events.find(e=>e.type==='foul').sanction.card,protect?'yellow':'red');
    }
  }
});
