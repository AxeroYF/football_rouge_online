import fs from 'node:fs';
import { bank } from './bank.js';

export const MIN_POOL_SIZE = 5;

export const FAME_TIERS = ['T1', 'T2', 'T3', 'T4'];

export const FAME_PRESETS = [
  { id: 'easy', label: '简单', sub: '国民超巨', tiers: ['T1'] },
  { id: 'standard', label: '标准', sub: '热门球星', tiers: ['T1', 'T2'] },
  { id: 'hard', label: '困难', sub: '资深球迷', tiers: ['T1', 'T2', 'T3'] },
  { id: 'all', label: '全库', sub: '559全池', tiers: ['T1', 'T2', 'T3', 'T4'] }
];

export const DECADES = [
  { id: 'pre60', label: '60前' },
  { id: '60s', label: '60后' },
  { id: '70s', label: '70后' },
  { id: '80s', label: '80后' },
  { id: '90s', label: '90后' },
  { id: '00s', label: '00后' }
];

const FAME_BY_ID = new Map(FAME_PRESETS.map((p) => [p.id, p]));
const DECADE_BY_ID = new Map(DECADES.map((d) => [d.id, d]));
const DECADE_ORDER = DECADES.map((d) => d.id);

const rawPools = JSON.parse(fs.readFileSync(new URL('./pools.json', import.meta.url), 'utf8'));
const playerMap = rawPools?.players || {};

// Strict startup integrity check: every released player must have valid fame + decade metadata
for (const q of bank) {
  const entry = playerMap[q.id];
  if (
    !entry ||
    !FAME_TIERS.includes(entry.fame) ||
    !DECADE_BY_ID.has(entry.decade) ||
    !Number.isInteger(entry.birthYear)
  ) {
    throw Error('Missing or invalid pool metadata: ' + q.id);
  }
}

export function poolMeta(id) {
  return playerMap[id] || null;
}

const matrix = {};
for (const tier of FAME_TIERS) {
  matrix[tier] = {};
  for (const dec of DECADE_ORDER) matrix[tier][dec] = 0;
}
for (const q of bank) {
  const { fame, decade } = playerMap[q.id];
  matrix[fame][decade]++;
}

export function normalizePool(input) {
  if (input == null) {
    return { fame: 'all', decades: [] };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw Error('无效的题库配置');
  }

  const fame = input.fame == null || input.fame === '' ? 'all' : String(input.fame);
  if (!FAME_BY_ID.has(fame)) {
    throw Error('未知的难度档位');
  }

  let decades = [];
  if (input.decades != null) {
    if (!Array.isArray(input.decades)) {
      throw Error('无效的年代配置');
    }
    const picked = new Set();
    for (const raw of input.decades) {
      const code = String(raw);
      if (!DECADE_BY_ID.has(code)) throw Error('未知的球员年代');
      picked.add(code);
    }
    // Empty or selecting all 6 decades normalizes to [] (all decades)
    if (picked.size > 0 && picked.size < DECADE_ORDER.length) {
      decades = DECADE_ORDER.filter((id) => picked.has(id));
    }
  }

  return { fame, decades };
}

export function filterBank(pool) {
  const norm = normalizePool(pool);
  const preset = FAME_BY_ID.get(norm.fame);
  const tierSet = new Set(preset.tiers);
  const decadeSet = norm.decades.length ? new Set(norm.decades) : null;
  return bank.filter((q) => {
    const meta = playerMap[q.id];
    if (!tierSet.has(meta.fame)) return false;
    if (decadeSet && !decadeSet.has(meta.decade)) return false;
    return true;
  });
}

export function formatDecadesLabel(decades) {
  if (!decades || !decades.length || decades.length === DECADE_ORDER.length) {
    return '全年代';
  }
  const labels = decades.map((id) => DECADE_BY_ID.get(id)?.label || id);
  if (labels.length <= 3) return labels.join('/');
  return `${labels.slice(0, 2).join('/')}等${labels.length}档`;
}

export function poolSummary(pool) {
  const norm = normalizePool(pool);
  const preset = FAME_BY_ID.get(norm.fame);
  const activeDecades = norm.decades.length ? norm.decades : DECADE_ORDER;
  let count = 0;
  for (const tier of preset.tiers) {
    for (const dec of activeDecades) {
      count += matrix[tier][dec];
    }
  }
  const decadeLabel = formatDecadesLabel(norm.decades);
  const label = `${preset.label} · ${decadeLabel}`;
  return {
    fame: norm.fame,
    fameLabel: preset.label,
    decades: norm.decades,
    decadeLabel,
    label,
    count
  };
}

export function poolCatalog() {
  return {
    minSize: MIN_POOL_SIZE,
    defaultCreate: { fame: 'standard', decades: [] },
    famePresets: FAME_PRESETS.map(({ id, label, sub, tiers }) => ({ id, label, sub, tiers })),
    decades: DECADES.map(({ id, label }) => ({ id, label })),
    matrix
  };
}
