import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import sharp from 'sharp';

const pack=fileURLToPath(new URL('../',import.meta.url));
const root=path.resolve(pack,'../..');
const json=async file=>JSON.parse(await fs.readFile(path.join(pack,file),'utf8'));
const {players}=await json('cards/球员数据.json');
const positions=new Map((await json('cards/卡画定位.json')).players.map(p=>[p.id,p]));
const catalog=[], badges={};
for(const player of players){
  const {id,name,role,secondaryRole,club,heightCm,overall,grade,attributes,specialWeights,style}=player;
  const {position,clubBadge}=positions.get(id);
  const {data,info}=await sharp(path.join(pack,player.portrait)).resize({width:800,height:900,fit:'inside',withoutEnlargement:true}).webp({quality:90,alphaQuality:100}).toBuffer({resolveWithObject:true});
  const hash=createHash('sha256').update(data).digest('hex').slice(0,12);
  const fileName=id+'-'+hash+'.webp';
  await fs.mkdir(path.join(root,'player_profiles/webp'),{recursive:true});
  await fs.writeFile(path.join(root,'player_profiles/webp',fileName),data);
  const cardProfile={playerId:id,imageUrl:'/versus/player_profiles/webp/'+fileName+'?v='+hash,optimizedFileName:fileName,contentHash:hash,sourceFileName:name+'.webp',pixelWidth:info.width,pixelHeight:info.height,...position};
  catalog.push({id,name,role,secondaryRole,club,heightCm,overall,grade,attributes,specialWeights,style,cardProfile});
  badges[id]=clubBadge?path.basename(clubBadge):null;
  if(clubBadge)await fs.copyFile(path.join(pack,clubBadge),path.join(root,'versus/public/assets/club-badges',badges[id]));
}
await fs.writeFile(path.join(root,'data/china-player-catalog.json'),JSON.stringify(catalog,null,2)+'\n');
await fs.writeFile(path.join(root,'versus/public/china-card-badges.js'),'// Generated from the approved China card artwork. Null uses the regular club lookup.\nexport const CHINA_CARD_BADGES = Object.freeze('+JSON.stringify(badges,null,2)+');\n');
