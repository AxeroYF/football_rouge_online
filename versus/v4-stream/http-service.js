import {gzipSync} from 'node:zlib';
import {createBroadcastAudience} from './broadcast-audience.js';

// No imports of the league singleton or account store. The host supplies an
// already-authenticated identity and a trusted match-to-owner authorization.
export function createStreamService({authorize,now=Date.now,maxMatches=16,maxClients=1000,requestsPerMinute=120,maxConcurrent=4,lifecycle=null}={}){
  if(typeof authorize!=='function'||![maxMatches,maxClients,requestsPerMinute,maxConcurrent].every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('发布服务配置无效');
  const matches=new Map(),clients=new Map();let inFlight=0;
  const recentScores=new WeakMap();
  const audiences=new Map();
  function rateError(subject){
    const time=now();for(const [key,value] of clients)if(time-value.since>=60000)clients.delete(key);
    let limit=clients.get(subject);
    if(!limit){
      if(clients.size>=maxClients)return '观看人数达到当前上限';
      limit={since:time,count:0};clients.set(subject,limit);
    }
    return ++limit.count>requestsPerMinute?'请求过于频繁':null;
  }
  async function publishedScore(id){
    const archive=matches.get(id);
    if(!archive)return;
    const cached=recentScores.get(archive);
    if(cached && (cached.pending || now()<cached.until))return cached.read;
    const entry={pending:true};
    entry.read=(async()=>{
      const release=await lifecycle?.acquire(id);
      try{
        await archive.refresh({snapshot:false,purpose:'scoreboard'});
        return await archive.scoreboard();
      }finally{release?.();}
    })().then(score=>{entry.pending=false;entry.until=now()+1000;return score;})
      .catch(error=>{recentScores.delete(archive);throw error;});
    recentScores.set(archive,entry);
    return entry.read;
  }
  const send=(res,status,value,gzip=false)=>{
    if(res.destroyed)return;
    const plain=Buffer.from(JSON.stringify(value)),body=gzip?gzipSync(plain):plain;
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Vary':'Authorization, Accept-Encoding','X-Content-Type-Options':'nosniff','Content-Length':body.length,...(gzip?{'Content-Encoding':'gzip'}:{})});res.end(body);
  };
  return {
    register(matchId,archive){
      if(!/^[a-zA-Z0-9_-]{1,100}$/.test(matchId)||archive.manifest.matchId!==matchId||matches.has(matchId)||matches.size>=maxMatches)throw new Error('发布比赛注册无效');
      matches.set(matchId,archive);
      audiences.set(matchId,createBroadcastAudience(now));
    },
    unregister(matchId){matches.delete(matchId);audiences.delete(matchId);},
    broadcastAudience(matchId){
      const {spectators=[],spectatorCount=0}=audiences.get(matchId)?.snapshot()??{};
      return {spectators,spectatorCount};
    },
    async scoreboards(ids,subject){
      const error=inFlight>=maxConcurrent?'请求繁忙，请稍后重试':rateError(subject);
      if(error)throw Object.assign(new Error(error),{statusCode:429});
      inFlight++;
      try{
        const scores=new Map();
        await Promise.all(ids.map(async id=>{
          try{const value=await publishedScore(id);if(value)scores.set(id,value);}
          catch{/* A temporarily unavailable match is retried on the next poll. */}
        }));
        return scores;
      }finally{inFlight--;}
    },
    async handle(req,res){
      const url=new URL(req.url,'http://localhost');
      const route=/^\/v4\/matches\/([a-zA-Z0-9_-]{1,100})\/(head|scoreboard|broadcast|leave-watch|segments\/(\d{1,6}))$/.exec(url.pathname);
      if(!route)return false;
      const leaving=route[2]==='leave-watch';
      if(req.method!==(leaving?'POST':'GET')){send(res,405,{error:'请求方法不正确'});return true;}
      // Owner identity, release time and simulation speed are never URL knobs.
      if(url.search){send(res,400,{error:'回放请求不接受额外参数'});return true;}
      if(inFlight>=maxConcurrent){send(res,429,{error:'请求繁忙，请稍后重试'});return true;}
      inFlight++;let release=null;
      try{
        const identity=await authorize(req,route[1]);
        if(!identity||typeof identity.subject!=='string'||!identity.subject||identity.subject.length>256||![null,0,1].includes(identity.ownerSide)){send(res,403,{error:'无权观看此比赛'});return true;}
        const error=rateError(identity.subject);
        if(error){send(res,429,{error});return true;}
        const archive=matches.get(route[1]);if(!archive){send(res,404,{error:'比赛暂不可用'});return true;}
        const audience=audiences.get(route[1]),tab=req.headers['x-watch-session'];
        if((leaving||tab!==undefined)&&(typeof tab!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(tab))){send(res,400,{error:'观赛会话无效'});return true;}
        if(leaving){audience.leave(identity.subject,tab);send(res,200,{left:true});return true;}
        // Register before asynchronous archive reads so a later exit wins over an in-flight poll.
        const markWatching=tab&&route[2]==='broadcast'&&typeof archive.broadcast==='function' ? audience.beginRead(identity,tab) : null;
        if(lifecycle)release=await lifecycle.acquire(route[1]);
        await archive.refresh({snapshot:false,purpose:route[2]});
        if(route[2]==='broadcast'||route[2]==='scoreboard'){
          if(route[2]==='scoreboard'&&typeof archive.scoreboard==='function')send(res,200,await archive.scoreboard());
          else if(typeof archive.broadcast!=='function')send(res,404,{error:'本场暂无直播摘要'});
          else if(route[2]==='scoreboard'){
            const {match}=await archive.broadcast();
            send(res,200,{score:match.score,minute:match.minute});
          }else{
            const broadcast=await archive.broadcast();
            if(broadcast.live)markWatching?.();
            else audience.leave(identity.subject,tab);
            send(res,200,{...broadcast,...audience.snapshot(identity.subject)},/\bgzip\b/.test(req.headers['accept-encoding']??''));
          }
        }else if(route[2]==='head'){
          let head;
          if(typeof archive.publishedHead==='function')head=archive.publishedHead();
          else{
            const manifest=archive.manifest,released=manifest.segments.filter(s=>s.through<=archive.publishedThrough);
            head={matchId:manifest.matchId,engineVersion:manifest.engineVersion,teams:manifest.teams??[],publishedThrough:archive.publishedThrough,
              segments:released.map(s=>({index:s.index,through:s.through})),complete:released.at(-1)?.complete??false};
          }
          send(res,200,{...head,ownerSide:identity.ownerSide});
        }else{
          const packet=await archive.read(Number(route[3]),identity.ownerSide);
          if(!packet)send(res,425,{error:'片段尚未发布'});
          else send(res,200,packet,/\bgzip\b/.test(req.headers['accept-encoding']??''));
        }
      }catch(error){if(error.code==='V4_REPLAY_EXPIRED')send(res,410,{error:'比赛录像已过期',code:'V4_REPLAY_EXPIRED'});else send(res,503,{error:'回放暂不可用，请重试'});}finally{release?.();inFlight--;}
      return true;
    }
  };
}

// Production host can use its canonical account verifier here. Verification
// and team ownership are both server callbacks; the requested side is ignored.
export function accountAuthorization({verifyAccount,matchAccess}){
  if(typeof verifyAccount!=='function'||typeof matchAccess!=='function')throw new Error('账号授权配置无效');
  return async(request,matchId)=>{
    const header=request.headers.authorization??'';
    if(!header.startsWith('Bearer ')||header.length>4096)return null;
    const account=await verifyAccount(header.slice(7));if(!account?.id)return null;
    const access=await matchAccess(account.id,matchId);
    if(!access?.canWatch||![null,0,1].includes(access.ownerSide))return null;
    return {subject:account.id,name:account.nickname,ownerSide:access.ownerSide};
  };
}
