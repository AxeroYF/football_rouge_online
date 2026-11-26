import {trackedRawReference} from "../league-shard-store.js";

// Keep only the fields a grant can change. Receipts and ledger entries are
// append-only. Mail retention and the capped card log can also remove entries.
function grantRollback(service, kind, body) {
  const state = service.state, packs = state.s4Packs, assets = state.s4Assets;
  const undo = [];
  function remember(object, key, mode) {
    const exists = Object.hasOwn(object, key);
    const value = object[key];
    const previous = mode === "rows" && value ? trackedRawReference(value).slice() : value;
    const length = value?.length;
    undo.push(() => {
      if (!exists) delete object[key];
      else if (mode === "append") object[key].length = length;
      else object[key] = previous;
    });
  }
  remember(state, "updatedAt");
  remember(state, "ledger", "append");
  const selected = new Set(kind === "card" ? [] : body.accountIds);
  const teams = state.teams.filter(t => t.ownerId && (kind === "card" ? t.ownerId === String(body.accountId) : body.recipientMode !== "specified" || selected.has(t.ownerId)));
  const mailTeams = new Set(teams.map(t => t.id));
  for (const listing of state.listings) {
    if (listing.kind !== "card" || listing.status !== "active") continue;
    const seller = service.accountTeam(listing.sellerId);
    if (seller) mailTeams.add(seller.id);
    for (const key of ["status", "closedAt", "cancelReason"]) remember(listing,key);
  }
  for (const id of mailTeams) remember(state.inbox,id,"rows");
  if (kind === "coin") {
    remember(state, "adminCoinGrants", "append");
    for (const t of teams) {
      if (state.wallets[t.ownerId]) remember(state.wallets[t.ownerId], "balance");
      else remember(state.wallets,t.ownerId);
    }
  } else if (kind === "pack") {
    remember(packs,"nextSequence");
    remember(packs,"grants","append");
    for (const t of teams) remember(packs.inventory,t.ownerId,"append");
  } else {
    remember(packs,"cardGrants","append");
    remember(assets,"nextCardSequence");
    remember(assets,"transactions","rows");
    remember(assets.ownerships,body.playerId);
    const ids = new Set(Object.keys(assets.cards));
    undo.push(() => { for (const id of Object.keys(assets.cards)) if (!ids.has(id)) delete assets.cards[id]; });
    for (const t of teams) {
      remember(t,"rosterIds","append");
      remember(t.playerState,body.playerId);
    }
  }
  return () => { for (const restore of undo.reverse()) restore(); };
}

const definitions = {
  coin: {method:"grantCoinsFromAdmin", list:s => s.adminCoinGrants},
  pack: {method:"grantS4PacksFromAdmin", list:s => s.s4Packs.grants},
  card: {method:"grantS4PlayerCardsFromAdmin", list:s => s.s4Packs.cardGrants},
};

export function submitAdminGrant(service, kind, body) {
  const {method, list} = definitions[kind];
  const requestId = body.requestId;
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) throw new Error("无效的发放操作编号");
  if (kind !== "card") {
    const recipients = kind === "pack" && typeof body.accountIds === "string" ? body.accountIds.split(/[\s,，;；]+/) : [].concat(body.accountIds ?? []);
    body = {...body, accountIds:[...new Set(recipients.map(String).filter(Boolean))].sort()};
  }
  const signature = JSON.stringify([body.amount, body.quantity, body.packType, body.playerId, body.upgradeLevel,
    body.accountId, body.recipientMode, body.accountIds]);
  const previous = (list(service.state) ?? []).find(g => g.requestId === requestId);
  if (previous && previous.requestSignature !== signature) throw new Error("操作编号已用于其他发放内容");
  let grant = previous;
  if (!grant) {
    if (service.statePath) service.maintainBackups();
    const rollback = grantRollback(service, kind, body);
    const manifest = service.shardStore?.manifest;
    try {
      ({grant} = service[method](body,{compact:true, receiptOnly:true, request:{requestId, requestSignature:signature}, saveOptions:{skipDailyBackup:true, deferCleanup:true}}));
    } catch (error) {
      if (service.shardStore?.manifest === manifest) rollback();
      throw error;
    }
  }
  const receipt = {grant};
  if (kind === "card") {
    receipt.assets = service.adminAssetOverview(grant.playerId);
    const team = service.accountTeam(grant.accountId);
    if (team) receipt.roster = {accountId:team.ownerId, rosterCount:service.rosterSlotsUsed(team.ownerId), rosterFamilyCount:team.rosterIds.length};
  }
  return receipt;
}
