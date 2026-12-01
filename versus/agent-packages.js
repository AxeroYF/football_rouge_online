import JSZip from 'jszip';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {planTemplate,tacticsDictionary} from './agent-tactics.js';
import pin from './v4-rollout/scheduled-kernel.json' with {type:'json'};
import {bundleDigest} from './v4-rollout/bundle.js';

const root=new URL('../',import.meta.url);
const source=name=>readFile(new URL(name,root));
const json=value=>JSON.stringify(value,null,2)+'\n';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pack=zip=>zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
export async function teamPackage(snapshot,schemeId,recentMatches){
  const all=schemeId==='all';
  const scheme=snapshot.schemes.find(s=>s.id===(all?snapshot.activeSchemeId:schemeId??snapshot.activeSchemeId));
  if(!scheme)throw new Error('找不到本队方案');
  if(recentMatches?.teamId!==snapshot.teamId)throw new Error('战绩与导出球队不匹配');
  const zip=new JSZip();
  zip.file('recent-matches.json',json(recentMatches));
  zip.file('team.json',json({...snapshot,engineVersion:pin.engineVersion,engineDigest:pin.sourceDigest}));
  const full={format:'YFT2',activeSchemeId:snapshot.activeSchemeId,assignments:snapshot.assignments,reason:'',
    schemes:snapshot.schemes.map(({revision,positions,competitionScope,...board})=>board)};
  zip.file('all-plans.json',json(full));
  zip.file('plan.json',json(all?full:planTemplate(snapshot,scheme)));
  zip.file('tactics.json',json(tacticsDictionary));
  zip.file('plan.schema.json',json(all?fullBoardSchema():planSchema()));
  zip.file('all-plans.schema.json',json(fullBoardSchema()));
  for(const file of ['GUIDE.md','encode.mjs'])zip.file(file,await source('versus/agent-kit/'+file));
  return pack(zip);
}

function fullBoardSchema(){
  const id={type:'string'},eleven={type:'array',minItems:11,maxItems:11,uniqueItems:true,items:id};
  const requiredKeys=keys=>({type:'object',required:keys});
  return {$schema:'https://json-schema.org/draft/2020-12/schema',title:'YFT2 全赛事战术板',
    ...requiredKeys(['format','activeSchemeId','assignments','schemes']),properties:{format:{const:'YFT2'},activeSchemeId:id,
    assignments:{...requiredKeys(['league','cup','friendly']),additionalProperties:id},
    schemes:{type:'array',minItems:1,maxItems:3,items:{...requiredKeys(['id','name','preferredStarterIds','positionPresets','fitnessThreshold','tacticalPlans']),
      properties:{id,name:{type:'string',minLength:1,maxLength:20},preferredStarterIds:eleven,
      positionPresets:requiredKeys(['position1','position2','position3']),tacticalPlans:requiredKeys(['opening','leading','trailing']),
      fitnessThreshold:{type:'integer',minimum:45,maximum:100}}}},reason:{type:'string',maxLength:500}}};
}

function planSchema(){
  const string={type:'string'};
  const integer=(minimum,maximum)=>({type:'integer',minimum,maximum});
  const record=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
  const xy={x:integer(8,92),y:integer(6,94)};
  const fields=Object.fromEntries(Object.entries(tacticsDictionary.fields).map(([k,v])=>[k,{enum:Object.keys(v.choices)}]));
  const phase={preset:{enum:Object.keys(tacticsDictionary.presets)},...fields,
    playerDuties:{type:'object',additionalProperties:{enum:Object.keys(tacticsDictionary.playerDuties)}}};
  const adjusted={...phase,triggerGoalDifference:integer(1,5),positions:{oneOf:[{const:'follow'},
    {type:'object',minProperties:11,maxProperties:11,additionalProperties:record(xy,['x','y'])}]}};
  const properties={format:{const:'YFT1'},teamId:string,seasonId:string,schemeId:string,snapshot:{type:'string',pattern:'^[a-f0-9]{64}$'},
    starters:{type:'array',minItems:11,maxItems:11,items:record({id:string,...xy},['id','x','y'])},
    captainId:{type:['string','null']},fitnessThreshold:integer(45,100),reason:{type:'string',maxLength:500},
    phases:record({opening:record(phase),leading:record(adjusted),trailing:record(adjusted)},['opening','leading','trailing'])};
  return {$schema:'https://json-schema.org/draft/2020-12/schema',title:'YFFM1 战术板 YFT1',...record(properties,Object.keys(properties))};
}

async function buildResearchPackage(){
  const zip=new JSZip(), files={};
  async function add(name,dependencies=false){
    if(Object.hasOwn(files,name))return;
    const bytes=await source(name);
    files[name]=hash(bytes);
    zip.file(name,bytes);
    if(dependencies&&name.endsWith('.js')){
      for(const match of bytes.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\(\s*)['"](\.[^'"?#]+\.(?:js|json))(?:[?#][^'"]*)?['"]/g)){
        await add(path.posix.join(path.posix.dirname(name),match[1]),true);
      }
    }
  }
  for(const [name,digest] of Object.entries(pin.files)){
    await add(name);
    if(files[name]!==digest)throw new Error('比赛内核文件与正式赛程版本不符');
  }
  if(bundleDigest(pin.files)!==pin.sourceDigest)throw new Error('正式内核清单校验失败');
  for(const name of ['versus/v4-adapter/compile-match.js','versus/v4-adapter/source-snapshot.js',
    'versus/public/tactics-interface.js','versus/public/formation-rules.js','versus/public/position-preset-links.js',
    'versus/lineup-slot-restore.js','versus/public/lineup-transfer-dialog.js','versus/public/app.js']){
    await add(name,true);
  }
  for(const name of ['versus/public/tactics-interface.css','versus/v2/match-parameters-v2.json','versus/v4-rollout/scheduled-kernel.json'])await add(name);
  const example=await source('versus/agent-kit/example.mjs');
  zip.file('example.mjs',example);
  zip.file('package.json',json({type:'module',engines:{node:'>=22'}}));
  zip.file('manifest.json',json({engineVersion:pin.engineVersion,engineDigest:pin.sourceDigest,files}));
  zip.file('README.md','# YFFM1 比赛引擎与战术板\n\n引擎版本：'+pin.engineVersion+'。解压后运行 `node example.mjs`（Node.js 22+，无需安装依赖）。两队模拟 90 分钟。用 `node example.mjs press counter training-02` 指定两队预设和训练种子，预设支持 balanced、left、press、counter。相同版本、预设和种子可复现。\n\nversus/v4/engine.js 是模拟入口。versus/v4-adapter/compile-match.js 将球队、赛事方案和战术板坐标编译为引擎输入。versus/public/ 下的 tactics-interface.js 和 formation-rules.js 定义战术板控件及站位，s4-card-priority.js 决定同名球员出场用卡，tactics-card-display.js 负责显示。manifest.json 记录内核版本及各源码文件的 SHA-256。\n');
  zip.file('LICENSE',await source('versus/agent-kit/LICENSE'));
  return pack(zip);
}
let research;
export function researchPackage(){
  return research??=buildResearchPackage().catch(error=>{research=null;throw error;});
}
export function sendPackage(response,bytes,name,isPrivate){
  response.writeHead(200,{'Content-Type':'application/zip','Content-Length':bytes.length,
    'Content-Disposition':'attachment; filename="'+name+'"','X-Content-Type-Options':'nosniff',
    'Cache-Control':isPrivate?'private, no-store':'public, no-cache'});
  response.end(bytes);
}
