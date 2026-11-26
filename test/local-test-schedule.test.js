import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';

const minute = 60_000;
const night = Date.parse('2026-11-23T23:54:00+08:00');
function fixture(anytimeSchedule = true) {
  let clock = night;
  const service = new YellowDogsLeagueService({statePath:null, now:() => clock, anytimeSchedule});
  const {season,cup} = service.state;
  service.state.dailyAutomation.enabled = true;
  return {service, season, cup, at:time => { clock = time; }};
}
test('overnight restart schedules one pending round, preserves the next valid round and keeps the cup fifteen minutes apart', () => {
  const {service:s, season, cup, at} = fixture();
  season.nextRoundAt = night - 8 * 60 * minute;
  cup.status = 'active';
  cup.nextRoundAt = night + 10 * 60 * minute;
  s.realignTestScheduleOnBoot();
  assert.equal(season.nextRoundAt,night+minute);
  assert.equal(cup.nextRoundAt,night+16*minute);
  at(night+10_000);
  s.realignTestScheduleOnBoot();
  assert.equal(season.firstRoundAt,night+minute);
  assert.equal(cup.nextRoundAt,night+16*minute);
  for (let round=0; round<6; round++) {
    const leagueTime = night+(1+round*30)*minute;
    const cupTime = leagueTime+15*minute;
    assert.equal(s.nextLeagueSlot(leagueTime+4*minute),leagueTime+30*minute);
    assert.equal(s.nextCupSlot(cupTime+4*minute),cupTime+30*minute);
  }
});
test('boot preserves each in-flight fixture and stale saved rounds are never replayed in batches', () => {
  for (const kind of ['legacy-league','legacy-cup','v4-league','v4-cup']) {
    const {service:s, season, cup} = fixture();
    cup.status = 'active';
    season.nextRoundAt = cup.nextRoundAt = night - 2*60*minute;
    const field = {'legacy-league':'liveRound','legacy-cup':'liveCupRound','v4-league':'v4LocalLeagueRounds','v4-cup':'v4LocalCupEvents'}[kind];
    s.state[field] = {active:'running'};
    s.realignTestScheduleOnBoot();
    const leagueLive = kind.endsWith('league');
    assert.equal((leagueLive ? season : cup).nextRoundAt, night-2*60*minute);
    assert.ok((leagueLive ? cup : season).nextRoundAt > night);
    assert.equal(s.state[field].active,'running');
  }
});
test('starting the league after boot opens the cup exactly once at night and preserves registration', async () => {
  const {service:s,season,at} = fixture();
  season.status = 'registration';
  season.nextRoundAt = null;
  s.realignTestScheduleOnBoot();
  s.runDailyAutomation();
  assert.equal(s.state.cup.status,'waiting');
  s.startLeagueSimulation();
  s.runDailyAutomation();
  assert.equal(s.state.cup.status,'active');
  assert.equal(s.state.cup.nextRoundAt,season.nextRoundAt+15*minute);
  const events = s.state.cup.events;
  s.runDailyAutomation();
  assert.equal(s.state.cup.events,events);
  const kinds = [];
  const host = {start:kind => kinds.push(kind)};
  at(season.nextRoundAt);
  await s.tick(host);
  season.nextRoundAt = s.nextLeagueSlot(season.nextRoundAt);
  at(s.state.cup.nextRoundAt);
  await s.tick(host);
  assert.deepEqual(kinds,['league','cup']);
});
test('normal scheduling still rolls night fixtures over to 10:00 and 10:15 Beijing time', () => {
  const {service:s} = fixture(false);
  assert.equal(s.nextLeagueSlot(night),Date.parse('2026-11-24T10:00:00+08:00'));
  assert.equal(s.nextCupSlot(night),Date.parse('2026-11-24T10:15:00+08:00'));
});
