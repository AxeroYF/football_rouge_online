import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { YellowDogsLeagueService } from "../versus/league-service.js";

const NOW = Date.parse("2026-07-23T10:01:00+08:00");

function account(id, nickname) {
  return { id, nickname };
}

test("分片联赛存储可重载比赛详情并保持非目标分片不变", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-service-"));
  const statePath = path.join(directory, "league-state");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    const user = account("shard-owner", "Shard Owner");
    service.beginDraft(user, "Shard FC");
    service.autoDraft(user);
    service.finishDraft(user);
    assert.equal(existsSync(path.join(statePath, "manifest.json")), true);

    service.simulateNextRound();
    const match = service.state.matches.find((entry) => entry.report);
    assert.ok(match);
    const matchCount = service.state.matches.length;
    const reportEventCount = match.report.events.length;
    const revisionBefore = service.shardStore.manifest.revision;
    const matchIndexBefore = readFileSync(path.join(statePath, service.shardStore.manifest.shards.matches), "utf8");

    const detail = service.matchDetail(user, match.id);
    assert.equal(detail.teams.length, 2);
    assert.equal(service.teamHistory("ydl-team-1").length > 0, true);

    service.save({ scopes:["core"] });
    const revisionAfter = service.shardStore.manifest.revision;
    assert.equal(revisionAfter, revisionBefore + 1);
    const matchIndexAfter = readFileSync(path.join(statePath, service.shardStore.manifest.shards.matches), "utf8");
    assert.equal(matchIndexAfter, matchIndexBefore);

    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    assert.equal(reloaded.state.matches.length, matchCount);
    assert.equal(reloaded.state.matches.find((entry) => entry.id === match.id).report.events.length, reportEventCount);
    assert.equal(reloaded.matchDetail(user, match.id).teams.length, 2);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("分片服务在保存后保留最近 manifest 备份", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-backup-"));
  const statePath = path.join(directory, "league-state");
  const backupDir = path.join(directory, "backups");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir, now:() => NOW, rng:() => .37 });
    service.save({ forceFull:true });
    assert.equal(readdirSync(backupDir).some((name) => name.endsWith(".manifest.json")), true);
    const manifest = JSON.parse(readFileSync(path.join(statePath, "manifest.json"), "utf8"));
    assert.equal(manifest.schemaVersion, 3);
    const reloaded = new YellowDogsLeagueService({ statePath, backupDir, now:() => NOW, rng:() => .37 });
    assert.equal(reloaded.state.teams.length, 16);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("分片 revision 清理在连续保存时限频执行", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-cleanup-"));
  const statePath = path.join(directory, "league-state");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    let cleanupCount = 0;
    service.shardStore.lastCleanupAt = 0;
    service.shardStore.cleanupRevisions = () => { cleanupCount += 1; };
    service.save({ scopes:["core"], skipDailyBackup:true });
    service.save({ scopes:["core"], skipDailyBackup:true });
    assert.equal(cleanupCount, 1);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("分片每日重启归档后可以重载且既有归档不会重复写入", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-daily-reset-"));
  const statePath = path.join(directory, "league-state");
  let currentTime = Date.parse("2026-08-12T23:59:00+08:00");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => currentTime, rng:() => .37 });
    service.state.season.status = "completed";
    service.state.season.completedAt = currentTime - 60_000;
    service.state.cup.status = "completed";
    service.state.cup.stage = "completed";
    service.state.dailyAutomation.lastRewardedSeasonId = service.state.season.id;
    service.save({ forceFull:true, skipDailyBackup:true });

    currentTime = Date.parse("2026-08-13T00:01:00+08:00");
    service.resetDailyCompetitions({ skipBackup:true, skipHonorRoomUpdate:true, skipView:true });
    const archiveReference = service.shardStore.manifest.shards.archives.entries[0].path;
    const archiveContents = readFileSync(path.join(statePath, archiveReference), "utf8");
    service.save({ scopes:["core"], skipDailyBackup:true });

    assert.equal(service.shardStore.manifest.shards.archives.entries[0].path, archiveReference);
    assert.equal(readFileSync(path.join(statePath, archiveReference), "utf8"), archiveContents);
    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => currentTime, rng:() => .37 });
    assert.equal(reloaded.state.season.date, "2026-08-13");
    assert.equal(reloaded.state.archives.length, 1);
    assert.equal(reloaded.state.archives[0].season.status, "completed");
    assert.equal(reloaded.state.archives[0].matchCount, 0);
    assert.equal("matches" in reloaded.state.archives[0], false);
    const fullArchive = reloaded.shardStore.readFullArchive(reloaded.state.archives[0]);
    assert.equal(fullArchive.season.status, "completed");
    assert.ok(fullArchive.playerStats);
    assert.ok(fullArchive.cup);
    assert.ok(Array.isArray(fullArchive.matches));
    assert.equal(reloaded.adminView().archives[0].matchCount, 0);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("杯赛瑞士轮直播轮次在分片存储重载后继续保留", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-cup-live-"));
  const statePath = path.join(directory, "league-state");
  try {
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });
    const user = account("cup-owner", "Cup Player");
    service.beginDraft(user, "Cup Reload FC");service.autoDraft(user);service.finishDraft(user);
    service.startCup();
    service.startScheduledCupEvent();

    const eventId = service.state.liveCupRound.eventId;
    const liveMatchCount = service.state.liveCupRound.matches.length;
    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => .37 });

    assert.equal(reloaded.state.liveCupRound.eventId, eventId);
    assert.equal(reloaded.state.liveCupRound.matches.length, liveMatchCount);
    assert.equal(reloaded.state.cup.format, "swiss-16-three-wins-v1");
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});

test("分片模式后台发卡与+4特性绑定使用轻量响应并可重载", () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".tmp-ydl-sharded-card-mutations-"));
  const statePath = path.join(directory, "league-state");
  try {
    const user = account("shard-card-owner", "Shard Card Owner");
    const service = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => 0 });
    service.beginDraft(user, "Shard Card FC");
    service.autoDraft(user);
    service.finishDraft(user);
    const playerId = service.accountTeam(user.id).rosterIds[0];

    const granted = service.grantS4PlayerCardsFromAdmin({ accountId:user.id, playerId, upgradeLevel:3, quantity:2 }, { compact:true });
    assert.equal(granted.grant.quantity, 2);
    assert.equal(granted.cards.length, 2);
    assert.equal("teams" in granted, false);
    const [mainCard, materialCard] = granted.cards;

    const enhanced = service.enhanceS4Card(user, mainCard.id, materialCard.id, false, { compact:true });
    assert.equal(enhanced.enhancementResult.afterLevel, 4);
    assert.equal(enhanced.enhancementResult.traitOffer.unlockLevel, 4);
    const selectedTrait = enhanced.enhancementResult.traitOffer.traits[0];
    const bound = service.chooseS4EnhancementTrait(user, enhanced.enhancementResult.traitOffer.id, selectedTrait.id, { compact:true });
    assert.equal(bound.enhancementTraitResult.trait.id, selectedTrait.id);
    assert.equal("ownTeam" in bound, false);

    const reloaded = new YellowDogsLeagueService({ statePath, backupDir:null, now:() => NOW, rng:() => 0 });
    const reloadedCard = reloaded.state.s4Assets.cards[mainCard.id];
    assert.equal(reloadedCard.upgradeLevel, 4);
    assert.ok(reloadedCard.traitIds.includes(selectedTrait.id));
    assert.equal(reloaded.state.s4Assets.cards[materialCard.id].status, "recycled");
    assert.ok(reloaded.state.s4Packs.cardGrants.some((grant) => grant.id === granted.grant.id));
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
});
