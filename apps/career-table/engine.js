import { randomInt } from 'node:crypto';
import { matches } from './bank.js';
import { playerClueMeta } from './card-catalog.js';
import { MIN_POOL_SIZE, normalizePool, filterBank, poolSummary } from './pools.js';

export const ROUND_MS = 80000;
export const ROLE_CLUE_AT_MS = 50000;
export const NATIONALITY_CLUE_AT_MS = 20000;

export function room(code, poolInput) {
  const pool = normalizePool(poolInput);
  const summary = poolSummary(pool);
  if (summary.count < MIN_POOL_SIZE) {
    throw Error(`当前筛选仅 ${summary.count} 名球员，至少需要 ${MIN_POOL_SIZE} 名才能开局`);
  }
  return {
    code,
    pool,
    phase: 'waiting',
    players: [],
    round: 0,
    game: 0,
    end: 0,
    log: [],
    history: [],
    active: Date.now()
  };
}

export function join(r, name, meta = {}) {
  if (r.players.length >= 2) throw Error('房间已满');
  const badge = typeof meta?.badge === 'string' && meta.badge ? meta.badge : null;
  const clubName = typeof meta?.clubName === 'string' && meta.clubName ? meta.clubName : '';
  r.players.push({
    name: String(name || '球迷').trim().slice(0, 18) || '球迷',
    ready: false,
    score: 0,
    typing: 0,
    locked: false,
    last: 0,
    ...(badge ? { badge } : {}),
    ...(clubName ? { clubName } : {})
  });
}

export function leave(r, i) {
  if (!r.players[i]) throw Error('请先加入房间');
  const remaining = r.players.filter((_, seat) => seat !== i);
  // Seat zero owns the room. Invalidate commands from the abandoned game.
  Object.assign(r, { players: [], phase: 'waiting', game: r.game + 1,
    round: 0, end: 0, log: [], history: [], q: undefined, deck: undefined,
    receipt: undefined, matchId: undefined, paidGame: undefined });
  for (const p of remaining) {
    join(r, p.name, p);
    r.players[0].owner = p.owner;
  }
}

function open(r, t) {
  r.phase = 'play';
  r.round++;
  r.end = t + ROUND_MS;
  r.q = r.deck[r.round - 1];
  r.log = [];
  for (const p of r.players) {
    p.locked = false;
    p.typing = 0;
    p.last = 0;
  }
}

function reveal(r, t) {
  r.phase = 'reveal';
  r.end = t + 6000;
  r.history.push({ id: r.q.id, name: r.q.name, log: r.log });
}

export function tick(r, t) {
  while (t >= r.end) {
    if (r.phase === 'play') reveal(r, r.end);
    else if (r.phase === 'reveal') {
      if (r.round === 5) {
        r.phase = 'done';
        r.players.forEach((p) => {
          p.ready = false;
        });
      } else {
        open(r, r.end);
      }
    } else {
      break;
    }
  }
}

export function act(r, i, b, t) {
  tick(r, t);
  const p = r.players[i];
  if (b.action === 'ready' && ['waiting', 'done'].includes(r.phase) && b.game === r.game) {
    p.ready = true;
    if (r.players.length === 2 && r.players.every((x) => x.ready)) {
      r.deck = [...filterBank(r.pool)];
      for (let j = r.deck.length - 1; j > 0; j--) {
        const k = randomInt(j + 1);
        [r.deck[j], r.deck[k]] = [r.deck[k], r.deck[j]];
      }
      r.deck.length = 5;
      r.game++;
      r.round = 0;
      r.history = [];
      r.players.forEach((x) => {
        x.score = 0;
      });
      open(r, t);
    }
    return;
  }

  const requestId = b.action === 'guess' ? b.requestId : undefined;
  if (requestId !== undefined) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(requestId)) throw Error('无效提交');
    if (b.game === r.game && b.round === r.round &&
        r.log.some(x => x.i === i && x.requestId === requestId)) return;
  }
  if (r.phase !== 'play' || p.locked || b.round !== r.round || b.game !== r.game) {
    throw Error('本轮已结束或已锁定');
  }

  if (b.action === 'typing') {
    p.typing = b.on ? t + 1500 : 0;
    return;
  }

  if (b.action === 'pass') {
    p.locked = true;
    r.log.push({ i, text: '跳过本题', pass: true });
    p.typing = 0;
    if (r.players.every((x) => x.locked)) reveal(r, t);
    return;
  }

  if (b.action === 'guess') {
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text || text.length > 60) throw Error('请输入 1–60 字');
    if (t - p.last < 350) throw Error('请稍后再提交');
    p.last = t;
    p.typing = 0;
    const ok = matches(r.q, text);
    r.log.push({ i, text, ok, ...(requestId ? { requestId } : {}) });
    if (ok) {
      p.locked = true;
      p.score += 1;
      reveal(r, t);
    }
    return;
  }

  throw Error('未知操作');
}

export function view(r, i, t) {
  tick(r, t);
  const play = r.phase === 'play';
  const remaining = Math.max(0, r.end - t);
  let clues = null;
  if (play && r.q) {
    const meta = playerClueMeta(r.q.id, r.q.role);
    const role = remaining <= ROLE_CLUE_AT_MS ? meta.role || r.q.role || null : null;
    const nationality =
      remaining <= NATIONALITY_CLUE_AT_MS ? meta.nationality || r.q.nationality || null : null;
    const flag = nationality ? meta.flag || null : null;
    if (role || nationality) {
      clues = {
        ...(role ? { role } : {}),
        ...(nationality ? { nationality } : {}),
        ...(flag ? { flag } : {})
      };
    }
  }
  return {
    code: r.code,
    pool: poolSummary(r.pool),
    me: i,
    phase: r.phase,
    game: r.game,
    round: r.round,
    remaining,
    scope: r.q?.scope || (r.q ? 'standard' : undefined),
    hint: r.q?.hint,
    clues,
    steps: r.q?.steps,
    players: r.players.map(({ name, ready, score, typing, locked, badge, clubName }) => ({
      name,
      ready,
      score,
      typing: play && !locked && typing > t,
      locked,
      ...(badge ? { badge } : {}),
      ...(clubName ? { clubName } : {})
    })),
    log: r.log,
    history: r.history,
    answer:
      !play && r.q
        ? {
            id: r.q.id,
            name: r.q.name,
            grade: r.q.grade,
            portrait: !!r.q.art,
            role: r.q.role
          }
        : null
  };
}
