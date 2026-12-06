// Only for isolated integration tests. Never point this helper at an external server.
import {startLocalServer} from '../../test/helpers/local-server.js';
export async function fixture(names=['北看台经理','南看台经理'],options={}){
 const s=await startLocalServer(options);
 async function post(path,body){
   const res=await fetch(s.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   const data=await res.json();if(!res.ok||data.error)throw Error(path+' '+data.error);return data;
 }
 const password='local-fixture-password';
 const users=[];
 try{
   for(const nickname of names){
     const r=await post('/api/versus/register',{nickname,password});
     const identity={playerId:r.profile.id,accountToken:r.accountToken};
     const draft='/api/versus/league/draft/';
     await post(draft+'start',{...identity,teamName:nickname+' FC'});
     await post(draft+'preferences',identity);
     for(let stage=0;stage<3;stage++)await post(draft+'reveal',{...identity,stage,attempt:1});
     await post(draft+'finish',identity);
     await post('/api/versus/league/cosmetics/equip',{...identity,itemId:users.length?'club-badge-barcelona':'club-badge-real-madrid',slot:'clubBadge'});
     users.push({identity,name:nickname,password});
   }
   return {...s,users,post};
 }catch(e){await s.stop();throw e}
}
