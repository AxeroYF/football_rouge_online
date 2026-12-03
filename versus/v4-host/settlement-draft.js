import {snapshotForReset, trackedRawReference} from '../league-shard-store.js';
import {deferredReport} from '../infrastructure/lazy-match-report.js';

// Settlement methods mutate ordinary objects. Copy a top-level field on first
// access, and keep unopened historical reports backed by their immutable shards.
export function settlementDraft(current) {
  const base = trackedRawReference(current);
  const league = {};
  function materialize(key, value) {
    Object.defineProperty(league, key, {value, enumerable:true, writable:true, configurable:true});
    return value;
  }
  for (const key of Object.keys(base)) {
    Object.defineProperty(league, key, {
      enumerable:true, configurable:true,
      get() { return materialize(key, snapshotForReset(base[key])); },
      set(value) { materialize(key, value); },
    });
  }

  function changes() {
    const updates = [];
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(league))) {
      if ('value' in descriptor && (!sameFiniteValue(base[key], descriptor.value) || !Object.hasOwn(base, key))) {
        updates.push([key, descriptor.value]);
      }
    }
    const removed = Object.keys(base).filter(key => !Object.hasOwn(league, key));
    // Validation completes before changing the live service. Assign through its
    // normal tracker so the shard writer sees exactly the affected scopes.
    return state => {
      for (const [key, value] of updates) state[key] = value;
      for (const key of removed) delete state[key];
    };
  }
  return {league, changes};
}

function sameFiniteValue(before, after) {
  if (typeof after === 'number' && !Number.isFinite(after)) throw new Error('隔离结算存在非有限数值');
  if (before === after) return true;
  if (after === null || typeof after !== 'object') return false;

  const keys = Object.keys(after);
  const comparable = before !== null && typeof before === 'object' && Array.isArray(before) === Array.isArray(after);
  let equal = comparable && keys.length === Object.keys(before).length && (!Array.isArray(after) || before.length === after.length);
  const deferred = deferredReport(after);
  for (const key of keys) {
    if (key === 'report' && deferred && deferredReport(before)?.reference === deferred.reference) continue;
    const exists = comparable && Object.hasOwn(before, key);
    // Continue after finding differences: every newly produced number must be finite.
    if (!sameFiniteValue(exists ? before[key] : undefined, after[key]) || !exists) equal = false;
  }
  return equal;
}
