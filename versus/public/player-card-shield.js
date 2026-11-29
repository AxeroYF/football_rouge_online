// Adapted from Rougelite 0bdeaa8 shieldCardContent; original geometry and grade palette.
import {cardFlagUrl,cardClubBadgeUrl} from './card-identities.js';
import {CHINA_CARD_BADGES} from './china-card-badges.js';

const THEMES=Object.freeze({S:'s',X:'s',A:'a',B:'b',C:'c'});
export function shieldCardContent(card,{imageId='',showArtPlaceholder=false,animated=true,eager=false}={},esc,safeToken){
  const theme=THEMES[card.grade]??'c',asset=`/versus/assets/card-frames/shield-v1/${theme}`;
  const level=card.upgradeLevel,band=level>=8?'max':level>=5?'high':level>=1?'mid':'base';
  const art=card.art,legend=card.grade==='S'||card.grade==='X';
  const highLevel=level>=10?10:level>=9?9:0;
  const background=legend&&highLevel?'/versus/assets/card-frames/shield-v1/s-redgold-background.svg':`${asset}-background.svg`;
  const frame=highLevel?`/versus/assets/card-frames/shield-v1/enhancement-${highLevel}-frame.svg`:`${asset}-frame.svg`;
  const gloss=highLevel&&animated?'<span class="shield-card-enhancement-gloss" aria-hidden="true"></span>':'';
  const portrait=art?`<img ${imageId?`id="${safeToken(imageId)}" `:''}class="s4-player-card-profile" data-player-card-art src="${esc(art.url)}" alt="" loading="${eager?'eager':'lazy'}" decoding="async" draggable="false">`:showArtPlaceholder?'<span class="player-card-art-placeholder" data-player-card-art-placeholder>上传透明球员卡画</span>':'';
  const seriesBadge=Object.hasOwn(CHINA_CARD_BADGES,card.playerId) && CHINA_CARD_BADGES[card.playerId];
  const flag=cardFlagUrl(card.nationality),club=seriesBadge?`/versus/assets/club-badges/${seriesBadge}`:cardClubBadgeUrl(card.club);
  const identity=(kind,url,text)=>`<span class="shield-card-${kind}${url?'':' is-missing'}" title="${esc(text)}"><span class="shield-identity-fallback" aria-hidden="true">${esc(Array.from(text).slice(0,2).join(''))}</span>${url?`<img data-card-identity-image src="${url}" alt="${esc(text)}" loading="lazy" decoding="async" draggable="false">`:''}</span>`;
  const count=Array.from(card.name).length,nameSize=count<=3?8.08:count<=5?6.7:Math.max(4.2,39/count);
  const english=card.sourceName??'',englishSize=Math.min(3.28,english.length>28?86/english.length:3.28);
  const motion=legend&&animated?`<canvas class="shield-card-motion" data-card-motion="${esc(card.cardInstanceId??card.playerId)}" width="1" height="1" aria-hidden="true"></canvas>`:'';
  const traits=card.traits??[];
  const traitMarkup=traits.length?`<span class="shield-card-traits s4-player-card-traits" title="${esc(traits.join(' · '))}">${traits.map((name)=>`<span class="shield-card-trait-row"><span class="shield-card-trait">${esc(name)}</span></span>`).join('')}</span>`:'';
  const colors={s:['#edda9b','#192345','#122c81','#b88a3e'],a:['#d8fff3','#15352f','#0c625b','#5d9c92'],b:['#f0d0b8','#3c2937','#513650','#996a56'],c:['#d0d9b8','#2c3b2d','#354f3e','#748069']}[theme];
  const chinaSeries=(card.cardSeries==='china'||Object.hasOwn(CHINA_CARD_BADGES,card.playerId)) && (theme==='b'||theme==='c');
  const [accent,ink,mid,metal]=chinaSeries
    ? (theme==='b'?['#ffe4bf','#451c1e','#8a342d','#be8060']:['#f4d7c6','#48252b','#6f3437','#a37269'])
    : colors;
  const nameFont=nameSize*5.2,englishFont=englishSize*5.2;
  const specialCode=!legend && typeof card.specialAttributesCode==='string' && card.specialAttributesCode.length===4 ? card.specialAttributesCode.toUpperCase() : '';
  const nameY=specialCode ? (english ? 590 : 598) : 605;
  const englishY=specialCode ? 613 : 633;
  const barY=english ? 620 : 614;
  const tierInk={S:'#fbbf24',A:'#34d399',B:'#e2e8f0',C:'#f87171'};
  const specialSvg=specialCode
    ? `<g transform="translate(182 ${barY})"><rect width="156" height="36" rx="13" fill="#0f172a" fill-opacity="0.86" stroke="${metal}" stroke-width="1.15"/><path d="M39 6V30M78 6V30M117 6V30" stroke="#94a3b8" stroke-opacity="0.34" stroke-width="1"/>${Array.from(specialCode).map((ch,idx)=>`<text x="${19.5+idx*39}" y="28" text-anchor="middle" fill="${tierInk[ch]??tierInk.B}" font-family="Arial,sans-serif" font-size="28" font-weight="900">${esc(ch)}</text>`).join('')}</g>`
    : `<path d="M235 652H285M247 657H273" stroke="${ink}" stroke-width=".65" opacity=".45"/>`;
  const information=`<svg class="shield-card-information" viewBox="0 0 520 700" aria-hidden="true"><text x="58" y="147" fill="${accent}" font-family="Arial,sans-serif" font-size="78" font-weight="800" letter-spacing="-4">${esc(card.overall??'—')}</text><text class="shield-card-role" x="96" y="181" text-anchor="middle" fill="${accent}" font-family="Arial,sans-serif" font-size="24" font-weight="700" letter-spacing="2">${esc(card.role)}</text><path d="M62 194H131" stroke="${accent}" stroke-width=".8" opacity=".7"/><g transform="translate(75 575)"><path d="M0 0H48V40L24 52 0 40Z" fill="${mid}" stroke="${metal}" stroke-width="1.3"/><path d="M5 5H43V37L24 44 5 37Z" fill="none" stroke="${accent}" stroke-width=".6"/><text x="24" y="34" text-anchor="middle" fill="${accent}" font-family="Georgia,serif" font-size="32" font-weight="700">${esc(card.grade)}</text></g><text x="260" y="${nameY}" text-anchor="middle" fill="${ink}" font-family="Microsoft YaHei,sans-serif" font-size="${nameFont}" font-weight="700">${esc(card.name)}</text><text x="260" y="${englishY}" text-anchor="middle" fill="${ink}" opacity=".77" font-family="Arial,sans-serif" font-size="${englishFont}">${esc(english)}</text>${specialSvg}</svg>`;
  return `<span class="shield-card-surface"${chinaSeries?' data-card-series="china"':''}><img class="shield-card-layer shield-card-background" src="${background}" alt="" aria-hidden="true" decoding="async">${motion}<span class="shield-card-emblem" aria-hidden="true">${esc(card.grade)}</span><img class="shield-card-layer shield-card-plate" src="${asset}-plate.svg" alt="" aria-hidden="true" decoding="async">${information}${identity('flag',flag,card.nationality)}${identity('club',club,card.club)}${level?`<span class="player-card-enhancement s4-player-card-upgrade band-${band}">+${level}</span>`:''}<img class="shield-card-layer shield-card-rim" src="${frame}" alt="" aria-hidden="true" decoding="async">${portrait?`<span class="shield-card-portrait">${portrait}</span>`:''}${gloss}${animated?'<span class="shield-card-sheen" aria-hidden="true"></span>':''}${traitMarkup}</span>`;
}
