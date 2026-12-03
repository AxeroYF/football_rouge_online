import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';

const key=value=>createHash('sha256').update(String(value)).digest('hex');
const categories=['halfFull','goals','result','cards'];
const emptyMoney=()=>Object.fromEntries(categories.map(c=>[c,[0,0,0]]));
function summarize(book) {
  const games=Object.values(book.markets).filter(m=>m.generatedAt && m.settlement?.halfTimeScore && m.settlement.score)
    .map(m=>({home:m.homeName,away:m.awayName,score:m.settlement.score,half:m.settlement.halfTimeScore,at:m.settlement.settledAt}));
  const bets=book.bets.filter(b=>['won','lost'].includes(b.status) && categories.includes(b.category) && b.amount>0);
  return {games,bets:bets.map(b=>[b.settledAt,b.category,b.amount,b.payout])};
}
export function historyVector(summaries, home, away, cup, now) {
  const form=[[],[]], money=emptyMoney();
  for(const {games,bets} of summaries) {
    for(const g of games) {
      if(g.at>=now || g.at<now-3*86400000) continue;
      [home,away].forEach((name,k)=>{
        const i=[g.home,g.away].indexOf(name);
        if(i<0) return;
        const gf=g.score[i],ga=g.score[1-i];
        form[k].push([gf,ga,gf>ga?3:Number(gf===ga),Number(g.half[0]===g.half[1])]);
      });
    }
    for(const [at,c,stake,paid] of bets) if(at<now) {
      money[c][0]++;money[c][1]+=stake;money[c][2]+=paid;
    }
  }
  const x=[Number(cup)];
  for(const rows of form) {
    x.push(Math.log1p(rows.length));
    for(const [i,prior] of [1.5,1.5,1.35,.45].entries()) x.push(rows.reduce((s,r)=>s+r[i],4*prior)/(4+rows.length));
  }
  for(const [n,stake,paid] of Object.values(money)) {
    const support=n/(n+20);
    x.push(support,support*Math.max(-1,Math.min(2,stake?paid/stake-1:0)));
  }
  return x;
}
function ticket(b) {
  const voided=b.status==='voided-by-team-dissolution';
  const closed=['won','lost','refunded'].includes(b.status)||voided;
  const stake=b.originalAmount??b.amount;
  const returned=closed?(voided?stake:b.payout):null;
  return {id:b.id,playerKey:key(b.accountId),teamId:b.teamId,category:b.category,selection:b.selection,
    stake,lockedOdds:b.payoutRate,status:b.status,placedAt:b.createdAt,settledAt:b.settledAt,
    returned,net:closed?returned-stake:null};
}
function rows(book,markets) {
  const bets=new Map();
  for(const b of book.bets) {
    if(!bets.has(b.marketId)) bets.set(b.marketId,[]);
    bets.get(b.marketId).push(ticket(b));
  }
  return markets.map(m=>({id:m.id,seasonId:m.seasonId,competition:m.competition,roundKey:m.roundKey,fixtureId:m.fixtureId,
    homeId:m.homeId,awayId:m.awayId,homeName:m.homeName,awayName:m.awayName,openedAt:m.generatedAt,startsAt:m.startsAt,
    closesAt:m.closesAt,status:m.status,line:m.resultHandicap,pricingVersion:m.pricingVersion,
    model:m.modelProbe??null,legacyProbabilities:m.simulation?.probabilities??null,quotedOdds:m.payoutRates,settlement:m.settlement,
    bets:bets.get(m.id)??[]}));
}
export class PredictionProbe {
  constructor(root) {
    this.dir=root?path.join(root,'prediction-training'):null;
    this.cache=null;
  }
  seasons() {
    return this.dir&&existsSync(this.dir)?readdirSync(this.dir).filter(f=>/^[a-f0-9]{64}\.summary\.json$/.test(f)).map(f=>f.slice(0,64)).sort():[];
  }
  history(book,seasonId,home,away,cup,at) {
    this.cache??=this.seasons().map(id=>[id,this.read(id,'summary')]);
    return historyVector([...this.cache.filter(([id])=>id!==key(seasonId)).map(([,s])=>s),summarize(book)],home,away,cup,at);
  }
  read(id,type) {
    if(!this.dir || !/^[a-f0-9]{64}$/.test(id)) throw Error('预测档案编号无效');
    return JSON.parse(readFileSync(path.join(this.dir,id+'.'+type+'.json'),'utf8'));
  }
  archive(book,seasonId) {
    if(!this.dir || !Object.keys(book.markets).length) return;
    mkdirSync(this.dir,{recursive:true});
    const id=key(seasonId);
    const write=(type,value)=>{
      const dest=path.join(this.dir,id+'.'+type+'.json'), tmp=dest+'.'+randomUUID();
      writeFileSync(tmp,JSON.stringify(value),{mode:0o600,flush:true});renameSync(tmp,dest);
    };
    write('rows',{rows:rows(book,Object.values(book.markets)),distributions:book.distributions});
    write('summary',{seasonId,...summarize(book)});
    this.cache=null;
  }
  page(book,seasonId,params) {
    const current=key(seasonId), season=params.get('season')??current;
    const offset=Number(params.get('offset')??0), limit=Number(params.get('limit')??10);
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50) throw Error('预测分页参数无效');
    const archived=this.seasons().filter(id=>id!==current);
    if(season!==current&&!archived.includes(season)) throw Error('预测赛季不存在');
    const snapshot=season===current?null:this.read(season,'rows');
    const all=(snapshot?snapshot.rows:Object.values(book.markets)).sort((a,b)=>a.id.localeCompare(b.id));
    const slice=all.slice(offset,offset+limit);
    return {schemaVersion:1,current,season,archives:archived,total:all.length,nextOffset:offset+limit<all.length?offset+limit:null,
      rows:snapshot?slice:rows(book,slice),distributions:snapshot?snapshot.distributions:book.distributions};
  }
}
