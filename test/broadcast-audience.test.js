import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import {createCanonicalStreamHost} from '../versus/v4-host/canonical-host.js';

test('only watching counts, names stay per match, tabs deduplicate and expired or closed sessions disappear',async()=>{
  let time=1000;
  const teams=[{id:'home'},{id:'away'}];
  const accounts={a:{id:'a',nickname:'阿甲'},b:{id:'b',nickname:'阿乙'}};
  const host=createCanonicalStreamHost({enabled:true,now:()=>time,league:{state:{teams}},rooms:{
    account(id,token){return token===id?accounts[id]:null;},
  }});
  let pause,release;
  for(const matchId of ['first','second'])host.register({matchId,homeId:'home',awayId:'away',publicWatch:true},{
    manifest:{matchId,teams},async refresh(){},async scoreboard(){return {score:[0,0],minute:1};},
    async broadcast(){if(pause){pause();pause=null;await new Promise(r=>release=r);}return {live:true,match:{}};},
  });
  const server=http.createServer((req,res)=>host.handle(req,res));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const read=async(id,session,action='broadcast',match='first')=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/v4/matches/'+match+'/'+action,{
      method:action==='leave-watch'?'POST':'GET',headers:{Authorization:'Bearer '+id,'X-Player-Id':id,...(session?{'X-Watch-Session':session}:{})},
    });
    assert.equal(response.status,200);
    return response.json();
  };
  try{
    await read('a',null);await read('a','list','scoreboard');
    assert.equal(host.broadcastAudience('first').spectatorCount,0);
    assert.equal((await read('a','tab1')).spectatorCount,1);
    await read('a','tab2');
    const b=await read('b','tab3'),a=await read('a','tab1');
    for(const [view,expected] of [[a,'阿乙'],[b,'阿甲']]){
      assert.equal(view.spectatorCount,2);
      assert.deepEqual(view.spectators.filter((_,i)=>i!==view.spectatorSelfIndex).map(v=>v.name),[expected]);
    }
    assert.deepEqual(host.broadcastAudience('first'),{spectators:[{name:'阿甲'},{name:'阿乙'}],spectatorCount:2});
    assert.equal(host.broadcastAudience('second').spectatorCount,0);
    await read('a','tab1','leave-watch');assert.equal(host.broadcastAudience('first').spectatorCount,2);
    const entered=new Promise(r=>pause=r);
    const pending=read('a','tab2');await entered;await read('a','tab2','leave-watch');release();
    assert.deepEqual((await pending).spectators,[{name:'阿乙'}]);
    time+=12001;
    assert.equal(host.broadcastAudience('first').spectatorCount,0);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
