import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {YellowDogsLeagueService} from "../versus/league-service.js";
import {hasSharedS4Rights, REAL_PLAYERS} from "../versus/player-pool.js";
import {assertS4AssetInvariants, ownershipOwner} from "../versus/s4-assets.js";
import {s4BaseCardReferenceValue, s4CardValueMultiplier} from "../versus/s4-balance.js";
import {SPECIAL_ATTRIBUTE_KEYS} from "../versus/public/s4-special-attributes.js";

const start = Date.parse("2026-11-30T10:00:00+08:00");
const interval = 7_200_000;
function join(service, id) {
  const user = {id, nickname:id};
  service.beginDraft(user, id + " FC");
  service.autoDraft(user);
  service.finishDraft(user);
  return user;
}

test("限时货架每轮三张独立 +3 卡，逐项保底 B，轮次切换以服务端时间为准", () => {
  let now = start;
  const service = new YellowDogsLeagueService({now:() => now, statePath:null});
  for (let round = 0; round < 48; round++) {
    const shelf = service.limitedShopView();
    assert.equal(shelf.refreshAt, now + interval);
    assert.equal(new Set(shelf.offers.map(o => o.player.id)).size, 3);
    assert.deepEqual(shelf.offers.map(o => o.player.grade), ["A","A","S"]);
    for (const {player, card, price, soldOut} of shelf.offers) {
      assert.equal(soldOut, false);
      assert.equal(card.upgradeLevel, 3);
      assert.equal(card.effectiveOverall, player.overall + 3);
      assert.equal(price, Math.ceil(s4BaseCardReferenceValue(player) * s4CardValueMultiplier(3) * 1.25 / 100) * 100);
      if (player.legendary) assert.equal(card.specialAttributes, null);
      else for (const key of SPECIAL_ATTRIBUTE_KEYS) assert.match(card.specialAttributes[key], /^[BAS]$/);
    }
    now = shelf.refreshAt - 1;
    assert.deepEqual(service.limitedShopView(), shelf);
    now++;
    assert.ok(service.limitedShopView().offers.every(next => !shelf.offers.some(old => old.id === next.id)));
  }
});

test("全服限购、满名单、所有权隔离、保存失败回滚和分片重载", async t => {
  let now = start;
  const directory = mkdtempSync(path.join(os.tmpdir(), "yffm-limited-shop-"));
  t.after(() => rmSync(directory, {recursive:true, force:true}));
  const options = {now:() => now, rng:() => .37, statePath:path.join(directory,"league-state"), backupDir:null};
  const service = new YellowDogsLeagueService(options);
  const buyer = join(service, "shop-first");
  const rival = join(service, "shop-second");
  let offer;
  for (let round = 0; round < 48 && !offer; round++) {
    offer = service.limitedShopView().offers.find(o => o.player.grade === "A" && !hasSharedS4Rights(o.player) && !ownershipOwner(service.state,o.player.id));
    if (!offer) now += interval;
  }
  assert.ok(offer);
  const team = service.accountTeam(buyer.id);
  service.grantS4Card(service.accountTeam(rival.id), offer.player.id, {grantOwnership:true});
  const limit = service.rosterLimit(buyer.id);
  for (const player of REAL_PLAYERS) {
    if (service.rosterSlotsUsed(buyer.id) >= limit) break;
    if (player.grade === "B" && !hasSharedS4Rights(player) && !ownershipOwner(service.state,player.id)) service.grantS4Card(team, player.id, {grantOwnership:true});
  }
  assert.equal(service.rosterSlotsUsed(buyer.id), limit);
  const wallet = service.wallet(buyer.id);
  wallet.balance = offer.price - 1;
  assert.throws(() => service.buyLimitedShopCard(buyer, offer.id), /金币不足/);
  wallet.balance = offer.price;
  const save = service.save;
  service.save = () => { throw new Error("disk failure"); };
  assert.throws(() => service.buyLimitedShopCard(buyer, offer.id), /disk failure/);
  service.save = save;
  assert.equal(wallet.balance, offer.price);
  assert.equal(service.playerCards(buyer.id,offer.player.id).length, 0);
  assert.deepEqual(service.shopView(buyer.id).limitedCards, service.shopView(rival.id).limitedCards);
  assert.equal(service.limitedShopView().offers.find(o => o.id === offer.id).soldOut, false);

  const purchases = await Promise.allSettled([buyer,rival,buyer].map(user => Promise.resolve().then(() => service.buyLimitedShopCard(user, offer.id))));
  assert.deepEqual(purchases.map(p => p.status), ["fulfilled","rejected","fulfilled"]);
  assert.match(purchases[1].reason.message, /已售罄/);
  const card = purchases[0].value.ownTeam.s4Assets.cards.find(c => c.playerId === offer.player.id);
  assert.equal(card.upgradeLevel, 3);
  assert.deepEqual(card.specialAttributes, offer.card.specialAttributes);
  assert.equal(card.rosterExempt, true);
  assert.equal(wallet.balance, 0);
  assert.equal(service.rosterSlotsUsed(buyer.id), limit);
  assert.equal(ownershipOwner(service.state, offer.player.id), rival.id);

  const loaded = new YellowDogsLeagueService(options);
  assert.equal(loaded.wallet(buyer.id).balance, 0);
  assert.equal(loaded.rosterSlotsUsed(buyer.id), limit);
  assert.equal(loaded.shopView(rival.id).limitedCards.offers.find(o => o.id === offer.id).soldOut, true);
  assert.equal(loaded.playerCards(buyer.id,offer.player.id).length, 1);
  assert.deepEqual(loaded.playerCards(buyer.id,offer.player.id)[0].specialAttributes, offer.card.specialAttributes);
  assert.equal(loaded.state.ledger.filter(e => e.type === "limited-shop-buy").length, 1);
  now = loaded.limitedShopView().refreshAt;
  assert.throws(() => loaded.buyLimitedShopCard(rival, offer.id), /已刷新/);
  assert.ok(loaded.limitedShopView().offers.every(o => !o.soldOut));

  // A previously unclaimed player's system single can move to another full team.
  let unclaimed;
  for (let round = 0; round < 48 && !unclaimed; round++) {
    unclaimed = loaded.limitedShopView().offers.find(o => o.player.grade === "A" && !hasSharedS4Rights(o.player) && !ownershipOwner(loaded.state,o.player.id));
    if (!unclaimed) now += interval;
  }
  assert.ok(unclaimed);
  loaded.wallet(rival.id).balance = unclaimed.price;
  loaded.buyLimitedShopCard(rival, unclaimed.id);
  const single = loaded.playerCards(rival.id, unclaimed.player.id)[0];
  const {listing} = loaded.listCard(rival, single.id, unclaimed.price, {compact:true});
  loaded.wallet(buyer.id).balance = unclaimed.price;
  loaded.buyListing(buyer, listing.id);
  assert.equal(loaded.playerCards(buyer.id,unclaimed.player.id)[0].id, single.id);
  assert.ok(!ownershipOwner(loaded.state, unclaimed.player.id));
  assert.equal(loaded.rosterSlotsUsed(buyer.id), limit);
  assertS4AssetInvariants(loaded.state);
});
