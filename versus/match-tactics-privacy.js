const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));

const publicPlayerFields = [
  'id','name','role','assignedRole','secondaryRole','grade','overall','club','nationality',
  'cardProfile','substitutedOut','substitutedForId','upgradeLevel','heightCm','legendary','portrait','image','cardArt','position','active',
  'startedMatch','enteredAsSubstitute','replacedOnBoard','minutesPlayed','sentOff',
  'injury','rating','stats','yellowCards','redCard',
];

const privateEvents = new Set(['tactical','tacticalAction','tacticalPlanChanged','tacticChange','cornerPlan','plan',
  'pressCoordination','pressBeaten','overlapCoordination','coverReleased','playerEffectsChanged','captainBoost']);

export function matchEventVisible(event, ownSide) {
  return !privateEvents.has(event.type) || ((ownSide === 0 || ownSide === 1) && (event.teamIndex ?? event.side) === ownSide);
}

export function visibleMatchEvent(event, ownSide) {
  if (!matchEventVisible(event, ownSide)) return null;
  const side = event.teamIndex ?? event.side;
  const isOwn = (ownSide === 0 || ownSide === 1) && side === ownSide;
  if (isOwn && privateEvents.has(event.type)) return event;
  // Regular match events can carry engine decision records. Publish the play, its
  // participants and its outcome; a keeper's save may describe the other side's corner.
  return pick(event, [
    'id','type','time','minute','tick','side','teamIndex','attackingTeamIndex','scoringSide',
    'text','importance','score','actor','actorId','actorName','assistId','opponentId','outgoingId',
    'targetId','victim','victimId','victimPosition','position','zone','bodyPart','bodyPartLabel',
    'attackType','xg','onTarget','shotXg','ownGoal','special','reason','yellowCards','cardKind',
    'foulId','sourceShotId','keeperKey','restartType','replayTime','dotReplayFrameId','eventId',
    'commentaryHidden','shootoutGoal','shootoutScore','traitId','traitOpening','traitNarration',
    'cardPoint','victimPoint','scored','goal','sponsorGoal','level','penalty','stoppageTime','shotContext','aimInside','replayEventType',
  ]);
}

// Apply at the delivery boundary, including snapshots written by older releases.
export function visibleMatch(match, ownSide = null) {
  if (!match) return match;
  const view = {...match};
  if (match.teams) view.teams = match.teams.map((team, side) => {
    if (side === ownSide) return team;
    const visible = pick(team, ['id','name','formation','score','activeCount','stats','importedLineup']);
    if (team.positions) visible.positions = Object.fromEntries(Object.entries(team.positions).map(([id, point]) => [id, point && pick(point, ['x','y'])]));
    if (team.headCoach) visible.headCoach = pick(team.headCoach, ['id','name']);
    if (team.players) visible.players = team.players.map(player => {
      const row = pick(player, publicPlayerFields);
      if (player.position) row.position = pick(player.position, ['x','y']);
      return row;
    });
    return {...visible, tacticsHidden:true};
  });
  for (const field of ['analysisTimeline','tacticalReview','engineDiagnostics','tacticalExecution','unsupportedEffects','review']) delete view[field];
  if (match.tacticalChanges) view.tacticalChanges = match.tacticalChanges.filter(change => Number.isInteger(ownSide) && change.side === ownSide);
  for (const field of ['events','importantEvents','shotEvents']) {
    if (match[field]) view[field] = match[field].map(event => visibleMatchEvent(event, ownSide)).filter(Boolean);
  }
  if (match.firstLeg) view.firstLeg = visibleMatch(match.firstLeg, ownSide);
  if (match.report) view.report = visibleMatch(match.report, ownSide);
  return view;
}

// A legacy snapshot's custom scheme name can itself describe the whole game plan.
export function mirrorOpponentName(name, schemeName) {
  const suffix = schemeName && ' · ' + schemeName;
  return suffix && name?.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

export function mirrorMailSummary(message) {
  const report = message.type === 'mirror-batch-report' && message.report;
  if (!report?.mirrorSchemeName || !message.summary || !report.opponentName) return message.summary;
  return message.summary.replace(report.opponentName, () => mirrorOpponentName(report.opponentName, report.mirrorSchemeName));
}

export function visibleMirrorReport(report) {
  if (!report || report.mirrorKind === 'system-ai') return report;
  const visible = {...report, opponentName:mirrorOpponentName(report.opponentName,report.mirrorSchemeName)};
  delete visible.mirrorSchemeName;
  if (report.tacticalProfiles) visible.tacticalProfiles = {own:report.tacticalProfiles.own};
  if (report.results) visible.results = report.results.map(result => ({
    ...result, opponent:pick(result.opponent ?? {}, ['formation','xg','shots','shotsOnTarget','possession','corners','fouls','saves','tackles','interceptions','clearances','pressuresWon','leaders']),
  }));
  return visible;
}
