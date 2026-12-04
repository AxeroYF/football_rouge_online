import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {runInNewContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {YellowDogsLeagueService, S4_BOND_CATALOG} from '../versus/league-service.js';
import {REAL_PLAYERS} from '../versus/player-pool.js';
import {openScheduledStorageSettlement} from '../versus/v4-host/canonical-storage-settlement.js';
import {openScheduledPreviewHost} from '../versus/v4-host/scheduled-preview-host.js';
import {runShadowJob} from '../versus/v4-host/shadow-job.js';
import {createEngineBundle} from '../versus/v4-rollout/bundle.js';

test('a committed league fixture survives process death and publishes while its siblings are still running', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'league-fixture-')));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const statePath = path.join(directory, 'league-shards'), root = statePath + '.v4-schedule';
  await fs.mkdir(root);
  let time = Date.UTC(2026, 11, 4, 2);
  const now = () => time, createService = options => new YellowDogsLeagueService(options);
  const options = {statePath, backupDir:null, now, rng:() => .5};
  let service = createService(options);
  // A fresh daily archive has no replayRevision or replaysTrimmed field yet.
  service.state.archives.push({season:{id:'previous'}, archivedAt:time-86400000, standings:[], matches:[]});
  service.save({forceFull:true, skipDailyBackup:true});
  const sourceCatalog = {catalog:REAL_PLAYERS, traitCatalog:[], bondCatalog:S4_BOND_CATALOG};
  const bridge = () => openScheduledStorageSettlement({root, service, createService, now, sourceCatalog});
  const pin = JSON.parse(await fs.readFile(new URL('../versus/v4-rollout/scheduled-kernel.json', import.meta.url)));
  const bundleDirectory = path.join(directory, 'engine');
  await createEngineBundle(bundleDirectory, {...pin, sourceRoot:process.cwd()});
  const save = service.save.bind(service);
  let attempts = 0;
  service.save = opts => {
    if (++attempts === 1) throw Object.assign(new Error('simulated busy manifest'), {code:'EBUSY'});
    return save(opts);
  };
  const round = await (await bridge()).beginRound({seasonId:service.state.season.id, roundNumber:1,
    duration:60, releaseRate:32, enginePin:{engineVersion:pin.engineVersion, sourceDigest:pin.sourceDigest}});
  assert.equal(attempts, 2);
  service.save = save;
  const task = round.tasks[0], id = task.fixture.id, homeId = task.envelope.input.teams[0].id;
  const job = path.join(root, 'league-queue-' + round.key, 'jobs', id);
  await fs.mkdir(path.dirname(job), {recursive:true});
  await runShadowJob({directory:job, bundleDirectory, sourceDigest:pin.sourceDigest, envelope:task.envelope});
  time += 3600000;
  const childScript = `
    import {YellowDogsLeagueService} from ${JSON.stringify(new URL('../versus/league-service.js', import.meta.url).href)};
    import {openScheduledStorageSettlement} from ${JSON.stringify(new URL('../versus/v4-host/canonical-storage-settlement.js', import.meta.url).href)};
    const {options, root, job, context, time, point} = JSON.parse(process.env.YFFM_FIXTURE_CRASH);
    const createService = o => new YellowDogsLeagueService(o), now = () => time;
    const service = createService({...options, now});
    service.save({skipDailyBackup:true});
    const bridge = await openScheduledStorageSettlement({service, createService, root, now});
    await bridge.recoverAbandonedLock();
    const save = service.save.bind(service);
    service.save = options => {
      if (point === 'before') process.exit(86);
      save(options);
      process.exit(86);
    };
    await bridge.settleJob(job, context);`;
  for (const point of ['before', 'after']) {
    const child = spawnSync(process.execPath, ['--input-type=module','-e',childScript], {
      windowsHide:true, timeout:30000, encoding:'utf8',
      env:{...process.env, YFFM_FIXTURE_CRASH:JSON.stringify({options, root, job, context:task.context, time, point})},
    });
    assert.equal(child.status, 86, child.error?.message ?? child.stderr);
    service = createService(options);
    const published = point === 'after';
    assert.equal(service.state.matches.length, Number(published));
    assert.equal(service.state.teams.find(team => team.id === homeId).table.played, Number(published));
    assert.equal(Boolean(service.state.v4LocalSettlements?.receipts[id]), published);
    assert.equal(Boolean(service.state.v4LocalLeagueRounds.rounds[round.key].settled[id]), published);
  }
  const settlement = await bridge();
  await settlement.recoverAbandonedLock();
  const financialAndSportingState = () => JSON.stringify([service.state.teams, service.state.playerStats,
    service.state.matches, service.state.ledger, service.state.v4LocalSettlements, service.state.v4LocalLeagueRounds]);
  const beforeRetry = financialAndSportingState();
  const receipt = await settlement.settleJob(job, task.context);
  assert.equal(receipt.duplicate, true);
  assert.equal(financialAndSportingState(), beforeRetry);
  assert.equal(service.state.season.currentRound, 0);
  const fixture = service.teamSchedule(homeId).find(f => f.matchId === receipt.matchId);
  assert.equal(fixture.status, 'complete');
  const listings = service.scheduledBroadcasts();
  assert.equal(listings.filter(row => row.finished).length, 1);
  assert.ok(listings.find(row => row.v4MatchId === id).finished);
  const preview = await openScheduledPreviewHost({root, league:service, rooms:{account:() => ({id:'viewer'})},
    enabled:true, scheduled:true, now});
  preview.registerRound(round, {publicWatch:true});
  const server = http.createServer((req, res) => preview.handle(req, res));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {server.closeAllConnections(); await new Promise(resolve => server.close(resolve));});
  const get = async endpoint => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v4/matches/${id}/${endpoint}`,
      {headers:{Authorization:'Bearer viewer','X-Player-Id':'viewer'}});
    assert.equal(response.status, 200);
    return response.json();
  };
  const broadcast = await get('broadcast');
  assert.equal(broadcast.live, false);
  assert.equal(broadcast.match.phase, 'finished');
  assert.deepEqual(broadcast.match.score, fixture.score);
  assert.deepEqual((await get('scoreboard')).score, fixture.score);
  assert.ok((await get('head')).segments.length > 0);
  assert.ok((await get('segments/0')).frames);

  service.state.teams[0].name += ' unsaved';
  await assert.rejects(settlement.settleJob(job, task.context), /原存储与内存状态不同/);
  await settlement.reload();
  const external = createService(options);
  external.state.teams[0].name += ' external';
  external.save({skipDailyBackup:true});
  await assert.rejects(settlement.settleJob(job, task.context), /分片版本已改变/);
  assert.equal(createService(options).state.teams[0].name, external.state.teams[0].name);
});

test('the home screen switches from live score to recorded result on the first changed head', async () => {
  const appSource = await fs.readFile(new URL('../versus/public/app.js', import.meta.url), 'utf8');
  const start = appSource.indexOf('async function refreshLeagueSilently(');
  const end = appSource.indexOf('async function openLeague()', start);
  assert.ok(start >= 0 && end > start);
  const requests = [], fixture = {status:'live', v4MatchId:'fixture-a'};
  const identity = {playerId:'owner', accountToken:'token'};
  const initial = {updatedAt:1, season:{status:'active', currentRound:0}, schedule:{fixtures:[fixture]}};
  const final = {...initial, updatedAt:2, schedule:{fixtures:[{...fixture, status:'complete', score:[2,1]}]}};
  let revision = 1, rendered = null;
  const vm = {leagueMode:true, league:initial, account:{profile:{id:'owner'}, accountToken:'token'},
    leagueTab:'overview', document:{hidden:false}, leagueSyncPending:false, spectatorSession:null,
    leagueIdentity:() => identity, scheduledWatchHeaders:() => ({}), leagueInteractionActive:() => false,
    leagueVisibleFingerprint:value => JSON.stringify(value), leagueWithCachedLazyViews:v => v,
    app:{querySelector:() => null}, updateLeagueTopbarClub:() => {},
    renderLeague:() => {rendered = vm.league.schedule.fixtures[0];},
    api:async url => {
      requests.push(url);
      if (url.endsWith('/head')) return {head:{serverTime:1, updatedAt:revision, seasonStatus:'active', seasonCurrentRound:0}};
      return {league:final};
    },
    fetch:async url => {
      requests.push(url);
      return {ok:true, json:async () => ({score:[1,1], minute:80})};
    },
    refreshBroadcasts:async () => {requests.push('broadcast listings');},
  };
  const refresh = runInNewContext(appSource.slice(start, end) + '\nrefreshLeagueSilently', vm);
  await refresh();
  assert.deepEqual(requests.splice(0), ['/api/versus/league/head', '/v4/matches/fixture-a/scoreboard']);
  revision = 2;
  await refresh();
  assert.deepEqual(requests, ['/api/versus/league/head', '/api/versus/league']);
  assert.deepEqual(rendered, final.schedule.fixtures[0]);
});
