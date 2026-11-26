import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { YellowDogsLeagueService } from "../versus/league-service.js";

const NOW = Date.parse("2026-08-12T00:05:00+08:00");

function ownTeam(service, ownerId, ownerName, teamName) {
  const team = service.state.teams[0];
  Object.assign(team, { ownerId, ownerName, name:teamName });
  return team;
}

test("荣誉室使用恢复的13季队史并展示玩家当前最高强化卡", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const account = { id:"P-A927135074", nickname:"Akira" };
  const team = ownTeam(service, account.id, account.nickname, "芋泥暖香柑");
  service.grantS4Card(team, "legend-cristiano-ronaldo", { grantOwnership:false, upgradeLevel:3, acquisitionSource:"honor-test" });
  service.grantS4Card(team, "legend-cristiano-ronaldo", { grantOwnership:false, upgradeLevel:7, acquisitionSource:"honor-test" });

  const honorRoom = service.honorRoomView(account);
  assert.equal(honorRoom.seasonCount, 13);
  assert.deepEqual(honorRoom.honors.league, ["S2","S6","S8","S9","S10","S12"]);
  assert.deepEqual(honorRoom.appearances.map((entry) => entry.player.name), ["鲁本迪亚斯","维蒂尼亚","C罗"]);
  assert.equal(honorRoom.appearances[2].card.upgradeLevel, 7);
  assert.equal(honorRoom.appearances[2].card.effectiveOverall > honorRoom.appearances[2].player.overall, true);
  assert.equal(honorRoom.ballonDor.record.player.name, "C罗");
});

test("每日完赛快照合并联赛杯赛且按赛季ID幂等更新荣誉室", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const account = { id:"honor-daily-owner", nickname:"队史玩家" };
  const team = ownTeam(service, account.id, account.nickname, "每日荣誉队");
  const bTeam = service.state.teams.find(candidate => candidate.division === "B");
  Object.assign(bTeam, { ownerId:"honor-b-owner", ownerName:"升级队经理" });
  bTeam.table.points = 100;
  team.table.points = 99;
  team.table.goalsFor = 30;
  service.state.season.status = "completed";
  service.state.season.completedAt = NOW - 60_000;
  service.state.playerStats[`${team.id}:legend-messi`] = { playerId:"legend-messi", playerName:"梅西", teamId:team.id, teamName:team.name, appearances:18, goals:12, assists:7, redCards:1, ratingTotal:129.6 };
  service.state.cup.status = "completed";
  service.state.cup.championId = team.id;
  service.state.cup.playerStats[`${team.id}:legend-messi`] = { playerId:"legend-messi", playerName:"梅西", teamId:team.id, teamName:team.name, appearances:6, goals:5, assists:3, redCards:2, ratingTotal:45.6 };
  service.state.ballonDor.results.push({ seasonId:service.state.season.id, status:"completed", winner:{ ownerId:account.id, playerId:"legend-messi", playerName:"梅西" } });

  service.state.seasonFinalTournament = { ...service.state.seasonFinalTournament, seasonId:service.state.season.id, status:"completed" };
  const completedSeasonId = service.state.season.id;
  service.resetDailyCompetitions({ manual:true, skipRewardCheck:true, skipBackup:true, skipArchive:true, skipSave:true, skipView:true });
  const honorRoom = service.honorRoomView(account);
  assert.deepEqual(honorRoom.honors.league, ["S14"]);
  assert.deepEqual(honorRoom.honors.divisionB, []);
  const bHonors = service.honorRoomView({ id:bTeam.ownerId }).honors;
  assert.deepEqual(bHonors.league, []);
  assert.deepEqual(bHonors.divisionB, ["S14"]);
  assert.deepEqual(honorRoom.honors.cup, ["S14"]);
  assert.deepEqual([honorRoom.scorer.appearances, honorRoom.scorer.goals, honorRoom.scorer.assists], [24,17,10]);
  assert.equal(honorRoom.assister.player.id, "legend-messi");
  assert.deepEqual([honorRoom.redCardLeader.player.id, honorRoom.redCardLeader.redCards], ["legend-messi", 3]);
  assert.equal(honorRoom.ballonDor.season, "S14");
  assert.equal(service.state.honorRoom.processedSeasonIds.filter((id) => id === completedSeasonId).length, 1);
  assert.equal(service.updateHonorRoomForCompletedSeason(), false);
});

test("荣誉室展示助攻王、红牌王和全部金球奖得主", () => {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng:() => .37 });
  const account = { id:"honor-multiple-ballon-owner", nickname:"Multiple Winners" };
  const team = ownTeam(service, account.id, account.nickname, "Multiple Winners FC");
  const club = service.ensureHonorRoomClub(team);
  club.players = {
    "legend-messi":{ playerId:"legend-messi", playerName:"梅西", appearances:80, goals:50, assists:60, redCards:1, ratingTotal:600 },
    "legend-cristiano-ronaldo":{ playerId:"legend-cristiano-ronaldo", playerName:"C罗", appearances:90, goals:70, assists:20, redCards:4, ratingTotal:675 },
    "legend-pele":{ playerId:"legend-pele", playerName:"贝利", appearances:75, goals:60, assists:35, redCards:2, ratingTotal:555 },
    "legend-maradona":{ playerId:"legend-maradona", playerName:"马拉多纳", appearances:70, goals:40, assists:50, redCards:3, ratingTotal:532 },
  };
  club.ballonDor = [
    { season:"S1", seasonId:"season-1", playerId:"legend-messi", playerName:"梅西" },
    { season:"S2", seasonId:"season-2", playerId:"legend-cristiano-ronaldo", playerName:"C罗" },
    { season:"S3", seasonId:"season-3", playerId:"legend-messi", playerName:"梅西" },
  ];

  const honorRoom = service.honorRoomView(account);
  assert.equal(honorRoom.scorer.player.id, "legend-cristiano-ronaldo");
  assert.equal(honorRoom.assister.player.id, "legend-messi");
  assert.deepEqual([honorRoom.redCardLeader.player.id, honorRoom.redCardLeader.redCards], ["legend-cristiano-ronaldo", 4]);
  assert.deepEqual(honorRoom.scorers.map((record) => record.player.id), ["legend-cristiano-ronaldo", "legend-pele", "legend-messi"]);
  assert.deepEqual(honorRoom.assisters.map((record) => record.player.id), ["legend-messi", "legend-maradona", "legend-pele"]);
  assert.deepEqual(honorRoom.redCardLeaders.map((record) => record.player.id), ["legend-cristiano-ronaldo", "legend-maradona", "legend-pele"]);
  assert.deepEqual(honorRoom.ballonDorWinners.map((winner) => [winner.playerId, winner.awardCount, winner.seasons]), [
    ["legend-messi", 2, ["S1", "S3"]],
    ["legend-cristiano-ronaldo", 1, ["S2"]],
  ]);
  assert.equal(honorRoom.ballonDor.playerId, "legend-messi");
});

test("本队荣誉合并正在进行的赛季，排除接管前的 AI 数据，换季后只计算一次", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:() => NOW});
  const team = ownTeam(service,"live-honors","Manager","Live FC");
  const account = {id:team.ownerId};
  const view = () => service.honorRoomView(account);
  assert.equal(view().seasonCount, 0);
  const stat = {teamId:team.id, playerId:"legend-messi", playerName:"梅西", appearances:2, goals:3, assists:1, redCards:1, ratingTotal:15};
  service.state.playerStats = {league:stat, ai:{...stat, isAi:true, goals:100}, other:{...stat,teamId:"other",goals:200}};
  service.state.cup.playerStats = {cup:{...stat, appearances:1, goals:1, assists:2, redCards:0, ratingTotal:9}};
  service.state.ballonDor.results.push({status:"completed",seasonId:service.state.season.id,winner:{ownerId:account.id,playerId:stat.playerId,playerName:stat.playerName}});
  team.championBadges = [{competition:"cup",season:"S2"}];
  const check = () => {
    const room = view();
    assert.equal(room.seasonCount, 1);
    assert.equal(room.appearances[0].appearances, 3);
    assert.equal(room.scorers[0].goals, 4);
    assert.equal(room.assisters[0].assists, 3);
    assert.equal(room.redCardLeaders[0].redCards, 1);
    assert.equal(room.scorer.averageRating, 8);
    assert.equal(room.ballonDorWinners[0].awardCount, 1);
    assert.equal(room.ballonDorWinners[0].record.goals, 4);
    assert.deepEqual(room.honors.cup, ["S2"]);
  };
  check();
  assert.deepEqual(service.ensureHonorRoomClub(team).players, {});
  service.state.season.status = "completed";
  assert.ok(service.updateHonorRoomForCompletedSeason());
  check();
  assert.equal(service.updateHonorRoomForCompletedSeason(), false);
});

test("旧荣誉档案补齐有出处的参赛季与历史红牌，重复升级不重复入账", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:() => NOW});
  const history = service.state.honorRoom;
  const club = Object.values(history.clubs)[0];
  const stat = Object.values(club.players).find(entry => entry.redCards > 0);
  const expected = stat.redCards + 2;
  stat.redCards = 2;
  delete club.seasonIds;
  history.schemaVersion = 1;
  history.processedSeasonIds.push("recent");
  service.state.clubHistory = {recent:{[club.ownerId]:{season:{id:"recent"}}}};
  service.upgradeHonorRoomArchive();
  service.upgradeHonorRoomArchive();
  assert.equal(stat.redCards, expected);
  assert.equal(club.seasonIds.length, 14);
  assert.ok(club.seasonIds.includes("recent"));
});

test("荣誉室位于俱乐部子页且奖杯铭牌仅显示放大的赛季", () => {
  const app = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  const index = readFileSync(new URL("../versus/public/index.html", import.meta.url), "utf8");
  const demo = readFileSync(new URL("../versus/public/honor-room-demo.html", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../versus/public/honor-room.css", import.meta.url), "utf8");
  const navigation = readFileSync(new URL("../versus/public/club-navigation.js", import.meta.url), "utf8");
  assert.match(navigation, /\['club','俱乐部','club'\]/);
  assert.match(app, /data-club-page="honorRoom">荣誉室/);
  assert.doesNotMatch(app, /data-league-tab="honorRoom">荣誉室/);
  assert.match(index, /\/versus\/honor-room\.css/);
  assert.doesNotMatch(`${app}\n${demo}`, /每一座奖杯对应一次冠军|俱乐部正式比赛出场纪录前三名/);
  assert.doesNotMatch(app, /<figcaption><b>\$\{escapeHtml\(season\)\}<\/b><small>/);
  assert.match(styles, /\.honor-trophy figcaption b \{[^}]*font-size:\s*18px/);
  for (const label of ["出场殿堂", "队史射手榜", "队史助攻榜", "纪律红牌榜"]) {
    assert.ok(app.includes(`label:"${label}"`));
  }
  assert.match(app, /role="tab" aria-selected=/);
  assert.match(app, /role="tabpanel" id="honor-board-panel"/);
  assert.doesNotMatch(app, /队史(?:射手|助攻|红牌)榜前三名/);
  assert.match(app, /honorBoardPodiumMarkup\(activeBoard\.entries/);
  assert.doesNotMatch(app, /record-feature-grid club-record-grid/);
  assert.match(app, /ballonDorWinners/);
  assert.match(app, /winner\.seasons\.join/);
  assert.match(styles, /\.ballon-winners-grid/);
});

test("荣誉室按每日版本按需加载并延迟高清资源解码", () => {
  const app = readFileSync(new URL("../versus/public/app.js", import.meta.url), "utf8");
  const api = readFileSync(new URL("../versus/api.js", import.meta.url), "utf8");
  const service = readFileSync(new URL("../versus/league-service.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../versus/public/honor-room.css", import.meta.url), "utf8");
  const viewSource = service.slice(service.indexOf("  view(account, options = {})"), service.indexOf("  standings()"));

  assert.doesNotMatch(viewSource, /honorRoom:this\.honorRoomView/);
  assert.match(viewSource, /honorRoomUpdatedAt:this\.state\.honorRoom\.updatedAt/);
  assert.match(api, /\/api\/versus\/league\/honor-room/);
  assert.match(app, /async function loadLeagueHonorRoom/);
  assert.match(app, /cached\?\.updatedAt === withDirectory\.honorRoomUpdatedAt/);
  assert.match(app, /loading="lazy" fetchpriority="low"/);
  assert.match(app, /const HONOR_TROPHY_DIMENSIONS/);
  assert.match(styles, /content-visibility:\s*auto/);
  assert.match(styles, /contain-intrinsic-size:\s*auto [1-9]\d*px/);
});

test("杯赛先夺冠即时入柜，随后两级联赛分别发杯，换季与重试不重复计入", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:() => NOW,rng:() => .37});
  const {teams, season, honorRoom} = service.state;
  const [top, lower] = ["top-champion","lower-champion"].map(id => {
    const account = {id,nickname:id};
    service.beginDraft(account,id);
    service.autoDraft(account);
    service.finishDraft(account);
    return service.accountTeam(id);
  });
  if (top.division !== "A") teams.find(t => t.division === "A" && t !== lower).division = top.division;
  top.division = "A";
  if (lower.division !== "B") teams.find(t => t.division === "B").division = lower.division;
  lower.division = "B";
  top.table.points = lower.table.points = 100;
  const view = team => service.honorRoomView({id:team.ownerId});
  service.startCup();
  service.createKnockoutStage("final",[top.id,lower.id]);
  const final = service.state.cup.events.find(event => event.stage === "final");
  const leg = service.state.cup.knockout.final[0].legs[0];
  Object.assign(leg,{score:[0,1],winnerId:lower.id,status:"complete"});
  const before = view(lower).updatedAt;
  service.completeCupEvent(final);
  const afterCup = view(lower);
  assert.deepEqual(afterCup.honors.cup,["S14"]);
  assert.deepEqual(afterCup.honors.divisionB,[]);
  assert.ok(afterCup.updatedAt > before);
  assert.equal(service.leagueHead({id:lower.ownerId}).honorRoomUpdatedAt,afterCup.updatedAt);
  assert.ok(!honorRoom.processedSeasonIds.includes(season.id));
  assert.equal(service.recordConfirmedChampionships(),false);
  service.finishRound(service.state.rounds.at(-1));
  assert.deepEqual(view(top).honors.league,["S14"]);
  assert.deepEqual(view(lower).honors.divisionB,["S14"]);
  assert.ok(view(lower).updatedAt > afterCup.updatedAt);
  assert.equal(service.updateHonorRoomForCompletedSeason(),true);
  assert.equal(service.updateHonorRoomForCompletedSeason(),false);
  assert.deepEqual(view(lower).honors.cup,["S14"]);
  assert.deepEqual(view(top).honors.league,["S14"]);
  assert.equal(honorRoom.nextSeasonNumber,15);
});

test("旧存档补发已确定的奖杯，只授予夺冠时的经理", () => {
  const service = new YellowDogsLeagueService({statePath:null,now:() => NOW});
  const team = service.state.teams[0];
  Object.assign(service.state.cup,{status:"completed",championId:team.id,completedAt:NOW-1000});
  Object.assign(team,{ownerId:"late-owner",joinedAt:NOW});
  assert.equal(service.recordConfirmedChampionships(),true);
  assert.deepEqual(service.honorRoomView({id:team.ownerId}).honors.cup,[]);
  assert.equal(service.recordConfirmedChampionships(),false);
});
