// YFFM1 World-Class Head Coaches & Club Staff Catalog (1123 Baseline · v2.2 · 20 Real Figures · 5 Directions · S/A/B Tiers)
// - Globally unique (1 active contract server-wide per person); max 1 active staff/coach per club
// Salaries are defined per contract below.
// - Mid-season pro-rated by remaining rounds (rounded up to 100); firing costs 30% remaining (min 500), max 1 fire/season

export const COACH_MAX_FIRES_PER_SEASON = 1;
export const COACH_TERMINATION_FEE_RATE = 0.30;
export const COACH_TERMINATION_MIN_FEE = 500;
export const COACH_PRICE_ROUNDING_UNIT = 100;

export const COACH_CATEGORIES = Object.freeze({
  tactics: "战术大师",
  economy: "经济经营",
  growth: "青训成长",
  medical: "体能医疗",
  referee: "裁判公关",
});

export const HEAD_COACH_CATALOG = Object.freeze([
  // === S 档 · 黄超联赛限定 ===
  Object.freeze({
    id: "pep", name: "瓜迪奥拉", englishName: "Pep Guardiola", nationality: "西班牙",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "tactics", style: "极致控球",
    seasonSalary: 8500, portraitUrl: "/versus/coach_assets/pep.webp",
    tacticId: "inverted-control", tacticName: "边后卫内收 · 伪九控场",
    effectSummary: "控球率与中路短传渗透显著提升，后场出球失误率降低。",
    tradeoffSummary: "防线站位极高，面对极速直塞反击存在身后空当。",
    synergySummary: "适配高传控中场与高「体能」边后卫。",
    engineModifiers: Object.freeze({ lineHeightDelta: 0.08, tempoDelta: 0.05, directnessDelta: -0.10, compactnessDelta: 0.06, attributeBonuses: Object.freeze({ passing: 1.04, vision: 1.04, firstTouch: 1.03, composure: 1.03 }) }),
  }),
  Object.freeze({
    id: "klopp", name: "克洛普", englishName: "Jurgen Klopp", nationality: "德国",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "tactics", style: "重金属逼抢",
    seasonSalary: 8500, portraitUrl: "/versus/coach_assets/klopp.webp",
    tacticId: "gegenpress-6s", tacticName: "丢球 6 秒疯抢",
    effectSummary: "前场丢球后立刻触发超高强度反抢，前场夺回球权与就地反击率大增。",
    tradeoffSummary: "赛中与赛后体力损耗加快（+15% 赛后衰减）。",
    synergySummary: "绝配高「体能」与高「耐受伤」铁人阵容。",
    engineModifiers: Object.freeze({ pressDelta: 0.14, counterAttackDelta: 0.10, tempoDelta: 0.08, staminaDrainMultiplier: 1.15, attributeBonuses: Object.freeze({ pace: 1.03, tackling: 1.04, workRate: 1.05 }) }),
  }),
  Object.freeze({
    id: "ferguson", name: "弗格森", englishName: "Alex Ferguson", nationality: "苏格兰",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "tactics", style: "血性绝杀",
    seasonSalary: 8500, portraitUrl: "/versus/coach_assets/ferguson.webp",
    tacticId: "fergie-time", tacticName: "弗格森时间 · 吹风机",
    effectSummary: "75 分钟后未领先时进攻心态、终结、镇定与力量全面飙升，开赛死忠爆发率 1.25x。",
    tradeoffSummary: "前段按常规节奏推进，需扛住前期消耗。",
    synergySummary: "适配高「忠诚」与高「耐受伤」绝杀阵容。",
    engineModifiers: Object.freeze({ mentalityDelta: 0.08, loyaltyBoostMultiplier: 1.25, attributeBonuses: Object.freeze({ finishing: 1.04, composure: 1.03, strength: 1.03 }) }),
  }),
  Object.freeze({
    id: "florentino", name: "弗洛伦蒂诺", englishName: "Florentino Perez", nationality: "西班牙",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "economy", style: "银河战舰主席",
    seasonSalary: 12000, portraitUrl: "/versus/coach_assets/florentino.webp",
    tacticId: "galactico-empire", tacticName: "银河战舰 · 商业帝国",
    effectSummary: "联赛或冠军杯赛后分红 450 金币，主场门票收入提高 40%，赞助邀约概率增加 16 个百分点，强化保护费享 85 折。",
    tradeoffSummary: "不提供场上战术数值加成，专注为黄超豪门输血与冲高强。",
    synergySummary: "绝配高频冲 +6/+7/+8 保护强化与顶级球星建队路线。",
    engineModifiers: Object.freeze({ postMatchEconomyBonus: 450, enhancementProtectionDiscount: 0.85, ticketBonusRate: 0.40, sponsorOfferBonusRate: 0.16 }),
  }),
  Object.freeze({
    id: "infantino", name: "因凡蒂诺", englishName: "Gianni Infantino", nationality: "瑞士",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "referee", style: "高风险强力护哨",
    seasonSalary: 8000, portraitUrl: "/versus/coach_assets/infantino.webp",
    tacticId: "fifa-iron-whistle", tacticName: "铁腕护哨 · 终极尺度",
    effectSummary: "己方争议点球（blackWhistle）权重 3.0x，己方吃牌尺度大幅放宽（0.50x）。",
    tradeoffSummary: "极高反噬风险：每场 25% 概率触发「FIFA 反腐重锤」，重罚 4,000 金币（场均预期损失 1,000 金币），联赛触发则下轮球队停赛判 0:3 负，杯赛触发则直接淘汰出局！",
    synergySummary: "高风险赌狗 / 关键争冠战博命流派。",
    engineModifiers: Object.freeze({ blackWhistleWeight: 3.0, cardToleranceMultiplier: 0.50, scandalChance: 0.25, scandalFine: 4000, scandalTeamLeagueBanRounds: 1, scandalCupDisqualify: true, scandalLabel: "FIFA 反腐重锤" }),
  }),
  Object.freeze({
    id: "mourinho", name: "穆里尼奥", englishName: "Jose Mourinho", nationality: "葡萄牙",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "tactics", style: "铁血防反",
    seasonSalary: 7800, portraitUrl: "/versus/coach_assets/mourinho.webp",
    tacticId: "park-and-strike", tacticName: "大巴锁死 · 一击致命",
    effectSummary: "领先时解锁极限低位压缩与极速反击，禁区解围与封堵明显增强。",
    tradeoffSummary: "主动让出控球权，落后追分效率一般。",
    synergySummary: "适配高「忠诚」铁血后防与高速反击锋线。",
    engineModifiers: Object.freeze({ lineHeightDelta: -0.14, compactnessDelta: 0.14, counterAttackDelta: 0.14, directnessDelta: 0.10, attributeBonuses: Object.freeze({ marking: 1.04, positioning: 1.04, tackling: 1.03 }) }),
  }),
  Object.freeze({
    id: "ancelotti", name: "安切洛蒂", englishName: "Carlo Ancelotti", nationality: "意大利",
    grade: "S", tier: "S档 · 黄超限定", divisionScope: "A", category: "tactics", style: "更衣室大师",
    seasonSalary: 7800, portraitUrl: "/versus/coach_assets/ancelotti.webp",
    tacticId: "free-attack-harmony", tacticName: "看菜下碟 · 自由前场",
    effectSummary: "前场核心自由换位更从容，且将全队低忠诚（C档）开赛摆烂概率减半。",
    tradeoffSummary: "极端压迫或极端大巴上限略低于专精名帅。",
    synergySummary: "绝配带有「忠诚 C」短板的 S/A 级大牌球星。",
    engineModifiers: Object.freeze({ loyaltySlumpMultiplier: 0.50, attributeBonuses: Object.freeze({ composure: 1.04, decisions: 1.03, dribbling: 1.03 }) }),
  }),

  // === A 档 · 全联赛通用（10 位，亲民价 4,000–4,800） ===
  Object.freeze({
    id: "zidane", name: "齐达内", englishName: "Zinedine Zidane", nationality: "法国",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "大赛玄学",
    seasonSalary: 4800, portraitUrl: "/versus/coach_assets/zidane.webp",
    tacticId: "big-match-aura", tacticName: "关键战玄学光环",
    effectSummary: "出战黄狗冠军杯时，全队额外获得 +3% 属性加成。",
    tradeoffSummary: "联赛只有基础加成：终结 +3%，反应和镇定 +4%。",
    synergySummary: "杯赛争冠与高强核心阵容。",
    engineModifiers: Object.freeze({ cupBoostMultiplier: 1.03, attributeBonuses: Object.freeze({ finishing: 1.03, reflexes: 1.04, composure: 1.04 }) }),
  }),
  Object.freeze({
    id: "platini", name: "普拉蒂尼", englishName: "Michel Platini", nationality: "法国",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "referee", style: "轻量整活护哨",
    seasonSalary: 4500, portraitUrl: "/versus/coach_assets/platini.webp",
    tacticId: "uefa-wink-whistle", tacticName: "欧足联干爹 · 暧昧哨声",
    effectSummary: "己方争议点球（blackWhistle）权重 1.8x，己方吃牌尺度放宽（0.75x）。",
    tradeoffSummary: "反噬风险：每场 20% 概率触发「欧足联伦理审查」，当场罚款 2,200 金币（场均预期损失 440 金币）并全服吃瓜播报。",
    synergySummary: "整活娱乐流 / 搏点球逆袭流。",
    engineModifiers: Object.freeze({ blackWhistleWeight: 1.8, cardToleranceMultiplier: 0.75, scandalChance: 0.20, scandalFine: 2200, scandalSuspendRounds: 0, scandalLabel: "欧足联伦理审查" }),
  }),
  Object.freeze({
    id: "gasperini", name: "加斯佩里尼", englishName: "Gian Piero Gasperini", nationality: "意大利",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "economy", style: "真蓝黑理财教父",
    seasonSalary: 6800, portraitUrl: "/versus/coach_assets/gasperini.webp",
    tacticId: "atalanta-treasury", tacticName: "真蓝黑经营 · 商业变现",
    effectSummary: "联赛或冠军杯赛后分红 300 金币，主场门票收入提高 25%，赞助邀约概率增加 10 个百分点。",
    tradeoffSummary: "场上无额外战术白值加成，纯经济发育路线。",
    synergySummary: "极适合中游及黄冠俱乐部低成本攒钱冲超。",
    engineModifiers: Object.freeze({ postMatchEconomyBonus: 300, ticketBonusRate: 0.25, sponsorOfferBonusRate: 0.10 }),
  }),
  Object.freeze({
    id: "monchi", name: "蒙奇", englishName: "Monchi", nationality: "西班牙",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "economy", style: "转会魔术师",
    seasonSalary: 6500, portraitUrl: "/versus/coach_assets/monchi.webp",
    tacticId: "transfer-alchemist", tacticName: "低买高卖 · 转会鬼才",
    effectSummary: "联赛或冠军杯赛后分红 250 金币，单卡回收收益提高 15%，出售球员的市场手续费减半。",
    tradeoffSummary: "不提供赛场直接战力加成，专注资本运作。",
    synergySummary: "绝配频繁倒腾卡池、交易市场套利与批量回收玩家。",
    engineModifiers: Object.freeze({ postMatchEconomyBonus: 250, cardRecoveryBonusRate: 0.15, marketFeeMultiplier: 0.50 }),
  }),
  Object.freeze({
    id: "wenger", name: "温格", englishName: "Arsene Wenger", nationality: "法国",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "growth", style: "青训美丽足球",
    seasonSalary: 4200, portraitUrl: "/versus/coach_assets/wenger.webp",
    tacticId: "youth-beautiful-game", tacticName: "青训孵化 · 漂亮足球",
    effectSummary: "B/C 级球员赛后「成长」触发概率 +50%，且成长出场门槛放宽至 15 分钟。",
    tradeoffSummary: "高空肉搏与低位死守抗压偏弱。",
    synergySummary: "C 级高成长妖人练级流核心首选。",
    engineModifiers: Object.freeze({ directnessDelta: -0.06, growthChanceMultiplierBC: 1.50, growthMinMinutes: 15, attributeBonuses: Object.freeze({ passing: 1.03, firstTouch: 1.04 }) }),
  }),
  Object.freeze({
    id: "rangnick", name: "朗尼克", englishName: "Ralf Rangnick", nationality: "德国",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "growth", style: "青训架构教父",
    seasonSalary: 4200, portraitUrl: "/versus/coach_assets/rangnick.webp",
    tacticId: "redbull-youth-lab", tacticName: "红牛青训实验室",
    effectSummary: "B/C 级球员赛后「成长」概率 +40%（出场门槛 20 分钟），并同步强化高位反抢压迫。",
    tradeoffSummary: "高位压迫略微增加体力消耗（+5%）。",
    synergySummary: "攻守兼顾的妖人练级与逼抢流派。",
    engineModifiers: Object.freeze({ pressDelta: 0.08, tempoDelta: 0.05, staminaDrainMultiplier: 1.05, growthChanceMultiplierBC: 1.40, growthMinMinutes: 20, attributeBonuses: Object.freeze({ pace: 1.02, tackling: 1.02 }) }),
  }),
  Object.freeze({
    id: "pintus", name: "平图斯", englishName: "Antonio Pintus", nationality: "意大利",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "medical", style: "魔鬼体能医疗",
    seasonSalary: 4000, portraitUrl: "/versus/coach_assets/pintus.webp",
    tacticId: "pintus-iron-method", tacticName: "平图斯魔鬼体能 · 铁人保驾",
    effectSummary: "全队赛后体力衰减额外 0.80x，赛中受伤概率额外 0.75x，双线赛程续航拉满。",
    tradeoffSummary: "无进攻端额外火力加成，专注保健康与续航。",
    synergySummary: "绝配双线魔鬼赛程与易伤/低体能大牌阵容。",
    engineModifiers: Object.freeze({ staminaDrainMultiplier: 0.80, injuryRateMultiplier: 0.75 }),
  }),
  Object.freeze({
    id: "simeone", name: "西蒙尼", englishName: "Diego Simeone", nationality: "阿根廷",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "铁血双层链",
    seasonSalary: 4500, portraitUrl: "/versus/coach_assets/simeone.webp",
    tacticId: "iron-double-bank", tacticName: "双层铁链 · 硬汉对抗",
    effectSummary: "解锁最高档对抗强度与紧凑双层防线，强力压制对手核心传射空间。",
    tradeoffSummary: "犯规与吃牌风险略微上升。",
    synergySummary: "适配高对抗后腰、铁血中卫与耐伤型工兵。",
    engineModifiers: Object.freeze({ compactnessDelta: 0.14, duelIntensity: "roughPlay", attributeBonuses: Object.freeze({ tackling: 1.05, strength: 1.04, aggression: 1.04 }) }),
  }),
  Object.freeze({
    id: "conte", name: "孔蒂", englishName: "Antonio Conte", nationality: "意大利",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "三中卫翼卫引擎",
    seasonSalary: 4500, portraitUrl: "/versus/coach_assets/conte.webp",
    tacticId: "wingback-engine", tacticName: "翼卫双引擎冲刺",
    effectSummary: "拉宽进攻宽度，边翼卫与边路球员往返冲刺、传中质量大幅提升。",
    tradeoffSummary: "对边路球员体能要求较高。",
    synergySummary: "绝配高「体能」边卫/边翼卫。",
    engineModifiers: Object.freeze({ widthDelta: 0.12, tempoDelta: 0.06, attributeBonuses: Object.freeze({ crossing: 1.05, pace: 1.03, stamina: 1.04 }) }),
  }),
  Object.freeze({
    id: "alonso", name: "阿隆索", englishName: "Xabi Alonso", nationality: "西班牙",
    grade: "A", tier: "A档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "现代攻守一体",
    seasonSalary: 4500, portraitUrl: "/versus/coach_assets/alonso.webp",
    tacticId: "progressive-wide-cb", tacticName: "边中卫前插组织",
    effectSummary: "攻防转换均衡流畅，中后场出球与前插推进稳定，不易被轻易打穿。",
    tradeoffSummary: "单项极致爆发略低于极端流派。",
    synergySummary: "全能均衡阵容与中场出球核心。",
    engineModifiers: Object.freeze({ pressDelta: 0.05, compactnessDelta: 0.06, attributeBonuses: Object.freeze({ passing: 1.03, positioning: 1.03, decisions: 1.03 }) }),
  }),

  // === B 档 · 全联赛通用 · 亲民奇兵（3 位，2,800–3,200） ===
  Object.freeze({
    id: "wohlfahrt", name: "沃尔法特", englishName: "Hans-Wilhelm Muller-Wohlfahrt", nationality: "德国",
    grade: "B", tier: "B档 · 全联赛通用", divisionScope: "ALL", category: "medical", style: "慕尼黑神医",
    seasonSalary: 3200, portraitUrl: "/versus/coach_assets/wohlfahrt.webp",
    tacticId: "munich-miracle-doc", tacticName: "神医妙手 · 极速复出",
    effectSummary: "全队赛中受伤概率 0.65x，赛后伤缺轮数直接 -1 轮（最低 1 轮），玻璃人救星。",
    tradeoffSummary: "无战术与进攻加成，专注极低成本保主力不伤停。",
    synergySummary: "极度适合手握「耐受伤 C」玻璃巨星的俱乐部。",
    engineModifiers: Object.freeze({ injuryRateMultiplier: 0.65, injuryMaxRoundsDelta: -1 }),
  }),
  Object.freeze({
    id: "ranieri", name: "拉涅利", englishName: "Claudio Ranieri", nationality: "意大利",
    grade: "B", tier: "B档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "草根奇迹",
    seasonSalary: 2800, portraitUrl: "/versus/coach_assets/ranieri.webp",
    tacticId: "underdog-miracle", tacticName: "蓝狐奇迹 · 以弱胜强",
    effectSummary: "己方首发平均总评低于对手 ≥ 3 点时，全队反击速度与中场拦截获得高额补偿。",
    tradeoffSummary: "打总评低于自己的弱旅时不触发额外补偿。",
    synergySummary: "黄冠黑马杯赛掀翻黄超豪门首选。",
    engineModifiers: Object.freeze({ counterAttackDelta: 0.12, underdogOvrGap: 3, underdogMultiply: 1.035, attributeBonuses: Object.freeze({ positioning: 1.03, pace: 1.03 }) }),
  }),
  Object.freeze({
    id: "bielsa", name: "贝尔萨", englishName: "Marcelo Bielsa", nationality: "阿根廷",
    grade: "B", tier: "B档 · 全联赛通用", divisionScope: "ALL", category: "tactics", style: "疯子人盯人",
    seasonSalary: 3200, portraitUrl: "/versus/coach_assets/bielsa.webp",
    tacticId: "total-man-marking", tacticName: "全场人盯人锁死",
    effectSummary: "解锁极端全场人盯人，强力限制对方核心球员接球与出球空间。",
    tradeoffSummary: "体能衰减加快（+20%），对全队耐伤要求高。",
    synergySummary: "绝配全员「体能 S + 耐受伤 S」铁人军团。",
    engineModifiers: Object.freeze({ pressDelta: 0.16, tempoDelta: 0.10, staminaDrainMultiplier: 1.20, attributeBonuses: Object.freeze({ marking: 1.05, tackling: 1.04, pace: 1.03 }) }),
  }),
]);

export const HEAD_COACH_BY_ID = Object.freeze(
  Object.fromEntries(HEAD_COACH_CATALOG.map((coach) => [coach.id, coach]))
);

export function staffForfeits(team, seasonId) {
  const modes = [];
  if (seasonId && team.leagueBanSeasonId === seasonId && team.leagueBanRounds > 0) modes.push("league");
  if (seasonId && team.cupDisqualifiedSeasonId === seasonId) modes.push("cup");
  return modes;
}

export function canTeamHireCoach(team, coachOrId) {
  const coach = typeof coachOrId === "object" ? coachOrId : HEAD_COACH_BY_ID[String(coachOrId ?? "")];
  if (!coach) return { ok: false, reason: "找不到这名主教练/工作人员" };
  if (coach.divisionScope === "A" && String(team?.division ?? "B").toUpperCase() !== "A") {
    return { ok: false, reason: "仅限黄超联赛俱乐部签约" };
  }
  return { ok: true, reason: null };
}

export function remainingSeasonRounds(currentRound, totalRounds) {
  const total = Math.max(1, Math.floor(Number(totalRounds) || 18));
  const current = Math.max(1, Math.min(total, Math.floor(Number(currentRound) || 1)));
  return Math.max(1, total - current + 1);
}

export function proratedCoachSalary(coachOrSalary, currentRound, totalRounds) {
  const base = typeof coachOrSalary === "object" ? Number(coachOrSalary?.seasonSalary ?? 0) : Number(coachOrSalary ?? 0);
  if (base <= 0) return 0;
  const total = Math.max(1, Math.floor(Number(totalRounds) || 18));
  const remaining = remainingSeasonRounds(currentRound, total);
  const raw = (base * remaining) / total;
  return Math.max(COACH_PRICE_ROUNDING_UNIT, Math.ceil(raw / COACH_PRICE_ROUNDING_UNIT) * COACH_PRICE_ROUNDING_UNIT);
}

export function coachTerminationFee(coachOrSalary, currentRound, totalRounds) {
  const remainingSalary = proratedCoachSalary(coachOrSalary, currentRound, totalRounds);
  const raw = remainingSalary * COACH_TERMINATION_FEE_RATE;
  return Math.max(COACH_TERMINATION_MIN_FEE, Math.ceil(raw / COACH_PRICE_ROUNDING_UNIT) * COACH_PRICE_ROUNDING_UNIT);
}

export function publicCoachSummary(coachId) {
  if (!Object.hasOwn(HEAD_COACH_BY_ID, coachId)) return null;
  const coach = HEAD_COACH_BY_ID[coachId];
  if (!coach) return null;
  const m = coach.engineModifiers ?? {};
  return {
    id: coach.id,
    name: coach.name,
    englishName: coach.englishName,
    nationality: coach.nationality,
    grade: coach.grade,
    tier: coach.tier,
    divisionScope: coach.divisionScope,
    category: coach.category,
    categoryLabel: COACH_CATEGORIES[coach.category] ?? "综合",
    style: coach.style,
    seasonSalary: coach.seasonSalary,
    portraitUrl: coach.portraitUrl,
    tacticId: coach.tacticId,
    tacticName: coach.tacticName,
    effectSummary: coach.effectSummary,
    tradeoffSummary: coach.tradeoffSummary,
    synergySummary: coach.synergySummary,
    scandalRisk: m.scandalChance
      ? {
          chance: m.scandalChance,
          fine: m.scandalFine,
          teamLeagueBanRounds: m.scandalTeamLeagueBanRounds ?? 0,
          cupDisqualify: Boolean(m.scandalCupDisqualify),
          expectedLossPerMatch: Math.round(m.scandalChance * m.scandalFine),
          label: m.scandalLabel,
        }
      : null,
  };
}

export function coachOffseason(league) {
  return league.season.status === "completed" && league.cup?.status === "completed";
}

// Contract ownership is private. Only these public fields travel with a match.
export function teamHeadCoach(team, league) {
  const contract = team?.headCoachContract;
  if (!contract || !team.ownerId || contract.ownerId !== team.ownerId || contract.seasonId !== league.season?.id) return null;
  if (coachOffseason(league)) return null;
  const coach = publicCoachSummary(contract.id);
  const suspendedRounds = Math.max(0, Math.floor(Number(contract.suspendedRounds ?? 0)));
  return coach ? { ...coach, tacticEnabled: contract.tacticEnabled !== false && suspendedRounds === 0, suspendedRounds } : null;
}
