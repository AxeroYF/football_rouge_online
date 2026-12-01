import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import JSZip from 'jszip';
import {startLocalServer} from './helpers/local-server.js';

test('handoff, bounded tactic code, isolated preview and confirmed save over HTTP',async()=>{
  const server=await startLocalServer({publicOnly:false}),dir=await mkdtemp(path.join(tmpdir(),'yffm-agent-'));
  try{
    const post=(route,body)=>fetch(server.url+'/api/versus/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const json=async(route,body)=>(await post(route,body)).json();
    const manager='league/ai-manager/';
    async function setup(name){
      const user=await json('register',{nickname:name,password:'test-local-only-123'});
      const auth={playerId:user.profile.id,accountToken:user.accountToken};
      for(const step of ['start','auto','finish'])assert.ok((await json('league/draft/'+step,{...auth,teamName:name+'队'})).ok);
      return auth;
    }
    const auth=await setup('交接验证'),other=await setup('客队验证');
    assert.equal((await json(manager+'context',{})).ok,false);
    const response=await post(manager+'handoff',auth);
    assert.match(response.headers.get('cache-control'),/no-store/);
    const zip=await JSZip.loadAsync(await response.arrayBuffer());
    const teamText=await zip.file('team.json').async('string');
    assert.ok(!teamText.includes(auth.accountToken)&&!teamText.includes(other.playerId));
    const initial=JSON.parse(teamText),plan=JSON.parse(await zip.file('plan.json').async('string'));
    const history=JSON.parse(await zip.file('recent-matches.json').async('string'));
    assert.equal(history.teamId,initial.teamId);
    assert.deepEqual(history.matches,[]);
    plan.phases.leading={preset:'protect',triggerGoalDifference:2};plan.reason='领先两球后回收';
    await writeFile(path.join(dir,'plan.json'),JSON.stringify(plan));
    await writeFile(path.join(dir,'encode.mjs'),await zip.file('encode.mjs').async('nodebuffer'));
    const code=execFileSync(process.execPath,['encode.mjs'],{cwd:dir,encoding:'utf8'}).trim();assert.match(code,/^YFT1\./);
    const submit=(action,identity,fields={})=>json(manager+action,{...identity,code,...fields});
    const current=async()=>JSON.parse(await (await JSZip.loadAsync(await (await post(manager+'handoff',auth)).arrayBuffer())).file('team.json').async('string'));
    const preview=await submit('preview',auth);assert.ok(preview.ok,preview.error);
    assert.equal(preview.result.after.tacticalPlans.leading.triggerGoalDifference,2);
    assert.deepEqual(await current(),initial);
    assert.equal((await submit('preview',other)).ok,false);
    assert.equal((await submit('apply',auth)).ok,false);
    assert.equal((await submit('apply',auth,{signature:'invalid'})).ok,false);
    const bad=structuredClone(plan);bad.starters[0]=bad.starters[1];
    assert.equal((await submit('preview',auth,{code:JSON.stringify(bad)})).ok,false);
    assert.equal((await submit('preview',auth,{code:'YFT1.broken'})).ok,false);
    const confirmed=await submit('apply',auth,{signature:preview.result.signature});assert.ok(confirmed.ok,confirmed.error);
    const after=await current();assert.deepEqual(after.assignments,initial.assignments);
    assert.deepEqual(after.schemes.find(s=>s.id===plan.schemeId),preview.result.after);
    assert.equal((await submit('apply',auth,{signature:preview.result.signature})).ok,false);
    assert.deepEqual(await current(),after);
    const fresh=JSON.parse(await (await JSZip.loadAsync(await (await post(manager+'handoff',auth)).arrayBuffer())).file('plan.json').async('string'));
    const oldPreview=await submit('preview',auth,{code:JSON.stringify(fresh)});
    assert.ok((await json('league/team/lineup-scheme',{...auth,action:'rename',lineupSchemeId:fresh.schemeId,name:'手动更新'})).ok);
    assert.equal((await submit('apply',auth,{code:JSON.stringify(fresh),signature:oldPreview.result.signature})).ok,false);
  }finally{await server.stop();await rm(dir,{recursive:true,force:true});}
});

test('public source package runs offline and reproduces the pinned kernel example',async()=>{
  const server=await startLocalServer(),dir=await mkdtemp(path.join(tmpdir(),'yffm-research-'));
  try{
    const page=await (await fetch(server.url+'/versus/ai-manager.html')).text();
    const href=page.match(/href="([^"]+)" download>下载源码与示例/)?.[1];
    assert.ok(href);
    const response=await fetch(new URL(href,server.url));
    assert.equal(response.status,200);
    const zip=await JSZip.loadAsync(await response.arrayBuffer());
    for(const [name,file] of Object.entries(zip.files)){
      if(file.dir)continue;
      const dest=path.resolve(dir,name);assert.ok(dest.startsWith(dir+path.sep));
      await mkdir(path.dirname(dest),{recursive:true});
      await writeFile(dest,await file.async('nodebuffer'));
    }
    execFileSync(process.execPath,['--input-type=module','-e',"await import('./versus/v4-adapter/compile-match.js')"],{cwd:dir});
    const run=()=>JSON.parse(execFileSync(process.execPath,['example.mjs'],{cwd:dir,encoding:'utf8'}));
    const first=run();assert.equal(first.phase,'finished');assert.deepEqual(run(),first);
    const manifest=JSON.parse(await zip.file('manifest.json').async('string'));
    const pin=JSON.parse(await readFile(new URL('../versus/v4-rollout/scheduled-kernel.json',import.meta.url),'utf8'));
    assert.equal(manifest.engineVersion,first.version);
    assert.equal(manifest.engineDigest,pin.sourceDigest);
    assert.ok(page.includes('V4 Patch '+first.version.split('.').at(-1)));
    for(const name of ['tactics-interface','tactics-card-display','s4-card-priority','tactical-principles','v2-player-duty-options','enhancement-interface']){
      assert.ok(manifest.files['versus/public/'+name+'.js'],name);
    }
    for(const [name,expected] of Object.entries(manifest.files)){
      const disk=await readFile(new URL('../'+name,import.meta.url));
      assert.equal(createHash('sha256').update(disk).digest('hex'),expected,name);
      assert.ok(disk.equals(await zip.file(name).async('nodebuffer')),name);
    }
  }finally{await server.stop();await rm(dir,{recursive:true,force:true});}
});
