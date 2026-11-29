import {roleGroup} from '../shared/football/schema.js';
import {aiOffseasonRoster,planAiClub,seededAiRandom} from './ai-clubs.js';
import {isS4Legend,isXPlayer,REAL_PLAYERS,REAL_PLAYER_BY_ID} from './player-pool.js';
import {traitAllowsSeries,YDL_TRAIT_CARDS} from './trait-pool.js';
import {chooseAiTrait,isAiSponsorTrait} from './ai-trait-selection.js';
import {compareLineupCards} from './public/s4-card-priority.js';
import {rollSpecialAttributes} from './public/s4-special-attributes.js';
import {applyS4Enhancement,S4_ENHANCEMENT,s4EnhancementChanceForLevels} from './s4-balance.js';

export const PRIVATE_MIXED_LEGEND_RATE=.015;
const detached=value=>JSON.parse(JSON.stringify(value));
const draw=(items,rng)=>items[Math.floor(rng()*items.length)];
function addCard(vault,player,level,rng,teamId){
  const card={id:`ai:${teamId}:${++vault.sequence}`,playerId:player.id,upgradeLevel:level,traitIds:[],specialAttributes:rollSpecialAttributes(player,rng)};
  (vault.cards[player.id]??=[]).push(card);
  return card;
}
function initialVault(team){
  const vault={privateIds:[],cards:{},equipped:{},grants:{},sequence:0};
  const rng=seededAiRandom('ai-starters:'+team.id+':'+team.aiClub.clubId);
  for(const id of team.rosterIds){
    const p=REAL_PLAYER_BY_ID[id];
    if(!isS4Legend(p)&&!isXPlayer(p))vault.privateIds.push(id);
    vault.equipped[id]=addCard(vault,p,0,rng,team.id).id;
  }
  return vault;
}
function chooseSigning(players,team){
  const quality=p=>p.overall-(Math.min(...team.rosterIds.map(id=>REAL_PLAYER_BY_ID[id]).filter(q=>q.role===p.role).map(q=>q.overall),99));
  return players.reduce((best,p)=>!best||quality(p)>quality(best)?p:best,null);
}
function sampleThree(pool,rng){
  const remaining=[...pool],options=[];
  while(options.length<3&&remaining.length)options.push(remaining.splice(Math.floor(rng()*remaining.length),1)[0]);
  return options;
}

// Every club has its own rights and RNG stream. A grant publishes all its cards at once.
export function grantAiReward(team,season,key,pack,quantity=1){
  if(!team?.aiClub||team.ownerId)return null;
  const grantId=season+':'+key;
  if(team.aiDevelopment?.grants[grantId])return team.aiDevelopment.grants[grantId];
  const vault=team.aiDevelopment?detached(team.aiDevelopment):initialVault(team);
  const rng=seededAiRandom(JSON.stringify([team.id,season,key])),ids=[];
  const legends=REAL_PLAYERS.filter(isS4Legend);
  for(let i=0;i<quantity;i++){
    const privatePool=vault.privateIds.map(id=>REAL_PLAYER_BY_ID[id]);
    let p,level=0;
    switch(pack){
      case 'private-mixed':p=draw(rng()<PRIVATE_MIXED_LEGEND_RATE?legends:privatePool,rng);break;
      case 'cup-private-position':{
        const target=chooseSigning(privatePool,team);
        p=draw(privatePool.filter(q=>q.pool===target.pool),rng);break;
      }
      case 'public-random':{
        const available=REAL_PLAYERS.filter(q=>!isS4Legend(q)&&!isXPlayer(q)&&!vault.privateIds.includes(q.id));
        p=chooseSigning(sampleThree(available,rng),team);
        if(p)vault.privateIds.push(p.id);
        break;
      }
      case 'legend-random':p=chooseSigning(sampleThree(legends,rng),team);break;
      case 'admin-legend-choice-plus1':
      case 'admin-legend-choice-plus2':
        p=chooseSigning(legends,team);level=pack.endsWith('plus2')?2:1;break;
      default:throw new Error('未知AI成长奖励 '+pack);
    }
    if(p)ids.push(addCard(vault,p,level,rng,team.id).id);
  }
  const receipt={pack,cardIds:ids};
  vault.grants[grantId]=receipt;
  team.aiDevelopment=vault;
  return receipt;
}

function drawAiTrait(team,card,player,rng){
  const group=roleGroup(player.role);
  const pool=YDL_TRAIT_CARDS.filter(t=>traitAllowsSeries(t,player)&&!isAiSponsorTrait(t)&&!card.traitIds.includes(t.id)&&t.eligibleRoleGroups?.some(g=>g===group||g==='ANY'));
  const selected=chooseAiTrait(team,player,sampleThree(pool,rng));
  if(!selected)throw new Error('AI球员没有可选特性 '+player.id);
  return selected;
}

export function replaceAiSponsorTraits(team){
  const changes=[];
  if(team.ownerId||!team.aiClub||!team.aiDevelopment)return changes;
  const excluded=new Set(YDL_TRAIT_CARDS.filter(isAiSponsorTrait).map(t=>t.id));
  for(const cards of Object.values(team.aiDevelopment.cards))for(const card of cards){
    for(const [slot,old] of (card.traitIds??[]).entries()){
      if(!excluded.has(old))continue;
      const player=REAL_PLAYER_BY_ID[card.playerId];
      const rng=seededAiRandom(JSON.stringify(['replace-ai-sponsor',team.id,card.id,slot]));
      const selected=drawAiTrait(team,card,player,rng);
      card.traitIds[slot]=selected.id;
      changes.push({team:team.name,player:player.name,cardId:card.id,slot,old,selected:selected.id,name:selected.name});
    }
  }
  return changes;
}

export function developAiClub(team,season){
  if(team.ownerId||!team.aiClub||!team.aiDevelopment||team.aiDevelopment.offseasons?.[season]||team.aiDevelopment.lastOffseason===season)return false;
  const vault=detached(team.aiDevelopment),rng=seededAiRandom('ai-offseason:'+team.id+':'+season);
  const candidates=[];
  for(const [id,cards] of Object.entries(vault.cards)){
    const p=REAL_PLAYER_BY_ID[id];
    for(let level=0;level<S4_ENHANCEMENT.maxLevel;){
      const equal=cards.filter(c=>c.upgradeLevel===level).sort(compareLineupCards);
      if(equal.length<2){level++;continue;}
      const main=equal[0],material=equal.at(-1);
      cards.splice(cards.indexOf(material),1);
      if(rng()*100<s4EnhancementChanceForLevels(level,level)){
        main.upgradeLevel++;
        const unlocked=S4_ENHANCEMENT.traitUnlockLevels.filter(level=>level<=main.upgradeLevel).length;
        if(main.traitIds.length<unlocked)main.traitIds.push(drawAiTrait(team,main,p,rng).id);
      }else if(level>=3){main.upgradeLevel--;level--;}
    }
    const best=cards.sort(compareLineupCards)[0];
    vault.equipped[id]=best.id;
    candidates.push(applyS4Enhancement(p,best));
  }
  const roster=aiOffseasonRoster(team,candidates);
  const playerState=Object.fromEntries(roster.rosterIds.map(id=>[id,team.playerState?.[id]??{fitness:100}]));
  const next={...team,...roster,playerState};
  const configuration=planAiClub(next,candidates).configuration;
  vault.lastOffseason=season;
  (vault.offseasons??={})[season]=true;
  Object.assign(team,roster,configuration,{playerState,aiDevelopment:vault});
  return true;
}
