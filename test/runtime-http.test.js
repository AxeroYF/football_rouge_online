import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {startLocalServer} from './helpers/local-server.js';

function request(url,headers={},method='GET') {
  return new Promise((resolve,reject)=>{
    const req=http.request(url,{method,headers},response=>{const buffers=[];response.on('data',b=>buffers.push(b));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(buffers)}));});
    req.on('error',reject);req.end();
  });
}
test('YFFM1 serves negotiated cached assets, its current engine config and persistent login',async t=>{
  const server=await startLocalServer();t.after(()=>server.stop());
  const base=server.url;
  const page=await request(base+'/versus/');assert.equal(page.status,200);assert.match(page.body.toString(),/<title>YFFM1/);
  const identity=await request(base+'/versus/app.js',{'accept-encoding':'identity'});
  const zipped=await request(base+'/versus/app.js',{'accept-encoding':'gzip'});
  assert.equal(identity.headers['content-encoding'],undefined);
  assert.equal(zipped.headers['content-encoding'],'gzip');assert.deepEqual(gunzipSync(zipped.body),identity.body);
  assert.equal(zipped.headers.vary,'Accept-Encoding');
  const cached=await request(base+'/versus/app.js',{'accept-encoding':'identity','if-none-match':identity.headers.etag});
  assert.equal(cached.status,304);assert.equal(cached.body.length,0);
  const head=await request(base+'/versus/app.js',{'accept-encoding':'gzip'},'HEAD');
  assert.equal(head.body.length,0);assert.equal(head.headers['content-length'],zipped.headers['content-length']);
  assert.equal((await request(base+'/versus/app.js',{},'POST')).status,405);
  assert.equal((await request(base+'/versus/assets/system-badges/ai-team-badge.svg')).status,200);
  const config=await (await fetch(base+'/api/versus/config')).json();assert.equal(config.matchEngine,'v3');assert.equal(config.engineVersion,'3.3.0');
  const post=async(route,body)=>(await fetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
  const user=await post('/api/versus/register',{nickname:'HTTP Manager',password:'http-test-password'});assert.equal(user.ok,true);
  const login=await post('/api/versus/login',{nickname:'HTTP Manager',password:'http-test-password'});assert.equal(login.profile.id,user.profile.id);
});

test('downloaded art uses content-addressed edge caching and TV scores stay authenticated and uncached',async t=>{
  const server=await startLocalServer({v4Schedule:true});t.after(()=>server.stop());
  const get=(route,headers,method)=>request(server.url+route,headers,method);
  const manifest=await get('/versus/card-art-manifest.json');
  assert.equal(manifest.headers['cache-control'],'no-cache');
  const file=JSON.parse(manifest.body).files.find(row=>row.url.endsWith('.webp'));
  const versioned=file.url+'?art='+file.sha;
  const art=await get(versioned);
  assert.equal(art.status,200);
  assert.equal(createHash('sha256').update(art.body).digest('hex'),file.sha);
  assert.match(art.headers['cache-control'],/immutable/);
  assert.match(art.headers['cloudflare-cdn-cache-control'],/max-age=31536000/);
  assert.equal((await get(versioned,{'if-none-match':art.headers.etag})).status,304);
  assert.match((await get(file.url,{},'HEAD')).headers['cloudflare-cdn-cache-control'],/max-age=300$/);
  for(const suffix of ['?art='+'0'.repeat(64),'?art='+file.sha+'&v=123456789abc']){
    const stale=await get(file.url+suffix,{'if-none-match':art.headers.etag});
    assert.equal(stale.status,409);assert.equal(stale.headers['cache-control'],'no-store');
  }
  assert.equal((await get('/api/versus/broadcasts')).status,200);
  const route='/api/versus/broadcasts?scores=1';
  assert.equal((await get(route)).status,403);
  const user=await (await fetch(server.url+'/api/versus/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nickname:'TV Manager',password:'test-watch-password'})})).json();
  const tv=await get(route,{authorization:'Bearer '+user.accountToken,'x-player-id':encodeURIComponent(user.profile.id)});
  assert.equal(tv.status,200);assert.deepEqual(JSON.parse(tv.body).scheduledBroadcasts,[]);
  assert.equal(tv.headers['cache-control'],'no-store');
});

for (const publicOnly of [true, false]) {
  test(`YFFM1 exposes its game and admin without legacy prototype routes (publicOnly=${publicOnly})`, async t => {
    const server = await startLocalServer({publicOnly});
    t.after(() => server.stop());
    const home = await request(server.url + '/');
    assert.equal(home.status, 302);
    assert.equal(home.headers.location, '/versus/');
    for (const route of ['/versus/', '/admin/', '/api/health', '/api/versus/config']) {
      assert.equal((await request(server.url + route)).status, 200, route);
    }
    for (const route of ['/game', '/game/', '/game/public/', '/game/game.js', '/src/model.js', '/app.js', '/styles.css']) {
      assert.equal((await request(server.url + route)).status, 404, route);
    }
    for (const [route, method] of [
      ['/api/state', 'GET'], ['/api/state', 'POST'], ['/api/reset', 'POST'],
      ['/api/simulate', 'POST'], ['/api/versus-traits', 'GET'],
    ]) {
      assert.equal((await request(server.url + route, {}, method)).status, 404, `${method} ${route}`);
    }
  });
}
