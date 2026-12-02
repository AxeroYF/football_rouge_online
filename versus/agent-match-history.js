import {visibleMatchEvent} from './match-tactics-privacy.js';
import {computeSummary, getOwnAndOppGoals, getOwnResult} from './public/club-history-core.js';

function reportTeam(team) {
  if (!team) return null;
  return {
    name:team.name, formation:team.formation, stats:team.stats,
    players:team.players?.map(({id,name,role,assignedRole,startedMatch,enteredAsSubstitute,minutesPlayed,rating,stats}) =>
      ({id,name,role,assignedRole,startedMatch,enteredAsSubstitute,minutesPlayed,rating,stats})),
  };
}

export function agentMatchHistory(service, account) {
  const history = service.clubHistoryView(account);
  const limit = 10;
  const rows = history.matches.sort((a,b) => b.playedAt - a.playedAt).slice(0,limit);
  const {total,wins,draws,losses,goalsFor,goalsAgainst} = computeSummary(rows);
  const matches = rows.map(row => {
    const side = row.venue === 'home' ? 0 : 1;
    const goals = getOwnAndOppGoals(row);
    const match = {
      id:row.id, seasonId:row.seasonId, playedAt:row.playedAt, competition:row.competition,
      competitionName:row.competitionName, round:row.round, venue:row.venue, opponent:row.opponentName,
      goalsFor:goals.own, goalsAgainst:goals.opp, result:getOwnResult(row),
      penalties:row.penalties?.label, doubleForfeit:row.doubleForfeit,
      ownPlayerStats:row.playerStats, detail:null,
    };
    if (row.hasDetail) {
      let record;
      try { record = service.historicalMatchRecord(row.id); }
      catch (error) { if (error.code !== 'MATCH_REPORT_UNAVAILABLE') throw error; }
      if (record) {
        const report = record.match.report;
        const ownSide = service.matchOwnerSide(account, record.match);
        match.detail = {
          engineVersion:report.engineVersion, halfTimeScore:report.halfTimeScore,
          own:reportTeam(report.teams?.[side]), opponent:reportTeam(report.teams?.[1-side]),
          events:report.importantEvents?.map(event => visibleMatchEvent(event, ownSide)).filter(Boolean).map(({minute,type,teamIndex,actorId,outgoingId,text,score}) =>
            ({minute,type,side:teamIndex===side?'own':teamIndex===1-side?'opponent':null,actorId,outgoingId,text,score})),
        };
      }
    }
    return match;
  });
  return {teamId:history.club.id, teamName:history.club.name, limit, summary:{total,wins,draws,losses,goalsFor,goalsAgainst}, matches};
}
