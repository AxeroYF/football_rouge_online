import { COSMETIC_BADGE_BY_ID } from "./cosmetic-items.js";
import { hasSharedS4Rights, isS4Legend, isXPlayer, REAL_PLAYER_BY_ID } from "./player-pool.js";
import { growthCapForPlayer, isSpecialAttributeEligible, normalizeSpecialAttributes, rollSpecialAttributes, specialAttributesCode } from "./public/s4-special-attributes.js";
import { trackedMutationVersion, trackedRawReference, unwrapTracked } from "./league-shard-store.js";
import { compareInventoryCards, selectLineupCard } from "./public/s4-card-priority.js";

export const S4_ASSET_SCHEMA_VERSION = 1;
export const S4_ROSTER_LIMIT = 33;
export const S4_ROSTER_EXPANSION_LIMIT = 15;
export const S4_EXTERNAL_CARD_EXEMPT_LEVEL = 5;

const clone = (value) => structuredClone(unwrapTracked(value));
const isLegend = (playerId) => isS4Legend(REAL_PLAYER_BY_ID[playerId]);
const sharedRights = (playerId) => hasSharedS4Rights(REAL_PLAYER_BY_ID[playerId]);
const activeCard = (card) => card && card.status !== "recycled";
const CARD_INDEX_BY_RAW = new WeakMap();
const sortCards = (cards) => cards.sort(compareInventoryCards);

function trackedCardIndex(state) {
  const cards = state.s4Assets?.cards;
  if (!cards) return null;
  const version = trackedMutationVersion(cards);
  if (version == null) return null;
  const rawCards = trackedRawReference(cards);
  const cached = CARD_INDEX_BY_RAW.get(rawCards);
  if (cached?.version === version) return cached;

  const byOwner = new Map();
  const byOwnerAndPlayer = new Map();
  const byPlayer = new Map();
  for (const card of Object.values(cards)) {
    if (!activeCard(card)) continue;
    if (!byOwner.has(card.ownerId)) byOwner.set(card.ownerId, []);
    byOwner.get(card.ownerId).push(card);
    if (!byOwnerAndPlayer.has(card.ownerId)) byOwnerAndPlayer.set(card.ownerId, new Map());
    const ownerPlayers = byOwnerAndPlayer.get(card.ownerId);
    if (!ownerPlayers.has(card.playerId)) ownerPlayers.set(card.playerId, []);
    ownerPlayers.get(card.playerId).push(card);
    if (!byPlayer.has(card.playerId)) byPlayer.set(card.playerId, []);
    byPlayer.get(card.playerId).push(card);
  }
  byOwner.forEach(sortCards);
  byOwnerAndPlayer.forEach((ownerPlayers) => ownerPlayers.forEach(sortCards));
  byPlayer.forEach(sortCards);
  const index = { version, byOwner, byOwnerAndPlayer, byPlayer };
  CARD_INDEX_BY_RAW.set(rawCards, index);
  return index;
}

function cardId(playerId, ownerId, now, sequence) {
  return `s4-card-${String(playerId).replace(/[^a-zA-Z0-9_-]/g, "")}-${String(ownerId).replace(/[^a-zA-Z0-9_-]/g, "")}-${Number(now).toString(36)}-${sequence.toString(36)}`;
}

function normalizeCard(card) {
  const player = REAL_PLAYER_BY_ID[card.playerId] ?? null;
  card.upgradeLevel = Math.max(0, Math.min(8, Math.floor(Number(card.upgradeLevel ?? 0))));
  card.ballonDorWins = Math.max(0, Math.floor(Number(card.ballonDorWins ?? 0)));
  card.traitIds = Array.isArray(card.traitIds) ? [...new Set(card.traitIds.map(String))] : [];
  card.acquisitionSource ??= "legacy-migration";
  card.externalAcquisition = Boolean(card.externalAcquisition);
  card.status ??= "active";
  card.createdAt ??= card.acquiredAt ?? Date.now();
  card.acquiredAt ??= card.createdAt;
  if (player && !isLegend(card.playerId) && !isXPlayer(card.playerId) && isSpecialAttributeEligible(player)) {
    const cap = growthCapForPlayer(player);
    card.growthBonus = Math.max(0, Math.min(cap, Math.floor(Number(card.growthBonus) || 0)));
    card.specialAttributes = card.specialAttributes
      ? normalizeSpecialAttributes(card.specialAttributes)
      : rollSpecialAttributes(player, Math.random, `legacy-roll:${card.id}`);
  } else {
    card.growthBonus = 0;
    card.specialAttributes = null;
  }
  return card;
}

export function ensureS4Assets(state) {
  state.s4Assets ??= {
    schemaVersion:S4_ASSET_SCHEMA_VERSION,
    nextCardSequence:1,
    ownerships:{},
    cards:{},
    traitOffers:{},
    rosterLimitBonuses:{},
    cosmetics:{ schemaVersion:1, inventory:{}, equipped:{} },
    transactions:[],
  };
  const assets = state.s4Assets;
  assets.schemaVersion = S4_ASSET_SCHEMA_VERSION;
  assets.nextCardSequence = Math.max(1, Number(assets.nextCardSequence ?? 1));
  assets.ownerships ??= {};
  assets.cards ??= {};
  assets.traitOffers ??= {};
  assets.rosterLimitBonuses ??= {};
  assets.cosmetics ??= { schemaVersion:1, inventory:{}, equipped:{} };
  assets.cosmetics.inventory ??= {};
  assets.cosmetics.equipped ??= {};
  if ((assets.cosmetics.schemaVersion ?? 1) < 2) {
    for (const equipped of Object.values(assets.cosmetics.equipped)) {
      if (COSMETIC_BADGE_BY_ID[equipped.clubBadge]?.slot !== "clubBadge") delete equipped.clubBadge;
      // Old saves have no equip timestamps. Prefer the club crest when both were worn.
      if (equipped.clubBadge || COSMETIC_BADGE_BY_ID[equipped.teamBadge]?.slot !== "teamBadge") delete equipped.teamBadge;
    }
    assets.cosmetics.schemaVersion = 2;
  }
  Object.entries(assets.rosterLimitBonuses).forEach(([ownerId, value]) => {
    assets.rosterLimitBonuses[ownerId] = Math.max(0, Math.min(S4_ROSTER_EXPANSION_LIMIT, Math.floor(Number(value) || 0)));
  });
  assets.transactions ??= [];
  Object.values(assets.cards).forEach(normalizeCard);
  // 运营覆盖可将非传奇球员升级为 S（传奇），而传奇不登记唯一所有权。
  // 加载既有状态时清除这类失效登记，避免启动断言抛“传奇球员不能登记唯一所有权”；
  // 只影响 ownerships 索引，不删除任何卡片、名单、钱包或比赛数据。
  for (const [playerId, ownerId] of Object.entries(assets.ownerships)) {
    if (sharedRights(playerId)) {
      console.warn(`YDL运营覆盖将球员 ${playerId} 调整为共享球员，已清除其唯一所有权登记（原持有人 ${ownerId}）；卡片、名单与钱包不受影响`);
      delete assets.ownerships[playerId];
    }
  }
  assertS4AssetInvariants(state, { allowRosterOverflow:true });
  return assets;
}

export function cardsForOwner(state, ownerId, playerId = null) {
  const index = trackedCardIndex(state);
  if (index) {
    const cards = playerId
      ? index.byOwnerAndPlayer.get(ownerId)?.get(playerId)
      : index.byOwner.get(ownerId);
    return cards ? [...cards] : [];
  }
  return Object.values(state.s4Assets?.cards ?? {})
    .filter((card) => activeCard(card) && card.ownerId === ownerId && (!playerId || card.playerId === playerId))
    .sort(compareInventoryCards);
}

export function cardsForPlayer(state, playerId) {
  const index = trackedCardIndex(state);
  if (index) return [...(index.byPlayer.get(playerId) ?? [])];
  return Object.values(state.s4Assets?.cards ?? {})
    .filter((card) => activeCard(card) && card.playerId === playerId)
    .sort(compareInventoryCards);
}

export function representativeCard(state, ownerId, playerId) {
  return selectLineupCard(cardsForOwner(state, ownerId, playerId));
}

export function ownershipOwner(state, playerId) {
  return state.s4Assets?.ownerships?.[playerId] ?? null;
}

export function ownsPlayerRights(state, ownerId, playerId) {
  return sharedRights(playerId) || ownershipOwner(state, playerId) === ownerId;
}

export function isRosterExemptCard(state, card) {
  if (card?.limitedShopSingle || isXPlayer(card?.playerId) || sharedRights(card?.playerId)) return true;
  if (!activeCard(card) || Number(card.upgradeLevel ?? 0) < S4_EXTERNAL_CARD_EXEMPT_LEVEL) return false;
  return ownershipOwner(state, card.playerId) !== card.ownerId;
}

export function rosterFamilyUsesSlot(state, ownerId, playerId) {
  if (isXPlayer(playerId) || sharedRights(playerId)) return false;
  const cards = cardsForOwner(state, ownerId, playerId);
  if (!cards.length) return false;
  if (ownershipOwner(state, playerId) === ownerId) return true;
  return cards.some((card) => !isRosterExemptCard(state, card));
}

export function rosterSlotUsage(state, ownerId) {
  const families = new Set(cardsForOwner(state, ownerId).map((card) => card.playerId));
  return [...families].filter((playerId) => rosterFamilyUsesSlot(state, ownerId, playerId)).length;
}

export function rosterLimitBonusForOwner(state, ownerId) {
  return Math.max(0, Math.min(S4_ROSTER_EXPANSION_LIMIT, Math.floor(Number(state.s4Assets?.rosterLimitBonuses?.[ownerId]) || 0)));
}

export function rosterLimitForOwner(state, ownerId) {
  if (state.s4RosterEnforcement?.active) return S4_ROSTER_LIMIT;
  return S4_ROSTER_LIMIT + rosterLimitBonusForOwner(state, ownerId);
}

export function createS4Card(state, options) {
  const assets = state.s4Assets;
  if (!assets || !REAL_PLAYER_BY_ID[options.playerId]) throw new Error("无法创建未知球员卡");
  const sequence = assets.nextCardSequence++;
  const acquiredAt = Number(options.acquiredAt ?? Date.now());
  const sourcePlayer = REAL_PLAYER_BY_ID[options.playerId];
  const eligibleSpecial = !isLegend(options.playerId) && !isXPlayer(options.playerId) && isSpecialAttributeEligible(sourcePlayer);
  const rolledSpecial = eligibleSpecial
    ? (options.specialAttributes ? normalizeSpecialAttributes(options.specialAttributes) : rollSpecialAttributes(sourcePlayer, options.rng ?? Math.random))
    : null;
  const card = normalizeCard({
    id:options.id ?? cardId(options.playerId, options.ownerId, acquiredAt, sequence),
    playerId:options.playerId,
    ownerId:options.ownerId,
    upgradeLevel:options.upgradeLevel ?? 0,
    growthBonus:eligibleSpecial ? Number(options.growthBonus ?? 0) : 0,
    specialAttributes:rolledSpecial,
    traitIds:clone(options.traitIds ?? []),
    acquisitionSource:options.acquisitionSource ?? "system",
    ...(options.limitedShopSingle ? {limitedShopSingle:true} : {}),
    externalAcquisition:Boolean(options.externalAcquisition),
    acquiredAt,
    createdAt:Number(options.createdAt ?? acquiredAt),
    status:"active",
  });
  if (assets.cards[card.id]) throw new Error("球员卡ID重复");
  assets.cards[card.id] = card;
  if (options.grantOwnership && !sharedRights(card.playerId)) {
    const current = ownershipOwner(state, card.playerId);
    if (current && current !== card.ownerId) throw new Error("该非传奇球员所有权已属于其他玩家");
    assets.ownerships[card.playerId] = card.ownerId;
  }
  return card;
}

export function transferS4Card(state, cardIdValue, buyerId, source = "market", acquiredAt = Date.now()) {
  const card = state.s4Assets?.cards?.[String(cardIdValue)];
  if (!activeCard(card)) throw new Error("球员卡不存在或已被回收");
  if (card.ownerId === buyerId) throw new Error("不能把球员卡转移给当前持有人");
  card.previousOwnerId = card.ownerId;
  card.ownerId = buyerId;
  delete card.favorite;
  card.acquisitionSource = source;
  card.externalAcquisition = true;
  card.acquiredAt = Number(acquiredAt);
  return card;
}

export function recycleS4Card(state, cardIdValue, reason, now = Date.now()) {
  const card = state.s4Assets?.cards?.[String(cardIdValue)];
  if (!activeCard(card)) throw new Error("球员卡不存在或已被回收");
  card.status = "recycled";
  card.recycledAt = now;
  card.recycleReason = reason;
  return card;
}

export function transferPlayerOwnership(state, playerId, fromOwnerId, toOwnerId) {
  if (sharedRights(playerId)) throw new Error("共享球员不使用唯一所有权");
  if (ownershipOwner(state, playerId) !== fromOwnerId) throw new Error("卖家不拥有该球员所有权");
  if (!cardsForOwner(state, toOwnerId, playerId).length) throw new Error("新所有者必须至少持有一张该球员卡");
  state.s4Assets.ownerships[playerId] = toOwnerId;
  return toOwnerId;
}

export function returnPlayerOwnershipToSystem(state, playerId, ownerId) {
  if (ownershipOwner(state, playerId) !== ownerId) throw new Error("你不拥有该球员所有权");
  delete state.s4Assets.ownerships[playerId];
}

const transactionBatches = new WeakMap();
// Keep both card creation and pack award records, but copy tracked history only
// once per synchronous operation. The caller owns rollback of asset mutations.
export function withS4AssetTransactionBatch(state, operation) {
  if (transactionBatches.has(state)) return operation();
  const entries = [];
  transactionBatches.set(state, entries);
  try {
    const result = operation();
    if (result && typeof result.then === 'function') throw new Error('资产流水批处理必须同步执行');
    if (entries.length) {
      const keep = Math.max(0, 5000 - entries.length);
      const previous = keep ? state.s4Assets.transactions.slice(-keep) : [];
      state.s4Assets.transactions = [...previous, ...entries].slice(-5000);
    }
    return result;
  } finally {
    transactionBatches.delete(state);
  }
}

export function recordS4AssetTransaction(state, transaction) {
  const entry = {
    id:transaction.id,
    type:transaction.type,
    playerId:transaction.playerId,
    cardIds:clone(transaction.cardIds ?? []),
    fromOwnerId:transaction.fromOwnerId ?? null,
    toOwnerId:transaction.toOwnerId ?? null,
    amount:Number(transaction.amount ?? 0),
    metadata:clone(transaction.metadata ?? {}),
    createdAt:Number(transaction.createdAt ?? Date.now()),
  };
  const batch = transactionBatches.get(state);
  if (batch) batch.push(entry);
  else {
    state.s4Assets.transactions.push(entry);
    if (state.s4Assets.transactions.length > 5000) state.s4Assets.transactions = state.s4Assets.transactions.slice(-5000);
  }
  return entry;
}

export function assertS4AssetInvariants(state, options = {}) {
  const assets = state.s4Assets;
  if (!assets) throw new Error("S4资产结构不存在");
  for (const [playerId, ownerId] of Object.entries(assets.ownerships)) {
    if (!REAL_PLAYER_BY_ID[playerId]) throw new Error(`所有权引用未知球员：${playerId}`);
    if (sharedRights(playerId)) throw new Error(`共享球员不能登记唯一所有权：${playerId}`);
    if (!cardsForOwner(state, ownerId, playerId).length) throw new Error(`球员所有权缺少锚点卡：${playerId}`);
  }
  for (const card of Object.values(assets.cards)) {
    if (!REAL_PLAYER_BY_ID[card.playerId]) throw new Error(`球员卡引用未知球员：${card.playerId}`);
    if (!card.ownerId) throw new Error(`球员卡缺少持有人：${card.id}`);
    if (Number(card.upgradeLevel) < 0 || Number(card.upgradeLevel) > 8) throw new Error(`球员卡强化等级无效：${card.id}`);
  }
  if (state.ruleset === "S4") {
    const teamsByOwner = new Map((state.teams ?? []).filter((team) => team.ownerId).map((team) => [team.ownerId, team]));
    for (const [playerId, ownerId] of Object.entries(assets.ownerships)) {
      if (!teamsByOwner.has(ownerId)) throw new Error(`球员所有权持有人没有S4球队：${playerId}`);
    }
    for (const card of Object.values(assets.cards).filter(activeCard)) {
      if (!teamsByOwner.has(card.ownerId)) throw new Error(`球员卡持有人没有S4球队：${card.id}`);
    }
    for (const [ownerId, team] of teamsByOwner) {
      const cardFamilies = new Set(cardsForOwner(state, ownerId).map((card) => card.playerId));
      for (const loan of state.activeLoans ?? []) {
        if (loan.status !== "active" || loan.toOwnerId !== ownerId) continue;
        const card = assets.cards[loan.cardId];
        if (card?.status !== "active" || card.ownerId !== loan.fromOwnerId || card.playerId !== loan.playerId) throw new Error("租借合约缺少有效的母队球员卡");
        cardFamilies.add(loan.playerId);
      }
      const rosterFamilies = new Set(team.rosterIds ?? []);
      if (cardFamilies.size !== rosterFamilies.size || [...cardFamilies].some((playerId) => !rosterFamilies.has(playerId))) {
        throw new Error(`球队名单与S4球员卡资产不一致：${team.id}`);
      }
      const activeCardCount = cardsForOwner(state, ownerId).length;
      const rosterSlots = rosterSlotUsage(state, ownerId);
      const rosterLimit = rosterLimitForOwner(state, ownerId);
      if (rosterSlots > rosterLimit) {
        if (state.s4RosterEnforcement?.active && team.rosterEnforcement?.overLimit) continue;
        if (options.allowRosterOverflow) continue;
        throw new Error(`球队超过${rosterLimit}人大名单额度：${team.id}（持有人${ownerId}，球员家族${cardFamilies.size}，活动卡${activeCardCount}，实际占用${rosterSlots}）`);
      }
    }
  }
  return true;
}

export function publicS4Card(state, card) {
  return {
    id:card.id,
    playerId:card.playerId,
    permanentOverallPenalty:Number(card.permanentOverallPenalty ?? 0),
    growthBonus:Number(card.growthBonus ?? 0),
    specialAttributes:card.specialAttributes ? clone(card.specialAttributes) : null,
    specialAttributesCode:specialAttributesCode(card.specialAttributes),
    favorite:card.favorite === true,
    ballonDorWins:Number(card.ballonDorWins ?? 0),
    upgradeLevel:Number(card.upgradeLevel ?? 0),
    traitIds:clone(card.traitIds ?? []),
    acquisitionSource:card.acquisitionSource,
    externalAcquisition:Boolean(card.externalAcquisition),
    rosterExempt:isRosterExemptCard(state, card),
    status:card.status,
    acquiredAt:card.acquiredAt,
  };
}

export function publicS4AssetsForOwner(state, ownerId) {
  const cards = cardsForOwner(state, ownerId);
  const ownershipPlayerIds = Object.entries(state.s4Assets.ownerships)
    .filter(([, candidateOwnerId]) => candidateOwnerId === ownerId)
    .map(([playerId]) => playerId);
  return {
    rosterLimit:rosterLimitForOwner(state, ownerId),
    rosterLimitBonus:rosterLimitBonusForOwner(state, ownerId),
    rosterSlotsUsed:rosterSlotUsage(state, ownerId),
    overLimit:Boolean(state.s4RosterEnforcement?.active && (state.teams ?? []).find((team) => team.ownerId === ownerId)?.rosterEnforcement?.overLimit),
    excessCount:Number((state.teams ?? []).find((team) => team.ownerId === ownerId)?.rosterEnforcement?.excessCount ?? 0),
    lockedPlayerIds:clone((state.teams ?? []).find((team) => team.ownerId === ownerId)?.rosterEnforcement?.lockedPlayerIds ?? []),
    ownershipPlayerIds,
    cards:cards.map((card) => publicS4Card(state, card)),
  };
}
