// Accept a side from the Patch 31 adapter's pre-kickoff compileRealMatch output.
export function teamFeatures(team) {
  if (team.players.length !== 11) throw Error('Expected eleven starters');
  const features = {};
  const add = (name, value) => {
    if (!Number.isFinite(value)) throw Error('Invalid feature: ' + name);
    features[name] = (features[name] ?? 0) + value;
  };
  for (const p of team.players) {
    const band = p.role === 'GK' ? 'keeper' : ['CB','LB','RB','LWB','RWB'].includes(p.role)
      ? 'defence' : ['DM','CM','AM','LM','RM'].includes(p.role) ? 'midfield' : 'attack';
    add(band + '.count', 1);
    const values = {...p.attributes, overall:p.overall, height:p.heightCm, fitness:p.fitness,
      fit:p.positionFitByRole[p.role] ?? 0, x:p.anchor.x, y:p.anchor.y,
      upgrade:p.upgradeLevel ?? 0, traits:p.traitDefinitions?.length ?? 0};
    for (const [key,value] of Object.entries(values)) add(band + '.mean.' + key, value);
    add('role.' + p.role, 1);
    for (const phase of ['normal','leading','trailing']) {
      const duty = p.dutyPlans?.[phase];
      if (typeof duty === 'string') add('duty.' + phase + '.' + p.role + '.' + duty, 1);
    }
  }
  for (const k of Object.keys(features)) {
    if (k.includes('.mean.')) features[k] /= features[k.split('.')[0] + '.count'];
  }
  for (const [phase,plan] of Object.entries({normal:team.tactics,...team.compiledPlans})) {
    for (const [key,value] of Object.entries(plan)) {
      if (key === 'name') continue;
      if (typeof value === 'number') add(phase + '.' + key, value);
      if (typeof value === 'boolean') add(phase + '.' + key, Number(value));
      if (typeof value === 'string') add(phase + '.' + key + '=' + value, 1);
    }
  }
  for (const [phase,trigger] of Object.entries(team.scoreTriggers ?? {})) {
    for (const [key,value] of Object.entries(trigger)) {
      if (typeof value === 'number') add(phase + '.trigger.' + key, value);
    }
  }
  return features;
}
