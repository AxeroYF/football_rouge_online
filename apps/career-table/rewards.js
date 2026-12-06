export const dateKey = t => new Date(t + 8*3600000).toISOString().slice(0,10);
const empty = () => ({played:0,wins:0,losses:0,draws:0,coins:0,packs:0});
export function daily(league,id,t=Date.now()) {
  const day=dateKey(t);
  return {day,...(league.state.miniGame?.pending?.[id]?.length?{queued:league.state.miniGame.pending[id].length}:{}),...(league.state.miniGame?.days[day]?.[id] || empty())};
}
function credit(league,id,{grantId,coins,packs,endedAt}){
  league.wallet(id).balance+=coins;
  league.state.ledger.push({id:grantId,accountId:id,amount:coins,type:'mini-game',grantId,createdAt:endedAt});
  if(packs)league.grantS4Pack(id,'private-mixed',1,{source:'mini-game',grantId});
}
const persist=league=>league.save({scopes:['core','packs','ledger'],skipDailyBackup:true});
export function flushPending(league){
  const st=league.state;
  for(const id of Object.keys(st.miniGame?.pending||{})){
    if(!league.accountTeam(id))continue;
    const jobs=st.miniGame.pending[id],balance=league.wallet(id).balance,ledger=st.ledger.length,seq=st.s4Packs.nextSequence;
    const inventory=league.s4PackInventory(id),len=inventory.length;
    try{
      for(const job of jobs)credit(league,id,job);
      delete st.miniGame.pending[id];
      persist(league);
    }catch(e){
      st.miniGame.pending[id]=jobs;league.wallet(id).balance=balance;st.ledger.length=ledger;
      st.s4Packs.nextSequence=seq;st.s4Packs.inventory[id].length=len;
      throw e;
    }
  }
}
// Called synchronously by the world owner. The receipt, balances, ledger and
// inventories commit in one world save. The client cannot supply a result.
export function settle(league,matchId,players,endedAt,valid=id=>!!league.accountTeam(id)) {
  const st=league.state, prev=st.miniGame;
  if(prev?.matches[matchId]) return prev.matches[matchId];
  if (!matchId || players.length!==2 || players[0].owner===players[1].owner ||
      players.some(p=>!valid(p.owner)||!Number.isInteger(p.score)||p.score<0) ||
      players[0].score+players[1].score>5) throw Error('对局结果无效');
  if(!st.miniGame) st.miniGame = {days:{},matches:{},pending:{}};
  const day=dateKey(endedAt), store=st.miniGame;
  const oldPending=store.pending, pending={...oldPending};
  const before=store.days[day], today={...before}, receipt={day,endedAt,players:[]};
  const ledger=st.ledger.length, seq=st.s4Packs.nextSequence;
  const undo=players.map(({owner:id})=>({id,balance:st.wallets[id]?.balance,length:st.s4Packs.inventory[id]?.length}));
  try {
    players.forEach(({owner:id,score},i)=>{
      const result=score===players[1-i].score?'draws':score>players[1-i].score?'wins':'losses';
      const stats={...(today[id]||empty())};
      stats.played++; stats[result]++;
      const coins=result!=='draws'&&stats[result]<=10?500:0;
      const packs=coins&&result==='wins'?1:0;
      const grantId='mini-game:'+matchId+':'+id;
      if(coins){
        const job={grantId,coins,packs,endedAt};
        if(league.accountTeam(id))credit(league,id,job);
        else pending[id]=[...(pending[id]||[]),job];
      }
      stats.coins+=coins;stats.packs+=packs;today[id]=stats;
      receipt.players.push({id,score,result,coins,packs});
    });
    store.pending=pending;store.days[day]=today;store.matches[matchId]=receipt;
    persist(league);
    return receipt;
  } catch(err) {
    store.pending=oldPending;delete store.matches[matchId];
    if(before)store.days[day]=before;else delete store.days[day];
    if(!prev)delete st.miniGame;
    st.ledger.length=ledger;st.s4Packs.nextSequence=seq;
    for(const {id,balance,length} of undo){
      if(balance===undefined)delete st.wallets[id];else st.wallets[id].balance=balance;
      if(length===undefined)delete st.s4Packs.inventory[id];else st.s4Packs.inventory[id].length=length;
    }
    throw err;
  }
}
