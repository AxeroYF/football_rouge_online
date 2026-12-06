import test from 'node:test';import assert from 'node:assert/strict';import {makeServer} from './server.js';
test('plain web login, rejoin and room isolation without avatars',async()=>{
 const s=makeServer(null,'');await new Promise(r=>s.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+s.address().port;
 const call=async(action,x={})=>(await fetch(url+'/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...x})})).json();
 try{
 for(const path of [
  '/cast/12.js','/portrait/12.webp','/table.js','/three.module.js','/roster.js',
  '/cast-runtime.js','/build-cast.mjs','/portraits.mjs','/private-assets/vol2.zip',
  '/private-assets/bruno-the-bear.glb','/private-assets/game/12.js.gz','/profiles.sqlite'
 ])assert.equal((await fetch(url+path)).status,404,path);
 const login=name=>call('login',{name});const a=await login('甲');assert.deepEqual(Object.keys(a).sort(),['name','session']);
 for(const action of ['save','trial'])assert((await call(action,a)).error);
 const r=await call('create',a),code=r.code;assert.match(code,/^[0-9A-F]{6}$/);assert.deepEqual(Object.keys(r.players[0]).sort(),['locked','name','ready','score','typing']);
 const join=async n=>call('join',{...await login(n),code});assert.equal((await join('甲')).players.length,1);assert.equal((await join('乙')).me,1);assert((await join('丙')).error);
 }finally{s.close()}
});
