import { versusRooms } from "./room-service.js";
import { yellowDogsLeague } from "./league-service.js";
import { measureRuntimeSync } from "../src/runtime-metrics.js";
import {researchPackage,teamPackage,sendPackage} from './agent-packages.js';
import {agentMatchHistory} from './agent-match-history.js';


function bearerToken(request) {
  const value = request.headers.authorization ?? "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

const isLeagueBroadcast = (code) => String(code ?? "").toUpperCase().startsWith("YDL-");

export async function handleVersusApi(request, response, pathname, readJson, sendJson) {
  const body = request.method === "POST" ? await readJson(request) : {};
  const code = body.code ?? pathname.split("/")[4];
  const playerToken = bearerToken(request) || body.token;
  if(request.method==='GET'&&pathname==='/api/versus/ai-research.zip'){
    return sendPackage(response,await researchPackage(),'YFFM1-engine-and-tactics.zip',false);
  }
  if (request.method === "GET" && pathname === "/api/versus/release-notices") {
    return sendJson(response, 200, {ok:true, notices:versusRooms.readReleaseNotices()});
  }
  const offlineYdl = process.env.YDL_OFFLINE_MODE === "1";
  if (offlineYdl) {
    const disabledLeagueFeature = [
      "/api/versus/league/friendlies/",
      "/api/versus/league/ai-training/",
      "/api/versus/league/mirror-marketplace/",
    ].some((prefix) => pathname.startsWith(prefix));
    const allowed = pathname.startsWith("/api/versus/league")
      || ["/api/versus/live", "/api/versus/activity", "/api/versus/broadcasts", "/api/versus/profile"].includes(pathname)
      || pathname === "/api/versus/watch" && isLeagueBroadcast(body.code)
      || pathname === "/api/versus/watch/resume" && isLeagueBroadcast(body.code)
      || /^\/api\/versus\/watch\/YDL-/i.test(pathname)
      || pathname.endsWith("/leave-watch") && isLeagueBroadcast(code);
    if (!allowed || disabledLeagueFeature) return sendJson(response, 404, { ok:false, error:"该功能未包含在YDL单机版中" });
  }
  let result;
  if (pathname.startsWith("/api/versus/league")) {
    if (pathname === "/api/versus/league/loans" && request.method === "GET") {
      const owner = versusRooms.account(request.headers["x-player-id"], bearerToken(request));
      return sendJson(response, 200, { ok:true, loanMarket:yellowDogsLeague.loanMarketView(owner.id) });
    }
    if (request.method !== "POST") return sendJson(response, 405, { ok:false, error:"league API requires POST" });
    const account = versusRooms.account(body.playerId, body.accountToken);
    if(pathname.startsWith('/api/versus/league/ai-manager/')){
      response.setHeader('Cache-Control','private, no-store');
      if(pathname.endsWith('/handoff')){
        const snapshot=yellowDogsLeague.agentTeamSnapshot(account);
        return sendPackage(response,await teamPackage(snapshot,body.schemeId,agentMatchHistory(yellowDogsLeague,account)),'YFFM1-team-handoff.zip',true);
      }
      if(pathname.endsWith('/context')){
        const {teamName,seasonId,activeSchemeId,schemes,assignments}=yellowDogsLeague.agentTeamSnapshot(account);
        return sendJson(response,200,{ok:true,teamName,seasonId,activeSchemeId,schemes:schemes.map(({id,name})=>({id,name})),assignments});
      }
      const apply=pathname==='/api/versus/league/ai-manager/apply';
      if(apply||pathname==='/api/versus/league/ai-manager/preview'){
        if(apply&&(typeof body.signature!=='string'||!body.signature))throw new Error('请先预览并确认战术方案');
        const result=await yellowDogsLeague.lineupImport(account,body.code,apply?body.signature:null);
        return sendJson(response,200,{ok:true,result});
      }
      return sendJson(response,404,{ok:false,error:'没有这个球队管理操作'});
    }
    const developer = process.env.VERSUS_PUBLIC_ONLY !== "1";
    if (pathname === "/api/versus/league") result = { league:measureRuntimeSync("league.view", () => yellowDogsLeague.view(account, { developer, includePlayerDirectory:false })) };
    else if (pathname === "/api/versus/league/standings") result = { standings:yellowDogsLeague.landingStandings(account) };
    else if (pathname === "/api/versus/league/season-final") result = { seasonFinalTournament:yellowDogsLeague.seasonFinalTournamentView(account) };
    else if (pathname === "/api/versus/league/season-final/ban") { yellowDogsLeague.submitSeasonFinalBan(account, body.selection); result = { league:yellowDogsLeague.view(account, { developer, includePlayerDirectory:false }) }; }
    else if (pathname === "/api/versus/league/season-final/simulate" && developer) result = { seasonFinalTournament:yellowDogsLeague.simulateNextSeasonFinalMatch() };
    else if (pathname === "/api/versus/league/head") {
      result = {head:measureRuntimeSync("league.head", () => yellowDogsLeague.leagueHead(account))};
      if (typeof body.limitedShopRevision === "string" && body.limitedShopRevision !== yellowDogsLeague.limitedShopRevision()) {
        result.head.limitedCards = yellowDogsLeague.limitedShopView();
      }
    }
    else if (pathname === "/api/versus/league/draft/start") result = yellowDogsLeague.beginDraft(account, body.teamName, body);
    else if (pathname === "/api/versus/league/draft/preferences") result = yellowDogsLeague.configureBatchDraft(account, body);
    else if (pathname === "/api/versus/league/draft/reveal") result = yellowDogsLeague.revealBatchDraft(account, body);
    else if (pathname === "/api/versus/league/draft/candidate") result = yellowDogsLeague.favoriteBatchDraft(account, body);
    else if (pathname === "/api/versus/league/draft/draw") result = yellowDogsLeague.drawDraft(account, body.pool);
    else if (pathname === "/api/versus/league/draft/choose") result = yellowDogsLeague.chooseDraft(account, body.leaguePlayerId);
    else if (pathname === "/api/versus/league/draft/x-player") result = yellowDogsLeague.chooseXPlayer(account, body.leaguePlayerId);
    else if (pathname === "/api/versus/league/draft/x-configure") result = yellowDogsLeague.configureXPlayer(account, body);
    else if (pathname === "/api/versus/league/draft/x-trait") result = yellowDogsLeague.chooseXPlayerTrait(account, body.traitId);
    else if (pathname === "/api/versus/league/draft/reset") result = { league:yellowDogsLeague.resetDraft(account, body) };
    else if (pathname === "/api/versus/league/draft/auto" && developer) result = yellowDogsLeague.autoDraft(account);
    else if (pathname === "/api/versus/league/draft/finish") result = { league:yellowDogsLeague.finishDraft(account, body) };
    else if (pathname === "/api/versus/league/team") result = { teamSave:yellowDogsLeague.saveTeam(account, body, { compact:true }) };
    else if (pathname === "/api/versus/league/team/recommend") result = { recommendation:yellowDogsLeague.recommendedLineups(account,body.mode,body.locks) };
    else if (pathname === "/api/versus/league/team/recommend/apply") result = { teamSave:yellowDogsLeague.applyRecommendedLineups(account,body.mode,body.signature,body.locks) };
    else if (pathname === "/api/versus/league/team/tactical-shape-preview") result = { tacticalShapePreview:yellowDogsLeague.tacticalShapePreview(account, body) };
    else if (pathname === "/api/versus/league/team/tactical-radar") result = { tacticalRadar:yellowDogsLeague.teamTacticalRadar(account, body) };
    else if (pathname === "/api/versus/league/team/tactical-outlook") result = { tacticalOutlook:yellowDogsLeague.tacticalOutlook(account, body) };
    else if (pathname === "/api/versus/league/team/lineup-scheme") result = { teamSave:yellowDogsLeague.updateLineupScheme(account, body, { compact:true }) };
    else if (pathname === "/api/versus/league/team/lineup-share/export") result = { lineupShare:body.format==='YFS2'?await yellowDogsLeague.backupLineupBoard(account,body):yellowDogsLeague.exportLineupScheme(account) };
    else if (pathname === "/api/versus/league/team/lineup-share/backups") result = { backups:await yellowDogsLeague.lineupBackups.list(account.id) };
    else if (pathname === "/api/versus/league/team/lineup-share/import") result = { teamSave:yellowDogsLeague.importLineupScheme(account, body.code, { compact:true, lineupSchemeId:body.lineupSchemeId, lineupSchemeRevision:body.lineupSchemeRevision }) };
    else if (pathname === "/api/versus/league/world-cup/roster") result = { worldCupSave:yellowDogsLeague.saveWorldCupRoster(account, body.selectedIds) };
    else if (pathname === "/api/versus/league/world-cup/tactics") result = { worldCupSave:yellowDogsLeague.saveWorldCupTactics(account, body) };
    else if (pathname === "/api/versus/league/team/rename") result = { league:yellowDogsLeague.renameTeam(account, body.teamName) };
    else if (pathname === "/api/versus/league/club/kits") result = { league:yellowDogsLeague.updateClubKits(account, body) };
    else if (pathname === "/api/versus/league/club/stadium") result = { league:yellowDogsLeague.updateClubStadium(account, body) };
    else if (pathname === "/api/versus/league/club/stadium/expand") result = { league:yellowDogsLeague.expandClubStadium(account) };
    else if (pathname === "/api/versus/league/club/sponsor/respond") result = { league:yellowDogsLeague.respondClubSponsorOffer(account, body) };
    else if (pathname === "/api/versus/league/team/detail") result = { team:measureRuntimeSync("league.teamDetail", () => yellowDogsLeague.teamDetail(account, body.teamId)) };
    else if (pathname === "/api/versus/league/team/history") result = { teamHistory:measureRuntimeSync("league.teamHistory", () => yellowDogsLeague.teamHistoryPage(account, body.teamId, body.offset, body.limit)) };
    else if (pathname === "/api/versus/league/match/detail") result = { match:await yellowDogsLeague.matchDetailWithReview(account, body.matchId) };
    else if (pathname === "/api/versus/league/match/tactical-replay") return sendJson(response,200,await yellowDogsLeague.matchTacticalReplay(account,body.matchId,body.segment));
    else if (pathname === "/api/versus/league/predictions") result = { predictions:yellowDogsLeague.predictionView(account) };
    else if (pathname === "/api/versus/league/predictions/bet") result = { predictions:yellowDogsLeague.placeMatchPrediction(account, body.marketId, body.category, body.selection, body.amount, { compact:true }) };
    else if (pathname === "/api/versus/league/player-directory") result = { playerDirectory:measureRuntimeSync("league.playerDirectory", () => yellowDogsLeague.playerDirectoryView(account)), updatedAt:yellowDogsLeague.state.updatedAt };
    else if (pathname === "/api/versus/league/club-history") result = {history:yellowDogsLeague.clubHistoryView(account)};
    else if (pathname === "/api/versus/league/honor-room") result = { honorRoom:measureRuntimeSync("league.honorRoom", () => yellowDogsLeague.honorRoomView(account)) };
    else if (pathname === "/api/versus/league/season-recap/seen") result = { seen:yellowDogsLeague.markSeasonRecapSeen(account,body.seasonId) };
    else if (pathname === "/api/versus/league/inbox/list") result = { inboxPage:yellowDogsLeague.inboxList(account,body) };
    else if (pathname === "/api/versus/league/inbox/detail") result = { inboxDetail:yellowDogsLeague.inboxDetail(account,body.messageId) };
    else if (pathname === "/api/versus/league/inbox/selection") result = { inboxSelection:yellowDogsLeague.inboxSelection(account,body) };
    else if (pathname === "/api/versus/league/inbox/apply-selection") result = { inboxMutation:yellowDogsLeague.applyInboxSelection(account,body.selectionToken) };
    else if (pathname === "/api/versus/league/inbox/read") result = { inboxRead:yellowDogsLeague.readInbox(account, body.messageId, { compact:true,expectedUpdatedAt:body.expectedUpdatedAt }) };
    else if (pathname === "/api/versus/league/inbox/read-batch") result = { inboxReadBatch:yellowDogsLeague.readInboxBatch(account, body.messageIds, {category:body.category}) };
    else if (pathname === "/api/versus/league/inbox/delete") result = { inboxMutation:yellowDogsLeague.deleteInbox(account, body.messageId, {compact:true}) };
    else if (pathname === "/api/versus/league/inbox/delete-batch") result = { inboxMutation:yellowDogsLeague.deleteInboxBatch(account, body.mode, {compact:true,category:body.category,messageIds:body.messageIds,unreadOnly:body.unreadOnly === true}) };
    else if (pathname === "/api/versus/league/friendlies/invite") result = { invitation:yellowDogsLeague.createFriendlyInvitation(account, body.targetTeamId, { compact:true }) };
    else if (pathname === "/api/versus/league/friendlies/respond") result = { league:yellowDogsLeague.resolveFriendlyInvitation(account, body.invitationId, body.action, { compact:true }) };
    else if (pathname === "/api/versus/league/ai-training/start") result = yellowDogsLeague.createAiTraining(account, body);
    else if (pathname === "/api/versus/league/mirror-marketplace/batch-simulate") result = yellowDogsLeague.createMirrorBatchSimulation(account, body);
    else if (pathname === "/api/versus/league/mirror-marketplace/compute-node/save") result = yellowDogsLeague.saveMirrorComputeNode(account, body);
    else if (pathname === "/api/versus/league/mirror-marketplace/compute-node/remove") result = yellowDogsLeague.removeMirrorComputeNode(account, body.nodeId);
    else if (pathname === "/api/versus/league/ai-training/end") result = yellowDogsLeague.endAiTraining(account, body.code);
    else if (pathname === "/api/versus/league/mirror-marketplace/upload") result = yellowDogsLeague.setFullMirrorUpload(account, body.enabled === true);
    else if (pathname === "/api/versus/league/shop/buy-limited-card") result = { league:yellowDogsLeague.buyLimitedShopCard(account, body.offerId) };
    else if (pathname === "/api/versus/league/shop/buy-s4") result = { league:yellowDogsLeague.buyS4Packs(account, body.packType, body.quantity, { compact:true }) };
    else if (pathname === "/api/versus/league/shop/buy-roster-expansion") result = { league:yellowDogsLeague.buyRosterExpansion(account, body.quantity, { compact:true }) };
    else if (pathname === "/api/versus/league/shop/buy-meteor-stand") result = { league:yellowDogsLeague.buyMeteorStand(account, { compact:true }) };
    else if (pathname === "/api/versus/league/loans") result = { loanMarket:yellowDogsLeague.loanMarketView(account.id) };
    else if (["/api/versus/league/loans/create","/api/versus/league/loans/respond","/api/versus/league/loans/withdraw"].includes(pathname)) {
      if (pathname.endsWith("/create")) yellowDogsLeague.createLoanOffer(account, body);
      else if (pathname.endsWith("/respond")) yellowDogsLeague.respondLoanOffer(account, body);
      else yellowDogsLeague.withdrawLoanOffer(account, body);
      result = { league:yellowDogsLeague.view(account, { developer, includePlayerDirectory:false }) };
    }
    else if (pathname === "/api/versus/league/coach/hire") result = { league:yellowDogsLeague.hireHeadCoach(account, body) };
    else if (pathname === "/api/versus/league/coach/fire") result = { league:yellowDogsLeague.fireHeadCoach(account, body) };
    else if (pathname === "/api/versus/league/coach/tactic") result = { league:yellowDogsLeague.toggleHeadCoachTactic(account, body) };
    else if (pathname === "/api/versus/league/x-growth/buy") result = { growth:yellowDogsLeague.buyXGrowthPoints(account, body.quantity, { compact:true, requestId:body.requestId }) };
    else if (pathname === "/api/versus/league/x-growth/spend") result = { growth:yellowDogsLeague.spendXGrowthPoints(account, body.field, body.amount, { compact:true, requestId:body.requestId }) };
    else if (pathname === "/api/versus/league/x-growth/reset") result = { growth:yellowDogsLeague.resetXGrowth(account, body.role, body.secondaryRole, { compact:true, requestId:body.requestId, traitId:body.traitId }) };
    else if (pathname === "/api/versus/league/packs/open") result = { league:yellowDogsLeague.openS4Pack(account, body.packId, { compact:true }) };
    else if (pathname === "/api/versus/league/packs/open-batch") result = { league:yellowDogsLeague.openS4PacksBatch(account, body.packIds, { compact:true,requestId:body.requestId }) };
    else if (pathname === "/api/versus/league/packs/batch-result") result = { league:yellowDogsLeague.directPackBatchResult(account,body.requestId) };
    else if (pathname === "/api/versus/league/packs/choose") result = { league:yellowDogsLeague.chooseS4Pack(account, body.offerId, body.choiceId ?? body.leaguePlayerId, { compact:true }) };
    else if (pathname === "/api/versus/league/cosmetics/equip") result = { league:yellowDogsLeague.equipCosmetic(account, body.itemId, body.slot, { compact:true }) };
    else if (["/api/versus/league/shop/buy", "/api/versus/league/shop/choose", "/api/versus/league/reward/open", "/api/versus/league/reward/choose"].includes(pathname)) throw new Error("旧赛季卡包已经全部下架");
    else if (pathname === "/api/versus/league/market/list") result = { league:yellowDogsLeague.listPlayer(account, body.leaguePlayerId, body.price, { compact:true }) };
    else if (pathname === "/api/versus/league/market/list-card") result = { league:yellowDogsLeague.listCard(account, body.cardId, body.price, { compact:true }) };
    else if (pathname === "/api/versus/league/market/list-cosmetic") result = { league:yellowDogsLeague.listCosmetic(account, body.cosmeticItemId, body.price, { compact:true }) };
    else if (pathname === "/api/versus/league/market/list-ownership") result = { league:yellowDogsLeague.listOwnership(account, body.leaguePlayerId, body.price, body.retainedCardId, { compact:true }) };
    else if (pathname === "/api/versus/league/market/cancel") result = { league:yellowDogsLeague.cancelListing(account, body.listingId, { compact:true }) };
    else if (pathname === "/api/versus/league/market/buy") result = { league:yellowDogsLeague.buyListing(account, body.listingId, { compact:true }) };
    else if (pathname === "/api/versus/league/player/release") result = { league:yellowDogsLeague.releasePlayer(account, body.leaguePlayerId, { compact:true }) };
    else if (pathname === "/api/versus/league/card/release") result = { league:yellowDogsLeague.releaseCard(account, body.cardId, body.confirmOwnershipReturn === true, { compact:true }) };
    else if (pathname === "/api/versus/league/cards/release") result = { league:yellowDogsLeague.releaseCards(account, body.cardIds, { compact:true }) };
    else if (pathname === "/api/versus/league/card-trades/create" || pathname === "/api/versus/league/card-trades/preview") {
      const preview = pathname.endsWith("/preview");
      const value = yellowDogsLeague.createCardTradeOffer(account, body.targetOwnerId, body.offeredCardIds, body.requestedCardIds, body.coinAmount, {
        compact:true, preview, requirePreview:true, previewKey:body.previewKey, coinSide:body.coinSide,
        offeredOwnershipIds:body.offeredOwnershipIds, requestedOwnershipIds:body.requestedOwnershipIds,
      });
      result = preview ? value : {league:value};
    }
    else if (pathname === "/api/versus/league/card-trades/respond") result = { league:yellowDogsLeague.resolveCardTradeOffer(account, body.tradeOfferId, body.action, { compact:true }) };
    else if (pathname === "/api/versus/league/card-trades/withdraw") result = { league:yellowDogsLeague.withdrawCardTradeOffer(account, body.tradeOfferId, { compact:true }) };
    else if (pathname === "/api/versus/league/card/favorite") result = { cardFavorite:yellowDogsLeague.setS4CardFavorite(account, body.cardId, body.favorite) };
    else if (pathname === "/api/versus/league/card/enhance") result = { enhancement:yellowDogsLeague.enhanceS4Card(account, body.mainCardId, body.materialCardId, body.useProtection === true, { compact:true, requestId:body.requestId, confirmedFavoriteIds:body.confirmedFavoriteIds }) };
    else if (pathname === "/api/versus/league/card/enhance-batch") result = { batchEnhancement:yellowDogsLeague.batchEnhanceS4Cards(account, body.batchPlayerId, body.mainLevel, body.materialLevel, body.quantity, { compact:true, confirmedFavoriteIds:body.confirmedFavoriteIds }) };
    else if (pathname === "/api/versus/league/card/enhancement-trait") result = { enhancementTrait:yellowDogsLeague.chooseS4EnhancementTrait(account, body.offerId, body.traitId, { compact:true }) };
    else if (pathname === "/api/versus/league/ownership/return") result = { league:yellowDogsLeague.returnOwnership(account, body.leaguePlayerId, { compact:true }) };
    else if (pathname === "/api/versus/league/ownership/return-batch") result = { league:yellowDogsLeague.returnOwnerships(account, body.leaguePlayerIds, { compact:true }) };
    else if (pathname === "/api/versus/league/simulate" && developer) { await yellowDogsLeague.simulateNextRound(); result = { league:yellowDogsLeague.view(account, { developer, includePlayerDirectory:false }) }; }
    else return sendJson(response, 404, { ok:false, error:"league API not found" });
  }
  else if (request.method === "POST" && pathname === "/api/versus/live") {
    const account = versusRooms.account(body.playerId, body.accountToken);
    result = { live:yellowDogsLeague.liveView(account) };
  }
  else if (request.method === "POST" && pathname === "/api/versus/activity") {
    versusRooms.account(body.playerId, body.accountToken);
    result = { active:true };
  }
  else if (request.method === "GET" && pathname === "/api/versus/broadcasts") {
    const listings=yellowDogsLeague.scheduledBroadcasts();
    for(const row of listings)Object.assign(row,yellowDogsLeague.scheduledHost?.broadcastAudience?.(row.v4MatchId));
    if(new URL(request.url,"http://localhost").searchParams.get("scores")==="1" && yellowDogsLeague.scheduledHost?.scoreboards){
      const scores=await yellowDogsLeague.scheduledHost.scoreboards(request,listings.map(row=>row.v4MatchId));
      for(const row of listings)Object.assign(row,scores.get(row.v4MatchId));
    }
    result={broadcasts:[...versusRooms.broadcasts(),...yellowDogsLeague.broadcasts()],scheduledBroadcasts:listings,upcomingBroadcasts:yellowDogsLeague.upcomingBroadcasts()};
  }
  else if (request.method === "POST" && pathname === "/api/versus/register") result = versusRooms.register(body.nickname, body.password, body.legacyAccountToken);
  else if (request.method === "POST" && pathname === "/api/versus/login") result = versusRooms.login(body.nickname, body.password);
  else if (request.method === "POST" && pathname === "/api/versus/watch") result = isLeagueBroadcast(body.code) ? yellowDogsLeague.watch(body.code, body.name, body.spectatorToken) : versusRooms.watch(body.code, body.name, body.spectatorToken);
  else if (request.method === "POST" && pathname === "/api/versus/watch/resume") {
    let account = null;
    if (body.playerId || body.accountToken) {
      try { account = versusRooms.account(body.playerId, body.accountToken); }
      catch { return sendJson(response, 401, { ok:false, error:"账号登录已失效，请重新登录后观看", errorCode:"BROADCAST_FORBIDDEN" }); }
    }
    result = isLeagueBroadcast(body.code) ? yellowDogsLeague.resumeWatch(body.code, body.name, body.spectatorToken, account) : versusRooms.resumeWatch(body.code, body.name, body.spectatorToken);
  }
  else if (request.method === "GET" && /^\/api\/versus\/watch\/[^/]+$/.test(pathname)) result = { broadcast:isLeagueBroadcast(code) ? yellowDogsLeague.watchView(code, playerToken) : versusRooms.watchView(code, playerToken) };
  else if (request.method === "POST" && pathname.endsWith("/leave-watch")) result = isLeagueBroadcast(code) ? yellowDogsLeague.leaveWatch(code, playerToken) : versusRooms.leaveWatch(code, playerToken);
  else if (request.method === "POST" && pathname === "/api/versus/identity") result = versusRooms.bindAccount(body.playerId, body.accountToken, body.name);
  else if (request.method === "POST" && pathname === "/api/versus/profile") result = { profile: versusRooms.profile(body.playerId, body.accountToken) };
  else if (request.method === "POST" && pathname === "/api/versus/profile/release-notice") result = versusRooms.releaseNotice(body);
  else if (request.method === "POST" && pathname === "/api/versus/profile/password") result = versusRooms.changePassword(body.playerId, body.accountToken, body.currentPassword, body.nextPassword);
  else if (request.method === "POST" && pathname === "/api/versus/profile/match") result = { match: versusRooms.profileMatch(body.playerId, body.accountToken, body.matchId) };
  else if (request.method === "POST" && pathname === "/api/versus/rooms") result = versusRooms.create(body.name, body.customCode, body.playerId, body.accountToken, body.competitionMode);
  else if (request.method === "POST" && pathname === "/api/versus/dev-room") result = versusRooms.createDeveloperRoom(body.name, Boolean(body.quickStart));
  else if (request.method === "POST" && pathname === "/api/versus/join") result = versusRooms.join(body.code, body.name, body.playerId, body.accountToken);
  else if (request.method === "GET" && /^\/api\/versus\/rooms\/[^/]+$/.test(pathname)) result = { room: versusRooms.view(versusRooms.getRoom(code), playerToken) };
  else if (request.method === "POST" && pathname.endsWith("/draw-player")) result = { room: versusRooms.drawPlayers(code, playerToken, body.pool) };
  else if (request.method === "POST" && pathname.endsWith("/choose-player")) result = { room: versusRooms.choosePlayer(code, playerToken, body.playerId) };
  else if (request.method === "POST" && pathname.endsWith("/import-lineup")) result = { room: versusRooms.importLineup(code, playerToken, body.seed) };
  else if (request.method === "POST" && pathname.endsWith("/export-lineup")) result = versusRooms.exportLineup(code, playerToken);
  else if (request.method === "POST" && pathname.endsWith("/rematch")) result = { room: versusRooms.requestRematch(code, playerToken) };
  else if (request.method === "POST" && pathname.endsWith("/choose-trait")) result = { room: versusRooms.chooseTrait(code, playerToken, body.traitId) };
  else if (request.method === "POST" && pathname.endsWith("/pause")) result = { room: versusRooms.requestPause(code, playerToken) };
  else if (request.method === "POST" && pathname.endsWith("/live-tactics")) result = { room: versusRooms.saveLiveTactics(code, playerToken, body) };
  else if (request.method === "POST" && pathname.endsWith("/resume")) result = { room: versusRooms.resumeMatch(code, playerToken) };
  else if (request.method === "POST" && pathname.endsWith("/tactics")) result = { room: versusRooms.saveTactics(code, playerToken, body) };
  else return sendJson(response, 404, { ok: false, error: "versus API not found" });
  return sendJson(response, 200, { ok: true, ...result });
}
