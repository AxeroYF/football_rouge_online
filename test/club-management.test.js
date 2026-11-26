import test from "node:test";
import assert from "node:assert/strict";
import { YellowDogsLeagueService } from "../versus/league-service.js";
import { inboxStructuredMarkup } from "../versus/public/inbox-content.js";

const NOW = Date.parse("2026-08-22T12:00:00+08:00");
const account = { id:"club-owner", nickname:"俱乐部经理" };

function createClub(teamName = "海岸竞技", rng = () => .37) {
  const service = new YellowDogsLeagueService({ statePath:null, now:() => NOW, rng });
  service.beginDraft(account, teamName);
  service.autoDraft(account);
  service.finishDraft(account);
  return service;
}

test("club management initializes a 30000-seat stadium and persists stadium settings without a fan subsystem", () => {
  const service = createClub();
  const initial = service.view(account).ownTeam.clubManagement;
  assert.equal(initial.stadium.capacity, 30_000);
  assert.equal(initial.stadium.name, "海岸竞技主场");
  assert.equal(initial.stadium.standStyle, "none");
  assert.equal(initial.supporters, undefined);
  assert.equal(initial.sponsorship.offers.filter((offer) => offer.status === "pending").length, 1);
  assert.equal(initial.sponsorship.offers[0].type, "normal");

  service.updateClubStadium(account, { name:"海岸之光球场", standStyle:"steep", pitchStyle:"checker", backgroundEffect:"none" });
  const updated = service.view(account).ownTeam.clubManagement;
  assert.equal(updated.stadium.name, "海岸之光球场");
  assert.equal(updated.stadium.standStyle, "steep");
  assert.equal(updated.stadium.pitchStyle, "checker");
});

test("meteor item costs 20000 coins, unlocks a persistent broadcast background with attendance determined by recent results", () => {
  const service = createClub("星穹竞技");
  service.wallet(account.id).balance = 60_000;
  assert.throws(() => service.updateClubStadium(account, { backgroundEffect:"meteor" }), /商店购买流星雨看台/);
  const before = service.wallet(account.id).balance;
  service.buyMeteorStand(account);
  const club = service.view(account).ownTeam.clubManagement;
  assert.equal(service.wallet(account.id).balance, before - 20_000);
  assert.equal(service.shopView(account.id).meteorStand.owned, true);
  assert.ok(club.stadium.unlockedBackgroundEffects.includes("meteor"));
  assert.equal(club.stadium.attendanceRate, .70);
  service.updateClubStadium(account, { backgroundEffect:"meteor" });
  assert.equal(service.view(account).ownTeam.clubManagement.stadium.backgroundEffect, "meteor");
  const team = service.accountTeam(account.id);
  const away = service.state.teams.find((entry) => entry.id !== team.id);
  const ticket = service.settleHomeTicketIncome({ id:"meteor-full-house", round:1, homeId:team.id, awayId:away.id });
  assert.equal(ticket.attendance, 21_000);
  assert.equal(ticket.attendanceRate, .70);
  assert.throws(() => service.buyMeteorStand(account), /已经拥有/);
});

test("fixed capacity replaces legacy expansions and tickets reconcile only once", () => {
  const service = createClub("门票联队");
  const team = service.accountTeam(account.id);
  const beforeExpansion = service.wallet(account.id).balance;
  team.clubManagement.stadium.capacity = 40_000;
  assert.equal(service.clubManagementView(account).stadium.capacity, 30_000);
  assert.throws(() => service.expandClubStadium(account), /固定/);
  assert.equal(service.wallet(account.id).balance, beforeExpansion);

  const away = service.state.teams.find((entry) => entry.id !== team.id);
  service.state.season.startedAt = 0;
  const offer = team.clubManagement.sponsorship.offers[0];
  service.respondClubSponsorOffer(account, { action:"accept", offerId:offer.id });
  service.state.matches.push({ id:"club-ticket-match", round:1, homeId:team.id, awayId:away.id, score:[2, 0] });
  const beforeTickets = service.wallet(account.id).balance;
  service.payRewards(1);
  const ticket = service.state.ledger.find((entry) => entry.type === "home-ticket-income" && entry.matchId === "club-ticket-match");
  assert.equal(ticket.capacity, 30_000);
  service.createRoundInbox(1);
  const homeReport = service.view(account).inbox.find((message) => message.type === "matchweek" && message.matchId === ticket.matchId);
  assert.equal(homeReport.payload.homeTicketIncome.amount, ticket.amount);
  assert.equal(homeReport.payload.homeTicketIncome.attendance, ticket.attendance);
  const rendered = inboxStructuredMarkup(homeReport);
  assert.ok(rendered.includes(`主场门票（${ticket.attendance.toLocaleString("zh-CN")} 观众）`));
  assert.ok(rendered.includes(`+${ticket.amount.toLocaleString("zh-CN")} 金币`));
  assert.ok(rendered.includes('mail-sponsor-strip'));
  assert.ok(rendered.includes(offer.sponsorIcon));
  assert.ok(service.wallet(account.id).balance > beforeTickets);
  service.payRewards(1);
  assert.equal(service.state.ledger.filter((entry) => entry.type === "home-ticket-income" && entry.matchId === "club-ticket-match").length, 1);
  assert.equal(service.settleHomeTicketIncome({ id:"club-friendly-home", competition:"friendly", homeId:team.id, awayId:away.id }), null);
});

test("post-match sponsor offers can be accepted or rejected and enforce contract type limits", () => {
  const service = createClub("北境城", () => .1);
  const team = service.accountTeam(account.id);
  team.table.points = 99;
  team.table.played = 3;
  const initial = service.view(account).ownTeam.clubManagement.sponsorship.offers.find((offer) => offer.status === "pending");
  service.respondClubSponsorOffer(account, { offerId:initial.id, action:"accept" });
  const fourth = service.createClubSponsorOffer(team, { type:"normal", force:true });
  for (let index = 0; index < 2; index += 1) {
    const offer = service.createClubSponsorOffer(team, { type:"normal", durationSeasons:index + 1, force:true });
    service.respondClubSponsorOffer(account, { offerId:offer.id, action:"accept" });
  }
  assert.equal(service.createClubSponsorOffer(team, { type:"normal", force:true }), null);
  assert.throws(() => service.respondClubSponsorOffer(account, { offerId:fourth.id, action:"accept" }), /最多同时签约三家公司/);
  service.respondClubSponsorOffer(account, { offerId:fourth.id, action:"reject" });

  const stadiumOffer = service.createClubSponsorOffer(team, { type:"stadium", durationSeasons:2, force:true });
  const beforeBonus = service.wallet(account.id).balance;
  service.respondClubSponsorOffer(account, { offerId:stadiumOffer.id, action:"accept" });
  assert.equal(service.view(account).ownTeam.clubManagement.stadium.displayName, `${stadiumOffer.sponsorName}竞技场`);
  assert.equal(service.wallet(account.id).balance, beforeBonus + stadiumOffer.bonus / 2);
  assert.throws(() => service.updateClubStadium(account, { name:"另一个球场" }), /无法修改主场名称/);
  const broadcastSponsors = service.clubBroadcastVenue(team).sponsors;
  assert.equal(broadcastSponsors.length, 3);
  assert.equal(broadcastSponsors.some((sponsor) => sponsor.id === stadiumOffer.sponsorId), false);

  const matchOffersBefore = team.clubManagement.sponsorship.offers.length;
  const away = service.state.teams.find((entry) => entry.id !== team.id);
  service.rollClubSponsorOffersAfterMatch({ id:"official-finish", competition:"cup", homeId:team.id, awayId:away.id });
  assert.equal(team.clubManagement.sponsorship.offers.length, matchOffersBefore + 1);
  assert.equal(team.clubManagement.sponsorship.offers[0].sourceMatchId, "official-finish");
});
test("sponsor contracts survive real season rollovers, settle once per season and ignore current-season restarts", () => {
  const service = createClub("跨季联队", () => .1);
  const team = service.accountTeam(account.id);
  team.table.played = 3;
  team.table.points = 99;
  const normalOffer = service.createClubSponsorOffer(team, { type:"normal", durationSeasons:3, force:true });
  service.respondClubSponsorOffer(account, { offerId:normalOffer.id, action:"accept" });
  const namingOffer = service.createClubSponsorOffer(team, { type:"team", durationSeasons:1, force:true });
  service.respondClubSponsorOffer(account, { offerId:namingOffer.id, action:"accept" });
  const normalContract = team.clubManagement.sponsorship.activeContracts.find((contract) => contract.offerId === normalOffer.id);
  const installments = () => service.state.ledger.filter(row => row.contractId === normalContract.id).map(row => row.amount);
  assert.deepEqual(installments(), [4000]);
  assert.equal(normalContract.remainingSeasons, 3);
  assert.equal(team.name, `${team.clubManagement.baseTeamName}-${namingOffer.sponsorName}`);

  service.restartSeason();
  assert.equal(normalContract.remainingSeasons, 3);
  assert.ok(team.clubManagement.sponsorship.activeContracts.some((contract) => contract.offerId === namingOffer.id));

  assert.throws(() => service.startNewSeason(), /尚未完赛/);
  assert.deepEqual(installments(), [4000]);
  service.state.season.status = "completed";
  service.state.cup.status = "completed";
  const completedSeasonId = service.state.season.id;
  service.resetDailyCompetitions({ manual:true, skipRewardCheck:true, skipBackup:true, skipHonorRoomUpdate:true, skipArchive:true, skipSave:true, skipView:true });
  assert.equal(normalContract.remainingSeasons, 2);
  assert.equal(normalContract.lastSettledSeasonId, completedSeasonId);
  assert.equal(team.clubManagement.sponsorship.activeContracts.some((contract) => contract.offerId === namingOffer.id), false);
  assert.equal(team.name, team.clubManagement.baseTeamName);
  assert.equal(service.settleClubSponsorContractsForSeason(team, completedSeasonId), false);
  assert.equal(normalContract.remainingSeasons, 2);

  assert.deepEqual(installments(), [4000, 4000]);
  service.state.season.status = "completed";
  service.state.cup.status = "completed";
  service.startNewSeason();
  assert.deepEqual(installments(), [4000, 4000, 4000]);
  assert.equal(normalContract.remainingSeasons, 1);
  assert.ok(team.clubManagement.sponsorship.activeContracts.includes(normalContract));
});

test("旧版已付清的赞助合同跨季只扣期限", () => {
  const service = createClub("旧约联队");
  const team = service.accountTeam(account.id);
  const contract = { id:"legacy-paid", type:"normal", bonus:15000, durationSeasons:3, remainingSeasons:3 };
  team.clubManagement.sponsorship.activeContracts.push(contract);
  const balance = service.wallet(account.id).balance;
  service.settleClubSponsorContractsForSeason(team, service.state.season.id);
  assert.equal(contract.remainingSeasons, 2);
  assert.equal(service.wallet(account.id).balance, balance);
});

test("主动招商按赛季限次，签约、优先续约和解约分别结算", () => {
  const service = createClub("招商验证", () => .1);
  const team = service.accountTeam(account.id);
  const sponsorship = team.clubManagement.sponsorship;
  const respond = (action, body = {}) => service.respondClubSponsorOffer(account, { action, ...body });
  const wallet = service.wallet(account.id);
  wallet.balance = 50_000;
  respond("pitch");
  assert.equal(sponsorship.offers.filter(offer => offer.sourceCompetition === "pitch").length, 2);
  respond("pitch");
  assert.equal(wallet.balance, 47_000);
  assert.throws(() => respond("pitch"), /次数已用完/);
  assert.equal(wallet.balance, 47_000);
  const offer = sponsorship.offers.find(offer => offer.durationSeasons === 1);
  respond("accept", { offerId:offer.id });
  const contract = sponsorship.activeContracts.find(entry => entry.offerId === offer.id);
  assert.equal(wallet.balance, 47_000 + offer.seasonBonus);
  respond("renew", { contractId:contract.id });
  assert.equal(contract.seasonBonus, Math.round(offer.seasonBonus * 1.15 / 100) * 100);
  assert.equal(contract.remainingSeasons, 2);
  assert.throws(() => respond("renew", { contractId:contract.id }), /仅进入最后/);
  respond("terminate", { contractId:contract.id });
  assert.equal(wallet.balance, 47_000 + offer.seasonBonus - Math.round(contract.seasonBonus * 2 * .3));
  assert.equal(sponsorship.activeContracts.length, 0);
});

test("旧报价及缺目标的旧续约合同在展示、签约和换季时恢复品牌条款", () => {
  const service = createClub();
  const team = service.accountTeam(account.id);
  team.division = "A";
  team.table.won = 10;
  team.table.points = 99;
  const sponsorship = team.clubManagement.sponsorship;
  sponsorship.offers = [{id:"old-offer",status:"pending",sponsorId:"emirates",sponsorName:"阿联酋航空",type:"stadium",bonus:60000,durationSeasons:2}];
  sponsorship.activeContracts = [{id:"old-renewal",type:"normal",sponsorId:"samsung",seasonBonus:5800,remainingSeasons:2,renewed:true,kpi:null,kpiBonus:1500}];
  const view = service.clubManagementView(account).sponsorship;
  assert.equal(view.offers[0].kpi.metric,"rankTop2");
  assert.equal(view.offers[0].kpiBonus,11400);
  assert.equal(view.offers[0].relegationAction,"terminate");
  assert.equal(view.activeSponsors[0].kpiProgress.achieved,true);
  assert.equal(view.activeSponsors[0].kpiBonus,1900);
  service.respondClubSponsorOffer(account,{action:"accept",offerId:"old-offer"});
  const contract = sponsorship.activeContracts.find(entry=>entry.offerId==="old-offer");
  assert.equal(contract.seasonBonus,30000);
  assert.equal(service.evaluateClubSponsorKpi(team,contract).achieved,false);
  service.state.season.status="completed";
  const before = service.wallet(account.id).balance;
  service.state.competitionFormat.movements.push({seasonId:service.state.season.id,relegated:[team.id],standings:[{id:team.id,rank:8,division:"A"}]});
  service.settleClubSponsorContractsForSeason(team,service.state.season.id);
  assert.equal(service.wallet(account.id).balance,before+1900+4350);
  assert.equal(sponsorship.activeContracts.includes(contract),false);
  assert.equal(service.settleClubSponsorContractsForSeason(team,service.state.season.id),false);
});

test("杯赛资格按淘汰赛签表解锁，主场胜利与零封按正式联赛比分结算", () => {
  const service = createClub("业绩验证");
  const team = service.accountTeam(account.id);
  team.division = "B";
  const rival = service.state.teams.find(entry => entry.id !== team.id);
  const eligible = () => service.eligibleClubSponsorsForTeam(team).map(sponsor => sponsor.id);
  assert.ok(!eligible().includes("visa"));
  service.createKnockoutStage("quarterfinals", [team.id, rival.id]);
  assert.ok(eligible().includes("visa"));
  service.state.matches.push(
    { homeId:team.id, awayId:rival.id, score:[2, 0] },
    { homeId:rival.id, awayId:team.id, score:[0, 1] },
    { homeId:team.id, awayId:rival.id, score:[1, 3] },
    { homeId:team.id, awayId:rival.id, score:[0, 0], doubleForfeit:true },
    { homeId:team.id, awayId:rival.id, score:[4, 0], competition:"cup" },
  );
  const cleanSheets = { metric:"cleanSheets", target:2, label:"联赛零封" };
  assert.equal(service.evaluateClubSponsorKpi(team, cleanSheets).current, 2);
  assert.equal(service.evaluateClubSponsorKpi(team, {metric:"homeWins",target:2}).current, 1);
  const contract = {id:"kpi-visa", sponsorId:"visa", sponsorName:"维萨", type:"normal", tier:"T3", kpi:cleanSheets,
    seasonBonus:4000, kpiBonus:1000, remainingSeasons:2, relegationAction:"cut25"};
  team.clubManagement.sponsorship.activeContracts.push(contract);
  const seasonId = service.state.season.id;
  service.state.competitionFormat.movements.push({seasonId,relegated:[team.id],standings:[{id:team.id,rank:8,division:"A"}]});
  const before = service.wallet(account.id).balance;
  assert.equal(service.settleClubSponsorContractsForSeason(team, seasonId), true);
  assert.equal(contract.seasonBonus, 3000);
  assert.equal(service.wallet(account.id).balance, before + 1000 + 3000);
  assert.equal(service.settleClubSponsorContractsForSeason(team, seasonId), false);
  assert.equal(service.wallet(account.id).balance, before + 4000);
});

test("pending sponsor offers stop at five until the player accepts or rejects one", () => {
  const service = createClub("邀约联队", () => .1);
  const team = service.accountTeam(account.id);
  for (let index = 0; index < 4; index += 1) {
    assert.ok(service.createClubSponsorOffer(team, { type:"normal", durationSeasons:1, force:true }));
  }
  const pendingOffers = () => team.clubManagement.sponsorship.offers.filter((offer) => offer.status === "pending");
  assert.equal(pendingOffers().length, 5);
  assert.equal(service.createClubSponsorOffer(team, { type:"normal", durationSeasons:1, force:true }), null);
  service.respondClubSponsorOffer(account, { offerId:pendingOffers()[0].id, action:"reject" });
  assert.equal(pendingOffers().length, 4);
  assert.ok(service.createClubSponsorOffer(team, { type:"normal", durationSeasons:1, force:true }));
  assert.equal(pendingOffers().length, 5);
});

test("赞助报价按联赛轮次失效，旧报价、同轮重试和跨赛季均保留正确期限", () => {
  const service = createClub("期限验证", () => .1);
  const team = service.accountTeam(account.id);
  const old = team.clubManagement.sponsorship.offers[0];
  delete old.ttlRounds;
  delete old.remainingRounds;
  delete old.lastTickedRoundKey;
  assert.equal(service.clubManagementView(account).sponsorship.offers[0].remainingRounds, 3);
  const away = service.state.teams.find(other => other.id !== team.id);
  const [fresh] = service.rollClubSponsorOffersAfterMatch({ id:"last-fixture", competition:"league", round:1, homeId:team.id, awayId:away.id });
  service.finishRound(service.state.rounds[0]);
  assert.deepEqual([old.remainingRounds, fresh.remainingRounds], [2, 3]);
  service.expireClubSponsorOffersForRound(1);
  assert.deepEqual([old.remainingRounds, fresh.remainingRounds], [2, 3]);

  service.state.season.status = "completed";
  service.state.cup.status = "completed";
  service.startNewSeason();
  service.finishRound(service.state.rounds[0]);
  assert.deepEqual([old.remainingRounds, fresh.remainingRounds], [1, 2]);
  service.finishRound(service.state.rounds[1]);
  assert.deepEqual([old.status, fresh.remainingRounds], ["expired", 1]);
  assert.throws(() => service.respondClubSponsorOffer(account, {offerId:old.id, action:"accept"}));
  service.finishRound(service.state.rounds[2]);
  assert.equal(fresh.status, "expired");
});

test("赞助排名门槛、冠名席位和跨类型品牌去重在生成报价时生效", () => {
  const service = createClub("资格验证", () => .1);
  const team = service.accountTeam(account.id);
  team.division = "B";
  team.table.points = 99;
  team.table.played = 2;
  const tiers = () => service.clubManagementView(account).sponsorship.eligibleTiers;
  assert.deepEqual(tiers(), ["T1"]);
  assert.equal(service.createClubSponsorOffer(team, {type:"team", force:true}), null);
  team.table.played = 3;
  assert.deepEqual(tiers(), ["T1", "T2"]);
  const offers = ["normal","stadium","team"].map(type => service.createClubSponsorOffer(team, {type,force:true}));
  assert.equal(new Set(offers.map(offer => offer.sponsorId)).size, offers.length);
  const sponsorship = team.clubManagement.sponsorship;
  for (const type of ["normal","normal","normal","stadium","team"]) {
    sponsorship.activeContracts.push({type,remainingSeasons:1});
  }
  assert.ok(service.clubManagementView(account).sponsorship.pitch.slotsFull);
  const balance = service.wallet(account.id).balance, used = sponsorship.pitchCount ?? 0;
  assert.throws(() => service.respondClubSponsorOffer(account,{action:"pitch"}), /席位均已签满/);
  assert.equal(service.wallet(account.id).balance, balance);
  assert.equal(sponsorship.pitchCount ?? 0, used);
});

test("赛后随机报价以 22% 为界，黄超高档品牌按排名或杯赛资格开放", () => {
  const service = createClub();
  const team = service.accountTeam(account.id);
  const tiers = (rank, rankEstablished, cupQF = false, cupSF = false) =>
    [...new Set(service.eligibleClubSponsorsForTeam(team, {currentDivision:"A", rank, rankEstablished, cupQF, cupSF}).map(s => s.tier))];
  assert.deepEqual(tiers(1, false), ["T2"]);
  assert.deepEqual(tiers(6, true), ["T2"]);
  assert.deepEqual(tiers(5, true), ["T2","T3"]);
  assert.deepEqual(tiers(2, true), ["T2","T3","T4"]);
  assert.deepEqual(tiers(8, false, true, true), ["T2","T3","T4"]);
  service.rng = () => .22;
  assert.equal(service.createClubSponsorOffer(team), null);
  service.rng = () => .219;
  assert.ok(service.createClubSponsorOffer(team));
});
