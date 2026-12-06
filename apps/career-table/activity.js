import {randomUUID} from 'node:crypto';
import {makeServer} from './server.js';
import {mapYffmBadgeUrl} from './profiles.js';
import {daily,settle,flushPending} from './rewards.js';
import {join,tick} from './engine.js';

export function createActivity(identity,league,now=Date.now){
  const rooms=new Map(), invites=new Map(),sessions=new Map(), seen=new Map();
  function manager(id){return identity.accounts?.get(String(id).toLowerCase())}
  function valid(id){return identity.accounts ? !!manager(id) : !!league.accountTeam(id)}
  function player(id){
    const team=league.accountTeam(id)||{};
    if(!valid(id)) throw Error('找不到该经理');
    const badge=league.equippedClubBadge(id)||league.equippedTeamBadge(id);
    return {id,playerId:id,name:manager(id)?.nickname||team.ownerName||team.name,clubName:team.name,teamId:team.id,
      badge:mapYffmBadgeUrl(badge?.imageUrl),division:team.division,online:now()-(seen.get(id)??-Infinity)<25000};
  }
  function issue(u){
    const session=randomUUID();
    for(const [k,v] of sessions)if(v.until<=now())sessions.delete(k);
    sessions.set(session,{user:u,until:now()+86400000});
    return {session,...u};
  }
  const accounts={mode:'account',
    login:b=>{const {profile}=identity.login(b.name,b.password);return {...issue({...player(profile.id),name:profile.nickname}),daily:daily(league,profile.id,now())}},
    read:u=>({...u,daily:daily(league,u.id,now())}),
    user:b=>{const s=sessions.get(b.session);if(!s||s.until<=now()||!valid(s.user.id))return null;if(identity.assertLoginAllowed)identity.assertLoginAllowed(manager(s.user.id));seen.set(s.user.id,now());return s.user},
    friends:u=>({source:'yffm',friends:[...new Set([...league.state.teams.map(t=>t.ownerId),...seen.keys()])].filter(id=>id&&valid(id)&&id!==u.id).map(player).sort((a,b)=>Number(b.online)-Number(a.online)),refreshedAt:now()}),
    close:()=>sessions.clear()
  };
  function prune(){
    for (const [k,v] of invites) {
      const r=rooms.get(v.code);
      if(v.expires<=now()||!r||now()-r.active>1800000||r.phase!=='waiting'||r.players.length!==1||r.players[0].owner!==v.from)invites.delete(k);
    }
  }
  function onInvite({from,target,room}){
    prune();player(target.id);
    if(target.id===from.id)throw Error('不能邀请自己');
    const prior=[...invites.values()].find(v=>v.to===target.id&&v.code===room.code);
    if(prior)return {ok:true,sent:true,expires:prior.expires};
    const id=randomUUID(),expires=now()+120000;
    const sender=player(from.id);
    invites.set(id,{id,expires,code:room.code,from:from.id,name:sender.name,badge:sender.badge,to:target.id,pool:room.pool.label});
    return {ok:true,sent:true,expires};
  }
  function messages(u,b){
    prune();
    if(b.action==='activity')return {daily:daily(league,u.id,now()),invites:[...invites.values()].filter(v=>v.to===u.id).map(({id,name,badge,pool,expires})=>({id,name,badge,pool,expires}))};
    if(!['acceptInvite','declineInvite'].includes(b.action))throw Error('未知邀请操作');
    const v=invites.get(b.inviteId);
    if(!v||v.to!==u.id)throw Error('邀请失效或房间已满');
    const r=rooms.get(v.code);
    if(b.action==='acceptInvite'){
      join(r,u.name,u);r.players.at(-1).owner=u.id;r.active=now();
    }
    invites.delete(v.id);
    server?.notifyRoom?.(r.code);
    return b.action==='acceptInvite'?{code:r.code}:{ok:true};
  }
  function finalize(r,t){
    tick(r,t);
    if(r.history.length!==5||r.paidGame===r.game)return;
    r.matchId??=randomUUID();
    r.receipt=settle(league,r.matchId+':'+r.game,r.players,r.end-6000,valid);
    r.paidGame=r.game;
  }
  const server=makeServer(null,null,{rooms,accounts,onInvite,now,finalize,messages,prune,mainArt:true,
    annotate(r,u,snap){
      if(r.phase==='waiting'){prune();snap.invited=[...invites.values()].filter(v=>v.from===u.id&&v.code===r.code).map(v=>v.to)}
      if(r.phase==='done'&&r.paidGame===r.game){
        const {coins,packs,result}=r.receipt.players.find(p=>p.id===u.id);
        snap.reward={coins,packs,result,queued:league.state.miniGame.pending?.[u.id]?.some(x=>x.grantId==='mini-game:'+r.matchId+':'+r.game+':'+u.id),day:r.receipt.day};snap.daily=daily(league,u.id,now());
      }
    }});
  let pendingError=false;
  const timer=setInterval(()=>{try{flushPending(league);pendingError=false}catch{if(!pendingError)console.error("建队奖励待重试");pendingError=true}
    for(const r of rooms.values()){
    try{finalize(r,now());if(now()-r.active>1800000)rooms.delete(r.code)}
    catch{if(!r.warned){console.error('猜球员结算待重试');r.warned=true}}
  }},2000);timer.unref();
  return {
    close(){clearInterval(timer);server.closeStreams?.();accounts.close()},
    bridge(b){
      const account=identity.account(b.playerId,b.accountToken);
      const u={...player(account.id),name:account.nickname};
      seen.set(u.id,now());
      if(b.action==='open')return issue(u);
      const reply=messages(u,b);
      if(b.action==='acceptInvite')return {...issue(u),...reply};
      return reply;
    },
    handle(req,res){
      req.url=req.url.slice('/mini-game'.length);
      server.emit('request',req,res);
    }
  };
}
