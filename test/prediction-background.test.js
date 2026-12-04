import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runPredictionSimulation} from '../versus/prediction-simulation.js';
import {PredictionProbe} from '../versus/odds/probe.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yffm-prediction-test-'));
process.env.YELLOWDOGS_LEAGUE_PATH=path.join(dir,'league.json');
process.env.YDL_CONTENT_OVERRIDES_PATH=path.join(dir,'content.json');
const { YellowDogsLeagueService }=await import('../versus/league-service.js');
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const NOW=Date.parse('2026-11-17T10:01:00+08:00');
const create=()=>new YellowDogsLeagueService({statePath:null,backupDir:null,now:()=>NOW,rng:()=>.37});
async function deferredService(){
  const service=create();service.ensurePredictionMarkets(0);
  const entry=service.nextPredictionFixtures()[0], prediction=service.predictFixture(entry);
  let complete,calls=0;
  service.predictFixture=()=>{calls++;return new Promise(resolve=>{complete=()=>resolve(prediction);});};
  service.startPredictionMarketGeneration(entry);
  await new Promise(resolve=>setImmediate(resolve));
  return {service,entry,job:service.predictionGenerationJob,complete,calls:()=>calls};
}

test('archived and live probe preserve the training row and omit pending profit',()=>{
  const service=create(); service.ensurePredictionMarkets(1);
  const book=service.state.matchPredictions, market=Object.values(book.markets).find(m=>m.status==='open');
  assert.equal(market.modelProbe.lineupStatus,'complete');
  const probe=new PredictionProbe(dir);
  book.bets.push({id:'ticket',accountId:'owner',marketId:market.id,category:'winDrawLoss',selection:'home',amount:100,payoutRate:market.payoutRates.winDrawLoss.home,status:'pending'});
  const params=new URLSearchParams(), season=service.state.season.id;
  const pending=probe.page(book,season,params).rows.find(r=>r.id===market.id);
  assert.equal(pending.bets[0].net,null);
  Object.assign(book.bets[0],{status:'won',payout:153,settledAt:NOW+10});
  probe.archive(book,season);
  const afterRestart=new PredictionProbe(dir);
  params.set('season',afterRestart.seasons()[0]);
  const archived=afterRestart.page({markets:{},bets:[],distributions:[]},'next-season',params).rows.find(r=>r.id===market.id);
  assert.equal(archived.bets[0].net,53);
  assert.deepEqual(archived.model,pending.model);
});

test('background generation deduplicates concurrent ticks and publishes once',async()=>{
  const {service,entry,job,complete,calls}=await deferredService();
  let saves=0;service.save=()=>saves++;
  for(let n=0;n<5;n++)service.ensurePredictionMarkets(1,{background:true});
  assert.equal(calls(),1);assert.equal(service.state.matchPredictions.markets[entry.id].status,'preparing');
  complete();assert.equal(await job.promise,true);
  assert.equal(service.state.matchPredictions.markets[entry.id].pricingVersion,11);
  assert.equal(saves,1);assert.equal(service.predictionGenerationJob,null);
});

test('successful asynchronous publication advances the client revision and keeps locked bet odds',async()=>{
  const service=create(),user={id:'async-bet-user',nickname:'异步预测'};
  service.beginDraft(user,'异步预测队');service.autoDraft(user);service.finishDraft(user);service.ensurePredictionMarkets(0);
  const entry=service.nextPredictionFixtures().find(e=>![e.fixture.homeId,e.fixture.awayId].includes(service.accountTeam(user.id).id));
  const revision=service.predictionView(user).updatedAt,teamsBefore=JSON.stringify(service.state.teams);
  service.startPredictionMarketGeneration(entry);
  assert.equal(await service.predictionGenerationJob.promise,true);
  const view=service.predictionView(user);
  assert.ok(view.updatedAt>revision);assert.equal(view.matchPredictions.find(m=>m.id===entry.id).eligible,true);
  assert.equal(JSON.stringify(service.state.teams),teamsBefore);
  const market=service.state.matchPredictions.markets[entry.id],rate=market.payoutRates.result.home;
  service.placeMatchPrediction(user,entry.id,'result','home',100);
  market.pricingVersion=10;service.ensurePredictionMarkets(0);
  assert.equal(market.status,'open');assert.equal(service.state.matchPredictions.bets[0].payoutRate,rate);
  assert.equal(service.predictionGenerationJob,null);
});

for(const boundary of ['deadline','season','replacement','reschedule','takeover','settled'])test(`discard background result after ${boundary}`,async()=>{
  const {service,entry,job,complete}=await deferredService();
  let saves=0;service.save=()=>saves++;
  if(boundary==='deadline')service.now=()=>service.predictionClosesAt(entry.startsAt);
  if(boundary==='season')service.state.season.id+='-new';
  if(boundary==='replacement')service.state.matchPredictions.markets={};
  if(boundary==='reschedule')service.state.season.nextRoundAt+=60000;
  if(boundary==='takeover')service.state.teams.find(t=>t.id===entry.fixture.homeId).ownerId='new-owner';
  if(boundary==='settled')service.state.matchPredictions.markets[entry.id].status='settled';
  complete();assert.equal(await job.promise,false);assert.equal(saves,0);assert.equal(service.predictionGenerationJob,null);
  if(boundary==='deadline'){
    service.ensurePredictionMarkets(1,{background:true});
    assert.equal(service.state.matchPredictions.markets[entry.id].status,'locked');
    assert.equal(service.predictionGenerationJob,null);
  }
});

test('worker or persistence failure keeps preparing, releases slot and backs off for retry',async()=>{
  for(const failure of ['worker','save']){
    const service=create();service.ensurePredictionMarkets(0);
    const entry=service.nextPredictionFixtures()[0];
    const predict=service.predictFixture.bind(service);
    if(failure==='worker')service.predictFixture=()=>{throw Error('test prediction failure');};
    const originalSave=service.save.bind(service);
    if(failure==='save')service.save=()=>{throw Error('test save failure');};
    service.startPredictionMarketGeneration(entry);assert.equal(await service.predictionGenerationJob.promise,false);
    assert.equal(service.state.matchPredictions.markets[entry.id].status,'preparing');
    assert.equal(service.startPredictionMarketGeneration(entry),false);
    service.now=()=>NOW+61000;service.save=originalSave;service.predictFixture=predict;
    assert.equal(service.startPredictionMarketGeneration(entry),true);assert.equal(await service.predictionGenerationJob.promise,true);
  }
});

test('bet requests never synchronously generate a market or debit a preparing market',()=>{
  const service=create(),user={id:'bet-user',nickname:'投注测试'};
  service.beginDraft(user,'投注队');service.autoDraft(user);service.finishDraft(user);service.ensurePredictionMarkets(0);
  const entry=service.nextPredictionFixtures().find(e=>![e.fixture.homeId,e.fixture.awayId].includes(service.accountTeam(user.id).id));
  const balance=service.wallet(user.id).balance;
  service.generatePredictionMarket=()=>{throw Error('synchronous generation forbidden');};
  assert.throws(()=>service.placeMatchPrediction(user,entry.id,'result','home',100),/正在准备/);
  assert.equal(service.wallet(user.id).balance,balance);assert.equal(service.state.matchPredictions.bets.length,0);
  service.state.matchPredictions.markets={};
  service.now=()=>service.predictionClosesAt(entry.startsAt);
  service.ensurePredictionMarkets(0);
  assert.ok(Object.values(service.state.matchPredictions.markets).every(m=>m.status==='locked'),'new registration at deadline cannot remain preparing');
});

test('one failed fixture does not hold up preparation of the other markets',async()=>{
  const service=create();service.ensurePredictionMarkets(0);
  const [first,second]=service.nextPredictionFixtures();
  const predict=service.predictFixture.bind(service);
  service.predictFixture=async()=>{throw Error('test fixture failure');};
  service.startPredictionMarketGeneration(first);await service.predictionGenerationJob.promise;
  service.predictFixture=predict;
  service.ensurePredictionMarkets(1,{background:true});
  assert.equal(service.predictionGenerationJob.id,second.id);
  assert.equal(await service.predictionGenerationJob.promise,true);
  assert.equal(service.state.matchPredictions.markets[first.id].status,'preparing');
});

test('worker errors and timeouts reject without a main-thread fallback',async()=>{
  await assert.rejects(runPredictionSimulation({samples:24}),/./);
  const forever=new URL('data:text/javascript,await new Promise(() => setInterval(() => {}, 1000))');
  await assert.rejects(runPredictionSimulation({samples:24},{workerUrl:forever,timeoutMs:100}),/超时/);
});

test('straight result uses the unadjusted score and settles locked odds exactly once',()=>{
  const service=create(), user={id:'straight-bet-user',nickname:'普通盘测试'};
  service.beginDraft(user,'普通盘测试队');service.autoDraft(user);service.finishDraft(user);
  service.ensurePredictionMarkets(Infinity);
  const entry=service.nextPredictionFixtures().find(e=>![e.fixture.homeId,e.fixture.awayId].includes(service.accountTeam(user.id).id));
  const market=service.state.matchPredictions.markets[entry.id];
  market.resultHandicap=-1;
  const locked=market.payoutRates.winDrawLoss.home;
  service.placeMatchPrediction(user,entry.id,'winDrawLoss','home',100);
  const balance=service.wallet(user.id).balance;
  const record={id:'result-fixture',score:[2,1],report:{score:[2,1],halfTimeScore:[0,0],regulationScore:[2,1],events:[],
    teams:[{stats:{yellowCards:1,redCards:0}},{stats:{yellowCards:0,redCards:1}}]}};
  const settle=()=>service.settleMatchPrediction(entry.competition,entry.roundKey,entry.fixture,record);
  const final=settle();
  assert.deepEqual([final.outcomes.winDrawLoss,final.outcomes.result],['home','draw']);
  assert.deepEqual(final.redCards,[0,1]);assert.equal(final.totalCards,2);
  assert.equal(settle(),null);
  assert.equal(service.wallet(user.id).balance,balance+Math.floor(100*locked));
});
