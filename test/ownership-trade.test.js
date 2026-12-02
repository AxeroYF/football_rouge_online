import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {assertS4AssetInvariants} from '../versus/s4-assets.js';
import {REAL_PLAYERS} from '../versus/player-pool.js';
import {mkdtempSync,rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {LeagueShardStore} from '../versus/league-shard-store.js';
import {handleVersusApi} from '../versus/api.js';
import {versusRooms} from '../versus/room-service.js';
import {yellowDogsLeague} from '../versus/league-service.js';

function setup(service = new YellowDogsLeagueService({statePath:null, rng:() => .37})) {
  const [a,b,c] = ['alice','bob','carol'].map(id => {
    const account = {id, nickname:id};
    service.beginDraft(account, id);
    service.autoDraft(account);
    service.finishDraft(account);
    return account;
  });
  const rights = user => Object.keys(service.state.s4Assets.ownerships).filter(id => service.state.s4Assets.ownerships[id] === user.id);
  const card = (user,id) => service.playerCards(user.id,id)[0];
  const offer = (from,to,cards,wanted,coins,options) =>
    service.createCardTradeOffer(from,to.id,cards,wanted,coins,{compact:true,...options});
  const accept = (user,id) => service.resolveCardTradeOffer(user,id,'accept',{compact:true}).cardTradeResult;
  const mail = (user,id) => service.state.inbox[service.accountTeam(user.id).id].filter(m => m.type === 'trade-public' && m.payload.tradeOfferId === id);
  return {s:service,a,b,c,rights,card,offer,accept,mail};
}

test('双方可直接交换各自唯一的 +0 传奇实体卡，不登记唯一所有权', () => {
  const {s,a,b,offer,accept} = setup();
  const [first,second] = REAL_PLAYERS.filter(p => p.grade === 'S' &&
    !s.playerCards(a.id,p.id).length && !s.playerCards(b.id,p.id).length);
  const give = s.grantS4Card(s.accountTeam(a.id),first.id,{grantOwnership:false,upgradeLevel:0});
  const take = s.grantS4Card(s.accountTeam(b.id),second.id,{grantOwnership:false,upgradeLevel:0});
  const id = offer(a,b,[give.id],[take.id],0,{}).cardTradeResult.tradeOfferId;
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(s.state.s4Assets.cards[give.id].ownerId,b.id);
  assert.equal(s.state.s4Assets.cards[take.id].ownerId,a.id);
  for (const p of [first,second]) assert.equal(s.state.s4Assets.ownerships[p.id],undefined);
  assertS4AssetInvariants(s.state);
});

test('双方各出三项所有权，强化卡、随权基础卡、金币一次结算并向每位玩家公示一次', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const left = rights(a).slice(0,3), right = rights(b).slice(0,3);
  const extra = s.grantS4Card(s.accountTeam(a.id), rights(a)[3], {grantOwnership:false,upgradeLevel:3});
  const give = [...left.map(id => card(a,id).id),extra.id], take = right.map(id => card(b,id).id);
  const options = {offeredOwnershipIds:left,requestedOwnershipIds:right};
  const balance = s.wallet(a.id).balance, recipientBalance = s.wallet(b.id).balance;
  assert.throws(() => offer(a,b,give,take,450,{...options,offeredOwnershipIds:rights(a).slice(0,4)}), /最多选择3/);
  assert.throws(() => offer(a,b,give,take,450,{...options,requestedOwnershipIds:rights(b).slice(0,4)}), /最多选择3/);
  const preview = offer(a,b,give,take,450,{...options,preview:true});
  assert.equal(s.wallet(a.id).balance,balance);
  assert.equal(s.state.cardTradeOffers.length,0);
  assert.equal(preview.tradeOffer.ownershipPlans.length,6);
  assert.throws(() => offer(a,b,give,take,451,{...options,requirePreview:true,previewKey:preview.previewKey}), /重新预览/);
  const {tradeOfferId:id} = offer(a,b,give,take,450,{...options,requirePreview:true,previewKey:preview.previewKey}).cardTradeResult;
  assert.equal(offer(a,b,give,take,450,{...options,requirePreview:true,previewKey:preview.previewKey}).cardTradeResult.tradeOfferId,id);
  assert.equal(s.wallet(a.id).balance,balance-450);
  assert.equal(mail(c,id).length,0);
  assert.equal(accept(b,id).status,'accepted');
  for (const pid of left) assert.equal(s.state.s4Assets.ownerships[pid],b.id);
  for (const pid of right) assert.equal(s.state.s4Assets.ownerships[pid],a.id);
  assert.equal(s.state.s4Assets.cards[extra.id].ownerId,b.id);
  assert.equal(s.wallet(b.id).balance,recipientBalance+450);
  for (const user of [a,b,c]) {
    const messages = mail(user,id);
    assert.equal(messages.length,1);
    assert.equal(messages[0].payload.tradeOffer.coinAmount,450);
    assert.equal(messages[0].payload.tradeOffer.ownershipPlans.length,6);
  }
  assert.throws(() => accept(b,id), /无法处理/);
  assertS4AssetInvariants(s.state);
});

test('金币购买已有同名强化卡的所有权，保留并列最高卡，回收其余并按挂牌规则收手续费', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid = rights(b)[0], base = card(b,pid);
  const add = (user,level) => s.grantS4Card(s.accountTeam(user.id),pid,{grantOwnership:false,upgradeLevel:level});
  const keep = [add(b,3),add(b,3)], existing = add(a,5);
  base.favorite = true;
  const options = {requestedOwnershipIds:[pid]};
  assert.throws(() => offer(a,b,[],[],1,options), /总价不得低于/);
  const before = s.wallet(b.id).balance, count = Object.keys(s.state.s4Assets.cards).length, slots = s.rosterSlotsUsed(a.id);
  const {tradeOfferId:id} = offer(a,b,[],[],18000,options).cardTradeResult;
  assert.equal(accept(b,id).status,'accepted');
  const plan = mail(b,id)[0].payload.tradeOffer.ownershipPlans[0];
  assert.equal(mail(c,id)[0].payload.tradeOffer.ownershipPlans[0].cards,undefined);
  assert.equal(plan.receiverAnchor.id,existing.id);
  assert.equal(plan.cards.find(c => c.id === base.id).favorite,true);
  assert.equal(s.wallet(b.id).balance,before+17100+plan.recoveryAmount);
  assert.ok(keep.every(c => c.status === 'active' && c.ownerId === b.id));
  assert.equal(base.status,'recycled');
  assert.equal(s.state.s4Assets.cards[existing.id].ownerId,a.id);
  assert.equal(Object.keys(s.state.s4Assets.cards).length,count);
  assert.equal(s.rosterSlotsUsed(a.id),slots+1);
  assertS4AssetInvariants(s.state);
});

test('可指定随权交付的实体卡，普通基础卡不能搭便车', () => {
  const {s,a,b,rights,card,offer,accept} = setup();
  const pid = rights(b)[0], anchor = card(b,pid), opts = {requestedOwnershipIds:[pid]};
  const extra = s.grantS4Card(s.accountTeam(a.id),rights(a)[0],{grantOwnership:false,upgradeLevel:2});
  assert.throws(() => offer(a,b,[extra.id],[anchor.id,card(b,rights(b)[1]).id],0,opts), /非强化/);
  assert.throws(() => offer(a,b,[extra.id],[],0,{requestedOwnershipIds:[rights(a)[0]]}), /本人持有/);
  anchor.favorite = true;
  const grades = {...anchor.specialAttributes};
  const id = offer(a,b,[extra.id],[anchor.id],0,opts).cardTradeResult.tradeOfferId;
  assert.equal(accept(b,id).status,'accepted');
  assert.deepEqual(anchor.specialAttributes,grades);
  assert.equal(anchor.ownerId,a.id);
  assert.deepEqual(s.playerCards(a.id,pid).map(c=>c.id),[anchor.id]);
  assert.equal(s.state.s4Assets.ownerships[pid],a.id);
  assert.equal(s.state.s4Assets.cards[extra.id].ownerId,b.id);
  assertS4AssetInvariants(s.state);
});

test('强化卡加金币购权可由系统补锚；存盘失败回滚，重试只发一次', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid = rights(b)[0], original = card(b,pid);
  const extra = s.grantS4Card(s.accountTeam(a.id),rights(a)[0],{grantOwnership:false,upgradeLevel:2});
  const options = {requestedOwnershipIds:[pid]};
  const slots = s.rosterSlotsUsed(a.id), seq = s.state.s4Assets.nextCardSequence;
  const {tradeOffer,previewKey} = offer(a,b,[extra.id],[],125,{...options,preview:true});
  assert.equal(tradeOffer.ownershipPlans[0].issueBaseAnchor,true);
  assert.equal(tradeOffer.rosterPreview.find(r=>r.ownerId===a.id).slots,slots+1);
  const id = offer(a,b,[extra.id],[],125,{...options,requirePreview:true,previewKey}).cardTradeResult.tradeOfferId;
  assert.equal(s.playerCards(a.id,pid).length,0);
  assert.equal(s.state.s4Assets.nextCardSequence,seq);
  const save=s.save;
  s.save=()=>{throw new Error('disk full');};
  try { assert.throws(()=>accept(b,id),/disk full/); } finally { s.save=save; }
  assert.equal(s.playerCards(a.id,pid).length,0);
  assert.equal(s.state.s4Assets.nextCardSequence,seq);
  assert.equal(s.state.s4Assets.ownerships[pid],b.id);
  assert.equal(s.state.s4Assets.cards[original.id].status,'active');
  assert.equal(mail(c,id).length,0);
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(s.state.s4Assets.ownerships[pid],a.id);
  assert.equal(s.state.s4Assets.cards[original.id].status,'recycled');
  const issued=s.playerCards(a.id,pid);
  assert.equal(issued.length,1);
  assert.equal(issued[0].upgradeLevel,0);
  assert.equal(issued[0].externalAcquisition,true);
  assert.equal(s.state.s4Assets.cards[extra.id].ownerId,b.id);
  assert.equal(s.rosterSlotsUsed(a.id),slots+1);
  assert.ok(s.accountTeam(a.id).rosterIds.includes(pid));
  assert.throws(()=>accept(b,id),/无法处理/);
  assert.equal(s.state.s4Assets.nextCardSequence,seq+1);
  assert.equal(mail(c,id).length,1);
  assertS4AssetInvariants(s.state);
});

test('接收方已有卡被锁定时不能重复领卡，同一笔报价中送走最后一张则补发', () => {
  const {s,a,b,c,rights,offer,accept} = setup();
  const pid=rights(b)[0], opts={requestedOwnershipIds:[pid]};
  const existing=s.grantS4Card(s.accountTeam(a.id),pid,{grantOwnership:false,upgradeLevel:2});
  const counter=s.grantS4Card(s.accountTeam(c.id),rights(c)[0],{grantOwnership:false,upgradeLevel:2});
  const locked=offer(a,c,[existing.id],[counter.id],0,{}).cardTradeResult.tradeOfferId;
  assert.throws(()=>offer(a,b,[],[],18000,opts),/锁定的同名卡/);
  s.withdrawCardTradeOffer(a,locked,{compact:true});
  const id=offer(a,b,[existing.id],[],0,opts).cardTradeResult.tradeOfferId;
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(s.state.s4Assets.cards[existing.id].ownerId,b.id);
  assert.deepEqual(s.playerCards(a.id,pid).map(card=>card.upgradeLevel),[0]);
  assertS4AssetInvariants(s.state);
});

test('满名单球队可以互换占位，单向购权超额和交易后不足十一人均被拒绝', () => {
  const {s,a,b,rights,card,offer,accept} = setup();
  const left = rights(a)[0], right = rights(b)[0];
  const anchor = card(b,right);
  const fill = REAL_PLAYERS.filter(p => !s.state.s4Assets.ownerships[p.id] && p.grade !== 'S' && p.cardSeries !== 'china');
  for (const user of [a,b]) {
    while (s.rosterSlotsUsed(user.id) < s.rosterLimit(user.id))
      s.grantS4Card(s.accountTeam(user.id),fill.pop().id,{grantOwnership:true});
  }
  assert.throws(() => offer(a,b,[],[anchor.id],18000,{requestedOwnershipIds:[right]}), /名单额度/);
  assert.throws(() => offer(a,b,[],[],18000,{requestedOwnershipIds:[right]}), /名单额度/);
  const id = offer(a,b,[],[],0,{offeredOwnershipIds:[left],requestedOwnershipIds:[right]}).cardTradeResult.tradeOfferId;
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(card(a,right).upgradeLevel,0);
  assert.equal(card(b,left).upgradeLevel,0);
  assert.equal(s.rosterSlotsUsed(b.id),s.rosterLimit(b.id));
  assert.equal(s.rosterSlotsUsed(a.id),s.rosterLimit(a.id));
  const team = s.accountTeam(b.id);
  for (const pid of [...team.rosterIds]) {
    if (team.rosterIds.length <= 11) break;
    if (pid !== left) {
      for (const c of s.playerCards(b.id,pid)) c.status='recycled';
      if (s.state.s4Assets.ownerships[pid] === b.id) delete s.state.s4Assets.ownerships[pid];
      s.removeEmptyRosterFamily(team,pid);
    }
  }
  // Give the buyer space so only the seller's eleven-player floor matters.
  s.state.s4Assets.rosterLimitBonuses[a.id]=2;
  assert.throws(() => offer(a,b,[],[],18000,{requestedOwnershipIds:[left]}), /11名/);
});

test('并发索权只成交一次；重复接受、资产变化及撤回不会多发通告或重复扣款', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid = rights(b)[0], anchor = card(b,pid), options = {requestedOwnershipIds:[pid]};
  const starting = s.wallet(c.id).balance;
  const first = offer(a,b,[],[anchor.id],18000,options).cardTradeResult.tradeOfferId;
  const second = offer(c,b,[],[anchor.id],18000,options).cardTradeResult.tradeOfferId;
  assert.equal(accept(b,first).status,'accepted');
  assert.equal(s.wallet(c.id).balance,starting);
  assert.equal(s.state.cardTradeOffers.find(o=>o.id===second).status,'failed');
  assert.equal(mail(c,second).length,0);
  const next = rights(b)[0], other = card(b,next);
  const pending = offer(c,b,[],[other.id],18000,{requestedOwnershipIds:[next]}).cardTradeResult.tradeOfferId;
  s.grantS4Card(s.accountTeam(b.id),next,{grantOwnership:false,upgradeLevel:2});
  assert.equal(accept(b,pending).status,'failed');
  assert.equal(s.wallet(c.id).balance,starting);
  const withdrawn = offer(c,b,[],[other.id],18000,{requestedOwnershipIds:[next]}).cardTradeResult.tradeOfferId;
  s.withdrawCardTradeOffer(c,withdrawn,{compact:true});
  assert.equal(s.wallet(c.id).balance,starting);
  assert.equal(mail(a,withdrawn).length,0);
});

test('发起方同名资产锁定；写盘中断后可重试，成交、公示和金币只结算一次', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid = rights(a)[0], anchor = card(a,pid);
  const keep = s.grantS4Card(s.accountTeam(a.id),pid,{grantOwnership:false,upgradeLevel:2});
  const counter = s.grantS4Card(s.accountTeam(b.id),rights(b)[0],{grantOwnership:false,upgradeLevel:3});
  const id = offer(a,b,[anchor.id],[counter.id],80,{offeredOwnershipIds:[pid]}).cardTradeResult.tradeOfferId;
  assert.throws(() => s.listCard(a,keep.id,20000), /交易报价/);
  const save = s.save;
  s.save=()=>{throw new Error('disk full');};
  assert.throws(() => accept(b,id),/disk full/);
  s.save=save;
  assert.equal(s.state.cardTradeOffers.find(o=>o.id===id).status,'pending');
  assert.equal(s.state.s4Assets.ownerships[pid],a.id);
  assert.equal(s.state.s4Assets.cards[anchor.id].ownerId,a.id);
  assert.equal(mail(c,id).length,0);
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(mail(c,id).length,1);
  assertS4AssetInvariants(s.state);
});

test('正式 API 从预览到创建、跨分片存档重启接受，收件箱保留成交快照', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(),'ydl-rights-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const statePath = path.join(dir,'league.json');
  const boot = () => new YellowDogsLeagueService({statePath,shardStore:new LeagueShardStore(statePath+'.shards'),rng:() => .37,preserveBootSchedule:true});
  let service = boot();
  const {a,b,c,rights,card} = setup(service);
  const pid = rights(b)[0], anchor = card(b,pid);
  t.mock.method(versusRooms,'account', id => ({id,nickname:id}));
  for (const key of ['createCardTradeOffer','resolveCardTradeOffer'])
    t.mock.method(yellowDogsLeague,key,(...args) => service[key](...args));
  const post = (route,user,body) => handleVersusApi({method:'POST',headers:{}},{},'/api/versus/league/card-trades/'+route,
    async () => ({...body,playerId:user.id}), (_res,_status,value) => value);
  const terms = {targetOwnerId:b.id,offeredCardIds:[],requestedCardIds:[],requestedOwnershipIds:[pid],coinAmount:18000};
  const {previewKey,tradeOffer} = await post('preview',a,terms);
  assert.ok(previewKey);
  assert.equal(tradeOffer.ownershipPlans[0].issueBaseAnchor,true);
  await assert.rejects(post('create',a,terms),/预览/);
  const created = await post('create',a,{...terms,previewKey});
  const tradeOfferId = created.league.cardTradeResult.tradeOfferId;
  service = boot();
  const result = await post('respond',b,{tradeOfferId,action:'accept'});
  assert.equal(result.league.cardTradeResult.status,'accepted');
  service = boot();
  assert.equal(service.state.s4Assets.ownerships[pid],a.id);
  assert.equal(service.state.s4Assets.cards[anchor.id].status,'recycled');
  assert.deepEqual(service.playerCards(a.id,pid).map(card=>card.upgradeLevel),[0]);
  const messages = service.state.inbox[service.accountTeam(c.id).id].filter(m => m.type==='trade-public' && m.payload.tradeOfferId===tradeOfferId);
  assert.equal(messages.length,1);
  assert.equal(messages[0].payload.tradeOffer.ownershipPlans[0].playerId,pid);
  assertS4AssetInvariants(service.state);
});

test('对方付金币购权时只在接受后扣款，手续费由发起出售方承担', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid = rights(a)[0], anchor = card(a,pid);
  const options = {offeredOwnershipIds:[pid],coinSide:'requested'};
  const sale = amount => offer(a,b,[anchor.id],[],amount,options).cardTradeResult.tradeOfferId;
  assert.throws(() => sale(1),/总价不得低于/);
  const price = 18000, buyerBalance = s.wallet(b.id).balance;
  s.wallet(a.id).balance = 0;
  const id = sale(price);
  assert.equal(s.wallet(b.id).balance,buyerBalance);
  assert.equal(s.wallet(a.id).balance,0);
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(s.wallet(b.id).balance,buyerBalance-price);
  assert.equal(s.wallet(a.id).balance,17100);
  assert.equal(s.state.s4Assets.ownerships[pid],b.id);
  assert.deepEqual(s.state.ledger.filter(e=>e.tradeOfferId===id && e.accountId===b.id).map(e=>e.amount),[-price]);
  assert.equal(mail(c,id)[0].payload.tradeOffer.coinSide,'requested');
  assert.throws(()=>accept(b,id),/无法处理/);
  assertS4AssetInvariants(s.state);
});

test('索要对方金币的报价被拒、撤回或因余额不足失败时都不会产生退款', () => {
  const {s,a,b,c,rights,card,offer,accept,mail} = setup();
  const pid=rights(a)[0], anchor=card(a,pid);
  const sellerBalance=s.wallet(a.id).balance;
  s.wallet(b.id).balance=7;
  for (const action of ['reject','withdraw','accept']) {
    const {tradeOfferId:id}=offer(a,b,[anchor.id],[],18000,{coinSide:'requested',offeredOwnershipIds:[pid]}).cardTradeResult;
    const result=action==='withdraw' ? s.withdrawCardTradeOffer(a,id,{compact:true}).cardTradeResult :
      action==='accept' ? accept(b,id) : s.resolveCardTradeOffer(b,id,'reject',{compact:true}).cardTradeResult;
    assert.equal(result.refundedCoins,0);
    if(action==='accept') assert.match(result.reason,/金币不足/);
    assert.equal(s.wallet(b.id).balance,7);
    assert.equal(s.wallet(a.id).balance,sellerBalance);
    assert.equal(s.state.s4Assets.cards[anchor.id].ownerId,a.id);
    assert.equal(s.state.ledger.filter(e=>e.tradeOfferId===id).length,0);
    assert.equal(mail(c,id).length,0);
  }
});

test('混合交易预览绑定付款方，反向补差价按原金额支付', () => {
  const {s,a,b,rights,card,offer,accept}=setup();
  const left=rights(a)[0], right=rights(b)[0];
  const give=[card(a,left).id], take=[card(b,right).id];
  const options={offeredOwnershipIds:[left],requestedOwnershipIds:[right]};
  const preview=offer(a,b,give,take,1000,{...options,preview:true});
  assert.throws(()=>offer(a,b,give,take,1000,{...options,coinSide:'requested',requirePreview:true,previewKey:preview.previewKey}),/重新预览/);
  const beforeA=s.wallet(a.id).balance,beforeB=s.wallet(b.id).balance;
  const {tradeOfferId:id}=offer(a,b,give,take,1000,{...options,coinSide:'requested'}).cardTradeResult;
  assert.equal(accept(b,id).status,'accepted');
  assert.equal(s.wallet(a.id).balance,beforeA+1000);
  assert.equal(s.wallet(b.id).balance,beforeB-1000);
});
