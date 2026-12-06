import fs from 'node:fs';import {createHash} from 'node:crypto';
const sharp=(await import(process.env.SHARP_MODULE||'sharp')).default;
const dir=new URL('../badges/',import.meta.url);fs.mkdirSync(dir,{recursive:true});
const target={'Deportivo':'deportivo','Monterrey':'monterrey','Udinese':'udinese','Internacional':'internacional','Corinthians':'corinthians','Palmeiras':'palmeiras','Nice':'nice','Olympiacos':'olympiacos','VfL Bochum':'bochum','Espanyol':'espanyol','Valencia':'valencia','Celta Vigo':'celta','Real Valladolid':'valladolid','Vancouver Whitecaps':'vancouver','Vancouver Whitecaps FC':'vancouver','Bologna':'bologna','Fiorentina':'fiorentina','Brighton & Hove Albion':'brighton','Sunderland':'sunderland','Ipswich Town':'ipswich','Sheffield United':'sheffield-united','Sporting Gijón':'gijon','Willem II':'willem','Dinamo Zagreb':'dinamo','RB Leipzig':'rb-leipzig','AS Roma':'as-roma','Red Bull Salzburg':'salzburg','Metz':'metz','Strasbourg':'strasbourg','Brest':'brest','Sporting Braga':'braga','Braga':'braga','Rio Ave':'rio-ave',
 'Al Nassr':'al-nassr','Peñarol':'penarol','Deportivo La Coruña':'deportivo','Deportivo La Coruna':'deportivo','Deportivo de La Coruña':'deportivo','Inter Miami CF':'inter-miami','Preston North End':'preston','LA Galaxy':'la-galaxy','Los Angeles Galaxy':'la-galaxy','Birmingham City':'birmingham','Santos':'santos','Al Hilal':'al-hilal','Las Palmas':'las-palmas','Al Sadd':'al-sadd','Vissel Kobe':'vissel-kobe','Emirates Club':'emirates','Hansa Rostock':'hansa','FC Hansa Rostock':'hansa','FC Schalke 04':'schalke','Schalke 04':'schalke','Parma':'parma','AS Monaco':'monaco','AS Cannes':'cannes','Bordeaux':'bordeaux','AS Saint-Étienne':'saint-etienne','Sporting Kansas City':'sporting-kc','New York City FC':'nycfc','New York Red Bulls':'nyrb','D.C. United':'dc-united','DC United':'dc-united','Derby County':'derby','Swansea City':'swansea','Southampton':'southampton','Queens Park Rangers':'qpr','Sparta Rotterdam':'sparta-rotterdam','FC Groningen':'groningen','Groningen':'groningen','VfB Stuttgart':'stuttgart','VfL Wolfsburg':'wolfsburg','Bayer Leverkusen':'bayer-leverkusen','Hamburg SV':'hamburg','Hamburger SV':'hamburg','Karlsruher SC':'karlsruhe','RB Salzburg':'salzburg','Molde':'molde','Bryne':'bryne','Genk':'genk','Racing Genk':'genk','São Paulo':'sao-paulo','Flamengo':'flamengo','Fluminense':'fluminense','River Plate':'river-plate','Boca Juniors':'boca','Argentinos Juniors':'argentinos','Newell\'s Old Boys':'newells','Estudiantes de La Plata':'estudiantes','Le Havre AC':'le-havre','Le Havre':'le-havre','Lille':'lille','Lille OSC':'lille'
};
const file=new URL('index.json',dir),manifest=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{};
for(const league of 'esp.1 mex.1 gre.1 eng.1 por.1 uefa.champions ksa.1 uru.1 esp.2 esp.1 usa.1 eng.2 eng.3 bra.1 jpn.1 ger.2 ger.1 ita.1 ned.1 fra.1 fra.2 arg.1 bel.1 nor.1 aut.1 afc.champions conmebol.libertadores'.split(' ')){
 try{
 const url='https://site.api.espn.com/apis/site/v2/sports/soccer/'+league+'/teams?limit=100';
 const res=await fetch(url,{signal:AbortSignal.timeout(8000)});if(!res.ok)continue;
 for(const {team:t} of (await res.json()).sports[0].leagues[0].teams){
 const id=target[t.displayName]||target[t.name];if(!id||manifest[id]||fs.existsSync(new URL('../../../versus/public/assets/club-badges/'+id+'.webp',import.meta.url)))continue;
 const src=t.logos?.[0]?.href;if(!src?.startsWith('https://a.espncdn.com/i/teamlogos/soccer/'))continue;
 const image=await fetch(src,{signal:AbortSignal.timeout(6000)});if(!image.ok)continue;
 const buf=await sharp(Buffer.from(await image.arrayBuffer())).resize(128,128,{fit:'contain',background:'#0000'}).webp({quality:92}).toBuffer();
 fs.writeFileSync(new URL(id+'.webp',dir),buf);manifest[id]={name:t.displayName,id:t.id,src,url,sha256:createHash('sha256').update(buf).digest('hex')};fs.writeFileSync(file,JSON.stringify(manifest,null,2));
 }
 }catch(e){console.log(league,e.message)}
}
console.log(Object.keys(manifest));


