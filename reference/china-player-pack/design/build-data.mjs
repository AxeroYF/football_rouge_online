import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {ATTRIBUTE_NAMES,ATTRIBUTE_LABELS,roleGroup,PLAYER_OVERALL_ATTRIBUTE_KEYS,playerOverallFromAttributes} from '../../../shared/football/schema.js';
import {SPECIAL_ATTRIBUTE_GRADE_WEIGHTS,SPECIAL_ATTRIBUTE_KEYS} from '../../../versus/public/s4-special-attributes.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const roster=read('roster.json');
// Starting profiles follow the shared schema order. The individual selections
// are locked before reconciling the remaining core attributes with the OVR.
const profiles={
  GK:[53,46,32,23,18,23,35,42,30,25,75,48,67,71,23,72,44,51,70,59,76,77,68,50,75,77],
  CB:[59,57,43,42,36,43,77,37,74,74,74,54,68,65,42,67,65,61,76,70,54,73,72,75,10,13],
  FB:[64,62,63,74,44,52,58,53,73,70,69,60,64,62,64,65,79,78,63,78,72,61,77,70,10,13],
  DM:[74,69,61,54,48,58,63,54,76,73,75,70,73,68,53,74,63,61,72,78,61,61,78,72,10,13],
  CM:[75,74,70,62,53,63,50,60,64,60,64,75,71,71,67,71,66,67,59,73,72,54,72,57,10,13],
  AM:[76,76,77,64,65,72,46,68,41,40,54,78,73,74,76,66,67,73,54,65,77,52,65,53,10,13],
  WM:[68,71,74,76,62,64,48,64,54,50,58,67,65,66,71,65,77,79,55,74,75,51,73,56,10,13],
  W:[63,72,77,70,71,64,49,55,35,33,45,63,62,67,73,63,79,82,55,69,78,53,67,55,10,13],
  ST:[56,71,66,51,77,62,72,52,33,32,42,53,64,71,79,64,70,71,74,66,64,73,66,61,10,13],
};
const baseRole={RB:'FB',LB:'FB',RM:'WM',LM:'WM',RW:'W',LW:'W'};
const labels=Object.fromEntries(Object.entries(ATTRIBUTE_LABELS).map(([k,v])=>[v,k]));
const rows=fs.readFileSync(new URL('逐人设定.txt',import.meta.url),'utf8').trim().split(/\r?\n/).filter(s=>!s.startsWith('#'));
const bands={B:{弱:[10,30,42,18],普:[19,33,34,14],优:[20,34,33,13],专:[21,35,32,12]},C:{弱:[18,33,35,14],普:[31,36,24,9],优:[32,37,23,8],专:[33,38,22,7]}};
// Weaknesses count only when relevant to play in this position.
const relevant={
  GK:'goalkeeping reflexes positioning composure passing decisions pace acceleration strength agility jumping firstTouch',
  DEF:'tackling marking positioning strength pace acceleration passing firstTouch dribbling heading agility jumping discipline decisions crossing stamina',
  MID:'passing firstTouch dribbling crossing tackling marking positioning vision decisions composure pace acceleration strength stamina agility discipline heading offBall finishing',
  ATT:'finishing offBall pace dribbling composure acceleration heading strength stamina agility passing firstTouch crossing longShots discipline jumping vision',
};
const seen=new Set();
// Highlight the tradeoff most likely to change a manager's choice of role.
const featuredWeakness={
  3:'discipline',8:'firstTouch',9:'acceleration',19:'acceleration',24:'strength',
  26:'composure',29:'stamina',31:'composure',35:'vision',39:'passing',40:'composure',
  42:'agility',47:'passing',49:'strength',51:'strength',56:'strength',57:'strength',60:'acceleration',
  62:'acceleration',63:'pace',67:'firstTouch',71:'strength',76:'finishing',77:'composure',78:'strength',
  79:'strength',87:'strength',89:'acceleration',91:'dribbling',92:'positioning',93:'pace',95:'strength',100:'acceleration',
  103:'strength',104:'dribbling',
};
const players=rows.map(line=>{
  const [num,name,ovr,levels,style,...edits]=line.split(/\s+/);
  const r=roster.find(x=>x.id===Number(num));assert.equal(r?.name,name);assert(!seen.has(name));seen.add(name);
  const role=r.main, group=roleGroup(role), overall=Number(ovr), grade=overall>=80?'B':'C';
  const template=profiles[baseRole[role]??role];assert.equal(template.length,26);
  const core=PLAYER_OVERALL_ATTRIBUTE_KEYS[group];
  const attrs=Object.fromEntries(ATTRIBUTE_NAMES.map((k,i)=>[k,Math.round(template[i]+(group!=='GK'&&['goalkeeping','reflexes'].includes(k)?0:(overall-74)*.6))]));
  const fixed=new Set();
  for(const value of edits){const [,label,number]=value.match(/^(\D+)(\d+)$/);const k=labels[label];assert(k&&!fixed.has(k));attrs[k]=Number(number);fixed.add(k);}
  const free=core.filter(k=>!fixed.has(k));
  let difference=overall*core.length-core.reduce((v,k)=>v+attrs[k],0);
  while(difference!==0){
    const before=difference;
    for(const k of free){
      const next=attrs[k]+Math.sign(difference);
      if(next<40||next>91)continue;
      attrs[k]=next;difference-=Math.sign(difference);if(!difference)break;
    }
    assert.notEqual(difference,before,'unreachable '+name);
  }
  assert.equal(playerOverallFromAttributes(attrs,role),overall);
  assert(Object.values(attrs).every(v=>Number.isInteger(v)&&v>=1&&v<=96));
  const ranked=[...fixed].sort((a,b)=>attrs[b]-attrs[a]);
  const strengths=ranked.slice(0,2);
  const meaningful=relevant[group].split(' ');
  const choice=ranked.filter(k=>meaningful.includes(k)).at(-1);
  const suggested=choice&&attrs[choice]<=attrs[strengths[1]]-18?choice:meaningful.reduce((a,b)=>attrs[a]<attrs[b]?a:b);
  const weakness=featuredWeakness[r.id]??suggested;
  assert(meaningful.includes(weakness)||weakness==='vision',name);
  assert(attrs[strengths[1]]-attrs[weakness]>=18,name);
  const specialWeights=Object.fromEntries(SPECIAL_ATTRIBUTE_KEYS.map((key,i)=>[key,Object.fromEntries(['S','A','B','C'].map((level,j)=>[level,bands[grade][levels[i]][j]]))]));
  const highRate=Object.values(specialWeights).reduce((sum,x)=>sum+x.S+x.A,0)/4;
  assert(highRate>SPECIAL_ATTRIBUTE_GRADE_WEIGHTS[grade].S+SPECIAL_ATTRIBUTE_GRADE_WEIGHTS[grade].A,name);
  assert(Number.isInteger(r.heightCm) && r.heightCm >= 155 && r.heightCm <= 205, '身高无效：'+name);
  return {id:'cn-'+num.padStart(3,'0'),rosterId:r.id,cardSeries:'china',name,role,secondaryRole:r.other,club:r.club,heightCm:r.heightCm,nationality:'中国',era:r.era,
    overall,grade,style,attributes:attrs,strengths,weakness,specialWeights,
    card:'卡面/'+num.padStart(3,'0')+'-'+name+'.webp',portrait:'card-art/'+num.padStart(3,'0')+'-'+name+'.webp'};
});
assert.deepEqual([...seen].sort(),roster.map(r=>r.name).sort());
assert.equal(new Set(players.map(p=>JSON.stringify(p.attributes))).size,players.length);
const result={stage:'design-draft',attributeBasis:'game-final',specialAttributeOrder:SPECIAL_ATTRIBUTE_KEYS,attributeLabels:ATTRIBUTE_LABELS,players};
fs.mkdirSync(path.join(root,'cards'),{recursive:true});
fs.writeFileSync(path.join(root,'cards','球员数据.json'),JSON.stringify(result,null,2)+'\n');
