# B19 · 559 人双维度难度与出生年代题库池

`career-table-B19` · 2026-12-06 · 接续 [B18](B18-effective-yffm-roles.md)

## 改动目标与边界

在完整保留 B18 主位置校准（`research/primary-roles.json` ↔ `released.json` 启动强一致）的前提下，为「猜球员」559 人题库引入**知名度难度**与**球员出生年代**两套正交筛选维度，并接入大厅开房配置与局内题库展示：

1. **新增独立数据与校验模块（未改写 `released.json`、`research/primary-roles.json` 或 `research/release.mjs`）**：
   - `pools.json`：记录全部 559 名发布球员的 `fame`（`T1`–`T4`）、精确 `birthYear` 与 `decade`（`pre60` / `60s` / `70s` / `80s` / `90s` / `00s`）。
   - `pools.js`：启动时强制校验 `pools.json` 覆盖 `bank` 中每一名球员且枚举合法；提供 `normalizePool`、`filterBank`、`poolSummary` 与面向前端的 `poolCatalog`（仅返回 4×6 人数矩阵与预设元数据，不暴露球员 ID 或答案）。
   - **知名度 4 档（累计池）**：
     - `简单`（`T1` 国民超巨，137 人）
     - `标准`（`T1+T2` 热门球星，285 人，大厅默认）
     - `困难`（`T1–T3` 资深球迷，429 人）
     - `全库`（`T1–T4` 559 全池）
   - **出生年代 6 档（支持全年代或自由多选，与知名度可独立或叠加）**：
     - `60前`（39 人）· `60后`（26 人）· `70后`（81 人）· `80后`（89 人）· `90后`（234 人）· `00后`（90 人）
2. **对局引擎与 HTTP 协议扩展**：
   - `engine.js`：`room(code, poolInput)` 校验并规范化房间题库配置（缺省仍为全库全年代，兼容旧调用），要求命中人数 `>= 5`；`act(..., 'ready')` 严格在 `filterBank(r.pool)` 子集内洗牌抽取 5 名不同球员；`view()` 返回 `pool` 摘要对象（`fame / fameLabel / decades / decadeLabel / label / count`）。
   - `server.js`：`action: 'mode'` 新增 `pools: poolCatalog()`；`action: 'create'` 透传 `b.pool`。
3. **大厅开房器与局内题库标签**：
   - `client.js` / `style.css`：在大厅「创建对战房间」卡片内新增紧凑双行胶囊选择器（知名度单选 + 出生年代多选，右上角实时计算命中题数，命中不足 5 题自动禁用创建按钮）；等待区顶栏、对战计分板中枢与终场战报顶栏同步展示当前房间的题库标签。

## 不变量与协议契约

- B18 的主位置强一致校验（`bank.js`、`card-catalog.js`、`research/primary-roles.json`、`released.json`）保持零改动。
- `/api` `mode` 返回的 `pools` 不包含 `players` 字典、别名或步骤，防止题库泄露。
- 所有 4 档累计知名度 × 任意单个年代组合的最小池容量为 8 人（`简单 + 60前`），天然满足 5 轮不重复抽题；服务端仍强制兜底 `count >= 5`。

## 验证结果

- `npm test`（完整工作区）：**24 / 24 全部通过，0 失败，0 跳过**，包含：
  - B18 独立主位置重建校验（对比 `../../data/production/worlds/season-01/`）
  - B19 新增全库 559 人覆盖与双维度精确计数测试（`game.test.js`、`pools.test.js`）
  - B19 HTTP 建房→入房→开赛端到端题库筛选测试（`pools.test.js`）
  - 前端 `mode.pools` 契约、防泄露与样式/脚本标记校验（`ui.test.js`）

## 文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `pools.json` | `4be465856cb178c5` |
| `pools.js` | `edd3a647f84e04b1` |
| `engine.js` | `96a423bee6d09e38` |
| `server.js` | `f68db3f506a54f52` |
| `client.js` | `ce1d5b3a8fb8c045` |
| `style.css` | `4a7abaa36f8bea16` |
| `game.test.js` | `1b2f3f7062b3cbb1` |
| `pools.test.js` | `a01077886eb99e8c` |
| `ui.test.js` | `7a6e4f3331cece59` |
| `FRONTEND_HANDOFF.md` | `93668c074054b4dc` |
| `baselines/INDEX.md` | `5cf86d4c97530e9f` |

## 建议 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/pools.json apps/career-table/pools.js apps/career-table/engine.js apps/career-table/server.js apps/career-table/client.js apps/career-table/style.css apps/career-table/game.test.js apps/career-table/pools.test.js apps/career-table/ui.test.js apps/career-table/FRONTEND_HANDOFF.md apps/career-table/baselines/INDEX.md apps/career-table/baselines/B19-difficulty-and-decade-pools.md
git commit -m "feat(career-table): add fame and birth-decade pool selection (B19)"
```
