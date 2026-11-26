import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {uiMotionEnabled} from '../versus/public/ui-motion.js';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_PATH ?? import.meta.url);
const browser = await require('playwright').chromium.launch({
  executablePath:process.env.CHROME_PATH, headless:true,
});
try {
  const base = new URL('../versus/public/', import.meta.url);
  const index = await readFile(new URL('index.html', base), 'utf8');
  const page = await browser.newPage();
  await page.setContent('<section class="fusion-workspace"><section class="fusion-stage"><div class="fusion-duel"><div data-enhancement-drop="main"></div><div class="fusion-reveal"><div class="enhancement-result-frame"><div class="s4-player-card"></div></div></div></div></section></section>');
  for (const [,file] of index.matchAll(/rel="stylesheet" href="\/versus\/([^"]+)"/g)) {
    await page.addStyleTag({content:await readFile(new URL(file,base),'utf8')});
  }
  for (const reduced of [false,true]) {
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
    for (const preference of ['system','on','off']) {
      const enabled = uiMotionEnabled(preference,reduced);
      for (const phase of ['scanning','success','failure']) {
        const duration = await page.evaluate(({enabled,phase})=>{
          document.documentElement.dataset.uiMotion = enabled?'on':'off';
          document.querySelector('.fusion-workspace').className = 'fusion-workspace phase-'+phase;
          const element = document.querySelector(phase==='scanning'?'[data-enhancement-drop]':'.s4-player-card');
          return getComputedStyle(element).animationName==='none'?0:parseFloat(getComputedStyle(element).animationDuration);
        },{enabled,phase});
        assert.equal(duration >= .5,enabled,JSON.stringify({reduced,preference,phase,duration}));
      }
    }
  }
  await page.locator('body').evaluate(body => body.insertAdjacentHTML('beforeend',
    '<section class="league-enhancement"><div class="enhancement-result-frame"><div class="enhancement-result-empty"></div></div></section>'));
  const classic = page.locator('.league-enhancement');
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height:900});
    for (const reduced of [false, true]) {
      await page.emulateMedia({reducedMotion:reduced ? 'reduce' : 'no-preference'});
      for (const preference of ['system', 'on', 'off']) {
        const enabled = uiMotionEnabled(preference, reduced);
        const scan = await classic.evaluate((root, enabled) => {
          document.documentElement.dataset.uiMotion = enabled ? 'on' : 'off';
          root.classList.add('phase-scanning');
          const frame = root.querySelector('.enhancement-result-frame');
          const beam = getComputedStyle(frame, '::before');
          return {visible:frame.getClientRects().length > 0, name:beam.animationName, duration:parseFloat(beam.animationDuration)};
        }, enabled);
        assert.ok(scan.visible);
        assert.equal(scan.name === 'enhancement-xray' && scan.duration >= .7, enabled);
        await classic.evaluate(root => root.classList.remove('phase-scanning'));
      }
    }
  }
  console.log('Verified modern fusion phases and classic X-ray visibility on desktop and mobile');
} finally {
  await browser.close();
}
