import { randomUUID } from 'node:crypto';

export const DEFAULT_YFFM_ORIGIN = 'https://yellowdogsleague.online';

export function mapYffmBadgeUrl(imageUrl, originUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl) return null;
  const clean = imageUrl.split('?')[0];
  let m = clean.match(/\/club-badges\/([a-z0-9-]+)\.webp$/i);
  if (m) return '/cosmetic/club/' + m[1].toLowerCase();
  m = clean.match(/\/country-badges\/([a-z0-9-]+)\.webp$/i);
  if (m) return '/cosmetic/country/' + m[1].toLowerCase();
  m = clean.match(/\/llm-badges\/([a-z0-9-]+)\.(svg|png)$/i);
  if (m) return '/cosmetic/llm/' + m[1].toLowerCase();
  if (originUrl && /^\/versus\/assets\/[a-z0-9/_-]+\.(webp|png|svg)$/i.test(clean)) {
    try {
      return new URL(clean, originUrl).href;
    } catch {}
  }
  return null;
}

const DEMO_FRIENDS = [
  { id: 'demo-p-1', teamId: 'demo-t-1', name: '罗哥', clubName: '武汉理工大学', division: 'A', badge: '/cosmetic/llm/deepseek' },
  { id: 'demo-p-2', teamId: 'demo-t-2', name: '银河舰长', clubName: '伯纳乌梦之队', division: 'A', badge: '/cosmetic/club/real-madrid' },
  { id: 'demo-p-3', teamId: 'demo-t-3', name: '加泰指挥官', clubName: '诺坎普拉玛西亚', division: 'A', badge: '/cosmetic/club/barcelona' },
  { id: 'demo-p-4', teamId: 'demo-t-4', name: '蓝月战术家', clubName: '伊蒂哈德蓝月', division: 'B', badge: '/cosmetic/club/manchester-city' },
  { id: 'demo-p-5', teamId: 'demo-t-5', name: '红军铁血', clubName: '安菲尔德不眠夜', division: 'B', badge: '/cosmetic/club/liverpool' }
];

function extractYffmFriends(data, originUrl, ownPlayerId, onlineIds) {
  const teams = Array.isArray(data?.league?.teams) ? data.league.teams : [];
  const seen = new Set();
  const list = [];
  for (const t of teams) {
    if (!t || t.isAi || !t.ownerId) continue;
    const ownerId = String(t.ownerId);
    if (ownPlayerId && ownerId === String(ownPlayerId)) continue;
    if (seen.has(ownerId)) continue;
    seen.add(ownerId);
    const equipped = t.equippedClubBadge || t.equippedBadge || null;
    const badge = mapYffmBadgeUrl(equipped?.imageUrl, originUrl);
    const clubName = typeof t.name === 'string' ? t.name.trim().slice(0, 24) : '';
    const name = String(t.ownerName || clubName || '经理').trim().slice(0, 20);
    const division = t.division === 'A' || t.division === 'B' ? t.division : '';
    list.push({
      id: ownerId,
      teamId: String(t.id || ''),
      name,
      ...(clubName ? { clubName } : {}),
      ...(division ? { division } : {}),
      ...(badge ? { badge } : {}),
      online: onlineIds.has(originUrl + '/' + ownerId)
    });
  }
  return list.sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      (a.division || 'Z').localeCompare(b.division || 'Z') ||
      a.name.localeCompare(b.name, 'zh-CN')
  );
}

function extractTeamFromResponse(pathname, data, playerId) {
  if (pathname === '/api/versus/league/standings') {
    const standings = data?.standings;
    if (!standings || !Array.isArray(standings.teams)) return null;
    if (standings.ownTeamId) {
      return standings.teams.find((t) => t.id === standings.ownTeamId) || null;
    }
    return null;
  }
  const own = data?.league?.ownTeam || data?.head?.ownTeam || null;
  if (own) return own;
  if (Array.isArray(data?.league?.teams) && playerId) {
    return data.league.teams.find((t) => t.ownerId === playerId) || null;
  }
  return null;
}

async function fetchYffmTeamMeta(originUrl, playerId, accountToken) {
  if (!playerId || !accountToken) return {};
  for (const pathname of ['/api/versus/league/standings', '/api/versus/league']) {
    try {
      const url = new URL(pathname, originUrl);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(pathname.endsWith('/standings') ? 5000 : 7000),
        body: JSON.stringify({ playerId, accountToken })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const ownTeam = extractTeamFromResponse(pathname, data, playerId);
      if (!ownTeam) continue;
      const equipped = ownTeam.equippedClubBadge || ownTeam.equippedBadge || null;
      const badge = mapYffmBadgeUrl(equipped?.imageUrl, originUrl);
      const clubName = typeof ownTeam.name === 'string' ? ownTeam.name.trim().slice(0, 20) : '';
      return {
        ...(badge ? { badge } : {}),
        ...(clubName ? { clubName } : {})
      };
    } catch {
      // Optional visual metadata: never block login on upstream failure
    }
  }
  return {};
}

export function profiles(_legacyFile, origin) {
  let effectiveOrigin;
  if (origin !== undefined) {
    effectiveOrigin = origin === 'demo' ? '' : String(origin).trim();
  } else {
    const envOrigin = String(process.env.YFFM_ORIGIN ?? '').trim();
    effectiveOrigin = envOrigin === 'demo' ? '' : envOrigin || DEFAULT_YFFM_ORIGIN;
  }

  const sessions = new Map();
  const friendsCache = new Map();
  const read = (u) => ({
    name: u.name,
    ...(u.badge ? { badge: u.badge } : {}),
    ...(u.clubName ? { clubName: u.clubName } : {})
  });

  const activeOnlineIds = () => {
    const now = Date.now();
    const ids = new Set();
    for (const v of sessions.values()) {
      if (v.exp > now) ids.add(v.id);
    }
    return ids;
  };

  return {
    close: () => {
      sessions.clear();
      friendsCache.clear();
    },
    mode: effectiveOrigin ? 'account' : 'demo',
    origin: effectiveOrigin || null,
    async login(b) {
      let u;
      if (effectiveOrigin) {
        const account = String(b.name ?? '').trim();
        const password = typeof b.password === 'string' ? b.password : '';
        if (!account || !password) throw Error('请输入账号和密码');
        const url = new URL('/api/versus/login', effectiveOrigin);
        if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
          throw Error('身份服务需要 HTTPS');
        }
        let res;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ nickname: account, password })
          });
        } catch {
          throw Error('无法连接 YFFM 正式服，请稍后重试');
        }
        let data = {};
        try {
          data = await res.json();
        } catch {}
        if (!res.ok || !data.ok || !data.profile?.id) {
          throw Error(data.error || '账号或密码错误');
        }
        const teamMeta = await fetchYffmTeamMeta(url.origin, data.profile.id, data.accountToken);
        u = {
          id: url.origin + '/' + data.profile.id,
          playerId: String(data.profile.id),
          origin: url.origin,
          accountToken: typeof data.accountToken === 'string' ? data.accountToken : '',
          name: String(data.profile.nickname || account).trim(),
          ...teamMeta
        };
      } else {
        const name = String(b.name || '').trim().slice(0, 18);
        if (!name) throw Error('请输入账号');
        u = { id: 'demo/' + name, name };
      }

      const session = randomUUID();
      const now = Date.now();
      for (const [k, v] of sessions) {
        if (v.exp < now) sessions.delete(k);
      }
      sessions.set(session, { ...u, exp: now + 86400000 });
      return { ...read(u), session };
    },
    user(b) {
      const u = sessions.get(b.session);
      return u && u.exp > Date.now() ? u : null;
    },
    read,
    async friends(u, { force = false } = {}) {
      const onlineIds = activeOnlineIds();
      const now = Date.now();

      if (!effectiveOrigin) {
        const activePeers = [];
        const seenNames = new Set([u.name]);
        for (const s of sessions.values()) {
          if (s.exp <= now || s.id === u.id || seenNames.has(s.name)) continue;
          seenNames.add(s.name);
          activePeers.push({
            id: s.id,
            teamId: '',
            name: s.name,
            ...(s.clubName ? { clubName: s.clubName } : {}),
            ...(s.badge ? { badge: s.badge } : {}),
            online: true
          });
        }
        const defaults = DEMO_FRIENDS.filter((f) => !seenNames.has(f.name)).map((f) => ({
          ...f,
          online: false
        }));
        return {
          friends: [...activePeers, ...defaults],
          source: 'demo',
          refreshedAt: now
        };
      }

      const cacheKey = u.id;
      const cached = friendsCache.get(cacheKey);
      if (!force && cached && now - cached.at < 60000) {
        const refreshed = cached.friends
          .map((f) => ({ ...f, online: onlineIds.has(u.origin + '/' + f.id) }))
          .sort(
            (a, b) =>
              Number(b.online) - Number(a.online) ||
              (a.division || 'Z').localeCompare(b.division || 'Z') ||
              a.name.localeCompare(b.name, 'zh-CN')
          );
        return { friends: refreshed, source: cached.source, refreshedAt: cached.at };
      }

      if (u.origin && u.playerId && u.accountToken) {
        try {
          const url = new URL('/api/versus/league', u.origin);
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ playerId: u.playerId, accountToken: u.accountToken })
          });
          if (res.ok) {
            const data = await res.json();
            const list = extractYffmFriends(data, u.origin, u.playerId, onlineIds);
            friendsCache.set(cacheKey, { at: now, source: 'yffm', friends: list });
            return { friends: list, source: 'yffm', refreshedAt: now };
          }
        } catch {
          // Graceful fallback to active sessions below
        }
      }

      const peerMap = new Map();
      for (const s of sessions.values()) {
        if (s.exp <= now || s.id === u.id || s.origin !== u.origin) continue;
        const pid = s.playerId || s.id;
        if (peerMap.has(pid)) continue;
        peerMap.set(pid, {
          id: pid,
          teamId: '',
          name: s.name,
          ...(s.clubName ? { clubName: s.clubName } : {}),
          ...(s.badge ? { badge: s.badge } : {}),
          online: true
        });
      }
      const fallback = [...peerMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      return { friends: fallback, source: 'sessions', refreshedAt: now };
    }
  };
}
