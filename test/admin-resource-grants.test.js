import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {YellowDogsLeagueService} from "../versus/league-service.js";
import {submitAdminGrant} from "../versus/infrastructure/admin-grant.js";
import {openScheduledStorageSettlement} from "../versus/v4-host/canonical-storage-settlement.js";

function fixture(t, name) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"yffm-admin-grant-"));
  t.after(() => {
    assert.equal(path.dirname(directory), os.tmpdir());
    fs.rmSync(directory,{recursive:true,force:true});
  });
  const options = {statePath:path.join(directory,name), backupDir:null, now:() => 1800000000000};
  const service = new YellowDogsLeagueService(options);
  const user = {id:"test-owner", nickname:"Test"};
  service.beginDraft(user,"Test Team"); service.autoDraft(user); service.finishDraft(user);
  return {options, service, user};
}

for (const name of ["league.json","shards"]) test("resource grants survive restart and failed commits: "+name,t=>{
  const {options,service,user} = fixture(t,name);
  const team = service.accountTeam(user.id), playerId = team.rosterIds[0];
  const requests = [
    ["coin",{requestId:"unique-coins", amount:30, recipientMode:"all"}],
    ["pack",{requestId:"unique-packs", packType:"private-mid", quantity:2, recipientMode:"specified", accountIds:[user.id]}],
    ["card",{requestId:"unique-cards", playerId, accountId:user.id, upgradeLevel:1, quantity:2}],
  ];
  const balance = service.wallet(user.id).balance;
  const logLength = service.state.ledger.length;
  const packCount = service.s4PackInventory(user.id).length;
  const cardCount = Object.keys(service.state.s4Assets.cards).length;
  const save = service.save.bind(service);
  for (const [kind,body] of requests) {
    service.save = () => {throw new Error("write failed");};
    assert.throws(()=>submitAdminGrant(service,kind,body), /write failed/);
    service.save = save;
    const a = submitAdminGrant(service,kind,body);
    assert.equal(submitAdminGrant(service,kind,body).grant.id,a.grant.id);
  }
  assert.throws(()=>submitAdminGrant(service,"coin",{...requests[0][1],amount:31}), /其他发放内容/);
  const loaded = new YellowDogsLeagueService(options);
  for (const [kind,body] of requests) assert.ok(submitAdminGrant(loaded,kind,body).grant);
  assert.equal(loaded.wallet(user.id).balance,balance+30);
  assert.equal(loaded.s4PackInventory(user.id).length,packCount+2);
  assert.equal(Object.keys(loaded.state.s4Assets.cards).length,cardCount+2);
  assert.equal(loaded.state.ledger.length,logLength+2);
  assert.equal(loaded.state.inbox[team.id].filter(m=>m.payload?.grantId && requests.some(([kind,body])=>
    m.payload.grantId===submitAdminGrant(loaded,kind,body).grant.id)).length,3);
  for(let i=0;i<62;i++) loaded.state.ledger.push({id:"page-"+i,accountId:user.id,type:"transfer-sale",amount:1,createdAt:i});
  const all=loaded.adminEconomyView()[0];
  for(let page=1;page<=2;page++){
    const [part]=loaded.adminEconomyView({accountId:user.id,page});
    assert.deepEqual(part.ledger.map(e=>e.id), all.ledger.slice((page-1)*50,page*50).map(e=>e.id));
    assert.equal(part.income,all.income);
  }
});

test("large JSON promotes atomically and subsequent grants reuse schedule shards",async t=>{
  const {options,service,user} = fixture(t,"league.json");
  service.state.v4LocalLeagueRounds={rounds:{one:{testPadding:"x".repeat(8*1024*1024)}}};
  service.save();
  const baseline=fs.readFileSync(options.statePath);
  const promoted=new YellowDogsLeagueService({...options,autoShard:true});
  const previous=promoted.shardStore.manifest.shards.v4LocalLeagueRounds;
  submitAdminGrant(promoted,"coin",{requestId:"promoted-coins",amount:10});
  assert.equal(promoted.shardStore.manifest.shards.v4LocalLeagueRounds,previous);
  assert.deepEqual(fs.readFileSync(options.statePath),baseline);
  assert.equal(promoted.liveCheckpointDirectory(),options.statePath+".live");
  promoted.state.v4LocalLeagueRounds.rounds.one.changed=true;
  promoted.save({scopes:["core"]});
  const reopened=new YellowDogsLeagueService(options);
  assert.equal(reopened.state.v4LocalLeagueRounds.rounds.one.changed,true);
  assert.equal(reopened.wallet(user.id).balance,service.wallet(user.id).balance+10);
  const scheduleRoot = options.statePath + ".v4-schedule";
  fs.mkdirSync(scheduleRoot);
  await openScheduledStorageSettlement({root:scheduleRoot, service:reopened, createService:opts=>new YellowDogsLeagueService(opts), now:options.now});
});
