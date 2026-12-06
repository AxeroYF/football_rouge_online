// Presence is local to a published match. Multiple tabs count as one account.
export function createBroadcastAudience(now) {
  const viewers = new Map();
  const ttl = 12000;
  function prune() {
    const cutoff = now() - ttl;
    for (const [id, viewer] of viewers) {
      for (const [tab, session] of viewer.tabs) if (session.lastSeen < cutoff) viewer.tabs.delete(tab);
      if (!viewer.tabs.size) viewers.delete(id);
    }
  }
  function leave(subject, tab) {
    const viewer = viewers.get(subject);
    viewer?.tabs.delete(tab);
    if (!viewer?.tabs.size) viewers.delete(subject);
  }
  return {
    beginRead({subject, name}, tab) {
      prune();
      const viewer = viewers.get(subject) ?? {name:name || '观众', tabs:new Map()};
      viewers.set(subject, viewer);
      const session=viewer.tabs.get(tab)??{lastSeen:now(),watching:false};
      viewer.tabs.set(tab,session);
      // A completed read updates only its original tab. Exiting while it was in flight wins.
      return ()=>{session.lastSeen=now();session.watching=true;};
    },
    leave,
    snapshot(subject) {
      prune();
      const spectators = [];
      let spectatorSelfIndex = -1;
      for (const [id, viewer] of viewers) {
        if(![...viewer.tabs.values()].some(session=>session.watching))continue;
        if (id === subject) spectatorSelfIndex = spectators.length;
        spectators.push({name:viewer.name});
      }
      return {spectatorCount:spectators.length, spectators, spectatorSelfIndex};
    },
  };
}
