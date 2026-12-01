import { SPECIAL_ATTRIBUTE_KEYS } from "./s4-special-attributes.js";

const tierPoints = Object.freeze({ S:4, A:3, B:2, C:1 });

export function specialAttributeTotal(card) {
  const attributes = card.specialAttributes;
  if (!attributes) return [...(card.specialAttributesCode ?? "")].reduce((total,tier) => total + (tierPoints[tier] ?? 0),0);
  return SPECIAL_ATTRIBUTE_KEYS.reduce((total, key) => total + (tierPoints[attributes[key]] ?? tierPoints.B), 0);
}

function inventoryStrength(card) {
  return Number(card.upgradeLevel ?? 0) * 1000
    + Number(card.growthBonus ?? 0) * 20
    + Number(card.traitIds?.length ?? 0) * 10
    - Number(card.acquiredAt ?? 0) / 1e15;
}

export function compareInventoryCards(left, right) {
  return inventoryStrength(right) - inventoryStrength(left) || String(left.id).localeCompare(String(right.id));
}

// Candidates belong to the same owner and player. Keep the inventory tie-break
// so equal ratings retain the same representative as before.
export function compareLineupCards(left, right) {
  return Number(right.favorite === true) - Number(left.favorite === true)
    || Number(right.upgradeLevel ?? 0) - Number(left.upgradeLevel ?? 0)
    || specialAttributeTotal(right) - specialAttributeTotal(left)
    || compareInventoryCards(left, right);
}

export function selectLineupCard(cards) {
  return cards.reduce((best, card) => !best || compareLineupCards(card, best) < 0 ? card : best, null);
}

export function aiEquippedCard(team,playerId) {
  const vault=team?.aiDevelopment;
  if(team?.ownerId || !vault)return null;
  return vault.cards[playerId]?.find(card=>card.id===vault.equipped[playerId])??null;
}
