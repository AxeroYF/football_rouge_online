const paths={
  settings:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 3v6m5 0v6m-7 0v6',
  notice:'M3 10h4l12-5v14L7 14H3Zm4 4 2 6h3l-2-5M22 9v6',
  home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7.5 2.5v5m9-5v5M3 10h18M7 14h3m4 0h3',
  cup:'M8 3h8v7a4 4 0 0 1-8 0ZM8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4M12 14v5m-4 2h8',
  squad:'M3 3h18v18H3ZM3 12h18M12 3v18m-3-6a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  coach:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0M17 4l3 3-3 3',
  live:'M3 6h18v15H3ZM8 2l4 4 4-4m-6 9 5 3-5 3Z',
  cards:'M4 5h12v16H4ZM8 2h12v16',
  upgrade:'m4 12 8-7 8 7M4 19l8-7 8 7',
  jersey:'m8 3-5.5 4.5 3 4.5L8 10.5V21h8V10.5l2.5 1.5 3-4.5L16 3a4 4 0 0 1-8 0Z',
  backpack:'M9 5V4a3 3 0 0 1 6 0v1M5 12a7 7 0 0 1 14 0v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2ZM8 17v-3h8v3',
  club:'M3 21V9l9-6 9 6v12M7 21V11m5 10V11m5 10V11M2 21h20',
  gift:'M3 8h18v4H3ZM5 12v9h14v-9M12 8v13M12 8H9C3 8 5 1 9 3q2 1 3 5Zm0 0h3c6 0 4-7 0-5q-2 1-3 5Z',
  transfer:'M3 7h17l-4-4m4 4-4 4M21 17H4l4 4m-4-4 4-4',
  prediction:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4Zm5.5 7 2.5 2.5 4.5-5',
  report:'M5 3h10l4 4v14H5Zm10 0v5h4M8 16l3-3 2.5 1.5L16 11',
  loan:'M7 7h11m0 0-3-3m3 3-3 3M17 17H6m0 0 3-3m-3 3 3 3',
  mail:'M3 5h18v14H3Zm0 0 9 8 9-8',
  stats:'M4 21V11h4v10m3 0V3h4v18m3 0v-7h4v7'
};
export const uiIcon=name=>`<svg class="yffm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]??paths.home}"/></svg>`;

export const NAV_GROUPS=[
  {label:'赛事中心',items:[
    ['overview','俱乐部主场','home'],
    ['schedule','联赛日程','calendar'],
    ['cup','冠军杯','cup'],
    ['television','YFFM电视台','live'],
    ['predictions','比赛预测','prediction'],
    ['stats','数据榜单','stats'],
  ]},
  {label:'球队建设',items:[
    ['squad','阵容战术','squad'],
    ['coach','主教练','coach'],
    ['cards','球员卡管理','cards'],
    ['enhancement','球员强化','upgrade'],
    ['players','球员信息','jersey'],
    ['backpack','背包收藏','backpack'],
  ]},
  {label:'商业与交易',items:[
    ['club','俱乐部','club'],
    ['club-history','俱乐部数据','report'],
    ['shop','商店','gift'],
    ['market','交易市场','transfer'],
    ['inbox','收件箱','mail'],
  ]},
];

export function clubNavMarkup(tab,unread=0,live=false,sponsorBadge=null){
 const notices = `<button type="button" data-release-history title="更新公告" aria-label="更新公告" aria-haspopup="dialog" aria-controls="release-history">${uiIcon('notice')}<b>更新公告</b></button>`;
 const settings = `<button type="button" data-league-game-settings title="游戏设置" aria-label="游戏设置" aria-haspopup="dialog">${uiIcon('settings')}<b>游戏设置</b></button>`;
 const sponsorPill = sponsorBadge?.count > 0
   ? `<span class="nav-count nav-count-sponsor${sponsorBadge.urgent ? ' is-urgent' : ''}" title="${sponsorBadge.urgent ? '有赞助报价仅剩 1 轮即将失效' : '待处理赞助报价'}">${sponsorBadge.count}</span>`
   : '';
 return `<nav class="league-nav" id="league-primary-nav" aria-label="游戏导航"><div class="league-nav-sections">${NAV_GROUPS.map(g=>`<div class="yffm-nav-group"><small>${g.label}</small>${g.items.map(([id,label,icon])=>`<button type="button" class="${tab===id?'active':''}" data-league-tab="${id}" title="${label}" aria-label="${label}" ${tab===id?'aria-current="page"':''}>${uiIcon(icon)}<b>${label}</b>${id==='inbox'&&unread?`<span class="nav-count">${unread}</span>`:id==='television'&&live?'<span class="league-nav-live-badge">LIVE</span>':id==='club'?sponsorPill:''}</button>`).join('')}</div>`).join('')}</div><div class="league-nav-tools"><button type="button" data-mini-game data-league-tab="guess-player" aria-label="猜球员" title="猜球员 · 限时活动">${uiIcon('notice')}<b>猜球员</b><small style="background:#ffd878;color:#382407;border-radius:8px;padding:2px 5px;font-size:10px;white-space:nowrap">限时活动</small></button>${notices}${settings}</div></nav>`;
}

export function clubMobileNavMarkup(tab){
 const group=id=>id==='schedule'?['schedule','cup','predictions','stats'].includes(tab):id==='squad'?['squad','coach','cards','enhancement','players','backpack'].includes(tab):id==='club'?['club','club-history','shop','market','inbox'].includes(tab):id===tab;
 return `<nav class="yffm-bottom-nav" aria-label="手机主导航">${[['overview','主场','home'],['schedule','赛事','calendar'],['squad','球队','squad'],['television','直播','live'],['club','经营','club']].map(([id,label,icon])=>`<button type="button" data-league-tab="${id}" class="${group(id)?'active':''}">${uiIcon(icon)}<span>${label}</span></button>`).join('')}</nav>`;
}

export function clubSubnavMarkup(tab){
 const ids=['schedule','cup','predictions','stats'].includes(tab)
   ? ['schedule','cup','predictions','stats']
   : ['squad','coach','cards','enhancement','players','backpack'].includes(tab)
   ? ['squad','coach','cards','enhancement','players','backpack']
   : ['club','club-history','shop','market','inbox'].includes(tab)
   ? ['club','club-history','shop','market','inbox']
   : [];
 return `<nav class="yffm-subnav" aria-label="相关页面">${ids.map(id=>{const item=NAV_GROUPS.flatMap(g=>g.items).find(i=>i[0]===id);return `<button type="button" data-league-tab="${id}" class="${tab===id?'active':''}">${item[1]}</button>`;}).join('')}</nav>`;
}
