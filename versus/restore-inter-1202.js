import inter from './repairs/inter-before-1202-takeover.json' with {type:'json'};
import {snapshotForReset} from './league-shard-store.js';
import {recordS4AssetTransaction,recycleS4Card,returnPlayerOwnershipToSystem} from './s4-assets.js';

// Reconstructed from NAS core revision 9357 and the four official reports before registration.
// Both league rounds had paid their eight private cards. Swiss round 2 had not closed yet.
// The same slot can be assigned again. Bind this correction to the actual registration.
const owner='P-DE0B76182C',joinedAt=1796179796133,reason='inter-1202-takeover';
const involved=entry=>entry.fromOwnerId===owner||entry.toOwnerId===owner;

export function restoreInter1202(service,host){
  const state=service.state;
  if(!service.statePath||state.inter1202Restore||host?.busy)return false;
  const index=state.teams.findIndex(t=>t.id===inter.id&&t.ownerId===owner&&t.joinedAt===joinedAt);
  if(index<0)return false;
  if(state.v4LocalLeagueRounds?.active||state.v4LocalCupEvents?.active||state.liveRound||state.liveCupRound||
      state.liveSeasonFinalRound||state.liveWorldCupRound||state.liveFriendlies?.some(m=>!m.completed))return false;

  const backup=service.backupFile('before-inter-1202-takeover.json');
  if(!backup)throw new Error('国际米兰席位恢复前未能备份当前存档');
  const before=snapshotForReset(state),manifest=service.shardStore?.manifest;
  try{
    const now=service.now(),slot=state.teams[index],assets=state.s4Assets,packs=state.s4Packs;
    for(const offer of state.cardTradeOffers)if(involved(offer)&&offer.status==='pending')service.failCardTradeOffer(offer,'误注册球队退出联赛');
    for(const listing of state.listings)if(listing.sellerId===owner&&listing.status==='active'){
      Object.assign(listing,{status:'cancelled',closedAt:now,cancelReason:reason});
    }
    for(const offer of state.loanOffers)if(involved(offer)&&offer.status==='pending')Object.assign(offer,{status:'expired',updatedAt:now});
    for(const loan of state.activeLoans)if(involved(loan)&&loan.status==='active'){
      Object.assign(loan,{status:'returned',returnedAt:now});
      const borrower=service.accountTeam(loan.toOwnerId);
      if(borrower)service.removeEmptyRosterFamily(borrower,loan.playerId);
    }
    for(const bet of state.matchPredictions.bets)if(bet.accountId===owner&&bet.status==='pending'){
      Object.assign(bet,{originalAmount:bet.amount,amount:0,status:'voided-by-team-dissolution',settledAt:now});
    }
    for(const invitation of state.friendlyInvitations)if(involved(invitation)&&invitation.status==='pending')invitation.status='cancelled';
    for(const fixture of state.friendlyFixtures)if(fixture.status==='scheduled'&&[fixture.homeId,fixture.awayId].includes(slot.id))fixture.status='cancelled';

    const cards=Object.values(assets.cards).filter(c=>c.ownerId===owner&&c.status==='active');
    const rights=Object.keys(assets.ownerships).filter(id=>assets.ownerships[id]===owner);
    for(const card of cards)recycleS4Card(state,card.id,reason,now);
    for(const id of rights)returnPlayerOwnershipToSystem(state,id,owner);
    if(cards.length)recordS4AssetTransaction(state,{id:reason,type:'team-withdrawal',fromOwnerId:owner,cardIds:cards.map(c=>c.id),createdAt:now});
    for(const [id,offer] of Object.entries(assets.traitOffers))if(offer.ownerId===owner)delete assets.traitOffers[id];
    for(const [id,assigned] of Object.entries(state.xPlayers.assignments))if(assigned===owner){
      delete state.xPlayers.assignments[id];delete state.xPlayers.configs[id];delete state.xPlayers.growth[id];
    }
    const packCount=(packs.inventory[owner]??[]).length;
    for(const bucket of [packs.inventory,packs.offers,packs.batchOpenings,packs.directReceipts,assets.rosterLimitBonuses,
      assets.cosmetics.inventory,assets.cosmetics.equipped,state.drafts,state.shopOffers,state.rewardOffers,state.mirrorMarketplace?.uploads]){
      if(bucket)delete bucket[owner];
    }
    const wallet=state.wallets[owner],balance=wallet?.balance??0;
    if(balance)state.ledger.push({id:reason,type:'team-withdrawal',accountId:owner,amount:-balance,createdAt:now});
    if(wallet)wallet.balance=0;
    // Historical results belong to the slot, including matches completed after the takeover.
    const restored=structuredClone(inter);
    for(const key of ['division','table','form','championBadges','seasonFinalChampionStars'])restored[key]=snapshotForReset(slot[key]);
    state.teams[index]=restored;
    state.inbox[slot.id]=(state.inbox[slot.id]??[]).filter(message=>message.createdAt<joinedAt);
    state.inter1202Restore={at:now,teamId:slot.id,accountId:owner,joinedAt,cards:cards.length,rights:rights.length,packs:packCount,balance};
    service.save({skipDailyBackup:true});
    service.playerDirectoryCache=null;
    return true;
  }catch(error){
    if(service.shardStore?.manifest===manifest)service.adoptState(before);
    throw error;
  }
}
