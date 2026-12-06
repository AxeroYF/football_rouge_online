import {fixture} from './activity-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.B28_OUTPUT||'../../outputs/career-quiz/b28';
const before=Boolean(process.env.LAYOUT_BEFORE);
await fs.mkdir(out,{recursive:true});
const names=['主场经理','北看台','南看台','城市之光','橙色风暴','蓝白军团','滨海联','红杉','飞鹰','晨星','海港'];
const s=await fixture(names.map(n=>n+'教练'));
const sizes=[[2514,1316],[1920,1080],[1440,900],[1366,768],[1280,600],[1024,768],[390,844]];
let browser;
const measurements=[];
try{
  browser=await chromium.launch({channel:'msedge'});
  const p=await browser.newPage({viewport:{width:2514,height:1316}});
  p.setDefaultTimeout(8500);
  await p.goto(s.url+'/versus/');
  const u=s.users[0];
  await p.fill('#auth-nickname',u.name);await p.fill('#auth-password',u.password);
  await p.locator('#auth-form button[type=submit]').click();await p.waitForSelector('#open-league');
  await p.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
  await p.locator('#mini-activity-entry').click();
  const game=p.locator('.league-page-content yffm-guess-player');
  for(const stage of ['lobby','waiting']){
    await p.setViewportSize({width:2514,height:1316});
    if(stage==='waiting')await game.locator('#create').click();
    const control=game.locator(stage==='lobby'?'#create':'#ready');
    await control.waitFor();
    if(stage==='waiting')await game.locator('.friend-row').nth(9).waitFor({state:'attached'});
    for(const [width,height] of sizes){
      await p.setViewportSize({width,height});
      await p.evaluate(()=>window.scrollTo(0,0));await p.waitForTimeout(350);
      const m=await game.evaluate(host=>{
        const r=host.shadowRoot;
        const rect=e=>e?.getBoundingClientRect();
        const q=s=>rect(r.querySelector(s));
        const nav=rect(document.querySelector('.yffm-bottom-nav'));
        const rail=rect(document.querySelector('.league-sidebar'));
        const start=q('.topbar').bottom,end=nav?.height?nav.top-12:rail?.height?rail.bottom:innerHeight-16;
        const box=q('.waiting-layout')||q('#panel'),surface=q('body');
        const list=q('.friends-list');
        return {top:surface.top,start,end,bottom:surface.bottom,groupHeight:box.height,
          gapTop:box.top-start,gapBottom:end-box.bottom,dx:(box.left+box.right-surface.left-surface.right)/2,
          extra:document.documentElement.scrollHeight-innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
          friends:[...r.querySelectorAll('.friend-row')].filter(e=>rect(e).top>=list.top-1&&rect(e).bottom<=list.bottom+1).length};
      });
      measurements.push({stage,width,height,...m});
      if([2514,1366,390].includes(width))await p.screenshot({path:path.join(out,(before?'before-':'')+stage+'-'+width+'.png'),animations:'disabled'});
      await control.click({trial:true});
    }
  }
  await fs.writeFile(path.join(out,before?'before.json':'layout.json'),JSON.stringify(measurements,null,2));
  if(!before)for(const m of measurements){
    const label=JSON.stringify(m);
    assert.ok(m.overflow<=1 && m.gapTop>=-1 && Math.abs(m.dx)<2,label);
    if(m.width>=1024 || m.groupHeight+24<=m.end-m.start){
      assert.ok(Math.abs(m.gapTop-m.gapBottom)<=4,label);
      assert.ok(Math.abs(m.bottom-m.end)<=2,label);
      if(m.width>=768)assert.ok(m.extra<=2,label);
    }
    if(m.width===2514 && m.stage==='waiting')assert.equal(m.friends,10,label);
  }
  console.log('checked '+measurements.length+' layouts');
}finally{await browser?.close();await s.stop()}
