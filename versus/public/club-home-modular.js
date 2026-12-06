import {competitionAvailability} from './lineup-competition.js';
import {leagueMatchRewardForDivision} from './club-finance-rules.js';

const HOME_LAYOUT_STORAGE_KEY = "yffm1_club_home_layout_v2";
const SPAN_CYCLE = [2, 3, 4, 6];
const SPAN_LABELS = { 2: "1/3 宽", 3: "1/2 宽", 4: "2/3 宽", 6: "通栏" };

export const HOME_MODULE_META = Object.freeze({
  nextMatch:{title:"比赛主视觉", defaultSpan:6, visible:true},
  standings:{title:"联赛积分榜", defaultSpan:4, visible:true},
  todos:{title:"俱乐部待办", defaultSpan:2, visible:true},
  search:{title:"全服球员快查", defaultSpan:2, visible:true},
  recap:{title:"上一场比赛摘要", defaultSpan:3, visible:true},
  calendar:{title:"近期赛程与球队动态", defaultSpan:3, visible:true},
  archive:{title:"赛果档案", defaultSpan:6, visible:true},
  headCoach:{title:"现任主教练", defaultSpan:2},
  finance:{title:"单场财务预估", defaultSpan:2},
  health:{title:"阵容健康与伤停", defaultSpan:2},
  sponsors:{title:"商业赞助", defaultSpan:2},
  recent:{title:"近期赛果列表", defaultSpan:3},
});
export const DEFAULT_HOME_LAYOUT = Object.freeze(Object.entries(HOME_MODULE_META).map(
  ([id, meta]) => Object.freeze({id, visible:!!meta.visible, span:meta.defaultSpan})
));

function cloneLayout(list) {
  return list.map((item) => ({ id: item.id, visible: Boolean(item.visible), span: SPAN_CYCLE.includes(item.span) ? item.span : (HOME_MODULE_META[item.id]?.defaultSpan ?? 3) }));
}

export function normalizeHomeLayout(raw) {
  const validIds = Object.keys(HOME_MODULE_META);
  const byId = new Map();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && validIds.includes(entry.id) && !byId.has(entry.id)) {
        byId.set(entry.id, {
          id: entry.id,
          ...(Number.isInteger(entry.column) ? {column:Math.min(5,Math.max(0,entry.column))} : {}),
          visible: typeof entry.visible === "boolean" ? entry.visible : DEFAULT_HOME_LAYOUT.find(m => m.id === entry.id).visible,
          span: SPAN_CYCLE.includes(Number(entry.span)) ? Number(entry.span) : HOME_MODULE_META[entry.id].defaultSpan,
        });
      }
    }
  }
  const ordered = [...byId.values()];
  for (const def of DEFAULT_HOME_LAYOUT) {
    if (!byId.has(def.id)) ordered.push({ ...def });
  }
  return ordered;
}

export function loadHomeLayout() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(HOME_LAYOUT_STORAGE_KEY) : null;
    if (!raw) {
      const legacy = JSON.parse(globalThis.localStorage?.getItem("yffm1_club_home_layout_v1") ?? "null");
      if (!Array.isArray(legacy) || !legacy.length) return cloneLayout(DEFAULT_HOME_LAYOUT);
      const oldDefaults = ["nextMatch:4","headCoach:2","finance:2","health:2","sponsors:2","standings:3","recent:3","search:6"];
      const untouched = legacy.length === oldDefaults.length && legacy.every((m,i) =>
        m && m.id+":"+m.span === oldDefaults[i] && m.visible === (m.id !== "search"));
      if (untouched) return cloneLayout(DEFAULT_HOME_LAYOUT);
      const migrated = normalizeHomeLayout(legacy);
      return legacy.every(m => m?.visible === false) ? migrated.map(m => ({...m,visible:false})) : migrated;
    }
    return normalizeHomeLayout(JSON.parse(raw));
  } catch {
    return cloneLayout(DEFAULT_HOME_LAYOUT);
  }
}

export function saveHomeLayout(layout) {
  const normalized = normalizeHomeLayout(layout);
  try {
    localStorage.setItem(HOME_LAYOUT_STORAGE_KEY, JSON.stringify(normalized));
    return { saved: true, layout: normalized };
  } catch {
    return { saved: false, layout: normalized };
  }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function num(value) {
  return Number(value ?? 0).toLocaleString("zh-CN");
}

function renderHeadCoachModule(league) {
  const coach = league.ownTeam?.headCoach ?? league.headCoachShop?.activeCoach ?? null;
  if (league.headCoachShop?.offseason) {
    return `<div class="mod-head"><h2>下赛季主教练</h2></div>
      <div class="mod-empty">${coach ? `${esc(coach.name)} 已签约，下赛季到任。` : "休赛期签约已开放，可为下赛季选择主教练。"}</div>
      <div class="mod-foot"><button type="button" class="button primary" data-league-tab="coach">前往教练市场</button></div>`;
  }
  if (!coach) {
    return `<div class="mod-head"><h2>现任主教练</h2><span class="mod-badge is-gold">席位空缺</span></div>
      <div class="mod-empty">尚未签约主教练，签约后可解锁战术、经济或医疗加成。</div>
      <div class="mod-foot"><button type="button" class="button primary" data-league-tab="coach">前往签约主教练</button></div>`;
  }
  const enabled = coach.tacticEnabled !== false;
  const suspended = Number(coach.suspendedRounds ?? 0) > 0;
  return `<div class="mod-head"><h2>现任主教练</h2><span class="mod-badge is-gold">${esc(coach.tier || coach.grade || "名帅")}</span></div>
    <div class="mod-coach-row">
      ${coach.portraitUrl ? `<img class="mod-coach-img" src="${esc(coach.portraitUrl)}" alt="${esc(coach.name)}" />` : `<div class="mod-coach-ava">${esc(String(coach.name || "帅").slice(0, 1))}</div>`}
      <div class="mod-coach-meta">
        <h3>${esc(coach.name)}</h3>
        <p>${esc(coach.tacticName || coach.style || "")}</p>
        <span class="mod-badge ${suspended ? "is-danger" : enabled ? "is-pitch" : "is-gold"}">${suspended ? `停赛 ${coach.suspendedRounds} 轮` : enabled ? "专属战术已启用" : "专属战术已关闭"}</span>
      </div>
    </div>
    <div class="mod-foot">
      <button type="button" class="button secondary" data-head-coach-tactic-toggle="${enabled ? "0" : "1"}">${enabled ? "关闭战术" : "启用战术"}</button>
      <button type="button" class="button secondary" data-league-tab="coach">主教练页 →</button>
    </div>`;
}

function renderFinanceModule(league) {
  const own = league.ownTeam;
  const isA = (own.division ?? "B") === "A";
  const club = own.clubManagement ?? {};
  const estTicket = Number(club.stadium?.estimatedTicketIncome ?? 0);
  const estWage = Number(club.stadium?.estimatedMatchWage ?? 0);
  const winReward = leagueMatchRewardForDivision(own.division, "win");
  return `<div class="mod-head"><h2>单场财务预估</h2><span class="mod-badge ${isA ? "is-gold" : "is-pitch"}">${isA ? "黄超" : "黄冠"}</span></div>
    <div class="mod-kv-list">
      <div class="mod-kv-row"><span>联赛胜场奖金</span><b class="is-pos">+${num(winReward)}</b></div>
      <div class="mod-kv-row"><span>下场主场门票</span><b class="is-pos">+${num(estTicket)}</b></div>
      <div class="mod-kv-row"><span>主力 11 人赛后工资</span><b class="is-neg">-${num(estWage)}</b></div>
    </div>`;
}

function renderHealthModule(league, competition) {
  const roster = Array.isArray(league.ownTeam?.roster) ? league.ownTeam.roster : [];
  const total = roster.length;
  const availability = roster.map(player => ({player,...competitionAvailability(player,competition)}));
  const unavailable = availability.filter(p => p.unavailable);
  const available = total - unavailable.length;
  const avgFit = total ? Math.round(availability.reduce((sum,p) => sum + p.fitness,0) / total) + '%' : '—';
  const alertRows = unavailable.slice(0,3).map(({player,label}) => `<div class="mod-kv-row"><span>${esc(player.name)}</span><span class="mod-badge is-danger">${esc(label)}</span></div>`);

  return `<div class="mod-head"><h2>阵容健康与伤停</h2><button type="button" class="button secondary mod-mini-btn" data-league-tab="squad">去轮换</button></div>
    <div class="mod-kv-list">
      <div class="mod-kv-row"><span>${competition === "cup" ? "杯赛" : competition === "friendly" ? "友谊赛" : "联赛"}可用 / 平均体能</span><b>${available}/${total} · ${avgFit}</b></div>
      ${alertRows.length ? alertRows.join("") : `<div class="mod-kv-row"><span>伤停状态</span><b class="is-pos">全员健康可用</b></div>`}
    </div>`;
}

function renderSponsorsModule(league) {
  const sp = league.ownTeam?.clubManagement?.sponsorship ?? {};
  const active = Array.isArray(sp.activeContracts) ? sp.activeContracts : [];
  const pending = (Array.isArray(sp.offers) ? sp.offers : []).filter((o) => o.status === "pending");
  const totalBase = active.reduce((sum, c) => sum + Number(c.seasonBonus ?? 0), 0);
  const urgent = pending.some((o) => Number(o.remainingRounds ?? 3) <= 1);
  return `<div class="mod-head"><h2>商业赞助</h2>${pending.length ? `<span class="mod-badge ${urgent ? "is-danger" : "is-gold"}">${pending.length} 份待签报价</span>` : `<span class="mod-badge is-pitch">运行中</span>`}</div>
    <div class="mod-kv-list">
      <div class="mod-kv-row"><span>生效合同槽位</span><b>${active.length} / 5</b></div>
      <div class="mod-kv-row"><span>本季保底赞助</span><b class="is-gold">+${num(totalBase)}</b></div>
      <div class="mod-kv-row"><span>商业操作</span><button type="button" class="button secondary mod-mini-btn" data-league-tab="club" data-open-sponsorship>管理赞助 →</button></div>
    </div>`;
}

function renderRecentModule(league, history) {
  const own = league.ownTeam;
  const matches = history.slice(0, 4);
  if (!matches.length) {
    return `<div class="mod-head"><h2>近期赛果</h2><button type="button" class="button secondary mod-mini-btn" data-league-tab="club-history">历史档案 →</button></div>
      <div class="mod-empty">本赛季暂无已完赛记录。</div>`;
  }
  const rows = matches.map((m) => {
    const isHome = m.homeId === own.id;
    const ownScore = Number(m.score?.[isHome ? 0 : 1] ?? 0);
    const oppScore = Number(m.score?.[isHome ? 1 : 0] ?? 0);
    const oppName = isHome ? m.awayName : m.homeName;
    const res = ownScore > oppScore ? { label: "胜", cls: "is-pos" } : ownScore < oppScore ? { label: "负", cls: "is-neg" } : { label: "平", cls: "is-gold" };
    const tag = m.competition === "cup" ? "冠军杯" : `第 ${m.round ?? "-"} 轮`;
    return `<button type="button" class="mod-kv-row mod-match-btn" ${m.hasDetails ? `data-league-match-detail="${esc(m.id)}"` : "disabled"}><span>${esc(tag)} · ${isHome ? "vs" : "@"} ${esc(oppName)}</span><b class="${res.cls}">${ownScore} : ${oppScore} ${res.label}</b></button>`;
  }).join("");
  return `<div class="mod-head"><h2>近期赛果</h2><button type="button" class="button secondary mod-mini-btn" data-league-tab="club-history">历史档案 →</button></div><div class="mod-kv-list">${rows}</div>`;
}


export function arrangeHomeModules(panels, league, model, layout = loadHomeLayout(), editing = false) {
  const visible = layout.filter(m => m.visible);
  const extras = {
    headCoach:() => renderHeadCoachModule(league), finance:() => renderFinanceModule(league),
    health:() => renderHealthModule(league,model.fixture?.competition ?? "league"),
    sponsors:() => renderSponsorsModule(league), recent:() => renderRecentModule(league,model.history),
  };
  function panel({id}) {
    const html = panels[id] ?? `<article class="home-panel mod-home-card" data-home-module="${id}">${extras[id]()}</article>`;
    if (!html) return '';
    const handle = editing ? `<button type="button" class="home-grip" data-home-grip="${id}" aria-label="移动${HOME_MODULE_META[id].title}">⠿ 移动</button>` : '';
    const marked = html.replace(/^(\s*<\w+)/, `$1 data-home-item="${id}"`);
    // A closed details element only displays its summary.
    if (marked.trimStart().startsWith('<details')) return marked.replace(/<summary[^>]*>/, match=>match+handle);
    return marked.replace('>', '>'+handle);
  }
  const classic = DEFAULT_HOME_LAYOUT.filter(m=>m.visible);
  const classicPrefix = classic.every((m,i)=>visible[i]?.id===m.id && visible[i].span===m.span && visible[i].column==null);
  let html = '';
  if (classicPrefix) {
    const [hero,standings,todos,search,recap,calendar,archive] = classic.map(panel);
    html = `${hero}<div class="home-main-grid">${standings}<div class="home-side-column">${todos}${search}</div></div><div class="home-bottom-grid is-dual">${recap}${calendar}</div>${archive}`;
  }
  const packed = classicPrefix ? visible.slice(classic.length) : visible;
  if (packed.length) {
    html += `<div class="home-masonry">${packed.map(m=>`<div class="home-layout-slot" data-slot="${m.id}" data-span="${m.span}" ${m.column==null?'':`data-column="${m.column}"`} style="--span:${m.span}">${panel(m)}</div>`).join('')}</div>`;
  }
  if (!visible.length) html = '<p class="league-empty">当前主页未显示模块。</p>';
  if (!editing) {
    return latestGrowthBannerMarkup(league)+html+'<div class="home-layout-link"><button type="button" class="home-text-button" data-open-home-layout-studio>主页布局</button></div>';
  }
  return html+`<div class="home-edit-bar" role="region" aria-label="编辑主页布局">
    <label>模块 <select data-home-select>${layout.map(m=>`<option value="${m.id}">${HOME_MODULE_META[m.id].title}${m.visible?'':'（隐藏）'}</option>`).join('')}</select></label>
    <button type="button" data-home-action="visible"></button>
    <label>宽度 <select data-home-width>${SPAN_CYCLE.map(n=>`<option value="${n}">${SPAN_LABELS[n]}</option>`).join('')}</select></label>
    <button type="button" data-home-action="prev">前移</button><button type="button" data-home-action="next">后移</button>
    <button type="button" data-home-action="reset">恢复默认</button><button type="button" data-home-action="cancel">取消</button>
    <button type="button" class="button primary" data-home-action="save">保存主页</button></div>`;
}

// Adjacent columns have independent heights. A card spanning several columns
// starts below the highest occupied edge in that range.
export function packHomeSlots(slots, gap) {
  const bottoms = Array(6).fill(0);
  const positions = slots.map(({span,column,height})=>{
    const limit = 6-span;
    let left = Math.min(column ?? 0,limit);
    const level = index=>Math.max(...bottoms.slice(index,index+span));
    if (column == null) {
      for (let i=1;i<=limit;i++) if (level(i)<level(left)) left=i;
    }
    const top = level(left);
    bottoms.fill(top+height+gap,left,left+span);
    return {column:left,top};
  });
  return {positions,height:Math.max(0,...bottoms)- (slots.length ? gap : 0)};
}

export function mountHomeSurface(home, editor) {
  if (!home) return () => {};
  const board = home.querySelector('.home-masonry');
  const narrow = window.matchMedia('(max-width: 960px)');
  let frame = 0;
  function position() {
    if (!board) return;
    if (narrow.matches) {
      board.removeAttribute('data-packed');
      board.style.height = '';
      return;
    }
    board.setAttribute('data-packed','');
    const slots = [...board.children];
    const gap = Number.parseFloat(getComputedStyle(board).columnGap) || 18;
    const pitch = (board.clientWidth+gap)/6;
    const {positions,height} = packHomeSlots(slots.map(el=>({
      span:Number(el.dataset.span), column:el.hasAttribute('data-column') ? Number(el.dataset.column) : null,
      height:el.getBoundingClientRect().height
    })),gap);
    slots.forEach((el,i)=>{
      el.style.left = positions[i].column*pitch+'px';
      el.style.top = positions[i].top+'px';
    });
    board.style.height = height+'px';
  }
  function schedule() {
    if (!frame) frame=requestAnimationFrame(()=>{ frame=0; position(); });
  }
  const observer = new ResizeObserver(schedule);
  if (board) {
    position();
    observer.observe(board);
    for (const slot of board.children) observer.observe(slot);
  }
  narrow.addEventListener('change',schedule);
  const unbind = editor ? bindHomeEditing(home,editor,narrow) : ()=>{};
  return () => {
    observer.disconnect(); narrow.removeEventListener('change',schedule);
    cancelAnimationFrame(frame); unbind();
  };
}

function bindHomeEditing(home, editor, narrow) {
  const {draft,redraw,finish} = editor;
  const bar = home.querySelector('.home-edit-bar');
  const select = bar.querySelector('[data-home-select]');
  const width = bar.querySelector('[data-home-width]');
  const abort = new AbortController();
  const listen = (el,type,fn)=>el.addEventListener(type,fn,{signal:abort.signal});
  const item = ()=>draft.find(m=>m.id===editor.selected);
  function selectItem(id) {
    editor.selected = id; select.value=id;
    const m=item();
    width.value=String(m.span); width.disabled=!m.visible || narrow.matches;
    bar.querySelector('[data-home-action="visible"]').textContent=m.visible?'隐藏模块':'显示模块';
    const shown=draft.filter(entry=>entry.visible), index=shown.indexOf(m);
    bar.querySelector('[data-home-action="prev"]').disabled=index<=0;
    bar.querySelector('[data-home-action="next"]').disabled=index<0 || index===shown.length-1;
    home.querySelectorAll('[data-home-item]').forEach(el=>el.toggleAttribute('data-home-selected',el.dataset.homeItem===id));
  }
  function moveBefore(m,before) {
    draft.splice(draft.indexOf(m),1);
    draft.splice(before ? draft.indexOf(before) : draft.length,0,m);
  }
  selectItem(editor.selected);
  listen(narrow,'change',()=>selectItem(editor.selected));
  listen(select,'change',()=>{
    selectItem(select.value);
    home.querySelector('[data-home-grip="'+select.value+'"]')?.scrollIntoView({block:'nearest'});
  });
  listen(width,'change',()=>{item().span=Number(width.value); redraw();});
  listen(bar,'click',e=>{
    const action=e.target.closest('[data-home-action]')?.dataset.homeAction;
    if (!action) return;
    const m=item();
    if (action==='save' || action==='cancel') return finish(action==='save');
    if (action==='visible') m.visible=!m.visible;
    if (action==='reset') draft.splice(0,draft.length,...cloneLayout(DEFAULT_HOME_LAYOUT));
    if (action==='prev' || action==='next') {
      const shown=draft.filter(entry=>entry.visible), index=shown.indexOf(m);
      moveBefore(m,shown[index+(action==='prev'?-1:2)]);
      delete m.column;
    }
    redraw();
  });
  let drag=null, scrollFrame=0;
  function move(x,y) {
    drag.x=x; drag.y=y;
    if (!drag.moved && Math.hypot(x-drag.startX,y-drag.startY)<5) return;
    drag.moved=true;
    drag.el.setAttribute('data-home-dragging','');
    const base=drag.el.getBoundingClientRect();
    drag.dx+=x-drag.grabX-base.left; drag.dy+=y-drag.grabY-base.top;
    drag.el.style.translate=drag.dx+'px '+drag.dy+'px';
    const bounds=home.getBoundingClientRect(), gap=Number.parseFloat(getComputedStyle(home.querySelector('.home-masonry')??home).columnGap)||18, pitch=(bounds.width+gap)/6;
    const m=item();
    const column=Math.max(0,Math.min(6-m.span,Math.round((x-bounds.left-drag.grabX)/pitch)));
    const left=narrow.matches ? bounds.left : bounds.left+column*pitch;
    const right=narrow.matches ? bounds.right : left+pitch*m.span-gap;
    const candidates=[...home.querySelectorAll('[data-home-item]')].filter(el=>el!==drag.el).map(el=>({el,r:el.getBoundingClientRect()}));
    const lane=candidates.filter(({r})=>r.right>left+1 && r.left<right-1).sort((a,b)=>a.r.top-b.r.top);
    const next=lane.find(({r})=>y<r.top+r.height/2);
    const last=lane.at(-1);
    drag.before=next?.el.dataset.homeItem;
    drag.after=!next && last?.el.dataset.homeItem;
    drag.column=column;
    const lineY=next?.r.top ?? last?.r.bottom ?? y;
    Object.assign(drag.marker.style,{left:left+'px',top:lineY+'px',width:(right-left)+'px',display:'block'});
  }
  function autoScroll() {
    if (!drag) return;
    const bottom=Math.min(innerHeight,bar.getBoundingClientRect().top);
    const step=drag.y<95 ? -16 : drag.y>bottom-35 ? 16 : 0;
    if (drag.moved && step) {
      const old=window.scrollY; window.scrollBy(0,step);
      if (old!==window.scrollY) move(drag.x,drag.y);
    }
    scrollFrame=requestAnimationFrame(autoScroll);
  }
  function clearDrag() {
    cancelAnimationFrame(scrollFrame);
    if (!drag) return;
    drag.el.style.translate=''; drag.el.removeAttribute('data-home-dragging');
    drag.marker.remove(); drag=null;
  }
  listen(home,'pointerdown',e=>{
    const grip=e.target.closest('[data-home-grip]');
    if (!grip || drag || e.button!==0) return;
    e.preventDefault(); selectItem(grip.dataset.homeGrip);
    const el=grip.closest('[data-home-item]'), rect=el.getBoundingClientRect();
    // The marker has viewport coordinates, even while dragging across a long page.
    const marker=document.createElement('div'); marker.className='home-drop-line'; document.body.append(marker);
    drag={el,marker,pointer:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,grabX:e.clientX-rect.left,grabY:e.clientY-rect.top,dx:0,dy:0};
    grip.setPointerCapture(e.pointerId);
    scrollFrame=requestAnimationFrame(autoScroll);
  });
  listen(home,'click',e=>{const grip=e.target.closest('[data-home-grip]'); if(grip){e.preventDefault();selectItem(grip.dataset.homeGrip);}});
  listen(home,'pointermove',e=>{if(drag?.pointer===e.pointerId) move(e.clientX,e.clientY);});
  listen(home,'pointerup',e=>{
    if (drag?.pointer!==e.pointerId) return;
    const {moved,before,after,column}=drag; clearDrag();
    if (!moved) return;
    const m=item();
    const shown=draft.filter(v=>v.visible && v!==m);
    const anchor=before ? shown.find(v=>v.id===before) : after ? shown[shown.findIndex(v=>v.id===after)+1] : null;
    moveBefore(m,anchor);
    if (!narrow.matches) m.column=column;
    redraw();
  });
  for (const event of ['pointercancel','lostpointercapture']) listen(home,event,e=>{if(drag?.pointer===e.pointerId) clearDrag();});
  return ()=>{abort.abort();clearDrag();};
}

function latestGrowthBannerMarkup(league) {
  const growths = league.homeHighlights?.growths ?? [];
  if (!growths.length) return "";
  const items = growths.map((g) => `<b>${esc(g.playerName)}</b>（${esc(g.beforeOvr)} → <strong class="is-pos">${esc(g.afterOvr)}</strong>）`).join("、");
  return `<div class="mod-growth-banner" role="status"><span class="mod-badge is-pitch">★ 赛后成长突破</span><p>${items} 在近期比赛中触发「成长」属性总评 +1！</p></div>`;
}

function extractSeasonRecapData(league) {
  const recap = league.homeHighlights?.recap;
  if (!recap || !league.ownTeam) return null;
  return {...recap, key:`${league.ownTeam.id}:${recap.seasonId}`,
    divisionLabel:league.ownTeam.division === "A" ? "黄超联赛" : "黄冠联赛", coachVacant:!league.ownTeam.headCoach};
}

export function openSeasonRecapModal(league, { openLeagueDialog, closeLeagueDialog, navigateTab } = {}) {
  const data = extractSeasonRecapData(league);
  if (!data || !openLeagueDialog) return false;
  const overlay = openLeagueDialog(`
    <div class="season-recap-shell">
      <header class="season-recap-head">
        <div>
          <span class="mod-badge is-gold">${esc(data.seasonName)} · 跨季结算总览</span>
          <h2>${esc(league?.ownTeam?.name ?? "俱乐部")} · 上赛季复盘</h2>
        </div>
        <button type="button" class="button secondary" data-close-league-dialog>关闭</button>
      </header>
      <div class="season-recap-kpis">
        <div><small>当前所属联赛</small><strong>${esc(data.divisionLabel)}</strong></div>
        <div class="is-gold"><small>结算汇总入账</small><strong>+${num(data.totalCoins)} 金币</strong></div>
        <div><small>主教练状态</small><strong>${data.coachVacant ? "待签约" : esc(league.ownTeam.headCoach.name)}</strong></div>
      </div>
      <div class="season-recap-notes">
        <p><b>赛季总结：</b>${esc(data.rankSummary)}</p>
        ${data.sponsorCoins ? `<p><b>商业赞助结算：</b>+${num(data.sponsorCoins)} 金币（含 KPI 浮动奖金）</p>` : ""}
        ${data.wageNotice ? `<p><b>新赛季薪资变动：</b>${esc(data.wageNotice)}</p>` : ""}
      </div>
      <footer class="season-recap-foot">
        <button type="button" class="button secondary" data-close-league-dialog>进入新赛季</button>
        ${data.coachVacant ? `<button type="button" class="button primary" data-recap-go-coach>前往签约新赛季主教练 →</button>` : ""}
      </footer>
    </div>
  `, "season-recap-dialog");
  overlay.querySelector("[data-recap-go-coach]")?.addEventListener("click", () => {
    closeLeagueDialog?.();
    navigateTab?.("coach");
  });
  return true;
}

const seenRecaps = new Set();
const syncedRecaps = new Set();
export function maybeOpenSeasonRecapModal(league, hooks) {
  const data = extractSeasonRecapData(league);
  if (!data) return false;
  const legacy = `yffm1_seen_season_recap_${data.key}`;
  const key = `${legacy}:${league.ownTeam.ownerId}`;
  let seen = seenRecaps.has(key);
  try { seen ||= Boolean(localStorage.getItem(key) || localStorage.getItem(legacy)); } catch {}
  if (!seen && !openSeasonRecapModal(league, hooks)) return false;
  seenRecaps.add(key);
  try { localStorage.setItem(key, "1"); localStorage.removeItem(legacy); } catch {}
  if (hooks?.markSeen && !syncedRecaps.has(key)) {
    syncedRecaps.add(key);
    Promise.resolve(hooks.markSeen(data.seasonId)).then(ok => {
      if (!ok) syncedRecaps.delete(key);
    }).catch(() => syncedRecaps.delete(key));
  }
  return !seen;
}
