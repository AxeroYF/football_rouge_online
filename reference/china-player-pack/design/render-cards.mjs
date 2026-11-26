import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import {playerArtPreviewContent,artPositionStyle} from '../../../versus/public/player-art-preview.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const publicDir=path.resolve(root,'../../versus/public');
const out=path.join(root,'cards');
const require=createRequire(import.meta.url);
const {chromium}=require(require.resolve('playwright',{paths:[process.env.PLAYWRIGHT_MODULE_PATH??path.resolve('outputs/china-art-work'),process.cwd()]}));
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const {players}=await json(path.join(out,'球员数据.json'));
const {BADGES,HISTORIC}=await json(path.join(root,'design/club-badges.json'));
const css=await fs.readFile(path.join(publicDir,'player-card-shield.css'),'utf8');
const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL??'chrome'});
const resources=new Map();
const asAsset=(url,file)=>{resources.set(url,file);return url;};
for(const grade of ['b','c'])for(const layer of ['background','frame','plate']){
  const rel='assets/card-frames/shield-v1/'+grade+'-'+layer+'.svg';
  asAsset('/versus/'+rel,path.join(publicDir,rel));
}
for(const [url,file] of [['/versus/world-cup-flags/cn.svg','world-cup-flags/cn.svg'],
  ...['manchester-city','manchester-united','everton'].map(id=>['/versus/assets/club-badges/'+id+'.webp','assets/club-badges/'+id+'.webp'])]){
  asAsset(url,path.join(publicDir,file));
}
const positions=[];
// The full-length action shots need a waist-up crop to read at squad-screen size.
const actionShots=new Set([8,12,20,23,31,102]);
try{
  const page=await browser.newPage({viewport:{width:520,height:700},deviceScaleFactor:1});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='card.test')return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:
      '<!doctype html><meta charset="utf-8"><style>'+css+'\n*{box-sizing:border-box}body{margin:0}.s4-player-card{width:520px}</style><main></main>'});
    const file=resources.get(url.pathname);
    if(!file)return route.abort();
    return route.fulfill({path:file,contentType:file.endsWith('.svg')?'image/svg+xml':'image/webp'});
  });
  await page.goto('http://card.test/');
  for(const p of players){
    const artFile=path.join(root,p.portrait);
    const meta=await sharp(artFile).metadata();
    assert(meta.hasAlpha,p.name+' lacks a transparent portrait');
    const portrait=asAsset('/p/'+p.id+'.webp',artFile);
    const badge=HISTORIC[p.rosterId]??BADGES[p.club];
    const badgeUrl=badge?asAsset('/club/'+badge+'.webp',path.join(root,'badges',badge+'.webp')):null;
    // Size the trimmed silhouette, placing its shoulders/body behind the nameplate.
    const action=actionShots.has(p.rosterId);
    const w=action?Math.min(530,850*meta.width/meta.height):Math.min(p.rosterId===4?520:438,482*meta.width/meta.height);
    const h=w*meta.height/meta.width;
    // Sun's face sits to the right of his extended arm in the Manchester City photo.
    const sourceRecord=await json(path.join(root,'records','player-'+p.id.slice(3)+'-'+p.name+'.json'));
    const position=sourceRecord.cardPosition??{xPercent:p.rosterId===4?48:58,yPercent:(action?72+h/2:557-h/2)/7,widthPercent:w/5.2};
    const markup=playerArtPreviewContent(p,portrait,position);
    const proof=await page.evaluate(async ({markup,style,grade,badgeUrl,name})=>{
      const el=document.createElement('div');
      el.className='s4-player-card ydl-player-card player-card-shield player-card-static has-player-profile band-base grade-'+grade;
      el.style.cssText=style;
      el.innerHTML=markup;
      document.querySelector('main').replaceChildren(el);
      if(badgeUrl){
        const slot=el.querySelector('.shield-card-club');
        const img=slot.querySelector('img')??document.createElement('img');
        img.src=badgeUrl;img.alt=slot.title;slot.append(img);slot.classList.remove('is-missing');
      }
      await Promise.all([...el.querySelectorAll('img')].map(img=>{img.loading='eager';return img.decode();}));
      await document.fonts.ready;
      const text=[...el.querySelectorAll('.shield-card-information text')].find(node=>node.textContent===name);
      const box=text.getBBox();
      return el.querySelector('[data-card-series="china"]')!==null && box.x>118 && box.x+box.width<450 &&
        ['background','plate','rim'].every(k=>el.querySelector('.shield-card-'+k).naturalWidth>0);
    },{markup,style:artPositionStyle(position),grade:p.grade.toLowerCase(),badgeUrl,name:p.name});
    assert(proof,p.name);
    const png=await page.screenshot({omitBackground:true});
    await sharp(png).webp({quality:93,alphaQuality:100}).toFile(path.join(out,p.card));
    positions.push({id:p.id,portrait:p.portrait,position,clubBadge:badge?'badges/'+badge+'.webp':null});
  }
}finally{await browser.close();}
await fs.writeFile(path.join(out,'卡画定位.json'),JSON.stringify({frame:'shield-v1',cardSeries:'china',width:520,height:700,players:positions},null,2)+'\n');
const samples=[4,103,104,10,101,102];
const tiles=await Promise.all(samples.map(async (id,i)=>({
  input:await sharp(path.join(out,players.find(p=>p.rosterId===id).card)).resize(245,330).png().toBuffer(),
  left:8+(i%3)*252,top:8+Math.floor(i/3)*340,
})));
await sharp({create:{width:765,height:684,channels:3,background:'#221f24'}}).composite(tiles).jpeg({quality:94}).toFile(path.join(out,'卡面预览.jpg'));
