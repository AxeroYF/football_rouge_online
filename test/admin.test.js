import {REAL_PLAYERS, isXPlayer} from "../versus/player-pool.js";
import {LEAGUE_TEAM_COUNT} from "../versus/league-format.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleAdminApi } from "../versus/admin-api.js";

async function request(pathname, { method = "GET", token = "", body = {}, address = "127.0.0.1" } = {}) {
  let sent;
  const requestValue = { method, headers: token ? { authorization: `Bearer ${token}` } : {}, socket: { remoteAddress: address } };
  await handleAdminApi(requestValue, {}, pathname, async () => body, (_response, statusCode, value) => { sent = { statusCode, value }; });
  return sent;
}

test("联赛旧数据冲突时后台提供开启全新赛季的恢复入口", () => {
  const source = readFileSync(new URL("../admin/public/app.js", import.meta.url), "utf8");
  assert.match(source, /function renderLeagueRecovery\(error\)/);
  assert.match(source, /查看完全重置影响/);
  assert.match(source, /\/api\/admin\/league\/season-controls/);
  assert.match(source, /error\.status === 409 && error\.code === "YDL_SEASON_DATA_CONFLICT"/);
  assert.match(source, /function renderLeagueUnavailable\(error\)/);
  assert.match(source, /SERVICE UNAVAILABLE/);
  assert.match(source, /content-type/);
  assert.match(source, /HTTP \$\{response\.status\}/);
  assert.match(source, /league-x-growth-grant-form/);
  assert.match(source, /league-x-growth-recipient-field/);
  assert.match(source, /name="recipientMode"/);
  assert.match(source, /name="accountIds"/);
  assert.match(source, /points, recipientMode, accountIds/);
  assert.match(source, /\/api\/admin\/league\/x-growth\/grant/);
  assert.match(source, /discipline-coins/);
  assert.match(source, /\/coins\/remove/);
  assert.match(source, /\/login-cooldown/);
  assert.match(source, /\/rewards\/suspension/);
  assert.match(source, /发送全服邮件通告/);
  assert.match(source, /league-admin-mail-form/);
  assert.match(source, /\/api\/admin\/league\/mail\/broadcast/);
  assert.match(source, /league-predictions-today/);
  assert.match(source, /league-prediction-monitor/);
  assert.match(source, /预测系统监测/);
  assert.match(source, /\/api\/admin\/league\/predictions\/today/);
  assert.match(source, /今日玩家投注明细/);
  assert.match(source, /未结算本金/);
});

test("管理员后台拒绝错误密码和未授权数据访问", async () => {
  const unauthorized = await request("/api/admin/dashboard");
  assert.equal(unauthorized.statusCode, 401);
  const wrong = await request("/api/admin/login", { method:"POST", body:{ password:"wrong" } });
  assert.equal(wrong.statusCode, 401);
});

test("管理员登录后可以读取去敏玩家列表和竞技统计", async () => {
  const login = await request("/api/admin/login", { method:"POST", body:{ password:(process.env.YFFM_ADMIN_PASSWORD ?? process.env.VERSUS_ADMIN_PASSWORD ?? "local-dev-admin") }, address:"127.0.0.2" });
  assert.equal(login.statusCode, 200);
  assert.match(login.value.token, /^[A-Za-z0-9_-]+$/);
  const dashboard = await request("/api/admin/dashboard", { token:login.value.token });
  assert.equal(dashboard.statusCode, 200);
  assert.ok(Array.isArray(dashboard.value.dashboard.players));
  assert.ok(Array.isArray(dashboard.value.dashboard.formations));
  assert.ok(dashboard.value.dashboard.players.every((player) => !("token" in player)));
  const league = await request("/api/admin/league", { token:login.value.token });
  assert.equal(league.statusCode, 200);
  assert.equal(league.value.league.teams.length, LEAGUE_TEAM_COUNT);
  assert.ok(league.value.league.pools.ATT.total > 0);
  assert.equal(league.value.league.s4Assets.schemaVersion, 1);
  assert.equal(league.value.league.s4PlayerCatalog.length, REAL_PLAYERS.filter(p => !isXPlayer(p)).length);
  assert.ok(league.value.league.s4PlayerCatalog.some((player) => player.name === "梅西"));
  assert.ok(league.value.league.s4PlayerCatalog.some((player) => player.name === "梅老鼠"));
  assert.ok(Array.isArray(league.value.league.s4CardGrants));
  assert.ok(Array.isArray(league.value.league.coinGrants));
  assert.ok(Array.isArray(league.value.league.mailBroadcasts));
  const predictions = await request("/api/admin/league/predictions/today", { token:login.value.token });
  assert.equal(predictions.statusCode, 200);
  assert.match(predictions.value.predictions.dateKey, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(predictions.value.predictions.timezone, "Asia/Shanghai");
  assert.ok(Array.isArray(predictions.value.predictions.players));
  assert.equal(typeof predictions.value.predictions.totals.realizedNet, "number");
  const content = await request("/api/admin/content", { token:login.value.token });
  assert.equal(content.statusCode, 200);
  assert.equal(content.value.content.players.length, REAL_PLAYERS.filter(p => !isXPlayer(p)).length);
  assert.ok(content.value.content.traits.length > 0);
  assert.deepEqual(content.value.content.roleGroups, ["ANY", "GK", "DEF", "MID", "ATT"]);
  assert.deepEqual(content.value.content.playerRoles, ["GK", "CB", "LB", "RB", "LWB", "RWB", "DM", "AM", "LM", "RM", "ST", "LW", "RW"]);
  assert.ok(content.value.content.traits.every((trait) => !("rarity" in trait)));
  assert.ok(content.value.content.traits.filter((trait) => trait.status === "active").every((trait) => trait.rules.length > 0));
  const buffon = REAL_PLAYERS.find((entry) => entry.name === "布冯");
  assert.ok(buffon);
  const contentBuffon = content.value.content.players.find((entry) => entry.id === buffon.id);
  assert.ok(contentBuffon);
  assert.equal(contentBuffon.overall, buffon.overall);
  const player = dashboard.value.dashboard.players[0];
  if (player) {
    const detail = await request(`/api/admin/players/${encodeURIComponent(player.id)}`, { token:login.value.token });
    assert.equal(detail.statusCode, 200);
    assert.equal("token" in detail.value.player, false);
  }
  const logout = await request("/api/admin/logout", { method:"POST", token:login.value.token });
  assert.equal(logout.statusCode, 200);
  assert.equal((await request("/api/admin/dashboard", { token:login.value.token })).statusCode, 401);
});

test("后台球员数值保存以26项为权威并自动适配总评", async () => {
  const { updateYdlPlayer } = await import("../versus/ydl-content-store.js");
  const { playerOverallFromAttributes } = await import("../shared/football/schema.js");
  const player = REAL_PLAYERS.find(player => !isXPlayer(player));
  const original = structuredClone(player);
  try {
    const attributes = Object.fromEntries(Object.keys(player.attributes).map(key => [key, 61]));
    const saved = await updateYdlPlayer(player.id, { overall:99, attributes });
    assert.equal(saved.overall, playerOverallFromAttributes(attributes, player.role));
    assert.deepEqual(saved.attributes, attributes);
    assert.deepEqual(player.referenceAttributes, attributes);
  } finally { await updateYdlPlayer(player.id, original); }
});
