export const SWISS_CUP_FORMAT = 'swiss-16-three-wins-v1';
export const QUARTER_SEEDS = [[1,8],[4,5],[2,7],[3,6]];

export function swissStandings(rows, rounds) {
  const teams = new Map(rows.map(row => [row.id, row]));
  const opponentRates = new Map(rows.map(row => [row.id, []]));
  for (const round of rounds) for (const f of round.fixtures) {
    if (!f.matchId) continue;
    for (const [id, other] of [[f.homeId,f.awayId],[f.awayId,f.homeId]]) {
      const opponent = teams.get(other);
      opponentRates.get(id).push(opponent.won / Math.max(1,opponent.played));
    }
  }
  for (const row of rows) {
    const rates = opponentRates.get(row.id);
    row.opponentRate = rates.reduce((a,b)=>a+b,0) / Math.max(1,rates.length);
  }
  return rows.sort((a,b) => (a.swissSeed ?? 99)-(b.swissSeed ?? 99) ||
    Number(a.status==='eliminated')-Number(b.status==='eliminated') ||
    b.won-a.won || a.lost-b.lost || Math.round((b.opponentRate-a.opponentRate)*1e8) ||
    (b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst) || b.goalsFor-a.goalsFor || a.seed-b.seed)
    .map((row,i)=>({...row,rank:i+1}));
}

// A complete matching avoids a repeat forced by an unlucky greedy first choice.
function pairGroup(ids, previous) {
  if (!ids.length) return [];
  const [first,...rest] = ids;
  let best, minimum = Infinity;
  for (const second of rest) {
    const cost = previous(first,second);
    if (cost >= minimum) continue;
    const tail = pairGroup(rest.filter(id=>id!==second),previous);
    const score = cost + tail.reduce((sum,[a,b])=>sum+previous(a,b),0);
    if (score < minimum) { minimum=score; best=[[first,second],...tail]; }
    if (!minimum) break;
  }
  return best;
}

export function swissPairs(cup, teams, shuffled) {
  const history = cup.swissRounds.flatMap(r=>r.fixtures);
  if (!history.length) {
    const top = shuffled.filter(id=>teams.find(t=>t.id===id).division==='A');
    const second = shuffled.filter(id=>!top.includes(id));
    if (top.length===second.length) return top.map((id,i)=>i%2?[second[i],id]:[id,second[i]]);
  }
  const groups = new Map();
  const homes = new Map();
  for (const f of history) homes.set(f.homeId,(homes.get(f.homeId)??0)+1);
  for (const id of shuffled) {
    const t=cup.table[id], wins=t.won+(t.drawAdvance??0), losses=t.played-wins;
    if (wins>=3 || losses>=3) continue;
    const key=wins+'-'+losses;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(id);
  }
  const repeats=(a,b)=>history.filter(f=>f.homeId===a&&f.awayId===b||f.homeId===b&&f.awayId===a).length;
  return [...groups.values()].flatMap(group=>{
    if (group.length%2) throw Error('瑞士轮战绩组人数异常');
    return pairGroup(group,repeats).map(([a,b])=>(homes.get(a)??0)>(homes.get(b)??0)?[b,a]:[a,b]);
  });
}
