import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyFoulContact, contactInjuryRisk, rollInjuryRounds} from '../versus/v4/injury.js';
import {foulSanction} from '../versus/v4/rules.js';
import {createMatch, advanceMatch, awardRestart, injurePlayer, penalizeFoul} from '../versus/v4/engine.js';
import {createSourceSnapshot} from '../versus/v4-adapter/source-snapshot.js';
import {compileRealMatch} from '../versus/v4-adapter/compile-match.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {playerByKey} from '../versus/v4/world.js';
import {createMatchCommentary} from '../versus/v4-host/match-commentary.js';
import {createPlayerReportLedger} from '../versus/v4-host/player-report.js';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {REAL_PLAYERS, REAL_PLAYER_BY_ID, isS4Legend} from '../versus/player-pool.js';
import {addLegacyXPlayer} from './helpers/legacy-x-player.js';

const medicalCoach = {id:'wohlfahrt', tacticEnabled:true, injuryMaxRoundsDelta:-1};

test('联赛结算沿用比赛播报中的伤停场数，红牌停赛从下一轮开始', () => {
  const service = new YellowDogsLeagueService({statePath:null, rng:()=>0.4});
  const owner = {id:'availability-owner', nickname:'伤停测试'};
  service.beginDraft(owner, '伤停测试队');
  service.autoDraft(owner);
  service.finishDraft(owner);
  const home = service.accountTeam(owner.id);
  const round = service.state.rounds[0];
  const fixture = round.fixtures.find(f => f.homeId === home.id || f.awayId === home.id);
  const snapshot = createSourceSnapshot({league:service.state, catalog:REAL_PLAYERS, traitCatalog:YDL_TRAIT_CARDS});
  const {input} = compileRealMatch(snapshot, {...fixture, fixtureId:'availability-test', seed:'league-absence', duration:30});
  const side = Number(fixture.awayId === home.id);
  input.teams[side].headCoach = medicalCoach;
  const match = createMatch(input);
  const {state} = match;
  const ledger = createPlayerReportLedger(state.input, state.version);
  const own = state.players.filter(p => p.active && p.side === side && p.role !== 'GK');
  const [injured, dismissed] = own;
  injured.injuryMaxRounds = null;
  const opponent = state.players.find(p => p.active && p.side !== side && p.role !== 'GK');
  penalizeFoul(match, dismissed, opponent, {speed:3, penalty:false}, {card:'red', severity:'excessive'});
  injurePlayer(match, injured, {injuryRounds:4});
  while (state.phase !== 'finished') {
    ledger.consume(match.events);
    match.events = [];
    advanceMatch(match, 100);
  }
  ledger.consume(match.events);
  const report = ledger.finish(state);
  const incident = (type, player) => report.importantEvents.find(e => e.type === type && e.teamIndex === side && e.actorId === player.id);
  assert.match(incident('injury', injured).text, /缺阵 3 轮/);
  assert.ok(incident('red', dismissed));
  service.roundNewUnavailable = new Set();
  service.finalizeFixture(fixture, round.number, {report});
  service.finishRound(round);
  const mail = service.state.inbox[home.id].find(m => m.matchId === fixture.matchId && m.payload?.settlementVersion);
  assert.equal(mail.payload.injured.find(p => p.id === injured.id).rounds, 3);
  assert.equal(mail.payload.suspended.find(p => p.id === dismissed.id).rounds, 1);
  const remaining = () => [home.playerState[injured.id].injuryRounds, home.playerState[dismissed.id].suspension];
  assert.deepEqual(remaining(), [3, 1]);
  for (const expected of [[2, 0], [1, 0], [0, 0]]) {
    service.advanceAvailability();
    assert.deepEqual(remaining(), expected);
  }
});

function distribution(player, cause = 'contact', impact = 0, contactLevel) {
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) {
    const rounds = rollInjuryRounds(player, cause, impact, (i + 0.5) / 10000, contactLevel);
    counts[rounds - 1]++;
  }
  return counts;
}

test('injury weights use the saved card tier, current fitness, foul speed and lightning cause', () => {
  assert.deepEqual(distribution({specialAttributes:{injury:'B'}}), [6500, 2500, 700, 300]);
  for (const [injury, minor] of [['S',8300], ['A',7400], ['B',6500], ['C',5100]]) {
    assert.equal(distribution({specialAttributes:{injury}, injuryRateMultiplier:1.5})[0], minor);
  }
  assert.equal(distribution({injuryRateMultiplier:0.65})[0], 7550);
  assert.equal(distribution({fitness:25}, 'contact', 6.49)[0], 4900);
  assert.equal(distribution({fitness:25}, 'contact', 6.5)[0], 4300);
  assert.equal(distribution({fitness:10}, 'weather', 9)[0], 4900);
  assert.deepEqual(distribution({fitness:10}, 'lightning', 9), [0, 6000, 4000, 0]);
});

function stoppedMatch(coach) {
  const input = demoInput({duration:30, format:'full'});
  input.teams[0].headCoach = coach;
  const match = createMatch(input);
  awardRestart(match, 'directFreeKick', 0, {x:60,y:34}, '伤停测试');
  return match;
}

test('rough play increases dangerous contacts while ordinary tactical contact stays low risk', () => {
  const profile = {ballChallenge:false, speed:8, behind:false};
  const dangerCount = roughPlay => Array.from({length:1000}, (_, i) =>
    classifyFoulContact({...profile, roughPlay}, (i + .5) / 1000)
  ).filter(level => ['dangerous','highImpact'].includes(level)).length;
  assert.ok(dangerCount(false) < 50);
  assert.ok(dangerCount(true) > 350);
  assert.ok(contactInjuryRisk('lowImpact',14,0) <= .003);
  const levels = ['lowImpact','routine','dangerous','highImpact'];
  const risks = levels.map(level => contactInjuryRisk(level,8,75));
  assert.ok(risks.every((risk, i) => i === 0 || risk > risks[i-1]));
  const player = {fitness:100, specialAttributes:{injury:'B'}};
  const ordinary = distribution(player,'contact',4,'routine');
  assert.deepEqual(distribution(player,'contact',4,'lowImpact'), ordinary);
  const dangerous = distribution(player,'contact',4,'dangerous');
  const high = distribution(player,'contact',4,'highImpact');
  for (const length of [1,2,3]) {
    const cumulative = [ordinary,dangerous,high].map(bins => bins.slice(0,length).reduce((a,b) => a+b,0));
    assert.ok(cumulative[0] > cumulative[1] && cumulative[1] > cumulative[2]);
  }
  assert.deepEqual(distribution(player,'weather',4,'highImpact'),distribution(player,'weather',4));
});

test('only dangerous rough-play contact uses the increased withdrawal risk', () => {
  for (const [level, ordinary, rough] of [
    ['lowImpact',.001,.001], ['routine',.0028,.0028], ['dangerous',.06,.405], ['highImpact',.15,.5325]
  ]) {
    assert.equal(contactInjuryRisk(level,4,100,false),ordinary);
    assert.ok(Math.abs(contactInjuryRisk(level,4,100,true)-rough)<1e-10);
  }
  const risk = (roughPlay,legacyRoughInjuryRisk) => {
    const match=stoppedMatch(null), state=match.state;
    state.legacyRoughInjuryRisk=legacyRoughInjuryRisk;
    state.random.contact.value=1216;
    const profile={roughPlay,ballChallenge:false,speed:8};
    penalizeFoul(match,playerByKey(state,'1:p7'),playerByKey(state,'0:p7'),profile,foulSanction(profile,.99));
    const foul=match.events.find(e=>e.type==='foul');
    assert.equal(foul.contactLevel,'highImpact');
    return foul.contactInjuryChance;
  };
  const normal=risk(false,false);
  assert.ok(normal>0);
  assert.equal(risk(true,true),normal);
  assert.ok(Math.abs(risk(true,false)-3.55*normal)<1e-10);
});

test('the same physical foul keeps its injury outcome across different disciplinary decisions', () => {
  const outcomes = [false,true].map(dogso => {
    const match = stoppedMatch(null), state = match.state;
    const defender = playerByKey(state,'1:p7'), victim = playerByKey(state,'0:p7');
    // Fixed stream positions give a high-impact contact and trigger its injury check.
    state.random.contact.value = 35;
    state.random.availability.value = 1216;
    const profile = {roughPlay:true,ballChallenge:false,speed:8,penalty:false,dogso};
    penalizeFoul(match,defender,victim,profile,foulSanction(profile,.99));
    const foul = match.events.find(e => e.type === 'foul');
    const injury = match.events.find(e => e.type === 'injury');
    assert.equal(injury.injury.foulId,foul.id);
    assert.equal(injury.injury.contactLevel,'highImpact');
    assert.equal(foul.contactLevel,injury.injury.contactLevel);
    assert.equal(Boolean(match.events.find(e => e.type === 'redCard')),dogso);
    return [foul.contactInjuryChance,injury.injury.injuryRounds,injury.injury.rawInjuryRounds];
  });
  assert.deepEqual(outcomes[0],outcomes[1]);
});

test('broadcast and player report carry the kickoff medical result through the final whistle', () => {
  const match = stoppedMatch(medicalCoach);
  const {state} = match;
  const player = playerByKey(state, '0:p7');
  const ledger = createPlayerReportLedger(state.input, state.version);
  const commentary = createMatchCommentary();
  const draws = state.random.availability.draws;
  injurePlayer(match, player, {injuryRounds:4});
  assert.equal(injurePlayer(match, player).status, 'ignored');
  assert.equal(state.random.availability.draws, draws);
  assert.equal(player.injury.rawInjuryRounds, 4);
  assert.equal(player.injury.injuryRounds, 3);
  assert.equal(player.injury.coachDeltaApplied, true);
  assert.equal(player.injury.severity, 'severe');
  commentary.consume(match.events, state.input.teams);
  assert.match(commentary.feed().find(row => row.type === 'injury').text, /重度伤停.*缺阵 3 轮.*减免/);
  while (state.phase !== 'finished') {
    ledger.consume(match.events);
    match.events = [];
    advanceMatch(match, 100);
  }
  ledger.consume(match.events);
  const reported = ledger.finish(state).teams[0].players.find(row => row.id === player.id);
  assert.deepEqual(reported.injury, player.injury);
});

test('transferred lightning, immunity, medical suspension and the one-round cap', () => {
  const match = stoppedMatch({...medicalCoach,suspendedRounds:1});
  const player = playerByKey(match.state, '0:p7');
  const protector = playerByKey(match.state, '0:p6');
  const stream = match.state.random.availability;
  const draws = stream.draws;
  player.injuryImmune = true;
  assert.equal(injurePlayer(match, player).status, 'immune');
  assert.equal(stream.draws, draws);
  player.injuryImmune = false;
  protector.injuryTransfer = true;
  protector.injuryMaxRounds = 1;
  injurePlayer(match, player, {cause:'lightning'});
  assert.equal(stream.draws, draws + 1);
  assert.equal(player.active, true);
  assert.equal(protector.injury.cause, 'traitTransfer');
  assert.ok([2,3].includes(protector.injury.rawInjuryRounds));
  assert.equal(protector.injury.coachDeltaApplied, false);
  assert.equal(protector.injury.injuryRounds, 1);
});

for (const competition of ['league', 'cup']) {
  test(competition + ' settles locked medical results and legacy reports exactly once', () => {
    const service = new YellowDogsLeagueService({statePath:null,rng:()=>0.4});
    const user = {id:'medical-owner',nickname:'医疗测试'};
    service.beginDraft(user, '医疗测试队');
    service.autoDraft(user);
    service.finishDraft(user);
    const home = service.accountTeam(user.id);
    const away = service.state.teams.find(t => t.id !== home.id);
    const x = addLegacyXPlayer(service, user);
    const legend = REAL_PLAYERS.find(isS4Legend).id;
    service.grantS4Card(home, legend, {grantOwnership:false});
    const ordinary = home.rosterIds.find(id => service.representativeCard(user.id, id)?.specialAttributes);
    service.representativeCard(user.id, ordinary).specialAttributes.injury = 'S';
    const injuries = [
      [x, {injuryRounds:3, rawInjuryRounds:4, coachDeltaApplied:true}],
      [legend, {matches:4}],
      [ordinary, {injuryRounds:4}]
    ];
    const players = injuries.map(([id, injury]) => ({
      id, injury, name:REAL_PLAYER_BY_ID[id].name, role:REAL_PLAYER_BY_ID[id].role,
      overall:75, rating:6, fitness:90, startedMatch:true, position:{x:50,y:50},
      stats:{goals:0, assists:0, saves:0, yellowCards:0, redCards:0}
    }));
    const teams = [home, away].map((team, side) => ({
      id:team.id, name:team.name, formation:'4-4-2', players:side ? [] : players, headCoach:side ? null : medicalCoach
    }));
    const fixture = {id:'medical-tie',homeId:home.id,awayId:away.id};
    const match = {report:{score:[1,0],teams,importantEvents:[]},winnerIndex:0};
    const event = {id:'medical-cup',stage:'quarterfinals',round:2,leg:1};
    if (competition === 'cup') {
      service.state.season.status = 'active';
      service.startCup();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (competition === 'cup') service.finalizeCupFixture(fixture, event, match);
      else service.finalizeFixture(fixture, 1, match);
      assert.deepEqual(injuries.map(([id]) => home.playerState[id].injuryRounds), [3,3,1]);
    }
  });
}
