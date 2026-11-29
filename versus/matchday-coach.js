import {createHash, timingSafeEqual} from 'node:crypto';
import {TEAM_DRAFT_FORMATIONS} from './public/team-draft-config.js';
import {applyPrinciplePreset, TACTICAL_PRINCIPLE_PRESETS} from './public/tactical-principles.js';
import {prematchUnavailableReason} from './public/fitness-rules.js';
import {prematchSourceRoster} from './v4-adapter/prepare-teams.js';
import {playerMatchWage} from './public/club-finance-rules.js';
import {captainLeadershipRating} from './public/captain-rules.js';
import {analyzeElevenBoardFormation} from './public/formation-rules.js';
import {PLAYER_OVERALL_ATTRIBUTE_KEYS,roleGroup} from '../shared/football/schema.js';
import {s4EffectiveOverall} from './s4-balance.js';
import {createSourceSnapshot} from './v4-adapter/source-snapshot.js';
import {coachOffseason} from './public/coach-catalog.js';

const hash = value => createHash('sha256').update(JSON.stringify(value, (_,v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v)).digest('hex');
const error = (message, statusCode = 400) => Object.assign(new Error(message), {statusCode});
const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const styles = Object.keys(TACTICAL_PRINCIPLE_PRESETS);
const interventionIntervalMs = 2 * 60 * 60 * 1000;
export const formationSlots = Object.fromEntries(Object.entries(TEAM_DRAFT_FORMATIONS).map(([formation, board]) =>
  [formation, board.map(([role], index) => role + '-' + (index + 1))]));

function fixtureBinding(seasonId, teamId, matchId, opponentId, venue, kickoffAt) {
  return hash([seasonId,teamId,matchId,opponentId,venue,kickoffAt]);
}

function pilot(league) {
  if (process.env.APP_ENV !== 'test' || !process.env.YFFM_COACH_TOKEN || !process.env.YFFM_COACH_TEAM_ID) return null;
  return league.teams.find(t => t.id === process.env.YFFM_COACH_TEAM_ID && t.name === 'ChatGPT测试队' && t.ownerId && t.ownerId === process.env.YFFM_COACH_OWNER_ID);
}

export function productionCoachRoster() {
  if(process.env.APP_ENV!=='production' || !process.env.YFFM_PRODUCTION_COACH_ROSTER)return [];
  const roster=JSON.parse(process.env.YFFM_PRODUCTION_COACH_ROSTER);
  const names=['ChatGPT测试队','Gemini测试队'];
  if(!Array.isArray(roster)||roster.length!==2 || !names.every(name=>roster.some(t=>t.name===name)) ||
    ['id','ownerId'].some(k=>new Set(roster.map(t=>t[k])).size!==2 || roster.some(t=>typeof t[k]!=='string'||!t[k].trim())))
    throw new Error('正式服教练球队配置无效');
  return roster;
}

function ownedTeam(league, identity) {
  return league.teams.find(t=>t.id===identity.id && t.ownerId===identity.ownerId && t.name===identity.name);
}

function squadView(team, competition, opponentId) {
  return prematchSourceRoster(team,competition,opponentId).map(p => {
    const fitness = p.state.fitness;
    const reason = prematchUnavailableReason(p,competition);
    const overall = s4EffectiveOverall(p, p.card);
    const keys=PLAYER_OVERALL_ATTRIBUTE_KEYS[roleGroup(p.role)] ?? [];
    return {id:p.id, name:p.name, role:p.role, secondaryRole:p.secondaryRole, overall, fitness,
      stamina:p.attributes.stamina,workRate:p.attributes.workRate,leadership:captainLeadershipRating(p),
      attributes:Object.fromEntries(keys.slice(0,3).map(key=>[key,p.attributes[key]])),
      wage:playerMatchWage(overall, team.division), available:!reason, reason};
  });
}

function validate(d, squad) {
  if (!Object.hasOwn(formationSlots, d?.formation) || !Array.isArray(d.starting_xi) || d.starting_xi.length !== 11) throw error('请选择阵型和十一名首发');
  const ids = d.starting_xi.map(p => p?.player_id);
  if (new Set(ids).size !== 11 || !ids.includes(d.captain_id) || !inRange(d.stamina_threshold, 45, 100)) throw error('首发重复、队长或体力红线无效');
  formationSlots[d.formation].forEach((slot, i) => {
    const p = squad.find(p => p.id === ids[i]);
    if (d.starting_xi[i]?.slot !== slot || !p?.available || (i === 0) !== (p.role === 'GK' || p.secondaryRole === 'GK')) throw error('槽位或球员不可用 ' + slot);
  });
  if (!styles.includes(d.tactics?.opening) || ['leading','trailing'].some(k =>
    !styles.includes(d.tactics[k]?.style) || !inRange(d.tactics[k]?.goal_diff, 1, 5))) throw error('三段战术或触发球差无效');
  return {formation:d.formation, starting_xi:ids.map((player_id,i) => ({slot:formationSlots[d.formation][i], player_id})),
    captain_id:d.captain_id, stamina_threshold:d.stamina_threshold, tactics:{opening:d.tactics.opening,
      ...Object.fromEntries(['leading','trailing'].map(k => [k, {style:d.tactics[k].style, goal_diff:d.tactics[k].goal_diff}]))}};
}

function matchScheme(receipt) {
  const d = receipt.decision, ids = d.starting_xi.map(p => p.player_id);
  const positions = Object.fromEntries(TEAM_DRAFT_FORMATIONS[d.formation].map(([,x,y],i) => [ids[i], {x,y}]));
  const tacticalPlans = {};
  for (const phase of ['opening','leading','trailing']) {
    const setting = d.tactics[phase];
    tacticalPlans[phase] = applyPrinciplePreset({positionPreset:'position1'}, phase === 'opening' ? setting : setting.style);
    if (phase !== 'opening') tacticalPlans[phase].triggerGoalDifference = setting.goal_diff;
  }
  return {id:receipt.id, preferredStarterIds:ids, positions, captainId:d.captain_id, fitnessThreshold:d.stamina_threshold, tacticalPlans};
}

// Only the snapshot passed to the V4 compiler receives the one-match scheme.
export function scheduledCoachSnapshot(source, fixtures, competition, round) {
  const snapshot = createSourceSnapshot(source);
  if(coachOffseason(source.league))return snapshot;
  const roster=productionCoachRoster();
  const managed=roster.length ? roster.map(identity=>ownedTeam(source.league,identity)) : [pilot(source.league)];
  const replacements=new Map();
  for(const team of managed){
    if (!team || team.matchdayCoach?.seasonId !== source.league.season.id) continue;
    const scheme=fixtureScheme(source,snapshot,team,fixtures,competition,round);
    if(scheme)replacements.set(team.id,{...team,lineupSchemes:[scheme],lineupSchemeAssignments:{[competition]:scheme.id}});
  }
  if(!replacements.size)return snapshot;
  const teams=source.league.teams.map(t=>replacements.get(t.id)??t);
  return createSourceSnapshot({...source, league:{...source.league, teams}});
}

function fixtureScheme(source,snapshot,team,fixtures,competition,round) {
  const f = fixtures.find(f => [f.homeId,f.awayId].includes(team.id));
  if (!f) return null;
  const matchId = competition === 'cup' ? 'cup:' + f.id : ['league',source.league.season.id,round,team.id].join(':');
  const receipt = team.matchdayCoach.receipts[matchId];
  const opponentId = team.id === f.homeId ? f.awayId : f.homeId;
  if (!receipt || receipt.teamId !== team.id || receipt.opponentId !== opponentId || receipt.ownerId !== team.ownerId) return null;
  const kickoff = competition === 'cup' ? source.league.cup.nextRoundAt : source.league.season.nextRoundAt;
  if (receipt.binding !== fixtureBinding(source.league.season.id,team.id,matchId,opponentId,team.id===f.homeId?'home':'away',kickoff)) return null;
  try { validate(receipt.decision, squadView(snapshot.teams.find(t => t.id === team.id), competition, opponentId)); }
  catch { return null; }
  return matchScheme(receipt);
}

function nextMatch(service, team) {
  const scheduled = service.teamSchedule(team.id).filter(f => ['league','cup'].includes(f.competition) && f.status === 'scheduled').sort((a,b) => a.startsAt-b.startsAt);
  return {fixture:scheduled[0], following:scheduled[1]};
}

function matchState(service, team, catalog) {
  if(coachOffseason(service.state))return {status:'offseason'};
  const {fixture:f,following} = nextMatch(service,team);
  if (!f) return null;
  const now = service.now(), lockAt = f.startsAt - 180000;
  const binding=fixtureBinding(service.state.season.id,team.id,f.id,f.opponentId,f.venue,f.startsAt);
  const receipt=team.matchdayCoach?.seasonId === service.state.season.id && team.matchdayCoach.receipts[f.id];
  const prior = receipt?.ownerId === team.ownerId && receipt.binding === binding;
  const meta = {seasonId:service.state.season.id, teamId:team.id, matchId:f.id, competition:f.competition, round:f.round,
    binding,venue:f.venue, kickoffAt:f.startsAt, lockAt, followingKickoff:following?.startsAt ?? null, serverNow:now};
  if (prior || now < f.startsAt - 600000 || now >= lockAt) return {meta, status:prior ? 'accepted' : 'closed'};
  // Shard-backed services expose tracked proxies; select only match-related inputs.
  const league = service.state;
  const loans = (league.activeLoans ?? []).filter(l=>l.status==='active' && [l.toOwnerId,l.fromOwnerId].includes(team.ownerId));
  const loanCards = new Set(loans.map(l=>l.cardId));
  const cards = Object.fromEntries(Object.entries(league.s4Assets.cards).filter(([id,c])=>c.ownerId===team.ownerId || loanCards.has(id)));
  const source = JSON.parse(JSON.stringify({season:{id:league.season.id,status:league.season.status},teams:[team],s4Assets:{cards},
    activeLoans:loans,xPlayers:league.xPlayers}));
  const own = createSourceSnapshot({league:source,...catalog}).teams[0];
  const squad = squadView(own, f.competition, f.opponentId);
  const scheme = team.lineupSchemes?.find(s => s.id === team.lineupSchemeAssignments?.[f.competition]) ?? team;
  const history = id => league.matches.filter(m => ['league','cup'].includes(m.competition) && [m.homeId,m.awayId].includes(id)).slice(-3).map(m => {
    const side = m.homeId === id ? 0 : 1, row = m.report?.teams?.[side];
    return {home:m.homeName,away:m.awayName,score:m.score,formation:row?.formation,shots:row?.stats?.shots,
      starters:row?.players?.filter(p => p.startedMatch).map(p => p.name)};
  });
  const currentFormation=analyzeElevenBoardFormation(scheme.preferredStarterIds.map(id=>({id})),scheme.positions ?? {}).name;
  const currentPlans=Object.fromEntries(['opening','leading','trailing'].map(key=>{
    const plan=scheme.tacticalPlans?.[key] ?? {};
    return [key,{tactic:plan.tactic,style:plan.style,possessionStyle:plan.possessionStyle,defensiveBlock:plan.defensiveBlock,goalDifference:plan.triggerGoalDifference}];
  }));
  return {status:'open',meta,squad,formationSlots,styles, club:{name:team.name,formation:currentFormation,plans:currentPlans,defaultXI:scheme.preferredStarterIds,captain:scheme.captainId,
    threshold:scheme.fitnessThreshold,balance:league.wallets[team.ownerId]?.balance ?? 0,
    estimatedWage:squad.filter(p => scheme.preferredStarterIds?.includes(p.id)).reduce((n,p) => n+p.wage,0),recent:history(team.id)},
    standings:service.standings(team.division).map(({id,rank,points}) => {const t=league.teams.find(t=>t.id===id);return {name:t?.name,rank,points,...t?.table};}),
    opponent:{name:f.opponentName,id:f.opponentId,recent:history(f.opponentId)}};
}

function beginIntervention(service, team, catalog) {
  if(coachOffseason(service.state))return {status:'offseason'};
  const previous = team.matchdayCoach;
  const now = service.now();
  // Older saves have only successful receipts. New saves also remember failed attempts.
  const last = previous?.intervention?.ownerId === team.ownerId ? previous.intervention.startedAt :
    Math.max(-Infinity,...Object.values(previous?.receipts ?? {}).filter(r=>r.ownerId===team.ownerId).map(r=>r.acceptedAt));
  const until = last + interventionIntervalMs;
  if (now < until) return {status:'cooldown',nextCheckInMs:until-now};
  const state = matchState(service,team,catalog);
  if (state?.status !== 'open') return state;
  if (state.meta.lockAt-state.meta.serverNow < 22000) return {status:'closed'};
  const seasonId = service.state.season.id;
  team.matchdayCoach = {seasonId,receipts:previous?.seasonId===seasonId ? previous.receipts : {},
    intervention:{ownerId:team.ownerId,startedAt:now}};
  // Claim synchronously before returning the squad to any runner, including after a restart.
  try {service.save({skipDailyBackup:true});} catch (cause) {team.matchdayCoach=previous;throw cause;}
  return {...state,nextCheckInMs:interventionIntervalMs};
}

function submitLineup(service,catalog,current,body) {
  if (!body || typeof body !== 'object' || !body.decision) throw error('缺少比赛或阵容');
  if (!current || current.id !== body.teamId || service.state.season.id !== body.seasonId || typeof body.matchId !== 'string') throw error('球队或赛季不匹配',409);
  const prior = current.matchdayCoach?.seasonId === body.seasonId && Object.hasOwn(current.matchdayCoach.receipts,body.matchId) && current.matchdayCoach.receipts[body.matchId];
  if (prior && prior.ownerId === current.ownerId && prior.binding === body.binding) {
    if (prior.requestHash !== hash(body.decision)) throw error('该场已有不同的提交',409);
    return {receipt:prior.id};
  }
  const state = matchState(service,current,catalog);
  if (state?.status !== 'open' || state.meta.matchId !== body.matchId || state.meta.binding !== body.binding || service.now() >= state.meta.lockAt) throw error('赛程已变更或不在提交窗口',409);
  const decision = validate(body.decision,state.squad);
  const receipt = {id:'coach-'+hash([body.binding,decision]).slice(0,24),binding:body.binding, requestHash:hash(body.decision),
    opponentId:state.opponent.id,teamId:current.id,ownerId:current.ownerId,acceptedAt:service.now(),decision};
  const previous = current.matchdayCoach;
  const receipts = previous?.seasonId === body.seasonId ? previous.receipts : {};
  current.matchdayCoach = {...previous,seasonId:body.seasonId,receipts:{...receipts,[body.matchId]:receipt}};
  try { service.save({skipDailyBackup:true}); } catch (cause) {current.matchdayCoach=previous; throw cause;}
  return {receipt:receipt.id};
}

// Production calls stay inside the game process. The public origin has no coaching credentials.
export function productionCoachRequest(service,catalog,identity,endpoint,body) {
  const team=productionCoachRoster().some(t=>t.id===identity.id && t.ownerId===identity.ownerId && t.name===identity.name)
    && ownedTeam(service.state,identity);
  if(!team)throw error('正式服托管球队身份不匹配',409);
  if(endpoint==='matchday-intervention')return {state:beginIntervention(service,team,catalog)};
  if(endpoint==='lineup')return submitLineup(service,catalog,team,body);
  throw error('未知教练操作',404);
}

export async function handleCoachApi(service, catalog, request, response, pathname, readJson, sendJson) {
  const send = (status, body) => sendJson(response,status,body);
  const team = pilot(service.state);
  if (!team) return send(404,{error:'教练试点未启用'});
  if (!timingSafeEqual(Buffer.from(hash(request.headers.authorization ?? '')),Buffer.from(hash('Bearer '+process.env.YFFM_COACH_TOKEN)))) return send(401,{error:'球队令牌无效'});
  try {
    if (pathname === '/api/bot/v1/matchday-state' && request.method === 'GET') return send(200,{state:matchState(service,team,catalog)});
    if (pathname === '/api/bot/v1/matchday-intervention' && request.method === 'POST') return send(200,{state:beginIntervention(service,team,catalog)});
    if (pathname !== '/api/bot/v1/lineup' || request.method !== 'POST') return send(404,{error:'未知教练接口'});
    const body = await readJson(request);
    return send(200,submitLineup(service,catalog,pilot(service.state),body));
  } catch (cause) {return send(cause.statusCode ?? 500,{error:cause.statusCode ? cause.message : '教练服务处理失败'});}
}

