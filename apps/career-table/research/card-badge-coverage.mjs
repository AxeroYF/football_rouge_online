// Read-only inventory. Optional first argument is a public content override file.
import fs from 'node:fs';
import {REAL_PLAYER_BY_ID} from '../../../versus/player-pool.js';
import {cardClubBadgeUrl,cardFlagUrl} from '../../../versus/public/card-identities.js';
import {CHINA_CARD_BADGES} from '../../../versus/public/china-card-badges.js';
import {badgePath,bank} from '../bank.js';

const root=new URL('../',import.meta.url), pub=new URL('../../../versus/public/',import.meta.url);
const overrides=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2])).players:{};
const exists=url=>url && fs.existsSync(new URL(url.replace(/^\/versus\//,''),pub));
const index=new Map(), badges=new Set();
for(const {steps} of bank) for(const {name,badge} of steps){
  if(!fs.existsSync(new URL(badgePath(badge),root))) continue;
  badges.add(badge);
  if(!index.has(name)) index.set(name,new Set());
  index.get(name).add(badge);
}
const result={cards:0,overrides:0,careerBadges:badges.size,clubCovered:0,flagCovered:0,singleCandidate:0,ambiguous:0,unmatched:0};
const clubs=new Map(),flags=new Map();
for(const [id,player] of Object.entries(REAL_PLAYER_BY_ID)){
  const {club,nationality}={...player,...overrides[id]};
  result.cards++;if(overrides[id]) result.overrides++;
  if(exists(cardFlagUrl(nationality))) result.flagCovered++;
  else flags.set(nationality,(flags.get(nationality)||0)+1);
  const series=CHINA_CARD_BADGES[id];
  if(exists(series?'/versus/assets/club-badges/'+series:cardClubBadgeUrl(club))) {result.clubCovered++;continue}
  const candidates=Array.from(index.get(club)??[]);
  result[candidates.length===1?'singleCandidate':candidates.length?'ambiguous':'unmatched']++;
  if(!clubs.has(club)) clubs.set(club,{club,candidates,cards:0});
  clubs.get(club).cards++;
}
console.log(JSON.stringify({...result,clubs:[...clubs.values()].sort((a,b)=>b.cards-a.cards),flags:[...flags].sort((a,b)=>b[1]-a[1])},null,2));
