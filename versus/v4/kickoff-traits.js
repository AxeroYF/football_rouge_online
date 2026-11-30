import {seedState} from './world.js';
import {chinaTraitLine} from './china-trait-commentary.js';
import {isSpecialAttributeEligible,loyaltyRuleForAttributes,normalizeSpecialAttributes} from '../public/s4-special-attributes.js';

// Resolve once on the match copy, after enhancements and borrowed forms.
export function applyKickoffTraits(player, definitions, seed, side, competition, starter, maximumAttribute = 99) {
  let multiplier = 1;
  const effects = {};
  for (const trait of definitions) {
    for (const rule of trait?.rules ?? []) {
      if (rule.hook === 'redemption' && !effects.redemption && (player.lastOfficialAppearance ?? player.sourceCard?.lastOfficialAppearance)?.goalDifference <= -3) {
        effects.redemption = true;
        multiplier *= 1.10;
      }
      if (rule.hook === 'warmupKing' && !effects.warmupKing && competition === 'friendly') {
        // Friendly fixtures, AI training and human mirror jobs use this competition mode.
        effects.warmupKing = true;
        multiplier *= 1.20;
      }
      if (rule.hook === 'allInGamble' && effects.allInMultiplier == null) {
        const draw = seedState(JSON.stringify([String(seed), side, player.id, 'allInGamble']));
        effects.allInMultiplier = draw < 0x80000000 ? rule.winMultiply : rule.loseMultiply;
        multiplier *= effects.allInMultiplier;
      }
      if (rule.hook === 'sponsorEntry' && starter && !effects.sponsorEntry && ['league','cup'].includes(competition)) {
        effects.sponsorEntry = true;
        multiplier *= rule.multiply;
      }
    }
  }
  const special = normalizeSpecialAttributes(player.specialAttributes ?? player.sourceCard?.specialAttributes);
  if (special && isSpecialAttributeEligible(player)) {
    const loyaltyRule = loyaltyRuleForAttributes(special);
    const loyaltyRoll = seedState(JSON.stringify([String(seed), side, player.id, 'specialLoyalty'])) / 0x100000000;
    if (loyaltyRule.boostChance > 0 && loyaltyRoll < loyaltyRule.boostChance * (player.headCoachLoyaltyBoostMultiplier ?? 1)) {
      effects.loyaltyTrigger = { tier: special.loyalty, kind: 'boost', multiplier: loyaltyRule.boostMultiply, deltaPercent: loyaltyRule.boostPercent };
      multiplier *= loyaltyRule.boostMultiply;
    } else if (loyaltyRule.slumpChance > 0 && loyaltyRoll < loyaltyRule.slumpChance * (player.headCoachLoyaltySlumpMultiplier ?? 1)) {
      effects.loyaltyTrigger = { tier: special.loyalty, kind: 'slump', multiplier: loyaltyRule.slumpMultiply, deltaPercent: loyaltyRule.slumpPercent };
      multiplier *= loyaltyRule.slumpMultiply;
    }
  }
  if (!Object.keys(effects).length) return player;
  const adjusted = {...player,...effects};
  const extra = effects.redemption ? {aggression:15,workRate:15,discipline:-15} : {};
  for (const field of ['attributes','ydlBondBaseAttributes','baseAttributes']) {
    if (player[field]) adjusted[field] = Object.fromEntries(Object.entries(player[field]).map(([key,value]) =>
      [key, Math.max(1, Math.min(maximumAttribute, value * multiplier + (extra[key] ?? 0)))]));
  }
  return adjusted;
}

export function kickoffTraitAnnouncements(player, teamName, seed, side) {
  const variant = seedState(JSON.stringify([String(seed),side,player.id,'commentary'])) % 2;
  const lines = [];
  if (player.redemption) lines.push({level:'highlight',text:chinaTraitLine('redemption',seed,side,player.id,{player:player.name})});
  if (player.warmupKing) lines.push({level:'highlight',text:chinaTraitLine('warmup',seed,side,player.id,{player:player.name})});
  if (player.allInMultiplier != null) {
    const win = player.allInMultiplier > 1;
    const options = win ? [
      `梭哈是一种智慧！${teamName}的 ${player.name}开局直接掷出大吉，全属性飙升 +8%，今天注定要大杀四方！`,
      `天命所归！${player.name}发动「梭哈是一种智慧」赌赢开局，全属性 +8% 火力全开！`,
    ] : [
      `梭哈是一种智慧……但今天好像不太智慧！${teamName}的 ${player.name}开局掷出大凶，全属性 -8%，主帅场边血压飙升！`,
      `十赌九输！${player.name}触发「梭哈是一种智慧」遗憾翻车，本场全属性 -8%，队友只能自求多福！`,
    ];
    lines.push({text:options[variant],level:'critical'});
  }
  if (player.sponsorEntry) lines.push({level:'highlight',text:[
    `带资进组！${teamName}让赞助商钦点的 ${player.name}首发出战，虽然脚法略显业余，但赛后经费已经安排上了！`,
    `金主驾到！${teamName}首发派上「带资进组」的 ${player.name}，这波属于实力不够、钞能力来凑！`,
  ][variant]});
  if (player.loyaltyTrigger?.kind === 'boost') {
    const {tier, deltaPercent} = player.loyaltyTrigger;
    lines.push({level:'highlight',text:[
      `死忠附体！${teamName}的 ${player.name}（忠诚${tier}）开赛状态拉满，触发死忠爆发，全属性 +${deltaPercent}% 全力以赴！`,
      `忠魂觉醒！${player.name}（忠诚${tier}）赛前斗志爆棚，开场触发死忠爆发，全属性 +${deltaPercent}%！`,
    ][variant]});
  } else if (player.loyaltyTrigger?.kind === 'slump') {
    const {tier, deltaPercent} = player.loyaltyTrigger;
    lines.push({level:'critical',text:[
      `开场摆烂！${teamName}的 ${player.name}（忠诚${tier}）心思根本不在场上，触发出工不出力减益，全属性 ${deltaPercent}%！`,
      `散步模式开启！${player.name}（忠诚${tier}）赛前消极应战，本场全属性 ${deltaPercent}%，主帅场边脸色铁青！`,
    ][variant]});
  }
  return lines;
}
