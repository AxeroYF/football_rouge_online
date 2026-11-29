import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {FINAL_GAME_ATTRIBUTE_BASIS,REFERENCE_ATTRIBUTE_BASIS,TARGET_SCALED_ATTRIBUTE_BASIS} from '../shared/football/player-source-attributes.js';
import {playerOverallFromAttributes,roleGroup} from '../shared/football/schema.js';
import {correctLegacyDlcPlayer} from './player-dlc-corrections.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BASE_INPUT = path.join(ROOT, "data", "s4-player-pool-s4.json");
const DLC_INPUTS = Object.freeze([
  Object.freeze({
    input: path.join(ROOT, "data", "player-dlc-s4-final.json"),
    batch: "2026-07-31",
    idPrefix: "s4-dlc-20260731-",
    sourceUpdatedAt: "2026-07-31",
    preserveEmptySourceId: true,
  }),
  Object.freeze({
    input: path.join(ROOT, "data", "player-dlc2-s4-final.json"),
    batch: "2026-08-03",
    idPrefix: "s4-dlc2-20260803-",
    sourceUpdatedAt: "2026-08-03",
  }),
  Object.freeze({
    input: path.join(ROOT, "data", "player-dlc3-s4-final.json"),
    batch: "2026-08-08",
    idPrefix: "s4-dlc3-20260808-",
    sourceUpdatedAt: "2026-08-08",
  }),
]);
const OUTPUT_JSON = path.join(ROOT, "data", "s4-player-pool-with-dlc.json");
const OUTPUT_MODULE = path.join(ROOT, "versus", "player-pool-s4-dlc-generated.js");

const CORE_ATTRIBUTE_KEYS = Object.freeze([
  "passing", "firstTouch", "dribbling", "crossing", "finishing", "longShots", "heading", "setPieces",
  "tackling", "marking", "positioning", "vision", "decisions", "composure", "offBall", "discipline",
  "pace", "acceleration", "strength", "stamina", "agility", "jumping", "workRate", "aggression",
  "goalkeeping", "reflexes",
]);

const normalizeName = (value) => String(value ?? "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9\u4e00-\u9fff]/gi, "")
  .toLowerCase();

const basePayload = JSON.parse(await fs.readFile(BASE_INPUT, "utf8"));
const dlcBatches = await Promise.all(DLC_INPUTS.map(async (config) => ({
  ...config,
  payload: JSON.parse(await fs.readFile(config.input, "utf8")),
})));
const basePlayers = basePayload.players;
const usedIds = new Set(basePlayers.map((player) => player.id));
const replacedIds = new Set();

function matchingBasePlayer(player) {
  const sourceId = String(player.source?.id ?? "");
  const names = new Set([player.inputName, player.displayNameZh, player.sourceName].map(normalizeName).filter(Boolean));
  return basePlayers.find((candidate) => {
    if (sourceId && String(candidate.sourceId ?? "") === sourceId) return true;
    return [candidate.displayNameZh, candidate.name, candidate.displayName, candidate.sourceName]
      .map(normalizeName)
      .some((name) => name && names.has(name));
  }) ?? null;
}

function stableId(player, index, existing, config) {
  if (existing) return existing.id;
  const suppliedId = String(player.id ?? "").trim();
  if (suppliedId) {
    if (usedIds.has(suppliedId)) throw new Error(`duplicate supplied DLC id: ${suppliedId}`);
    return suppliedId;
  }
  const suffix = String(index + 1).padStart(3, "0");
  const preferred = `${config.idPrefix}${suffix}`;
  if (!usedIds.has(preferred)) return preferred;
  throw new Error(`duplicate generated DLC id: ${preferred}`);
}

function sourceId(player, index, existing, config) {
  const suppliedSourceId = existing?.sourceId ?? player.source?.id;
  if (suppliedSourceId !== null && suppliedSourceId !== undefined) {
    const normalizedSourceId = String(suppliedSourceId).trim();
    if (normalizedSourceId || config.preserveEmptySourceId) return normalizedSourceId;
  }
  return String(player.id ?? `dlc-${config.batch}-${String(index + 1).padStart(3, "0")}`);
}

function fallbackHeight(role) {
  if (role === "GK") return 190;
  if (["CB", "DM", "ST"].includes(role)) return 185;
  return 178;
}

function convertPlayer(player, index, config, sourceRankIndex) {
  const existing = matchingBasePlayer(player);
  if (existing) {
    if (replacedIds.has(existing.id)) throw new Error(`multiple DLC players matched ${existing.id}`);
    replacedIds.add(existing.id);
  }
  const id = stableId(player, index, existing, config);
  usedIds.add(id);
  player = correctLegacyDlcPlayer(player, id);
  const resolvedSourceId = sourceId(player, index, existing, config);
  const heightCm = Number(player.heightCm) >= 150 ? Number(player.heightCm) : fallbackHeight(player.role);
  const age = Number(player.age) > 0 ? Number(player.age) : 27;
  const preferredFoot = ["left", "right", "both"].includes(player.preferredFoot) ? player.preferredFoot : "right";
  const weakFoot = Number(player.weakFoot) > 0 ? Number(player.weakFoot) : 3;
  const skillMoves = Number(player.skillMoves) > 0 ? Number(player.skillMoves) : player.role === "GK" ? 1 : 3;
  const sourceDataset = player.source?.type || "S4 player DLC";
  const sourceOverall=Number(player.source?.overall);
  const referenceOverall = Number.isFinite(sourceOverall)&&sourceOverall>0 ? sourceOverall : player.overall;
  const attributeBasis=player.attributeBasis??config.payload.attributeBasis??REFERENCE_ATTRIBUTE_BASIS;
  if(![FINAL_GAME_ATTRIBUTE_BASIS,REFERENCE_ATTRIBUTE_BASIS,TARGET_SCALED_ATTRIBUTE_BASIS].includes(attributeBasis))throw new Error(`未知 DLC 属性口径：${id}`);
  if(attributeBasis===FINAL_GAME_ATTRIBUTE_BASIS&&playerOverallFromAttributes(player.attributes,player.role)!==player.overall)
    throw new Error(`DLC 最终属性与总评不符：${id}`);

  return {
    ...(existing ?? {}),
    id,
    sourceId: resolvedSourceId,
    sourceRank: existing?.sourceRank ?? 10000 + sourceRankIndex,
    sourceName: player.sourceName,
    displayName: player.displayNameZh,
    displayNameZh: player.displayNameZh,
    name: player.displayNameZh,
    isLegend: player.grade === "S",
    pool: player.pool,
    role: player.role,
    secondaryRole: player.secondaryRole,
    secondaryRoleSource: "user DLC workbook",
    sourceMainPosition: player.role,
    sourceAlternativePositions: player.secondaryRole ?? "",
    referenceOverall,
    attributeBasis,
    ...(player.dataCorrections ? {dataCorrections:player.dataCorrections} : {}),
    suggestedOverall: player.overall,
    suggestedGrade: player.grade,
    nationality: player.nationality,
    club: player.club,
    league: existing?.league ?? "",
    heightCm,
    age,
    preferredFoot,
    weakFoot,
    skillMoves,
    attributes: { ...player.attributes },
    eafcReferenceAttributes: null,
    referenceAttributes: { ...player.attributes },
    sourceUrl: player.source?.url ?? "",
    sourceDataset,
    sourceUpdatedAt: config.sourceUpdatedAt,
    sourceLicense: existing?.sourceLicense ?? "",
    reviewStatus: "用户 DLC 最终确认",
    userWorkbookEdited: true,
    userWorkbookNameEdited: true,
    sourceNationality: player.nationality,
    sourceClub: player.club,
    localizationMethod: "user-dlc-workbook",
    localizationConfidence: "high",
    localizationNote: player.source?.note ?? "",
    isDlc: true,
    dlcBatch: config.batch,
  };
}

const dlcPlayers = [];
const batchSummaries = [];
let globalIndex = 0;
for (const config of dlcBatches) {
  const players = config.payload.players.map((player, index) => convertPlayer(player, index, config, globalIndex++));
  dlcPlayers.push(...players);
  batchSummaries.push({ batch:config.batch, entries:players.length });
}
const mergedPlayers = [
  ...basePlayers.filter((player) => !replacedIds.has(player.id)),
  ...dlcPlayers,
];

const invalid = [];
for (const player of dlcPlayers) {
  if (!["GK", "DEF", "MID", "ATT"].includes(player.pool)) invalid.push(`${player.id}:pool`);
  if (roleGroup(player.role) !== player.pool) invalid.push(`${player.id}:role-pool-mismatch`);
  if (!["S", "A", "B", "C"].includes(player.suggestedGrade)) invalid.push(`${player.id}:grade`);
  if (!player.displayNameZh || !player.sourceName || !player.nationality || !player.club) invalid.push(`${player.id}:identity`);
  if (player.heightCm < 150 || player.heightCm > 210) invalid.push(`${player.id}:height`);
  for (const key of CORE_ATTRIBUTE_KEYS) {
    const value = Number(player.attributes[key]);
    if (!Number.isFinite(value) || value < 1 || value > 99) invalid.push(`${player.id}:${key}`);
  }
}
if (invalid.length) throw new Error(`invalid DLC players: ${invalid.join(", ")}`);
if (new Set(mergedPlayers.map((player) => player.id)).size !== mergedPlayers.length) throw new Error("merged player IDs must be unique");

const output = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: {
    base: path.relative(ROOT, BASE_INPUT).replaceAll("\\", "/"),
    dlc: DLC_INPUTS.map((config) => path.relative(ROOT, config.input).replaceAll("\\", "/")),
  },
  summary: {
    basePlayers: basePlayers.length,
    dlcEntries: dlcPlayers.length,
    dlcBatches: batchSummaries,
    updatedPlayers: replacedIds.size,
    addedPlayers: dlcPlayers.length - replacedIds.size,
    mergedPlayers: mergedPlayers.length,
  },
  coreAttributeKeys: CORE_ATTRIBUTE_KEYS,
  players: mergedPlayers,
};

await fs.writeFile(OUTPUT_JSON, `${JSON.stringify(output, null, 2)}\n`, "utf8");
await fs.writeFile(
  OUTPUT_MODULE,
  `// Generated by devtool/import-player-dlc-to-s4.js.\nexport const S4_DLC_PLAYER_DATABASE = Object.freeze(${JSON.stringify(dlcPlayers, null, 2)});\n`,
  "utf8",
);

console.log(JSON.stringify({
  ...output.summary,
  updated: dlcPlayers.filter((player) => replacedIds.has(player.id)).map((player) => ({ id:player.id, name:player.displayNameZh })),
  grades: Object.fromEntries(["S", "A", "B", "C"].map((grade) => [grade, mergedPlayers.filter((player) => player.suggestedGrade === grade).length])),
  pools: Object.fromEntries(["GK", "DEF", "MID", "ATT"].map((pool) => [pool, mergedPlayers.filter((player) => player.pool === pool).length])),
}, null, 2));
