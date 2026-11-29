const normalizeLegacyBranding = (text) => String(text ?? '')
  .replace(/A\/B\s*双级联赛/g, '黄超/黄冠双级联赛')
  .replace(/A\s*级联赛/g, '黄超联赛')
  .replace(/B\s*级联赛/g, '黄冠联赛')
  .replace(/升入\s*A\s*级/g, '升入黄超联赛')
  .replace(/降入\s*B\s*级/g, '降入黄冠联赛')
  .replace(/FT1\s*比赛电视台|YFFM1\s*比赛电视台|YELLOWDOGS\s*TELEVISION/gi, 'YFFM电视台');

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num = value => Number(value ?? 0).toLocaleString('zh-CN');

function wageDisputeMessage(effect) {
  if (!effect) return '';
  const amount = num(effect.refund);
  if (effect.kind === 'arrears') return `【讲奉献越讲越宽 · 欠薪生效】情怀到位，钱包不累。本场已为俱乐部省下并返还工资 ${amount} 金币。`;
  if (effect.kind !== 'strike') return '';
  const victims = (effect.losses ?? []).filter(loss=>loss.after < loss.before).map(loss=>loss.name);
  const wear = victims.length ? `，但${victims.join('、')}因薪资风波心态受损，基础总评永久 -1` : '';
  return `【讲奉献越讲越宽 · 罢工爆发】返还三倍工资 ${amount} 金币${wear}。`;
}

export function inboxNavigation(message) {
  const p = message.payload ?? {}, actions = [];
  const msgId = String(message.id ?? '');
  const isSponsorMail = Boolean(p.sponsorId) || msgId.startsWith('sponsor-offer-mail:') || msgId.startsWith('sponsor-settlement:');
  if (isSponsorMail) actions.push(['sponsorship', p.offerId ? '前往俱乐部签约' : '查看赞助管理']);
  if (!isSponsorMail && (p.rewards?.some(r => r.quantity > 0) || p.packType || p.packIds?.length || p.offerId || p.offerIds?.length)) actions.push(['packs','查看礼包']);
  if (p.cardId || p.cardIds?.length || ['trade-result','transfer'].includes(message.type)) actions.push(['cards','查看球员卡']);
  if (['matchweek','medical','lineup','daily-report'].includes(message.type)) actions.push(['squad','调整阵容'],['schedule','查看赛程']);
  if (['friendly','friendly-invite'].includes(message.type)) actions.push(['schedule','查看赛程']);
  if (['prediction','prediction-share'].includes(message.type)) actions.push(['predictions','查看预测']);
  if (['trade-offer','trade-result','trade-public','transfer'].includes(message.type)) actions.push(['market','交易市场']);
  return actions;
}

export const inboxNavButton = (target,label,offerId) => `<button type="button" class="button secondary" data-inbox-nav="${esc(target)}"${target === 'sponsorship' && offerId ? ` data-sponsor-offer="${esc(offerId)}"` : ''}>${esc(label)}</button>`;

export function inboxActionsMarkup(message) {
  const actions = inboxNavigation(message);
  return actions.length ? `<nav class="mail-content-actions" aria-label="邮件相关功能">${actions.map(([target,label]) => inboxNavButton(target,label,message.payload?.offerId)).join('')}</nav>` : '';
}

export function inboxContext(message) {
  const p = message.payload ?? {};
  const competition = p.competitionLabel ?? ({league:'联赛',cup:'杯赛',friendly:'友谊赛'})[p.competition];
  return [normalizeLegacyBranding(competition),p.seasonName ?? message.seasonName,p.seasonDate ?? message.seasonDate].filter(Boolean).join(' · ');
}

function section(title, body, variant = '') {
  return `<section class="mail-content-section${variant ? ` is-${variant}` : ''}"><h3>${title}</h3>${body}</section>`;
}

function details(title, body, open = false, variant = '') {
  return `<details class="mail-content-details${variant ? ` is-${variant}` : ''}"${open ? ' open' : ''}><summary>${title}</summary><div>${body}</div></details>`;
}


function teamCrestMarkup(badgesHtml, teamName, isOwn = false) {
  const imgs = String(badgesHtml ?? '').match(/<img\b[^>]*>/gi) ?? [];
  // Prefer club badge if multiple, or show up to 2 crisp badges cleanly
  const clubImg = imgs.find(tag => /team-club-badge/i.test(tag));
  const primaryImg = clubImg ?? imgs[0] ?? '';
  if (primaryImg) {
    return `<span class="mail-team-crest${isOwn ? ' is-own' : ''}">${primaryImg}</span>`;
  }
  const abbr = esc(String(teamName ?? 'FC').trim().slice(0, 2).toUpperCase() || 'FC');
  return `<span class="mail-team-crest is-fallback${isOwn ? ' is-own' : ''}" aria-hidden="true">${abbr}</span>`;
}

function resolveScoreboardBadges(p, message, teamBadge) {
  const list = Array.isArray(p.results) ? p.results : [];
  const target = list.find(r => r && message?.matchId && r.id === message.matchId)
    ?? list.find(r => r && ((r.homeName === p.ownName && r.awayName === p.opponentName) || (r.awayName === p.ownName && r.homeName === p.opponentName)));
  if (!target) return { ownBadges: '', oppBadges: '' };
  const ownIsHome = p.venue ? p.venue === 'home' : target.homeName === p.ownName;
  return {ownBadges:teamBadge(ownIsHome ? target.homeId : target.awayId), oppBadges:teamBadge(ownIsHome ? target.awayId : target.homeId)};
}

function nextMarkup(next, teamBadge) {
  if (!next) return '<p class="mail-empty-note">暂无已确定的后续赛程。</p>';
  const venue = next.venue === 'home' ? '主场' : next.venue === 'away' ? '客场' : '场地待定';
  const venueCls = next.venue === 'home' ? 'is-home' : next.venue === 'away' ? 'is-away' : '';
  const timeStr = next.startsAt
    ? new Date(next.startsAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
    : '';
  return `<section class="mail-next-card">
    <div class="mail-next-meta">
      <span class="mail-pill is-info">下一场</span>
      <small>${esc(normalizeLegacyBranding(next.competitionName ?? '比赛'))}${next.label ? ` · ${esc(next.label)}` : ''}</small>
    </div>
    <div class="mail-next-main">
      <div class="mail-next-opp">${teamCrestMarkup(teamBadge(next.opponentId ?? next.teamId), next.name ?? next.opponentName)}<b>${esc(next.name ?? next.opponentName ?? '待定对手')}</b></div>
      <span class="mail-next-tags"><em class="mail-venue-tag ${venueCls}">${venue}</em>${timeStr ? `<time>${esc(timeStr)}</time>` : ''}</span>
    </div>
  </section>`;
}

function availabilityMarkup(availability) {
  if (!availability) return '';
  const items = [
    ...(availability.injured ?? []).map(p => ({ name: p.name, tag: `伤缺 ${p.rounds} 轮`, tone: 'danger' })),
    ...(availability.suspended ?? []).map(p => ({ name: p.name, tag: `${availability.competitionName ?? '联赛'}停赛${p.rounds}场`, tone: 'warn' })),
  ];
  if (!items.length) return '';
  const list = items.map(item => `<li><b>${esc(item.name)}</b><span class="mail-pill is-${item.tone}">${esc(item.tag)}</span></li>`).join('');
  return section(`下一场${esc(availability.competitionName ?? '比赛')} · 伤停提醒`, `<ul class="mail-kv-list">${list}</ul><small class="mail-footnote">结算时快照，最新状态以战术板为准。</small>`, 'danger');
}

// Smart rich-text parser for plain-text emails: recognizes bullets, numbered lists, and "Key：Value" rows
function smartRichTextMarkup(rawText) {
  const lines = normalizeLegacyBranding(rawText).trim().split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return '';
  const blocks = [];
  let listBuf = null;
  let kvBuf = null;

  const flushList = () => {
    if (!listBuf) return;
    blocks.push(`<ul class="mail-prose-list">${listBuf.map(item => `<li>${esc(item)}</li>`).join('')}</ul>`);
    listBuf = null;
  };
  const flushKv = () => {
    if (!kvBuf) return;
    blocks.push(`<dl class="mail-kv-grid">${kvBuf.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`);
    kvBuf = null;
  };

  for (const line of lines) {
    const bulletMatch = line.match(/^(?:[-•·*]|(?:\d+[.、）\)]))\s*(.+)$/);
    const kvMatch = !bulletMatch && line.length <= 72 ? line.match(/^([\u4e00-\u9fa5A-Za-z0-9\s]{2,14})[：:]\s*(.+)$/) : null;
    if (bulletMatch) {
      flushKv();
      (listBuf ??= []).push(bulletMatch[1]);
    } else if (kvMatch) {
      flushList();
      (kvBuf ??= []).push([kvMatch[1].trim(), kvMatch[2].trim()]);
    } else {
      flushList();
      flushKv();
      blocks.push(`<p class="mail-prose-p">${esc(line)}</p>`);
    }
  }
  flushList();
  flushKv();
  return blocks.join('');
}

// Extract coin / pack highlights from payload or text for reward & settlement emails
function extractHighlightMetrics(message) {
  const p = message.payload ?? {};
  const text = `${message.summary ?? ''} ${message.body ?? ''}`;
  const metrics = [];

  const pendingBet = message.type === 'prediction' && p.status === 'pending';
  const coinVal = Number(p.coinChange ?? p.netProfit ?? p.payout ?? p.coins ?? p.rewardCoins);
  if (pendingBet) {
    metrics.push({ label: '本次投入', value: `${num(p.amount)} 金币`, tone: 'info' });
  } else if (Number.isFinite(coinVal)) {
    metrics.push({
      label: coinVal > 0 ? '入账金额' : '金币变化',
      value: `${coinVal > 0 ? '+' : ''}${num(coinVal)} 金币`,
      tone: coinVal > 0 ? 'gold' : 'danger',
    });
  } else {
    const m = text.match(/([+-]?\s*[\d,]+)\s*金币/);
    if (m) {
      const raw = m[1].replace(/\s+/g, '');
      const neg = raw.startsWith('-');
      metrics.push({
        label: neg ? '金币变化' : '涉及金币',
        value: `${raw} 金币`,
        tone: neg ? 'danger' : 'info',
      });
    }
  }

  const packCount = Array.isArray(p.rewards)
    ? p.rewards.reduce((s, r) => s + Number(r.quantity ?? 0), 0)
    : Number(p.packQuantity ?? p.packIds?.length ?? 0);
  if (packCount > 0) {
    metrics.push({ label: '发放礼包', value: `${num(packCount)} 份`, tone: 'emerald' });
  }
  if (p.rank != null) {
    metrics.push({ label: '结算排名', value: `第 ${num(p.rank)} 名`, tone: 'info' });
  }
  if (p.playerName) {
    metrics.push({ label: '相关球员', value: String(p.playerName), tone: 'info' });
  }
  return metrics;
}

function renderBanner(eyebrow, title, subtitle, tone, metrics = []) {
  const chips = metrics.length
    ? `<div class="mail-banner-metrics">${metrics.map(m => `<span class="mail-metric-chip is-${m.tone}"><small>${esc(m.label)}</small><b>${esc(m.value)}</b></span>`).join('')}</div>`
    : '';
  return `<section class="mail-banner is-${tone}">
    <div class="mail-banner-head">
      <span class="mail-pill is-${tone}">${esc(eyebrow)}</span>
      ${title ? `<strong>${esc(title)}</strong>` : ''}
      ${subtitle ? `<small>${esc(subtitle)}</small>` : ''}
    </div>
    ${chips}
  </section>`;
}


function ballonDorMarkup(message) {
  const p = message.payload ?? {};
  const w = p.winner;
  if (!w) return null;
  const podium = Array.isArray(p.podium) && p.podium.length ? p.podium : [{ rank: 1, ...w }];
  const topScore = Math.max(1, Number(podium[0]?.score ?? w.score ?? 1));
  const dec = (v, d = 2) => Number(v ?? 0).toFixed(d);

  const honors = [
    w.champions?.league ? '联赛冠军' : null,
    w.runnerUps?.league ? '联赛亚军' : null,
    w.champions?.cup ? '冠军杯冠军' : null,
    w.runnerUps?.cup ? '冠军杯亚军' : null,
    w.champions?.seasonFinal ? '赛季总决赛冠军' : null,
    w.runnerUps?.seasonFinal ? '赛季总决赛亚军' : null,
  ].filter(Boolean);

  const honorPills = honors.length
    ? honors.map(h => `<span class="mail-pill is-gold">${esc(h)}</span>`).join('')
    : `<span class="mail-pill is-info">凭个人统治级表现当选</span>`;

  const awardBadge = Number(w.awardNumber ?? 1) > 1
    ? `<span class="mail-ballon-count">个人第 ${num(w.awardNumber)} 座金球</span>`
    : `<span class="mail-ballon-count">生涯首座金球</span>`;

  // Breakdown segments (only show non-zero contributors)
  const bd = w.breakdown ?? {};
  const honorScore = Number(bd.leagueChampion ?? 0) + Number(bd.leagueRunnerUp ?? 0)
    + Number(bd.cupChampion ?? 0) + Number(bd.cupRunnerUp ?? 0)
    + Number(bd.seasonFinalChampion ?? 0) + Number(bd.seasonFinalRunnerUp ?? 0);
  const parts = [
    { key: 'goals', label: '进球得分', val: Number(bd.goals ?? 0), cls: 'seg-gold' },
    { key: 'assists', label: '助攻得分', val: Number(bd.assists ?? 0), cls: 'seg-emerald' },
    { key: 'rating', label: '场均评分', val: Number(bd.rating ?? 0), cls: 'seg-info' },
    { key: 'appearances', label: '出场稳定', val: Number(bd.appearances ?? 0), cls: 'seg-slate' },
    { key: 'honors', label: '冠亚军荣誉', val: Number(honorScore.toFixed(2)), cls: 'seg-amber' },
  ].filter(item => item.val > 0);
  const bdTotal = Math.max(1, parts.reduce((s, item) => s + item.val, 0));

  const breakdownBar = parts.length ? `<section class="mail-ballon-breakdown">
    <header><h3>得主评分构成</h3><small>总分 ${dec(w.score)} 分</small></header>
    <div class="mail-bd-bar" role="img" aria-label="金球得分构成比例">
      ${parts.map(item => `<span class="${item.cls}" style="width:${(item.val / bdTotal * 100).toFixed(1)}%" title="${esc(item.label)} ${dec(item.val)} 分"></span>`).join('')}
    </div>
    <div class="mail-bd-chips">
      ${parts.map(item => `<span class="mail-bd-chip ${item.cls}"><i></i><small>${esc(item.label)}</small><b>+${dec(item.val)}</b></span>`).join('')}
    </div>
  </section>` : '';

  const rankLabels = { 1: '金球', 2: '银球', 3: '铜球' };
  const honorPts = (b = {}) => Number(b.leagueChampion ?? 0) + Number(b.leagueRunnerUp ?? 0)
    + Number(b.cupChampion ?? 0) + Number(b.cupRunnerUp ?? 0)
    + Number(b.seasonFinalChampion ?? 0) + Number(b.seasonFinalRunnerUp ?? 0);

  const podiumTableRows = podium.map((c, idx) => {
    const rank = Number(c.rank ?? idx + 1);
    const scoreVal = Number(c.score ?? 0);
    const pct = Math.max(14, Math.min(100, (scoreVal / topScore) * 100));
    const gap = rank > 1 ? scoreVal - Number(podium[0]?.score ?? scoreVal) : 0;
    const tone = rank === 1 ? 'rank-1' : rank === 2 ? 'rank-2' : 'rank-3';
    const cb = c.breakdown ?? null;
    const hVal = cb ? honorPts(cb) : null;
    const cellNum = v => v != null ? dec(v, 1) : '—';
    return `<tr class="${tone}">
      <td class="col-rank"><span class="mail-rank-medal">${rank}</span><small>${rankLabels[rank] ?? `第${rank}`}</small></td>
      <td class="col-player">
        <b>${esc(c.playerName)}</b>
        <small>${esc(c.teamName ?? '')}${c.ownerName ? ` · ${esc(c.ownerName)}` : ''}</small>
      </td>
      <td class="col-num">${num(c.appearances)}场 / ${num(c.goals)}球 / ${num(c.assists)}助</td>
      <td class="col-num">${dec(c.averageRating)}</td>
      <td class="col-num">${cellNum(cb?.goals)}</td>
      <td class="col-num">${cellNum(cb?.assists)}</td>
      <td class="col-num">${cellNum(cb?.rating)}</td>
      <td class="col-num">${cellNum(hVal)}</td>
      <td class="col-total">
        <div class="mail-table-score">
          <strong>${dec(scoreVal)}</strong>
          ${rank > 1 ? `<em>${dec(gap)}</em>` : '<em class="is-lead">榜首</em>'}
        </div>
        <div class="mail-podium-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      </td>
    </tr>`;
  }).join('');

  const rewardStrip = p.rewarded
    ? `<div class="mail-ballon-reward is-owner"><span>金球归属本队</span><b>+${num(p.rewardAmount ?? 10000)} 金币奖励已自动到账 · 球员卡永久铭刻金色地球标识</b></div>`
    : `<div class="mail-ballon-reward"><span>全服荣誉见证</span><b>获奖球员卡已永久累计一枚金色地球标识</b></div>`;

  return `<div class="league-mail-body mail-content mail-ballon-mail">
    <section class="mail-ballon-hero">
      <div class="mail-ballon-spotlight" aria-hidden="true"></div>
      <div class="mail-ballon-trophy">
        <img src="/versus/honor_assets/trophy-ballon-dor-v2.webp" alt="金球奖奖杯" loading="eager" decoding="async" />
      </div>
      <div class="mail-ballon-center">
        <div class="mail-ballon-kicker">
          <span class="mail-ballon-eyebrow">BALLON D'OR · 金球盛典</span>
          ${awardBadge}
        </div>
        <h3 class="mail-ballon-winner">${esc(w.playerName)}</h3>
        <p class="mail-ballon-club">${esc(w.teamName ?? '')}${w.ownerName ? ` · 经理 ${esc(w.ownerName)}` : ''}</p>
        <div class="mail-ballon-honors">${honorPills}</div>
      </div>
      <aside class="mail-ballon-total">
        <small>金球总评积分</small>
        <strong>${dec(w.score)}</strong>
        <div class="mail-ballon-mini-stats">
          <span>${num(w.appearances)}场</span>
          <span>${num(w.goals)}球</span>
          <span>${num(w.assists)}助</span>
          <span>均分 ${dec(w.averageRating)}</span>
        </div>
      </aside>
    </section>
    ${rewardStrip}
    <section class="mail-ballon-podium">
      <header><h3>金球奖前三名完整榜单与得分明细</h3><small>合并联赛与杯赛（1.25×权重）正式数据${p.minimumAppearances ? ` · 参评至少出场 ${num(p.minimumAppearances)} 场` : ''}</small></header>
      <div class="mail-ballon-table-wrap">
        <table class="mail-ballon-table">
          <thead>
            <tr>
              <th>名次</th>
              <th>球员 / 俱乐部</th>
              <th class="col-num">出场 / 球 / 助</th>
              <th class="col-num">场均分</th>
              <th class="col-num">进球分</th>
              <th class="col-num">助攻分</th>
              <th class="col-num">评分分</th>
              <th class="col-num">荣誉分</th>
              <th class="col-total">金球总分</th>
            </tr>
          </thead>
          <tbody>${podiumTableRows}</tbody>
        </table>
      </div>
    </section>
    ${breakdownBar}
    ${details('评选规则与完整说明', smartRichTextMarkup(message.body))}
    ${inboxActionsMarkup(message)}
  </div>`;
}


function seasonCeremonyMarkup(message, matchReward = null) {
  const id = String(message.id ?? '');
  const title = String(message.title ?? '');
  const p = message.payload ?? {};

  const isLeagueSettlement = id.startsWith('daily-season-settlement:') || id.startsWith('league-ranking-gifts:');
  const isCupReward = Boolean(matchReward) || id.startsWith('cup-reward:');
  const isFinalReward = id.startsWith('season-final-reward:');
  const isChampBadge = id.startsWith('champion-badge:');
  const isDivisionMove = id.startsWith('division-movement:');
  if (!isLeagueSettlement && !isCupReward && !isFinalReward && !isChampBadge && !isDivisionMove) return null;

  let trophySrc = '/versus/honor_assets/trophy-league-v2.webp';
  let eyebrow = 'SEASON HONORS · 赛季荣誉';
  let tone = 'gold';
  let headline = title;
  let subline = message.summary ?? '';
  let rankBig = '';
  let rankCaption = '';

  if (isLeagueSettlement) {
    const league = ({A:'黄超联赛',B:'黄冠联赛'})[p.division] ?? '联赛';
    const rank = Number(p.rank ?? 0);
    trophySrc = p.division === 'B' ? '/versus/honor_assets/trophy-division-b-v2.webp' : '/versus/honor_assets/trophy-league-v2.webp';
    eyebrow = `${league} · 每日赛季结算`;
    tone = rank === 1 ? 'gold' : rank <= 3 ? 'emerald' : 'info';
    headline = rank === 1 ? `${league}冠军加冕` : `${league}第 ${rank || '-'} 名收官`;
    subline = p.points != null ? `本季累计 ${num(p.points)} 积分 · 赛季奖励已自动发放` : (message.summary ?? '');
    rankBig = rank ? `#${rank}` : '★';
    rankCaption = p.points != null ? `${num(p.points)} 分` : `${league}排名`;
  } else if (isCupReward) {
    trophySrc = '/versus/honor_assets/trophy-cup-v2.webp';
    const award = matchReward?.award ?? p.award;
    const isChamp = award ? award === 'champion' : /冠军奖励/.test(title);
    const isRunner = award ? award === 'runnerUp' : title.includes('亚军');
    eyebrow = 'CHAMPIONS CUP · 冠军杯荣誉';
    tone = isChamp ? 'gold' : isRunner ? 'silver' : 'emerald';
    rankBig = isChamp ? '冠军' : isRunner ? '亚军' : '晋级';
    headline = matchReward ? `黄狗冠军杯 · ${rankBig}` : title.replace(/奖励已送达$/, '');
    subline = matchReward ? `${matchReward.packName ?? '礼包'} ×${num(matchReward.quantity)}` : message.summary;
    rankCaption = '冠军杯战绩';
  } else if (isFinalReward) {
    trophySrc = '/versus/honor_assets/trophy-world-cup-v2.webp';
    const isChamp = title.includes('冠军') && !title.includes('亚军');
    eyebrow = 'SEASON FINAL · 赛季总决赛';
    tone = isChamp ? 'gold' : 'silver';
    headline = title.replace(/奖励已送达$/, '');
    subline = '巅峰总决赛荣誉结算奖励已自动入账';
    rankBig = isChamp ? '总冠军' : '总亚军';
    rankCaption = '赛季总决赛';
  } else if (isChampBadge) {
    trophySrc = title.includes('杯') ? '/versus/honor_assets/trophy-cup-v2.webp' : '/versus/honor_assets/trophy-league-v2.webp';
    eyebrow = 'CHAMPION BADGE · 冠军徽章授予';
    tone = 'gold';
    headline = title;
    subline = '荣誉徽章已永久收录至俱乐部荣誉室';
    rankBig = '★';
    rankCaption = '冠军荣耀';
  } else if (isDivisionMove) {
    const promoted = title.includes('升级');
    trophySrc = '/versus/honor_assets/trophy-league-v2.webp';
    eyebrow = promoted ? 'PROMOTION · 荣耀升级' : 'RELEGATION · 级别变动';
    tone = promoted ? 'emerald' : 'danger';
    headline = title;
    subline = promoted ? '恭喜冲入顶级赛场，下赛季征战黄超联赛' : '暂别黄超赛场，下赛季从黄冠联赛重整旗鼓';
    rankBig = promoted ? 'UP ↑' : 'DOWN ↓';
    rankCaption = promoted ? '升入黄超' : '降入黄冠';
  }

  const hero = `<section class="mail-ceremony-hero is-${tone}">
      <div class="mail-ceremony-glow" aria-hidden="true"></div>
      <div class="mail-ceremony-trophy">
        <img src="${trophySrc}" alt="赛事奖杯" loading="eager" decoding="async" />
      </div>
      <div class="mail-ceremony-center">
        <span class="mail-ceremony-eyebrow">${esc(eyebrow)}</span>
        <h3 class="mail-ceremony-title">${esc(normalizeLegacyBranding(headline))}</h3>
        ${subline ? `<p class="mail-ceremony-sub">${esc(normalizeLegacyBranding(subline))}</p>` : ''}
      </div>
      <aside class="mail-ceremony-badge">
        <strong>${esc(rankBig)}</strong>
        <small>${esc(rankCaption)}</small>
      </aside>
    </section>`;
  if (matchReward) return hero;
  const metrics = extractHighlightMetrics(message);
  const chips = metrics.map(m => `<span class="mail-metric-chip is-${m.tone}"><small>${esc(m.label)}</small><b>${esc(m.value)}</b></span>`).join('');
  return `<div class="league-mail-body mail-content mail-ceremony-mail">
    ${hero}
    ${chips ? `<section class="mail-content-section is-reward"><h3>结算奖励一览</h3><div class="mail-banner-metrics">${chips}</div></section>` : ''}
    ${section('完整结算说明', `<div class="mail-prose-sheet">${smartRichTextMarkup(message.body)}</div>`)}
    ${inboxActionsMarkup(message)}
  </div>`;
}

function specialAttributeEventsMarkup(sa) {
  const rows = [
    ...(sa?.loyalty ?? []).map(item => `<li><b>${esc(item.playerName)}（忠诚${esc(item.tier)}）</b><span class="mail-pill ${item.kind === 'slump' ? 'is-danger' : 'is-win'}">${item.kind === 'slump' ? `开赛摆烂 ${item.deltaPercent}%` : `死忠爆发 +${item.deltaPercent}%`}</span></li>`),
    ...(sa?.growths ?? []).map(item => `<li><b>${esc(item.playerName)}（成长${esc(item.tier)}）</b><span class="mail-pill is-gold">总评 ${num(item.beforeOvr)} → ${num(item.afterOvr)}（+${num(item.growthBonus)}/${num(item.growthCap)}）</span></li>`),
    ...(sa?.staminaSaves ?? []).map(item => `<li><b>${esc(item.playerName)}（体能${esc(item.tier)}）</b><span class="mail-pill is-win">体力衰减 0.70x</span></li>`),
    ...(sa?.coachEvents ?? []).map(item => `<li><b>团队 · ${esc(item.coachName)}</b><span class="mail-pill ${item.kind === 'scandal' ? 'is-danger' : item.kind === 'economy' ? 'is-gold' : 'is-warn'}">${esc(item.text)}</span></li>`),
  ];
  return rows.length ? section('四大属性赛后动态', `<ul class="mail-kv-list">${rows.join('')}</ul>`, 'emerald') : '';
}

export function inboxStructuredMarkup(message, {matchRow = () => '', teamBadge = () => ''} = {}) {
  const p = message.payload ?? {};

  // 0a. Ballon d'Or Ceremony Result
  if ((p.ballonDorResultId || String(message.id ?? '').startsWith('ballon-dor:')) && p.winner) {
    return ballonDorMarkup(message);
  }
  // 0b. Daily League / Cup / Season Final Ceremonial Settlements
  const ceremony = seasonCeremonyMarkup(message);
  if (ceremony) return ceremony;

  // 1. Matchweek Settlement (v1)
  if (message.type === 'matchweek' && p.settlementVersion === 1) {
    const own = Number(p.ownScore ?? 0);
    const opp = Number(p.opponentScore ?? 0);
    const outcome = p.doubleForfeit ? {cls:'is-loss',label:'双方判负'} : own > opp ? { cls: 'is-win', label: '胜利' } : own < opp ? { cls: 'is-loss', label: '失利' } : { cls: 'is-draw', label: '平局' };

    const rewardItems = (p.rewards ?? []).flatMap(r => [
      r.amount ? { label: r.sponsorCount ? `带资进组 · ${num(r.sponsorCount)}人 × ${num(r.unit)}` : r.appearanceFee ? '冠军杯出场费' : '比赛奖励', val: `+${num(r.amount)} 金币`, tone: 'gold' } : null,
      r.quantity ? { label: ({champion:'冠军奖励',runnerUp:'亚军奖励',advance:'晋级奖励'})[r.award] ?? '比赛奖励', val: `${r.packName ?? '礼包'} ×${r.quantity}`, tone: 'emerald' } : null,
    ].filter(Boolean));
    if (p.homeTicketIncome) {
      const {amount, attendance} = p.homeTicketIncome;
      const crowd = Number.isFinite(attendance) ? `（${num(attendance)} 观众）` : '';
      rewardItems.push({ label: `主场门票${crowd}`, val: `+${num(amount)} 金币`, tone: 'gold' });
    }
    const wageStory = wageDisputeMessage(p.starterWage?.wageEvent);
    if (p.starterWage && Number(p.starterWage.totalWage ?? 0) > 0) {
      const { chargedWage, paidWage, unpaidWage, starterCount } = p.starterWage;
      const effect = p.starterWage.wageEvent;
      if (effect) {
        rewardItems.push({label:effect.kind === 'strike' ? '罢工 · 三倍工资返还' : '欠薪 · 工资返还', val:`+${num(effect.refund)} 金币`,tone:'gold'});
        for (const loss of effect.losses ?? []) rewardItems.push({label:loss.name+' · 基础总评',val:`${num(loss.before)} → ${num(loss.after)}`,tone:loss.before>loss.after?'danger':'blue'});
      }
      const note = unpaidWage > 0 && chargedWage == null ? `（当时实扣 ${num(paidWage)}，差额 ${num(unpaidWage)}）` : '';
      rewardItems.push({ label: `主力球员工资（${num(starterCount ?? 11)}人）${note}`, val: `-${num(chargedWage ?? paidWage)} 金币`, tone: 'danger' });
    }
    const mailSponsors = Array.isArray(p.homeTicketIncome?.sponsors) && p.homeTicketIncome.sponsors.length
      ? p.homeTicketIncome.sponsors
      : (Array.isArray(p.sponsors) ? p.sponsors : []);
    const sponsorStrip = mailSponsors.length
      ? `<div class="mail-sponsor-strip"><span>官方赞助伙伴</span><div class="mail-sponsor-logos">${mailSponsors.map(s => `<span class="mail-sponsor-chip">${s.icon ? `<img src="${esc(s.icon)}" alt="${esc(s.name)}">` : ''}<b>${esc(s.name)}</b></span>`).join('')}</div></div>`
      : '';
    const rewards = (rewardItems.length || sponsorStrip || wageStory)
      ? section('已自动到账', `${wageStory ? `<p>${esc(wageStory)}</p>` : ''}${rewardItems.length ? `<ul class="mail-kv-list">${rewardItems.map(i => `<li><span>${esc(i.label)}</span><b class="mail-val-${i.tone}">${esc(i.val)}</b></li>`).join('')}</ul>` : ''}${sponsorStrip}`, 'gold')
      : '';

    const rotations = p.autoRotations?.length
      ? details(`赛前轮换 · ${p.autoRotations.length} 处`, `<ul class="mail-kv-list">${p.autoRotations.map(r => `<li><b>${esc(r.outName)} → ${esc(r.inName)}</b><small>${esc(r.reason)}</small></li>`).join('')}</ul><small class="mail-footnote">仅应用于本场出场阵容。</small>`)
      : '';

    const alerts = [
      ...(p.injured ?? []).map(player => ({ name: player.name, tag: `伤缺 ${player.rounds} 轮`, tone: 'danger' })),
      ...(p.suspended ?? []).map(player => ({ name: player.name, tag: `${p.competition === 'cup' ? '杯赛' : '联赛'}停赛${player.rounds}场`, tone: 'warn' })),
    ];
    const currentAvailability = alerts.length && (!p.nextAvailability || p.nextAvailability.competition !== p.competition)
      ? details(`本项${p.competition === 'cup' ? '杯赛' : '联赛'} · 赛后伤停`, `<ul class="mail-kv-list">${alerts.map(a => `<li><b>${esc(a.name)}</b><span class="mail-pill is-${a.tone}">${esc(a.tag)}</span></li>`).join('')}</ul>`, true, 'danger')
      : '';

    const scoreBadges = resolveScoreboardBadges(p, message, teamBadge);
    const standingLine = p.competition === 'league'
      ? `<div class="mail-standing-bar"><span>${esc(p.division === 'B' ? '黄冠联赛' : '黄超联赛')}</span><b>第 ${num(p.rank)} 名</b><em>${num(p.points)} 积分</em></div>`
      : '';

    const cupReward = p.competition === 'cup' && p.rewards?.find(r => ['advance','champion','runnerUp'].includes(r.award));
    return `<div class="league-mail-body mail-content">
      ${cupReward ? seasonCeremonyMarkup(message, cupReward) : ''}
      <section class="mail-score-hero ${outcome.cls}">
        <div class="mail-score-top">
          <span class="mail-pill ${outcome.cls}">${outcome.label}</span>
          ${p.penalties ? `<span class="mail-pill is-gold">点球 ${num(p.penalties[0])} : ${num(p.penalties[1])}</span>` : ''}
        </div>
        <div class="mail-score-row">
          <div class="mail-score-side is-own">${teamCrestMarkup(scoreBadges.ownBadges, p.ownName, true)}<div class="mail-score-team-meta"><b>${esc(p.ownName)}</b><small>${p.venue === 'home' ? '主场' : '客场'}</small></div></div>
          <strong class="mail-score-num">${num(own)} : ${num(opp)}</strong>
          <div class="mail-score-side is-opp">${teamCrestMarkup(scoreBadges.oppBadges, p.opponentName, false)}<div class="mail-score-team-meta"><b>${esc(p.opponentName)}</b><small>${p.venue === 'home' ? '客场' : '主场'}</small></div></div>
        </div>
        ${standingLine}
      </section>
      ${rewards}
      ${p.nineDragonsWear ? section('九龙拉棺 · 本体卡永久损耗', `<p>${esc(p.nineDragonsWear.name)} · 基础总评 ${num(p.nineDragonsWear.before)} → ${num(p.nineDragonsWear.after)}</p>`, 'danger') : ''}
      ${specialAttributeEventsMarkup(p.specialAttributeEvents)}
      ${availabilityMarkup(p.nextAvailability)}
      ${currentAvailability}
      ${nextMarkup(p.next, teamBadge)}
      ${rotations}
      ${p.results?.length > 1 ? details('本轮全部赛果', p.results.map(matchRow).join('')) : ''}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // 2. Daily Club Report
  if (message.type === 'daily-report' && message.report) {
    const report = message.report, today = report.today ?? {}, availability = report.availability ?? {};
    const coinChange = Number(report.economy?.coinChange ?? 0);
    const coinTone = coinChange > 0 ? 'is-gold' : coinChange < 0 ? 'is-danger' : '';
    const results = (today.results ?? []).map(r => {
      const cls = r.scoreFor > r.scoreAgainst ? 'is-win' : r.scoreFor < r.scoreAgainst ? 'is-loss' : 'is-draw';
      return `<li><span>${esc(({league:"联赛",cup:"杯赛",friendly:"友谊赛"})[r.competition] ?? "比赛")} · ${esc(r.label ?? (r.round ? `第${r.round}轮` : ""))} · ${r.venue === 'home' ? '主' : '客'} vs <b>${esc(r.opponentName)}</b></span><strong class="mail-score-chip ${cls}">${num(r.scoreFor)} : ${num(r.scoreAgainst)}</strong></li>`;
    }).join('');
    const warnings = [
      ...(availability.injured ?? []).map(p => ({ name: p.name, tag: `伤缺 ${p.rounds} 轮`, tone: 'danger' })),
      ...(availability.suspended ?? []).map(p => ({ name: p.name, tag: `联赛停赛 ${p.rounds} 场`, tone: 'warn' })),
      ...(availability.lowFitness ?? []).map(p => ({ name: p.name, tag: `体能 ${p.fitness}`, tone: 'info' })),
    ];
    return `<div class="league-mail-body mail-content">
      <div class="mail-summary-grid">
        <span class="mail-kpi-card"><small>今日战绩</small><b>${num(today.wins)}胜 ${num(today.draws)}平 ${num(today.losses)}负</b></span>
        <span class="mail-kpi-card"><small>平均体能</small><b>${num(availability.averageFitness)}</b></span>
        <span class="mail-kpi-card ${coinTone}"><small>金币变化</small><b>${coinChange > 0 ? '+' : ''}${num(coinChange)}</b></span>
      </div>
      ${nextMarkup(report.nextOpponent, teamBadge)}
      ${results ? details('今日赛果', `<ul class="mail-kv-list">${results}</ul>`, true) : '<p class="mail-empty-note">今日暂无赛果。</p>'}
      ${report.topPlayers?.length ? details('今日球员表现', `<ul class="mail-kv-list">${report.topPlayers.slice(0,3).map((p, idx) => `<li><span><em class="mail-rank-dot">${idx + 1}</em><b>${esc(p.name)}</b> <small>${num(p.goals)}球 ${num(p.assists)}助</small></span><strong class="mail-val-emerald">${Number(p.averageRating ?? 0).toFixed(2)} 分</strong></li>`).join('')}</ul>`, true) : ''}
      ${warnings.length ? details(`阵容提醒 · ${warnings.length} 项`, `<ul class="mail-kv-list">${warnings.map(w => `<li><b>${esc(w.name)}</b><span class="mail-pill is-${w.tone}">${esc(w.tag)}</span></li>`).join('')}</ul><small class="mail-footnote">日报快照；杯赛停赛请查看战术板。</small>`, false, 'danger') : ''}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // 3. Activity Digest
  if (message.type === 'activity-digest') {
    return `<div class="league-mail-body mail-content">
      ${renderBanner('全服动态', `今日共记录 ${num(p.total)} 条动态`, p.total > 40 ? '按时间倒序展示最近 40 条' : '按时间倒序排列', 'info')}
      <ol class="mail-activity-list">${[...(p.entries ?? [])].reverse().map(entry => `<li><time>${esc(new Date(entry.createdAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}))}</time><p>${esc(entry.summary)}</p>${entry.destination === 'television' ? inboxNavButton('television','查看直播') : inboxNavButton('enhancement','球员强化')}</li>`).join('')}</ol>
    </div>`;
  }

  return null;
}

// Upgraded rich formatter for all 11 remaining email types (rewards, medical, lineup, transfer, announcements, friendly)
export function inboxPlainBodyMarkup(message) {
  const type = message.type ?? 'notice';
  const body = String(message.body ?? '').trim();
  const richBody = smartRichTextMarkup(body);
  const bodyBlock = body.length > 600
    ? details('展开完整正文', richBody)
    : `<div class="mail-prose-sheet">${richBody || '<p class="mail-empty-note">暂无补充正文。</p>'}</div>`;

  // Rewards & Economy emails
  if (['reward', 'prediction', 'prediction-share', 'mirror-settlement'].includes(type)) {
    const labels = {
      reward: ['阶段奖励', '奖励已自动发放至俱乐部账户'],
      prediction: message.payload?.status === 'pending' ? ['比赛预测', '预测已受理，等待比赛结算'] : ['比赛预测结算', '预测结算结果与返还明细'],
      'prediction-share': ['系统收益均分', '全服预测池收益分红到账'],
      'mirror-settlement': ['镜像收益结算', '镜像对战节点分成已入账'],
    };
    const [tag, sub] = labels[type];
    const metrics = extractHighlightMetrics(message);
    return `<div class="league-mail-body mail-content">
      ${renderBanner(tag, message.title, sub, 'gold', metrics)}
      ${section('结算明细', bodyBlock)}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // Medical & Lineup emails
  if (type === 'medical' || type === 'lineup') {
    const isMed = type === 'medical';
    return `<div class="league-mail-body mail-content">
      ${renderBanner(isMed ? '队医伤停报告' : '赛前阵容轮换', message.title, isMed ? '请及时检查战术板可用首发与替补' : '系统已按规则自动完成本场替补补位', isMed ? 'danger' : 'warn')}
      ${section(isMed ? '伤病与恢复说明' : '轮换明细', bodyBlock, isMed ? 'danger' : '')}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // Transfer market notifications
  if (type === 'transfer') {
    const metrics = extractHighlightMetrics(message);
    return `<div class="league-mail-body mail-content">
      ${renderBanner('转会市场动态', message.title, '资产与金币变动已同步至俱乐部账户', 'emerald', metrics)}
      ${section('交易说明', bodyBlock)}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // Friendly match summary
  if (type === 'friendly') {
    return `<div class="league-mail-body mail-content">
      ${renderBanner('友谊赛', message.title, '', 'info')}
      ${section('比赛摘要', bodyBlock)}
      ${inboxActionsMarkup(message)}
    </div>`;
  }

  // Official notices & announcements (announcement / admin-update / notice)
  const annLabel = type === 'admin-update' ? '管理员公告' : type === 'announcement' ? '全服公告' : '联赛通知';
  return `<div class="league-mail-body mail-content">
    <article class="mail-notice-sheet">
      <div class="mail-notice-ribbon"><span class="mail-pill is-info">${annLabel}</span><small>官方通知</small></div>
      ${bodyBlock}
      ${specialAttributeEventsMarkup(message.payload?.specialAttributeEvents)}
    </article>
    ${inboxActionsMarkup(message)}
  </div>`;
}
