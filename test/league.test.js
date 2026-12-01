import {startLegacyKnockoutCup} from './helpers/legacy-knockout-cup.js';
import { submitAdminGrant } from "../versus/infrastructure/admin-grant.js";
import {addLegacyXPlayer} from "./helpers/legacy-x-player.js";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { s4EnhancementChance, YellowDogsLeagueService } from "../versus/league-service.js";
import { CHINA_PLAYERS, isXPlayer, REAL_PLAYERS } from "../versus/player-pool.js";
import { S4_ECONOMY, S4_PACK_PRICES, S4_PRICING, s4BaseCardReferenceValue, s4EffectiveOverall, s4EnhancementProtectionCost, s4OwnershipReferenceValue } from "../versus/s4-balance.js";
import { advanceVersusMatch } from "../versus/match-engine.js";
import { assignInitialDivisions } from "../versus/league-format.js";
import { compilePrincipleDimensions } from "../versus/public/tactical-principles.js";
import { inferElevenBoardRoles as inferFormationBoardRoles } from "../versus/public/formation-rules.js";
import { inferElevenBoardRoles } from "../versus/rules.js";
import { automaticSubstitutionRank } from "../versus/automatic-substitution.js";
import { buildV2TeamSnapshots } from "../versus/v2/team-snapshot-v2.js";
import { publicYdlLeagueV2Match, advanceYdlLeagueV2Match } from "../versus/v2/ydl-league-engine-adapter.js";
import { CLUB_BADGES, CLUB_BADGE_GRADE_RATES, COUNTRY_BADGES, COUNTRY_BADGE_GRADE_RATES, COSMETIC_BADGES } from "../versus/cosmetic-items.js";

const NOW = Date.parse("2026-07-23T10:01:00+08:00");
const account = (id, nickname) => ({ id, nickname });
const AI_CLUB_NAMES = ["皇家马德里", "巴塞罗那", "拜仁慕尼黑", "尤文图斯", "国际米兰", "阿森纳", "AC米兰", "曼联", "马德里竞技", "曼城", "利物浦", "切尔西", "多特蒙德", "巴黎圣日耳曼", "罗马", "波尔图"];

function join(service, user, teamName = `${user.nickname}-team`) {
  service.beginDraft(user, teamName);
  service.autoDraft(user);
  return service.finishDraft(user);
}

test("new league states use European club AI templates and preserve initialized identities", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  assert.deepEqual(service.state.teams.map((team) => team.name), AI_CLUB_NAMES);
  service.state.teams[1].name = "旧存档AI球队";
  service.restartSeason();
  assert.equal(service.state.teams[1].name, "旧存档AI球队");
});

test("YFFM1 联赛共用球员池包含新增梅老鼠传奇", () => {
  const legends = REAL_PLAYERS.filter((player) => player.grade === "S");
  assert.equal(legends.length, 33);
  assert.ok(["贝利", "齐达内", "贝肯鲍尔", "大罗", "罗纳尔迪尼奥", "马拉多纳", "贝克汉姆", "梅老鼠"].every((name) => legends.some((player) => player.name === name)));
  assert.ok(["内马尔", "儒利奥·塞萨尔", "马尔科·马特拉齐", "盖德·穆勒", "里杰卡尔德", "古利特", "里瓦尔多", "古德温", "迪迪"]
    .every((name) => legends.some((player) => player.name === name)));
});

test("批量建队接管AI且两位玩家的球员全服唯一", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:()=>NOW,rng:()=>.37});
  const first=account("player-a","甲"),second=account("player-b","乙");
  join(service,first,"Team Alpha");join(service,second,"Team Beta");
  const ids=new Set(service.accountTeam(first.id).rosterIds);
  assert.equal(ids.size,22);assert.equal(service.accountTeam(second.id).rosterIds.length,22);
  assert.ok(service.accountTeam(second.id).rosterIds.every(id=>!ids.has(id)));
});

test("mid-season player takeover notifies existing players of the joining round and replaced AI team", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const existing = account("existing-player", "Existing Manager");
  const newcomer = account("mid-season-player", "New Manager");
  join(service, existing, "Existing FC");
  for (let round = 0; round < 4; round += 1) service.simulateNextRound();

  service.beginDraft(newcomer, "Newcomer FC");
  const draft = service.state.drafts[newcomer.id];
  const replacedTeamName = service.state.teams.find((team) => team.id === draft.teamId).name;
  service.autoDraft(newcomer);
  service.finishDraft(newcomer);

  const notice = service.view(existing).inbox.find((message) => message.id.includes(`:${newcomer.id}`));
  assert.equal(notice.type, "notice");
  assert.equal(notice.round, 5);
  assert.match(notice.title, /第5轮/);
  assert.match(notice.body, new RegExp(replacedTeamName));
  assert.match(notice.body, /New Manager/);
  assert.match(notice.body, /Newcomer FC/);
  assert.match(notice.body, /继承该席位此前的战绩和积分/);
  assert.equal(service.view(newcomer).inbox.some((message) => message.id === notice.id), false);
});

test("saved tactical-board positions and next-match conditions are used by simulation", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("tactics-owner", "Tactics Owner");
  join(service, user, "Tactics FC");
  const team = service.accountTeam(user.id);
  const positions = structuredClone(team.positions);
  const movableId = team.preferredStarterIds.find((id) => positions[id].y < 82 && positions[id].y > 24);
  positions[movableId] = { x:33, y:54 };
  service.saveTeam(user, { starterIds:team.preferredStarterIds, positions, tactic:"positive", style:"possession", attackFocus:"left", defenseFocus:"right" });
  const preview = service.nextOpponent(team.id);
  assert.equal(preview.startsAt, service.state.season.nextRoundAt);
  assert.ok(preview.weather?.key);
  assert.ok(preview.referee?.key);
  service.simulateNextRound();
  const match = service.state.matches.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const teamIndex = match.homeId === team.id ? 0 : 1;
  const simulatedPlayer = match.report.teams[teamIndex].players.find((player) => player.id === movableId);
  assert.deepEqual(simulatedPlayer.position, positions[movableId]);
  assert.equal(match.report.weather.key, preview.weather.key);
  assert.equal(match.report.referee.key, preview.referee.key);
});

test("team autosave compact response excludes the full league view", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("compact-team-save", "Compact Save");
  join(service, user, "Compact Save FC");
  const team = service.accountTeam(user.id);
  const result = service.saveTeam(user, {
    starterIds:team.preferredStarterIds,
    positions:team.positions,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    fitnessThreshold:97,
    tacticalPlans:team.tacticalPlans,
    attackFocus:"left",
    defenseFocus:"right",
  }, { compact:true });

  assert.deepEqual(Object.keys(result).sort(), ["serverTime", "team", "updatedAt"]);
  assert.equal(result.team.id, team.id);
  assert.equal(result.team.fitnessThreshold, 97);
  assert.equal(result.team.attackFocus, "left");
  assert.equal(result.team.defenseFocus, "right");
  assert.equal("ownTeam" in result, false);
  assert.equal("playerDirectory" in result, false);
});

test("team autosave validates and preserves V2.1 player duties by tactical phase", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("duty-team-save", "Duty Save");
  join(service, user, "Duty Save FC");
  const team = service.accountTeam(user.id);
  const roles = inferFormationBoardRoles(team.preferredStarterIds.map((id) => ({ id, position:team.positionPresets.position1[id] })), team.formationLinePresets.position1);
  const strikerId = team.preferredStarterIds.find((id) => roles[id] === "ST");
  const midfielderId = team.preferredStarterIds.find((id) => roles[id] === "DM");
  assert.ok(strikerId);
  assert.ok(midfielderId);

  const plans = structuredClone(team.tacticalPlans);
  plans.opening.style = "roughPlay";
  const keeperId = team.preferredStarterIds.find(id => roles[id] === "GK");
  assert.ok(keeperId);
  plans.opening.playerDuties = { [strikerId]:"targetForward", [midfielderId]:"advancedForward", [keeperId]:"ballPlayingGoalkeeper" };
  plans.leading.playerDuties = { [strikerId]:"deepLyingForward", [keeperId]:"sweeperKeeper" };
  service.saveTeam(user, {
    starterIds:team.preferredStarterIds,
    positions:team.positions,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    tacticalPlans:plans,
  }, { compact:true });

  assert.equal(team.tacticalPlans.opening.playerDuties[keeperId], "ballPlayingGoalkeeper");
  assert.equal(team.tacticalPlans.leading.playerDuties[keeperId], "sweeperKeeper");
  assert.equal(team.tacticalPlans.opening.playerDuties[strikerId], "targetForward");
  assert.equal(Object.hasOwn(team.tacticalPlans.opening.playerDuties, midfielderId), false);
  assert.equal(team.tacticalPlans.leading.playerDuties[strikerId], "deepLyingForward");
  assert.equal(Object.hasOwn(team.tacticalPlans.trailing, "playerDuties"), false);
  assert.equal(team.tacticalPlans.opening.style, "roughPlay");
});

test("lineup schemes keep autosaves isolated and support create, rename and switch", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("lineup-schemes", "Scheme Manager");
  const joined = join(service, user, "Scheme FC");
  const team = service.accountTeam(user.id);
  const originalCaptainId = team.captainId;
  assert.equal(joined.ownTeam.activeLineupSchemeId, "lineup-1");
  assert.deepEqual(joined.ownTeam.lineupSchemes.map(({ id, name }) => ({ id, name })), [{ id:"lineup-1", name:"方案 1" }]);
  assert.equal(joined.ownTeam.lineupSchemes[0].competitionScope, "all");
  assert.deepEqual(joined.ownTeam.lineupSchemeAssignments, { league:"lineup-1", cup:"lineup-1", friendly:"lineup-1" });

  const created = service.updateLineupScheme(user, { action:"create", name:"高压阵容" }, { compact:true });
  assert.equal(created.team.activeLineupSchemeId, "lineup-2");
  assert.equal(created.team.lineupSchemes.length, 2);
  const lineupTwoCaptainId = team.preferredStarterIds[2];
  const nonStarterId = team.rosterIds.find((id) => !team.preferredStarterIds.includes(id));
  service.saveTeam(user, {
    lineupSchemeId:"lineup-2",
    starterIds:team.preferredStarterIds,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    attackFocus:"right",
    tacticalPlans:team.tacticalPlans,
    captainId:lineupTwoCaptainId,
    captainStyle:"inspiring",
  });
  service.updateLineupScheme(user, { action:"rename", lineupSchemeId:"lineup-2", name:"右路高压" });
  service.updateLineupScheme(user, { action:"select", lineupSchemeId:"lineup-1" });
  assert.notEqual(team.attackFocus, "right");
  service.updateLineupScheme(user, { action:"assign", lineupSchemeId:"lineup-2", competition:"cup" });
  assert.equal(team.captainId, originalCaptainId);
  assert.equal(team.captainStyle, "calm");
  assert.equal(team.lineupSchemes.find((scheme) => scheme.id === "lineup-2").competitionScope, "cup");
  service.updateLineupScheme(user, { action:"select", lineupSchemeId:"lineup-2" });
  assert.equal(team.lineupSchemes.find((scheme) => scheme.id === team.activeLineupSchemeId).competitionScope, "cup");
  service.updateLineupScheme(user, { action:"select", lineupSchemeId:"lineup-1" });
  assert.equal(team.lineupSchemes.find((scheme) => scheme.id === team.activeLineupSchemeId).competitionScope, undefined);
  assert.equal(team.captainId, originalCaptainId);
  assert.equal(team.captainStyle, "calm");
  const fixture = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const teamIndex = fixture.homeId === team.id ? 0 : 1;
  const leagueMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"league" }).match;
  const cupMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"cup" }).match;
  const friendlyMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"friendly" }).match;
  assert.notEqual(leagueMatch.teams[teamIndex].attackFocus, "right");
  assert.equal(cupMatch.teams[teamIndex].attackFocus, "right");
  assert.notEqual(friendlyMatch.teams[teamIndex].attackFocus, "right");
  assert.equal(team.activeLineupSchemeId, "lineup-1");
  service.updateLineupScheme(user, { action:"assign", lineupSchemeId:"lineup-1", competition:"all" });
  assert.deepEqual(team.lineupSchemeAssignments, { league:"lineup-1", cup:"lineup-1", friendly:"lineup-1" });
  assert.equal(leagueMatch.teams[teamIndex].captainId, leagueMatch.teams[teamIndex].players.some(p=>p.active&&p.id===originalCaptainId)?originalCaptainId:null);
  assert.equal(cupMatch.teams[teamIndex].captainId, lineupTwoCaptainId);
  service.updateLineupScheme(user, { action:"select", lineupSchemeId:"lineup-2" });
  assert.equal(team.attackFocus, "right");
  assert.equal(team.lineupSchemes.find((scheme) => scheme.id === "lineup-2").name, "右路高压");
  assert.throws(() => service.saveTeam(user, {
    lineupSchemeId:"lineup-1",
    starterIds:team.preferredStarterIds,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
  }), /阵容方案已切换/);
  assert.equal(team.captainId, lineupTwoCaptainId);
  assert.equal(team.captainStyle, "inspiring");
  assert.throws(() => service.saveTeam(user, {
    lineupSchemeId:"lineup-2",
    starterIds:team.preferredStarterIds,
    lineupSchemeRevision:team.lineupSchemes.find((scheme) => scheme.id === "lineup-2").revision,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    captainId:nonStarterId,
  }), /队长必须来自当前方案的默认11人首发/);
  service.updateLineupScheme(user, { action:"create", name:"第三方案" });
  assert.throws(() => service.updateLineupScheme(user, { action:"create", name:"第四方案" }), /最多只能保存3套/);
  service.updateLineupScheme(user, { action:"assign", lineupSchemeId:"lineup-2", competition:"cup" });
  service.updateLineupScheme(user, { action:"delete", lineupSchemeId:"lineup-2" });
  assert.equal(team.lineupSchemes.some((scheme) => scheme.id === "lineup-2"), false);
  assert.equal(team.activeLineupSchemeId, "lineup-3");
  assert.deepEqual(team.lineupSchemeAssignments, { league:"lineup-1", cup:"lineup-3", friendly:"lineup-1" });
  service.updateLineupScheme(user, { action:"delete", lineupSchemeId:"lineup-1" });
  assert.deepEqual(team.lineupSchemes.map((scheme) => scheme.id), ["lineup-3"]);
  assert.throws(() => service.updateLineupScheme(user, { action:"delete", lineupSchemeId:"lineup-3" }), /至少需要保留一套有效阵容方案/);

  const unavailableId = team.preferredStarterIds.find((id) => !isXPlayer(id));
  team.playerState[unavailableId].injuryRounds = 1;
  const temporaryLineup = service.selectActualLineup(team, 1).lineup.map((player) => player.id);
  assert.equal(temporaryLineup.includes(unavailableId), false);
  assert.equal(team.lineupSchemes.every((scheme) => scheme.preferredStarterIds.includes(unavailableId)), true);
  team.playerState[unavailableId].injuryRounds = 0;
  service.releasePlayer(user, unavailableId);
  assert.equal(team.lineupSchemes.every((scheme) => scheme.preferredStarterIds.length === 11 && !scheme.preferredStarterIds.includes(unavailableId)), true);
  assert.equal(team.lineupSchemes.every((scheme) => Object.values(scheme.positionPresets).every((positions) => !positions[unavailableId])), true);
});

test("stale tactical saves and stale scheme switches cannot overwrite newer lineup state", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("lineup-concurrency", "Lineup Concurrency");
  join(service, user, "Concurrency FC");
  const team = service.accountTeam(user.id);
  const firstScheme = team.lineupSchemes[0];
  const staleRevision = firstScheme.revision;
  const saveBody = {
    lineupSchemeId:firstScheme.id,
    lineupSchemeRevision:staleRevision,
    starterIds:team.preferredStarterIds,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    tacticalPlans:team.tacticalPlans,
  };

  service.saveTeam(user, { ...structuredClone(saveBody), attackFocus:"left" }, { compact:true });
  assert.equal(firstScheme.revision, staleRevision + 1);
  assert.equal(team.attackFocus, "left");
  assert.throws(() => service.saveTeam(user, { ...structuredClone(saveBody), attackFocus:"right" }, { compact:true }), /其他设备更新/);
  assert.equal(team.attackFocus, "left");

  service.updateLineupScheme(user, { action:"create", name:"第二方案", expectedActiveLineupSchemeId:firstScheme.id }, { compact:true });
  assert.equal(team.activeLineupSchemeId, "lineup-2");
  assert.throws(() => service.updateLineupScheme(user, { action:"select", lineupSchemeId:firstScheme.id, expectedActiveLineupSchemeId:firstScheme.id }, { compact:true }), /其他设备切换/);
  assert.equal(team.activeLineupSchemeId, "lineup-2");
});

test("lineup scheme controls live in the tactical-board side toolbar", () => {
  const appSource = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../versus/public/styles.css", import.meta.url), "utf8");
  assert.match(appSource, /data-lineup-scheme-select/);
  assert.match(appSource, /data-lineup-scheme-rename/);
  assert.match(appSource, /data-lineup-scheme-create/);
  assert.match(appSource, /data-lineup-scheme-delete/);
  const deleteHandler = appSource.slice(appSource.indexOf('document.querySelector("[data-lineup-scheme-delete]")'), appSource.indexOf('document.querySelector("[data-lineup-share-export]")', appSource.indexOf('document.querySelector("[data-lineup-scheme-delete]")')));
  assert.ok(deleteHandler.indexOf("closeLeagueDialog()") < deleteHandler.indexOf('mutateLineupScheme({ action:"delete"'));
  assert.match(appSource, /data-lineup-share-export/);
  assert.match(appSource, /data-lineup-share-import/);
  assert.match(appSource, /class="league-lineup-share-actions"/);
  assert.ok(appSource.includes("data-lineup-share-export>导出</button>"));
  assert.ok(appSource.includes("data-lineup-share-import>导入</button>"));
  assert.match(appSource, /action:"delete"/);
  assert.match(appSource, /function leaguePreviewCompetition\(/);
  assert.match(appSource, /lineupSchemeId:league\.ownTeam\.activeLineupSchemeId,competition/);
  assert.doesNotMatch(appSource, /const previousValue = assignmentValue/);
  assert.match(appSource, /data-lineup-scheme-assignment/);
  assert.match(appSource, /Object.entries\(COMPETITION_LABELS\)/);
  assert.doesNotMatch(appSource, /羁绊已可用/);
  assert.ok(appSource.includes("const bondReady = tacticalBondPanel(bonds, bondPlan, starters)"));
  assert.match(appSource, /data-bond-tooltip=/);
  assert.match(appSource, /class="league-board-side">\$\{bondReady\}\$\{schemeSwitcher\}/);
  assert.doesNotMatch(appSource, /league-lineup-scheme-uses/);
  assert.match(appSource, /flushLeagueTeamAutoSave\(\)/);
  assert.match(appSource, /data-lineup-scheme-select[^]*?addEventListener\("change", async \(event\) => \{\s*event\.stopPropagation\(\)/);
  assert.match(appSource, /data-lineup-scheme-assignment[^]*?addEventListener\("change", async \(event\) => \{\s*event\.stopPropagation\(\)/);
  assert.match(appSource, /function adoptLineupSchemeReceipt\(receipt\) \{\s*clearTimeout\(leagueAutoSaveTimer\);\s*leagueAutoSaveTimer = null;/);
  assert.match(styles, /\.league-board-side\{grid-column:2;grid-row:1/);
  assert.match(styles, /\.league-lineup-scheme-switcher/);
  assert.match(readFileSync(new URL("../versus/public/tactics-interface.css", import.meta.url), "utf8"), /league-competition-bindings/);
  assert.match(styles, /league-position-tabs/);
});

test("lineup share codes export full tactics, overwrite current schemes, and expire after 72 hours", () => {
  let now = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .123456789 });
  const owner = account("lineup-share-owner", "Share Owner");
  join(service, owner, "Share FC");
  const team = service.accountTeam(owner.id);
  const roles = inferFormationBoardRoles(team.preferredStarterIds.map((id) => ({ id, position:team.positionPresets.position2[id] })), team.formationLinePresets.position2);
  const strikerId = team.preferredStarterIds.find((id) => roles[id] === "ST");
  assert.ok(strikerId);
  const sharedPosition = { ...team.positionPresets.position2[strikerId], x:team.positionPresets.position2[strikerId].x + 1 };
  team.positionPresets.position2[strikerId] = sharedPosition;
  team.positionPresetOverrides.position2 = true;
  team.tacticalPlans.leading.playerDuties = { [strikerId]:"deepLyingForward" };
  service.saveTeam(owner, {
    lineupSchemeId:team.activeLineupSchemeId,
    starterIds:team.preferredStarterIds,
    positionPresets:team.positionPresets,
    formationLinePresets:team.formationLinePresets,
    attackFocus:"right",
    defenseFocus:"center",
    tacticalPlans:team.tacticalPlans,
  });

  const exported = service.exportLineupScheme(owner);
  assert.match(exported.code, /^\d{9}$/);
  assert.equal(exported.expiresAt, now + 72 * 60 * 60 * 1000);
  const savedShare = service.state.lineupShares[exported.code];
  assert.deepEqual(savedShare.scheme.positionPresets.position2[strikerId], sharedPosition);
  assert.equal(savedShare.scheme.tacticalPlans.leading.playerDuties[strikerId], "deepLyingForward");

  team.positionPresets.position2[strikerId] = { x:61, y:61 };
  team.tacticalPlans.leading.playerDuties = {};
  team.attackFocus = "left";
  const currentName = team.lineupSchemes[0].name;
  service.importLineupScheme(owner, exported.code, {lineupSchemeRevision:team.lineupSchemes[0].revision});
  assert.equal(team.lineupSchemes[0].name, currentName);
  assert.deepEqual(team.positionPresets.position2[strikerId], sharedPosition);
  assert.equal(team.tacticalPlans.leading.playerDuties[strikerId], "deepLyingForward");
  assert.equal(team.attackFocus, "right");

  const receiver = account("lineup-share-receiver", "Share Receiver");
  join(service, receiver, "Receiver FC");
  const receiverTeam = service.accountTeam(receiver.id);
  const receiverStarterIds = [...receiverTeam.preferredStarterIds];
  const receiverTargetId = receiverTeam.preferredStarterIds[team.preferredStarterIds.indexOf(strikerId)];
  service.importLineupScheme(receiver, exported.code);
  assert.deepEqual(receiverTeam.preferredStarterIds, receiverStarterIds);
  assert.deepEqual(receiverTeam.positionPresets.position2[receiverTargetId], sharedPosition);
  assert.equal(receiverTeam.tacticalPlans.leading.playerDuties[receiverTargetId], "deepLyingForward");

  now = exported.expiresAt;
  assert.throws(() => service.importLineupScheme(owner, exported.code, {lineupSchemeRevision:team.lineupSchemes[0].revision}), /阵容码已过期/);
  assert.equal(service.state.lineupShares[exported.code], undefined);
});

test("fitness red line rotates a fresh same-line substitute and reports the change by inbox", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("rotation-owner", "Rotation Owner");
  join(service, user, "Rotation FC");
  const team = service.accountTeam(user.id);
  const tiredId = team.preferredStarterIds.find((id) => REAL_PLAYERS.find((player) => player.id === id)?.pool === "MID");
  const replacementId = team.rosterIds.find((id) => !team.preferredStarterIds.includes(id) && REAL_PLAYERS.find((player) => player.id === id)?.pool === "MID");
  team.fitnessThreshold = 80;
  team.playerState[tiredId].fitness = 60;
  team.playerState[replacementId].fitness = 100;
  team.positionPresets.position2[tiredId] = { x:31, y:48 };
  team.positionPresets.position3[tiredId] = { x:69, y:34 };
  team.positionPresetOverrides = {position2:true,position3:true};
  team.tacticalPlans.leading.positionPreset = "position2";
  team.tacticalPlans.trailing.positionPreset = "position3";
  const assignedScheme = team.lineupSchemes.find(scheme=>scheme.id===team.lineupSchemeAssignments.league);
  assignedScheme.positionPresets = structuredClone(team.positionPresets);
  assignedScheme.positionPresetOverrides = structuredClone(team.positionPresetOverrides);
  assignedScheme.tacticalPlans = structuredClone(team.tacticalPlans);
  const fixturePreview = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const created = service.createFixtureMatch(fixturePreview, 1, NOW);
  const previewTeamIndex = fixturePreview.homeId === team.id ? 0 : 1;
  const previewOpponentIndex = previewTeamIndex === 0 ? 1 : 0;
  const previewRotation = created.match.leagueAutoRotations[previewTeamIndex].find((entry) => entry.outId === tiredId);
  assert.ok(previewRotation);
  assert.equal(created.match.teams[previewTeamIndex].players.find(player=>player.id===tiredId)?.active,false);
  assert.deepEqual(created.match.teams[previewTeamIndex].positionPresets.position2[previewRotation.inId], { x:31, y:48 });
  assert.deepEqual(created.match.teams[previewTeamIndex].positionPresets.position3[previewRotation.inId], { x:69, y:34 });
  created.match.teams[previewTeamIndex].score = 2;
  created.match.teams[previewOpponentIndex].score = 0;
  advanceYdlLeagueV2Match(created.match, NOW + 3000);
  assert.deepEqual(created.match.teams[previewTeamIndex].positions[previewRotation.inId], { x:31, y:48 });
  assert.deepEqual(created.match.teams[previewTeamIndex].players.find((player) => player.id === previewRotation.inId).boardPosition, { x:31, y:48 });
  service.simulateNextRound();
  const match = service.state.matches.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const teamIndex = match.homeId === team.id ? 0 : 1;
  // An unused substitute is available in the match but omitted from appearance statistics.
  assert.equal(match.report.teams[teamIndex].players.some((player) => player.id === tiredId), false);
  const rotationMail = service.inbox(team).find(message => message.type === "matchweek" && message.matchId === match.id);
  assert.ok(rotationMail);
  const rotation = rotationMail.payload.autoRotations.find((entry) => entry.outId === tiredId);
  assert.ok(rotation);
  const replacement = match.report.teams[teamIndex].players.find((player) => player.id === rotation.inId);
  assert.ok(replacement);
  assert.ok(["AM", "DM", "LM", "RM"].includes(replacement.assignedRole));
  assert.equal(team.preferredStarterIds.includes(tiredId), true);
});

test("fitness rotation inherits the outgoing tactical duty in every match plan", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("rotation-duty-owner", "Rotation Duty Owner");
  join(service, user, "Rotation Duty FC");
  const team = service.accountTeam(user.id);
  const roles = inferElevenBoardRoles(team.preferredStarterIds.map((id) => ({ id, position:team.positions[id] })));
  const outgoingId = team.preferredStarterIds.find((id) => roles[id] === "DM");
  const incomingId = team.rosterIds.find((id) => !team.preferredStarterIds.includes(id)
    && automaticSubstitutionRank("DM", REAL_PLAYERS.find((player) => player.id === id)) > 0);
  assert.ok(outgoingId);
  assert.ok(incomingId);
  team.fitnessThreshold = 80;
  team.rosterIds.forEach((id) => {
    team.playerState[id] = { ...team.playerState[id], fitness:team.preferredStarterIds.includes(id) ? 100 : 45, suspension:0, cupSuspension:0, injuryRounds:0 };
  });
  team.playerState[outgoingId].fitness = 60;
  team.playerState[incomingId].fitness = 100;
  ["opening", "leading", "trailing"].forEach((state) => {
    team.tacticalPlans[state].playerDuties = { [outgoingId]:"ballWinningMidfielder" };
  });
  team.lineupSchemes[0].tacticalPlans = structuredClone(team.tacticalPlans);

  const fixture = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const created = service.createFixtureMatch(fixture, 1, NOW);
  const teamIndex = fixture.homeId === team.id ? 0 : 1;
  const rotation = created.match.leagueAutoRotations[teamIndex].find((entry) => entry.outId === outgoingId);
  assert.equal(rotation?.inId, incomingId);
  ["opening", "leading", "trailing"].forEach((state) => {
    assert.equal(created.match.teams[teamIndex].tacticalPlans[state]?.playerDuties?.[incomingId], "ballWinningMidfielder");
    assert.equal(created.match.teams[teamIndex].tacticalPlans[state]?.playerDuties?.[outgoingId], undefined);
  });
});

test("fitness red line prefers enhanced effective overall within the same role-fit tier", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("enhanced-rotation-owner", "Enhanced Rotation Owner");
  join(service, user, "Enhanced Rotation FC");
  const team = service.accountTeam(user.id);
  const assignedRoles = inferElevenBoardRoles(team.preferredStarterIds.map((id) => ({ id, position:team.positions[id] })));
  const benchPlayers = team.rosterIds
    .filter((id) => !team.preferredStarterIds.includes(id))
    .map((id) => REAL_PLAYERS.find((player) => player.id === id))
    .filter((player) => player && service.representativeCard(user.id, player.id));
  let scenario = null;
  for (const starterId of team.preferredStarterIds) {
    const targetRole = assignedRoles[starterId] ?? REAL_PLAYERS.find((player) => player.id === starterId)?.role;
    for (const first of benchPlayers) {
      for (const second of benchPlayers) {
        if (first.id === second.id) continue;
        const rank = automaticSubstitutionRank(targetRole, first);
        if (rank <= 0 || automaticSubstitutionRank(targetRole, second) !== rank) continue;
        const lower = first.overall < second.overall ? first : second;
        const higher = lower === first ? second : first;
        if (higher.overall - lower.overall < 13) {
          scenario = { starterId, lower, higher };
          break;
        }
      }
      if (scenario) break;
    }
    if (scenario) break;
  }
  assert.ok(scenario);
  team.fitnessThreshold = 80;
  team.preferredStarterIds.forEach((id) => { team.playerState[id].fitness = 100; });
  team.rosterIds.filter((id) => !team.preferredStarterIds.includes(id)).forEach((id) => { team.playerState[id].fitness = 40; });
  team.playerState[scenario.starterId].fitness = 60;
  team.playerState[scenario.lower.id].fitness = 100;
  team.playerState[scenario.higher.id].fitness = 100;
  service.representativeCard(user.id, scenario.lower.id).upgradeLevel = 8;
  service.representativeCard(user.id, scenario.higher.id).upgradeLevel = 0;
  assert.ok(s4EffectiveOverall(scenario.lower, 8) > s4EffectiveOverall(scenario.higher, 0));

  const selection = service.selectActualLineup(team, 1, "league");
  const rotation = selection.rotations.find((entry) => entry.outId === scenario.starterId);
  assert.equal(rotation?.inId, scenario.lower.id);
});

test("fitness red line uses an all-round warrior across lines only after same-line options are exhausted", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("utility-rotation-owner", "Utility Rotation Owner");
  join(service, user, "Utility Rotation FC");
  const team = service.accountTeam(user.id);
  const assignedRoles = inferElevenBoardRoles(team.preferredStarterIds.map((id) => ({ id, position:team.positions[id] })));
  const benchPlayers = team.rosterIds.filter((id) => !team.preferredStarterIds.includes(id)).map((id) => REAL_PLAYERS.find((player) => player.id === id)).filter(Boolean);
  let scenario = null;
  for (const starterId of team.preferredStarterIds) {
    const targetRole = assignedRoles[starterId] ?? REAL_PLAYERS.find((player) => player.id === starterId)?.role;
    if (targetRole === "GK") continue;
    const sameLine = benchPlayers.find((player) => automaticSubstitutionRank(targetRole, player) === 1);
    const utility = benchPlayers.find((player) => player.role !== "GK" && automaticSubstitutionRank(targetRole, player) === 0);
    if (sameLine && utility) { scenario = { starterId, targetRole, sameLine, utility }; break; }
  }
  assert.ok(scenario);
  team.fitnessThreshold = 80;
  team.preferredStarterIds.forEach((id) => { team.playerState[id].fitness = 100; });
  team.rosterIds.filter((id) => !team.preferredStarterIds.includes(id)).forEach((id) => { team.playerState[id].fitness = 40; });
  team.playerState[scenario.starterId].fitness = 60;
  team.playerState[scenario.sameLine.id].fitness = 100;
  team.playerState[scenario.utility.id].fitness = 100;
  service.representativeCard(user.id, scenario.utility.id).traitIds = ["utility-player"];

  const preferred = service.selectActualLineup(team, 1, "league").rotations.find((entry) => entry.outId === scenario.starterId);
  assert.equal(preferred?.inId, scenario.sameLine.id);
  team.playerState[scenario.sameLine.id].fitness = 40;
  const fallback = service.selectActualLineup(team, 1, "league").rotations.find((entry) => entry.outId === scenario.starterId);
  assert.equal(fallback?.inId, scenario.utility.id);
});

test("league match switches opening, leading and trailing tactical plans with the score", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("situational-tactics", "Situational Manager");
  join(service, user, "Situational FC");
  const team = service.accountTeam(user.id);
  const positionPresets = {
    position1:structuredClone(team.positions),
    position2:structuredClone(team.positions),
    position3:structuredClone(team.positions),
  };
  const formationLinePresets = {
    position1:{ attack:20, midfield:44, defense:68, goalkeeper:90 },
    position2:{ attack:16, midfield:38, defense:60, goalkeeper:88 },
    position3:{ attack:24, midfield:48, defense:72, goalkeeper:92 },
  };
  const movableId = team.preferredStarterIds.find((id) => REAL_PLAYERS.find((player) => player.id === id)?.pool === "MID");
  positionPresets.position2[movableId] = { x:28, y:48 };
  positionPresets.position3[movableId] = { x:72, y:34 };
  const goalkeeperId = team.preferredStarterIds.find((id) => REAL_PLAYERS.find((player) => player.id === id)?.role === "GK");
  const outfieldIds = team.preferredStarterIds.filter((id) => id !== goalkeeperId);
  outfieldIds.forEach((id, index) => {
    positionPresets.position2[id] = { x:15 + index * 7, y:index < 6 ? 70 : 45 };
    positionPresets.position3[id] = { x:15 + index * 7, y:20 };
  });
  service.saveTeam(user, {
    starterIds:team.preferredStarterIds,
    positions:positionPresets.position1,
    positionPresets,
    formationLinePresets,
    positionPresetOverrides:{position2:true, position3:true},
    fitnessThreshold:65,
    tacticalPlans:{
      opening:{ tactic:"balanced", style:"possession", positionPreset:"position3", inPossession:"shortPassing", outOfPossession:"highPress", inPossessionDetails:{ tempo:"balanced", directness:"balanced", attackDirection:"leftHalf", chanceCreation:"balanced", longShots:"increase", crossing:"balanced" }, outOfPossessionDetails:{ pressing:"standard", defensiveWidth:"balanced", compactness:"balanced", defenseDirection:"center", marking:"mixed", lineStrategy:"hold" }, tacticalDimensions:{ tempo:41, pressing:52 } },
      leading:{ tactic:"parkBus", style:"lowBlock", positionPreset:"position1", triggerGoalDifference:3, inPossession:"longBall", outOfPossession:"lowBlock", tacticalDimensions:{ defensiveLine:18, compactness:84 } },
      trailing:{ tactic:"allOutAttack", style:"highPress", positionPreset:"position2", triggerGoalDifference:4, inPossession:"vertical", outOfPossession:"manMark", tacticalDimensions:{ tempo:91, pressing:96 } },
    },
    attackFocus:"balanced",
    defenseFocus:"balanced",
  });
  const saved = service.view(user).ownTeam;
  assert.partialDeepStrictEqual(saved.tacticalPlans, {
    opening:{ tactic:"balanced", style:"possession", positionPreset:"position1", inPossession:"shortPassing", outOfPossession:"highPress", inPossessionDetails:{ attackDirection:"leftHalf", chanceCreation:"balanced", longShots:"increase", crossing:"balanced" }, outOfPossessionDetails:{ defensiveWidth:"balanced", defenseDirection:"center", marking:"mixed", lineStrategy:"hold" }, tacticalDimensions:{ tempo:41, pressing:52 } },
    leading:{ tactic:"parkBus", style:"lowBlock", positionPreset:"position2", triggerGoalDifference:3, inPossession:"longBall", outOfPossession:"lowBlock", tacticalDimensions:{ defensiveLine:18, compactness:84 } },
    trailing:{ tactic:"allOutAttack", style:"highPress", positionPreset:"position3", triggerGoalDifference:4, inPossession:"vertical", outOfPossession:"manMark", tacticalDimensions:{ tempo:91, pressing:96 } },
  });
  assert.deepEqual(saved.positionPresets, positionPresets);
  assert.deepEqual(saved.formationLinePresets, formationLinePresets);
  const fixture = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const createdV2 = service.createFixtureMatch(fixture, 1, NOW, { matchEngine:"v2" });
  const ownV2Index = fixture.homeId === team.id ? 0 : 1;
  assert.deepEqual(createdV2.match.teams[ownV2Index].formationLines, formationLinePresets.position1);
  assert.equal(createdV2.match.teams[ownV2Index].inPossession, "shortPassing");
  assert.equal(createdV2.match.teams[ownV2Index].outOfPossession, "highPress");
  assert.equal(createdV2.match.teams[ownV2Index].inPossessionDetails.attackDirection, "leftHalf");
  assert.equal(createdV2.match.teams[ownV2Index].outOfPossessionDetails.defenseDirection, "center");
  assert.equal(saved.tacticalPlans.opening.tacticalModelVersion, "principles-1");
  assert.deepEqual(createdV2.match.teams[ownV2Index].tacticalDimensions, compilePrincipleDimensions(saved.tacticalPlans.opening));
  const created = service.createFixtureMatch(fixture, 1, NOW, { matchEngine:"v1" });
  const ownIndex = fixture.homeId === team.id ? 0 : 1;
  const opponentIndex = ownIndex === 0 ? 1 : 0;
  created.match.teams[ownIndex].score = 20;
  created.match.teams[opponentIndex].score = 0;
  advanceVersusMatch(created.match, NOW + 3000);
  assert.equal(created.match.teams[ownIndex].tactic, "parkBus");
  assert.equal(created.match.teams[ownIndex].style, "lowBlock");
  assert.deepEqual(created.match.teams[ownIndex].positions[movableId], positionPresets.position2[movableId]);
  assert.deepEqual(created.match.teams[ownIndex].players.find((player) => player.id === movableId).boardPosition, positionPresets.position2[movableId]);
  assert.ok(created.match.teams[ownIndex].bonds.some((bond) => bond.id === "structure:steel-defense"));
  created.match.teams[ownIndex].score = 0;
  created.match.teams[opponentIndex].score = 20;
  advanceVersusMatch(created.match, NOW + 6000);
  assert.equal(created.match.teams[ownIndex].tactic, "allOutAttack");
  assert.equal(created.match.teams[ownIndex].style, "highPress");
  assert.ok(created.match.teams[ownIndex].bonds.some((bond) => bond.id === "structure:blow-them-up"));
  assert.ok(!created.match.teams[ownIndex].bonds.some((bond) => bond.id === "structure:steel-defense"));
  assert.deepEqual(created.match.teams[ownIndex].positions[movableId], positionPresets.position3[movableId]);
  assert.ok(created.match.events.some((event) => event.type === "tactical" && event.plan === "leading"));
  assert.ok(created.match.events.some((event) => event.type === "tactical" && event.plan === "trailing"));
  const ownSnapshots = created.match.analysisTimeline.map((snapshot) => snapshot.teams[ownIndex]);
  assert.ok(ownSnapshots.some((snapshot) => snapshot.plan === "opening"));
  assert.ok(ownSnapshots.some((snapshot) => snapshot.plan === "leading"));
  assert.ok(ownSnapshots.some((snapshot) => snapshot.plan === "trailing"));
  assert.ok(ownSnapshots.every((snapshot) => snapshot.positions && snapshot.players.length === 11));
});

test("联赛、杯赛与友谊赛默认统一使用V3且预测仍可显式使用V1", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("all-v2-competitions", "All V2 Manager");
  join(service, user, "All V2 FC");
  const team = service.accountTeam(user.id);
  const fixture = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);

  const leagueMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"league" }).match;
  const cupMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"cup", regulationOnly:false }).match;
  const friendlyMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"friendly" }).match;
  assert.equal(leagueMatch.version, 2);
  assert.equal(cupMatch.version, 2);
  assert.equal(friendlyMatch.version, 2);
  assert.equal(leagueMatch.engineVersion, "3.3.0");
  assert.equal(leagueMatch.engineProfile, "v3.3-tactical-execution.1");
  assert.equal(cupMatch.engineProfile, "v3.3-tactical-execution.1");
  assert.equal(leagueMatch.parameters.dynamicShape.mode, "stable");
  assert.equal(cupMatch.parameters.dynamicShape.mode, "stable");
  assert.equal(leagueMatch.dotReplayEnabled, false);
  assert.equal(cupMatch.dotReplayEnabled, false);
  assert.equal(friendlyMatch.engineProfile, "v3.3-tactical-execution.1");
  assert.equal(friendlyMatch.parameters.dynamicShape.mode, "stable");
  assert.equal(friendlyMatch.dotReplayEnabled, false);
  const legacyMatch = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"league", matchEngine:"v2" }).match;
  assert.equal(legacyMatch.engineVersion, "2.1.0");
  assert.equal(legacyMatch.engineProfile, "v2.1-stable-dynamic.2");
  assert.notEqual(service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"league", matchEngine:"v1" }).match.version, 2);
});

test("整轮V2直播按全局小切片轮转且读取直播列表不会推进比赛", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("live-slice-owner", "Live Slice Owner");
  join(service, user, "Live Slice FC");
  const round = service.state.rounds[0];
  const matches = round.fixtures.map((fixture, fixtureIndex) => ({
    code:`SLICE-${fixtureIndex + 1}`,
    fixtureIndex,
    spectators:{},
    match:service.createFixtureMatch(fixture, round.number, NOW, { competitionMode:"league", matchEngine:"v2" }).match,
  }));
  service.state.liveRound = { roundNumber:round.number, startedAt:NOW, matches, newUnavailable:[] };

  service.advanceLiveSlice(NOW + 60_000);
  assert.equal(matches.reduce((sum, live) => sum + live.match.nextChainIndex, 0), 1);
  const beforeRead = matches.map((live) => live.match.nextChainIndex);
  assert.equal(service.broadcasts().length, matches.length);
  assert.deepEqual(matches.map((live) => live.match.nextChainIndex), beforeRead);

  for (let index = 1; index < matches.length; index += 1) service.advanceLiveSlice(NOW + 60_000);
  assert.equal(matches.reduce((sum, live) => sum + live.match.nextChainIndex, 0), matches.length);
  assert.deepEqual(matches.map((live) => live.match.nextChainIndex), matches.map(() => 1));

  for (let index = 0; index < matches.length; index += 1) service.advanceLiveSlice(NOW + 60_000);
  assert.equal(matches.reduce((sum, live) => sum + live.match.nextChainIndex, 0), 2 * matches.length);
  assert.deepEqual(matches.map((live) => live.match.nextChainIndex), matches.map(() => 2));
});

test("直播比赛完成后延后结算且不会阻塞当前推进切片", async () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const round = service.state.rounds[0];
  const match = service.createFixtureMatch(round.fixtures[0], round.number, NOW, { competitionMode:"league" }).match;
  match.report = { score:[0, 0], teams:[] };
  const live = { code:"DEFERRED-SETTLEMENT-1", fixtureIndex:0, spectators:{}, match };
  service.state.liveRound = { roundNumber:round.number, startedAt:NOW, matches:[live], newUnavailable:[] };
  let finalized = 0;
  let roundFinished = 0;
  service.finalizeFixture = () => { finalized += 1; };
  service.finishRound = () => { roundFinished += 1; };

  const advanced = service.advanceLiveRound(NOW + 120_000, { maximumMatches:1, maximumChainsPerMatch:1, persist:false });
  assert.equal(advanced, true);
  assert.equal(finalized, 0);
  assert.equal(live.settlementPending, true);

  await service.flushLiveSettlementJobs();
  assert.equal(finalized, 1);
  assert.equal(roundFinished, 1);
  assert.equal(live.completed, true);
});


test("直播切片全局最多推进一个比赛来源且空闲时公平轮转友谊赛与AI训练", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const calls = [];
  let mainDue = true;
  service.state.liveRound = { matches:[] };
  service.advanceLiveRound = () => {
    calls.push("league");
    return mainDue;
  };
  service.advanceLiveFriendlies = () => {
    calls.push("friendly");
    return true;
  };
  service.advanceAiTrainings = () => {
    calls.push("aiTraining");
    return true;
  };

  service.advanceLiveSlice(NOW);
  assert.deepEqual(calls, ["league"]);

  mainDue = false;
  calls.length = 0;
  service.advanceLiveSlice(NOW + 100);
  assert.deepEqual(calls, ["league", "friendly"]);

  calls.length = 0;
  service.advanceLiveSlice(NOW + 200);
  assert.deepEqual(calls, ["league", "aiTraining"]);
});

test("服务重启后从V2直播检查点继续而不重新模拟已完成控球链", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-live-resume-"));
  const statePath = path.join(directory, "league.json");
  try {
    const first = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    const user = account("live-resume-owner", "Live Resume Owner");
    join(first, user, "Live Resume FC");
    const round = first.state.rounds[0];
    const fixtureIndex = 0;
    const match = first.createFixtureMatch(round.fixtures[fixtureIndex], round.number, NOW, { competitionMode:"league" }).match;
    advanceYdlLeagueV2Match(match, NOW + 60_000, { maximumChains:37 });
    assert.equal(match.nextChainIndex,37);
    first.state.liveRound = { roundNumber:round.number, startedAt:NOW, matches:[{ code:"RESUME-1", fixtureIndex, spectators:{}, match }], newUnavailable:[] };
    first.save({ skipDailyBackup:true });

    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    const resumed = reloaded.state.liveRound.matches[0].match;
    assert.equal(resumed.nextChainIndex, 37);
    assert.equal(typeof resumed.rng, "function");
    reloaded.advanceLiveSlice(NOW + 60_000);
    assert.equal(resumed.nextChainIndex, 38);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("live V2 matches persist separate checkpoints without rewriting the full league state", async () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-live-checkpoints-"));
  const statePath = path.join(directory, "league.json");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    const round = service.state.rounds[0];
    const matches = round.fixtures.map((fixture, fixtureIndex) => ({
      code:`CHECKPOINT-${fixtureIndex + 1}`,
      fixtureIndex,
      spectators:{},
      match:service.createFixtureMatch(fixture, round.number, NOW, { competitionMode:"league", matchEngine:"v2" }).match,
    }));
    service.state.liveRound = { roundNumber:round.number, startedAt:NOW, matches, newUnavailable:[] };
    service.save({ skipDailyBackup:true, skipLiveBackupCopy:true, compact:true });
    const mainStateBefore = readFileSync(statePath, "utf8");

    service.advanceLiveSlice(NOW + 60_000);
    service.advanceLiveSlice(NOW + 60_000);
    await service.flushLiveCheckpointIo();

    const checkpointDirectory = `${statePath}.live`;
    const checkpointFiles = readdirSync(checkpointDirectory).filter((name) => name.endsWith(".json")).sort();
    assert.deepEqual(checkpointFiles, ["CHECKPOINT-1.json", "CHECKPOINT-2.json"]);
    assert.equal(readFileSync(statePath, "utf8"), mainStateBefore);
    assert.ok(checkpointFiles.every((name) => statSync(path.join(checkpointDirectory, name)).size < statSync(statePath).size));
    assert.equal(service.persistLiveMatch(matches[0], NOW + 80_000), false);
    assert.equal(service.persistLiveMatch(matches[0], NOW + 90_000), true);
    await service.flushLiveCheckpointIo();

    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW + 60_000, rng:() => .37 });
    assert.deepEqual(reloaded.state.liveRound.matches.map((live) => live.match.nextChainIndex), matches.map((_, index) => Number(index < 2)));
    assert.ok(reloaded.state.liveRound.matches.slice(0, 2).every((live) => typeof live.match.rng === "function"));
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("inbox delivers reports and matchweeks while nearby same-line starters build small chemistry", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("inbox-chemistry", "Inbox Chemistry");
  join(service, user, "Chemistry FC");
  const initialView = service.view(user);
  const dailyMessage = initialView.inbox.find((message) => message.type === "daily-report" && message.report);
  assert.ok(dailyMessage);
  assert.equal(initialView.inboxUnreadCount, 1);
  const readView = service.readInbox(user, dailyMessage.id);
  assert.equal(readView.inboxUnreadCount, 0);
  assert.ok(readView.inbox.find((message) => message.id === dailyMessage.id).readAt);
  const compactRead = service.readInbox(user, dailyMessage.id, { compact:true });
  assert.deepEqual(Object.keys(compactRead).sort(), ["inboxUnreadCount", "messageId", "readAt", "serverTime", "updatedAt"]);
  assert.equal(compactRead.messageId, dailyMessage.id);
  assert.equal(compactRead.inboxUnreadCount, 0);
  const deletedView = service.deleteInbox(user, dailyMessage.id);
  assert.equal(deletedView.inbox.some((message) => message.id === dailyMessage.id), false);
  service.updateDailyReports();
  assert.equal(service.view(user).inbox.some((message) => message.id === dailyMessage.id), false);
  for (let round = 0; round < 5; round += 1) service.simulateNextRound();
  let view = service.view(user);
  assert.equal(view.inbox.filter((message) => message.type === "matchweek").length, 5);
  assert.equal(view.inbox.some((message) => message.type === "matchweek" && message.payload.rewards?.some(reward => reward.amount > 0)), true);
  assert.equal(view.inboxUnreadCount, view.inbox.length);
  const matchweekId = view.inbox.find((message) => message.type === "matchweek").id;
  const unreadBefore = view.inboxUnreadCount;
  view = service.readInbox(user, matchweekId);
  assert.equal(view.inboxUnreadCount, unreadBefore - 1);
  assert.ok(view.inbox.find((message) => message.id === matchweekId).readAt);
  view = service.deleteInbox(user, matchweekId);
  assert.equal(view.inbox.some((message) => message.id === matchweekId), false);
  assert.equal(view.inboxUnreadCount, unreadBefore - 1);
  assert.ok(view.ownTeam.chemistryLinks.length > 0);
  assert.ok(view.ownTeam.chemistryLinks.every((link) => {
    const [firstId, secondId] = link.playerIds;
    return link.value >= 30 && Math.abs(view.ownTeam.positions[firstId].y - view.ownTeam.positions[secondId].y) <= 12 && link.bonus <= .015;
  }));
  const team = service.accountTeam(user.id);
  const lineup = team.preferredStarterIds.map((id) => REAL_PLAYERS.find((player) => player.id === id));
  const positions = team.positions;
  const adjusted = service.chemistryAdjustedLineup(team, lineup, positions);
  const boosted = adjusted.find((player) => player.leagueChemistryBonus > 0);
  assert.ok(boosted);
  assert.ok(boosted.attributes.passing >= REAL_PLAYERS.find((player) => player.id === boosted.id).attributes.passing);
  assert.ok(boosted.leagueChemistryBonus <= .015);
  const traitCarrierId = team.preferredStarterIds.find((id) => REAL_PLAYERS.find((player) => player.id === id)?.role !== "GK");
  service.representativeCard(user.id, traitCarrierId).traitIds = ["shadow-marker"];
  const traitLinks = service.view(user).ownTeam.chemistryLinks.filter((link) => link.source === "trait");
  assert.ok(traitLinks.length > 0);
  assert.ok(traitLinks.every((link) => link.value === 100 && link.bonus === .015));
});

test("inbox preserves pending actions beyond the ordinary cap and marks a category batch read in one mutation", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const sender = account("inbox-cap-sender", "Inbox Cap Sender");
  const receiver = account("inbox-cap-receiver", "Inbox Cap Receiver");
  join(service, sender, "Inbox Sender FC");
  join(service, receiver, "Inbox Receiver FC");
  const receiverTeam = service.accountTeam(receiver.id);
  service.createFriendlyInvitation(sender, receiverTeam.id);
  const invitation = service.state.friendlyInvitations.at(-1);
  for (let index = 0; index < 125; index += 1) {
    service.pushInbox(receiverTeam, {
      id:`ordinary-cap-test:${index}`,
      type:"notice",
      title:`普通通知 ${index}`,
      createdAt:NOW + index + 1,
    });
  }

  const inbox = service.inbox(receiverTeam);
  const pending = inbox.find((message) => message.payload?.friendlyInvitationId === invitation.id);
  assert.ok(pending);
  assert.equal(service.inboxMessageDeletable(pending), false);
  assert.equal(inbox.filter((message) => message.id.startsWith("ordinary-cap-test:")).length, 120);
  assert.equal(inbox.filter(message => message.type === "daily-report").length, 1);
  assert.equal(inbox.length, 122);

  const messageIds = inbox.filter((message) => message.type === "notice").slice(0, 5).map((message) => message.id);
  const receipt = service.readInboxBatch(receiver, messageIds);
  assert.deepEqual(new Set(receipt.messageIds), new Set(messageIds));
  assert.ok(service.inbox(receiverTeam).filter((message) => messageIds.includes(message.id)).every((message) => message.readAt === receipt.readAt));
  assert.equal(receipt.inboxUnreadCount, inbox.length - messageIds.length);
});

test("team can be renamed and private-pool packs support bulk purchase and direct duplicate cards", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("shop-owner", "Shop Owner");
  join(service, user, "Old Name");
  const renamed = service.renameTeam(user, "New Name");
  assert.equal(renamed.ownTeam.name, "New Name");
  const team = service.accountTeam(user.id);
  const startersBefore = [...team.preferredStarterIds];
  const positionsBefore = structuredClone(team.positions);
  const cardsBefore = service.playerCards(user.id).length;
  const balanceBefore = renamed.wallet.balance;
  assert.equal(S4_PACK_PRICES["private-mixed"], 1000);
  const bought = service.buyS4Packs(user, "private-mixed", 3);
  assert.equal(bought.wallet.balance, balanceBefore - 3000);
  assert.equal(bought.s4Packs.inventory.length, 3);
  const opened = service.openS4Pack(user, bought.s4Packs.inventory[0].id);
  assert.equal(opened.packOpening.mode, "direct");
  assert.equal(opened.s4Packs.inventory.length, 2);
  assert.equal(service.playerCards(user.id).length, cardsBefore + 1);
  assert.equal(service.state.s4Assets.ownerships[opened.packOpening.player.id], user.id);
  assert.deepEqual(team.preferredStarterIds, startersBefore);
  assert.deepEqual(team.positions, positionsBefore);
});

test("历史国家徽章包仍可开启并佩戴，全部装饰已免费解锁", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("badge-owner", "Badge Owner");
  join(service, user, "Badge FC");
  const balanceBefore = service.wallet(user.id).balance;
  const legacyPack = service.grantS4Pack(user.id, "country-badge-pack", 1, { source:"legacy" })[0];
  assert.equal(service.wallet(user.id).balance, balanceBefore);

  const opened = service.openS4Pack(user, legacyPack.id);
  assert.equal(opened.s4Packs.offer.kind, "cosmetic");
  assert.equal(opened.s4Packs.offer.items.length, 3);
  assert.equal(new Set(opened.s4Packs.offer.items.map((item) => item.id)).size, 3);
  const choice = opened.s4Packs.offer.items[0];
  const chosen = service.chooseS4Pack(user, opened.s4Packs.offer.id, choice.id, { compact:true });
  assert.equal(chosen.packOpening.mode, "cosmetic-choice");
  assert.equal(chosen.packOpening.item.id, choice.id);
  assert.equal(chosen.cosmetics.items.find((item) => item.id === choice.id).count, 1);
  assert.equal(chosen.cosmetics.equipped.teamBadge.id, choice.id);
  assert.equal(chosen.ownTeam.equippedBadge.id, choice.id);
  assert.equal(service.view(user).teams.find((team) => team.ownerId === user.id).equippedBadge.id, choice.id);

  const unequipped = service.equipCosmetic(user, "", { compact:true });
  assert.equal(unequipped.teamBadgeDelta, null);
  assert.equal(unequipped.cosmetics.equipped.teamBadge, null);
  assert.equal(service.equipCosmetic(user, "country-badge-china", { compact:true }).teamBadgeDelta.id, "country-badge-china");
  assert.equal(COUNTRY_BADGES.find((item) => item.countryId === "china").grade, "S");
  assert.deepEqual(COUNTRY_BADGE_GRADE_RATES, { S:.05, A:.15, B:.30, C:.50 });
});

test("历史俱乐部徽章包兼容开启，已有佩戴时新徽章只收入收藏", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("dual-badge-owner", "Dual Badge Owner");
  join(service, user, "Dual Badge FC");
  const balanceBefore = service.wallet(user.id).balance;

  const countryPack = service.grantS4Pack(user.id, "country-badge-pack", 1, { source:"legacy" })[0];
  const countryOffer = service.openS4Pack(user, countryPack.id).s4Packs.offer;
  const countryChoice = countryOffer.items[0];
  service.chooseS4Pack(user, countryOffer.id, countryChoice.id, { compact:true });

  const clubPack = service.grantS4Pack(user.id, "club-badge-pack", 1, { source:"legacy" })[0];
  const opened = service.openS4Pack(user, clubPack.id);
  assert.equal(opened.s4Packs.offer.cosmeticType, "club-badge");
  assert.equal(opened.s4Packs.offer.items.length, 3);
  assert.equal(new Set(opened.s4Packs.offer.items.map((item) => item.id)).size, 3);
  assert.ok(opened.s4Packs.offer.items.every((item) => item.slot === "clubBadge"));
  const clubChoice = opened.s4Packs.offer.items[0];
  const chosen = service.chooseS4Pack(user, opened.s4Packs.offer.id, clubChoice.id, { compact:true });

  assert.equal(chosen.wallet.balance, balanceBefore);
  assert.equal(chosen.cosmetics.equipped.teamBadge.id, countryChoice.id);
  assert.equal(chosen.cosmetics.equipped.clubBadge, null);
  assert.equal(chosen.ownTeam.equippedBadge.id, countryChoice.id);
  assert.equal(chosen.ownTeam.equippedClubBadge, null);
  assert.equal(chosen.cosmetics.collection.country.total, 34);
  assert.equal(chosen.cosmetics.collection.club.total, 51);

  const publicEntry = service.view(user).teams.find((team) => team.ownerId === user.id);
  assert.equal(publicEntry.equippedBadge.id, countryChoice.id);
  assert.equal(publicEntry.equippedClubBadge, null);
  const unequipped = service.equipCosmetic(user, "", "clubBadge", { compact:true });
  assert.equal(unequipped.clubBadgeDelta, null);
  assert.equal(unequipped.teamBadgeDelta.id, countryChoice.id);

  assert.equal(CLUB_BADGES.length, 51);
  assert.deepEqual(Object.fromEntries(["S", "A", "B", "C"].map((grade) => [grade, CLUB_BADGES.filter((item) => item.grade === grade).length])), { S:12, A:12, B:18, C:9 });
  assert.equal(CLUB_BADGES.find((item) => item.clubId === "real-madrid").grade, "S");
  assert.equal(CLUB_BADGES.find((item) => item.clubId === "leeds-united").grade, "B");
  assert.deepEqual(CLUB_BADGE_GRADE_RATES, { S:.05, A:.15, B:.30, C:.50 });
});

test("历史国家与俱乐部徽章包保留连续批量开启兼容", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("cosmetic-batch-owner", "徽章批量玩家");
  join(service, user, "徽章批量队");
  service.wallet(user.id).balance = 100000;

  for (const packType of ["country-badge-pack", "club-badge-pack"]) {
    const packIds = service.grantS4Pack(user.id, packType, 3, { source:"legacy" }).map((item) => item.id);
    let view = service.openS4PacksBatch(user, packIds, { compact:true });
    assert.equal(view.s4Packs.batchOpening.total, 3);
    assert.equal(view.s4Packs.offer.kind, "cosmetic");
    assert.equal(view.s4Packs.offer.batchIndex, 1);
    assert.equal(view.s4Packs.offer.batchTotal, 3);

    for (let index = 1; index <= 3; index += 1) {
      const offer = view.s4Packs.offer;
      view = service.chooseS4Pack(user, offer.id, offer.items[0].id, { compact:true });
      if (index < 3) {
        assert.equal(view.packBatchOpening.mode, "cosmetic-choice");
        assert.equal(view.packBatchOpening.complete, false);
        assert.equal(view.s4Packs.batchOpening.completed, index);
        assert.equal(view.s4Packs.offer.batchIndex, index + 1);
      }
    }

    assert.equal(view.packBatchOpening.mode, "cosmetic-choice");
    assert.equal(view.packBatchOpening.complete, true);
    assert.equal(view.packBatchOpening.results.length, 3);
    assert.ok(view.packBatchOpening.results.every((result) => result.item?.kind === (packType === "club-badge-pack" ? "club-badge" : "country-badge")));
    assert.equal(view.s4Packs.batchOpening, null);
    assert.equal(view.s4Packs.offer, null);
  }

  const finalView = service.view(user);
  assert.equal(finalView.s4Packs.inventory.length, 0);
  assert.equal(finalView.cosmetics.items.length, COSMETIC_BADGES.length);
  assert.equal(Object.values(service.cosmeticInventory(user.id)).reduce((sum, count) => sum + count, 0), 6);
  assert.ok(finalView.cosmetics.equipped.teamBadge);
  assert.equal(finalView.cosmetics.equipped.clubBadge, null);
});

test("国家与俱乐部装饰已免费使用，禁止挂牌和购买旧道具挂牌", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const seller = account("cosmetic-market-seller", "徽章卖家");
  const buyer = account("cosmetic-market-buyer", "徽章买家");
  join(service, seller, "徽章卖方队");
  join(service, buyer, "徽章买方队");
  const badge = COUNTRY_BADGES[0];
  const listing = { id:"legacy-cosmetic-listing", kind:"cosmetic", cosmeticItemId:badge.id, sellerId:seller.id, sellerTeamId:service.accountTeam(seller.id).id, status:"active", price:700 };
  service.state.listings.push(listing);
  const balances = [service.wallet(seller.id).balance, service.wallet(buyer.id).balance];
  assert.throws(() => service.listCosmetic(seller, badge.id, 800), /免费解锁.*不再支持交易/);
  assert.throws(() => service.buyListing(buyer, listing.id), /免费解锁.*不再支持交易/);
  assert.equal(service.view(buyer).listings.some((entry) => entry.kind === "cosmetic"), false);
  assert.deepEqual([service.wallet(seller.id).balance, service.wallet(buyer.id).balance], balances);
});

test("shop mutations return compact payloads without rebuilding the full league view", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("shop-compact", "Shop Compact");
  join(service, user, "Shop Compact FC");

  const fullView = service.view;
  service.view = () => { throw new Error("compact shop mutation must not build the full league view"); };
  const bought = service.buyS4Packs(user, "private-mixed", 1, { compact:true });
  service.view = fullView;

  assert.equal(bought.compact, true);
  assert.equal("ownTeam" in bought, false);
  assert.equal("teams" in bought, false);
  assert.equal("playerDirectory" in bought, false);
  assert.equal("recentMatches" in bought, false);
  assert.equal(bought.shop.catalog.find((pack) => pack.id === "private-mixed").purchasedQuantity, 1);
  assert.equal(bought.s4Packs.inventory.length, 1);
});

test("大名单扩容下架后拒绝购买且不扣款", () => {
  const service = new YellowDogsLeagueService({statePath:null, now:() => NOW, rng:() => .37});
  const user = account("roster-expansion-owner", "Roster Expansion Owner");
  join(service, user);
  const balance = service.wallet(user.id).balance;
  const expansion = service.view(user).shop.rosterExpansion;
  assert.equal(expansion.retired, true);
  assert.equal(expansion.purchaseLimit, 0);
  assert.equal(expansion.remainingQuantity, 0);
  assert.equal(expansion.maximumRosterLimit, 33);
  assert.throws(() => service.buyRosterExpansion(user, 2), /已下架/);
  assert.equal(service.wallet(user.id).balance, balance);
  assert.equal(service.rosterLimit(user.id), 33);
  assert.ok(!service.state.ledger.some(entry => entry.type === "roster-expansion-buy"));
});

test("三选一卡包初始轻量响应不构建未变化的完整球队视图", () => {
  for (const batch of [false, true]) {
    const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
    const user = account(`choice-compact-${batch}`, `Choice Compact ${batch}`);
    join(service, user, `Choice Compact ${batch} FC`);
    service.wallet(user.id).balance = 100000;
    const bought = service.buyS4Packs(user, "legend-random", batch ? 2 : 1);
    const packIds = bought.s4Packs.inventory.map((item) => item.id);

    const ownTeamView = service.ownTeamView;
    service.ownTeamView = () => { throw new Error("choice pack start must not rebuild ownTeam"); };
    const opened = batch
      ? service.openS4PacksBatch(user, packIds, { compact:true })
      : service.openS4Pack(user, packIds[0], { compact:true });
    service.ownTeamView = ownTeamView;

    assert.equal(opened.compact, true);
    assert.equal("ownTeam" in opened, false);
    assert.equal(opened.s4Packs.offer.status, "pending");
    assert.equal(opened.s4Packs.inventory[0].status, "choosing");
    assert.equal(Boolean(opened.s4Packs.batchOpening), batch);
  }
});

test("轻量比赛中心只公开本人赛程、历史与电视台数据", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("live-owner", "Live Owner");
  join(service, user, "Live FC");
  const view = service.liveView(user);
  assert.equal(view.team.name, "Live FC");
  assert.ok(Array.isArray(view.schedule));
  assert.ok(Array.isArray(view.history));
  assert.ok(Array.isArray(view.broadcasts));
  assert.ok(Array.isArray(view.leagueStandings));
  assert.ok(Array.isArray(view.cup.standings));
  assert.equal(view.leagueStandings.find((entry) => entry.id === view.team.id).name, "Live FC");
  assert.equal("roster" in view.team, false);
  assert.equal("wallet" in view, false);
  assert.equal("teams" in view, false);
});

test("比赛预测公开压缩让球和最终赔率并隐藏后台模拟，同时限制本人比赛、重复类别和单项投资上限", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("prediction-owner", "Prediction Owner");
  join(service, user, "Prediction FC");
  service.ensurePredictionMarkets(Infinity);
  const view = service.view(user);
  assert.equal(view.matchPredictions.length, 8);
  assert.ok(view.matchPredictions.every((market) => !("simulation" in market) && !("payoutRates" in market)));
  assert.ok(view.matchPredictions.every((market) => market.options.cards.some((option) => option.id === "0")));
  assert.ok(view.matchPredictions.every((market) => Number.isInteger(market.resultHandicap)));
  assert.ok(view.matchPredictions.every((market) => Math.abs(market.resultHandicap) <= 2));
  assert.ok(view.matchPredictions.every((market) => Object.values(market.options).flat().every((option) => Number.isFinite(option.payoutRate) && option.payoutRate >= 1.02)));
  assert.ok(view.matchPredictions.every((market) => ["主队让球", "客队让球", "零球盘"].includes(market.resultHandicapHint)));
  assert.ok(view.matchPredictions.every((market) => market.closesAt === market.startsAt - 2 * 60 * 1000));
  assert.ok(view.matchPredictions.every((market) => market.options.goals.some((option) => option.label === "6球及以上")));
  assert.ok(view.matchPredictions.every((market) => market.options.cards.some((option) => option.label === "4张及以上")));
  assert.ok(view.matchPredictions.every((market) => !("shotsOnTarget" in market.options)));
  assert.ok(view.matchPredictions.every((market) => market.options.halfFull.length === 9));
  assert.ok(view.matchPredictions.every((market) => market.options.halfFull.some((option) => option.id === "away-home" && option.label === "负胜")));
  const ownMarket = view.matchPredictions.find((market) => [market.homeId, market.awayId].includes(service.accountTeam(user.id).id));
  const eligibleMarket = view.matchPredictions.find((market) => market.eligible);
  assert.ok(ownMarket);
  assert.ok(eligibleMarket);
  const compactView = service.predictionView(user);
  assert.deepEqual(Object.keys(compactView).sort(), ["matchPredictions", "predictionHistory", "predictionLeaderboard", "serverTime", "updatedAt", "wallet"]);
  assert.deepEqual(compactView.predictionHistory, []);
  assert.equal(compactView.matchPredictions.length, view.matchPredictions.length);
  assert.equal("ownTeam" in compactView, false);
  assert.equal("playerDirectory" in compactView, false);
  assert.throws(() => service.placeMatchPrediction(user, ownMarket.id, "result", "home", 100), /不能预测自己球队/);
  assert.equal(eligibleMarket.maxStake, 10000);
  assert.equal(eligibleMarket.maxStakes.goals, 5000);
  assert.equal(eligibleMarket.maxStakes.halfFull, 5000);
  assert.throws(() => service.placeMatchPrediction(user, eligibleMarket.id, "result", "home", 10001), /1至10000/);
  assert.throws(() => service.placeMatchPrediction(user, eligibleMarket.id, "halfFull", "home-home", 5001), /1至5000/);
  assert.throws(() => service.placeMatchPrediction(user, eligibleMarket.id, "goals", "0-3", 5001), /1至5000/);
  const balanceBefore = service.wallet(user.id).balance;
  const placed = service.placeMatchPrediction(user, eligibleMarket.id, "result", "home", 10000);
  assert.equal(placed.wallet.balance, balanceBefore - 10000);
  const compactPlaced = service.predictionView(user);
  assert.equal(compactPlaced.predictionHistory.length, 1);
  assert.equal(compactPlaced.predictionHistory[0].selectionLabel, eligibleMarket.options.result.find((option) => option.id === "home").label);
  const publicBet = placed.matchPredictions.find((market) => market.id === eligibleMarket.id).myBets[0];
  assert.equal(publicBet.amount, 10000);
  assert.equal(publicBet.payoutRate, eligibleMarket.options.result.find((option) => option.id === "home").payoutRate);
  const pendingAdminReport = service.adminPredictionBetsToday();
  const pendingPlayer = pendingAdminReport.players.find((player) => player.accountId === user.id);
  assert.equal(pendingAdminReport.timezone, "Asia/Shanghai");
  assert.equal(pendingPlayer.betCount, 1);
  assert.equal(pendingPlayer.pendingCount, 1);
  assert.equal(pendingPlayer.pendingStake, 10000);
  assert.equal(pendingPlayer.realizedNet, 0);
  assert.equal(pendingPlayer.bets[0].netProfit, null);
  const placedMail = placed.inbox.find((message) => message.id === `prediction-placed:${publicBet.id}`);
  assert.equal(placedMail.title, "比赛预测已受理");
  assert.match(placedMail.summary, /投资10000金币/);
  assert.equal(placedMail.payload.amount, 10000);
  assert.equal(placedMail.payload.payoutRate, publicBet.payoutRate);
  assert.equal(placedMail.payload.potentialPayout, Math.floor(10000 * publicBet.payoutRate));
  assert.throws(() => service.placeMatchPrediction(user, eligibleMarket.id, "result", "away", 100), /只能投资一次/);
  const internalMarket = service.state.matchPredictions.markets[eligibleMarket.id];
  assert.equal(internalMarket.simulation.samples, 24);
  assert.ok(internalMarket.simulation.expected.goals.every(Number.isFinite));
  assert.equal(internalMarket.pricingVersion, 9);
  assert.equal(Object.values(internalMarket.simulation.counts.halfFull).reduce((sum, value) => sum + value, 0), internalMarket.simulation.samples);
  assert.ok(Object.keys(internalMarket.simulation.counts.halfFull).includes("away-home"));
  assert.deepEqual(
    internalMarket.rawPayoutRates.halfFull,
    service.predictionHalfFullPayoutRates(internalMarket.simulation.pricingProbabilities.halfFull),
  );
  assert.deepEqual(internalMarket.payoutRates, service.predictionPublishedPayoutRates(internalMarket.rawPayoutRates, internalMarket.id, internalMarket.resultHandicap));
  assert.ok(service.predictionMarketRtp(internalMarket.payoutRates.result) <= .72);
  assert.ok(Math.abs(Object.values(internalMarket.simulation.pricingProbabilities.halfFull).reduce((sum, probability) => sum + probability, 0) - 1) < .00001);
  assert.deepEqual(
    internalMarket.rawPayoutRates.cards,
    service.predictionCardPayoutRates(internalMarket.simulation.counts.cards, internalMarket.simulation.samples),
  );
  assert.ok(Object.values(internalMarket.payoutRates.cards).every((rate) => rate >= 1.02));
  assert.ok(internalMarket.payoutRates.result.home > 1);
  service.simulateNextRound();
  const settledBet = service.state.matchPredictions.bets.find((bet) => bet.id === publicBet.id);
  assert.ok(["won", "lost"].includes(settledBet.status));
  const settledAdminPlayer = service.adminPredictionBetsToday().players.find((player) => player.accountId === user.id);
  assert.equal(settledAdminPlayer.pendingCount, 0);
  assert.equal(settledAdminPlayer.settledCount, 1);
  assert.equal(settledAdminPlayer.realizedNet, settledBet.payout - settledBet.amount);
  const matchReward = service.state.ledger.filter((entry) => entry.accountId === user.id && ["league-match-reward", "home-ticket-income", "starter-wage"].includes(entry.type)).reduce((sum, entry) => sum + entry.amount, 0);
  const distribution = service.state.matchPredictions.distributions.find((entry) => entry.competition === "league" && entry.roundKey === "R1");
  assert.ok(distribution);
  assert.equal(distribution.stakes, 10000);
  assert.equal(distribution.payouts, settledBet.payout);
  assert.equal(distribution.systemProfit, 10000 - settledBet.payout);
  assert.equal(service.wallet(user.id).balance, balanceBefore - 10000 + settledBet.payout + matchReward + distribution.amountPerPlayer);
  assert.ok(service.state.ledger.some((entry) => entry.type === "match-prediction-stake" && entry.betId === settledBet.id));
  assert.equal(service.state.ledger.some((entry) => entry.type === "match-prediction-payout" && entry.betId === settledBet.id), settledBet.status === "won");
  const resultMail = service.view(user).inbox.find((message) => message.id === `prediction-result:${settledBet.id}`);
  assert.match(resultMail.title, /完成结算/);
  assert.equal(resultMail.payload.payout, settledBet.payout);
  assert.equal(resultMail.payload.netProfit, settledBet.payout - settledBet.amount);
  assert.match(resultMail.body, /实际结果/);
  assert.equal(resultMail.payload.resultHandicap, internalMarket.resultHandicap);
  assert.deepEqual(resultMail.payload.adjustedScore, [resultMail.payload.score[0] + internalMarket.resultHandicap, resultMail.payload.score[1]]);
  assert.equal(resultMail.payload.payout, settledBet.payout);
});

test("红黄牌预测保留V1场间变化并限制隐藏结算倍率", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const lowCardForecast = service.predictionCardPayoutRates({ "0":12, "1":6, "2":3, "3":2, "4+":1 }, 24);
  const highCardForecast = service.predictionCardPayoutRates({ "0":1, "1":2, "2":3, "3":6, "4+":12 }, 24);

  assert.ok(lowCardForecast["0"] < highCardForecast["0"]);
  assert.ok(lowCardForecast["3"] > highCardForecast["3"]);
  assert.ok(lowCardForecast["4+"] > highCardForecast["4+"]);
  assert.deepEqual(
    Object.values(lowCardForecast).map(Number.isFinite),
    [true, true, true, true, true],
  );
  assert.ok(lowCardForecast["4+"] <= 2.7);
  assert.ok(highCardForecast["4+"] >= 2.4);
});

test("半全场按主队视角分别使用45分钟和90分钟常规时间结果", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const comeback = service.predictionHalfFullOutcome({
    score:[2, 1],
    events:[
      { minute:20, type:"goal", teamIndex:1, score:[0, 1] },
      { minute:60, type:"goal", teamIndex:0, score:[1, 1] },
      { minute:88, type:"goal", teamIndex:0, score:[2, 1] },
    ],
  });
  assert.deepEqual(comeback, { halfTimeScore:[0, 1], regulationScore:[2, 1], outcome:"away-home" });
  assert.equal(service.predictionSelectionLabel({}, "halfFull", comeback.outcome), "负胜");
  const extraTimeIgnored = service.predictionHalfFullOutcome({
    score:[2, 1],
    regulationScore:[1, 1],
    events:[
      { minute:12, type:"goal", teamIndex:0, score:[1, 0] },
      { minute:72, type:"goal", teamIndex:1, score:[1, 1] },
      { minute:108, type:"goal", teamIndex:0, score:[2, 1] },
    ],
  });
  assert.deepEqual(extraTimeIgnored, { halfTimeScore:[1, 0], regulationScore:[1, 1], outcome:"home-draw" });
});

test("比赛预测根据模拟比分选择整数让球以平衡胜平负分布", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const scores = [[5, 0], [4, 0], [3, 0], [2, 0], [6, 0], [4, 1], [5, 1], [3, 1]];
  const rawCounts = { home:scores.length, draw:0, away:0 };
  const balanced = service.predictionResultHandicap(scores);
  const spread = (counts) => Math.max(...Object.values(counts)) - Math.min(...Object.values(counts));
  assert.ok(Number.isInteger(balanced.handicap));
  assert.ok(balanced.handicap < 0);
  assert.ok(balanced.handicap >= -2 && balanced.handicap <= 2);
  assert.ok(spread(balanced.counts) < spread(rawCounts));
  assert.equal(Object.values(balanced.counts).reduce((sum, count) => sum + count, 0), scores.length);
});

test("prediction goal bands use the new ranges while preserving legacy market settlement", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  assert.equal(service.predictionGoalBand(3), "0-3");
  assert.equal(service.predictionGoalBand(4), "4-5");
  assert.equal(service.predictionGoalBand(5), "4-5");
  assert.equal(service.predictionGoalBand(6), "6+");
  const legacyMarket = { pricingVersion:8, payoutRates:{ goals:{ "0-5":1.2, "6-10":5, "11+":10 } } };
  assert.equal(service.predictionGoalBandForMarket(5, legacyMarket), "0-5");
  assert.equal(service.predictionGoalBandForMarket(6, legacyMarket), "6-10");
  assert.equal(service.predictionGoalBandForMarket(11, legacyMarket), "11+");
});

test("预测公开赔率对高赔率折扣更深并使用固定混淆", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const low = service.predictionPublishedPayoutRate(2, "market-a", "result", "home");
  const high = service.predictionPublishedPayoutRate(10, "market-a", "result", "away");
  assert.equal(service.predictionPublishedPayoutRate(10, "market-a", "result", "away"), high);
  assert.ok(low / 2 > high / 10);
  // Two distinct seeds can round to the same two-decimal price.
  const prices = Array.from({ length:20 }, (_, index) => service.predictionPublishedPayoutRate(4, `market-${index}`, "result", "home"));
  assert.ok(new Set(prices).size > 1);
});

test("比赛预测在开赛前两分钟由服务端停止投注", () => {
  let now = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const user = account("prediction-deadline-owner", "Prediction Deadline Owner");
  join(service, user, "Prediction Deadline FC");
  service.ensurePredictionMarkets(Infinity);
  const market = service.view(user).matchPredictions.find((entry) => entry.eligible);
  assert.ok(market);
  assert.equal(market.closesAt, market.startsAt - 2 * 60 * 1000);
  now = market.closesAt - 1;
  assert.equal(service.view(user).matchPredictions.find((entry) => entry.id === market.id).eligible, true);
  now = market.closesAt;
  assert.equal(service.view(user).matchPredictions.find((entry) => entry.id === market.id).eligible, false);
  assert.throws(() => service.placeMatchPrediction(user, market.id, "result", "home", 100), /已经截止/);
});

test("比赛预测同时登记下一轮联赛与下一轮杯赛全部比赛并分批完成后台分析", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("prediction-cup-owner", "Prediction Cup Owner");
  join(service, user, "Prediction Cup FC");
  service.startCup();
  const entries = service.nextPredictionFixtures();
  assert.equal(entries.filter((entry) => entry.competition === "league").length, 8);
  assert.equal(entries.filter((entry) => entry.competition === "cup").length, 8);
  service.ensurePredictionMarkets(0);
  const preparing = service.view(user).matchPredictions;
  assert.equal(preparing.length, 16);
  assert.ok(preparing.every((market) => market.status === "preparing"));
  const cupEntry = entries.find((entry) => entry.competition === "cup");
  service.generatePredictionMarket(cupEntry);
  const cupMarket = service.view(user).matchPredictions.find((market) => market.id === cupEntry.id);
  assert.equal(cupMarket.status, "open");
  assert.equal("simulation" in cupMarket, false);
  assert.equal(service.state.matchPredictions.markets[cupEntry.id].simulation.samples, 24);
});

test("比赛预测按轮统计系统收益并将正收益的50%均分给所有玩家且不会重复发放", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("share-first", "Share First");
  const second = account("share-second", "Share Second");
  join(service, first, "Share First FC");
  join(service, second, "Share Second FC");
  const firstBefore = service.wallet(first.id).balance;
  const secondBefore = service.wallet(second.id).balance;
  service.state.matchPredictions.markets["share-market"] = {
    id:"share-market",
    competition:"league",
    roundKey:"R99",
  };
  service.state.matchPredictions.bets.push({
    id:"share-bet",
    marketId:"share-market",
    accountId:first.id,
    amount:4001,
    payout:0,
    status:"lost",
  });

  const distribution = service.distributePredictionProfit("league", "R99", "YFFM1 联赛第99轮");
  assert.equal(distribution.stakes, 4001);
  assert.equal(distribution.payouts, 0);
  assert.equal(distribution.systemProfit, 4001);
  assert.equal(distribution.sharePool, 2000);
  assert.equal(distribution.playerCount, 2);
  assert.equal(distribution.amountPerPlayer, 1000);
  assert.equal(distribution.distributedAmount, 2000);
  assert.equal(service.wallet(first.id).balance, firstBefore + 1000);
  assert.equal(service.wallet(second.id).balance, secondBefore + 1000);
  assert.equal(service.state.ledger.filter((entry) => entry.type === "match-prediction-profit-share" && entry.distributionId === distribution.id).length, 2);
  const leaderboard = service.predictionLeaderboard();
  assert.equal(leaderboard[0].teamName, "Share Second FC");
  assert.equal(leaderboard[0].netProfit, 0);
  assert.equal(leaderboard[0].betCount, 0);
  assert.equal(leaderboard[1].teamName, "Share First FC");
  assert.equal(leaderboard[1].netProfit, -4001);
  for (const player of [first, second]) {
    const mail = service.view(player).inbox.find((message) => message.id === `prediction-profit-share:${distribution.id}:${player.id}`);
    assert.equal(mail.title, "比赛预测系统收益均分已到账");
    assert.equal(mail.payload.amount, 1000);
    assert.equal(mail.payload.playerCount, 2);
  }

  const firstAfter = service.wallet(first.id).balance;
  const repeated = service.distributePredictionProfit("league", "R99", "YFFM1 联赛第99轮");
  assert.equal(repeated.id, distribution.id);
  assert.equal(service.wallet(first.id).balance, firstAfter);
  assert.equal(service.state.matchPredictions.distributions.filter((entry) => entry.id === distribution.id).length, 1);
});

test("signing a legendary player no longer sends a league-wide inbox notice", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("legend-observer", "Observer");
  const second = account("legend-owner", "Legend Owner");
  join(service, first, "Observer FC");
  join(service, second, "Legend FC");
  const secondTeam = service.accountTeam(second.id);
  const legend = REAL_PLAYERS.find((player) => player.grade === "S" && !service.unavailablePlayerIds(second.id).has(player.id) && !secondTeam.rosterIds.includes(player.id));
  assert.ok(legend);
  const fillers = REAL_PLAYERS.filter((player) => player.pool === legend.pool && player.grade !== "S" && !service.unavailablePlayerIds(second.id).has(player.id) && !secondTeam.rosterIds.includes(player.id)).slice(0, 2);
  assert.equal(fillers.length, 2);
  service.state.shopOffers[second.id] = { pool:legend.pool, tierId:"elite", playerIds:[legend.id, ...fillers.map((player) => player.id)], purchasedAt:NOW };
  service.choosePack(second, legend.id);
  assert.equal(service.view(first).inbox.some((message) => message.id.startsWith("legend-signing:")), false);
});

test("legend and public packs use three choices with distinct ownership behavior", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("tier-shop", "Tier Shop");
  join(service, user, "Tier FC");
  service.wallet(user.id).balance = 30000;
  assert.equal(service.view(user).shop.catalog.find((pack) => pack.id === "legend-random").price, 10000);
  assert.equal(service.view(user).shop.catalog.find((pack) => pack.id === "public-random").price, 2200);

  let view = service.buyS4Packs(user, "legend-random", 1);
  view = service.openS4Pack(user, view.s4Packs.inventory[0].id);
  assert.equal(view.s4Packs.offer.players.length, 3);
  assert.equal(view.s4Packs.offer.players.every((player) => player.grade === "S"), true);
  const legendId = view.s4Packs.offer.players[0].id;
  view = service.chooseS4Pack(user, view.s4Packs.offer.id, legendId);
  assert.equal(view.packOpening.ownershipGranted, false);
  assert.notEqual(service.state.s4Assets.ownerships[legendId], user.id);

  view = service.buyS4Packs(user, "public-random", 1);
  view = service.openS4Pack(user, view.s4Packs.inventory[0].id);
  assert.equal(view.s4Packs.offer.players.length, 3);
  assert.equal(view.s4Packs.offer.players.every((player) => player.grade !== "S"), true);
  const publicId = view.s4Packs.offer.players[0].id;
  view = service.chooseS4Pack(user, view.s4Packs.offer.id, publicId);
  assert.equal(view.packOpening.ownershipGranted, true);
  assert.equal(service.state.s4Assets.ownerships[publicId], user.id);
});

test("公开池狂欢礼包已从商店下架但旧背包礼包仍可正常开启", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("carnival-pack-owner", "Carnival Owner");
  join(service, user, "Carnival FC");

  assert.equal(service.view(user).shop.catalog.some((pack) => pack.id === "public-carnival"), false);
  assert.throws(() => service.buyS4Packs(user, "public-carnival", 1), /已下架或不存在/);
  const item = service.grantS4Pack(user.id, "public-carnival", 1, { source:"legacy-test" })[0];
  let view = service.openS4Pack(user, item.id);
  assert.equal(view.s4Packs.offer.players.length, 3);
  const playerId = view.s4Packs.offer.players[0].id;
  view = service.chooseS4Pack(user, view.s4Packs.offer.id, playerId);

  assert.equal(view.packOpening.cardCount, 50);
  assert.equal(service.state.s4Assets.ownerships[playerId], user.id);
  const cards = Object.values(service.state.s4Assets.cards).filter((card) => card.ownerId === user.id && card.playerId === playerId && card.status === "active");
  assert.equal(cards.length, 50);
  assert.ok(cards.every((card) => card.upgradeLevel === 0));
});

test("需要选人的礼包按实际名单上限截断，腾出名额后可继续开启", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("expanded-roster", "Expanded Roster");
  join(service, user, "Expanded FC");
  service.wallet(user.id).balance = 100000;
  let view = service.buyS4Packs(user, "public-random", 12);
  for (let index = 0; index < 10; index += 1) {
    view = service.openS4Pack(user, view.s4Packs.inventory[0].id);
    view = service.chooseS4Pack(user, view.s4Packs.offer.id, view.s4Packs.offer.players[0].id);
  }
  assert.equal(service.view(user).ownTeam.s4Assets.rosterSlotsUsed, 32);
  const finalPackIds = service.view(user).s4Packs.inventory.map((item) => item.id);
  assert.throws(() => service.openS4PacksBatch(user, finalPackIds), /仅剩1个名额.*最多打开1份/);
  assert.equal(service.view(user).s4Packs.offer, null);
  assert.equal(service.view(user).s4Packs.inventory.length, 2);

  view = service.openS4Pack(user, finalPackIds[0]);
  view = service.chooseS4Pack(user, view.s4Packs.offer.id, view.s4Packs.offer.players[0].id);
  assert.equal(service.view(user).ownTeam.s4Assets.rosterSlotsUsed, 33);
  assert.throws(() => service.openS4Pack(user, finalPackIds[1]), /33人名单已满.*礼包不会被消耗/);
  assert.equal(service.view(user).s4Packs.offer, null);
  assert.equal(service.view(user).s4Packs.inventory[0].id, finalPackIds[1]);

  const player = view.ownTeam.roster.find(entry => entry.ownsRights && !service.accountTeam(user.id).preferredStarterIds.includes(entry.id) && entry.grade !== "S");
  service.returnOwnership(user, player.id);
  assert.equal(service.rosterSlotsUsed(user.id), 32);
  view = service.openS4Pack(user, finalPackIds[1]);
  assert.doesNotThrow(() => { view = service.chooseS4Pack(user, view.s4Packs.offer.id, view.s4Packs.offer.players[0].id); });
  assert.equal(view.ownTeam.s4Assets.rosterSlotsUsed, 33);
});

test("admin economy view summarizes S4 bulk purchases and duplicate-card releases", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("economy-admin-owner", "Economy Manager");
  join(service, user, "Economy FC");
  service.wallet(user.id).balance = 20000;
  const bought = service.buyS4Packs(user, "private-mixed", 2);
  const opened = service.openS4Pack(user, bought.s4Packs.inventory[0].id);
  service.releaseCard(user, opened.packOpening.card.id);

  const economy = service.adminView().economy.find((entry) => entry.accountId === user.id);
  assert.ok(economy);
  assert.equal(economy.balance, 20000 - 2000 + economy.releases[0].amount);
  assert.equal(economy.shopPackCounts.find((entry) => entry.tierId === "private-mixed").count, 2);
  assert.equal(economy.releases[0].player.id, opened.packOpening.player.id);
  assert.ok(economy.income > 0);
  assert.equal(economy.expense, 2000);
  assert.ok(economy.ledger.some((entry) => entry.type === "s4-pack-buy" && entry.packType === "private-mixed" && entry.quantity === 2));
});

test("admin season controls preserve human squads and wallets and archive results", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("season-owner", "Season Owner");
  join(service, user, "Season FC");
  const rosterIds = [...service.accountTeam(user.id).rosterIds];
  service.wallet(user.id).balance = 12345;
  service.simulateNextRound();
  const balanceBefore = service.wallet(user.id).balance;
  const restarted = service.restartSeason();
  assert.equal(restarted.season.status, "registration");
  assert.equal(restarted.season.name, "S1");
  assert.equal(restarted.season.currentRound, 0);
  assert.equal(restarted.matches, 0);
  assert.equal(restarted.archives.length, 1);
  assert.deepEqual(service.accountTeam(user.id).rosterIds, rosterIds);
  assert.equal(service.wallet(user.id).balance, balanceBefore);
  assert.throws(() => service.startNewSeason(), /尚未完赛/);
  service.state.season.status = "completed";
  service.state.cup.status = "completed";
  service.settleDailySeason({ manual:true });
  const rewardedBalance = service.wallet(user.id).balance;
  const nextSeason = service.startNewSeason();
  assert.equal(nextSeason.season.name, "S2");
  assert.equal(nextSeason.archives.length, 2);
  assert.deepEqual(service.accountTeam(user.id).rosterIds, rosterIds);
  assert.equal(service.wallet(user.id).balance, rewardedBalance);
});

test("daily reports summarize matches, players, availability, tactics and economy", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("daily-report", "Daily Report");
  join(service, user, "Report FC");
  service.simulateNextRound();
  const view = service.view(user);
  assert.equal(view.report.date, "2026-07-23");
  assert.equal(view.report.today.played, 1);
  assert.equal(view.report.topPlayers.length > 0, true);
  assert.equal(view.report.availability.total, 22);
  assert.ok(view.report.tactics.formation);
  assert.equal(typeof view.report.managerNote, "string");
  assert.equal(view.reportHistory[0].date, "2026-07-23");
});

test("daily backups retain seven days and full reset removes all league ownership and assets", (t) => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-backup-test-"));
  t.after(() => rmSync(directory, { recursive:true, force:true }));
  const statePath = path.join(directory, "league.json");
  const backupDir = path.join(directory, "backups");
  mkdirSync(backupDir, { recursive:true });
  writeFileSync(path.join(backupDir, "2026-07-01.json"), "{}", "utf8");
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath, backupDir, now:() => currentTime, rng:() => .37 });
  const user = account("full-reset", "Full Reset");
  join(service, user, "Reset FC");
  assert.equal(existsSync(path.join(backupDir, "2026-07-23.json")), true);
  assert.equal(existsSync(path.join(backupDir, "2026-07-01.json")), false);
  currentTime = Date.parse("2026-07-24T00:01:00+08:00");
  assert.equal(service.tick(), false);
  assert.equal(existsSync(path.join(backupDir, "2026-07-24.json")), true);
  const seasonIdBeforeDailyReset = service.state.season.id;
  service.state.season.status = "completed";
  service.state.season.currentRound = 14;
  service.state.season.completedAt = currentTime;
  service.state.cup.status = "completed";
  currentTime = Date.parse("2026-07-24T09:52:00+08:00");
  assert.equal(service.tick(), true);
  assert.notEqual(service.state.season.id, seasonIdBeforeDailyReset);
  assert.equal(service.state.dailyAutomation.lastResetDate, "2026-07-24");
  assert.equal(service.state.dailyAutomation.enabled, true);
  service.wallet(user.id).balance = 32100;
  service.fullReset();
  assert.equal(service.state.dailyAutomation.enabled, true);
  assert.equal(service.state.dailyAutomation.activatedAt, currentTime);
  assert.equal(service.state.dailyAutomation.initializedDate, "2026-07-24");
  assert.equal(service.accountTeam(user.id), null);
  assert.equal(service.state.teams.every((team) => !team.ownerId), true);
  assert.deepEqual(service.state.wallets, {});
  assert.deepEqual(service.state.drafts, {});
  assert.deepEqual(service.state.listings, []);
  assert.deepEqual(service.state.matches, []);
  assert.ok(readdirSync(backupDir).some((name) => name.startsWith("before-full-reset-")));
  const reloaded = new YellowDogsLeagueService({ statePath, backupDir, now:() => currentTime, rng:() => .37 });
  assert.equal(reloaded.state.dailyAutomation.enabled, true);
  assert.equal(reloaded.state.dailyAutomation.activatedAt, currentTime);
});

test("fresh season increments the season while clearing all YDL assets for a new draft", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("fresh-season", "Fresh Season");
  join(service, user, "Fresh FC");
  service.state.season.name = "S2";
  service.wallet(user.id).balance = 32100;
  service.startFreshSeason();
  assert.equal(service.state.season.name, "S3");
  assert.equal(service.state.season.status, "registration");
  assert.equal(service.state.season.nextRoundAt, null);
  assert.equal(service.accountTeam(user.id), null);
  assert.deepEqual(service.state.wallets, {});
  assert.deepEqual(service.state.drafts, {});
  assert.deepEqual(service.state.listings, []);
  assert.equal(service.state.cup.status, "waiting");
  assert.equal(service.state.season.currentRound, 0);
});

test("fresh-season registration waits for admin before league simulation starts", () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => .37 });
  service.startFreshSeason();
  const user = account("registration-owner", "Registration Owner");
  join(service, user, "Registration FC");
  assert.equal(service.state.teams.filter((team) => team.ownerId).length, 1);
  assert.equal(service.state.teams.filter((team) => !team.ownerId).length, 15);
  assert.deepEqual(service.view(user).schedule.fixtures, []);
  assert.equal(service.tick(), false);
  assert.throws(() => service.simulateNextRound(), /报名选人阶段/);
  currentTime = Date.parse("2026-07-23T11:55:00+08:00");
  service.startLeagueSimulation();
  assert.equal(service.state.season.status, "active");
  assert.equal(service.state.season.nextRoundAt, Date.parse("2026-07-23T12:00:00+08:00"));
  assert.equal(service.state.season.firstRoundAt, Date.parse("2026-07-23T12:00:00+08:00"));
  assert.equal(service.view(user).schedule.fixtures.length, 14);
  assert.throws(() => service.startLeagueSimulation(), /已经开启/);
});

test("cup schedule follows the manually started league timeline", () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => .37 });
  service.startFreshSeason();
  currentTime = Date.parse("2026-07-23T11:55:00+08:00");
  service.startLeagueSimulation();
  service.startCup();
  assert.equal(service.state.season.firstRoundAt, Date.parse("2026-07-23T12:00:00+08:00"));
  assert.equal(service.state.cup.nextRoundAt, Date.parse("2026-07-23T12:15:00+08:00"));
  currentTime = Date.parse("2026-07-23T12:16:00+08:00");
  service.simulatePendingCupEvent();
  assert.equal(service.state.cup.nextRoundAt, Date.parse("2026-07-23T12:45:00+08:00"));
});

test("杯赛赛程展示已排定的回合并在首回合结束后接入次回合", () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({statePath:null, now:() => currentTime, rng:() => .37});
  startLegacyKnockoutCup(service);
  const cup = service.state.cup, team = service.state.teams[0];
  const schedule = () => service.teamSchedule(team.id).filter(fixture => fixture.competition === "cup");
  const [first] = schedule();
  assert.equal(first.stage, "roundOf16");
  assert.equal(first.leg, 1);
  assert.equal(first.startsAt, cup.nextRoundAt);
  const event = cup.events[0];
  for (const fixture of service.cupEventFixtures(event)) Object.assign(fixture, {score:[1,0], status:"complete"});
  currentTime = first.startsAt;
  service.completeCupEvent(event);
  const second = schedule().find(fixture => fixture.leg === 2);
  assert.equal(second.startsAt, cup.nextRoundAt);
  assert.equal(second.startsAt - first.startsAt, 30 * 60_000);
  assert.equal(second.opponentId, first.opponentId);
  assert.notEqual(second.venue, first.venue);
});

test("half-hour schedule interleaves all seven cup events between league rounds", () => {
  const first = Date.parse("2026-11-21T10:00:00+08:00");
  let now = first - 60_000;
  const service = new YellowDogsLeagueService({statePath:null, now:() => now});
  startLegacyKnockoutCup(service);
  const fixtures = service.teamSchedule(service.state.teams[0].id).filter(f => f.competition === "league");
  assert.deepEqual(fixtures.map(f => f.startsAt), Array.from({length:14}, (_, i) => first + i * 30 * 60_000));
  for (let i = 0; i < 7; i++) {
    now = first + (15 + 30 * i) * 60_000;
    assert.equal(service.state.cup.nextRoundAt, now);
    const event = service.state.cup.events.find(e => e.status === "pending");
    for (const fixture of service.cupEventFixtures(event)) Object.assign(fixture, {score:[1,0], status:"complete"});
    service.completeCupEvent(event);
  }
  assert.equal(service.state.cup.status, "completed");
});

test("pending kickoffs and prediction deadlines align when a 20-minute save is loaded", t => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-cadence-"));
  t.after(() => rmSync(directory, {recursive:true, force:true}));
  const at = minute => Date.parse("2026-11-21T10:00:00+08:00") + minute * 60_000;
  const options = {statePath:path.join(directory, "league.json"), backupDir:null, now:() => at(3)};
  const previous = new YellowDogsLeagueService(options);
  previous.startCup();
  previous.state.season.firstRoundAt = previous.state.season.nextRoundAt = at(20);
  previous.state.cup.nextRoundAt = at(30);
  previous.ensurePredictionMarkets(0);
  previous.save();
  const restored = new YellowDogsLeagueService(options);
  assert.equal(restored.state.season.id, previous.state.season.id);
  assert.equal(restored.state.season.firstRoundAt, at(30));
  assert.equal(restored.state.season.nextRoundAt, at(30));
  assert.equal(restored.state.cup.nextRoundAt, at(45));
  restored.ensurePredictionMarkets(0);
  const markets = Object.values(restored.state.matchPredictions.markets);
  assert.ok(markets.length > 0);
  for (const market of markets) {
    assert.equal(market.startsAt, market.competition === "league" ? at(30) : at(45));
    assert.equal(market.closesAt, market.startsAt - 2 * 60_000);
  }
});

test("admin can grant distinct S2 and S3 cup champion badges", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("cup-badge", "Cup Champion");
  join(service, user, "Cup FC");
  service.awardChampionBadge({ accountId:user.id, season:"S2", competition:"cup" });
  service.awardChampionBadge({ accountId:user.id, season:"S3", competition:"cup" });
  const badges = service.accountTeam(user.id).championBadges;
  assert.deepEqual(badges.map((badge) => [badge.competition, badge.season]), [["cup", "S2"], ["cup", "S3"]]);
  assert.throws(() => service.awardChampionBadge({ accountId:user.id, season:"S2", competition:"cup" }));
});

test("双级16队联赛每轮完成8场并逐轮结算榜单和金币", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("player-a", "甲");
  join(service, user, "ydl-team-1");
  const beforeRound = service.view(user);
  service.simulateNextRound();
  const afterRound = service.view(user);
  assert.ok(afterRound.updatedAt > beforeRound.updatedAt);
  assert.equal(afterRound.season.currentRound, 1);
  assert.ok(afterRound.teams.every((team) => team.table.played === 1));
  service.simulateNextRound();
  service.simulateNextRound();
  assert.equal(service.state.matches.length, 24);
  assert.ok(service.state.teams.every((team) => team.table.played === 3));
  assert.equal(service.state.teams.reduce((sum, team) => sum + team.table.points, 0) >= 20, true);
  assert.ok(service.wallet(user.id).balance > 10000);
  assert.ok(service.leaderboards().scorers.length > 0);
  assert.ok(service.leaderboards().assists.length > 0);
});

test("停赛球员缺席下一轮并在赛后恢复可用", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("player-a", "甲");
  join(service, user, "ydl-team-1");
  const team = service.accountTeam(user.id);
  const suspendedId = team.preferredStarterIds[1];
  team.playerState[suspendedId].suspension = 1;
  service.simulateNextRound();
  const ownMatch = service.state.matches.find((match) => match.homeId === team.id || match.awayId === team.id);
  const reportIndex = ownMatch.homeId === team.id ? 0 : 1;
  assert.equal(ownMatch.report.teams[reportIndex].players.some((player) => player.id === suspendedId), false);
  assert.equal(team.playerState[suspendedId].suspension, 0);
});

test("交易需要名单空位并完成球员唯一所有权转移", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const seller = account("seller", "卖方");
  const buyer = account("buyer", "买方");
  join(service, seller, "ydl-team-1");
  join(service, buyer, "ydl-team-2");
  const sellerTeam = service.accountTeam(seller.id);
  const buyerTeam = service.accountTeam(buyer.id);
  const playerId = sellerTeam.rosterIds.find((id) => !sellerTeam.preferredStarterIds.includes(id));
  const previousBuyerCount = buyerTeam.rosterIds.length;
  const sellerStartersBefore = [...sellerTeam.preferredStarterIds];
  const sellerPositionsBefore = structuredClone(sellerTeam.positions);
  service.state.wallets[buyer.id].balance = 50000;
  const publicPlayer = service.view(seller).ownTeam.roster.find((player) => player.id === playerId);
  assert.equal(publicPlayer.minimumPrice, Math.ceil(publicPlayer.referencePrice * S4_PRICING.ownershipListingFloorRate / 100) * 100);
  assert.throws(() => service.listOwnership(seller, playerId, publicPlayer.minimumPrice - 1), /不能低于/);
  const price = publicPlayer.minimumPrice;
  const listingView = service.listOwnership(seller, playerId, price);
  const listing = listingView.listings.find((entry) => entry.kind === "ownership" && entry.playerId === playerId);
  service.buyListing(buyer, listing.id);
  assert.equal(sellerTeam.rosterIds.includes(playerId), false);
  assert.equal(buyerTeam.rosterIds.includes(playerId), true);
  assert.equal(buyerTeam.rosterIds.length, previousBuyerCount + 1);
  assert.deepEqual(sellerTeam.preferredStarterIds, sellerStartersBefore);
  assert.deepEqual(sellerTeam.positions, sellerPositionsBefore);
  assert.equal(service.state.listings.find((entry) => entry.id === listing.id).status, "sold");
});

test("round results, team history and saved match details expose complete public data", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW });
  const user = account("history-owner", "History Owner");
  join(service, user, "Original Club Name");
  service.simulateNextRound();
  const renamed = service.renameTeam(user, "Renamed Club");
  assert.equal(renamed.matchRounds.length, 14);
  assert.equal(renamed.matchRounds[0].matches.length, 8);
  const ownSummary = renamed.matchRounds[0].matches.find((match) => match.homeId === renamed.ownTeam.id || match.awayId === renamed.ownTeam.id);
  assert.ok([ownSummary.homeName, ownSummary.awayName].includes("Renamed Club"));
  assert.equal(ownSummary.hasPlayerTeam, true);
  const futureOwnFixture = renamed.matchRounds[1].matches.find((match) => match.homeId === renamed.ownTeam.id || match.awayId === renamed.ownTeam.id);
  assert.equal(futureOwnFixture.pending, true);
  assert.equal(futureOwnFixture.score, null);
  assert.equal(futureOwnFixture.hasDetails, false);
  const publicTeam = service.teamDetail(user, renamed.ownTeam.id);
  assert.equal(publicTeam.historyTotal, 1);
  assert.equal("history" in publicTeam, false);
  assert.equal(publicTeam.recentHistory.length, 1);
  assert.equal(publicTeam.starters.length, 11);
  assert.ok(publicTeam.starters.every((player) => Number.isInteger(player.upgradeLevel)));
  assert.ok(publicTeam.roster.every((player) => !("attributes" in player) && !("club" in player) && !("nationality" in player)));
  const historyPage = service.teamHistoryPage(user, renamed.ownTeam.id, 0, 8);
  assert.equal(historyPage.total, 1);
  assert.equal(historyPage.history.length, 1);
  assert.equal(historyPage.nextOffset, null);
  assert.equal("tactic" in publicTeam, false);
  assert.equal("style" in publicTeam, false);
  const detail = service.matchDetail(user, ownSummary.id);
  assert.equal(detail.teams.length, 2);
  assert.ok(detail.teams.some((team) => team.name === "Renamed Club"));
  const report = service.state.matches.find(match => match.id === ownSummary.id).report;
  detail.teams.forEach((team, side) => {
    assert.deepEqual(team.players.map(p => p.id).sort(), report.teams[side].players.map(p => p.id).sort());
    assert.ok(new Set(team.players.map(p => p.id)).size >= 11);
  });
  assert.ok(detail.teams.every((team) => team.players.every((player) => Number.isFinite(player.rating) && Number.isFinite(player.overall) && Number.isFinite(player.position.x))));
  assert.ok(detail.teams.every((team) => team.players.every((player) => Number.isInteger(player.upgradeLevel))));
  assert.ok(detail.teams.every((team) => team.players.every((player) => !("legendAbility" in player) && !("signature" in player))));
  assert.ok(renamed.teamLeaderboards.ratings.every((entry) => entry.teamId === renamed.ownTeam.id));
});

test("team leaderboards combine league and cup player statistics", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("combined-stats-owner", "Combined Stats Owner");
  join(service, user, "Combined Stats FC");
  const team = service.accountTeam(user.id);
  const player = service.view(user).ownTeam.roster[0];
  const stat = (key, appearances, goals, assists, saves, yellowCards, redCards, averageRating) => ({
    key,
    playerId:player.id,
    playerName:player.name,
    teamId:team.id,
    teamName:team.name,
    appearances,
    goals,
    assists,
    saves,
    tackles:0,
    interceptions:0,
    clearances:0,
    blocks:0,
    pressuresWon:0,
    penaltiesWon:0,
    yellowCards,
    redCards,
    ratingTotal:appearances * averageRating,
  });
  service.state.season.currentRound = 4;
  service.state.playerStats = { league:stat("league", 4, 2, 1, 3, 1, 0, 7) };
  service.state.cup.playerStats = { cup:stat("cup", 2, 3, 4, 5, 2, 1, 8) };

  const view = service.view(user);
  const scorer = view.teamLeaderboards.scorers.find((entry) => entry.playerId === player.id);
  assert.deepEqual({ appearances:scorer.appearances, goals:scorer.goals, assists:scorer.assists, saves:scorer.saves }, { appearances:6, goals:5, assists:5, saves:8 });
  assert.equal(view.teamLeaderboards.ratings.find((entry) => entry.playerId === player.id).averageRating, 7.33);
  const discipline = view.teamLeaderboards.cards.find((entry) => entry.playerId === player.id);
  assert.deepEqual({ yellowCards:discipline.yellowCards, redCards:discipline.redCards }, { yellowCards:3, redCards:1 });
  assert.equal(view.leaderboards.scorers[0].goals, 2);
  assert.equal(view.cupLeaderboards.scorers[0].goals, 3);
});

test("public team history is paged independently from the lightweight profile", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("paged-history-owner", "Paged History");
  join(service, user, "Paged History FC");
  const team = service.accountTeam(user.id);
  const opponent = service.state.teams.find((entry) => entry.id !== team.id);
  for (let index = 0; index < 13; index += 1) service.state.matches.push({
    id:`paged-history-${index}`,
    competition:"league",
    round:index + 1,
    playedAt:NOW + index,
    homeId:team.id,
    awayId:opponent.id,
    score:[index % 3, 0],
    formations:["4-3-3", "4-4-2"],
    report:null,
  });
  const profile = service.teamDetail(user, team.id);
  assert.equal(profile.historyTotal, 13);
  assert.equal("history" in profile, false);
  assert.equal(profile.recentHistory.length, 5);
  assert.equal(profile.recentHistory[0].id, "paged-history-12");
  const first = service.teamHistoryPage(user, team.id, profile.recentHistory.length, 8);
  assert.deepEqual([first.history.length, first.nextOffset], [8, null]);
  assert.equal(first.history[0].id, "paged-history-7");
});

test("public team dialog shows five recent matches before lazy-loading the rest", () => {
  const appSource = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  assert.match(appSource, /\/api\/versus\/league\/team\/history/);
  assert.match(appSource, /data-team-history-load/);
  assert.match(appSource, /limit:8/);
  assert.match(appSource, /let historyOffset = recentHistory\.length/);
  assert.doesNotMatch(appSource, /const history = team\.history\.length/);
});

test("player cards render cumulative persisted Ballon d'Or golden globes without a hard-coded demo winner", () => {
  const appSource = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../versus/public/styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(appSource, /legend-cristiano-ronaldo" \? 3 : 0/);
  assert.match(appSource, /card\?\.ballonDorWins \?\? player\.ballonDorWins/);
  assert.match(appSource, /s4-player-card-ballon-dor/);
  assert.match(appSource, /Math\.min\(5, ballonDorWins\)/);
  assert.match(styles, /\.s4-player-card-ballon-dor\{/);
  assert.match(styles, /\.s4-player-card-ballon-dor\{[^}]*right:7px;top:45px/);
  assert.match(styles, /flex-direction:column/);
  assert.match(styles, /\.s4-player-card-ballon-dor i::before/);
  assert.match(styles, /\.s4-player-card-ballon-dor i::after/);
});

test("Ballon d'Or weights only second-division league goals and assists", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const owner = account("ballon-weight", "金球评分");
  join(service, owner, "分级测试队");
  const team = service.accountTeam(owner.id);
  const playerId = team.rosterIds.find(id => !isXPlayer(id));
  const stat = {teamId:team.id, playerId, appearances:12, ratingTotal:84, goals:10, assists:5};
  service.state.playerStats = {league:stat};
  service.state.cup.playerStats = {cup:{...stat, appearances:1, ratingTotal:7, goals:2, assists:1}};
  team.division = "A";
  const [top] = service.ballonDorCandidates();
  team.division = "B";
  const [second] = service.ballonDorCandidates();
  assert.deepEqual([top.breakdown.goals, top.breakdown.assists], [50, 18.75]);
  assert.deepEqual(second.breakdown, {...top.breakdown, goals:38, assists:14.25});
  assert.deepEqual(second.league, top.league);
  assert.deepEqual(second.cup, top.cup);
  assert.deepEqual(service.ballonDorCandidates(12, 1)[0].breakdown, top.breakdown);
});

test("season Ballon d'Or selects one player's specific card without merging the same player across managers", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const owner = account("ballon-owner", "金球持有人");
  const observer = account("ballon-observer", "金球观察员");
  join(service, owner, "金球冠军队");
  join(service, observer, "金球观察队");
  const ownerTeam = service.accountTeam(owner.id);
  const observerTeam = service.accountTeam(observer.id);
  assignInitialDivisions(service.state.teams);
  const winnerId = REAL_PLAYERS.find((player) => player.grade === "S").id;
  const winningCard = service.grantS4Card(ownerTeam, winnerId, { grantOwnership:false, acquisitionSource:"ballon-dor-test" });
  const samePlayerOtherManagerCard = service.grantS4Card(observerTeam, winnerId, { grantOwnership:false, acquisitionSource:"ballon-dor-test" });
  const ineligibleId = ownerTeam.rosterIds.find((playerId) => playerId !== winnerId && !isXPlayer(playerId));
  const thirdPlaceId = observerTeam.rosterIds.find((playerId) => playerId !== winnerId && !isXPlayer(playerId));
  const playerName = (playerId) => REAL_PLAYERS.find((player) => player.id === playerId).name;
  const stat = (playerId, team, appearances, goals, assists, averageRating) => ({
    key:`${team.id}:${playerId}`,
    playerId,
    playerName:playerName(playerId),
    teamId:team.id,
    teamName:team.name,
    appearances,
    goals,
    assists,
    saves:0,
    tackles:0,
    penaltiesWon:0,
    yellowCards:0,
    redCards:0,
    ratingTotal:appearances * averageRating,
  });
  service.state.playerStats = {
    winnerLeague:stat(winnerId, ownerTeam, 10, 8, 4, 7.5),
    ineligibleLeague:stat(ineligibleId, ownerTeam, 14, 30, 20, 9.5),
    samePlayerOtherManager:stat(winnerId, observerTeam, 14, 7, 5, 7.45),
    thirdPlace:stat(thirdPlaceId, observerTeam, 14, 5, 4, 7.2),
  };
  service.state.cup.playerStats = {
    runnerCup:stat(winnerId, observerTeam, 1, 0, 0, 7.45),
    thirdCup:stat(thirdPlaceId, observerTeam, 1, 0, 0, 7.2),
    winnerCup:stat(winnerId, ownerTeam, 5, 5, 3, 7.8),
  };
  ownerTeam.table = { played:14, won:14, drawn:0, lost:0, goalsFor:60, goalsAgainst:5, points:42 };
  observerTeam.table = { played:14, won:10, drawn:2, lost:2, goalsFor:35, goalsAgainst:20, points:32 };
  service.state.season.status = "completed";
  service.state.season.currentRound = 14;
  service.state.season.completedAt = NOW;
  service.state.cup.status = "completed";
  service.state.cup.stage = "completed";
  service.state.cup.championId = ownerTeam.id;
  service.state.cup.knockout.final = [{ id:"cup-final-1", stage:"final", teams:[ownerTeam.id, observerTeam.id], winnerId:ownerTeam.id, legs:[] }];
  service.state.cup.completedAt = NOW;
  service.state.seasonFinalTournament = {
    status:"completed",
    finalTie:{ winnerBracketChampionId:ownerTeam.id, loserBracketChampionId:observerTeam.id, championId:ownerTeam.id },
    seedSnapshot:[],
    bracket:[],
    matches:[],
  };

  const balanceBefore = service.wallet(owner.id).balance;
  const observerBalanceBefore = service.wallet(observer.id).balance;
  const result = service.settleBallonDor();
  assert.equal(result.status, "completed");
  assert.equal(result.winner.playerId, winnerId);
  assert.equal(result.winner.ownerId, owner.id);
  assert.equal(result.winner.teamId, ownerTeam.id);
  assert.equal(result.winner.cardId, winningCard.id);
  assert.equal(result.winner.appearances, 15);
  assert.deepEqual(result.winner.champions, { league:true, cup:true, seasonFinal:false });
  assert.deepEqual(result.winner.runnerUps, { league:false, cup:false, seasonFinal:false });
  assert.deepEqual(result.winner.breakdown, {
    goals:57,
    assists:23.25,
    rating:32.31,
    appearances:4.06,
    leagueChampion:35,
    leagueRunnerUp:0,
    cupChampion:30,
    cupRunnerUp:0,
    seasonFinalChampion:0,
    seasonFinalRunnerUp:0,
  });
  const runnerUp = result.candidates.find((candidate) => candidate.ownerId === observer.id && candidate.playerId === winnerId);
  assert.deepEqual(runnerUp.runnerUps, { league:true, cup:true, seasonFinal:false });
  assert.equal(runnerUp.breakdown.leagueRunnerUp, 15);
  assert.equal(runnerUp.breakdown.cupRunnerUp, 10);
  assert.equal(runnerUp.breakdown.seasonFinalRunnerUp, 0);
  assert.equal(result.candidates.some((candidate) => candidate.playerId === ineligibleId), false);
  assert.equal(result.candidates.filter((candidate) => candidate.playerId === winnerId).length, 2);
  assert.deepEqual(result.podium.map((candidate) => candidate.rank), [1, 2, 3]);
  assert.deepEqual(result.podium.map((candidate) => candidate.score), result.candidates.slice(0, 3).map((candidate) => candidate.score));
  assert.equal(service.wallet(owner.id).balance, balanceBefore + 10000);
  assert.equal(service.wallet(observer.id).balance, observerBalanceBefore);
  assert.equal(service.state.s4Assets.cards[winningCard.id].ballonDorWins, 1);
  assert.equal(service.state.s4Assets.cards[samePlayerOtherManagerCard.id].ballonDorWins, 0);
  const observerMail = service.view(observer).inbox.find((message) => message.payload?.ballonDorResultId === result.id);
  assert.ok(observerMail);
  assert.match(observerMail.title, /^2026-07-23 当日金球奖：/);
  assert.doesNotMatch(observerMail.title, new RegExp(service.state.season.name));
  assert.equal(observerMail.payload.podium.length, 3);
  assert.match(observerMail.body, /金球积分前三名：第1名：/);
  assert.equal(service.view(owner).ownTeam.roster.find((player) => player.id === winnerId).cards[0].ballonDorWins, 1);
  assert.equal(service.view(observer).ownTeam.roster.find((player) => player.id === winnerId).cards[0].ballonDorWins, 0);

  const repeated = service.settleBallonDor();
  assert.equal(repeated.id, result.id);
  assert.equal(service.wallet(owner.id).balance, balanceBefore + 10000);
  assert.equal(service.state.ballonDor.results.filter((entry) => entry.seasonId === service.state.season.id).length, 1);
});

test("Ballon d'Or scoring v3 re-audits archived awards once, keeps old coins, supplements the corrected winner, and announces to every player", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const championOwner = account("ballon-v3-champion", "冠军经理");
  const runnerOwner = account("ballon-v3-runner", "亚军经理");
  join(service, championOwner, "冠军球队");
  join(service, runnerOwner, "亚军球队");
  const championTeam = service.accountTeam(championOwner.id);
  const runnerTeam = service.accountTeam(runnerOwner.id);
  assignInitialDivisions(service.state.teams);
  const playerId = REAL_PLAYERS.find((player) => player.grade === "S").id;
  const championCard = service.grantS4Card(championTeam, playerId, { grantOwnership:false, acquisitionSource:"ballon-v3-test" });
  const runnerCard = service.grantS4Card(runnerTeam, playerId, { grantOwnership:false, acquisitionSource:"ballon-v3-test" });
  const playerName = REAL_PLAYERS.find((player) => player.id === playerId).name;
  const stat = (team, appearances, goals, assists, averageRating) => ({
    key:`${team.id}:${playerId}`,
    playerId,
    playerName,
    teamId:team.id,
    teamName:team.name,
    appearances,
    goals,
    assists,
    saves:0,
    tackles:0,
    penaltiesWon:0,
    yellowCards:0,
    redCards:0,
    ratingTotal:appearances * averageRating,
  });
  service.state.playerStats = {
    champion:stat(championTeam, 14, 5, 3, 7.5),
    runner:stat(runnerTeam, 14, 10, 6, 7.8),
  };
  service.state.cup.playerStats = {
    champion:stat(championTeam, 1, 0, 0, 7.5),
    runner:stat(runnerTeam, 1, 0, 0, 7.8),
  };
  championTeam.table = { played:14, won:14, drawn:0, lost:0, goalsFor:60, goalsAgainst:5, points:42 };
  runnerTeam.table = { played:14, won:11, drawn:2, lost:1, goalsFor:45, goalsAgainst:20, points:35 };
  service.state.season.status = "completed";
  service.state.season.currentRound = 14;
  service.state.season.completedAt = NOW;
  service.state.cup.status = "completed";
  service.state.cup.stage = "completed";
  service.state.cup.championId = championTeam.id;
  service.state.cup.knockout.final = [{ id:"cup-final-v3", stage:"final", teams:[championTeam.id, runnerTeam.id], winnerId:championTeam.id, legs:[] }];
  service.state.cup.completedAt = NOW;

  const currentCandidates = service.ballonDorCandidates();
  const correctedCandidate = currentCandidates.find((candidate) => candidate.ownerId === championOwner.id);
  const previousWinner = currentCandidates.find((candidate) => candidate.ownerId === runnerOwner.id);
  assert.equal(currentCandidates[0].ownerId, championOwner.id);
  runnerCard.ballonDorWins = 1;
  const previousResult = {
    id:`ballon-dor:${service.state.season.id}`,
    seasonId:service.state.season.id,
    seasonName:service.state.season.name,
    status:"completed",
    minimumAppearances:15,
    cupWeight:1.25,
    scoring:{ goal:4, assist:3, rating:20, appearance:.25, leagueChampion:12, cupChampion:10 },
    awardedAt:NOW - 1000,
    winner:{ ...previousWinner, cardId:runnerCard.id, awardNumber:1 },
    rewardedOwnerId:runnerOwner.id,
    ownerReward:10000,
    podium:[{ rank:1, ...previousWinner }, { rank:2, ...correctedCandidate }],
    candidates:[previousWinner, correctedCandidate],
  };
  service.state.ballonDor.results = [previousResult];
  service.state.ballonDor.reconciliationVersion = 0;
  service.wallet(runnerOwner.id).balance += 10000;
  service.state.ledger.push({ id:"old-ballon-reward", accountId:runnerOwner.id, amount:10000, type:"ballon-dor-owner-reward", grantId:`${previousResult.id}:${runnerOwner.id}`, seasonId:service.state.season.id, playerId, cardId:runnerCard.id, teamId:runnerTeam.id, createdAt:NOW - 1000 });
  const runnerClub = service.ensureHonorRoomClub(runnerTeam);
  runnerClub.ballonDor.push({ season:"S11", seasonId:service.state.season.id, playerId, playerName });
  service.state.honorRoom.processedSeasonIds = [...Array.from({ length:10 }, (_, index) => `previous-season-${index + 1}`), service.state.season.id];
  service.state.honorRoom.nextSeasonNumber = 12;
  const archivedStandings = [championTeam, runnerTeam].map((team, index) => ({ id:team.id, rank:index + 1, points:team.table.points, team:{ id:team.id, name:team.name, ownerId:team.ownerId, ownerName:team.ownerName } }));
  const fullArchive = {
    archiveKey:"ballon-v3-archive",
    reason:"ballon-v3-test",
    archivedAt:NOW,
    season:structuredClone(service.state.season),
    standings:archivedStandings,
    matches:[],
    playerStats:structuredClone(service.state.playerStats),
    cup:structuredClone(service.state.cup),
    ballonDorResult:structuredClone(previousResult),
  };
  service.state.archives = [{ archiveKey:fullArchive.archiveKey, reason:fullArchive.reason, archivedAt:fullArchive.archivedAt, season:fullArchive.season, standings:fullArchive.standings }];
  let fullArchiveReads = 0;
  service.shardStore = { readFullArchive:(archive) => {
    fullArchiveReads += 1;
    assert.equal(archive.archiveKey, fullArchive.archiveKey);
    return structuredClone(fullArchive);
  } };
  const championBalanceBefore = service.wallet(championOwner.id).balance;
  const runnerBalanceBefore = service.wallet(runnerOwner.id).balance;

  assert.equal(service.reconcileHistoricalBallonDor(), true);
  assert.equal(fullArchiveReads, 1);
  const corrected = service.state.ballonDor.results[0];
  assert.equal(corrected.winner.ownerId, championOwner.id);
  assert.equal(corrected.winner.cardId, championCard.id);
  assert.equal(corrected.winner.breakdown.leagueChampion, 35);
  assert.equal(corrected.winner.breakdown.cupChampion, 30);
  assert.equal(runnerCard.ballonDorWins, 0);
  assert.equal(championCard.ballonDorWins, 1);
  assert.equal(service.wallet(runnerOwner.id).balance, runnerBalanceBefore);
  assert.equal(service.wallet(championOwner.id).balance, championBalanceBefore + 10000);
  assert.equal(service.state.ledger.filter((entry) => entry.type === "ballon-dor-owner-reward" && entry.seasonId === service.state.season.id).length, 2);
  assert.equal(service.state.honorRoom.clubs[runnerOwner.id].ballonDor.some((award) => award.seasonId === service.state.season.id), false);
  assert.equal(service.state.honorRoom.clubs[championOwner.id].ballonDor.some((award) => award.seasonId === service.state.season.id && award.playerId === playerId), true);
  [championTeam, runnerTeam].forEach((team) => {
    const messages = service.state.inbox[team.id].filter((message) => message.id === `ballon-dor-reconciliation-v2:${team.ownerId}`);
    assert.equal(messages.length, 1);
    assert.match(messages[0].body, /联赛冠军35分、联赛亚军15分、杯赛冠军30分、杯赛亚军10分/);
    assert.match(messages[0].body, /1\. S11：/);
    assert.doesNotMatch(messages[0].body, /1\. S1：/);
    assert.match(messages[0].body, /原已发金币不追回/);
  });
  service.state.ballonDor.reconciliationVersion = 1;
  assert.equal(service.reconcileHistoricalBallonDor(), true);
  assert.equal(fullArchiveReads, 2);
  assert.equal(service.state.ballonDor.results[0].winner.ownerId, championOwner.id);
  assert.equal(service.state.ballonDor.reconciliation.audits[0].status, "unchanged");
  assert.equal(runnerCard.ballonDorWins, 0);
  assert.equal(championCard.ballonDorWins, 1);
  assert.equal(service.wallet(runnerOwner.id).balance, runnerBalanceBefore);
  assert.equal(service.wallet(championOwner.id).balance, championBalanceBefore + 10000);
  assert.equal(service.reconcileHistoricalBallonDor(), false);
  assert.equal(fullArchiveReads, 2);
  assert.equal(service.wallet(championOwner.id).balance, championBalanceBefore + 10000);
  assert.equal(service.state.inbox[championTeam.id].filter((message) => message.id === `ballon-dor-reconciliation-v2:${championOwner.id}`).length, 1);
});

test("player schedule exposes confirmed league fixtures with stable kickoff times and results", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("schedule-owner", "Schedule Manager");
  join(service, user, "Calendar FC");
  let fixtures = service.view(user).schedule.fixtures;
  assert.equal(fixtures.length, 14);
  assert.equal(fixtures[0].startsAt, service.state.season.nextRoundAt);
  assert.equal(fixtures[1].startsAt - fixtures[0].startsAt, 30 * 60_000);
  assert.ok(fixtures.every((fixture) => fixture.competition === "league" && fixture.opponentId && fixture.status === "scheduled"));

  service.simulateNextRound();
  fixtures = service.view(user).schedule.fixtures;
  assert.equal(fixtures[0].status, "complete");
  assert.ok(fixtures[0].matchId);
  assert.equal(fixtures[0].score.length, 2);
  assert.equal(fixtures[1].status, "scheduled");
});

test("联赛每轮按胜平负结算金币且不会重复发奖", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("reward-owner", "Reward Owner");
  join(service, user, "Reward FC");
  const startingBalance = service.wallet(user.id).balance;
  const ticketsAndWages = () => service.state.ledger.filter(entry => ["home-ticket-income","starter-wage"].includes(entry.type) && entry.accountId === user.id).reduce((total, entry) => total + entry.amount, 0);
  service.simulateNextRound();
  let view = service.view(user);
  assert.equal(view.rewardOffers.length, 0);
  assert.equal(view.s4Packs.inventory.length, 0);
  let rewardLedgers = service.state.ledger.filter((entry) => entry.type === "league-match-reward" && entry.accountId === user.id);
  assert.equal(rewardLedgers.length, 1);
  assert.equal(rewardLedgers[0].amount, { win:1600, draw:1400, loss:1200 }[rewardLedgers[0].result]);
  assert.equal(service.wallet(user.id).balance, startingBalance + ticketsAndWages() + rewardLedgers[0].amount);
  const balanceAfterFirstReward = service.wallet(user.id).balance;
  service.payRewards(1);
  assert.equal(service.wallet(user.id).balance, balanceAfterFirstReward);
  service.simulateNextRound();
  service.simulateNextRound();
  view = service.view(user);
  assert.equal(view.rewardOffers.length, 0);
  assert.equal(view.s4Packs.inventory.length, 0);
  rewardLedgers = service.state.ledger.filter((entry) => entry.type === "league-match-reward" && entry.accountId === user.id);
  assert.equal(rewardLedgers.length, 3);
  assert.equal(service.wallet(user.id).balance, startingBalance + ticketsAndWages() + rewardLedgers.reduce((sum, entry) => sum + entry.amount, 0));
  assert.ok(view.inbox.some((message) => message.round === 3 && message.type === "matchweek" && message.payload.rewards.some(entry => entry.amount > 0)));
});

test("赛后复盘按完赛时间排列并将最新友谊赛放在联赛记录之前", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("review-friendly-owner", "Review Friendly Owner");
  join(service, user, "Review Friendly FC");
  const team = service.accountTeam(user.id);
  const opponent = service.state.teams.find((entry) => entry.id !== team.id);
  service.state.matches.push(
    { id:"older-league", competition:"league", round:18, playedAt:NOW - 60_000, homeId:team.id, awayId:opponent.id, score:[1, 0], formations:["4-3-3", "4-4-2"] },
    { id:"newer-friendly", competition:"friendly", round:0, playedAt:NOW, homeId:team.id, awayId:opponent.id, score:[2, 2], formations:["4-3-3", "4-4-2"], report:{ engineVersion:"2.1", engineProfile:"v2.1d-friendly-candidate", dotReplay:{ frames:[{ id:"dot-1" }] } } },
  );
  assert.deepEqual(service.teamHistory(team.id).map((match) => match.id), ["newer-friendly", "older-league"]);
  assert.deepEqual(service.view(user).reviewHistory.map((match) => match.id), ["newer-friendly"]);
  assert.equal(service.view(user).reviewDemo, null);
});

test("友谊赛V2.1d小圆点关键帧接入赛后复盘交互", () => {
  const appSource = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../versus/public/styles.css", import.meta.url), "utf8");
  assert.match(appSource, /function leagueReviewDotReplayMarkup\(detail\)/);
  assert.match(appSource, /data-review-replay-frame/);
  assert.match(appSource, /data-review-replay-step/);
  assert.match(appSource, /data-review-replay-toggle/);
  assert.match(appSource, /function mountLeagueReviewDotReplay\(\)/);
  assert.match(appSource, /function leagueReviewGoalFrames\(detail\)/);
  assert.match(appSource, /V2\.1D GOAL REPLAY/);
  assert.match(appSource, /data-dot-replay-trail/);
  assert.match(appSource, /data-dot-replay-goal-effect/);
  assert.match(appSource, /class="dot-replay-organization"/);
  assert.match(appSource, /const segmentDuration = 900/);
  assert.doesNotMatch(appSource, /data-review-team=/);
  assert.doesNotMatch(appSource, /data-review-heat=/);
  assert.match(styles, /\.league-review-dot-replay/);
  assert.match(styles, /\.dot-replay-player\.is-highlighted/);
  assert.match(styles, /\.dot-replay-layout\{[^}]*grid-template-columns/);
  assert.match(styles, /\.dot-replay-timeline\{[^}]*flex-direction:column/);
  assert.match(styles, /\.dot-replay-goal\.goal-left/);
  assert.match(styles, /\.dot-replay-goal-meta/);
  assert.match(styles, /\.dot-replay-organization/);
  assert.match(styles, /\.dot-replay-player\.is-current-cover/);
  assert.match(styles, /\.dot-replay-player\.is-current-marker/);
  assert.match(styles, /\.dot-replay-offside-line/);
  assert.match(styles, /@keyframes dot-goal-flash/);
});

test("7月30日自动重置后的联赛每轮额外发放8个私有池随机礼包且保持幂等", () => {
  const now = Date.parse("2026-07-30T10:20:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const user = account("daily-round-pack-owner", "Daily Round Pack Owner");
  join(service, user, "Daily Round Pack FC");
  service.state.season.startedAt = Date.parse("2026-07-30T10:00:00+08:00");
  service.state.season.id = "S4-2026-07-30-test";

  service.simulateNextRound();
  let view = service.view(user);
  assert.equal(view.s4Packs.inventory.length, 8);
  assert.ok(view.s4Packs.inventory.every((item) => item.packType === "private-mixed" && item.source === "league-round"));
  let ledgers = service.state.ledger.filter((entry) => entry.type === "league-round-pack-reward" && entry.accountId === user.id);
  assert.equal(ledgers.length, 1);
  assert.equal(ledgers[0].quantity, 8);
  assert.equal(ledgers[0].packIds.length, 8);
  assert.ok(view.inbox.some((message) => message.round === 1 && message.type === "matchweek" && message.payload.rewards?.some(reward => reward.packType === "private-mixed" && reward.quantity === 8)));

  service.payRewards(1);
  view = service.view(user);
  ledgers = service.state.ledger.filter((entry) => entry.type === "league-round-pack-reward" && entry.accountId === user.id);
  assert.equal(view.s4Packs.inventory.length, 8);
  assert.equal(ledgers.length, 1);
});
test("S4 bulk purchase limits are enforced and unopened inventory persists", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("legacy-reward-owner", "Legacy Reward Owner");
  join(service, user, "Legacy Reward FC");
  service.wallet(user.id).balance = 300000;
  const cardsBefore = service.playerCards(user.id).length;
  const view = service.buyS4Packs(user, "private-gk", 100);
  assert.equal(view.s4Packs.inventory.length, 100);
  assert.equal(service.view(user).s4Packs.inventory.length, 100);
  assert.equal(service.playerCards(user.id).length, cardsBefore);
  assert.throws(() => service.buyS4Packs(user, "private-gk", 101), /单次最多购买100份礼包/);
});

test("直接随机礼包支持批量开启并一次返回全部球员卡结果", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("direct-batch-pack-owner", "Direct Batch Owner");
  join(service, user, "Direct Batch FC");
  service.wallet(user.id).balance = 100000;
  const cardsBefore = service.playerCards(user.id).length;
  const bought = service.buyS4Packs(user, "private-mixed", 10);
  const packIds = bought.s4Packs.inventory.map((item) => item.id);
  const opened = service.openS4PacksBatch(user, packIds);
  assert.equal(opened.packBatchOpening.mode, "direct");
  assert.equal(opened.packBatchOpening.complete, true);
  assert.equal(opened.packBatchOpening.results.length, 10);
  assert.ok(opened.packBatchOpening.results.every((result) => result.player && result.card));
  assert.equal(opened.s4Packs.inventory.length, 0);
  assert.equal(service.playerCards(user.id).length, cardsBefore + 10);
});

test("三选一礼包批量开启会逐包生成候选直到全部选择完成", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("choice-batch-pack-owner", "Choice Batch Owner");
  join(service, user, "Choice Batch FC");
  service.wallet(user.id).balance = 100000;
  let view = service.buyS4Packs(user, "legend-random", 3);
  const packIds = view.s4Packs.inventory.map((item) => item.id);
  view = service.openS4PacksBatch(user, packIds);
  assert.equal(view.s4Packs.batchOpening.total, 3);
  assert.equal(view.s4Packs.offer.batchIndex, 1);
  assert.equal(view.s4Packs.offer.batchTotal, 3);

  for (let index = 1; index <= 3; index += 1) {
    const offer = view.s4Packs.offer;
    view = service.chooseS4Pack(user, offer.id, offer.players[0].id);
    if (index < 3) {
      assert.equal(view.packBatchOpening.complete, false);
      assert.equal(view.s4Packs.batchOpening.completed, index);
      assert.equal(view.s4Packs.offer.batchIndex, index + 1);
    }
  }

  assert.equal(view.packBatchOpening.complete, true);
  assert.equal(view.packBatchOpening.results.length, 3);
  assert.equal(view.s4Packs.batchOpening, null);
  assert.equal(view.s4Packs.offer, null);
  assert.equal(view.s4Packs.inventory.length, 0);
});

test("位置自选礼包按确认时的所有权抽卡，批量中止可保留余包", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("cup-position", "位置自选");
  join(service, user);
  const packType = "cup-private-position";
  assert.throws(() => service.buyS4Packs(user, packType, 1), /只能|不支持/);
  const packs = service.grantS4Pack(user.id, packType, 2);
  const first = service.openS4PacksBatch(user, packs.map(pack => pack.id)).s4Packs.offer;
  const second = service.chooseS4Pack(user, first.id, first.positions[0]).s4Packs.offer;
  assert.equal(second.batchIndex, 2);
  for (const [id, owner] of Object.entries(service.state.s4Assets.ownerships)) {
    if (owner === user.id) delete service.state.s4Assets.ownerships[id];
  }
  assert.throws(() => service.chooseS4Pack(user, second.id, second.positions[0]), /位置/);
  const deferred = service.chooseS4Pack(user, second.id, "defer", { compact:true });
  assert.equal(deferred.s4Packs.offer, null);
  assert.equal(deferred.s4Packs.batchOpening, null);
  assert.deepEqual(packs.map(pack => pack.status), ["opened", "unopened"]);
  assert.throws(() => service.openS4Pack(user, packs[1].id), /当前没有/);
});

test("名单已满时仍可打开传奇三选一礼包", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("legend-full-roster", "Legend Full Roster");
  join(service, user, "Legend Full Roster FC");
  service.rosterSlotsUsed = () => service.rosterLimit(user.id);
  assert.doesNotThrow(() => service.assertChoicePackRosterCapacity(user.id, { selectionMode:"choice", kind:"legend" }, 10));
  assert.throws(() => service.assertChoicePackRosterCapacity(user.id, { selectionMode:"choice", kind:"public" }, 1), /名单已满/);
});

test("admin immediately grants S4 packs to all player teams and sends inbox notices", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("admin-reward-first", "First Manager");
  const second = account("admin-reward-second", "Second Manager");
  join(service, first, "First Reward FC");
  join(service, second, "Second Reward FC");
  const result = service.grantS4PacksFromAdmin({ packType:"private-mid", quantity:2, recipientMode:"all" });
  const grant = result.s4PackGrants.at(-1);
  assert.equal(grant.packType, "private-mid");
  assert.equal(grant.recipientCount, 2);
  for (const user of [first, second]) {
    const view = service.view(user);
    const granted = view.s4Packs.inventory.filter((item) => item.grantId === grant.id);
    assert.equal(granted.length, 2);
    assert.ok(view.inbox.some((message) => message.payload?.grantId === grant.id && message.payload?.quantity === 2));
  }
});

test("China packs share a catalog and draws across shop and admin gifts", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const buyer = account("china-shop", "Shop Manager");
  const recipient = account("china-gift", "Gift Manager");
  join(service, buyer, "China Shop FC");
  join(service, recipient, "China Gift FC");
  const packType = "china-random";
  assert.equal(CHINA_PLAYERS.length, 93);
  assert.equal(CHINA_PLAYERS.filter(p => p.chinaPackGrade === "B").length, 10);
  assert.ok(service.publicPackCandidates().every(p => p.cardSeries !== "china"));
  const adminPack = service.adminView().s4PackCatalog.find(p => p.id === packType);
  assert.equal(adminPack.price, 1500);
  assert.equal(service.view(buyer).shop.catalog.find(p => p.id === packType).price, adminPack.price);
  const balance = service.wallet(buyer.id).balance;
  const giftBalance = service.wallet(recipient.id).balance;
  const purchase = service.buyS4Packs(buyer, packType, 1);
  const body = { requestId:"china-test-gift", packType, quantity:2, recipientMode:"specified", accountIds:[recipient.id] };
  const {grant} = submitAdminGrant(service, "pack", body);
  assert.equal(submitAdminGrant(service, "pack", body).grant.id, grant.id);
  const gifted = service.view(recipient);
  assert.equal(gifted.s4Packs.inventory.filter(i => i.grantId === grant.id).length, 2);
  assert.ok(gifted.inbox.some(m => m.payload?.grantId === grant.id));
  assert.ok(service.view(buyer).s4Packs.inventory.every(i => i.grantId !== grant.id));
  assert.equal(service.wallet(buyer.id).balance, balance - 1500);
  assert.equal(service.wallet(recipient.id).balance, giftBalance);
  const picks = [];
  for (const [user, item] of [[buyer, purchase.s4Packs.inventory[0]], [recipient, gifted.s4Packs.inventory[0]]]) {
    const slots = service.rosterSlotsUsed(user.id);
    const offer = service.openS4Pack(user, item.id).s4Packs.offer;
    assert.equal(new Set(offer.players.map(p => p.id)).size, 3);
    assert.ok(offer.players.every(p => p.cardSeries === "china" && p.nationality === "中国"));
    const playerId = offer.players[0].id;
    service.chooseS4Pack(user, offer.id, playerId);
    const [card] = service.playerCards(user.id, playerId);
    assert.equal(card.acquisitionSource, "china-pack");
    assert.ok(card.specialAttributes);
    assert.equal(card.upgradeLevel, 0);
    assert.equal(service.state.s4Assets.ownerships[playerId], undefined);
    assert.equal(service.rosterSlotsUsed(user.id), slots);
    picks.push(playerId);
  }
  assert.equal(picks[0], picks[1]);
  const all = submitAdminGrant(service, "pack", {requestId:"china-test-all", packType, quantity:1, recipientMode:"all"});
  assert.deepEqual(new Set(all.grant.recipientIds), new Set([buyer.id, recipient.id]));
});

test("admin specified-player grants only reach the selected completed teams", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("team-created-first", "First Builder");
  const second = account("team-created-second", "Second Builder");
  join(service, first, "First Builder FC");
  join(service, second, "Second Builder FC");
  const result = service.grantS4PacksFromAdmin({ packType:"public-random", quantity:3, recipientMode:"specified", accountIds:[second.id] });
  const grant = result.s4PackGrants.at(-1);
  assert.deepEqual(grant.recipientIds, [second.id]);
  assert.equal(service.view(first).s4Packs.inventory.length, 0);
  assert.equal(service.view(second).s4Packs.inventory.filter((item) => item.grantId === grant.id).length, 3);
});

test("admin coin grants immediately credit all or specified players and create mail and ledger records", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("coin-grant-first", "Coin First");
  const second = account("coin-grant-second", "Coin Second");
  join(service, first, "Coin First FC");
  join(service, second, "Coin Second FC");
  const firstBalance = service.wallet(first.id).balance;
  const secondBalance = service.wallet(second.id).balance;

  service.grantCoinsFromAdmin({ amount:2500, recipientMode:"specified", accountIds:[second.id] });
  assert.equal(service.wallet(first.id).balance, firstBalance);
  assert.equal(service.wallet(second.id).balance, secondBalance + 2500);
  assert.ok(service.view(second).inbox.some((message) => message.type === "reward" && message.payload?.amount === 2500));
  assert.ok(service.state.ledger.some((entry) => entry.accountId === second.id && entry.type === "admin-coin-grant" && entry.amount === 2500));

  const adminView = service.grantCoinsFromAdmin({ amount:1000, recipientMode:"all" });
  assert.equal(service.wallet(first.id).balance, firstBalance + 1000);
  assert.equal(service.wallet(second.id).balance, secondBalance + 3500);
  assert.equal(adminView.coinGrants.find((grant) => grant.recipientMode === "all").recipientCount, 2);
  assert.throws(() => service.grantCoinsFromAdmin({ amount:0, recipientMode:"all" }), /1至10亿/);
});

test("admin can broadcast an update mail to every player team", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("mail-broadcast-a", "Mail A");
  const second = account("mail-broadcast-b", "Mail B");
  join(service, first, "Mail A FC");
  join(service, second, "Mail B FC");

  const adminView = service.broadcastAdminMail({
    title:"V2引擎更新说明",
    summary:"阵型线与比赛引擎已经更新。",
    body:"本次更新增加阵型高度线，并优化了实时比赛性能。",
  });
  const broadcast = adminView.mailBroadcasts[0];
  assert.equal(broadcast.recipientCount, 2);
  assert.equal(broadcast.title, "V2引擎更新说明");
  [first, second].forEach((user) => {
    const mail = service.view(user).inbox.find((entry) => entry.payload?.adminMailBroadcastId === broadcast.id);
    assert.equal(mail.type, "admin-update");
    assert.equal(mail.title, broadcast.title);
    assert.equal(mail.body, "本次更新增加阵型高度线，并优化了实时比赛性能。");
  });
  assert.throws(() => service.broadcastAdminMail({ title:"", body:"正文" }), /标题不能为空/);
  assert.throws(() => service.broadcastAdminMail({ title:"标题", body:"" }), /正文不能为空/);
});

test("后台纪律处罚可扣除金币、全服通告并阻止联赛和杯赛奖励补发", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const punished = account("discipline-player", "Discipline Player");
  const observer = account("discipline-observer", "Discipline Observer");
  join(service, punished, "Discipline FC");
  join(service, observer, "Observer FC");
  const startingBalance = service.wallet(punished.id).balance;

  const penalty = { accountId:punished.id, amount:startingBalance, reason:"利用异常交易获利", announce:true, requestId:"discipline-coin-retry" };
  service.removeCoinsFromAdmin(penalty);
  service.removeCoinsFromAdmin(penalty);
  assert.throws(() => service.removeCoinsFromAdmin({...penalty, amount:1000}), /操作编号/);
  assert.equal(service.state.adminCoinPenalties.length, 1);
  assert.equal(service.wallet(punished.id).balance, 0);
  assert.equal(service.state.ledger.filter(entry => entry.accountId === punished.id && entry.type === "admin-coin-penalty" && entry.amount === -startingBalance).length, 1);
  assert.ok(service.view(observer).inbox.some((message) => message.title === "全服纪律处罚通告" && message.summary.includes("Discipline Player")));
  assert.throws(() => service.removeCoinsFromAdmin({ accountId:punished.id, amount:startingBalance, reason:"超额扣款" }), error => error.statusCode === 422 && /不能扣除更多金币/.test(error.message));

  service.setRewardSuspensionFromAdmin({ accountId:punished.id, suspended:true, reason:"多次违规", announce:true });
  const balanceBeforeRound = service.wallet(punished.id).balance;
  service.simulateNextRound();
  const ticketIncome = service.state.ledger.filter(entry => entry.accountId === punished.id && entry.type === "home-ticket-income").reduce((sum, entry) => sum + entry.amount, 0);
  const starterWages = service.state.ledger.filter(entry => entry.accountId === punished.id && entry.type === "starter-wage").reduce((sum, entry) => sum + entry.amount, 0);
  assert.equal(service.wallet(punished.id).balance, balanceBeforeRound + ticketIncome + starterWages);
  assert.ok(!service.state.ledger.some(entry => entry.accountId === punished.id && entry.type === "league-match-reward"));
  assert.ok(service.state.discipline.withheldRewards.some((entry) => entry.accountId === punished.id && entry.competition === "league" && entry.rewardType === "round"));

  service.setRewardSuspensionFromAdmin({ accountId:punished.id, suspended:false, reason:"处罚期结束" });
  service.payRewards(1);
  assert.equal(service.wallet(punished.id).balance, balanceBeforeRound + ticketIncome + starterWages);
  assert.ok(!service.state.ledger.some(entry => entry.accountId === punished.id && entry.type === "league-match-reward"));

  const team = service.accountTeam(punished.id);
  service.setRewardSuspensionFromAdmin({ accountId:punished.id, suspended:true, reason:"杯赛奖励暂停" });
  const cupEvent = { id:"discipline-cup-quarterfinal", stage:"quarterfinals", round:5, leg:2 };
  assert.equal(service.grantCupReward(team.id, cupEvent, "advance"), null);
  service.setRewardSuspensionFromAdmin({ accountId:punished.id, suspended:false, reason:"处罚期结束" });
  assert.equal(service.grantCupReward(team.id, cupEvent, "advance"), null);
  assert.equal(service.s4PackInventory(punished.id).filter((item) => item.source === "cup").length, 0);
});

test("最高处罚会清算并解散球队、由AI补位、均分补偿且按每日规则重置赛事", () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => .37 });
  const punished = account("dissolved-player", "Dissolved Player");
  const first = account("dissolution-recipient-a", "Recipient A");
  const second = account("dissolution-recipient-b", "Recipient B");
  join(service, punished, "违规球队");
  addLegacyXPlayer(service,punished);
  join(service, first, "补偿甲队");
  join(service, second, "补偿乙队");
  service.grantS4Pack(punished.id, "legend-random", 1, { source:"test" });
  service.simulateNextRound();
  const dissolvedTeam = service.accountTeam(punished.id);
  const dissolvedTeamId = dissolvedTeam.id;
  const xPlayerId = dissolvedTeam.rosterIds.find(isXPlayer);
  const recipientBalanceBefore = service.wallet(first.id).balance + service.wallet(second.id).balance;

  assert.throws(
    () => service.dissolveTeamFromAdmin({ accountId:punished.id, reason:"严重破坏公平竞赛", confirm:"wrong" }),
    /需要确认/,
  );
  const result = service.dissolveTeamFromAdmin({
    accountId:punished.id,
    reason:"严重破坏公平竞赛",
    confirm:"DISSOLVE_YDL_TEAM",
  });

  assert.equal(service.accountTeam(punished.id), null);
  assert.equal(service.state.teams.find((team) => team.id === dissolvedTeamId).ownerId, null);
  assert.equal(service.wallet(punished.id).balance, 0);
  assert.equal(service.playerCards(punished.id).length, 0);
  assert.equal(Object.values(service.state.s4Assets.ownerships).includes(punished.id), false);
  assert.equal(service.state.xPlayers.assignments[xPlayerId], undefined);
  assert.equal(service.state.xPlayers.configs[xPlayerId], undefined);
  assert.equal(REAL_PLAYERS.find((player) => player.id === xPlayerId).role, null);
  assert.equal(service.s4PackInventory(punished.id).length, 0);
  assert.equal(service.state.season.currentRound, 0);
  assert.equal(service.state.cup.status, "waiting");
  assert.equal(service.state.matches.length, 0);
  assert.equal(result.action.distributedAmount, result.action.totalRecoveryAmount);
  assert.equal(
    service.wallet(first.id).balance + service.wallet(second.id).balance,
    recipientBalanceBefore + result.action.totalRecoveryAmount,
  );
  assert.ok(service.view(first).inbox.some((message) => message.title === "严重违规球队强制解散及补偿公告" && message.summary.includes("违规球队")));
  assert.ok(service.view(second).inbox.some((message) => message.payload?.compensation > 0));
  assert.doesNotThrow(() => service.adminView());

  const dissolvedResetSeasonId = service.state.season.id;
  assert.equal(service.state.dailyAutomation.lastResetDate, "2026-07-23");
  service.state.dailyAutomation.enabled = true;
  currentTime = Date.parse("2026-07-24T09:51:01+08:00");
  assert.equal(service.runDailyAutomation(), false);
  assert.equal(service.state.season.id, dissolvedResetSeasonId);
  assert.equal(service.state.dailyAutomation.lastResetDate, "2026-07-23");
});

test("奖励暂停会扣留联赛最终排名奖励且恢复后不补发", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("discipline-ranking", "Ranking Discipline");
  join(service, user, "Ranking Discipline FC");
  const team = service.accountTeam(user.id);
  const startingBalance = service.wallet(user.id).balance;
  team.table = { played:14, won:14, drawn:0, lost:0, goalsFor:50, goalsAgainst:2, points:42 };
  service.state.season.status = "completed";
  service.state.season.completedAt = NOW - 20 * 60_000;
  service.setRewardSuspensionFromAdmin({ accountId:user.id, suspended:true, reason:"赛季奖励处罚" });

  assert.equal(service.settleDailySeason(), null);
  service.state.cup.status = "completed";
  const settlement = service.settleDailySeason();
  const recipient = settlement.recipients.find((entry) => entry.accountId === user.id);
  assert.equal(recipient.withheld, true);
  assert.equal(service.wallet(user.id).balance, startingBalance);
  assert.equal(service.s4PackInventory(user.id).length, 0);
  service.setRewardSuspensionFromAdmin({ accountId:user.id, suspended:false, reason:"处罚期结束" });
  service.settleDailySeason();
  assert.equal(service.wallet(user.id).balance, startingBalance);
  assert.equal(service.s4PackInventory(user.id).length, 0);
  assert.equal(service.state.discipline.withheldRewards.filter(entry => entry.accountId === user.id && entry.rewardType === "ranking-gift").length, 1);
});

test("admin X growth grants are paused without charging or issuing rewards", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:()=>NOW,rng:()=>.37});
  const user=account("x-grant-first","X First");join(service,user,"No X FC");
  const before=JSON.stringify(service.state.xPlayers),balance=service.wallet(user.id).balance;
  assert.throws(()=>service.grantXGrowthPointsFromAdmin({points:4}),/暂时关闭/);
  assert.throws(()=>service.grantXGrowthPointsFromAdmin({points:7,recipientMode:"specified",accountIds:[user.id]}),/暂时关闭/);
  assert.equal(JSON.stringify(service.state.xPlayers),before);assert.equal(service.wallet(user.id).balance,balance);
});

test("admin can grant every S4 pack type through the replacement grant system", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("admin-mixed-owner", "Mixed Manager");
  join(service, user, "Mixed Reward FC");
  const types = service.adminView().s4PackCatalog.map((entry) => entry.id);
  assert.deepEqual(types, ["legend-random", "china-random", "private-mixed", "private-att", "private-mid", "private-def", "private-gk", "public-random", "cup-private-position", "admin-legend-choice-plus2", "admin-legend-choice-plus1", "admin-private-choice-plus3"]);
  types.forEach((packType) => service.grantS4PacksFromAdmin({ packType, quantity:1, recipientMode:"specified", accountIds:[user.id] }));
  const view = service.view(user);
  assert.equal(view.s4Packs.inventory.length, types.length);
  assert.deepEqual(new Set(view.s4Packs.inventory.map((item) => item.packType)), new Set(types));
});

test("admin can grant a specified player card at any upgrade level to any completed player", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const first = account("admin-card-first", "First Card Manager");
  const second = account("admin-card-second", "Second Card Manager");
  join(service, first, "First Card FC");
  join(service, second, "Second Card FC");
  const firstTeam = service.accountTeam(first.id);
  const secondTeam = service.accountTeam(second.id);
  const playerId = firstTeam.preferredStarterIds[0];
  const before = service.playerCards(second.id, playerId).length;

  const adminView = service.grantS4PlayerCardsFromAdmin({
    accountId:second.id,
    playerId,
    upgradeLevel:8,
    quantity:2,
  });

  const grantedCards = service.playerCards(second.id, playerId);
  assert.equal(grantedCards.length, before + 2);
  assert.ok(grantedCards.slice(0, 2).every((card) => card.upgradeLevel === 8 && card.externalAcquisition));
  const grantedPublicCard = service.view(second).ownTeam.roster.find((player) => player.id === playerId).cards.find((card) => card.id === grantedCards[0].id);
  assert.equal(grantedPublicCard.effectiveOverall, REAL_PLAYERS.find((player) => player.id === playerId).overall + 13);
  assert.equal(grantedPublicCard.upgradeBonus, 13);
  assert.equal(service.state.s4Assets.ownerships[playerId], first.id);
  assert.ok(secondTeam.rosterIds.includes(playerId));
  assert.equal(adminView.s4CardGrants[0].playerId, playerId);
  assert.equal(adminView.s4CardGrants[0].upgradeLevel, 8);
  assert.equal(adminView.s4CardGrants[0].quantity, 2);
  assert.ok(service.view(second).inbox.some((message) => message.payload?.grantId === adminView.s4CardGrants[0].id));
  const unownedPlayer = REAL_PLAYERS.find((player) => player.grade !== "S" && !service.state.s4Assets.ownerships[player.id]);
  service.grantS4PlayerCardsFromAdmin({ accountId:second.id, playerId:unownedPlayer.id, upgradeLevel:3, quantity:1 });
  assert.equal(service.state.s4Assets.ownerships[unownedPlayer.id], second.id);
  assert.ok(secondTeam.rosterIds.includes(unownedPlayer.id));
  assert.throws(() => service.grantS4PlayerCardsFromAdmin({ accountId:second.id, playerId, upgradeLevel:9 }), /强化等级必须为0至8/);
});

test("S4同名卡强化消耗副卡并把成功主卡提升一级", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("enhancement-success", "Enhancement Success");
  join(service, user, "Enhancement Success FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:7, quantity:2 });
  const [main, material] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 7).slice(0, 2);
  const balanceBefore = service.wallet(user.id).balance;
  const view = service.enhanceS4Card(user, main.id, material.id, true);

  assert.equal(view.enhancementResult.success, true);
  assert.equal(view.enhancementResult.chance, 25);
  assert.equal(view.enhancementResult.afterLevel, 8);
  assert.equal(service.state.s4Assets.cards[main.id].upgradeLevel, 8);
  assert.equal(service.state.s4Assets.cards[material.id].status, "recycled");
  assert.equal(service.wallet(user.id).balance, balanceBefore - s4EnhancementProtectionCost(view.enhancementResult.chance));
  assert.equal(view.enhancementResult.traitOffer.traits.length, 3);
  assert.ok(view.enhancementResult.traitOffer.traits.every((trait) => trait.summary && Array.isArray(trait.eligibleRoleGroups)));
  const chosenTrait = view.enhancementResult.traitOffer.traits[0];
  const chosen = service.chooseS4EnhancementTrait(user, view.enhancementResult.traitOffer.id, chosenTrait.id);
  assert.equal(chosen.enhancementTraitResult.trait.id, chosenTrait.id);
  assert.ok(service.state.s4Assets.cards[main.id].traitIds.includes(chosenTrait.id));
  const publicCard = chosen.ownTeam.roster.find((player) => player.id === playerId).cards.find((card) => card.id === main.id);
  assert.equal(publicCard.traits[0].name, chosenTrait.name);
  assert.ok(publicCard.traits[0].summary);
});

test("S4普通球员卡在+4和+7各获得一次三选一特性机会", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("trait-threshold-owner", "Trait Threshold Owner");
  join(service, user, "Trait Threshold FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:3, quantity:2 });
  let [main, material] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 3).slice(0, 2);

  let result = service.enhanceS4Card(user, main.id, material.id);
  assert.equal(result.enhancementResult.afterLevel, 4);
  assert.equal(result.enhancementResult.traitOffer.unlockLevel, 4);
  let trait = result.enhancementResult.traitOffer.traits[0];
  service.chooseS4EnhancementTrait(user, result.enhancementResult.traitOffer.id, trait.id);
  assert.equal(main.traitIds.length, 1);

  main.upgradeLevel = 6;
  material = service.grantS4Card(service.accountTeam(user.id), playerId, { grantOwnership:false, upgradeLevel:6, acquisitionSource:"threshold-test" });
  result = service.enhanceS4Card(user, main.id, material.id);
  assert.equal(result.enhancementResult.afterLevel, 7);
  assert.equal(result.enhancementResult.traitOffer.unlockLevel, 7);
  trait = result.enhancementResult.traitOffer.traits[0];
  service.chooseS4EnhancementTrait(user, result.enhancementResult.traitOffer.id, trait.id);
  assert.equal(main.traitIds.length, 2);
  assert.deepEqual(result.enhancement.traitUnlockLevels, [4, 7]);
});

test("7月30日09:30向旧存档受影响卡发送一次性特性补偿邮件并定向绑定", () => {
  let currentTime = Date.parse("2026-07-30T09:29:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => 0 });
  const affected = account("trait-compensation-owner", "Trait Compensation Owner");
  const unaffected = account("trait-compensation-unaffected", "Trait Compensation Unaffected");
  join(service, affected, "Compensation FC");
  join(service, unaffected, "Unaffected FC");
  const card = service.representativeCard(affected.id, service.accountTeam(affected.id).rosterIds[0]);
  card.upgradeLevel = 4;

  assert.equal(service.tick(), false);
  assert.equal(service.view(affected).inbox.some((message) => message.type === "trait-compensation"), false);
  currentTime = Date.parse("2026-07-30T09:30:00+08:00");
  assert.equal(service.tick(), true);
  const mail = service.view(affected).inbox.find((message) => message.type === "trait-compensation");
  assert.ok(mail);
  assert.equal(mail.payload.cardId, card.id);
  assert.equal(mail.payload.unlockLevel, 4);
  assert.equal(mail.payload.traitOffer.traits.length, 3);
  assert.equal(service.view(unaffected).inbox.some((message) => message.type === "trait-compensation"), false);
  assert.throws(() => service.deleteInbox(affected, mail.id), /待办事项/);

  service.tick();
  assert.equal(service.view(affected).inbox.filter((message) => message.type === "trait-compensation").length, 1);
  const selected = mail.payload.traitOffer.traits[0];
  const chosen = service.chooseS4EnhancementTrait(affected, mail.payload.offerId, selected.id);
  assert.ok(card.traitIds.includes(selected.id));
  const resolvedMail = chosen.inbox.find((message) => message.id === mail.id);
  assert.ok(resolvedMail.payload.resolvedAt);
  assert.equal(resolvedMail.payload.chosenTraitId, selected.id);
  assert.doesNotThrow(() => service.deleteInbox(affected, mail.id));
});
test("S4代表卡的多个YDL特性会同时进入联赛首发和默契计算", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("ydl-multi-trait", "YDL Multi Trait");
  join(service, user, "Multi Trait FC");
  const team = service.accountTeam(user.id);
  const playerId = team.preferredStarterIds.find((id) => REAL_PLAYERS.find((player) => player.id === id)?.role !== "GK");
  const card = service.representativeCard(user.id, playerId);
  card.upgradeLevel = 8;
  card.traitIds = ["aerial-beacon", "shadow-marker"];
  const lineup = service.actualLineup(team, 1);
  const positions = service.actualPositions(team, lineup);
  const adjusted = service.chemistryAdjustedLineup(team, lineup, positions);
  const carrier = adjusted.find((player) => player.id === playerId);

  assert.equal(carrier.upgradeLevel, 8);
  assert.deepEqual(carrier.traits, ["aerial-beacon", "shadow-marker"]);
  assert.ok(Number(carrier.leagueChemistryBonus) > 0);
  assert.ok(adjusted.some((player) => player.id !== playerId && Number(player.leagueChemistryBonus) > 0));
});

test("S4强化等级同步提升综合能力但26项单项属性封顶99", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("ydl-enhancement-ability", "Ability Owner");
  join(service, user, "Ability FC");
  const team = service.accountTeam(user.id);
  const playerId = team.preferredStarterIds[0];
  const source = REAL_PLAYERS.find((player) => player.id === playerId);
  const card = service.representativeCard(user.id, playerId);
  card.upgradeLevel = 8;
  const lineup = service.actualLineup(team, 1);
  const positions = service.actualPositions(team, lineup);
  const carrier = service.chemistryAdjustedLineup(team, lineup, positions).find((player) => player.id === playerId);
  const publicPlayer = service.view(user).ownTeam.roster.find((player) => player.id === playerId);
  const publicCard = publicPlayer.cards.find((entry) => entry.id === card.id);

  const expectedOverall = source.overall + 13;
  assert.equal(carrier.overall, expectedOverall);
  assert.equal(carrier.upgradeBonus, 13);
  Object.entries(source.attributes).forEach(([key, value]) => {
    if (Number.isFinite(value)) {
      assert.ok(carrier.attributes[key] >= Math.min(99, value + 13));
      assert.ok(carrier.attributes[key] <= 99);
    }
  });
  assert.equal(publicPlayer.effectiveOverall, expectedOverall);
  assert.equal(publicCard.effectiveOverall, expectedOverall);
  assert.equal(publicCard.upgradeBonus, 13);
});

test("YDL比赛首发只叠加数值最高的两条已触发羁绊", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const team = { ownerId:null };
  const lineup = Array.from({ length:11 }, (_, index) => ({
    ...REAL_PLAYERS[index],
    id:`bond-lineup-${index}`,
    nationality:"西班牙",
    club:"皇家马德里",
    attributes:{ ...REAL_PLAYERS[index].attributes, passing:80 },
  }));
  const adjusted = service.chemistryAdjustedLineup(team, lineup, {});
  assert.ok(adjusted.every((player) => player.ydlBondBonus === .12));
  assert.ok(adjusted.every((player) => ["nationality:西班牙", "club:皇家马德里"].every((id) => player.ydlBondIds.includes(id))));
  assert.ok(adjusted.every((player) => !player.ydlBondIds.includes("structure:united")));
  assert.ok(adjusted.every((player) => player.attributes.passing >= 89.6));
});

test("仅+6至+8强化成功及+7关键等级特性绑定会向其他玩家汇总全服动态", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const observer = account("enhancement-observer", "Enhancement Observer");
  const owner = account("enhancement-owner", "Enhancement Owner");
  join(service, observer, "Observer FC");
  join(service, owner, "Owner FC");
  const ownerTeam = service.accountTeam(owner.id);
  const expectedChances = [70, 55, 40, 25];

  [4, 5, 6, 7].forEach((beforeLevel, index) => {
    const playerId = ownerTeam.rosterIds[index];
    service.grantS4PlayerCardsFromAdmin({ accountId:owner.id, playerId, upgradeLevel:beforeLevel, quantity:2 });
    const [main, material] = service.playerCards(owner.id, playerId).filter((card) => card.upgradeLevel === beforeLevel).slice(0, 2);
    main.traitIds = ["aerial-beacon", ...(beforeLevel >= 7 ? ["shadow-marker"] : [])];
    const view = service.enhanceS4Card(owner, main.id, material.id, false);
    const upgradeLevel = beforeLevel + 1;
    const announcement = service.view(observer).inbox.filter(mail => mail.type === "activity-digest").flatMap(mail => mail.payload.entries).find((message) =>
      message.id.startsWith("enhancement-success:")
      && message.summary.includes(REAL_PLAYERS.find(player => player.id === playerId).name)
      && message.summary.includes(`+${upgradeLevel}`));
    if (upgradeLevel === 5) {
      assert.equal(announcement, undefined);
    } else {
      assert.ok(announcement);
      assert.ok(announcement.summary.includes(owner.nickname));
      assert.match(announcement.summary, new RegExp(`${expectedChances[index]}%`));
      assert.equal(service.view(owner).inbox.some((message) => message.id === announcement.id), false);
    }

    if (upgradeLevel === 7) {
      const trait = view.enhancementResult.traitOffer.traits[0];
      service.chooseS4EnhancementTrait(owner, view.enhancementResult.traitOffer.id, trait.id);
      const traitAnnouncement = service.view(observer).inbox.filter(mail => mail.type === "activity-digest").flatMap(mail => mail.payload.entries).find((message) =>
        message.id.startsWith("enhancement-trait:")
        && message.summary.includes(REAL_PLAYERS.find(player => player.id === playerId).name)
        && message.summary.includes(trait.name));
      assert.ok(traitAnnouncement);
      assert.ok(traitAnnouncement.summary.includes(trait.name));
    }
  });

  const digest = service.view(observer).inbox.filter(message => message.type === "activity-digest");
  assert.equal(digest.length, 1);
  assert.equal(digest[0].payload.entries.filter(message => message.id.startsWith("enhancement-success:")).length, 3);
  assert.equal(digest[0].payload.entries.filter(message => message.id.startsWith("enhancement-trait:")).length, 1);
});

test("S4强化失败在+3以上降级，保卡道具会扣金币并阻止降级", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .999 });
  const user = account("enhancement-failure", "Enhancement Failure");
  join(service, user, "Enhancement Failure FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:4, quantity:4 });
  let cards = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 4).slice(0, 4);
  const unprotected = service.enhanceS4Card(user, cards[0].id, cards[1].id, false);
  assert.equal(unprotected.enhancementResult.success, false);
  assert.equal(unprotected.enhancementResult.afterLevel, 3);
  const balanceBeforeProtection = service.wallet(user.id).balance;
  const protectedResult = service.enhanceS4Card(user, cards[2].id, cards[3].id, true);
  assert.equal(protectedResult.enhancementResult.success, false);
  assert.equal(protectedResult.enhancementResult.afterLevel, 4);
  assert.equal(protectedResult.enhancementResult.protectionUsed, true);
  assert.equal(service.wallet(user.id).balance, balanceBeforeProtection - s4EnhancementProtectionCost(protectedResult.enhancementResult.chance));
});

test("S4强化支持轻量响应且不生成完整联赛视图", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("enhancement-compact", "Enhancement Compact");
  join(service, user, "Enhancement Compact FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:2, quantity:2 });
  const [main, material] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 2).slice(0, 2);

  const result = service.enhanceS4Card(user, main.id, material.id, false, { compact:true });

  assert.equal(result.enhancementResult.success, true);
  assert.equal(result.enhancementResult.card.id, main.id);
  assert.equal(result.enhancementResult.card.upgradeLevel, 3);
  assert.equal(result.removedCardId, material.id);
  assert.equal(result.wallet.balance, service.wallet(user.id).balance);
  assert.equal(result.teams, undefined);
  assert.equal(result.playerDirectory, undefined);
  assert.equal(result.recentMatches, undefined);
});

test("S4强化按requestId幂等返回首次结果且不会重复消耗副卡", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const user = account("enhancement-idempotent", "Enhancement Idempotent");
  join(service, user, "Enhancement Idempotent FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:2, quantity:3 });
  const [main, material, unusedMaterial] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 2).slice(0, 3);
  const options = { compact:true, requestId:"enhancement-request-0001" };

  const first = service.enhanceS4Card(user, main.id, material.id, false, options);
  const repeated = service.enhanceS4Card(user, main.id, material.id, false, options);

  assert.deepEqual(repeated.enhancementResult, first.enhancementResult);
  assert.equal(repeated.removedCardId, material.id);
  assert.equal(service.state.s4Assets.cards[material.id].status, "recycled");
  assert.equal(service.state.s4Assets.cards[unusedMaterial.id].status, "active");
  assert.equal(service.state.ledger.filter((entry) => entry.type === "s4-card-enhancement" && entry.requestId === options.requestId).length, 1);
  assert.throws(() => service.enhanceS4Card(user, main.id, unusedMaterial.id, false, options), /请求标识与原请求不一致/);
  assert.equal(service.state.s4Assets.cards[unusedMaterial.id].status, "active");
});
test("S4批量合卡按等级库存计算上限并返回成功失败统计", () => {
  const successService = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => 0 });
  const successUser = account("batch-enhancement-success", "Batch Enhancement Success");
  join(successService, successUser, "Batch Enhancement FC");
  const playerId = successService.accountTeam(successUser.id).rosterIds[0];
  successService.grantS4PlayerCardsFromAdmin({ accountId:successUser.id, playerId, upgradeLevel:2, quantity:3 });
  const success = successService.batchEnhanceS4Cards(successUser, playerId, 2, 2, 5, { compact:true });
  assert.equal(success.maximumQuantity, 1);
  assert.equal(success.quantity, 1);
  assert.equal(success.chance, 95);
  assert.equal(success.successCount, 1);
  assert.equal(success.failureCount, 0);
  assert.equal(success.finalLevelCounts[3], 1);
  assert.equal(success.finalCardCount, 3);
  assert.equal(successService.state.ledger.filter((entry) => entry.accountId === successUser.id && entry.type === "s4-card-enhancement").length, 0);
  assert.equal(successService.state.ledger.filter((entry) => entry.accountId === successUser.id && entry.type === "s4-card-enhancement-batch").length, 1);
  assert.equal(successService.state.s4Assets.transactions.filter((entry) => entry.fromOwnerId === successUser.id && entry.type === "card-enhancement").length, 0);
  assert.equal(successService.state.s4Assets.transactions.filter((entry) => entry.fromOwnerId === successUser.id && entry.type === "card-enhancement-batch").length, 1);

  const failureService = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .999 });
  const failureUser = account("batch-enhancement-failure", "Batch Enhancement Failure");
  join(failureService, failureUser, "Batch Failure FC");
  const failurePlayerId = failureService.accountTeam(failureUser.id).rosterIds[0];
  failureService.grantS4PlayerCardsFromAdmin({ accountId:failureUser.id, playerId:failurePlayerId, upgradeLevel:2, quantity:4 });
  const failure = failureService.batchEnhanceS4Cards(failureUser, failurePlayerId, 2, 2, 2, { compact:true });
  assert.equal(failure.maximumQuantity, 2);
  assert.equal(failure.quantity, 2);
  assert.equal(failure.successCount, 0);
  assert.equal(failure.failureCount, 2);
  assert.equal(failure.finalLevelCounts[2], 2);
  assert.equal(failure.finalCardCount, 3);
  assert.throws(() => failureService.batchEnhanceS4Cards(failureUser, failurePlayerId, 3, 3, 1, { compact:true }), /预期达到\+4及以上/);
});

test("收藏绑定单卡，单次与批量合成在获得副卡确认前保留全部库存", () => {
  const service=new YellowDogsLeagueService({statePath:null,now:()=>NOW,rng:()=>.1});
  const user=account("fav-owner","收藏测试");
  join(service,user);
  const playerId=service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({accountId:user.id,playerId,upgradeLevel:2,quantity:4});
  const copies=service.playerCards(user.id,playerId).filter(card=>card.upgradeLevel===2);
  const [main,other,material]=copies;
  for(const card of [main,other,material])service.setS4CardFavorite(user,card.id,true);
  assert.throws(()=>service.setS4CardFavorite(account("other","其他"),main.id,false),/自己持有/);
  const roster=service.view(user).ownTeam.roster.find(p=>p.id===playerId);
  assert.equal(roster.cards.filter(c=>c.favorite).length,3);
  const before=JSON.stringify(service.playerCards(user.id,playerId));
  assert.throws(()=>service.enhanceS4Card(user,main.id,material.id),e=>e.details[0].id===material.id);
  let ids;
  assert.throws(()=>service.batchEnhanceS4Cards(user,playerId,2,2,2),e=>{
    ids=e.details.map(c=>c.id);return e.code==='FAVORITE_MATERIAL_CONFIRMATION'&&ids.length===1;
  });
  assert.equal(JSON.stringify(service.playerCards(user.id,playerId)),before);
  const done=service.batchEnhanceS4Cards(user,playerId,2,2,2,{compact:true,confirmedFavoriteIds:ids});
  assert.equal(done.quantity,2);
  assert.equal(service.state.s4Assets.cards[ids[0]].status,'recycled');
  const remaining=service.playerCards(user.id,playerId).filter(c=>c.favorite);
  assert.equal(remaining.length,2);
  service.setS4CardFavorite(user,remaining[0].id,false);
  assert.equal(remaining[0].favorite,false);
});

test("低强化收藏卡优先进入战术板和锁定开球输入，取消收藏回落到可用卡", async () => {
  const {createSourceSnapshot} = await import('../versus/v4-adapter/source-snapshot.js');
  const {compileRealMatch} = await import('../versus/v4-adapter/compile-match.js');
  const {YDL_TRAIT_CARDS} = await import('../versus/trait-pool.js');
  const service = new YellowDogsLeagueService({statePath:null,now:()=>NOW,rng:()=>.35});
  const user=account("favorite-lineup","战术板收藏测试");
  join(service,user);
  const team=service.accountTeam(user.id), playerId=team.preferredStarterIds.find(id=>service.playerCards(user.id,id)[0]?.specialAttributes);
  const low=service.playerCards(user.id,playerId)[0];
  service.grantS4PlayerCardsFromAdmin({accountId:user.id,playerId,upgradeLevel:4,quantity:1});
  const high=service.representativeCard(user.id,playerId);
  assert.equal(high.upgradeLevel,4);
  const delta=service.setS4CardFavorite(user,low.id,true);
  assert.equal(delta.s4PlayerDeltas[0].activeCardId,low.id);
  const view=service.view(user).ownTeam.roster.find(p=>p.id===playerId);
  assert.equal(view.activeCardId,low.id);
  assert.equal(view.upgradeLevel,low.upgradeLevel);
  const fixture=service.state.rounds[0].fixtures.find(f=>[f.homeId,f.awayId].includes(team.id));
  const snapshot=createSourceSnapshot({league:service.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS});
  const {input}=compileRealMatch(snapshot,{...fixture,fixtureId:'favorite-lineup-test',seed:'favorite-lineup',duration:60});
  const locked=input.teams[Number(fixture.awayId===team.id)].players.find(p=>p.id===playerId);
  assert.equal(locked.matchCardId,low.id);
  service.setS4CardFavorite(user,high.id,true);
  assert.equal(service.representativeCard(user.id,playerId).id,high.id);
  service.setS4CardFavorite(user,high.id,false);
  assert.equal(service.representativeCard(user.id,playerId).id,low.id);
  service.setS4CardFavorite(user,low.id,false);
  assert.equal(service.representativeCard(user.id,playerId).id,high.id);
  assert.equal(locked.matchCardId,low.id);
});

test("S4强化在+3以后每级增加2点总评且单项属性仍受99上限约束", () => {
  const ordinary = { overall:98 };
  const legend = { overall:70, grade:"S", legendary:true };
  const bonuses = Array.from({ length:9 }, (_, level) => s4EffectiveOverall(legend, level) - legend.overall);
  assert.deepEqual(bonuses, [0, 1, 2, 3, 5, 7, 9, 11, 13]);
  assert.equal(s4EffectiveOverall(ordinary, 8), ordinary.overall + 13);
  assert.equal(s4EffectiveOverall(legend, 8), legend.overall + 13);
});

test("S4非百分百强化均可使用防爆，价格按失败概率计算", () => {
  const previousBaseCost = Math.ceil(((100 - 70) ** 2 * .7) / 100) * 100;
  assert.equal(s4EnhancementProtectionCost(70), Math.ceil(previousBaseCost * .75));
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .999 });
  const user = account("enhancement-low-protection", "Low Protection");
  join(service, user, "Low Protection FC");
  const playerId = service.accountTeam(user.id).rosterIds[0];
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:2, quantity:1 });
  service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:1, quantity:1 });
  const [main] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 2);
  const [material] = service.playerCards(user.id, playerId).filter((card) => card.upgradeLevel === 1);
  const chance = s4EnhancementChance(2, 1);
  const balanceBefore = service.wallet(user.id).balance;
  const result = service.enhanceS4Card(user, main.id, material.id, true);

  assert.ok(chance < 100);
  assert.equal(result.enhancementResult.protectionUsed, true);
  assert.equal(result.enhancementResult.afterLevel, 2);
  assert.equal(service.wallet(user.id).balance, balanceBefore - s4EnhancementProtectionCost(chance));
});

test("所有非传奇基础卡回收价均低于对应私有池卡包价格", () => {
  const packPriceByPool = {
    ATT:S4_PACK_PRICES["private-att"],
    MID:S4_PACK_PRICES["private-mid"],
    DEF:S4_PACK_PRICES["private-def"],
    GK:S4_PACK_PRICES["private-gk"],
  };
  REAL_PLAYERS.filter((player) => player.grade !== "S" && !isXPlayer(player)).forEach((player) => {
    const referenceValue = s4BaseCardReferenceValue(player);
    const recoveryValue = Math.floor(referenceValue * S4_ECONOMY.singleCardRecoveryRate);
    assert.ok(recoveryValue < packPriceByPool[player.pool], `${player.name}的回收价${recoveryValue}不应覆盖卡包成本${packPriceByPool[player.pool]}`);
  });
});

test("S4单卡与所有权采用独立参考价格曲线", () => {
  const grades = ["A", "B", "C"];
  grades.forEach((grade) => {
    const players = REAL_PLAYERS.filter((player) => player.grade === grade);
    players.forEach((player) => assert.ok(s4OwnershipReferenceValue(player) > s4BaseCardReferenceValue(player)));
  });
  const bestA = REAL_PLAYERS.filter((player) => player.grade === "A").sort((left, right) => right.overall - left.overall)[0];
  assert.equal(s4BaseCardReferenceValue(bestA), 3400);
  assert.equal(s4OwnershipReferenceValue(bestA), 8200);
});

test("S4强化概率区分稳妥同级卡和娱乐式低级副卡", () => {
  const triangle = Array.from({ length:8 }, (_, mainLevel) => Array.from({ length:mainLevel + 1 }, (_, materialLevel) => s4EnhancementChance(mainLevel, materialLevel)));
  assert.deepEqual(triangle, [
    [100],
    [60, 100],
    [34, 57, 95],
    [18, 31, 51, 85],
    [9, 15, 25, 42, 70],
    [4, 7, 12, 20, 33, 55],
    [2, 3, 5, 9, 14, 24, 40],
    [1, 1, 2, 3, 5, 9, 15, 25],
  ]);
});

test("scheduled player fixtures are broadcast live and finalize after match time", async () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime });
  const user = account("live-owner", "Live Owner");
  join(service, user, "Live FC");
  assert.equal(service.startScheduledRound(), true);
  const broadcasts = service.broadcasts();
  assert.equal(broadcasts.length, 8);
  assert.equal(broadcasts[0].code.startsWith("YDL-"), true);
  const watched = service.watch(broadcasts[0].code, "Viewer");
  assert.equal(watched.broadcast.live, true);
  assert.equal(watched.broadcast.spectators.length, 1);
  currentTime += 4 * 60 * 1000;
  assert.equal(service.state.season.currentRound, 0);
  service.advanceLiveRound(currentTime, {maximumMatches:8, maximumChainsPerMatch:Infinity});
  await service.flushLiveSettlementJobs();
  assert.deepEqual(service.broadcasts(), []);
  const finalView = service.watchView(broadcasts[0].code, watched.spectatorToken);
  assert.equal(finalView.live, false);
  assert.equal(finalView.match.report?.score.join(":"), finalView.match.score.join(":"));
  assert.ok(finalView.matchId);
  assert.deepEqual(service.leaveWatch(broadcasts[0].code, watched.spectatorToken), { left:true });
  assert.equal(service.state.season.currentRound, 1);
  assert.equal(service.state.matches.length, 8);
});

test("杯赛十六强抽签覆盖全部球队并生成两个对调主客的回合", () => {
  const service = new YellowDogsLeagueService({statePath:null, now:() => NOW, rng:() => .37});
  startLegacyKnockoutCup(service);
  const cup = service.state.cup;
  assert.equal(cup.format, "knockout-16-v1");
  assert.equal(cup.stage, "roundOf16");
  assert.equal(cup.leagueRounds.length, 0);
  const ties = cup.knockout.roundOf16;
  assert.equal(ties.length, 8);
  assert.deepEqual(ties.flatMap(tie => tie.teams).sort(), service.state.teams.map(team => team.id).sort());
  for (const tie of ties) {
    assert.deepEqual(tie.legs.map(({homeId, awayId}) => [homeId, awayId]), [tie.teams, [...tie.teams].reverse()]);
  }
  assert.deepEqual(cup.events[0].fixtureIds, ties.map(tie => tie.legs[0].id));
});

test("十六强按两回合总比分或点球晋级，八强按签位配对", () => {
  const service = new YellowDogsLeagueService({statePath:null, now:() => NOW, rng:() => .37});
  const user = account("cup-bracket", "Cup Manager");
  join(service, user);
  startLegacyKnockoutCup(service);
  const cup = service.state.cup, ties = cup.knockout.roundOf16;
  const finishLeg = (leg) => {
    const event = cup.events.find(e => e.stage === "roundOf16" && e.leg === leg);
    for (const [i, tie] of ties.entries()) {
      const fixture = tie.legs[leg - 1];
      // In the first tie each team wins 1–0; the second home team wins on penalties.
      const score = leg === 1 || i === 0 ? [1,0] : [0,1];
      Object.assign(fixture, {status:"complete", score, winnerId:score[0] > score[1] ? fixture.homeId : fixture.awayId});
      if (i === 0 && leg === 2) fixture.penalties = [5,4];
    }
    service.completeCupEvent(event);
  };
  finishLeg(1);
  assert.equal(cup.knockout.quarterfinals.length, 0);
  finishLeg(2);
  const winners = ties.map((tie, i) => tie.teams[i === 0 ? 1 : 0]);
  assert.deepEqual(ties.map(tie => tie.winnerId), winners);
  assert.deepEqual(cup.knockout.quarterfinals.flatMap(tie => tie.teams), winners);
  assert.ok(cup.knockout.quarterfinals.every(tie => tie.legs.length === 2));
  assert.ok(!service.s4PackInventory(user.id).some(pack => pack.source === "cup-league-qualification"));
});

test("杯赛联赛阶段允许平局且排名依次比较积分、净胜球、进球数和初始种子", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  service.startCup();
  service.state.cup.format = "league-v1";
  const [firstId, secondId, thirdId, fourthId] = service.state.cup.participants;
  Object.values(service.state.cup.table).forEach((table) => Object.assign(table, { played:9, won:0, drawn:9, lost:0, goalsFor:9, goalsAgainst:9, points:9 }));
  Object.assign(service.state.cup.table[firstId], { points:12, goalsFor:12, goalsAgainst:10 });
  Object.assign(service.state.cup.table[secondId], { points:12, goalsFor:11, goalsAgainst:9 });
  Object.assign(service.state.cup.table[thirdId], { points:12, goalsFor:13, goalsAgainst:12 });
  Object.assign(service.state.cup.table[fourthId], { points:12, goalsFor:12, goalsAgainst:11 });
  const standings = service.cupStandings();
  assert.deepEqual(standings.slice(0, 4).map((entry) => entry.id), [firstId, secondId, thirdId, fourthId]);
  assert.equal(standings.every((entry) => entry.played === entry.won + entry.drawn + entry.lost), true);
});

test("杯赛八强和半决赛保持两回合，决赛保持单场决胜", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  service.startCup();
  const ids = service.state.cup.participants.slice(0, 8);
  const quarterfinals = service.createKnockoutStage("quarterfinals", ids);
  const semifinals = service.createKnockoutStage("semifinals", ids.slice(0, 4));
  const final = service.createKnockoutStage("final", ids.slice(0, 2));
  assert.equal(quarterfinals.length, 4);
  assert.equal(quarterfinals.every((tie) => tie.legs.length === 2), true);
  assert.equal(semifinals.length, 2);
  assert.equal(semifinals.every((tie) => tie.legs.length === 2), true);
  assert.equal(final.length, 1);
  assert.equal(final[0].legs.length, 1);
});

test("杯赛淘汰赛和决赛全程排除超级雷暴", () => {
  for (const stage of ["quarterfinals", "semifinals", "final"]) {
    const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
    const user = account(`cup-weather-${stage}`, `Cup Weather ${stage}`);
    join(service, user, `Cup Weather ${stage} FC`);
    const team = service.accountTeam(user.id);
    const opponent = service.state.teams.find((entry) => entry.id !== team.id);
    service.startCup();
    service.state.cup.events = [];
    service.state.cup.knockout = { quarterfinals:[], semifinals:[], final:[] };
    service.createKnockoutStage(stage, [team.id, opponent.id]);
    service.fixtureConditions = () => ({ weather:{ key:"superStorm" }, referee:{ key:"standard" } });

    assert.equal(service.startScheduledCupEvent(), true);
    assert.equal(service.state.liveCupRound.matches[0].match.environment.weather, "storm");
    assert.equal(service.state.liveCupRound.matches[0].match.superStormStopMinute, null);
  }
});

test("杯赛各轮晋级分档发包且冠亚军自动获得传奇自选强化礼包", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("cup-reward-owner", "Cup Reward Manager");
  join(service, user, "Cup Reward FC");
  const runnerUser = account("cup-runner-reward-owner", "Cup Runner Reward Manager");
  join(service, runnerUser, "Cup Runner Reward FC");
  const team = service.accountTeam(user.id);
  const runnerTeam = service.accountTeam(runnerUser.id);
  service.startCup();
  const leagueEvent = service.state.cup.events[0];
  assert.equal(service.view(user).s4Packs.inventory.some((item) => item.source === "cup"), false);

  const fixture = service.cupEventFixtures(leagueEvent).find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const home = service.state.teams.find((entry) => entry.id === fixture.homeId);
  const away = service.state.teams.find((entry) => entry.id === fixture.awayId);
  const record = { id:"cup-mail-test", round:leagueEvent.round, homeId:home.id, awayId:away.id, homeName:home.name, awayName:away.name, score:[2, 1], formations:[], report:{} };
  service.createCupMatchInbox(home, away, record, leagueEvent);
  const report = service.view(user).inbox.find((message) => message.matchId === record.id && message.type === "matchweek");
  assert.ok(report);
  assert.equal(report.type, "matchweek");
  assert.equal(report.payload.competition, "cup");
  assert.equal(report.payload.stage, leagueEvent.stage);
  assert.equal(report.payload.results[0].id, record.id);

  const balanceBeforeRewards = service.wallet(user.id).balance;
  assert.equal(service.grantCupReward(team.id, { id:"cup-league-9", stage:"league", round:9, leg:1 }, "advance"), null);
  const roundOf16 = { id:"cup-roundOf16-leg2", stage:"roundOf16", round:1, leg:2 };
  const firstAdvance = service.grantCupReward(team.id, roundOf16, "advance");
  assert.equal(firstAdvance.packType, "public-random");
  assert.equal(firstAdvance.quantity, 1);
  assert.equal(service.grantCupReward(team.id, roundOf16, "advance"), null);
  const advance = service.grantCupReward(team.id, { id:"cup-quarterfinals-leg2", stage:"quarterfinals", round:5, leg:2 }, "advance");
  assert.ok(advance);
  assert.equal(advance.type, "cup-pack-reward");
  assert.equal(advance.packType, "cup-private-position");
  assert.equal(advance.quantity, 1);
  const packOffer = service.openS4Pack(user, advance.packIds[0]).s4Packs.offer;
  assert.ok(packOffer.positions.length);
  assert.deepEqual(packOffer.players, []);
  assert.throws(() => service.chooseS4Pack(user, packOffer.id, team.rosterIds[0]), /位置/);
  const beforeRights = structuredClone(service.state.s4Assets.ownerships);
  const result = service.chooseS4Pack(user, packOffer.id, packOffer.positions[0]).packOpening;
  assert.equal(result.card.upgradeLevel, 0);
  assert.equal(result.player.pool, packOffer.positions[0]);
  assert.equal(beforeRights[result.player.id], user.id);
  assert.deepEqual(service.state.s4Assets.ownerships, beforeRights);
  assert.equal(service.s4PackInventory(user.id).filter((item) => item.source === "cup").length, 2);
  const semifinalAdvance = service.grantCupReward(team.id, { id:"cup-semifinals-leg2", stage:"semifinals", round:6, leg:2 }, "advance");
  assert.equal(semifinalAdvance.quantity, 2);
  assert.equal(semifinalAdvance.packType, "public-random");
  const finalEvent = { id:"cup-final-leg1", stage:"final", round:7, leg:1 };
  const champion = service.grantCupReward(team.id, finalEvent, "champion");
  const runnerUp = service.grantCupReward(runnerTeam.id, finalEvent, "runnerUp");
  assert.equal(champion.packType, "admin-legend-choice-plus2");
  assert.equal(champion.quantity, 1);
  assert.equal(runnerUp.packType, "admin-legend-choice-plus1");
  assert.equal(runnerUp.quantity, 1);
  assert.equal(service.wallet(user.id).balance, balanceBeforeRewards);
  assert.equal(service.s4PackInventory(user.id).filter((item) => item.source === "cup").length, 4);
  assert.equal(service.view(user).s4Packs.inventory.filter((item) => item.packType === "admin-legend-choice-plus2").length, 1);
  assert.equal(service.view(runnerUser).s4Packs.inventory.filter((item) => item.packType === "admin-legend-choice-plus1").length, 1);
  assert.equal(service.grantCupReward(team.id, finalEvent, "champion"), null);
  assert.equal(service.grantCupReward(runnerTeam.id, finalEvent, "runnerUp"), null);
  assert.equal(service.wallet(user.id).balance, balanceBeforeRewards);
  assert.equal(service.view(user).inbox.filter((message) => message.id.startsWith("cup-reward:")).length, 4);
  assert.equal(service.view(runnerUser).inbox.filter((message) => message.id.startsWith("cup-reward:")).length, 1);
  service.state.season.id += "-next";
  assert.equal(service.grantCupReward(team.id, roundOf16, "advance").quantity, 1);
});

test("杯赛决赛完成时把冠军和另一支决赛队分别送入冠亚军奖励结算", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const championUser = account("cup-final-champion", "Cup Final Champion");
  const runnerUser = account("cup-final-runner", "Cup Final Runner");
  join(service, championUser, "Cup Final Champion FC");
  join(service, runnerUser, "Cup Final Runner FC");
  const champion = service.accountTeam(championUser.id);
  const runner = service.accountTeam(runnerUser.id);
  const event = { id:"cup-final-leg1", stage:"final", round:12, leg:1, status:"running", fixtureIds:[] };
  const tie = {
    id:"cup-final-1",
    stage:"final",
    teams:[champion.id, runner.id],
    winnerId:null,
    legs:[{ id:"cup-final-1-leg1", number:1, winnerId:champion.id, score:[2, 1], status:"complete" }],
  };
  service.state.cup = {
    ...service.state.cup,
    status:"active",
    stage:"final",
    events:[event],
    knockout:{ quarterfinals:[], semifinals:[], final:[tie] },
  };
  service.advanceCupAvailability = () => {};
  service.distributePredictionProfit = () => {};
  service.settleBallonDor = () => null;
  service.ensureSeasonFinalTournament = () => null;
  const rewards = [];
  service.grantCupReward = (teamId, rewardEvent, kind) => rewards.push({ teamId, eventId:rewardEvent.id, kind });

  service.completeCupEvent(event);

  assert.deepEqual(rewards, [
    { teamId:champion.id, eventId:event.id, kind:"champion" },
    { teamId:runner.id, eventId:event.id, kind:"runnerUp" },
  ]);
  assert.equal(service.state.cup.status, "completed");
  assert.equal(service.state.cup.championId, champion.id);
});

test("television lists every fixture in the next scheduled league round", () => {
  let currentTime = NOW;
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime });
  service.state.season.nextRoundAt = currentTime + 60_000;
  const upcoming = service.upcomingBroadcasts();
  assert.equal(upcoming.length, 8);
  assert.ok(upcoming.every((fixture) => fixture.competition === "league" && fixture.startsAt === currentTime + 60_000));
  assert.ok(upcoming.every((fixture) => fixture.homeName && fixture.awayName));
});

test("真人玩家可通过邮件接受友谊赛并排入最近的05分钟档及全服直播预告", () => {
  let now = Date.parse("2026-07-23T10:01:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const inviter = account("friendly-inviter", "邀请方");
  const receiver = account("friendly-receiver", "接收方");
  const observer = account("friendly-observer", "观众");
  join(service, inviter, "邀请方球队");
  join(service, receiver, "接收方球队");
  join(service, observer, "观众球队");
  const inviterTeam = service.accountTeam(inviter.id);
  const receiverTeam = service.accountTeam(receiver.id);

  assert.throws(() => service.createFriendlyInvitation(inviter, service.state.teams.find((team) => !team.ownerId).id), /真人玩家/);
  service.createFriendlyInvitation(inviter, receiverTeam.id);
  const invitation = service.state.friendlyInvitations.at(-1);
  assert.ok(service.view(receiver).inbox.some((message) => message.type === "friendly-invite" && message.payload.friendlyInvitationId === invitation.id));

  service.resolveFriendlyInvitation(receiver, invitation.id, "accept");
  const fixture = service.state.friendlyFixtures.at(-1);
  assert.equal(new Date(fixture.startsAt).getMinutes(), 5);
  assert.equal(service.view(inviter).schedule.fixtures.some((entry) => entry.competition === "friendly" && entry.opponentId === receiverTeam.id), true);
  const nextOpponent = service.view(inviter).report.nextOpponent;
  assert.equal(nextOpponent.competition, "friendly");
  assert.deepEqual(nextOpponent.weather, service.fixtureConditions(fixture,0,{competitionMode:"friendly"}).weather);
  assert.deepEqual(nextOpponent.referee, service.fixtureConditions(fixture,0,{competitionMode:"friendly"}).referee);
  assert.equal(service.inbox(service.accountTeam(observer.id)).some(message => message.type === "activity-digest" && message.payload.entries.some(entry => entry.id.startsWith("friendly-scheduled:" + fixture.id + ":") && entry.destination === "television")), true);
  assert.equal(service.teamDetail(inviter, receiverTeam.id).canInviteFriendly, true);
  assert.equal(service.teamDetail(inviter, service.state.teams.find((team) => !team.ownerId).id).canInviteFriendly, false);
  assert.equal(inviterTeam.ownerId, inviter.id);
});

test("休赛期友谊赛使用五分钟档且同一玩家多场比赛至少间隔五分钟", () => {
  let now = Date.parse("2026-07-23T10:36:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  service.state.season.status = "completed";
  const firstTeamId = service.state.teams[0].id;
  const secondTeamId = service.state.teams[1].id;
  const thirdTeamId = service.state.teams[2].id;

  const firstStartsAt = service.nextAvailableFriendlySlot([firstTeamId, secondTeamId]);
  assert.equal(firstStartsAt, Date.parse("2026-07-23T10:40:00+08:00"));
  service.state.friendlyFixtures.push({ id:"offseason-friendly-1", homeId:firstTeamId, awayId:secondTeamId, startsAt:firstStartsAt, status:"scheduled" });
  assert.equal(service.nextAvailableFriendlySlot([firstTeamId, thirdTeamId]), Date.parse("2026-07-23T10:45:00+08:00"));

  now = Date.parse("2026-07-23T10:56:00+08:00");
  assert.equal(service.nextAvailableFriendlySlot([secondTeamId, thirdTeamId]), Date.parse("2026-07-23T11:00:00+08:00"));

  service.state.friendlyFixtures.push({ id:"offseason-friendly-complete", homeId:thirdTeamId, awayId:secondTeamId, startsAt:Date.parse("2026-07-23T11:00:00+08:00"), status:"complete" });
  assert.equal(service.nextAvailableFriendlySlot([firstTeamId, thirdTeamId]), Date.parse("2026-07-23T11:05:00+08:00"));
});

test("联赛进行期间同一玩家友谊赛仍至少间隔十分钟", () => {
  const now = Date.parse("2026-07-23T10:06:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  service.state.season.status = "active";
  const firstTeamId = service.state.teams[0].id;
  const secondTeamId = service.state.teams[1].id;
  const thirdTeamId = service.state.teams[2].id;
  const firstStartsAt = service.nextAvailableFriendlySlot([firstTeamId, secondTeamId]);
  assert.equal(firstStartsAt, Date.parse("2026-07-23T10:10:00+08:00"));
  service.state.friendlyFixtures.push({ id:"in-season-friendly-1", homeId:firstTeamId, awayId:secondTeamId, startsAt:firstStartsAt, status:"scheduled" });
  assert.equal(service.nextAvailableFriendlySlot([firstTeamId, thirdTeamId]), Date.parse("2026-07-23T10:25:00+08:00"));
});

test("AI对战休赛期可复制玩家阵容与站位镜像但不复制目标玩家打法", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const challenger = account("mirror-challenger", "镜像挑战者");
  const target = account("mirror-target", "Akira");
  join(service, challenger, "镜像挑战队");
  join(service, target, "Akira球队");
  const targetTeam = service.accountTeam(target.id);
  targetTeam.tacticalPlans = {
    opening:{ tactic:"allOutAttack", style:"roughPlay", positionPreset:"position1" },
    leading:{ tactic:"parkBus", style:"lowBlock", positionPreset:"position2" },
    trailing:{ tactic:"positive", style:"highPress", positionPreset:"position3" },
  };
  const submittedPlans = {
    opening:{ tactic:"balanced", style:"possession" },
    leading:{ tactic:"defensive", style:"counterAttack" },
    trailing:{ tactic:"allOutAttack", style:"wingPlay" },
  };

  service.state.season.status = "completed";
  const result = service.createAiTraining(challenger, { mirrorTeamId:targetTeam.id, tacticalPlans:submittedPlans });
  const mirrored = service.liveAiTrainings.get(result.broadcast.code).match.teams[1];
  assert.equal(mirrored.name, "Akira玩家镜像");
  assert.deepEqual(mirrored.players.filter((player) => player.active).map((player) => player.id), targetTeam.preferredStarterIds);
  assert.deepEqual(mirrored.positionPresets, targetTeam.positionPresets);
  assert.equal(mirrored.tacticalPlans.opening.tactic, submittedPlans.opening.tactic);
  assert.equal(mirrored.tacticalPlans.opening.style, submittedPlans.opening.style);
  assert.notEqual(mirrored.tacticalPlans.opening.style, targetTeam.tacticalPlans.opening.style);

  service.endAiTraining(challenger, result.broadcast.code);
  service.state.season.status = "active";
  assert.throws(() => service.createAiTraining(challenger, { mirrorTeamId:targetTeam.id, tacticalPlans:submittedPlans }), /仅在休赛期开放/);
});

test("发起友谊赛支持轻量响应且不构建完整联赛视图", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const inviter = account("friendly-compact-a", "轻量邀请方");
  const receiver = account("friendly-compact-b", "轻量接收方");
  join(service, inviter, "轻量邀请队");
  join(service, receiver, "轻量接收队");
  const fullView = service.view;
  service.view = () => { throw new Error("轻量邀请不应构建完整联赛视图"); };
  const result = service.createFriendlyInvitation(inviter, service.accountTeam(receiver.id).id, { compact:true });
  service.view = fullView;

  assert.equal(result.friendlyInvitations.length, 1);
  assert.equal(result.friendlyInvitations[0].status, "pending");
  assert.equal(typeof result.updatedAt, "number");
  assert.equal(Object.hasOwn(result, "playerDirectory"), false);
  assert.equal(Object.hasOwn(result, "ownTeam"), false);
});

test("友谊赛邀请两小时后自动过期且无法再接受", () => {
  let now = Date.parse("2026-07-23T10:01:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const inviter = account("friendly-expiry-a", "超时邀请方");
  const receiver = account("friendly-expiry-b", "超时接收方");
  join(service, inviter, "超时邀请队");
  join(service, receiver, "超时接收队");
  const receiverTeam = service.accountTeam(receiver.id);

  service.createFriendlyInvitation(inviter, receiverTeam.id);
  const invitation = service.state.friendlyInvitations.at(-1);
  const invitationMail = service.view(receiver).inbox.find((message) => message.payload?.friendlyInvitationId === invitation.id);
  assert.equal(invitation.expiresAt, invitation.createdAt + 2 * 60 * 60 * 1000);
  now = invitation.expiresAt - 1;
  assert.equal(service.view(receiver).friendlyInvitations.at(-1).status, "pending");
  assert.equal(service.inboxMessageDeletable(invitationMail), false);

  now = invitation.expiresAt;
  service.tick();
  assert.equal(invitation.status, "expired");
  assert.equal(service.view(receiver).friendlyInvitations.at(-1).status, "expired");
  assert.equal(service.inboxMessageDeletable(invitationMail), true);
  assert.equal(service.state.friendlyFixtures.length, 0);

  now += 1;
  service.createFriendlyInvitation(inviter, receiverTeam.id);
  const racedInvitation = service.state.friendlyInvitations.at(-1);
  now = racedInvitation.expiresAt;
  assert.throws(() => service.resolveFriendlyInvitation(receiver, racedInvitation.id, "accept"), /超过两小时/);
  assert.equal(racedInvitation.status, "expired");
  assert.equal(service.state.friendlyFixtures.length, 0);
});

test("友谊赛以100体力直播且结算不消耗体力或累计停赛，只保留伤病", async () => {
  let now = Date.parse("2026-07-23T10:01:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const inviter = account("friendly-state-a", "友谊甲");
  const receiver = account("friendly-state-b", "友谊乙");
  join(service, inviter, "友谊甲队");
  join(service, receiver, "友谊乙队");
  const home = service.accountTeam(inviter.id);
  const away = service.accountTeam(receiver.id);
  const homeBalance = service.wallet(inviter.id).balance;
  const awayBalance = service.wallet(receiver.id).balance;
  const starterId = home.preferredStarterIds[0];
  home.playerState[starterId].fitness = 48;

  service.createFriendlyInvitation(inviter, away.id);
  service.resolveFriendlyInvitation(receiver, service.state.friendlyInvitations.at(-1).id, "accept");
  const fixture = service.state.friendlyFixtures.at(-1);
  now = fixture.startsAt;
  service.tick();
  const live = service.state.liveFriendlies[0];
  assert.equal(live.match.version, 2);
  assert.equal(live.match.engineVersion, "3.3.0");
  const liveStarter = live.match.teams[0].players.find((player) => player.id === starterId);
  assert.equal(liveStarter.state.fitness, 100);
  assert.equal(service.broadcasts().some((entry) => entry.code === live.code && entry.competition === "YDL友谊赛"), true);

  live.match.teams[0].players.forEach((player) => { player.state.fitness = 5; player.matchStats.redCards = 1; });
  liveStarter.injury = { type:"test", injuryRounds:2 };
  live.match.report = { score:[1, 0], teams:live.match.teams.map((team) => ({ ...team, players:team.players.map((player) => ({ ...player, fitness:player.state.fitness, stats:{ ...player.matchStats } })) })) };
  service.advanceLiveFriendlies(now);
  await service.flushLiveSettlementJobs();

  assert.equal(home.playerState[starterId].fitness, 48);
  assert.equal(home.playerState[starterId].suspension ?? 0, 0);
  assert.equal(home.playerState[starterId].cupSuspension ?? 0, 0);
  assert.equal(home.playerState[starterId].injuryRounds, 2);
  assert.equal(fixture.status, "complete");
  assert.equal(service.state.matches.at(-1).competition, "friendly");
  assert.equal(service.wallet(inviter.id).balance, homeBalance);
  assert.equal(service.wallet(receiver.id).balance, awayBalance);
  assert.equal(service.state.ledger.some((entry) => entry.type === "league-match-reward" && entry.matchId === fixture.matchId), false);
});

test("休赛期友谊赛保留比赛内伤退但不形成正式伤停", async () => {
  let now = Date.parse("2026-07-23T10:01:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => now, rng:() => .37 });
  const inviter = account("offseason-friendly-a", "休赛期友谊甲");
  const receiver = account("offseason-friendly-b", "休赛期友谊乙");
  join(service, inviter, "休赛期友谊甲队");
  join(service, receiver, "休赛期友谊乙队");
  const home = service.accountTeam(inviter.id);
  const away = service.accountTeam(receiver.id);
  const starterId = home.preferredStarterIds[0];
  service.state.season.status = "completed";

  service.createFriendlyInvitation(inviter, away.id);
  service.resolveFriendlyInvitation(receiver, service.state.friendlyInvitations.at(-1).id, "accept");
  const fixture = service.state.friendlyFixtures.at(-1);
  now = fixture.startsAt;
  service.tick();
  const live = service.state.liveFriendlies[0];
  const liveStarter = live.match.teams[0].players.find((player) => player.id === starterId);
  assert.equal(fixture.offseason, true);
  liveStarter.injury = { type:"test", injuryRounds:2 };
  live.match.report = { score:[1, 0], teams:live.match.teams.map((team) => ({ ...team, players:team.players.map((player) => ({ ...player, fitness:player.state.fitness, stats:{ ...player.matchStats } })) })) };
  service.state.season.status = "active";

  service.advanceLiveFriendlies(now);
  await service.flushLiveSettlementJobs();

  const record = service.state.matches.at(-1);
  const reportedStarter = record.report.teams[0].players.find((player) => player.id === starterId);
  assert.deepEqual(reportedStarter.injury, { type:"test", injuryRounds:2 });
  assert.equal(home.playerState[starterId].injuryRounds ?? 0, 0);
  assert.equal(fixture.status, "complete");
  assert.equal(record.competition, "friendly");
});

test("league and cup suspensions are isolated while injuries remain shared", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("discipline-owner", "Discipline Manager");
  join(service, user, "Discipline FC");
  const team = service.accountTeam(user.id);
  const starterId = team.preferredStarterIds.find((id) => team.rosterIds.some((candidate) => !team.preferredStarterIds.includes(candidate) && REAL_PLAYERS.find((player) => player.id === candidate)?.pool === REAL_PLAYERS.find((player) => player.id === id)?.pool));
  team.playerState[starterId].cupSuspension = 1;
  assert.equal(service.selectActualLineup(team, 1, "league").lineup.some((player) => player.id === starterId), true);
  assert.equal(service.selectActualLineup(team, 1, "cup").lineup.some((player) => player.id === starterId), false);
  team.playerState[starterId].injuryRounds = 1;
  assert.equal(service.selectActualLineup(team, 1, "league").lineup.some((player) => player.id === starterId), false);
  assert.equal(service.selectActualLineup(team, 1, "cup").lineup.some((player) => player.id === starterId), false);
});

test("杯赛事件会消费已有伤停但不会立即消费本轮新增伤停", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("cup-injury-clock", "Cup Injury Clock");
  join(service, user, "Cup Injury Clock FC");
  const team = service.accountTeam(user.id);
  const [recoveringId, newlyInjuredId] = team.rosterIds;
  team.playerState[recoveringId].injuryRounds = 1;
  team.playerState[newlyInjuredId].injuryRounds = 2;
  service.cupNewUnavailable = new Set([`${team.id}:${newlyInjuredId}:injury`]);

  service.advanceCupAvailability();

  assert.equal(team.playerState[recoveringId].injuryRounds, 0);
  assert.equal(team.playerState[newlyInjuredId].injuryRounds, 2);
});

test("杯赛直播轮次保存新增伤停集合供服务重启后续算", (t) => {
  const dir = mkdtempSync(path.join(process.cwd(), ".tmp-cup-availability-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const statePath = path.join(dir, "league.json");
  const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
  const user = account("cup-injury-persistence", "Cup Injury Persistence");
  join(service, user, "Cup Injury Persistence FC");
  service.startCup();
  service.state.cup.nextRoundAt = NOW;

  // Force one public red card in an AI fixture so the recovery assertion also covers a non-empty checkpoint.
  const finalize = service.finalizeCupFixture.bind(service);
  let suspended;
  t.mock.method(service, "finalizeCupFixture", (fixture, event, match) => {
    if (!suspended) {
      const player = match.report.teams[0].players[0];
      player.stats.redCards = 1;
      suspended = {teamId:fixture.homeId, playerId:player.id};
    }
    return finalize(fixture, event, match);
  });
  assert.equal(service.startScheduledCupEvent(), true);
  const key = [suspended.teamId, suspended.playerId, "suspension"].join(":");
  const checkpoint = service.state.liveCupRound.newUnavailable;
  assert.ok(checkpoint.includes(key));
  const reopened = new YellowDogsLeagueService({statePath, backupDir:null, now:() => NOW});
  assert.deepEqual(reopened.state.liveCupRound.newUnavailable, checkpoint);
  reopened.advanceLiveCupRound(NOW, {maximumMatches:0});
  assert.ok(reopened.cupNewUnavailable.has(key));
  const state = reopened.state.teams.find(team => team.id === suspended.teamId).playerState[suspended.playerId];
  const remaining = state.cupSuspension;
  assert.ok(remaining > 0);
  reopened.advanceCupAvailability();
  assert.equal(state.cupSuspension, remaining);
});

test("正式比赛只消耗实际出场者体力，替补恢复且联赛杯赛共用同一体力池", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("shared-fitness", "Shared Fitness");
  join(service, user, "Shared Fitness FC");
  const team = service.accountTeam(user.id);
  const leagueFixture = service.state.rounds[0].fixtures.find((fixture) => fixture.homeId === team.id || fixture.awayId === team.id);
  const createdLeague = service.createFixtureMatch(leagueFixture, 1, NOW);
  const leagueIndex = leagueFixture.homeId === team.id ? 0 : 1;
  const starterId = createdLeague.match.teams[leagueIndex].players.find(player => player.active && player.role !== "GK").id;
  const benchId = createdLeague.match.teams[leagueIndex].players.find(player => !player.active).id;
  team.playerState[starterId].fitness = 82;
  team.playerState[benchId].fitness = 60;
  createdLeague.match.report = { score:[0, 0], teams:createdLeague.match.teams.map((matchTeam) => ({ ...matchTeam, players:matchTeam.players.filter(player => player.active).map((player) => ({ ...player, fitness:player.id === starterId ? 62 : player.state.fitness, stats:{ ...player.matchStats } })) })) };
  service.finalizeFixture(leagueFixture, 1, createdLeague.match);
  const afterLeague = team.playerState[starterId].fitness;
  assert.equal(afterLeague, 74.8);
  assert.equal(team.playerState[benchId].fitness, 78);

  service.startCup();
  const event = service.state.cup.events[0];
  const cupFixture = service.cupEventFixtures(event).find((fixture) => fixture.homeId === team.id || fixture.awayId === team.id);
  const createdCup = service.createFixtureMatch(cupFixture, event.round, NOW, { competitionMode:"cup" });
  const cupIndex = cupFixture.homeId === team.id ? 0 : 1;
  assert.equal(createdCup.match.teams[cupIndex].players.find((player) => player.id === starterId).state.fitness, afterLeague);
  createdCup.match.report = { score:[0, 0], teams:createdCup.match.teams.map((matchTeam) => ({ ...matchTeam, players:matchTeam.players.filter(player => player.active).map((player) => ({ ...player, fitness:player.id === starterId ? 54.8 : player.state.fitness, stats:{ ...player.matchStats } })) })) };
  service.finalizeCupFixture(cupFixture, event, createdCup.match);
  assert.equal(team.playerState[starterId].fitness, 67.6);
  assert.equal(team.playerState[benchId].fitness, 96);
});

test("连续正式比赛会消耗出场阵容体力，同时让未出场球员恢复", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const user = account("fitness-owner", "Fitness Owner");
  join(service, user, "Fitness FC");
  const team = service.accountTeam(user.id);
  for (let round = 0; round < 9; round += 1) service.simulateNextRound();
  const starterFitness = team.preferredStarterIds.map((id) => team.playerState[id].fitness);
  const benchFitness = team.rosterIds.filter((id) => !team.preferredStarterIds.includes(id)).map((id) => team.playerState[id].fitness);
  const starterAverage = starterFitness.reduce((sum, value) => sum + value, 0) / starterFitness.length;
  const benchAverage = benchFitness.reduce((sum, value) => sum + value, 0) / benchFitness.length;
  assert.ok(Math.min(...starterFitness) >= 50);
  assert.ok(starterAverage < 80);
  assert.ok(benchAverage > starterAverage);
});

test("daily season settlement is idempotent and daily reset preserves player assets", () => {
  let currentTime = Date.parse("2026-07-29T18:30:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => .37 });
  const user = account("daily-reward-owner", "Daily Reward");
  join(service, user, "Daily Reward FC");
  const team = service.accountTeam(user.id);
  const originalRoster = [...team.rosterIds];
  const originalPack = service.grantS4Pack(user.id, "legend-random", 1, { source:"test" })[0].id;
  service.wallet(user.id).balance = 123456;
  team.playerState[originalRoster[0]] = { fitness:31, suspension:2, injuryRounds:3 };
  service.state.season.status = "completed";
  service.state.season.completedAt = currentTime - 11 * 60 * 1000;
  service.state.season.currentRound = 14;
  team.table = { played:14, won:14, drawn:0, lost:0, goalsFor:40, goalsAgainst:1, points:42 };
  assert.equal(service.settleDailySeason(), null);
  service.state.cup.status = "completed";
  const expectedBalance = 123456 + (team.division === "A" ? 14000 : 10000);
  const expectedGifts = team.division === "A" ? 5 : 4;
  const first = service.settleDailySeason();
  assert.equal(first.id, `${service.state.season.id}+daily-settlement`);
  assert.equal(service.wallet(user.id).balance, expectedBalance);
  assert.equal(service.s4PackInventory(user.id).filter((item) => item.grantId === first.id).length, 2);
  assert.equal(service.s4PackInventory(user.id).filter((item) => item.grantId === `${service.state.season.id}+league-ranking-gifts:${user.id}`).length, expectedGifts);
  assert.equal(service.settleDailySeason().id, first.id);
  assert.equal(service.wallet(user.id).balance, expectedBalance);
  assert.equal(service.s4PackInventory(user.id).filter((item) => item.grantId === `${service.state.season.id}+league-ranking-gifts:${user.id}`).length, expectedGifts);

  const friendlyOpponent = service.state.teams.find((entry) => entry.id !== team.id);
  service.state.friendlyInvitations.push({ id:"previous-day-invitation", fromTeamId:team.id, toTeamId:friendlyOpponent.id, status:"accepted" });
  service.state.friendlyFixtures.push({ id:"previous-day-friendly", homeId:team.id, awayId:friendlyOpponent.id, startsAt:currentTime - 60_000, status:"complete", score:[2, 1] });
  service.state.liveFriendlies.push({ code:"YDL-FRIENDLY-PREVIOUS-DAY", fixtureId:"previous-day-friendly", completed:true });
  service.state.completedBroadcasts.push({ code:"YDL-PREVIOUS-DAY", completedAt:currentTime - 60_000 });
  service.state.matchPredictions = {
    schemaVersion:1,
    markets:{ previous:{ id:"previous", status:"settled" } },
    bets:[{ id:"previous-bet", accountId:user.id, marketId:"previous", status:"lost", amount:100 }],
    distributions:[{ id:"previous-distribution" }],
  };
  assert.equal(service.teamSchedule(team.id).some((fixture) => fixture.competition === "friendly"), true);

  currentTime = Date.parse("2026-07-30T09:51:01+08:00");
  service.resetDailyCompetitions();
  assert.equal(service.state.season.status, "active");
  assert.equal(service.state.season.firstRoundAt, Date.parse("2026-07-30T10:00:00+08:00"));
  assert.deepEqual(service.accountTeam(user.id).rosterIds, originalRoster);
  assert.equal(service.wallet(user.id).balance, expectedBalance);
  assert.equal(service.s4PackInventory(user.id).some((item) => item.id === originalPack), true);
  assert.deepEqual(service.accountTeam(user.id).playerState[originalRoster[0]], { fitness:100, suspension:0, cupSuspension:0, seasonFinalSuspension:0, injuryRounds:0 });
  assert.equal(service.state.dailyAutomation.lastRewardedSeasonId, first.seasonId);
  assert.equal(service.state.dailyAutomation.lastResetDate, "2026-07-30");
  assert.deepEqual(service.state.friendlyInvitations, []);
  assert.deepEqual(service.state.friendlyFixtures, []);
  assert.deepEqual(service.state.liveFriendlies, []);
  assert.deepEqual(service.state.matches, []);
  assert.deepEqual(service.state.completedBroadcasts, []);
  assert.deepEqual(service.state.matchPredictions, { schemaVersion:1, markets:{}, bets:[], distributions:[] });
  assert.equal(service.teamSchedule(team.id).some((fixture) => fixture.competition === "friendly"), false);
  service.state.dailyAutomation.enabled = true;

  currentTime = Date.parse("2026-07-30T10:00:00+08:00");
  service.tick();
  assert.equal(service.state.liveRound.startedAt, currentTime);
  currentTime = Date.parse("2026-07-30T10:01:00+08:00");
  service.tick();
  assert.equal(service.state.cup.status, "active");
  assert.equal(service.state.cup.nextRoundAt, Date.parse("2026-07-30T10:15:00+08:00"));
});

test("completed league ranking grants issue the configured private plus-three quantities", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const users = Array.from({ length:16 }, (_, index) => account(`ranking-gift-${index + 1}`, `Ranking Gift ${index + 1}`));
  users.forEach((user, index) => {
    join(service, user, `Ranking Gift FC ${index + 1}`);
    const team = service.accountTeam(user.id);
    team.table = { played:14, won:14 - index, drawn:0, lost:index, goalsFor:40 - index, goalsAgainst:index, points:3 * (14 - index) };
  });
  service.state.season.status = "completed";
  service.state.season.completedAt = NOW - 11 * 60 * 1000;
  service.state.season.currentRound = 14;
  service.state.cup.status = "completed";
  service.state.cup.stage = "completed";
  service.settleDailySeason();
  const giftsByDivision = { A:[5,4,3,3,2,2,1,1], B:[4,3,2,2,1,1,1,1] };
    const coinsByDivision = { A:[14000,12000,11000,10000,9000,8000,7000,6000], B:[10000, 8000, 8000, 8000, 6000, 6000, 6000, 6000] };
  users.forEach((user, index) => {
    const team = service.accountTeam(user.id);
    const expectedRank = 1 + users.slice(0,index).filter(higher => service.accountTeam(higher.id).division === team.division).length;
    const rank = service.standings().find((entry) => entry.id === team.id).rank;
    const gifts = service.s4PackInventory(user.id).filter((item) => item.source === "league-ranking-settlement");
    assert.equal(rank, expectedRank);
    assert.equal(gifts.length, giftsByDivision[team.division][rank - 1]);
    const payment = service.state.ledger.find(entry => entry.type === "daily-season-settlement" && entry.accountId === user.id);
    assert.equal(payment.amount, coinsByDivision[team.division][rank - 1]);
    assert.equal(payment.quantity, 2);
    assert.ok(gifts.every((item) => item.packType === "admin-private-choice-plus3"));
  });
  const originalReceipt = structuredClone(service.state.dailyAutomation.leagueRankingGiftSettlements[0]);
  service.settleDailySeason();
  assert.deepEqual(service.state.dailyAutomation.leagueRankingGiftSettlements, [originalReceipt]);
  assert.equal(service.state.ledger.filter((entry) => entry.type === "league-ranking-gift-settlement").length, 16);
});

test("delayed startup reschedules league and cup without immediately starting matches", () => {
  let currentTime = Date.parse("2026-08-12T22:00:00+08:00");
  const service = new YellowDogsLeagueService({ statePath:null, now:() => currentTime, rng:() => .37 });
  service.state.dailyAutomation.enabled = true;
  service.state.dailyAutomation.initializedDate = "2026-08-12";
  service.state.season.status = "completed";
  service.state.season.completedAt = currentTime - 20 * 60_000;
  service.state.cup.status = "completed";
  service.state.cup.stage = "completed";
  const settlement = service.settleDailySeason();

  currentTime = Date.parse("2026-08-13T10:23:00+08:00");
  assert.equal(service.tick(), true);
  assert.equal(service.state.dailyAutomation.lastRewardedSeasonId, settlement.seasonId);
  assert.equal(service.state.dailyAutomation.lastResetDate, "2026-08-13");
  assert.equal(service.state.season.firstRoundAt, Date.parse("2026-08-13T10:30:00+08:00"));
  assert.equal(service.state.season.nextRoundAt, Date.parse("2026-08-13T10:30:00+08:00"));
  assert.equal(service.state.cup.status, "active");
  assert.equal(service.state.cup.nextRoundAt, Date.parse("2026-08-13T10:45:00+08:00"));
  assert.equal(service.state.liveRound, null);
  assert.equal(service.state.liveCupRound, null);

  currentTime = Date.parse("2026-08-13T10:29:59+08:00");
  assert.equal(service.tick(), false);
  assert.equal(service.state.liveRound, null);
  assert.equal(service.state.liveCupRound, null);
  currentTime = Date.parse("2026-08-13T10:30:00+08:00");
  assert.equal(service.tick(), true);
  assert.equal(service.state.liveRound.startedAt, currentTime);
  assert.equal(service.state.liveCupRound, null);
});

test("官方比赛不再按经理在线状态削弱球员能力", () => {
  const service = new YellowDogsLeagueService({
    statePath:null,
    now:() => NOW,
    rng:() => .37,
    accountLastSeenAt:() => NOW - 30 * 24 * 60 * 60 * 1000,
  });
  const user = account("activity-neutral-owner", "Activity Neutral Owner");
  join(service, user, "Activity Neutral FC");
  const team = service.accountTeam(user.id);
  const fixture = service.state.rounds[0].fixtures.find((entry) => entry.homeId === team.id || entry.awayId === team.id);
  const ownIndex = fixture.homeId === team.id ? 0 : 1;
  const snapshots = (match) => buildV2TeamSnapshots(match.teams, {
    parameters:match.parameters,
    state:{ minute:0, score:[0, 0] },
    environment:match.environment,
  });

  const league = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"league" }).match;
  const cup = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"cup" }).match;
  const friendly = service.createFixtureMatch(fixture, 1, NOW, { competitionMode:"friendly" }).match;
  [league, cup, friendly].forEach((match) => {
    assert.equal(Object.hasOwn(match.teams[ownIndex], "managerActivityMultiplier"), false);
  });

  const neutralPlayer = snapshots(friendly)[ownIndex].players[0];
  const leaguePlayer = snapshots(league)[ownIndex].players.find((player) => player.id === neutralPlayer.id);
  const cupPlayer = snapshots(cup)[ownIndex].players.find((player) => player.id === neutralPlayer.id);
  assert.deepEqual(leaguePlayer.attributes, neutralPlayer.attributes);
  assert.deepEqual(cupPlayer.attributes, neutralPlayer.attributes);

  const publicMatch = publicYdlLeagueV2Match(league, NOW, ownIndex, true);
  assert.equal(JSON.stringify(publicMatch).includes("managerActivity"), false);
});
