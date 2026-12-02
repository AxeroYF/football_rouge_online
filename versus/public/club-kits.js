const basics = [
  ['朱红', '#ed5947', '#fff1de', '#d44939'],
  ['海蓝', '#5788cf', '#1c345c', '#6d99cf'],
  ['森林绿', '#197452', '#f1f5e9', '#15553c'],
  ['雪白', '#f6f5ee', '#22324a', '#f6f5ee'],
  ['曜黑', '#20232d', '#333944', '#20232d'],
  ['金黄', '#ffd03c', '#184b36', '#ffce39'],
  ['紫罗兰', '#794bb1', '#352249', '#b398de'],
  ['樱粉', '#ef9cbc', '#473650', '#f8d9e7']
].map(([name, shirt, shorts, socks]) => ({group:'基础配色', name, shirt, shorts, socks, pattern:'solid', accent:'#ffffff'}));

export const PATTERNS = {solid:'纯色', vertical:'竖条纹', hoops:'横条纹', checks:'棋盘格', sleeves:'撞色袖', centre:'中央色带', sash:'斜绶带'};
const designs = (group,rows) => rows.map(([name,pattern,shirt,accent,shorts,socks]) => ({group,name,pattern,shirt,accent,shorts,socks}));
export const KIT_PRESETS = [...basics, ...designs('欧洲俱乐部风格', [
  ['巴塞罗那 · 深蓝石榴红','vertical','#153f86','#a51c49','#162b58','#153f86'],
  ['尤文图斯 · 黑白间条','vertical','#f5f4ee','#202126','#f5f4ee','#f5f4ee'],
  ['AC 米兰 · 红黑','vertical','#c42237','#16171c','#f4f3ed','#17181b'],
  ['国际米兰 · 蓝黑','vertical','#1856aa','#151920','#161923','#174d96'],
  ['马德里竞技 · 红白','vertical','#d22435','#faf7ed','#234781','#ce2134'],
  ['皇家马德里 · 纯白','solid','#faf9f3','#c5a66a','#faf9f3','#faf9f3'],
  ['曼城 · 天蓝白','solid','#80c6e5','#ffffff','#faf9f5','#80c6e5'],
  ['阿森纳 · 红身白袖','sleeves','#d42035','#f6f6f2','#f6f6f2','#ce2434'],
  ['利物浦 · 绯红','solid','#b71932','#f5eeee','#b71932','#b71932'],
  ['拜仁 · 巴伐利亚红','solid','#d62739','#ffffff','#d62739','#d62739'],
  ['巴黎 · 海军蓝红带','centre','#172b51','#c62948','#172b51','#172b51'],
  ['阿贾克斯 · 白底红带','centre','#f7f6f1','#cc2539','#f7f6f1','#f7f6f1'],
  ['凯尔特人 · 绿白环纹','hoops','#14844f','#f7f7ec','#f7f7ec','#14844f'],
  ['多特蒙德 · 黄黑','solid','#f4d520','#202022','#202022','#f4d520'],
  ['罗马 · 酒红金','solid','#8a233b','#ecae43','#f5eee3','#8a233b']
]), ...designs('经典国家队', [
  ['阿根廷 · 天蓝白条','vertical','#80c9e8','#fafaf7','#222833','#fafaf7'],
  ['巴西 · 金黄蓝','solid','#ffdb35','#168550','#2657af','#fafaf1'],
  ['克罗地亚 · 红白格','checks','#e23642','#fafaf8','#fafaf8','#fafaf8'],
  ['荷兰 · 橙衣','solid','#f37d22','#192b45','#f37d22','#f37d22'],
  ['法国 · 蓝白红','solid','#22418b','#e44850','#faf9f5','#c83243'],
  ['意大利 · 萨沃亚蓝','solid','#1857aa','#e9cf8c','#faf9f4','#1857aa'],
  ['德国 · 白黑','solid','#f7f5ed','#26272b','#26272b','#f7f5ed'],
  ['西班牙 · 红金','solid','#ba2438','#eab83c','#233658','#ba2438'],
  ['葡萄牙 · 红绿','solid','#af263b','#216346','#216346','#b92a3d'],
  ['英格兰 · 白海军蓝','solid','#f6f5ee','#273653','#273653','#f6f5ee'],
  ['日本 · 武士蓝','solid','#204a9e','#f2f4fa','#f1f3f7','#204a9e'],
  ['墨西哥 · 绿白红','solid','#127442','#aa2435','#f4f3ea','#be2639'],
  ['乌拉圭 · 天蓝黑','solid','#8bd0e8','#202b35','#20232b','#23303b'],
  ['瑞典 · 黄蓝','solid','#f4ca34','#2562a0','#2562a0','#f4ca34'],
  ['秘鲁 · 白底红绶带','sash','#faf8ef','#c52b3a','#faf8ef','#faf8ef'],
  ['中国 · 中国红','solid','#cd2537','#ecc24d','#cd2537','#cd2537']
])];

export const SWATCHES = [
  ['瓷白','#faf9f3'],['象牙','#eadfc7'],['银灰','#bcc5cb'],['石墨','#4b505a'],['曜黑','#171921'],['海军蓝','#192c4f'],
  ['宝蓝','#1e4eaa'],['钴蓝','#286cce'],['天蓝','#83cbea'],['冰蓝','#c5e8f2'],['青绿','#14949b'],['薄荷','#9ce2c6'],
  ['森林绿','#176746'],['草绿','#329551'],['荧光绿','#a5df38'],['柠黄','#f2ed52'],['金黄','#f7cc34'],['古金','#c3a163'],
  ['珊瑚','#ef765e'],['柑橘','#f58425'],['朱红','#e5393e'],['绯红','#b51d39'],['石榴红','#8c2142'],['酒红','#61213b'],
  ['樱粉','#f1b3cc'],['玫红','#d44f93'],['薰衣草','#b39ad9'],['紫罗兰','#794bb1'],['深紫','#4b306f'],['铜棕','#966449']
];

export const KIT_PARTS = {shirt:'球衣主色', accent:'球衣辅色', shorts:'球裤', socks:'球袜'};
export const isKitColor = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
function readKit(kit) {
  if (!['shirt','shorts','socks'].every(key => isKitColor(kit?.[key]))) return null;
  const pattern = kit.pattern ?? 'solid', accent = kit.accent ?? '#ffffff';
  if (!Object.hasOwn(PATTERNS,pattern) || !isKitColor(accent)) return null;
  return {shirt:kit.shirt.toLowerCase(), accent:accent.toLowerCase(), pattern,
    shorts:kit.shorts.toLowerCase(), socks:kit.socks.toLowerCase()};
}

export function clubKits(stored) {
  return {home:readKit(stored?.home) ?? readKit(KIT_PRESETS[0]), away:readKit(stored?.away) ?? readKit(KIT_PRESETS[1])};
}

export function validateClubKits(value) {
  const home = readKit(value?.home), away = readKit(value?.away);
  if (!home || !away) throw new Error('请为主场和客场的球衣、球裤、球袜分别选择有效颜色');
  return {home, away};
}

function linearChannels(color) {
  return [1,3,5].map(start => {
    const x = parseInt(color.slice(start, start + 2), 16) / 255;
    return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
  });
}

export function numberInk(color) {
  const [r,g,b] = linearChannels(color);
  return .2126*r + .7152*g + .0722*b > .179 ? '#10131a' : '#ffffff';
}

// Compare shirts in OKLab so near-identical custom hex values also trigger a change.
function lab(color) {
  const [r,g,b] = linearChannels(color);
  const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
  const m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
  const s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
  return [.2104542553*l + .793617785*m - .0040720468*s,
    1.9779984951*l - 2.428592205*m + .4505937099*s,
    .0259040371*l + .7827717662*m - .808675766*s];
}

function distance(a,b) {
  const [l,x,y] = lab(a), [ll,xx,yy] = lab(b);
  return Math.hypot(l-ll,x-xx,y-yy);
}
function mostDistinct(options, otherColors) {
  const score = kit => Math.min(...otherColors.map(color => distance(kit.shirt, color)));
  return options.reduce((best, kit) => score(kit) > score(best) ? kit : best);
}

const shirtColors = kit => [kit.shirt, kit.pattern === 'solid' ? kit.shirt : kit.accent];
function shirtsClash(home, away) {
  const [a,b] = shirtColors(home), [x,y] = shirtColors(away);
  // Reversing two colors on stripes or checks gives the same distant silhouette.
  const paired = Math.min(distance(a,x)+distance(b,y), distance(a,y)+distance(b,x)) / 2;
  return paired < .16 || (distance(a,x)<.10 && ['solid','sleeves','sash','centre'].includes(home.pattern)
    && ['solid','sleeves','sash','centre'].includes(away.pattern));
}

export function chooseMatchKits(homeClub, awayClub) {
  const home = clubKits(homeClub).home, visitor = clubKits(awayClub);
  let away = visitor.away;
  if (shirtsClash(home,away)) {
    away = !shirtsClash(home,visitor.home)
      ? visitor.home : readKit(mostDistinct(basics, shirtColors(home)));
  }
  const fieldColors = [...shirtColors(home), ...shirtColors(away)];
  const options = ['#ffe03c','#27c69b','#ef73b0','#37b8dd','#33303e','#f4f1e9','#a587ff'].map(shirt =>
    ({shirt, shorts:'#27343c', socks:shirt}));
  const homeKeeper = mostDistinct(options, fieldColors);
  const awayKeeper = mostDistinct(options, [...fieldColors, homeKeeper.shirt]);
  return [{...home, keeper:homeKeeper}, {...away, keeper:awayKeeper}];
}

export function fixtureKits(teams, fixture) {
  const kits = id => teams.find(team => team.id === id)?.clubManagement?.kits;
  return chooseMatchKits(kits(fixture.homeId), kits(fixture.awayId));
}
