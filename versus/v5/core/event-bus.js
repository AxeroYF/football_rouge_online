// Plugin membership and listener order belong to the versioned kernel.
// Only plain match state is serialized. Restore attaches the same listeners.
const bindings = new WeakMap();

export function createEventBus(plugins) {
  const listeners = new Map(), ids = new Set();
  for (const {id, hooks} of plugins) {
    if (!id || ids.has(id)) throw new Error('V5 插件 ID 重复或缺失');
    ids.add(id);
    for (const [name, listener] of Object.entries(hooks)) {
      if (typeof listener !== 'function' || listener.constructor.name === 'AsyncFunction') throw new Error('V5 插件必须同步执行');
      if (!listeners.has(name)) listeners.set(name,[]);
      listeners.get(name).push(listener);
    }
  }
  return Object.freeze({
    attach(match) {bindings.set(match,listeners); return match;},
  });
}

export function dispatch(name, match, payload) {
  const listeners = bindings.get(match);
  if (!listeners) throw new Error('V5 比赛未绑定版本插件');
  const list = listeners.get(name);
  if (list) for (const handler of list) handler(match,payload);
}
