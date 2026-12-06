import fs from 'node:fs';

// Safely load YFFM1 official player pool, portrait crop geometry, and identity asset maps.
// Falls back cleanly when running in an isolated sub-directory sandbox without parent repo access.
const load = async (specifier) => {
  try {
    return await import(specifier);
  } catch {
    return {};
  }
};

const [poolMod, aMod, lMod, idMod, cnMod] = await Promise.all([
  load('../../versus/player-pool.js'),
  load('../../versus/public/a-player-profiles.js'),
  load('../../versus/public/legendary-profiles.js'),
  load('../../versus/public/card-identities.js'),
  load('../../versus/public/china-card-badges.js')
]);
const realById = poolMod.REAL_PLAYER_BY_ID || {};
const aProfiles = aMod.A_PLAYER_PROFILE_BY_PLAYER_ID || {};
const legendProfiles = lMod.LEGENDARY_PROFILE_BY_PLAYER_ID || {};
const cardNationalities = idMod.CARD_NATIONALITIES || {};
const cardClubBadges = {...idMod.CARD_CLUB_BADGES, ...idMod.CAREER_CARD_BADGES};
const chinaCardBadges = cnMod.CHINA_CARD_BADGES || {};

const localCards = new Map();
try {
  const raw = JSON.parse(fs.readFileSync(new URL('./research/cards.json', import.meta.url), 'utf8'));
  for (const c of raw) localCards.set(c.cardId, c);
} catch {}

export const AVAILABLE_FLAGS = [
  'ar',
  'be',
  'br',
  'cn',
  'co',
  'de',
  'es',
  'fr',
  'gb-eng',
  'hr',
  'it',
  'nl',
  'pt'
];
const AVAILABLE_FLAG_SET = new Set(AVAILABLE_FLAGS);

const CLUB_COSMETICS = [
  'real-madrid', 'barcelona', 'atletico-madrid', 'sevilla', 'valencia', 'athletic-club',
  'manchester-united', 'manchester-city', 'liverpool', 'chelsea', 'arsenal', 'tottenham-hotspur',
  'bayern-munich', 'borussia-dortmund', 'bayer-leverkusen', 'rb-leipzig',
  'juventus', 'ac-milan', 'inter-milan', 'napoli', 'as-roma', 'lazio',
  'paris-saint-germain', 'marseille', 'monaco', 'lyon',
  'ajax', 'psv-eindhoven', 'feyenoord', 'benfica', 'porto', 'sporting-cp',
  'celtic', 'rangers', 'galatasaray', 'fenerbahce', 'club-brugge', 'shakhtar-donetsk',
  'dynamo-kyiv', 'red-star-belgrade', 'newcastle-united', 'aston-villa', 'everton',
  'west-ham-united', 'nottingham-forest', 'brighton', 'wolverhampton-wanderers',
  'leicester-city', 'crystal-palace', 'southampton', 'leeds-united',
  'openai', 'google'
];

const COUNTRY_COSMETICS = [
  'qatar', 'ecuador', 'senegal', 'netherlands', 'england', 'iran', 'usa', 'wales',
  'argentina', 'saudi-arabia', 'mexico', 'poland', 'france', 'australia', 'denmark',
  'tunisia', 'spain', 'costa-rica', 'germany', 'japan', 'belgium', 'canada', 'morocco',
  'croatia', 'brazil', 'serbia', 'switzerland', 'cameroon', 'portugal', 'ghana',
  'uruguay', 'south-korea', 'china', 'italy'
];

const LLM_COSMETICS = [
  'claude', 'chatgpt', 'gemini', 'deepseek', 'doubao', 'doubao-classic',
  'kimi', 'meta', 'mimo', 'glm', 'grok'
];

export function registerCardIdentityRoutes(files) {
  files.set('/logo', '../../versus/public/assets/yffm1-logo-mark.png');
  for (const id of Object.values(idMod.CAREER_CARD_BADGES || {})) {
    if (!files.has('/badge/' + id)) files.set('/badge/' + id, '../../versus/public/assets/career-badges/' + id + '.webp');
  }
  files.set('/favicon.png', '../../versus/public/favicon.png');
  files.set('/stadium', '../../versus/public/assets/stadium-home.webp');
  for (const code of AVAILABLE_FLAGS) {
    files.set('/flag/' + code, '../../versus/public/world-cup-flags/' + code + '.svg');
  }
  for (const id of CLUB_COSMETICS) {
    const rel = '../../versus/public/assets/club-badges/' + id + '.webp';
    files.set('/cosmetic/club/' + id, rel);
    if (!files.has('/badge/' + id)) files.set('/badge/' + id, rel);
  }
  for (const id of COUNTRY_COSMETICS) {
    files.set('/cosmetic/country/' + id, '../../versus/public/assets/country-badges/' + id + '.webp');
  }
  for (const slug of LLM_COSMETICS) {
    const ext = slug === 'doubao-classic' ? 'png' : 'svg';
    files.set('/cosmetic/llm/' + slug, '../../versus/public/assets/llm-badges/' + slug + '.' + ext);
  }
  for (const badgeId of new Set(Object.values(cardClubBadges))) {
    if (!files.has('/badge/' + badgeId)) {
      files.set('/badge/' + badgeId, '../../versus/public/assets/club-badges/' + badgeId + '.webp');
    }
  }
  for (const fileName of new Set(Object.values(chinaCardBadges))) {
    if (typeof fileName === 'string' && fileName) {
      const key = fileName.replace(/\.webp$/i, '');
      if (!files.has('/badge/' + key)) {
        files.set('/badge/' + key, '../../versus/public/assets/club-badges/' + fileName);
      }
    }
  }
}

// The standalone player's base pool does not include YFFM's published role edits.
// Only use the effective catalog produced by the main game's content loader.
const effectiveRoles = new Map(Object.entries(JSON.parse(
  fs.readFileSync(new URL('./research/primary-roles.json', import.meta.url), 'utf8')
).roles));
export function primaryRole(id, fallbackRole = '') {
  return effectiveRoles.get(id) || fallbackRole;
}

export function playerClueMeta(id, fallbackRole = '') {
  const real = realById[id] || null;
  const role = primaryRole(id, fallbackRole);
  const nationality = real?.nationality || '';
  const flagCode = nationality ? cardNationalities[nationality] : null;
  const flag = flagCode && AVAILABLE_FLAG_SET.has(flagCode) ? '/flag/' + flagCode : null;
  return { role, nationality, flag };
}

export function enrichCard(card, mainArt = false) {
  if (!card) return null;
  const id = card.id;
  const real = realById[id] || null;
  const local = localCards.get(id) || null;
  const legacy = legendProfiles[id] || aProfiles[id] || null;
  const selected = mainArt ? (real?.cardProfile ?? legacy) : null;
  const portraitUrl = /^\/versus\/(?:player_profiles|legendary_profile|A_profile)\/webp\/[^/?#]+\.webp(?:\?v=[a-z0-9]+)?$/i.test(selected?.imageUrl)
    ? selected.imageUrl : null;
  const crop = portraitUrl ? selected : legacy;

  const nationality = real?.nationality || '';
  const flagCode = nationality ? cardNationalities[nationality] : null;
  const flag = flagCode && AVAILABLE_FLAG_SET.has(flagCode) ? '/flag/' + flagCode : null;

  const club = real?.club || '';
  const seriesBadgeFile = Object.hasOwn(chinaCardBadges, id) ? chinaCardBadges[id] : null;
  const clubBadgeId = seriesBadgeFile
    ? seriesBadgeFile.replace(/\.webp$/i, '')
    : club
      ? cardClubBadges[club] || null
      : null;
  const clubBadge = clubBadgeId ? '/badge/' + clubBadgeId : null;

  const sourceName =
    real?.sourceName ||
    local?.sourceName ||
    '';

  const chinaSeries =
    real?.cardSeries === 'china' || Object.hasOwn(chinaCardBadges, id);

  return {
    id,
    name: card.name,
    sourceName: sourceName === card.name ? '' : sourceName,
    grade: card.grade,
    role: primaryRole(id, card.role),
    overall: real?.overall ?? null,
    nationality,
    flag,
    club,
    clubBadge,
    portrait: !!(portraitUrl || card.portrait),
    ...(portraitUrl ? { portraitUrl, legacyPortrait: !!card.portrait,
      legacyProfile: legacy ? { x: legacy.xPercent, y: legacy.yPercent, width: legacy.widthPercent } : null } : {}),
    profile: crop
      ? {
          x: crop.xPercent,
          y: crop.yPercent,
          width: crop.widthPercent
        }
      : null,
    cardSeries: chinaSeries ? 'china' : null
  };
}
