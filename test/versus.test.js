import test from "node:test";
import assert from "node:assert/strict";
import { INDIVIDUALIZED_PLAYERS, REAL_PLAYER_BY_ID, REAL_PLAYER_POOLS, REAL_PLAYERS, X_PLAYERS } from "../versus/player-pool.js";
import { ATTRIBUTE_NAMES } from "../shared/football/schema.js";
import { VersusRoomService } from "../versus/room-service.js";
import { createLineupSeed, parseLineupSeed } from "../versus/lineup-seed.js";
import { buildMatchReview, hydrateHistoricalMatchDetail } from "../versus/history-detail.js";
import {
  EXTRA_DURATION_MS,
  HALFTIME_ADJUSTMENT_MS,
  PENALTY_KICK_INTERVAL_MS,
  REGULAR_DURATION_MS,
  advanceVersusMatch,
  butterFingersProbability,
  createVersusMatch,
  drawVersusReferee,
  ownGoalCandidateWeight,
  publicMatch,
  requestTacticalPause,
  resumeVersusMatch,
  tacticalCombinationModifiers,
  superWorldieProbability,
  updatePausedTactics,
  versusFinishingMultiplier,
  versusPositionFit,
  versusStackedEdgeRetention,
  versusTrailingTransitionRelief,
  versusWingbackSupport,
} from "../versus/match-engine.js";
import {
  VERSUS_STYLES,
  VERSUS_TEAM_SIZE,
  analyzeElevenFormation,
  defaultElevenPositions,
  drawUniqueMixedPlayers,
  drawUniquePlayers,
  formationStructureProfile,
} from "../versus/rules.js";

const BALANCED_DRAFT_POOLS = ["GK", "DEF", "DEF", "DEF", "DEF", "MID", "MID", "MID", "ATT", "ATT", "ATT"];

test("S4终结校准保留能力差异并抑制领先方滚雪球", () => {
  const ordinary = versusFinishingMultiplier(85, 85, 1, 0);
  const elite = versusFinishingMultiplier(95, 85, 1.05, 0);
  assert.ok(ordinary > 1);
  assert.ok(elite > ordinary);
  assert.ok(versusFinishingMultiplier(85, 85, 1, 1) < ordinary);
  assert.ok(versusFinishingMultiplier(85, 85, 1, 4) < versusFinishingMultiplier(85, 85, 1, 1));
  assert.equal(versusFinishingMultiplier(85, 85, 1, -2), ordinary);
});

test("S4追分转换风险缓冲只作用于积极与全力进攻", () => {
  assert.equal(versusTrailingTransitionRelief(-1, "positive"), 0.975);
  assert.equal(versusTrailingTransitionRelief(-4, "allOutAttack"), 0.9);
  assert.equal(versusTrailingTransitionRelief(-2, "balanced"), 1);
  assert.equal(versusTrailingTransitionRelief(1, "positive"), 1);
});

test("管理员登录冷却会立即作废旧凭证并在到期后恢复密码登录", () => {
  let now = Date.parse("2026-07-30T12:00:00+08:00");
  const service = new VersusRoomService({ accountsPath:null, now:() => now });
  const registered = service.register("违规测试玩家", "password-123");
  const playerId = registered.profile.id;
  const oldToken = registered.accountToken;

  const moderation = service.applyLoginCooldown(playerId, 60, "恶意利用漏洞");
  assert.equal(moderation.loginCooldownActive, true);
  assert.throws(() => service.login("违规测试玩家", "password-123"), /暂停登录/);
  assert.throws(() => service.account(playerId, oldToken), /凭证无效/);

  now += 60 * 60_000 + 1;
  const loggedIn = service.login("违规测试玩家", "password-123");
  assert.equal(loggedIn.profile.id, playerId);
  assert.notEqual(loggedIn.accountToken, oldToken);
});

test("S4多系统叠加只对额外能力优势应用递减收益", () => {
  assert.equal(versusStackedEdgeRetention({ upgradeLevel:8 }), 1);
  assert.equal(versusStackedEdgeRetention({ upgradeLevel:8, traits:["trait-a"] }), .88);
  assert.equal(versusStackedEdgeRetention({ upgradeLevel:8, traits:["trait-a"], leagueChemistryBonus:.015, ydlBondBonus:.06 }), .7);
});

test("5-3-2不再获得额外进攻组织补偿且防守倍率保持不变", () => {
  const slots = [
    ["GK",50,90],["LWB",10,59],["CB",30,70],["CB",50,72],["CB",70,70],["RWB",90,59],
    ["LM",24,44],["DM",50,48],["RM",76,44],["ST",38,18],["ST",62,18],
  ];
  const players = slots.map(([role], index) => ({ id:`shape-${index}`, role:role === "LWB" ? "LB" : role === "RWB" ? "RB" : role }));
  const positions = Object.fromEntries(slots.map(([, x, y], index) => [`shape-${index}`, { x, y }]));
  const profile = formationStructureProfile(players, positions);

  assert.equal(profile.name, "5-3-2");
  assert.equal(profile.multipliers.attack, 1);
  assert.equal(profile.multipliers.midfield, 1);
  assert.equal(profile.multipliers.defense, 1);
});

test("合理的比赛思路与战术打法获得联动且不修改普通组合", () => {
  const pressing = tacticalCombinationModifiers("positive", "highPress");
  const counter = tacticalCombinationModifiers("defensive", "counterAttack");
  const ordinary = tacticalCombinationModifiers("balanced", "possession");

  assert.ok(pressing.attack > 1);
  assert.ok(pressing.midfield > 1);
  assert.ok(pressing.transitionRisk < 1);
  assert.ok(counter.attack > 1);
  assert.ok(counter.counter > 1);
  assert.deepEqual(ordinary, { attack:1, midfield:1, defense:1, transitionRisk:1, fatigue:1, counter:1 });
});

test("旧版比赛详情会补回球员能力并生成分散的阵型坐标", () => {
  const players = BALANCED_DRAFT_POOLS.map((pool, index) => REAL_PLAYER_POOLS[pool][index]);
  const detail = hydrateHistoricalMatchDetail({
    id:"legacy-detail",
    teams:[{ name:"旧版球队", formation:"4-3-3", players:players.map((player) => ({ id:player.id, name:player.name, role:player.role, rating:6.5 })) }],
  });
  const team = detail.teams[0];
  assert.equal(team.players.length, 11);
  assert.ok(team.players.every(player => player.grade === REAL_PLAYER_BY_ID[player.id].grade));
  const saved = hydrateHistoricalMatchDetail({teams:[{players:[{id:players[0].id, grade:"S", upgradeLevel:4}]}]});
  assert.equal(saved.teams[0].players[0].grade, "S");
  assert.equal(saved.teams[0].players[0].upgradeLevel, 4);
  assert.ok(team.players.every((player) => player.overall === REAL_PLAYER_BY_ID[player.id].overall));
  assert.ok(team.players.every((player) => Number.isFinite(player.position.x) && Number.isFinite(player.position.y)));
  assert.ok(new Set(team.players.map((player) => `${player.position.x},${player.position.y}`)).size >= 8);
  assert.equal(team.players.filter((player) => player.position.y >= 82).length, 1);
  assert.equal(hydrateHistoricalMatchDetail({ id:"summary-only", teams:null }).teams, null);
});

test("赛后复盘按查看者视角提炼真实比赛数据", () => {
  const reviewPlayers = (prefix, overall, fitness, bestName) => BALANCED_DRAFT_POOLS.map((role, index) => ({
    id:`${prefix}-${index}`,
    name:index === 0 ? bestName : `${prefix}球员${index}`,
    role,
    assignedRole:role,
    overall,
    fitness,
    rating:index === 0 ? (prefix === "客队" ? 7.4 : 8.1) : 6.5,
    stats:{ goals:index === 0 ? 1 : 0, assists:index === 0 && prefix === "主队" ? 1 : 0 },
  }));
  const homePlayers = reviewPlayers("主队", 83, 78, "主队核心");
  const awayPlayers = reviewPlayers("客队", 79, 69, "客队最佳");
  const detail = {
    viewerIndex:1,
    winnerIndex:0,
    score:[2, 1],
    teams:[
      {
        style:"possession",
        stats:{ possession:54, shots:12, xg:1.84 },
        players:homePlayers,
        positions:defaultElevenPositions(homePlayers),
      },
      {
        style:"possession",
        stats:{ possession:46, shots:7, xg:.72 },
        players:awayPlayers,
        positions:defaultElevenPositions(awayPlayers),
      },
    ],
    importantEvents:[
      { minute:18, type:"goal", teamIndex:1, text:"客队率先破门" },
      { minute:74, type:"goal", teamIndex:0, text:"主队打入制胜球" },
    ],
    analysisTimeline:[
      {
        minute:0,
        score:[0, 0],
        teams:[
          { formation:"4-3-3", structureIndex:1, positionFit:1, tacticalFit:1.02, averageFitness:82, averageOverall:83 },
          { formation:"6-3-1", structureIndex:.62, positionFit:.75, tacticalFit:.82, averageFitness:76, averageOverall:79 },
        ],
      },
      {
        minute:75,
        score:[2, 1],
        teams:[
          { formation:"4-3-3", structureIndex:1, positionFit:1, tacticalFit:1, averageFitness:70, averageOverall:83 },
          { formation:"4-3-3", structureIndex:1, positionFit:1, tacticalFit:1, averageFitness:66, averageOverall:79 },
        ],
      },
      {
        minute:90,
        score:[2, 1],
        teams:[
          { formation:"4-3-3", structureIndex:1, positionFit:1, tacticalFit:1, averageFitness:62, averageOverall:83 },
          { formation:"4-3-3", structureIndex:1, positionFit:1, tacticalFit:1, averageFitness:59, averageOverall:79 },
        ],
      },
    ],
  };
  const review = buildMatchReview(detail);
  assert.equal(review.outcome, "loss");
  assert.deepEqual(review.metrics.map((metric) => metric.label), ["控球率", "射门", "预期进球"]);
  assert.equal(review.metrics[2].ownText, "0.72");
  assert.match(review.conclusions[1].text, /74′ 主队打入制胜球/);
  assert.match(review.conclusions[2].text, /客队最佳.*7\.4/);
  assert.equal(review.conclusions.length, 3);
  assert.equal(review.lossAttribution.items.reduce((sum, item) => sum + item.percent, 0), 100);
  assert.deepEqual(review.lossAttribution.items.map((item) => item.key), ["formation", "fitness", "ability", "randomness"]);
  assert.equal(review.lossAttribution.primary.key, "formation");
  assert.ok(review.lossAttribution.items.find((item) => item.key === "formation").percent > review.lossAttribution.items.find((item) => item.key === "randomness").percent);
  assert.match(review.lossAttribution.items[0].detail, /开局 6-3-1 0\.62 : 4-3-3 1\.00/);
  assert.match(review.lossAttribution.note, /90 分钟阶段快照/);
});

test("玩家ID绑定、自定义分享码与历史战绩会持久累计", () => {
  let now = 100;
  const service = new VersusRoomService({ rng: () => 0.23, now: () => now, accountsPath: null });
  const hostAccount = service.bindAccount("host_001", null, "主队玩家");
  const guestAccount = service.bindAccount("guest_001", null, "客队玩家");
  assert.throws(() => service.bindAccount("host_001", "wrong-token", "冒用者"), /绑定|凭证/);
  const host = service.create("主队玩家", "FRIEND01", "host_001", hostAccount.accountToken);
  const guest = service.join("friend01", "客队玩家", "guest_001", guestAccount.accountToken);
  assert.equal(host.room.code, "FRIEND01");
  assert.equal(guest.room.players[1].playerId, "guest_001");
  assert.throws(() => service.create("重复", "FRIEND01", "host_001", hostAccount.accountToken), /正在使用/);
  assert.throws(() => service.create("过短", "ABC", "host_001", hostAccount.accountToken), /6至20位/);

  const internal = service.getRoom("FRIEND01");
  internal.players.forEach((seat) => service.autoCompleteDraft(internal, seat));
  service.beginTactics(internal);
  internal.players.forEach((seat) => { seat.ready = true; });
  service.beginMatch(internal, now);
  const broadcasts = service.broadcasts();
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].code, "FRIEND01");
  const watching = service.watch("FRIEND01", "场边观众");
  assert.equal(watching.broadcast.match.teams[0].tactic, undefined);
  assert.equal(watching.broadcast.match.teams[1].style, undefined);
  assert.equal(service.view(internal, internal.players[0].id).spectators[0].name, "场边观众");
  assert.equal(service.watchView("FRIEND01", watching.spectatorToken).spectators.length, 1);
  now += REGULAR_DURATION_MS + 35_000;
  service.getRoom("FRIEND01");
  now += EXTRA_DURATION_MS + 1_000;
  service.getRoom("FRIEND01");
  now += PENALTY_KICK_INTERVAL_MS * 12 + 1_000;
  service.getRoom("FRIEND01");
  const profile = service.profile("host_001", hostAccount.accountToken);
  assert.equal(profile.summary.played, 1);
  assert.equal(profile.summary.wins + profile.summary.losses, 1);
  assert.equal("draws" in profile.summary, false);
  assert.equal(profile.matches.length, 1);
  assert.equal(profile.matches[0].opponentId, "guest_001");
  assert.equal(profile.matches[0].hasDetails, true);
  assert.ok(profile.matches[0].ownFormation && profile.matches[0].opponentFormation);
  const detail = service.profileMatch("host_001", hostAccount.accountToken, profile.matches[0].id);
  assert.equal(detail.teams.length, 2);
  assert.ok(detail.teams.every(team => team.formation));
  assert.ok(detail.teams[0].tactic && detail.teams[0].style);
  assert.ok(detail.teams[1].tacticsHidden && !detail.teams[1].tactic && !detail.teams[1].style);
  assert.ok(detail.teams.every((team) => team.players.length === 11 && team.positions));
  assert.ok(detail.teams.every((team) => team.players.every((player) =>
    Number.isFinite(player.overall)
    && Number.isFinite(player.rating)
    && Number.isFinite(player.position?.x)
    && Number.isFinite(player.position?.y))));
  assert.ok(Array.isArray(detail.importantEvents));
  assert.equal(detail.viewerIndex, 0);
  assert.ok(Number.isInteger(profile.summary.goals));
  assert.ok(Number.isInteger(profile.summary.assists));
});

test("玩家只输入昵称时由后台自动生成并复用唯一ID", () => {
  const service = new VersusRoomService({ accountsPath: null });
  const created = service.bindAccount(null, null, "自动玩家");
  assert.match(created.profile.id, /^P-[A-F0-9]{10}$/);
  assert.equal(created.profile.nickname, "自动玩家");
  const restored = service.bindAccount(null, created.accountToken, "新昵称");
  assert.equal(restored.profile.id, created.profile.id);
  assert.equal(restored.profile.nickname, "新昵称");
});

test("玩家可以使用任意非空昵称和密码注册并登录", () => {
  const service = new VersusRoomService({ accountsPath: null });
  const nickname = "球迷 甲@主场";
  const password = "空 格/符号/中文!";
  const registered = service.register(nickname, password);
  assert.equal(registered.profile.nickname, nickname);
  assert.match(registered.profile.id, /^P-[A-F0-9]{10}$/);
  assert.equal(service.accounts.get(registered.profile.id.toLowerCase()).passwordHash.includes(password), false);
  assert.throws(() => service.register(nickname, "另一个密码"), /已经注册/);
  assert.throws(() => service.login(nickname, "错误密码"), /昵称或密码错误/);
  const loggedIn = service.login(nickname, password);
  assert.equal(loggedIn.profile.id, registered.profile.id);
  assert.equal(loggedIn.accountToken, registered.accountToken);
  assert.throws(() => service.register("", password), /昵称不能为空/);
  assert.throws(() => service.register("新玩家", ""), /密码不能为空/);
});

test("旧版本地账号可在原设备设置密码并保留战绩", () => {
  const service = new VersusRoomService({ accountsPath: null });
  const legacy = service.bindAccount(null, null, "旧版玩家");
  assert.equal(legacy.profile.passwordSet, false);
  service.accounts.get(legacy.profile.id.toLowerCase()).summary.wins = 7;
  assert.throws(() => service.register("旧版玩家", "新密码"), /原设备/);
  const upgraded = service.register("旧版玩家", "新密码", legacy.accountToken);
  assert.equal(upgraded.profile.passwordSet, true);
  assert.equal(upgraded.profile.summary.wins, 7);
  assert.equal(service.login("旧版玩家", "新密码").profile.id, legacy.profile.id);
});

test("重复昵称的旧账号可以改用唯一昵称升级", () => {
  const service = new VersusRoomService({ accountsPath: null });
  const first = service.bindAccount(null, null, "同名玩家");
  const second = service.bindAccount(null, null, "同名玩家");
  assert.throws(() => service.register("同名玩家", "密码", second.accountToken), /已经被占用/);
  const upgraded = service.register("同名玩家-2", "密码", second.accountToken);
  assert.equal(upgraded.profile.id, second.profile.id);
  assert.equal(upgraded.profile.nickname, "同名玩家-2");
  assert.equal(service.login("同名玩家-2", "密码").profile.id, second.profile.id);
  assert.equal(service.accounts.get(first.profile.id.toLowerCase()).passwordHash, null);
});

test("S4十一人对战拥有含DLC的分位置真实球员池和稳定评级梯次", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(REAL_PLAYER_POOLS).map(([key, players]) => [key, players.length])), {
    GK: 69,
    DEF: 207,
    MID: 221,
    ATT: 226,
  });
  const standardPlayers = Object.values(REAL_PLAYER_POOLS).flat();
  assert.equal(standardPlayers.length, 723);
  assert.equal(X_PLAYERS.length, 10);
  assert.equal(REAL_PLAYERS.length, 826);
  assert.equal(new Set(REAL_PLAYERS.map((player) => player.id)).size, 826);
  assert.deepEqual(Object.fromEntries(["S", "A", "B", "C"].map((grade) => [grade, standardPlayers.filter((player) => player.grade === grade).length])), { S:33, A:239, B:264, C:187 });
  assert.deepEqual(Object.fromEntries(Object.entries(REAL_PLAYER_POOLS).map(([pool, players]) => [pool, Object.fromEntries(["S", "A", "B", "C"].map((grade) => [grade, players.filter((player) => player.grade === grade).length]))])), {
    GK:{ S:4, A:20, B:26, C:19 },
    DEF:{ S:2, A:67, B:79, C:59 },
    MID:{ S:10, A:71, B:84, C:56 },
    ATT:{ S:17, A:81, B:75, C:53 },
  });
  assert.ok(standardPlayers.filter((player) => player.grade === "A").every((player) => player.overall >= 86 && player.overall <= 89));
  assert.ok(standardPlayers.filter((player) => player.grade === "B").every((player) => player.overall >= 80 && player.overall <= 99));
  assert.ok(standardPlayers.filter((player) => player.grade === "C").every((player) => player.overall >= 75 && player.overall <= 79));
  assert.ok(standardPlayers.every((player) => player.nationality && player.club));
  assert.ok(standardPlayers.every((player) => ATTRIBUTE_NAMES.every((key) => Number.isFinite(player.attributes[key]) && player.attributes[key] >= 1 && player.attributes[key] <= 99)));
  assert.ok(standardPlayers.every((player) => Number.isFinite(player.referenceOverall) && player.referenceAttributes));
  assert.ok(standardPlayers.every((player) => Number.isFinite(player.heightCm) && player.heightCm >= 165 && player.heightCm <= 202));
  assert.ok(new Set(standardPlayers.map((player) => player.heightCm)).size > 20);
  assert.ok(["内马尔", "儒利奥·塞萨尔", "马尔科·马特拉齐", "盖德·穆勒", "里杰卡尔德", "古利特", "里瓦尔多", "古德温", "迪迪"]
    .every((name) => standardPlayers.some((player) => player.name === name && player.grade === "S")));
  assert.ok(standardPlayers.filter((player) => player.grade === "S").every((player) => player.legendary && player.legendAbility?.id && player.legendAbility?.summary));
  assert.ok(standardPlayers.filter((player) => player.grade !== "S").every((player) => !player.legendary && !player.legendAbility));
  assert.ok(standardPlayers.every((player) => ["S", "A", "B", "C"].includes(player.grade)));
  assert.equal(standardPlayers.filter((player) => player.isDlc && player.dlcBatch === "2026-07-31").length, 54);
  assert.equal(standardPlayers.filter((player) => player.isDlc && player.dlcBatch === "2026-08-03").length, 74);
  assert.equal(standardPlayers.filter((player) => player.isDlc && player.dlcBatch === "2026-08-08").length, 47);
  assert.deepEqual(
    ["s4-dlc3-20260808-001", "s4-dlc3-20260808-010", "s4-dlc3-20260808-047"].map((id) => {
      const player = standardPlayers.find((candidate) => candidate.id === id);
      return [id, player?.name, player?.overall, player?.grade, player?.isDlc];
    }),
    [
      ["s4-dlc3-20260808-001", "埃弗拉", 87, "A", true],
      ["s4-dlc3-20260808-010", "普斯卡什", 94, "S", true],
      ["s4-dlc3-20260808-047", "亨特拉尔", 87, "A", true],
    ],
  );
  assert.deepEqual(
    ["s4-dlc2-20260803-001", "s4-dlc2-20260803-074"].map((id) => {
      const player = standardPlayers.find((candidate) => candidate.id === id);
      return [id, player?.name, player?.overall, player?.grade, player?.isDlc];
    }),
    [
      ["s4-dlc2-20260803-001", "阿尔弗雷多·迪斯蒂法诺", 93, "S", true],
      ["s4-dlc2-20260803-074", "古蒂", 88, "A", true],
    ],
  );
  assert.deepEqual(
    ["s4-fc26-201153", "s4-fc26-260247", "s4-fc26-207410"].map((id) => {
      const player = standardPlayers.find((candidate) => candidate.id === id);
      return [id, player?.overall, player?.isDlc];
    }),
    [
      ["s4-fc26-201153", 84, true],
      ["s4-fc26-260247", 85, true],
      ["s4-fc26-207410", 83, true],
    ],
  );
  assert.deepEqual(
    Object.fromEntries(["布冯", "切赫", "拉姆", "马塞洛"].map((name) => {
      const player = standardPlayers.find((candidate) => candidate.name === name);
      return [name, player?.overall];
    })),
    { 布冯:85, 切赫:85, 拉姆:84, 马塞洛:86 },
  );
  assert.ok(standardPlayers.filter((player) => player.role !== "GK").every((player) => player.secondaryRole));
  assert.ok(REAL_PLAYER_POOLS.GK.every((player) => player.secondaryRole === null));
  const standardIndividualizedPlayers = INDIVIDUALIZED_PLAYERS.filter((player) => player.grade !== "X");
  assert.equal(standardIndividualizedPlayers.length, 33);
  assert.equal(INDIVIDUALIZED_PLAYERS.filter((player) => player.grade === "X").length, 10);
  assert.ok(standardIndividualizedPlayers.every((player) => player.signature && player.archetype && player.nationality && player.club));
  assert.ok(standardIndividualizedPlayers.every((player) => !player.nationality.startsWith("未登记") && !player.club.startsWith("未登记")));
  assert.ok(standardIndividualizedPlayers.every((player) => player.overall >= 76 && player.overall <= 99));
});

test("副位置减益小于完全陌生位置减益", () => {
  const player = REAL_PLAYER_POOLS.ATT.find((entry) => entry.role === "ST" && entry.secondaryRole);
  assert.equal(versusPositionFit(player, player.role), 1);
  assert.equal(versusPositionFit(player, player.secondaryRole), 0.9);
  assert.ok(versusPositionFit(player, player.secondaryRole) > versusPositionFit(player, "CB"));
  assert.ok(versusPositionFit(player, "CB") <= 0.56);
  assert.ok(versusPositionFit(player, "GK") <= 0.38);
});

test("同侧边后卫客串边翼卫时减益很小并提供边路支持", () => {
  const leftBack = REAL_PLAYER_POOLS.DEF.find((player) => player.role === "LB");
  const rightBack = REAL_PLAYER_POOLS.DEF.find((player) => player.role === "RB");
  assert.ok(versusPositionFit(leftBack, "LWB") >= 0.97);
  assert.ok(versusPositionFit(rightBack, "RWB") >= 0.97);
  assert.ok(versusWingbackSupport(leftBack, "LWB") > 0.5);
  assert.ok(versusWingbackSupport(rightBack, "RWB") > 0.5);
  assert.equal(versusWingbackSupport(rightBack, "LWB"), 0);
});

test("位置池三选一不会出现已被选中的球员", () => {
  const firstThree = REAL_PLAYER_POOLS.ATT.slice(0, 3).map((player) => player.id);
  const choices = drawUniquePlayers("ATT", firstThree, () => 0, 3);
  assert.equal(choices.length, 3);
  assert.ok(choices.every((player) => !firstThree.includes(player.id)));
  assert.equal(new Set(choices.map((player) => player.id)).size, 3);
});

test("混池三选一排除已拥有球员并保留指定保底", () => {
  const unavailable = REAL_PLAYERS.slice(0, 12).map((player) => player.id);
  const guaranteed = REAL_PLAYERS.find((player) => player.grade === "S" && !unavailable.includes(player.id));
  const choices = drawUniqueMixedPlayers(unavailable, () => .37, 3, [guaranteed]);
  assert.equal(choices.length, 3);
  assert.equal(new Set(choices.map((player) => player.id)).size, 3);
  assert.ok(choices.every((player) => !unavailable.includes(player.id)));
  assert.ok(choices.some((player) => player.id === guaranteed.id));
});

test("三选一卡牌按左中右位置分散发放", () => {
  const attackers = drawUniquePlayers("ATT", [], () => 0.42, 3);
  const defenders = drawUniquePlayers("DEF", [], () => 0.42, 3);
  const midfielders = drawUniquePlayers("MID", [], () => 0.42, 3);
  assert.deepEqual(attackers.map((player) => player.role), ["LW", "ST", "RW"]);
  assert.deepEqual(defenders.map((player) => player.role), ["LB", "CB", "RB"]);
  assert.equal(midfielders[0].role, "LM");
  assert.ok(["DM", "AM"].includes(midfielders[1].role));
  assert.equal(midfielders[2].role, "RM");
});

test("S级保底球员占据自然位置且不破坏三位置发牌", () => {
  const guaranteed = REAL_PLAYER_POOLS.ATT.find((player) => player.grade === "S");
  const choices = drawUniquePlayers("ATT", [], () => 0.31, 3, [guaranteed]);
  assert.ok(choices.some((player) => player.id === guaranteed.id));
  assert.deepEqual(choices.map((player) => player.role).sort(), ["LW", "RW", "ST"]);
});

test("十一人阵型要求门将恰好一人且其余三线各至少一人", () => {
  const players = [
    ...REAL_PLAYER_POOLS.GK.slice(0, 1),
    ...REAL_PLAYER_POOLS.DEF.slice(0, 4),
    ...REAL_PLAYER_POOLS.MID.slice(0, 3),
    ...REAL_PLAYER_POOLS.ATT.slice(0, 3),
  ];
  const positions = defaultElevenPositions(players);
  const valid = analyzeElevenFormation(players, positions);
  assert.equal(valid.valid, true);
  assert.equal(valid.name, "4-3-3");
  const invalid = analyzeElevenFormation(players, Object.fromEntries(players.map((player, index) => [player.id, { x: 10 + index * 7, y: 45 }])));
  assert.equal(invalid.valid, false);
  const twoGoalkeepers = { ...positions, [players[1].id]: { ...positions[players[1].id], y: 90 } };
  const invalidGoalkeepers = analyzeElevenFormation(players, twoGoalkeepers);
  assert.equal(invalidGoalkeepers.counts.GK, 2);
  assert.equal(invalidGoalkeepers.valid, false);
  assert.match(invalidGoalkeepers.message, /只能有一人/);
});

test("前腰识别区域向前延伸且不会过早判定为中锋", () => {
  const players = [
    ...REAL_PLAYER_POOLS.GK.slice(0, 1),
    ...REAL_PLAYER_POOLS.DEF.slice(0, 4),
    ...REAL_PLAYER_POOLS.MID.slice(0, 4),
    ...REAL_PLAYER_POOLS.ATT.slice(0, 2),
  ];
  const positions = defaultElevenPositions(players);
  const attackingMidfielder = players.find((player) => player.pool === "MID");
  positions[attackingMidfielder.id] = { x: 50, y: 30 };
  const formation = analyzeElevenFormation(players, positions);
  assert.equal(formation.roles[attackingMidfielder.id], "AM");
  assert.equal(formation.counts.MID, 4);
  positions[attackingMidfielder.id] = { x: 50, y: 26 };
  assert.equal(analyzeElevenFormation(players, positions).roles[attackingMidfielder.id], "ST");
});

test("选秀完成门将选择后会锁定门将池", () => {
  let now = 900;
  const service = new VersusRoomService({ rng: () => 0.19, now: () => now++, accountsPath: null });
  const host = service.create("甲");
  service.join(host.room.code, "乙");
  const offer = service.drawPlayers(host.room.code, host.token, "GK");
  assert.ok(offer.offer.choices.every((player) => Number.isFinite(player.heightCm) && player.nationality && player.club));
  const view = service.choosePlayer(host.room.code, host.token, offer.offer.choices[0].id);
  assert.equal(view.players[0].draftLines.counts.GK, 1);
  assert.ok(!view.players[0].draftLines.availablePools.includes("GK"));
  assert.throws(() => service.drawPlayers(host.room.code, host.token, "GK"), /剩余名额|一名门将/);
});

test("异常站位和过薄后防会受到显著结构惩罚", () => {
  const players = [
    ...REAL_PLAYER_POOLS.GK.slice(0, 1),
    ...REAL_PLAYER_POOLS.DEF.slice(0, 4),
    ...REAL_PLAYER_POOLS.MID.slice(0, 3),
    ...REAL_PLAYER_POOLS.ATT.slice(0, 3),
  ];
  const normal = formationStructureProfile(players, defaultElevenPositions(players));
  const oneDefenderPositions = Object.fromEntries(players.map((player, index) => [player.id, {
    x: 12 + index * 7,
    y: index === 0 ? 90 : index === 1 ? 69 : index < 6 ? 45 : 19,
  }]));
  const oneDefender = formationStructureProfile(players, oneDefenderPositions);
  const strikerInGoalPositions = { ...defaultElevenPositions(players) };
  [strikerInGoalPositions[players[0].id], strikerInGoalPositions[players.at(-1).id]] = [strikerInGoalPositions[players.at(-1).id], strikerInGoalPositions[players[0].id]];
  const strikerInGoal = formationStructureProfile(players, strikerInGoalPositions);
  assert.equal(normal.multipliers.defense, 1);
  assert.equal(oneDefender.counts.DEF, 1);
  assert.ok(oneDefender.multipliers.defense <= 0.56);
  assert.ok(oneDefender.multipliers.transitionRisk > normal.multipliers.transitionRisk);
  assert.equal(strikerInGoal.mismatches.emergencyKeepers, 1);
  assert.ok(strikerInGoal.multipliers.goalkeeper < 0.4);
  assert.ok(strikerInGoal.multipliers.coherence < 0.7);
});

test("房间选择球员后自动绑定一张特性并进入双方战术阶段", () => {
  let now = 1_000;
  const service = new VersusRoomService({ rng: () => 0.17, now: () => now++, accountsPath: null });
  const host = service.create("甲");
  const guest = service.join(host.room.code, "乙");
  const clients = [host.token, guest.token];
  for (let round = 0; round < VERSUS_TEAM_SIZE; round += 1) {
    for (const playerToken of clients) {
      let view = service.drawPlayers(host.room.code, playerToken, BALANCED_DRAFT_POOLS[round]);
      view = service.choosePlayer(host.room.code, playerToken, view.offer.choices[0].id);
      assert.equal(view.offer, null);
    }
  }
  const room = service.getRoom(host.room.code);
  const hostView = service.view(room, host.token);
  assert.equal(hostView.phase, "tactics");
  assert.equal(hostView.players[0].roster.length, 11);
  assert.equal(hostView.players[1].roster.length, 0);
  assert.equal(hostView.players[1].draftLines, null);
  assert.equal(hostView.players[1].formation, null);
  assert.equal(hostView.players[1].tactic, null);
  assert.equal(new Set(room.players.flatMap((seat) => seat.selections.map((selection) => selection.playerId))).size, 22);
  assert.ok(room.players.flatMap((seat) => seat.selections).every((selection) => selection.traitIds.length === 1));
  assert.throws(() => service.chooseTrait(), /已移除/);
});

test("双方选秀都获得独立且必定出现的S级球员保底", () => {
  let now = 1_250;
  const service = new VersusRoomService({ rng: () => 0.41, now: () => now++, accountsPath: null });
  const host = service.create("甲");
  const guest = service.join(host.room.code, "乙");
  const internal = service.getRoom(host.room.code);
  const guaranteedIds = internal.players.map((seat) => seat.guaranteedPlayerId);
  assert.equal(new Set(guaranteedIds).size, 2);
  assert.ok(guaranteedIds.every((id) => REAL_PLAYERS.find((player) => player.id === id)?.grade === "S"));

  const hostPool = REAL_PLAYERS.find((player) => player.id === guaranteedIds[0]).pool;
  const hostOffer = service.drawPlayers(host.room.code, host.token, hostPool);
  assert.ok(hostOffer.offer.choices.some((player) => player.id === guaranteedIds[0]));
  const guestOffer = service.drawPlayers(host.room.code, guest.token, hostPool);
  assert.ok(guestOffer.offer.choices.every((player) => player.id !== guaranteedIds[0]));
});

test("开发者入口支持单人完整流程和快速开赛", () => {
  let now = 1_500;
  const service = new VersusRoomService({ rng: () => 0.27, now: () => now++, accountsPath: null });
  const fullFlow = service.createDeveloperRoom("开发者", false);
  assert.equal(fullFlow.room.phase, "draft");
  assert.equal(fullFlow.room.players[0].selectionCount, 0);
  assert.equal(service.getRoom(fullFlow.room.code).players[1].selections.length, 11);
  const quickStart = service.createDeveloperRoom("开发者", true);
  assert.equal(quickStart.room.phase, "match");
  assert.equal(quickStart.room.players[0].roster.length, 11);
  assert.equal(quickStart.room.players[1].roster.length, 11);
  assert.ok(quickStart.room.match.teams.every((team) => team.formation === "4-3-3"));
  assert.ok(quickStart.room.match);
});

test("阵容种子完整保存球员、特性、站位和战术并拒绝篡改", () => {
  let now = 1_700;
  const service = new VersusRoomService({ rng: () => 0.29, now: () => now++, accountsPath: null });
  const created = service.createDeveloperRoom("种子来源", true);
  const room = service.getRoom(created.room.code);
  const seat = room.players[0];
  const seed = createLineupSeed({
    selections: seat.selections,
    positions: seat.positions,
    tactic: "positive",
    style: "highPress",
    attackFocus: "left",
    defenseFocus: "right",
  }, { nonce:"fixed-test" });
  const parsed = parseLineupSeed(seed);
  assert.deepEqual(parsed.selections, seat.selections);
  assert.deepEqual(parsed.positions, seat.positions);
  assert.equal(parsed.tactic, "positive");
  assert.equal(parsed.style, "highPress");
  assert.equal(parsed.attackFocus, "left");
  assert.equal(parsed.defenseFocus, "right");
  assert.throws(() => parseLineupSeed(`${seed.slice(0, -1)}x`), /校验失败/);
  const goalkeeperIndex = seat.selections.findIndex((selection) => REAL_PLAYER_BY_ID[selection.playerId].pool === "GK");
  const outfieldIndex = seat.selections.findIndex((selection) => REAL_PLAYER_BY_ID[selection.playerId].pool !== "GK");
  const secondGoalkeeper = REAL_PLAYER_POOLS.GK.find((player) => player.id !== seat.selections[goalkeeperIndex].playerId);
  const twoGoalkeeperSelections = structuredClone(seat.selections);
  twoGoalkeeperSelections[outfieldIndex] = { playerId: secondGoalkeeper.id, traitIds: [seat.selections[goalkeeperIndex].traitIds[0]] };
  assert.throws(() => createLineupSeed({
    selections: twoGoalkeeperSelections,
    positions: seat.positions,
    tactic: "positive",
    style: "highPress",
  }), /只能包含一名门将/);
});

test("赛后阵容可以导入新房间跳过选秀并在比赛中公开来源标记", () => {
  let sourceNow = 2_000;
  const sourceService = new VersusRoomService({ rng: () => 0.33, now: () => sourceNow, accountsPath: null });
  const source = sourceService.createDeveloperRoom("阵容来源", true);
  sourceNow += REGULAR_DURATION_MS + 1;
  let sourceRoom = sourceService.getRoom(source.room.code);
  for (let step = 0; sourceRoom.phase !== "report" && step < 8; step += 1) {
    sourceNow += 30_001;
    sourceRoom = sourceService.getRoom(source.room.code);
  }
  assert.equal(sourceRoom.phase, "report");
  const exported = sourceService.exportLineup(source.room.code, source.token);
  assert.match(exported.seed, /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{11}$/);

  let targetNow = 5_000;
  const targetService = new VersusRoomService({ rng: () => 0.38, now: () => targetNow++, accountsPath: null });
  const target = targetService.createDeveloperRoom("导入玩家", false);
  const importedView = targetService.importLineup(target.room.code, target.token, exported.seed);
  assert.equal(importedView.phase, "tactics");
  assert.equal(importedView.players[0].selectionCount, 11);
  assert.equal(importedView.players[0].importedLineup, true);
  assert.equal(importedView.players[1].roster.length, 0);
  assert.equal(importedView.players[1].importedLineup, null);
  const own = importedView.players[0];
  const matchView = targetService.saveTactics(target.room.code, target.token, {
    positions: Object.fromEntries(own.roster.map((player) => [player.id, player.position])),
    tactic: own.tactic,
    style: own.style,
    ready: true,
  });
  assert.equal(matchView.phase, "match");
  assert.equal(matchView.match.teams[0].importedLineup, true);
  assert.equal(matchView.match.teams[1].importedLineup, false);
  const targetRoom = targetService.getRoom(target.room.code);
  const opponentView = targetService.view(targetRoom, targetRoom.players[1].id);
  assert.equal(opponentView.match.teams[0].importedLineup, true);
});

test("双方只有提交有效十一人阵型后才能同时准备", () => {
  let now = 2_000;
  const service = new VersusRoomService({ rng: () => 0.31, now: () => now++, accountsPath: null });
  const host = service.create("甲");
  const guest = service.join(host.room.code, "乙");
  for (let round = 0; round < VERSUS_TEAM_SIZE; round += 1) {
    for (const playerToken of [host.token, guest.token]) {
      const playerOffer = service.drawPlayers(host.room.code, playerToken, BALANCED_DRAFT_POOLS[round]);
      service.choosePlayer(host.room.code, playerToken, playerOffer.offer.choices[0].id);
    }
  }
  for (const [index, playerToken] of [host.token, guest.token].entries()) {
    const view = service.view(service.getRoom(host.room.code), playerToken);
    const own = view.players[view.viewerIndex];
    service.saveTactics(host.room.code, playerToken, { positions:defaultElevenPositions(own.roster), tactic:index === 0 ? "balanced" : "parkBus", style:index === 0 ? "possession" : "lowBlock", ready:true });
  }
  const hostView = service.view(service.getRoom(host.room.code), host.token);
  assert.equal(hostView.bothReady, true);
  assert.equal(hostView.phase, "match");
  assert.equal(hostView.players[1].roster.length, 11);
  assert.ok(hostView.players[1].formation);
  assert.equal(hostView.players[1].tactic, null);
  assert.equal(hostView.players[1].style, null);
  assert.equal(hostView.match.teams[0].tactic, "balanced");
  assert.equal(hostView.match.teams[1].tactic, undefined);
  assert.equal(hostView.match.teams[0].style, "possession");
  assert.equal(hostView.match.teams[1].style, undefined);
});

function matchSeat(name, offset, tactic = "balanced", style = "possession") {
  const players = [
    REAL_PLAYER_POOLS.GK[offset],
    ...REAL_PLAYER_POOLS.DEF.slice(offset, offset + 4),
    ...REAL_PLAYER_POOLS.MID.slice(offset, offset + 3),
    ...REAL_PLAYER_POOLS.ATT.slice(offset, offset + 3),
  ];
  return { name, players, positions: defaultElevenPositions(players), tactic, style };
}

test("比赛战术适配取决于球员能力并受到天气修正", () => {
  const technicalSeat = matchSeat("技术队", 0, "balanced", "possession");
  technicalSeat.players = technicalSeat.players.map((player) => ({
    ...player,
    attributes: { ...player.attributes, passing:95, firstTouch:95, decisions:94, dribbling:93, composure:94 },
  }));
  const limitedSeat = matchSeat("粗糙队", 12, "balanced", "possession");
  limitedSeat.players = limitedSeat.players.map((player) => ({
    ...player,
    attributes: { ...player.attributes, passing:52, firstTouch:50, decisions:54, dribbling:49, composure:55 },
  }));
  const technical = publicMatch(createVersusMatch([technicalSeat, matchSeat("对手", 24)], { now:0,seed:"technical",weather:"sunny" }), 0, 0);
  const limited = publicMatch(createVersusMatch([limitedSeat, matchSeat("对手", 24)], { now:0,seed:"limited",weather:"sunny" }), 0, 0);
  assert.ok(technical.teams[0].styleFit > limited.teams[0].styleFit);
  const longBallSunny = publicMatch(createVersusMatch([matchSeat("长传队", 0, "balanced", "longBall"), matchSeat("对手", 24)], { now:0,seed:"long-sunny",weather:"sunny" }), 0, 0);
  const longBallStorm = publicMatch(createVersusMatch([matchSeat("长传队", 0, "balanced", "longBall"), matchSeat("对手", 24)], { now:0,seed:"long-storm",weather:"storm" }), 0, 0);
  const possessionSunny = publicMatch(createVersusMatch([matchSeat("短传队", 0, "balanced", "possession"), matchSeat("对手", 24)], { now:0,seed:"short-sunny",weather:"sunny" }), 0, 0);
  const possessionStorm = publicMatch(createVersusMatch([matchSeat("短传队", 0, "balanced", "possession"), matchSeat("对手", 24)], { now:0,seed:"short-storm",weather:"storm" }), 0, 0);
  assert.ok(longBallStorm.teams[0].styleFit > longBallSunny.teams[0].styleFit);
  assert.ok(possessionStorm.teams[0].styleFit < possessionSunny.teams[0].styleFit);
});

test("赛中站位切换的客串减益轻于开场直接站错", () => {
  const openingWrong = matchSeat("开场错位", 0, "balanced", "possession");
  const switched = matchSeat("赛中变阵", 0, "balanced", "possession");
  const defenderId = openingWrong.players.find((player) => player.pool === "DEF").id;
  const attackerId = openingWrong.players.find((player) => player.pool === "ATT").id;
  const wrongPositions = structuredClone(openingWrong.positions);
  [wrongPositions[defenderId], wrongPositions[attackerId]] = [wrongPositions[attackerId], wrongPositions[defenderId]];
  openingWrong.positions = structuredClone(wrongPositions);
  switched.positionPresets = { position1:structuredClone(switched.positions), position2:structuredClone(wrongPositions), position3:structuredClone(switched.positions) };
  switched.tacticalPlans = {
    opening:{ tactic:"balanced", style:"possession", positionPreset:"position1" },
    leading:{ tactic:"balanced", style:"possession", positionPreset:"position2" },
    trailing:{ tactic:"balanced", style:"possession", positionPreset:"position3" },
  };
  const wrongView = publicMatch(createVersusMatch([openingWrong, matchSeat("对手A", 24)], { now:0, seed:"opening-wrong", weather:"sunny" }), 0, 0);
  const switchedMatch = createVersusMatch([switched, matchSeat("对手B", 24)], { now:0, seed:"in-match-switch", weather:"sunny" });
  switchedMatch.teams[0].score = 1;
  advanceVersusMatch(switchedMatch, 3000);
  const switchedView = publicMatch(switchedMatch, 3000, 0);
  assert.equal(switchedView.teams[0].inMatchPositionAdjustment, true);
  assert.deepEqual(switchedView.teams[0].positions, wrongPositions);
  assert.ok(switchedView.teams[0].styleFit > wrongView.teams[0].styleFit);
});

test("相同阵型的线距和防线高度会改变战术适配", () => {
  const shapedSeat = (name, style, defenseY, midfieldY, attackY) => {
    const seat = matchSeat(name, 0, "balanced", style);
    seat.players.forEach((player) => {
      if (player.pool === "DEF") seat.positions[player.id].y = defenseY;
      if (player.pool === "MID") seat.positions[player.id].y = midfieldY;
      if (player.pool === "ATT") seat.positions[player.id].y = attackY;
    });
    return seat;
  };
  const styleFit = (seat, seed) => publicMatch(createVersusMatch([seat, matchSeat(`对手-${seed}`, 24)], { now:0, seed, weather:"sunny" }), 0, 0).teams[0].styleFit;
  const compactPossession = styleFit(shapedSeat("紧凑短传", "possession", 65, 47, 27), "compact-possession");
  const disconnectedPossession = styleFit(shapedSeat("脱节短传", "possession", 82, 50, 10), "disconnected-possession");
  const compactLongBall = styleFit(shapedSeat("紧凑长传", "longBall", 65, 47, 27), "compact-longball");
  const disconnectedLongBall = styleFit(shapedSeat("脱节长传", "longBall", 82, 50, 10), "disconnected-longball");
  assert.ok(compactPossession > disconnectedPossession);
  assert.ok(disconnectedLongBall > compactLongBall);
  const deepBlock = styleFit(shapedSeat("深位防守", "lowBlock", 80, 55, 28), "deep-block");
  const highBlock = styleFit(shapedSeat("高位防守", "lowBlock", 62, 45, 25), "high-block");
  const highPress = styleFit(shapedSeat("高位压迫", "highPress", 62, 45, 25), "high-press");
  const deepPress = styleFit(shapedSeat("深位压迫", "highPress", 80, 55, 28), "deep-press");
  assert.ok(deepBlock > highBlock);
  assert.ok(highPress > deepPress);
});

test("两翼齐飞根据边路球员能力获得战术适配收益", () => {
  assert.ok(VERSUS_STYLES.includes("wingPlay"));
  const strong = matchSeat("强力边路", 0, "balanced", "wingPlay");
  const weak = matchSeat("薄弱边路", 0, "balanced", "wingPlay");
  const adjustWidePlayers = (seat, value) => ({
    ...seat,
    players: seat.players.map((player) => {
      const x = seat.positions[player.id]?.x ?? 50;
      if (x > 34 && x < 66) return player;
      return {
        ...player,
        attributes: {
          ...player.attributes,
          crossing: value,
          pace: value,
          acceleration: value,
          dribbling: value,
          passing: value,
          stamina: value,
        },
      };
    }),
  });
  const opponent = matchSeat("对手", 24);
  const strongMatch = publicMatch(createVersusMatch([adjustWidePlayers(strong, 95), opponent], { now:0, seed:"wing-strong", weather:"sunny" }), 0, 0);
  const weakMatch = publicMatch(createVersusMatch([adjustWidePlayers(weak, 48), opponent], { now:0, seed:"wing-weak", weather:"sunny" }), 0, 0);
  assert.ok(strongMatch.teams[0].styleFit > weakMatch.teams[0].styleFit);
  const narrow = matchSeat("收窄边路", 0, "balanced", "wingPlay");
  narrow.positions = Object.fromEntries(Object.entries(narrow.positions).map(([id, position]) => [id, { ...position, x:Math.max(35, Math.min(65, position.x)) }]));
  const stretched = matchSeat("充分拉边", 0, "balanced", "wingPlay");
  stretched.positions = Object.fromEntries(Object.entries(stretched.positions).map(([id, position]) => [id, { ...position, x:position.x < 50 ? 8 : position.x > 50 ? 92 : 50 }]));
  const narrowView = publicMatch(createVersusMatch([narrow, opponent], { now:0, seed:"wing-narrow", weather:"sunny" }), 0, 0);
  const stretchedView = publicMatch(createVersusMatch([stretched, opponent], { now:0, seed:"wing-stretched", weather:"sunny" }), 0, 0);
  assert.ok(stretchedView.teams[0].styleFit > narrowView.teams[0].styleFit);
});

test("三中卫可以横向展开且边翼卫拥有独立位置识别", () => {
  const players = [
    ...REAL_PLAYER_POOLS.GK.slice(0, 1),
    ...REAL_PLAYER_POOLS.DEF.slice(0, 5),
    ...REAL_PLAYER_POOLS.MID.slice(0, 4),
    ...REAL_PLAYER_POOLS.ATT.slice(0, 1),
  ];
  const positions = defaultElevenPositions(players);
  const defenders = players.filter((player) => player.pool === "DEF");
  positions[defenders[0].id] = { x:18, y:57 };
  positions[defenders[1].id] = { x:32, y:70 };
  positions[defenders[2].id] = { x:50, y:70 };
  positions[defenders[3].id] = { x:68, y:70 };
  positions[defenders[4].id] = { x:82, y:57 };
  const formation = analyzeElevenFormation(players, positions);
  assert.deepEqual(defenders.slice(1, 4).map((player) => formation.roles[player.id]), ["CB", "CB", "CB"]);
  assert.equal(formation.roles[defenders[0].id], "LWB");
  assert.equal(formation.roles[defenders[4].id], "RWB");
  assert.equal(formation.counts.DEF, 5);
});

test("对战包含两分钟比赛与三十秒中场调整且没有替补或换人数据", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "two-minute" });
  advanceVersusMatch(match, REGULAR_DURATION_MS - 1);
  assert.ok(match.minute < 90);
  advanceVersusMatch(match, REGULAR_DURATION_MS + HALFTIME_ADJUSTMENT_MS);
  assert.equal(match.minute, 90);
  assert.ok(match.finished || match.segment === "extra");
  assert.ok(match.teams.every((team) => !("bench" in team)));
  assert.ok(match.events.every((entry) => entry.type !== "substitution"));
});

test("战术暂停冻结比赛时钟且每方只能使用一次", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "pause" });
  advanceVersusMatch(match, 30_000);
  const frozenMinute = match.minute;
  const opponentStyleFitBeforeMarking = publicMatch(match, 30_000, 1).teams[1].styleFit;
  requestTacticalPause(match, 0, 30_000);
  advanceVersusMatch(match, 50_000);
  assert.equal(match.minute, frozenMinute);
  const twoGoalkeeperPositions = Object.fromEntries(match.teams[0].players.map((player, index) => [player.id, { x: 10 + index * 7, y: index < 2 ? 90 : 45 }]));
  assert.throws(() => updatePausedTactics(match, 0, { positions: twoGoalkeeperPositions, tactic: "balanced", style: "possession" }), /最多只能安排一名/);
  assert.throws(() => updatePausedTactics(match, 0, { positions: match.teams[0].positions, tactic: "balanced", style: "possession", markingTargetId: match.teams[0].players[0].id }), /对方仍在场/);
  const attackingPositions = Object.fromEntries(match.teams[0].players.map((player, index) => [player.id, { x: 10 + index * 7, y: 18 }]));
  const markingTarget = match.teams[1].players.find((player) => player.active && player.assignedRole !== "GK");
  updatePausedTactics(match, 0, { positions: attackingPositions, tactic: "allOutAttack", style: "highPress", markingTargetId: markingTarget.id });
  assert.equal(match.teams[0].tactic, "allOutAttack");
  assert.equal(match.teams[0].adjustmentBoostUntilMinute, frozenMinute + 15);
  assert.equal(match.teams[0].markingTargetId, markingTarget.id);
  assert.equal(match.teams[0].players.filter((player) => player.assignedRole === "GK").length, 0);
  assert.deepEqual(match.teams[0].positions, attackingPositions);
  assert.ok(match.teams[0].players.filter((player) => player.active).every((player) => player.boardPosition.y === 18 && player.assignedRole === (player.boardPosition.x < 38 ? "LW" : player.boardPosition.x > 62 ? "RW" : "ST")));
  const opponentView = publicMatch(match, 50_000, 1);
  assert.equal(opponentView.teams[0].formation, "0-0-11");
  assert.equal(opponentView.teams[0].tactic, null);
  assert.equal(opponentView.teams[0].style, null);
  assert.equal(opponentView.teams[0].markingTargetId, markingTarget.id);
  assert.ok(opponentView.teams[1].styleFit < opponentStyleFitBeforeMarking);
  assert.match(opponentView.events.at(-1).text, /阵型改为0-0-11，比赛思路调整为全力进攻，改打高位压迫/);
  assert.match(opponentView.events.at(-1).text, new RegExp(`重点盯防${markingTarget.name}`));
  assert.equal(opponentView.events.at(-1).tactic, "allOutAttack");
  assert.equal(opponentView.events.at(-1).style, "highPress");
  resumeVersusMatch(match, 0, 50_000);
  advanceVersusMatch(match, 61_000);
  assert.ok(match.minute > frozenMinute);
  assert.throws(() => requestTacticalPause(match, 0, 61_000), /已经使用/);
});

test("中场休息固定三十秒且双方都能提交临场调整", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "halftime-both" });
  advanceVersusMatch(match, REGULAR_DURATION_MS / 2);
  assert.equal(match.minute, 45);
  assert.equal(match.pause.kind, "halftime");
  updatePausedTactics(match, 0, { positions:match.teams[0].positions, tactic:"positive", style:"wingPlay", attackFocus:"left", defenseFocus:"center" });
  updatePausedTactics(match, 1, { positions:match.teams[1].positions, tactic:"defensive", style:"roughPlay", attackFocus:"right", defenseFocus:"left" });
  assert.equal(match.teams[0].adjustmentBoostUntilMinute, 0);
  assert.equal(match.teams[1].adjustmentBoostUntilMinute, 0);
  resumeVersusMatch(match, 0, REGULAR_DURATION_MS / 2 + 2_000);
  assert.deepEqual(match.pause.submitted, [true, false]);
  resumeVersusMatch(match, 1, REGULAR_DURATION_MS / 2 + 3_000);
  assert.equal(match.pause, null);
  assert.match(match.events.at(-1).text, /提前开始/);
  advanceVersusMatch(match, REGULAR_DURATION_MS / 2 + 6_000);
  assert.ok(match.minute > 45);
  assert.equal(match.teams[0].attackFocus, "left");
  assert.equal(match.teams[1].style, "roughPlay");
});

test("裁判尺度会公开展示，黑哨事件保证红牌与点球", () => {
  assert.equal(drawVersusReferee(() => 0.1).key, "lenient");
  assert.equal(drawVersusReferee(() => 0.5).key, "standard");
  assert.equal(drawVersusReferee(() => 0.9).key, "strict");
  const favored = matchSeat("阿根廷较多", 0, "balanced", "possession");
  const punished = matchSeat("阿根廷较少", 12, "defensive", "roughPlay");
  favored.players = favored.players.map((player, index) => ({ ...player, nationality: index < 2 ? "Argentina" : null }));
  punished.players = punished.players.map((player) => ({ ...player, nationality: null }));
  const match = createVersusMatch([favored, punished], { now: 0, seed: "black-whistle", weather: "sunny", referee: "strict" });
  match.blackWhistleMinute = 1;
  advanceVersusMatch(match, 2_000);
  const view = publicMatch(match, 2_000, 0, true);
  assert.equal(view.referee.key, "strict");
  assert.equal(view.blackWhistle, true);
  assert.ok(match.events.some((entry) => entry.type === "blackWhistle"));
  assert.ok(match.events.some((entry) => entry.type === "red" && entry.blackWhistle));
  assert.ok(match.events.some((entry) => entry.type === "penaltyAwarded" && entry.blackWhistle));
  assert.ok(match.teams[1].stats.redCards >= 1);
});

test("黄油手、乌龙球与超级世界波遵循低概率和能力体能权重", () => {
  assert.equal(butterFingersProbability({ state:{ fitness:80 } }), 0);
  assert.ok(butterFingersProbability({ state:{ fitness:45 } }) > butterFingersProbability({ state:{ fitness:65 } }));
  assert.equal(superWorldieProbability({ attributes:{ longShots:99 } }, "cross"), 0);
  assert.ok(superWorldieProbability({ attributes:{ longShots:99 } }, "longShot") > superWorldieProbability({ attributes:{ longShots:72 } }, "longShot"));
  const stable = { state:{ fitness:95 }, attributes:{ composure:90 } };
  const exhausted = { state:{ fitness:40 }, attributes:{ composure:35 } };
  assert.ok(ownGoalCandidateWeight(exhausted) > ownGoalCandidateWeight(stable) * 5);

  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now:0, seed:"forced-own-goal", weather:"sunny" });
  match.ownGoalMinute = 1;
  advanceVersusMatch(match, 2_000);
  const ownGoal = match.events.find((entry) => entry.type === "ownGoal");
  assert.ok(ownGoal);
  assert.match(ownGoal.text, /乌龙球/);
  assert.equal(match.teams[0].score + match.teams[1].score >= 1, true);
  assert.ok(match.teams.flatMap((team) => team.players).some((player) => Number(player.matchStats.ownGoals ?? 0) === 1));
});

test("雷暴对战必定至少造成一名球员伤退且不会自动递补", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "storm-guarantee", weather: "storm" });
  advanceVersusMatch(match, REGULAR_DURATION_MS);
  const lightning = match.events.filter((entry) => entry.type === "lightning");
  assert.equal(lightning.length, 1);
  assert.ok(match.teams.reduce((sum, team) => sum + team.players.filter((player) => player.active).length, 0) <= 21);
  assert.ok(match.events.every((entry) => entry.type !== "substitution"));
});

test("详细播报记录对抗双方、属性解释并持续更新评分", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "commentary" });
  advanceVersusMatch(match, 60_000);
  const detailed = match.events.find((entry) => entry.actorId && entry.opponentId && entry.detail);
  assert.ok(detailed);
  const chained = match.events.filter((entry) => entry.chainId);
  assert.ok(chained.length >= 2);
  assert.ok(new Set(chained.map((entry) => entry.chainId)).size < chained.length);
  assert.ok(match.teams.flatMap((team) => team.players).some((player) => player.rating !== 6));
  const view = publicMatch(match, 60_000);
  assert.ok(view.teams.every((team) => team.players.every((player) => Number.isFinite(player.rating) && Number.isFinite(player.fitness))));
});

test("选秀与战术超时会自动补齐阵容并开始比赛", () => {
  let now = 10_000;
  const service = new VersusRoomService({ rng: () => 0.23, now: () => now, accountsPath: null });
  const host = service.create("甲");
  service.join(host.room.code, "乙");
  now += 120_001;
  let room = service.getRoom(host.room.code);
  assert.equal(room.phase, "tactics");
  assert.ok(room.players.every((seat) => seat.selections.length === 11));
  assert.ok(room.players.every((seat) => seat.selections.some((selection) => REAL_PLAYERS.find((player) => player.id === selection.playerId)?.grade === "S")));
  now += 75_001;
  room = service.getRoom(host.room.code);
  assert.equal(room.phase, "match");
  assert.ok(room.match);
});

test("比赛结束后生成双方完整统计、重要事件与球员评分", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "report" });
  advanceVersusMatch(match, REGULAR_DURATION_MS);
  if (!match.finished) advanceVersusMatch(match, REGULAR_DURATION_MS + 30_000);
  if (!match.finished) advanceVersusMatch(match, REGULAR_DURATION_MS + EXTRA_DURATION_MS + PENALTY_KICK_INTERVAL_MS * 30);
  if (!match.finished) advanceVersusMatch(match, match.lastAdvancedAt + PENALTY_KICK_INTERVAL_MS * 30);
  assert.ok(match.finished);
  assert.ok(match.report);
  assert.equal(match.report.teams.length, 2);
  assert.ok(match.report.teams.every((team) => team.players.length === 11));
  assert.ok(match.report.events.length > 20);
  assert.equal(match.report.analysisTimeline[0].minute, 0);
  assert.equal(match.report.analysisTimeline.at(-1).reason.includes("fulltime"), true);
  assert.ok(match.report.analysisTimeline.length >= 7);
  assert.ok(match.report.analysisTimeline.every((snapshot) => snapshot.teams.every((team) =>
    Number.isFinite(team.structureIndex)
    && Number.isFinite(team.positionFit)
    && Number.isFinite(team.tacticalFit)
    && Number.isFinite(team.averageFitness)
    && Number.isFinite(team.averageOverall)
    && Object.keys(team.positions).length === 11
    && team.players.length === 11)));
  assert.ok(match.report.teams.flatMap((team) => team.players).every((player) => player.rating >= 1 && player.rating <= 10));
  const hostView = publicMatch(match, REGULAR_DURATION_MS + 30_000, 0);
  assert.equal(hostView.report.teams[0].tactic, match.report.teams[0].tactic);
  assert.equal(hostView.report.teams[1].tactic, null);
  assert.equal(hostView.report.teams[0].style, match.report.teams[0].style);
  assert.equal(hostView.report.teams[1].style, null);
});

test("点球大战逐球播报且点球不会计入球员进球统计", () => {
  const match = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now: 0, seed: "shootout-detail" });
  match.segment = "extra";
  match.segmentStartedAt = 0;
  match.minute = 120;
  match.lastProcessedMinute = 120;
  match.teams[0].score = 1;
  match.teams[1].score = 1;
  const goalsBefore = match.teams.flatMap((team) => team.players.map((player) => player.matchStats.goals));
  advanceVersusMatch(match, EXTRA_DURATION_MS);
  assert.equal(match.segment, "penalties");
  assert.equal(match.penalties.kicks.length, 0);
  advanceVersusMatch(match, EXTRA_DURATION_MS + PENALTY_KICK_INTERVAL_MS);
  assert.equal(match.penalties.kicks.length, 1);
  assert.equal(match.finished, false);
  advanceVersusMatch(match, EXTRA_DURATION_MS + PENALTY_KICK_INTERVAL_MS * 30);
  assert.equal(match.finished, true);
  assert.ok(match.events.filter((entry) => entry.type === "shootout").length >= match.penalties.kicks.length);
  assert.deepEqual(match.teams.flatMap((team) => team.players.map((player) => player.matchStats.goals)), goalsBefore);
  assert.deepEqual(match.report.score, [1, 1]);
  assert.notDeepEqual(match.report.penalties, [0, 0]);
});

test("双方确认再来一局后保留房间并重新进入选秀", () => {
  let now = 20_000;
  const service = new VersusRoomService({ rng: () => 0.37, now: () => now, accountsPath: null });
  const host = service.create("甲", "REMATCH1");
  const guest = service.join(host.room.code, "乙");
  const internal = service.getRoom(host.room.code);
  internal.players.forEach((seat) => service.autoCompleteDraft(internal, seat));
  service.beginTactics(internal);
  internal.players.forEach((seat) => { seat.ready = true; });
  service.beginMatch(internal, now);
  now += REGULAR_DURATION_MS;
  service.getRoom(host.room.code);
  if (internal.phase !== "report") { now += EXTRA_DURATION_MS; service.getRoom(host.room.code); }
  if (internal.phase !== "report") { now += PENALTY_KICK_INTERVAL_MS * 30; service.getRoom(host.room.code); }
  assert.equal(internal.phase, "report");
  const waiting = service.requestRematch(host.room.code, host.token);
  assert.equal(waiting.phase, "report");
  assert.deepEqual(waiting.rematchReady, [true, false]);
  const restarted = service.requestRematch(host.room.code, guest.token);
  assert.equal(restarted.phase, "draft");
  assert.equal(restarted.code, host.room.code);
  assert.ok(restarted.players.every((seat) => seat.selectionCount === 0));
});

test("锦标赛首回合不进入加时且次回合按总比分决定加时", () => {
  const firstLeg = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now:0, seed:"cup-leg-1", competitionMode:"tournament", legNumber:1, regulationOnly:true });
  firstLeg.halftimeTaken = true;
  firstLeg.lastProcessedMinute = 90;
  firstLeg.teams[0].score = 1;
  firstLeg.teams[1].score = 1;
  advanceVersusMatch(firstLeg, REGULAR_DURATION_MS);
  assert.equal(firstLeg.finished, true);
  assert.equal(firstLeg.segment, "regular");
  assert.equal(firstLeg.report.winnerIndex, null);

  const secondLeg = createVersusMatch([matchSeat("甲", 0), matchSeat("乙", 12)], { now:0, seed:"cup-leg-2", competitionMode:"tournament", legNumber:2, aggregateBaseScore:[1, 0] });
  secondLeg.halftimeTaken = true;
  secondLeg.lastProcessedMinute = 90;
  secondLeg.teams[0].score = 0;
  secondLeg.teams[1].score = 1;
  advanceVersusMatch(secondLeg, REGULAR_DURATION_MS);
  assert.equal(secondLeg.segment, "extra");
  assert.deepEqual(publicMatch(secondLeg, REGULAR_DURATION_MS, 0).aggregateScore, [1, 1]);
  secondLeg.lastProcessedMinute = 120;
  secondLeg.teams[0].score = 1;
  advanceVersusMatch(secondLeg, REGULAR_DURATION_MS + EXTRA_DURATION_MS);
  assert.equal(secondLeg.finished, true);
  assert.deepEqual(secondLeg.report.aggregateScore, [2, 1]);
  assert.equal(secondLeg.report.winnerIndex, 0);
});

test("锦标赛保留首回合阵容并完成5轮传奇保底补强", () => {
  let now = 0;
  const service = new VersusRoomService({ rng:() => 0.23, now:() => now, accountsPath:null });
  const host = service.create("甲", null, null, null, "tournament");
  const guest = service.join(host.room.code, "乙");
  const internal = service.getRoom(host.room.code);
  internal.players.forEach((seat) => service.autoCompleteDraft(internal, seat));
  service.beginTactics(internal, now);
  internal.players.forEach((seat) => { seat.ready = true; });
  service.beginMatch(internal, now);
  assert.equal(internal.match.regulationOnly, true);
  internal.match.halftimeTaken = true;
  internal.match.lastProcessedMinute = 90;
  internal.match.teams[0].score = 1;
  internal.match.teams[1].score = 1;
  now = REGULAR_DURATION_MS;
  service.getRoom(internal.code);
  assert.equal(internal.phase, "report");
  service.requestRematch(internal.code, host.token);
  service.requestRematch(internal.code, guest.token);
  assert.equal(internal.phase, "draft");
  assert.equal(internal.legNumber, 2);
  assert.ok(internal.players.every((seat) => seat.selections.length === 11));
  internal.players.forEach((seat) => service.autoCompleteDraft(internal, seat));
  assert.ok(internal.players.every((seat) => seat.selections.length === 16));
  assert.ok(internal.players.every((seat) => seat.selections.slice(11).some((selection) => REAL_PLAYER_BY_ID[selection.playerId].grade === "S")));
  service.beginTactics(internal, now);
  for (const [index, tokenValue] of [host.token, guest.token].entries()) {
    const seat = internal.players[index];
    service.saveTactics(internal.code, tokenValue, { positions:seat.positions, startingIds:seat.startingIds, tactic:"balanced", style:"possession", attackFocus:"balanced", defenseFocus:"balanced", ready:true });
  }
  assert.equal(internal.phase, "match");
  assert.equal(internal.match.teams[0].players.length, 11);
  assert.deepEqual(internal.match.aggregateBaseScore, [1, 1]);
});

test("authenticated API activity refreshes the account online timestamp", () => {
  let now = 1_000_000;
  const service = new VersusRoomService({ accountsPath:null, now:() => now });
  const created = service.bindAccount(null, null, "Activity Heartbeat");
  const stored = service.accounts.get(created.profile.id.toLowerCase());
  assert.equal(stored.lastSeenAt, now);

  now += 90_000;
  const authenticated = service.account(created.profile.id, created.accountToken);
  assert.equal(authenticated.lastSeenAt, now);
  assert.equal(stored.lastSeenAt, now);
});
