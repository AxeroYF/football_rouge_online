import {parseArgs} from 'node:util';
import {requireArg} from './v4-study/io.mjs';

const help=`V4 比赛调查（Node 22.15+）
  export --world DIR --out NEW_PACK
  engine --source REPO --out NEW_BUNDLE
  run --pack PACK --out RESULTS [--baseline DIGEST_OR_DIR] [--candidate DIGEST_OR_DIR]
      [--seeds N] [--scenarios original,fitness90,swap,noCoachAttributes] [--workers N] [--limit N]
      [--season ID] [--fixture ID] [--probe on|off]
  matrix --pack PACK --out RESULTS [--cases 2048] [--offset 0] [--seeds 2] [--workers 2]
      [--origin matrix-v1] [--engine BUNDLE_DIR] [--selection shortlist.json] [--planOnly]
  season --initial demo|ROUND_ZERO_JSON --out RESULTS [--content JSON] [--studio JSON]
      [--baseline BUNDLE_DIR] [--candidate BUNDLE_DIR] [--seeds N] [--rounds 1..14] [--duration 5400]
历史种子计入 --seeds。run 的 --limit 按赛季/赛事/级别交错选场。
season 默认新建 16 支 AI 的模拟世界，推进 14 轮联赛及同期杯赛，按轮断点续跑。`;
const commands={
  export:['world','out'],engine:['source','out'],
  run:['pack','out','baseline','candidate','seeds','scenarios','workers','limit','season','fixture','probe'],
  matrix:['pack','out','cases','offset','seeds','workers','origin','engine','selection','duration','planOnly'],
  season:['initial','out','content','studio','baseline','candidate','seeds','rounds','duration'],
};
const [cmd,...argv]=process.argv.slice(2);
try{
  if(!cmd||cmd==='--help'||argv.includes('--help')) console.log(help);
  else{
    if(!Object.hasOwn(commands,cmd))throw Error(help);
    const {values:a}=parseArgs({args:argv,options:Object.fromEntries(commands[cmd].map(k=>[k,{type:k==='planOnly'?'boolean':'string'}]))});
    if(a.probe&&!['on','off'].includes(a.probe))throw Error('--probe on|off');
    if(cmd==='export')await (await import('./v4-study/export.mjs')).exportPack(a);
    if(cmd==='engine')console.log((await (await import('./v4-study/export.mjs')).packEngine(requireArg(a,'source'),requireArg(a,'out'))).sourceDigest);
    if(cmd==='run')await (await import('./v4-study/run.mjs')).run(a);
    if(cmd==='matrix')await (await import('./v4-study/matrix.mjs')).matrix(a);
    if(cmd==='season')await (await import('./v4-study/season.mjs')).season(a);
  }
}catch(error){console.error(error.stack);process.exitCode=1;}
