import {watchInvites} from './invite-ui.js';
import { sfx } from './sfx.js';

// One game controller per mounted page. Standalone and league share all room logic.
export function mountGame(root=document, reconnect) {
const embedded = root !== document;
const body = embedded ? root.querySelector('body') : document.body;
const base = new URL('./', import.meta.url).pathname;
const lifecycle = new AbortController();
const {signal} = lifecycle;
const intervals=[], timers=new Set();
const every=(fn,ms)=>intervals.push(setInterval(fn,ms));
const later=(fn,ms)=>{
  if(signal.aborted)return;
  const id=setTimeout(()=>{timers.delete(id);fn()},ms);
  timers.add(id);return id;
};
const cancel=id=>{timers.delete(id);clearTimeout(id)};
let stopInvites;
const $ = (s) => root.querySelector(s);
const panel = $('#panel');
const out = $('#status-bar');
const backdrop = $('#entry-backdrop');
const arenaBackdrop = $('#arena-backdrop');
const kickoffBanner = $('#kickoff-banner');
const ss = embedded ? new Proxy({}, {
  get: (_,k)=>sessionStorage[k.replace(/^ct/,'ctEmbed')],
  set: (_,k,v)=>{if(signal.aborted)return true;sessionStorage[k.replace(/^ct/,'ctEmbed')]=v;return true},
  deleteProperty: (_,k)=>{if(signal.aborted)return true;delete sessionStorage[k.replace(/^ct/,'ctEmbed')];return true}
}) : sessionStorage;
const media=url=>url?.startsWith('/')?base+url.slice(1):url;
let activity=false;
function dailyText(d){
  return d ? '今日 '+d.played+' 场 · '+d.wins+' 胜 '+d.losses+' 负 '+d.draws+' 平 · 已获 '+d.coins+' 金币 / '+d.packs+' 个礼包'+(d.queued?' · '+d.queued+' 笔建队后到账':'') : '';
}
function rewardText(r){
  if(r.coins)return (r.queued?'建队后到账 +500 金币':'本场已到账 +500 金币')+(r.packs?' · 私有池全位置随机礼包 ×1':'');
  return r.result==='draws'?'平局 · 已记录战绩':'今日'+(r.result==='wins'?'胜':'负')+'场奖励已领满';
}

const esc = (x) =>
  String(x ?? '').replace(/[<>&"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

let session = ss.ctSession || '';
let user = null;
let questions = 0;
let mode = 'account';
let showcase = [];
let poolConfig = null;
let selectedFame = 'standard';
let selectedDecades = [];
let state = null;
const friendsState = {
  loaded: false,
  loading: false,
  items: [],
  query: '',
  error: '',
  invitedByRoom: new Map()
};
let code = '';
let page = '';
let viewKey = '';
let captionSig = '';
const ROLE_NAMES = {
  GK: '门将',
  CB: '中后卫',
  LB: '左后卫',
  RB: '右后卫',
  DM: '后腰',
  AM: '前腰',
  LM: '左中场',
  RM: '右中场',
  LW: '左边锋',
  RW: '右边锋',
  ST: '中锋'
};

let lastRoundKey = '';
let lastRevealSfxKey = '';
let lastDoneSfxKey = '';
let lastTickKey = '';
let lastLogRoundKey = '';
let lastLogLen = 0;
let lastClueSig = '';
let announcedClueKey = '';
let prevScores = [0, 0];
let prevReadyFlags = [false, false];
let prevPlayerCount = 0;
let roomStream = null;
let sseConnected = false;
let lastFallbackPoll = 0;
let pendingRoomCode = (() => {
  try {
    if (embedded) return '';
    const raw = new URLSearchParams(location.search).get('room') || '';
    const cleaned = raw.trim().toUpperCase();
    return /^[A-F0-9]{6}$/.test(cleaned) ? cleaned : '';
  } catch {
    return '';
  }
})();
let gen = 0;
let acknowledgeGuess;
let pending = 0;
let clockAnchor = null;
let typingTimer = null;

function clearRoomQuery() {
  try {
    if (!embedded && location.search.includes('room=')) {
      history.replaceState(null, '', location.pathname);
    }
  } catch {}
}

async function copyTextWithFeedback(text, btn, doneLabel, fallbackLabel) {
  const original = btn?.dataset.origLabel || btn?.textContent || '';
  if (btn && !btn.dataset.origLabel) btn.dataset.origLabel = original;
  try {
    await navigator.clipboard.writeText(text);
    sfx.tap();
    if (btn) {
      btn.textContent = doneLabel;
      btn.classList.add('is-copied');
      cancel(btn._copyTimer);
      btn._copyTimer = later(() => {
        btn.textContent = btn.dataset.origLabel || original;
        btn.classList.remove('is-copied');
      }, 2000);
    }
  } catch {
    out.textContent = fallbackLabel;
  }
}

function syncThemeButton() {
  const btn = $('#theme-toggle');
  if (!btn) return;
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  btn.textContent = isLight ? '夜间' : '日间';
  btn.setAttribute('aria-label', isLight ? '切换到夜间主题' : '切换到日间主题');
  const meta = root.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isLight ? '#EEF3F8' : '#0B0F17');
}

const themeBtn = $('#theme-toggle');
if (themeBtn) {
  syncThemeButton();
  themeBtn.onclick = () => {
    const next =
      document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('ctTheme', next);
    } catch {}
    syncThemeButton();
    sfx.tap();
  };
}

function syncSoundButton() {
  const btn = $('#sound-toggle');
  if (!btn) return;
  const muted = sfx.isMuted();
  btn.textContent = muted ? '静音' : '音效';
  btn.classList.toggle('is-muted', muted);
  btn.setAttribute('aria-pressed', String(!muted));
  btn.setAttribute('aria-label', muted ? '开启游戏音效' : '关闭游戏音效');
}

const soundBtn = $('#sound-toggle');
if (soundBtn) {
  syncSoundButton();
  soundBtn.onclick = () => {
    sfx.toggle();
    syncSoundButton();
  };
}

const unlockAudioOnce = () => {
  sfx.unlock();
};
window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true, signal });
window.addEventListener('keydown', unlockAudioOnce, { once: true, passive: true, signal });

async function api(action, extra = {}) {
  const res = await fetch(base+'api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      action,
      session,
      code,
      game: state?.game,
      round: state?.round,
      ...extra
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)])
  });
  const data = await res.json();
  signal.throwIfAborted();
  if (!res.ok) {
    const errObj = Error(data.error || '请求失败');
    errObj.status = res.status;
    throw errObj;
  }
  return data;
}

function showError(e) {
  out.textContent = e?.message || '操作失败';
}

function closeRoomStream() {
  if (roomStream) {
    try {
      roomStream.close();
    } catch {}
    roomStream = null;
  }
  sseConnected = false;
}

function openRoomStream(roomCode) {
  closeRoomStream();
  if (signal.aborted || !roomCode || !session || typeof EventSource === 'undefined') return;
  const g = gen;
  const streamUrl =
    base+'events?code=' +
    encodeURIComponent(roomCode) +
    '&session=' +
    encodeURIComponent(session);
  const es = new EventSource(streamUrl);
  roomStream = es;

  es.onopen = () => {
    if (roomStream !== es || g !== gen) return;
    sseConnected = true;
    if (out.dataset.network) {
      out.textContent = '';
      delete out.dataset.network;
    }
  };

  es.addEventListener('state', (ev) => {
    if (roomStream !== es || g !== gen || page !== 'room') return;
    sseConnected = true;
    if (out.dataset.network) {
      out.textContent = '';
      delete out.dataset.network;
    }
    try {
      const snap = JSON.parse(ev.data);
      renderRoom(snap);
    } catch {}
  });

  es.addEventListener('closed', (ev) => {
    if (roomStream !== es || g !== gen) return;
    closeRoomStream();
    let msg = '房间已过期';
    try {
      const reason = JSON.parse(ev.data);
      if (reason.left) return showLobby();
      msg = reason.error || msg;
    } catch {}
    showLobby();
    showError({ message: msg });
  });

  es.addEventListener('auth', (ev) => {
    if (roomStream !== es || g !== gen) return;
    closeRoomStream();
    let msg = '请重新登录';
    try {
      msg = JSON.parse(ev.data)?.error || msg;
    } catch {}
    showLogin();
    showError({ message: msg });
  });

  es.onerror = () => {
    if (roomStream !== es || g !== gen) return;
    sseConnected = false;
  };
}

window.addEventListener('pagehide', closeRoomStream, {signal});

function clearTypingTimer() {
  if (typingTimer) {
    cancel(typingTimer);
    typingTimer = null;
  }
}

function flashKickoff(text) {
  if (!kickoffBanner) return;
  kickoffBanner.classList.remove('is-show');
  kickoffBanner.textContent = text;
  void kickoffBanner.offsetWidth;
  kickoffBanner.classList.add('is-show');
}

function bind(selector, fn, isForm = false) {
  const el = $(selector);
  if (!el) return;
  el[isForm ? 'onsubmit' : 'onclick'] = async (e) => {
    e.preventDefault();
    out.textContent = '';
    delete out.dataset.network;
    try {
      await fn();
    } catch (errObj) {
      showError(errObj);
    }
  };
}

/**
 * Render an authentic YFFM1 Shield Player Card (1:1 port of versus/public/player-card-shield.js).
 */
function renderShieldCard(card, { size = 'reveal', idAttr = '' } = {}) {
  const grade = String(card.grade || 'B').toUpperCase();
  const theme = { S: 's', X: 's', A: 'a', B: 'b', C: 'c' }[grade] || 'b';
  const chinaSeries = card.cardSeries === 'china' && (theme === 'b' || theme === 'c');
  const palettes = {
    s: ['#edda9b', '#192345', '#122c81', '#b88a3e'],
    a: ['#d8fff3', '#15352f', '#0c625b', '#5d9c92'],
    b: ['#f0d0b8', '#3c2937', '#513650', '#996a56'],
    c: ['#d0d9b8', '#2c3b2d', '#354f3e', '#748069']
  };
  const [accent, ink, mid, metal] = chinaSeries
    ? theme === 'b'
      ? ['#ffe4bf', '#451c1e', '#8a342d', '#be8060']
      : ['#f4d7c6', '#48252b', '#6f3437', '#a37269']
    : palettes[theme];

  const hasPortrait = !!card.portrait;
  const crop = card.profile;
  const cropStyle = crop
    ? `--profile-x:${crop.x}%;--profile-y:${crop.y}%;--profile-width:${crop.width}%`
    : '--profile-x:50%;--profile-y:52%;--profile-width:190%';

  const nameText = String(card.name || '');
  const charCount = Array.from(nameText).length;
  const nameSize = charCount <= 3 ? 8.08 : charCount <= 5 ? 6.7 : Math.max(4.2, 39 / charCount);
  const english = String(card.sourceName || '');
  const englishSize = Math.min(3.28, english.length > 28 ? 86 / english.length : 3.28);
  const nameFont = (nameSize * 5.2).toFixed(2);
  const englishFont = (englishSize * 5.2).toFixed(2);
  const loading = size === 'wall' ? 'lazy' : 'eager';

  const identity = (kind, url, text) => {
    if (!url && !text) return '';
    const shortText = Array.from(String(text || '')).slice(0, 2).join('');
    return `<span class="shield-card-${kind}${url ? '' : ' is-missing'}" title="${esc(text || '')}"><span class="shield-identity-fallback" aria-hidden="true">${esc(shortText)}</span>${
      url ? `<img data-card-identity-image src="${esc(media(url))}" alt="${esc(text || '')}" loading="${loading}" decoding="async" draggable="false" />` : ''
    }</span>`;
  };

  const overallText = card.overall != null ? String(card.overall) : '—';
  const informationSvg = `<svg class="shield-card-information" viewBox="0 0 520 700" aria-hidden="true">
    <text x="58" y="147" fill="${accent}" font-family="Arial,sans-serif" font-size="78" font-weight="800" letter-spacing="-4">${esc(overallText)}</text>
    <text class="shield-card-role" x="96" y="181" text-anchor="middle" fill="${accent}" font-family="Arial,sans-serif" font-size="24" font-weight="700" letter-spacing="2">${esc(card.role || '')}</text>
    <path d="M62 194H131" stroke="${accent}" stroke-width=".8" opacity=".7"/>
    <g transform="translate(75 575)">
      <path d="M0 0H48V40L24 52 0 40Z" fill="${mid}" stroke="${metal}" stroke-width="1.3"/>
      <path d="M5 5H43V37L24 44 5 37Z" fill="none" stroke="${accent}" stroke-width=".6"/>
      <text x="24" y="34" text-anchor="middle" fill="${accent}" font-family="Georgia,serif" font-size="32" font-weight="700">${esc(grade)}</text>
    </g>
    <text class="shield-nameplate" x="260" y="605" text-anchor="middle" fill="${ink}" font-family="Microsoft YaHei,sans-serif" font-size="${nameFont}" font-weight="700">${esc(nameText)}</text>
    <text x="260" y="633" text-anchor="middle" fill="${ink}" opacity=".77" font-family="Arial,sans-serif" font-size="${englishFont}">${esc(english)}</text>
    <path d="M235 652H285M247 657H273" stroke="${ink}" stroke-width=".65" opacity=".45"/>
  </svg>`;

  const portraitHtml = hasPortrait
    ? `<span class="shield-card-portrait"><img class="s4-player-card-profile" src="${esc(card.portraitUrl || base + 'art/' + encodeURIComponent(card.id))}" ${card.legacyPortrait ? `data-backup="${base}art/${encodeURIComponent(card.id)}" data-crop="${esc(JSON.stringify(card.legacyProfile))}"` : ''} alt="${size === 'reveal' ? esc(nameText) : ''}" loading="${loading}" decoding="async" draggable="false" /></span>`
    : '';

  return `
    <div ${idAttr ? `id="${idAttr}"` : ''} class="yffm-shield-card grade-${theme} size-${size}${hasPortrait ? ' has-player-profile' : ''}" style="${cropStyle}">
      <span class="shield-card-surface"${chinaSeries ? ' data-card-series="china"' : ''}>
        <img class="shield-card-layer shield-card-background" src="${base}frame/${theme}-background" alt="" aria-hidden="true" loading="${loading}" decoding="async" />
        <span class="shield-card-emblem" aria-hidden="true">${esc(grade)}</span>
        <img class="shield-card-layer shield-card-plate" src="${base}frame/${theme}-plate" alt="" aria-hidden="true" loading="${loading}" decoding="async" />
        ${informationSvg}
        ${identity('flag', card.flag, card.nationality)}
        ${identity('club', card.clubBadge, card.club)}
        <img class="shield-card-layer shield-card-rim" src="${base}frame/${theme}-frame" alt="" aria-hidden="true" loading="${loading}" decoding="async" />
        ${portraitHtml}
        <span class="shield-card-sheen" aria-hidden="true"></span>
      </span>
    </div>
  `;
}

function wireShieldFallbacks(root) {
  root.querySelectorAll('.yffm-shield-card .s4-player-card-profile').forEach((img) => {
    img.onerror = () => {
      const cardEl = img.closest('.yffm-shield-card');
      if (img.dataset.backup) {
        const crop = JSON.parse(img.dataset.crop) || {x:50,y:52,width:190};
        for (const key of ['x','y','width']) img.style.setProperty('--profile-'+key, crop[key]+'%');
        img.src = img.dataset.backup;
        delete img.dataset.backup;
        return;
      }
      if (cardEl) cardEl.classList.remove('has-player-profile');
      img.closest('.shield-card-portrait')?.remove();
    };
  });
  root.querySelectorAll('.yffm-shield-card [data-card-identity-image]').forEach((img) => {
    img.onerror = () => {
      img.parentElement?.classList.add('is-missing');
      img.remove();
    };
  });
}

function mountCardWall() {
  if (!backdrop) return;
  if (backdrop.dataset.mounted === '1') {
    backdrop.hidden = false;
    return;
  }
  const pool = showcase.length
    ? showcase
    : [
        { id: 'placeholder-s', name: 'YFFM', grade: 'S', role: 'ST', portrait: false },
        { id: 'placeholder-a', name: 'YFFM', grade: 'A', role: 'CM', portrait: false },
        { id: 'placeholder-b', name: 'YFFM', grade: 'B', role: 'CB', portrait: false }
      ];

  const buildRow = (offset, cls) => {
    const items = [];
    for (let i = 0; i < 16; i++) {
      items.push(pool[(offset + i) % pool.length]);
    }
    const html = items.map((c) => renderShieldCard(c, { size: 'wall' })).join('');
    return `<div class="marquee-row ${cls}"><div class="marquee-track">${html}${html}</div></div>`;
  };

  backdrop.innerHTML = `
    <div class="marquee-stage">
      ${buildRow(0, '')}
      ${buildRow(8, 'is-reverse')}
      ${buildRow(16, 'is-slow')}
    </div>
    <div class="entry-vignette"></div>
  `;
  wireShieldFallbacks(backdrop);
  backdrop.dataset.mounted = '1';
  backdrop.hidden = false;
}

function setHeader(nextPage, chapter, title, desc = '', roomPhase = '') {
  page = nextPage;
  body.classList.remove('page-login', 'page-lobby', 'page-room', 'page-error', 'phase-waiting', 'phase-play', 'phase-reveal', 'phase-done');
  body.classList.add('page-' + nextPage);
  if (roomPhase) body.classList.add('phase-' + roomPhase);
  if (roomPhase !== 'play') body.classList.remove('is-urgent-arena');

  $('#chapter').textContent = chapter;
  $('#title').textContent = title;
  $('#desc').textContent = desc;
  const inRoom = nextPage === 'room';
  $('#match').hidden = !inRoom || ['waiting', 'done'].includes(roomPhase);
  if (backdrop) backdrop.hidden = nextPage !== 'login';
  if (arenaBackdrop) arenaBackdrop.hidden = !['lobby', 'room'].includes(nextPage);

  if (!inRoom) {
    closeRoomStream();
    state = null;
    clockAnchor = null;
    captionSig = '';
    lastRoundKey = '';
    lastRevealSfxKey = '';
    lastDoneSfxKey = '';
    lastTickKey = '';
    lastLogRoundKey = '';
    lastLogLen = 0;
    lastClueSig = '';
    announcedClueKey = '';
    prevScores = [0, 0];
    prevReadyFlags = [false, false];
    prevPlayerCount = 0;
    clearTypingTimer();
    $('#clue').hidden = true;
    $('#caption').innerHTML = '';
    $('#route').innerHTML = '';
    const tc = $('#timed-clues');
    if (tc) tc.innerHTML = '';
  }
}

function stageLabel(step) {
  if (step.id === 'cast') return '卡斯蒂亚';
  if (step.type === 'reserve') {
    return step.level === 'C' || step.name.includes('C 队') ? 'C 队' : 'B 队';
  }
  return { youth: '青训', loan: '租借', first: '一队' }[step.type] || '一队';
}

function fullStageLabel(step) {
  return stageLabel(step) + (step.loan && step.type !== 'loan' ? '·租借' : '');
}

function stageClass(step) {
  return 'stage-' + (['youth', 'reserve', 'loan', 'first'].includes(step.type) ? step.type : 'first');
}

function showLogin() {
  if (embedded) {
    closeRoomStream();
    setHeader('error', '', '连接已过期');
    panel.innerHTML='<button class="primary" id="retry">重新连接</button>';
    bind('#retry', reconnect);
    return;
  }
  gen++;
  code = '';
  session = '';
  viewKey = '';
  if (!embedded) window.scrollTo?.({ top: 0, behavior: 'instant' });
  friendsState.loaded = false;
  friendsState.loading = false;
  friendsState.items = [];
  friendsState.query = '';
  friendsState.error = '';
  friendsState.invitedByRoom.clear();
  delete ss.ctSession;
  delete ss.ctRoom;
  setHeader('login', '', '猜球员');
  mountCardWall();

  panel.innerHTML = `
    <div class="entry-portal">
      <div class="entry-logo">
        <span class="entry-logo-mark"><img src="./logo" alt="YFFM1" width="54" height="54" /></span>
        <h1>猜球员</h1>
        ${
          pendingRoomCode
            ? `<span class="invite-arrival-pill">受邀加入房间 · ${esc(pendingRoomCode)}</span>`
            : ''
        }
      </div>
      <form id="login">
        <div class="field">
          <label for="nick">账号</label>
          <input required id="nick" aria-label="账号" placeholder="请输入 YFFM 账号" autocomplete="username" />
        </div>
        <div class="field">
          <label for="pw">密码</label>
          <input required type="password" id="pw" aria-label="密码" placeholder="请输入密码" autocomplete="current-password" />
        </div>
        <button class="primary" id="enter" type="submit">登录</button>
      </form>
    </div>
  `;

  bind(
    '#login',
    async () => {
      user = await api('login', {
        name: $('#nick').value,
        password: $('#pw')?.value
      });
      session = ss.ctSession = user.session;
      if (pendingRoomCode) {
        const target = pendingRoomCode;
        try {
          const snap = await api('join', { code: target });
          pendingRoomCode = '';
          clearRoomQuery();
          enterRoom(snap);
          return;
        } catch (errObj) {
          showLobby();
          showError(errObj);
          return;
        }
      }
      showLobby();
    },
    true
  );
}

function showLobby() {
  gen++;
  code = '';
  viewKey = '';
  delete ss.ctRoom;
  if (!embedded) window.scrollTo?.({ top: 0, behavior: 'instant' });
  setHeader('lobby', '', '你好，' + user.name);

  const showClub = user.clubName && user.clubName !== user.name;
  const prefill = pendingRoomCode || '';
  const famePresets = poolConfig?.famePresets || [
    { id: 'easy', label: '简单', sub: '国民超巨', tiers: ['T1'] },
    { id: 'standard', label: '标准', sub: '热门球星', tiers: ['T1', 'T2'] },
    { id: 'hard', label: '困难', sub: '资深球迷', tiers: ['T1', 'T2', 'T3'] },
    { id: 'all', label: '全库', sub: '559全池', tiers: ['T1', 'T2', 'T3', 'T4'] }
  ];
  const decades = poolConfig?.decades || [
    { id: 'pre60', label: '60前' },
    { id: '60s', label: '60后' },
    { id: '70s', label: '70后' },
    { id: '80s', label: '80后' },
    { id: '90s', label: '90后' },
    { id: '00s', label: '00后' }
  ];
  const minSize = poolConfig?.minSize || 5;

  const calcPoolCount = (fameId, decIds) => {
    const matrix = poolConfig?.matrix;
    const preset = famePresets.find((p) => p.id === fameId) || famePresets[1];
    if (!matrix || !preset) return questions || 559;
    const activeDecades = decIds.length ? decIds : decades.map((d) => d.id);
    let total = 0;
    for (const tier of preset.tiers) {
      for (const dec of activeDecades) {
        total += matrix[tier]?.[dec] || 0;
      }
    }
    return total;
  };

  const renderPoolPicker = () => {
    const fameHtml = famePresets
      .map(
        (p) =>
          `<button type="button" class="pool-pill${selectedFame === p.id ? ' is-active' : ''}" data-fame="${esc(p.id)}" title="${esc(p.sub)}">${esc(p.label)}</button>`
      )
      .join('');
    const allDec = selectedDecades.length === 0;
    const decHtml =
      `<button type="button" class="pool-pill${allDec ? ' is-active' : ''}" data-decade="all">全年代</button>` +
      decades
        .map(
          (d) =>
            `<button type="button" class="pool-pill${selectedDecades.includes(d.id) ? ' is-active' : ''}" data-decade="${esc(d.id)}">${esc(d.label)}</button>`
        )
        .join('');
    return `
      <div class="pool-picker" id="pool-picker">
        <div class="pool-group">
          <span class="pool-group-label">知名度</span>
          <div class="pool-pills is-fame" role="group" aria-label="知名度难度">${fameHtml}</div>
        </div>
        <div class="pool-group">
          <span class="pool-group-label">出生年代</span>
          <div class="pool-pills is-decades" role="group" aria-label="球员出生年代">${decHtml}</div>
        </div>
      </div>
    `;
  };

  const initialCount = calcPoolCount(selectedFame, selectedDecades);

  panel.innerHTML = `
    <div class="lobby-hub">
      ${activity ? '<section class="activity-daily"><b>限时活动 · 每日奖励</b><div id="mini-daily">'+esc(dailyText(user.daily))+'</div><small>每日前 10 胜各得 500 金币和私有池随机礼包，前 10 负各得 500 金币。平局只计战绩，北京时间零点重置。</small></section>' : ''}
      <div class="lobby-profile-bar">
        <div class="lobby-identity">
          ${renderPlayerAvatar(user, true, false)}
          <div class="lobby-identity-text">
            <div class="lobby-name-line">
              <strong class="lobby-manager-name">${esc(user.name)}</strong>
              <span class="me-badge">经理</span>
            </div>
            ${showClub ? `<span class="lobby-club-name">${esc(user.clubName)}</span>` : ''}
          </div>
        </div>
        <div class="lobby-bar-right">
          <div class="format-chips" aria-label="对战规格">
            <span>1V1</span>
            <span>5 轮</span>
            <span>80s</span>
          </div>
          ${embedded ? '' : '<button id="switch" class="quiet" type="button">切换账号</button>'}
        </div>
      </div>

      <div class="lobby-grid">
        <section class="lobby-card is-create">
          <div class="lobby-card-top">
            <span class="lobby-icon is-emerald" aria-hidden="true">VS</span>
            <div class="lobby-card-title">
              <h2>创建对战房间</h2>
            </div>
            <span id="pool-count-pill" class="pool-count-pill yffm-num${initialCount < minSize ? ' is-low' : ''}">${initialCount} 题</span>
          </div>
          ${renderPoolPicker()}
          <button class="primary lobby-cta" id="create" type="button"${initialCount < minSize ? ' disabled' : ''}>创建房间</button>
        </section>

        <section class="lobby-card is-join">
          <div class="lobby-card-top">
            <span class="lobby-icon is-cyan" aria-hidden="true">#</span>
            <div class="lobby-card-title">
              <h2>加入好友房间</h2>
            </div>
          </div>
          <form id="join">
            <div class="field">
              <label for="invite">6 位邀请码</label>
              <input required id="invite" class="invite-input${prefill.length === 6 ? ' is-complete' : ''}" value="${esc(prefill)}" placeholder="A03F2B" pattern="[a-fA-F0-9]{6}" maxlength="6" autocomplete="off" spellcheck="false" />
            </div>
            <button class="btn lobby-cta" type="submit">加入房间</button>
          </form>
        </section>
      </div>
    </div>
  `;

  wireAvatarFallbacks(panel);

  const syncPoolUi = () => {
    const count = calcPoolCount(selectedFame, selectedDecades);
    const pill = $('#pool-count-pill');
    if (pill) {
      pill.textContent = count < minSize ? `${count} 题 · 需≥${minSize}` : `${count} 题`;
      pill.classList.toggle('is-low', count < minSize);
    }
    const createBtn = $('#create');
    if (createBtn) createBtn.disabled = count < minSize;
    panel.querySelectorAll('[data-fame]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.fame === selectedFame);
    });
    const allDec = selectedDecades.length === 0;
    panel.querySelectorAll('[data-decade]').forEach((btn) => {
      const dec = btn.dataset.decade;
      btn.classList.toggle('is-active', dec === 'all' ? allDec : selectedDecades.includes(dec));
    });
  };

  panel.querySelectorAll('[data-fame]').forEach((btn) => {
    btn.onclick = () => {
      selectedFame = btn.dataset.fame;
      syncPoolUi();
      sfx.tap();
    };
  });

  panel.querySelectorAll('[data-decade]').forEach((btn) => {
    btn.onclick = () => {
      const dec = btn.dataset.decade;
      if (dec === 'all') {
        selectedDecades = [];
      } else {
        const set = new Set(selectedDecades);
        if (set.has(dec)) set.delete(dec);
        else set.add(dec);
        if (set.size === 0 || set.size === decades.length) {
          selectedDecades = [];
        } else {
          selectedDecades = decades.map((d) => d.id).filter((id) => set.has(id));
        }
      }
      syncPoolUi();
      sfx.tap();
    };
  });

  const inviteEl = $('#invite');
  if (inviteEl) {
    inviteEl.oninput = () => {
      const clean = inviteEl.value.toUpperCase().replace(/[^A-F0-9]/g, '').slice(0, 6);
      if (inviteEl.value !== clean) inviteEl.value = clean;
      inviteEl.classList.toggle('is-complete', clean.length === 6);
    };
  }

  bind('#switch', () => {
    pendingRoomCode = '';
    clearRoomQuery();
    showLogin();
  });
  bind('#create', async () => {
    pendingRoomCode = '';
    clearRoomQuery();
    const snap = await api('create', {
      pool: { fame: selectedFame, decades: selectedDecades }
    });
    enterRoom(snap);
  });
  bind(
    '#join',
    async () => {
      const inviteCode = $('#invite').value.trim().toUpperCase();
      const snap = await api('join', { code: inviteCode });
      pendingRoomCode = '';
      clearRoomQuery();
      enterRoom(snap);
    },
    true
  );
}

function enterRoom(snap) {
  state = null;
  gen++;
  ss.ctRoom = code = snap.code;
  if (!embedded) window.scrollTo?.({ top: 0, behavior: 'instant' });
  viewKey = '';
  captionSig = '';
  lastRoundKey = '';
  lastRevealSfxKey = snap.phase === 'reveal' ? `${snap.game}-${snap.round}` : '';
  lastDoneSfxKey = snap.phase === 'done' ? String(snap.game) : '';
  lastTickKey = '';
  lastLogRoundKey = `${snap.game}-${snap.round}`;
  lastLogLen = (snap.log || []).length;
  lastClueSig = '';
  announcedClueKey = '';
  prevScores = snap.players.map((p) => p.score || 0);
  prevReadyFlags = snap.players.map((p) => !!p.ready);
  prevPlayerCount = snap.players.length;
  renderRoom(snap);
  openRoomStream(snap.code);
}

function send(action, extra = {}) {
  const g = gen;
  const payload = {
    round: state?.round,
    game: state?.game,
    ...extra
  };
  pending++;
  const task = (async () => {
    if (g !== gen) return;
    const snap = await api(action, payload);
    if (g === gen) {
      renderRoom(snap);
      if (out.dataset.network) {
        out.textContent = '';
        delete out.dataset.network;
      }
    }
    return snap;
  })();
  return task.finally(() => {
    pending--;
  });
}

function formatClock(phase, ms) {
  if (phase === 'play') {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    return {
      text: sec + 's',
      cls: sec <= 10 ? 'is-urgent' : '',
      pct: Math.max(0, Math.min(100, (ms / 80000) * 100)),
      urgent: sec <= 10 && sec > 0
    };
  }
  if (phase === 'reveal') {
    const sec = Math.max(0, ms / 1000);
    return {
      text: sec.toFixed(1) + 's',
      cls: 'is-reveal',
      pct: Math.max(0, Math.min(100, (ms / 6000) * 100)),
      urgent: false
    };
  }
  if (phase === 'done') {
    return { text: '完赛', cls: 'is-idle', pct: 100, urgent: false };
  }
  return { text: '待开球', cls: 'is-idle', pct: 100, urgent: false };
}

function renderPlayerAvatar(p, isMe, scored) {
  const monogram = Array.from(String(p.clubName || p.name || 'FC')).slice(0, 2).join('');
  const ringCls = (p.typing ? ' is-typing-ring' : '') + (scored ? ' is-scored' : '');
  const inner = p.badge
    ? `<img data-avatar-img src="${esc(media(p.badge))}" alt="${esc(p.clubName || p.name)}" />`
    : `<span class="avatar-monogram" aria-hidden="true">${esc(monogram)}</span>`;
  return `<div class="avatar-crest${ringCls}" data-monogram="${esc(monogram)}">${inner}</div>`;
}

function renderRoundPips(s) {
  const pips = [];
  for (let r = 1; r <= 5; r++) {
    const h = (s.history || [])[r - 1];
    let cls = '';
    if (h) {
      const winner = (h.log || []).find((e) => e.ok)?.i;
      if (winner === s.me) cls = ' is-me-win';
      else if (winner === 1 - s.me) cls = ' is-opp-win';
      else cls = ' is-draw';
    } else if (s.phase === 'play' && s.round === r) {
      cls = ' is-current';
    }
    pips.push(`<span class="round-pip${cls}" title="第 ${r} 轮"></span>`);
  }
  return `<div class="round-pips" aria-label="五轮进度">${pips.join('')}</div>`;
}

function renderScoreboard(s, scoredFlags) {
  const clock = formatClock(s.phase, s.remaining);
  const renderSlot = (p, idx) => {
    const side = idx === 1 ? ' is-right' : '';
    if (!p) {
      return `<div class="player-slot is-empty${side}"><span>等待好友加入</span></div>`;
    }
    const isMe = idx === s.me;
    const justScored = !!scoredFlags[idx];
    let statusHtml = '';
    if (p.typing) {
      statusHtml =
        '<span class="player-state is-typing">打字中…<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></span>';
    } else if (['waiting', 'done'].includes(s.phase)) {
      statusHtml = p.ready
        ? '<span class="player-state is-ready">已准备</span>'
        : '<span class="player-state">未准备</span>';
    } else if (s.phase === 'reveal') {
      const won = (s.log || []).some((e) => e.ok && e.i === idx);
      const passed = (s.log || []).some((e) => e.pass && e.i === idx);
      if (won) statusHtml = '<span class="player-state is-ready">本轮猜中 ✓</span>';
      else if (passed) statusHtml = '<span class="player-state is-locked">已跳过</span>';
    } else if (p.locked) {
      statusHtml = '<span class="player-state is-locked">已跳过</span>';
    }

    const showClub = p.clubName && p.clubName !== p.name;

    return `
      <div class="player-slot${side}${isMe ? ' is-me' : ''}">
        <div class="player-ident">
          ${renderPlayerAvatar(p, isMe, justScored)}
          <div class="player-info">
            <div class="player-name-row">
              <span class="player-name">${esc(p.name)}</span>
              ${isMe ? '<span class="me-badge">你</span>' : ''}
            </div>
            ${showClub ? `<span class="player-club">${esc(p.clubName)}</span>` : ''}
            ${statusHtml}
          </div>
        </div>
        <div class="player-score-wrap">
          <div class="player-score${justScored ? ' score-pop' : ''}">${p.score}</div>
          ${justScored ? '<span class="score-float" aria-hidden="true">+1</span>' : ''}
        </div>
      </div>
    `;
  };

  return `
    <div class="scoreboard">
      <div class="scoreboard-main">
        ${renderSlot(s.players[0], 0)}
        <div class="clock-hub">
          <div class="hub-top">
            <span class="room-tag"><i aria-hidden="true"></i>${esc(s.code)}</span>
            <span class="vs-chip">VS</span>
          </div>
          <div id="live-clock" class="clock-value ${clock.cls}">${clock.text}</div>
          ${renderRoundPips(s)}
          ${s.pool?.label ? `<span class="hub-pool" title="题库 ${s.pool.count} 人">${esc(s.pool.label)}</span>` : ''}
        </div>
        ${renderSlot(s.players[1], 1)}
      </div>
      ${
        ['play', 'reveal'].includes(s.phase)
          ? `<div class="timer-track"><div id="live-bar" class="timer-fill ${clock.cls}" style="width:${clock.pct}%"></div></div>`
          : ''
      }
    </div>
  `;
}

function wireAvatarFallbacks(root) {
  root.querySelectorAll('[data-avatar-img]').forEach((img) => {
    img.onerror = () => {
      const box = img.closest('.avatar-crest');
      const span = document.createElement('span');
      span.className = 'avatar-monogram';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = box?.dataset.monogram || 'FC';
      img.replaceWith(span);
    };
  });
}

function renderSteps(steps) {
  const routeEl = $('#route');
  routeEl.classList.toggle('route-medium', steps.length >= 7 && steps.length <= 10);
  routeEl.classList.toggle('route-long', steps.length >= 11);

  routeEl.innerHTML = steps
    .map((v, i) => {
      const safeName = esc(v.name);
      const safeStage = esc(fullStageLabel(v));
      const badgeHtml = v.badge
        ? `<img src="${base}badge/${encodeURIComponent(v.badge)}" alt="${safeName}" loading="eager" />`
        : `<span class="crest-fallback">${safeName}</span>`;
      const arrow = i < steps.length - 1 ? '<span class="step-arrow" aria-hidden="true">›</span>' : '';
      return `
        <span class="step-node" style="--i:${i}">
          <span class="step" tabindex="0" aria-label="${safeName} · ${safeStage}">
            <span class="step-tip" role="tooltip">${safeName}</span>
            <sup>${i + 1}</sup>
            <span class="crest-tray">${badgeHtml}</span>
            <b class="${stageClass(v)}">${safeStage}</b>
          </span>
          ${arrow}
        </span>
      `;
    })
    .join('');

  routeEl.querySelectorAll('.step').forEach((stepEl) => {
    stepEl.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = stepEl.classList.contains('is-tip-open');
      routeEl.querySelectorAll('.step.is-tip-open').forEach((el) => el.classList.remove('is-tip-open'));
      if (!wasOpen) stepEl.classList.add('is-tip-open');
    };
  });

  routeEl.querySelectorAll('img').forEach((img) => {
    img.onerror = () => {
      const fallback = document.createElement('span');
      fallback.className = 'crest-fallback';
      fallback.textContent = img.alt || '球队';
      img.replaceWith(fallback);
    };
  });
}

root.addEventListener('click', () => {
  root.querySelectorAll('.step.is-tip-open').forEach((el) => el.classList.remove('is-tip-open'));
}, {signal});

function renderLogLines(s) {
  const logEl = $('#log');
  if (!logEl) return;
  if (!s.log.length) {
    const emptyHtml = '<div class="log-empty">等待出招</div>';
    if (logEl.dataset.value !== emptyHtml) {
      logEl.dataset.value = emptyHtml;
      logEl.innerHTML = emptyHtml;
    }
    return;
  }

  const lines = s.log
    .map((entry) => {
      const player = s.players[entry.i] || { name: '玩家' };
      const isMe = entry.i === s.me;
      const rowCls =
        (isMe ? ' is-me-row' : '') +
        (entry.ok ? ' is-ok' : entry.pass ? ' is-pass' : '');
      const mark = entry.ok ? '✓' : entry.pass ? '跳过' : '×';
      return `
        <div class="log-row${rowCls}">
          <span class="log-main">
            <span class="log-author${isMe ? ' is-me' : ''}">${esc(player.name)}${isMe ? '(你)' : ''}</span>
            <span class="log-text">${esc(entry.text)}</span>
          </span>
          <span class="log-mark">${mark}</span>
        </div>
      `;
    })
    .join('');

  if (logEl.dataset.value !== lines) {
    logEl.dataset.value = lines;
    logEl.innerHTML = lines;
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function renderHistoryItem(item, index, players, meIdx) {
  const entries = item.log || [];
  const winner = entries.find((e) => e.ok)?.i;
  const winnerPlayer = winner != null ? players[winner] : null;
  let outcomeHtml = '<span class="history-outcome is-draw">无人得分</span>';
  if (winner === meIdx) {
    outcomeHtml = '<span class="history-outcome is-me">你 +1</span>';
  } else if (winner != null) {
    outcomeHtml = `<span class="history-outcome is-opp">${esc(winnerPlayer?.name || '对手')} +1</span>`;
  }

  const card = item.card || null;
  const grade = String(card?.grade || '').toUpperCase();
  const gradeTheme = { S: 's', X: 's', A: 'a', B: 'b', C: 'c' }[grade] || 'b';
  const gradeTag = grade ? `<span class="history-grade grade-${gradeTheme}">${esc(grade)}</span>` : '';
  const metaBits = [card?.role, card?.overall != null ? String(card.overall) : ''].filter(Boolean).join(' · ');

  const chips = entries.length
    ? entries
        .map((e) => {
          const pName = players[e.i]?.name || '玩家';
          return `<span class="history-chip${e.ok ? ' is-ok' : ''}">${esc(pName)}：${esc(e.text)}${e.ok ? ' ✓' : ''}</span>`;
        })
        .join('')
    : '<span class="history-chip">双方均未提交</span>';

  const cardPreview = card
    ? `<div class="history-card-slot">${renderShieldCard(card, { size: 'recap' })}</div>`
    : '';

  return `
    <li class="history-item">
      <details>
        <summary>
          <span class="history-left">
            <span class="history-num">${String(index + 1).padStart(2, '0')}</span>
            ${gradeTag}
            <span class="history-title-wrap">
              <span class="history-name">${esc(item.name)}</span>
              ${metaBits ? `<span class="history-meta yffm-num">${esc(metaBits)}</span>` : ''}
            </span>
          </span>
          <span class="history-right">
            ${outcomeHtml}
            <span class="history-chevron" aria-hidden="true">▾</span>
          </span>
        </summary>
        <div class="history-detail${card ? ' has-card' : ''}">
          ${cardPreview}
          <div class="history-detail-log">
            <div class="history-chips">${chips}</div>
          </div>
        </div>
      </details>
    </li>
  `;
}

function renderDonePlayer(p, idx, s, isWinner) {
  if (!p) return '<div class="podium-player is-empty"></div>';
  const isMe = idx === s.me;
  const showClub = p.clubName && p.clubName !== p.name;
  const monogram = Array.from(String(p.clubName || p.name || 'FC')).slice(0, 2).join('');
  const crestInner = p.badge
    ? `<img data-avatar-img src="${esc(media(p.badge))}" alt="${esc(p.clubName || p.name)}" />`
    : `<span class="avatar-monogram" aria-hidden="true">${esc(monogram)}</span>`;

  return `
    <div class="podium-player${idx === 1 ? ' is-away' : ' is-home'}${isMe ? ' is-me' : ''}${isWinner ? ' is-winner' : ''}">
      <div class="podium-avatar-wrap">
        ${isWinner ? '<span class="winner-tag">胜者</span>' : ''}
        <div class="podium-crest avatar-crest" data-monogram="${esc(monogram)}">${crestInner}</div>
      </div>
      <div class="podium-meta">
        <div class="podium-name-row">
          <strong class="podium-name">${esc(p.name)}</strong>
          ${isMe ? '<span class="me-badge">你</span>' : ''}
        </div>
        ${showClub ? `<span class="podium-club">${esc(p.clubName)}</span>` : ''}
        ${p.ready ? '<span class="podium-ready-pill">已准备再战 ✓</span>' : ''}
      </div>
    </div>
  `;
}

function renderDoneStage(s, me, opp) {
  const p0 = s.players[0];
  const p1 = s.players[1];
  const myScore = me?.score || 0;
  const oppScore = opp ? opp.score : 0;
  const diff = myScore - oppScore;
  const resultText = diff > 0 ? '胜利' : diff < 0 ? '惜败' : '平局';
  const resultCls = diff > 0 ? 'result-win' : diff < 0 ? 'result-loss' : 'result-draw';
  const p0Wins = p0 && p1 && p0.score > p1.score;
  const p1Wins = p0 && p1 && p1.score > p0.score;
  const historyHtml = (s.history || [])
    .map((item, idx) => renderHistoryItem(item, idx, s.players, s.me))
    .join('');

  return `
    <div class="done-stage">
      ${s.reward?'<section class="activity-daily"><b>'+esc(rewardText(s.reward))+'</b><div id="mini-daily">'+esc(dailyText(s.daily))+'</div></section>':''}
      <div class="done-podium ${resultCls}">
        <div class="done-top-bar">
          <div class="done-top-left">
            <span class="ft-badge">FT · 终场战报</span>
            ${s.pool?.label ? `<span class="pool-chip">${esc(s.pool.label)} · ${s.pool.count}题</span>` : ''}
          </div>
          ${renderRoundPips(s)}
          <span class="done-result-pill ${resultCls}">${resultText}</span>
        </div>

        <div class="podium-grid">
          ${renderDonePlayer(p0, 0, s, p0Wins)}
          <div class="podium-score-hub">
            <div class="podium-score yffm-num">
              <span class="${p0Wins ? 'is-win-num' : ''}">${p0?.score ?? 0}</span>
              <em aria-hidden="true">:</em>
              <span class="${p1Wins ? 'is-win-num' : ''}">${p1?.score ?? 0}</span>
            </div>
            <span class="podium-sub">五轮总分</span>
          </div>
          ${renderDonePlayer(p1, 1, s, p1Wins)}
        </div>

        <div class="done-actions">
          <button class="primary waiting-ready-btn" id="ready" type="button">${me.ready ? '已准备 · 等待对手' : '再来一局'}</button>
          <button id="copy" class="secondary" type="button">复制邀请码</button>
          <button id="copy-link" class="quiet" type="button">复制邀请链接</button>
          <button class="quiet" id="back" type="button">返回大厅</button>
        </div>
      </div>

      <div class="done-recap">
        <div class="panel-section-title"><span>五题复盘</span></div>
        <ol class="history-list">${historyHtml}</ol>
      </div>
    </div>
  `;
}

function renderWaitingSeat(p, idx, s, justJoined) {
  const roleLabel = idx === 0 ? '房主' : '客队';
  const sideCls = idx === 1 ? ' is-away' : ' is-home';

  if (!p) {
    return `
      <div class="faceoff-seat is-empty${sideCls}">
        <div class="seat-top">
          <span class="seat-side-tag">${roleLabel}</span>
        </div>
        <div class="radar-crest" aria-hidden="true">
          <span class="radar-ring"></span>
          <span class="radar-ring is-delayed"></span>
          <span class="radar-shield">?</span>
        </div>
        <div class="seat-meta">
          <span class="seat-waiting-name">虚位以待</span>
        </div>
        <span class="seat-pill is-waiting">等待对手入场</span>
      </div>
    `;
  }

  const isMe = idx === s.me;
  const showClub = p.clubName && p.clubName !== p.name;
  const monogram = Array.from(String(p.clubName || p.name || 'FC')).slice(0, 2).join('');
  const crestInner = p.badge
    ? `<img data-avatar-img src="${esc(media(p.badge))}" alt="${esc(p.clubName || p.name)}" />`
    : `<span class="avatar-monogram" aria-hidden="true">${esc(monogram)}</span>`;

  return `
    <div class="faceoff-seat is-occupied${sideCls}${isMe ? ' is-me' : ''}${p.ready ? ' is-ready' : ''}${justJoined ? ' is-just-joined' : ''}">
      <div class="seat-top">
        <span class="seat-side-tag">${roleLabel}</span>
        ${isMe ? '<span class="me-badge">你</span>' : ''}
      </div>
      <div class="seat-avatar-crest avatar-crest" data-monogram="${esc(monogram)}">
        ${crestInner}
      </div>
      <div class="seat-meta">
        <strong class="seat-name">${esc(p.name)}</strong>
        ${showClub ? `<span class="seat-club">${esc(p.clubName)}</span>` : ''}
      </div>
      <span class="seat-pill${p.ready ? ' is-ready' : ''}">${p.ready ? '已就绪 ✓' : '未准备'}</span>
    </div>
  `;
}

function renderFriendAvatar(f) {
  const monogram = Array.from(String(f.clubName || f.name || 'FC')).slice(0, 2).join('');
  const inner = f.badge
    ? `<img data-avatar-img src="${esc(media(f.badge))}" alt="${esc(f.clubName || f.name)}" />`
    : `<span class="avatar-monogram" aria-hidden="true">${esc(monogram)}</span>`;
  return `
    <div class="friend-avatar avatar-crest${f.online ? ' is-online' : ''}" data-monogram="${esc(monogram)}">
      ${inner}
      ${f.online ? '<span class="friend-online-dot" title="当前在线" aria-label="在线"></span>' : ''}
    </div>
  `;
}

function getInvitedSet(roomCode) {
  if (!roomCode) return new Set();
  if (!friendsState.invitedByRoom.has(roomCode)) {
    friendsState.invitedByRoom.set(roomCode, new Set());
  }
  return friendsState.invitedByRoom.get(roomCode);
}

function renderFriendsDock() {
  return `
    <aside class="friends-dock" id="friends-dock" aria-label="YFFM 好友列表">
      <div class="friends-head">
        <div class="friends-title-wrap">
          <h3>YFFM 好友</h3>
          <span id="friends-count" class="friends-count yffm-num"></span>
        </div>
        <button type="button" id="friends-refresh" class="quiet friends-refresh-btn">刷新</button>
      </div>
      <div class="friends-search-wrap">
        <input type="search" id="friend-search" class="friends-search" value="${esc(friendsState.query)}" placeholder="搜索 YFFM 经理或球队…" autocomplete="off" spellcheck="false" aria-label="搜索 YFFM 好友" />
      </div>
      <div id="friends-list" class="friends-list" role="list"></div>
    </aside>
  `;
}

function renderFriendsList() {
  const listEl = $('#friends-list');
  const countEl = $('#friends-count');
  if (!listEl) return;

  const s = state;
  const full = !!(s && s.players.length >= 2);
  const inRoomNames = new Set((s?.players || []).map((p) => p.name));
  const invited = getInvitedSet(s?.code);
  const q = friendsState.query.trim().toLowerCase();

  const filtered = friendsState.items.filter((f) => {
    if (!q) return true;
    return (
      String(f.name || '').toLowerCase().includes(q) ||
      String(f.clubName || '').toLowerCase().includes(q)
    );
  });

  if (countEl) {
    countEl.textContent = friendsState.loaded ? String(friendsState.items.length) : '…';
  }

  if (friendsState.loading && !friendsState.loaded) {
    listEl.innerHTML = '<div class="friends-empty">正在读取 YFFM 玩家列表…</div>';
    return;
  }

  if (friendsState.error && !friendsState.items.length) {
    listEl.innerHTML = `<div class="friends-empty">${esc(friendsState.error)}</div>`;
    return;
  }

  if (!filtered.length) {
    listEl.innerHTML = `<div class="friends-empty">${q ? '未找到匹配的 YFFM 玩家' : '暂无可邀请的 YFFM 玩家'}</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((f) => {
      const inRoom = inRoomNames.has(f.name);
      const sent = invited.has(f.id);
      const disabled = inRoom || full;
      const divLabel = f.division === 'A' ? '黄超' : f.division === 'B' ? '黄冠' : '';
      const btnText = inRoom ? '房内' : full ? '已满' : sent ? '已邀请 ✓' : '邀请';
      const btnCls =
        'friend-invite-btn' +
        (sent && !disabled ? ' is-sent' : '') +
        (inRoom ? ' is-in-room' : '');
      const showClub = f.clubName && f.clubName !== f.name;
      return `
        <div class="friend-row${f.online ? ' is-online' : ''}" role="listitem">
          ${renderFriendAvatar(f)}
          <div class="friend-info">
            <div class="friend-name-row">
              <strong class="friend-name">${esc(f.name)}</strong>
              ${divLabel ? `<span class="friend-div is-div-${esc(f.division.toLowerCase())}">${divLabel}</span>` : ''}
            </div>
            ${showClub ? `<span class="friend-club">${esc(f.clubName)}</span>` : `<span class="friend-club">${f.online ? '当前在线' : 'YFFM 经理'}</span>`}
          </div>
          <button
            type="button"
            class="${btnCls}"
            data-invite-id="${esc(f.id)}"
            data-invite-name="${esc(f.name)}"
            data-invite-team="${esc(f.teamId || '')}"
            ${disabled ? 'disabled' : ''}
          >${btnText}</button>
        </div>
      `;
    })
    .join('');

  wireAvatarFallbacks(listEl);

  listEl.querySelectorAll('.friend-invite-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (btn.disabled || !state?.code) return;
      const targetId = btn.dataset.inviteId || '';
      const targetName = btn.dataset.inviteName || '';
      const targetTeamId = btn.dataset.inviteTeam || '';
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '发送中…';
      out.textContent = '';
      try {
        const res = await api('invite', {
          code: state.code,
          targetId,
          targetName,
          targetTeamId
        });
        getInvitedSet(state.code).add(targetId);
        renderFriendsList();
        sfx.invite();
        flashKickoff(res?.message || `已向 ${targetName} 发出邀请`);
      } catch (errObj) {
        btn.disabled = false;
        btn.textContent = prevText;
        showError(errObj);
      }
    };
  });
}

async function loadFriends(force = false) {
  if (friendsState.loading) return;
  if (friendsState.loaded && !force) {
    renderFriendsList();
    return;
  }
  friendsState.loading = true;
  friendsState.error = '';
  const refreshBtn = $('#friends-refresh');
  if (refreshBtn) refreshBtn.disabled = true;
  renderFriendsList();
  try {
    const data = await api('friends', { force });
    friendsState.items = Array.isArray(data?.friends) ? data.friends : [];
    friendsState.loaded = true;
  } catch (errObj) {
    friendsState.error = errObj?.message || '好友列表加载失败';
  } finally {
    friendsState.loading = false;
    const btn = $('#friends-refresh');
    if (btn) btn.disabled = false;
    renderFriendsList();
  }
}

function renderWaitingStage(s, me, justJoined) {
  const full = s.players.length === 2;
  const bothReady = full && s.players.every((p) => p.ready);
  const statusText = bothReady
    ? '双方就绪 · 即将开球'
    : full
      ? '对手已入场 · 准备开球'
      : '等待对手加入';
  const statusCls = bothReady ? ' is-ready' : full ? ' is-full' : '';
  const digitsHtml = Array.from(String(s.code || ''))
    .map((ch) => `<span class="code-tile">${esc(ch)}</span>`)
    .join('');

  return `
    <div class="waiting-layout">
      <div class="waiting-stage">
        <div class="waiting-header">
          <div class="format-chips" aria-label="对战规格">
            <span>1V1</span>
            <span>5 轮</span>
            <span>80s</span>
            ${s.pool?.label ? `<span class="pool-chip">${esc(s.pool.label)} · ${s.pool.count}题</span>` : ''}
          </div>
          <span class="waiting-status-pill${statusCls}"><i aria-hidden="true"></i>${statusText}</span>
        </div>

        <div class="faceoff-grid">
          ${renderWaitingSeat(s.players[0], 0, s, false)}
          <div class="faceoff-vs${full ? ' is-full' : ''}" aria-hidden="true">
            <span class="vs-medallion">VS</span>
          </div>
          ${renderWaitingSeat(s.players[1], 1, s, justJoined)}
        </div>

        <div class="invite-dock${full ? ' is-compact' : ''}">
          <div class="invite-dock-left">
            <span class="invite-label">房间邀请码</span>
            <button type="button" id="code-copy-trigger" class="code-digits" title="点击复制邀请码" aria-label="点击复制邀请码 ${esc(s.code)}">
              ${digitsHtml}
            </button>
          </div>
          <div class="invite-dock-actions">
            <button id="copy" class="secondary" type="button">复制邀请码</button>
            <button id="copy-link" class="quiet" type="button">复制邀请链接</button>
          </div>
        </div>

        <div class="waiting-actions">
          <button class="primary waiting-ready-btn" id="ready" type="button">${me.ready ? '已准备 · 等待对手' : '准备就绪'}</button>
          <button class="quiet" id="back" type="button">返回大厅</button>
        </div>
      </div>

      ${renderFriendsDock()}
    </div>
  `;
}

function renderTimedClues(s) {
  const el = $('#timed-clues');
  if (!el) return;
  const clues = s.phase === 'play' ? s.clues : null;
  const role = clues?.role || '';
  const nat = clues?.nationality || '';
  const flag = clues?.flag || '';
  const hideRole = role && s.hint && s.hint.includes('位置 ' + role);
  const shownRole = hideRole ? '' : role;
  const sig = `${s.game}-${s.round}-${shownRole}-${nat}-${flag}`;
  if (lastClueSig === sig) return;
  lastClueSig = sig;

  const pills = [];
  if (shownRole) {
    const zh = ROLE_NAMES[shownRole] ? ` · ${ROLE_NAMES[shownRole]}` : '';
    pills.push(`<span class="clue-pill is-role">主位置 ${esc(shownRole)}${zh}</span>`);
  }
  if (nat) {
    const flagImg = flag
      ? `<img class="clue-flag" src="${esc(media(flag))}" alt="" aria-hidden="true" />`
      : '';
    pills.push(`<span class="clue-pill is-nat">${flagImg}国籍 · ${esc(nat)}</span>`);
  }
  el.innerHTML = pills.join('');

  if (nat) {
    const key = `${s.game}-${s.round}-nat`;
    if (announcedClueKey !== key) {
      announcedClueKey = key;
      sfx.clue();
      flashKickoff('线索解锁 · 国籍 ' + nat);
    }
  } else if (shownRole) {
    const key = `${s.game}-${s.round}-role`;
    if (announcedClueKey !== key) {
      announcedClueKey = key;
      sfx.clue();
      const zh = ROLE_NAMES[shownRole] ? `（${ROLE_NAMES[shownRole]}）` : '';
      flashKickoff('线索解锁 · 主位置 ' + shownRole + zh);
    }
  }
}

function renderRoom(s) {
  if (state && s.sequence <= state.sequence) return;
  acknowledgeGuess?.(s);
  state = s;
  if(s.daily && user) user.daily=s.daily;
  if(s.invited){
    const sent=getInvitedSet(s.code);
    if(sent.size!==s.invited.length||s.invited.some(x=>!sent.has(x))){
      sent.clear();for(const id of s.invited)sent.add(id);renderFriendsList();
    }
  }
  clockAnchor = { phase: s.phase, remaining: s.remaining, at: Date.now() };
  const me = s.players[s.me];
  const opp = s.players[1 - s.me];
  const showClue = ['play', 'reveal'].includes(s.phase);
  const titleMap = {
    waiting: '等待开球',
    play: '第 ' + s.round + ' / 5 轮 · ' + Math.ceil(s.remaining / 1000) + ' 秒',
    reveal: '球员揭晓',
    done: '终场结算'
  };

  setHeader('room', '', titleMap[s.phase] || '对局中', '', s.phase);

  const justJoined = s.phase === 'waiting' && s.players.length === 2 && prevPlayerCount < 2;
  if (justJoined) sfx.join();
  prevPlayerCount = s.players.length;

  // Detect ready state bumps in waiting / done phases
  const readyBumped =
    ['waiting', 'done'].includes(s.phase) &&
    s.players.some((p, idx) => p.ready && !prevReadyFlags[idx]);
  if (readyBumped) sfx.ready();
  prevReadyFlags = s.players.map((p) => !!p.ready);

  // Detect score bumps for celebration animation
  const scoredFlags = s.players.map((p, idx) => p.score > (prevScores[idx] ?? 0));
  prevScores = s.players.map((p) => p.score || 0);

  // Detect new opponent guesses / passes for subtle audio rhythm
  const logRoundKey = `${s.game}-${s.round}`;
  const currentLog = s.log || [];
  if (lastLogRoundKey !== logRoundKey) {
    lastLogRoundKey = logRoundKey;
    lastLogLen = currentLog.length;
  } else if (s.phase === 'play' && currentLog.length > lastLogLen) {
    const added = currentLog.slice(lastLogLen);
    lastLogLen = currentLog.length;
    for (const entry of added) {
      if (entry.i !== s.me && !entry.ok) {
        if (entry.pass) sfx.pass();
        else sfx.oppGuess();
      }
    }
  } else {
    lastLogLen = currentLog.length;
  }

  // Kickoff ribbon & chime on new round opening
  const roundKey = s.game + '-' + s.round + '-' + s.phase;
  if (s.phase === 'play' && lastRoundKey !== roundKey) {
    lastRoundKey = roundKey;
    sfx.roundStart();
    flashKickoff('第 ' + s.round + ' / 5 轮 · 抢答开始');
  }

  // Reveal outcome SFX (once per round)
  if (s.phase === 'reveal') {
    const revKey = `${s.game}-${s.round}`;
    if (lastRevealSfxKey !== revKey) {
      lastRevealSfxKey = revKey;
      const winEntry = currentLog.find((e) => e.ok);
      if (winEntry) {
        if (winEntry.i === s.me) sfx.winRound();
        else sfx.loseRound();
      } else {
        sfx.timeout();
      }
    }
  }

  // Full-time match outcome SFX (once per game)
  if (s.phase === 'done') {
    const doneKey = String(s.game);
    if (lastDoneSfxKey !== doneKey) {
      lastDoneSfxKey = doneKey;
      const myScore = me?.score || 0;
      const oppScore = opp ? opp.score : 0;
      if (myScore > oppScore) sfx.matchWin();
      else if (myScore < oppScore) sfx.matchLoss();
      else sfx.matchDraw();
    }
  }

  if (!['waiting', 'done'].includes(s.phase)) {
    const nextCaptionSig = JSON.stringify([
      s.code,
      s.pool?.label,
      s.me,
      s.phase,
      s.game,
      s.round,
      s.players,
      (s.history || []).length
    ]);
    if (captionSig !== nextCaptionSig) {
      captionSig = nextCaptionSig;
      $('#caption').innerHTML = renderScoreboard(s, scoredFlags);
      wireAvatarFallbacks($('#caption'));
    }
  } else {
    captionSig = '';
    $('#caption').innerHTML = '';
  }

  $('#clue').hidden = !showClue;
  if (showClue) {
    const isHighlights = s.scope === 'highlights';
    const kindEl = $('#kind');
    kindEl.textContent = isHighlights ? '精选轨迹 · 已省略部分阶段' : '生涯轨迹';
    kindEl.classList.toggle('is-highlights', isHighlights);

    const hintPill = $('#hint-pill');
    hintPill.hidden = !s.hint;
    hintPill.textContent = s.hint || '';

    renderTimedClues(s);

    $('#step-count').textContent = (s.steps || []).length + ' 站';
  } else {
    lastClueSig = '';
    const tc = $('#timed-clues');
    if (tc) tc.innerHTML = '';
  }

  const seatSig = ['waiting', 'done'].includes(s.phase)
    ? s.players.map((p) => `${p.name}:${p.ready}:${p.score}:${p.badge || ''}:${p.clubName || ''}`).join('|')
    : '';
  const nextKey = [s.game, s.round, s.phase, me.locked, me.ready, s.players.length, seatSig].join('-');
  if (viewKey !== nextKey) {
    viewKey = nextKey;
    clearTypingTimer();

    if (showClue) {
      renderSteps(s.steps || []);
    } else {
      $('#route').innerHTML = '';
    }

    let html = '';

    if (s.phase === 'waiting') {
      html = renderWaitingStage(s, me, justJoined);
    } else if (s.phase === 'play') {
      html = `
        <div id="log" role="log" aria-label="本轮提交"></div>
        ${
          me.locked
            ? `<div class="locked-banner"><b>已跳过 · 等待揭晓</b></div>`
            : `<form id="guess">
                <div class="guess-row">
                  <input id="answer" aria-label="球员名字" maxlength="60" placeholder="输入球员名字" autocomplete="off" required />
                  <button class="primary" id="submit" type="submit">提交</button>
                  <button type="button" class="secondary" id="pass">跳过</button>
                </div>
              </form>`
        }
        <div class="panel-footer">
          <button class="quiet" id="back" type="button">返回大厅</button>
        </div>
      `;
    } else if (s.phase === 'reveal' && s.answer) {
      const winnerEntry = (s.log || []).find((e) => e.ok);
      let bannerCls = '';
      let bannerText = '时间到 · 公布答案';
      if (winnerEntry) {
        const wPlayer = s.players[winnerEntry.i];
        bannerCls = winnerEntry.i === s.me ? ' is-winner' : ' is-opp-winner';
        bannerText = `${esc(wPlayer?.name || '玩家')} 率先猜中 · +1 分`;
      } else if ((s.log || []).filter((e) => e.pass).length >= 2) {
        bannerText = '双方跳过 · 公布答案';
      }

      const chainHtml = (s.steps || [])
        .map(
          (x, idx) =>
            `<span class="chain-chip">${esc(x.name)} · ${esc(fullStageLabel(x))}</span>${
              idx < s.steps.length - 1 ? '<span class="chain-sep">→</span>' : ''
            }`
        )
        .join('');

      html = `
        <div class="reveal-banner${bannerCls}">${bannerText}</div>
        <div class="reveal-grid">
          <div class="reveal-card-spotlight">
            ${renderShieldCard(s.answer, { size: 'reveal', idAttr: 'card' })}
          </div>
          <div class="reveal-details">
            <div class="reveal-chain-chips">${chainHtml}</div>
            <div id="log" role="log" aria-label="本轮提交"></div>
          </div>
        </div>
        <div class="panel-footer">
          <button class="quiet" id="back" type="button">返回大厅</button>
        </div>
      `;
    } else if (s.phase === 'done') {
      html = renderDoneStage(s, me, opp);
    }

    panel.innerHTML = html;
    wireShieldFallbacks(panel);
    wireAvatarFallbacks(panel);

    acknowledgeGuess = null;
    bind('#back', async () => {
      const g = gen, btn = $('#back');
      btn.disabled = true;
      clearTypingTimer();
      try { await api('leave'); }
      catch (e) { if (g === gen && ![403,404].includes(e.status)) throw e; }
      finally { btn.disabled = false; }
      if (g === gen) showLobby();
    });

    if ($('#copy')) {
      bind('#copy', () => copyTextWithFeedback(code, $('#copy'), '已复制 ✓', '请手动复制 ' + code));
    }
    if ($('#code-copy-trigger')) {
      bind('#code-copy-trigger', () =>
        copyTextWithFeedback(code, $('#copy'), '已复制 ✓', '请手动复制 ' + code)
      );
    }
    if ($('#copy-link')) {
      bind('#copy-link', () => {
        const inviteUrl = location.origin + base + '?room=' + encodeURIComponent(code);
        return copyTextWithFeedback(inviteUrl, $('#copy-link'), '链接已复制 ✓', '请手动复制 ' + inviteUrl);
      });
    }

    if ($('#ready')) {
      $('#ready').disabled = me.ready;
      bind('#ready', () => send('ready'));
    }

    if (s.phase === 'waiting' && $('#friends-dock')) {
      const searchEl = $('#friend-search');
      if (searchEl) {
        searchEl.oninput = () => {
          friendsState.query = searchEl.value;
          renderFriendsList();
        };
      }
      bind('#friends-refresh', () => loadFriends(true));
      loadFriends(false);
    }

    if ($('#guess')) {
      let ime = false;
      let lastTypingSent = 0;
      const formEl = $('#guess');
      const input = $('#answer');

      if (window.matchMedia('(pointer: fine)').matches) {
        input.focus();
      }

      input.oncompositionstart = () => {
        ime = true;
      };
      input.oncompositionend = () => {
        later(() => {
          ime = false;
        }, 40);
      };

      let typingBusy = false;
      const pushTyping = (on) => {
        if (typingBusy) return;
        typingBusy = true;
        lastTypingSent = Date.now();
        send('typing', { on }).catch(() => {}).finally(() => { typingBusy = false; });
      };

      input.oninput = () => {
        const hasText = !!input.value.trim();
        clearTypingTimer();
        if (!hasText) {
          pushTyping(false);
          return;
        }
        const elapsed = Date.now() - lastTypingSent;
        if (elapsed >= 400) {
          pushTyping(true);
        } else {
          typingTimer = later(() => {
            typingTimer = null;
            if ($('#answer') === input && input.value.trim()) {
              pushTyping(true);
            }
          }, 400 - elapsed);
        }
      };

      input.onkeydown = (ev) => {
        if (ev.key === 'Enter' && ev.repeat) ev.preventDefault();
        if (ev.key === 'Escape' && input.value) {
          ev.preventDefault();
          input.value = '';
          clearTypingTimer();
          pushTyping(false);
        }
      };

      const submit = $('#submit'), pass = $('#pass');
      let current = null;
      const uncertain = new Map();
      function busy(on) {
        submit.disabled = pass.disabled = on;
        submit.textContent = on ? '发送中' : '提交';
        formEl.setAttribute('aria-busy', String(on));
      }
      acknowledgeGuess = snap => {
        const line = current && snap.log?.find(x => x.i === snap.me && x.requestId === current.id);
        if (!line) return;
        uncertain.delete(current.text);
        current = null;
        busy(false);
        if (!line.ok && snap.phase === 'play' && $('#guess') === formEl) {
            sfx.wrong();
            formEl.classList.remove('is-wrong');
            void formEl.offsetWidth;
            formEl.classList.add('is-wrong');
        }
      };

      bind('#guess', async () => {
        const text = input.value.trim();
        if (ime || current || !text || pass.disabled) return;
        const id = uncertain.get(text) || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
        const attempt = current = { id, text };
        clearTypingTimer();
        busy(true);
        input.value = '';
        input.focus();
        try {
          await send('guess', { text, requestId: id });
        } catch (e) {
          if (current !== attempt || $('#guess') !== formEl) return;
          if (!e.status || e.status >= 500) uncertain.set(text, id);
          if (!input.value && !ime) input.value = text;
          throw e;
        } finally {
          if (current === attempt) { current = null; busy(false); }
        }
      }, true);

      bind('#pass', () => {
        clearTypingTimer();
        sfx.pass();
        pass.disabled = submit.disabled = true;
        return send('pass').finally(() => busy(false));
      });
    }
  }

  if ($('#log')) {
    renderLogLines(s);
  }
}

every(() => {
  if (page !== 'room' || !clockAnchor || !state) return;
  if (!['play', 'reveal'].includes(clockAnchor.phase)) return;
  const elapsed = Date.now() - clockAnchor.at;
  const remaining = Math.max(0, clockAnchor.remaining - elapsed);
  const clock = formatClock(clockAnchor.phase, remaining);

  body.classList.toggle('is-urgent-arena', !!clock.urgent);

  const clockEl = $('#live-clock');
  if (clockEl) {
    clockEl.textContent = clock.text;
    clockEl.className = 'clock-value ' + clock.cls;
  }
  const barEl = $('#live-bar');
  if (barEl) {
    barEl.style.width = clock.pct + '%';
    barEl.className = 'timer-fill ' + clock.cls;
  }
  if (clockAnchor.phase === 'play') {
    const sec = Math.ceil(remaining / 1000);
    const titleEl = $('#title');
    if (titleEl) {
      titleEl.textContent = '第 ' + state.round + ' / 5 轮 · ' + sec + ' 秒';
    }
    if (sec > 0 && sec <= 10) {
      const tickKey = `${state.game}-${state.round}-${sec}`;
      if (lastTickKey !== tickKey) {
        lastTickKey = tickKey;
        sfx.tick(sec);
      }
    }
  }
}, 100);

// Fallback sync when SSE is unavailable or reconnecting
every(() => {
  if (page !== 'room' || pending || sseConnected) return;
  const now = Date.now();
  if (now - lastFallbackPoll < 1200) return;
  lastFallbackPoll = now;
  const g = gen;
  send('poll').catch((e) => {
    if (g !== gen) return;
    if (e.status === 401) showLogin();
    else if ([403, 404].includes(e.status)) showLobby();
    out.dataset.network = '1';
    showError(e);
  });
}, 450);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && page === 'room' && code && !sseConnected) {
    openRoomStream(code);
    if (!pending) send('poll').catch(() => {});
  }
}, {signal});

async function boot() {
  try {
    ({ mode, questions, activity = false, showcase = [], pools: poolConfig = null } = await api('mode'));
    if (poolConfig?.defaultCreate?.fame) {
      selectedFame = poolConfig.defaultCreate.fame;
    }
    $('#mode').textContent = (mode === 'demo' ? '本地试玩' : 'YFFM 正式服') + ' · ' + questions + ' 题';
    if (!session) return showLogin();
    user = await api('profile');
    if (pendingRoomCode && pendingRoomCode !== ss.ctRoom) {
      const target = pendingRoomCode;
      try {
        const snap = await api('join', { code: target });
        pendingRoomCode = '';
        clearRoomQuery();
        return enterRoom(snap);
      } catch (e) {
        if (e.status === 404) {
          pendingRoomCode = '';
          clearRoomQuery();
        }
        showError(e);
      }
    }
    if (ss.ctRoom) {
      try {
        return enterRoom(await api('poll', { code: ss.ctRoom }));
      } catch (e) {
        if (![403, 404].includes(e.status)) throw e;
        showError(e);
      }
    }
    showLobby();
  } catch (e) {
    if (e.status === 401) {
      showLogin();
    } else {
      setHeader('error', '', '连接失败');
      panel.innerHTML =
        '<div class="waiting-box"><div class="waiting-actions"><button class="primary" id="retry" type="button">重试</button></div></div>';
      bind('#retry', boot);
    }
    showError(e);
  }
}

void boot().then(()=>{
if(signal.aborted)return;
stopInvites=watchInvites({identity:()=>activity&&session, request:api,
  onInvite:()=>sfx.invite(),
  stats:d=>{if(user)user.daily=d;const el=$('#mini-daily');if(el)el.textContent=dailyText(d)},
  accepted:async ({code})=>enterRoom(await api('poll',{code}))
});

});
return () => {
  gen++;
  lifecycle.abort();
  stopInvites?.();
  closeRoomStream();
  intervals.forEach(clearInterval);
  timers.forEach(clearTimeout);
};
}

if (document.querySelector('script[src="./client.js"]')?.src === import.meta.url) mountGame();
