# 基线 B16：单题时长提升至 80 秒及 50s 主位置 / 20s 国籍渐进线索

- **基线 ID**：`career-table-B16`
- **日期**：2026-12-06
- **前置基线**：`career-table-B15`（[B15-done-podium-and-instant-crest-tooltip.md](B15-done-podium-and-instant-crest-tooltip.md)）
- **目标**：将每道题作答时长从 60 秒提升至 **80 秒**，并在服务端按倒计时严格控权释放两段渐进线索：**剩余 ≤ 50 秒** 显示球员库中的主位置，**剩余 ≤ 20 秒** 显示该球员国籍（附官方国旗图标），全程防提前剧透且不打断输入。

---

## 一、核心改动

### 1. 服务端 80 秒回合与防剧透分段线索控权（`card-catalog.js`、`engine.js`）
- **`card-catalog.js`**：新增 `playerClueMeta(id, fallbackRole)`，直接从 YFFM1 主球员库（`REAL_PLAYER_BY_ID`）读取球员主位置 `role`、中文国籍 `nationality` 与对应 `/flag/{code}` 国旗路径。
- **`engine.js`**：
  - 导出时间常量：`ROUND_MS = 80000`、`ROLE_CLUE_AT_MS = 50000`、`NATIONALITY_CLUE_AT_MS = 20000`。
  - `view(r, i, t)` 在 `play` 阶段按剩余时间严格过滤下发 `clues`：
    - `remaining > 50000`：`clues` 为 `null`（不提前下发任何位置或国籍数据）。
    - `remaining <= 50000`：解锁 `{ role }`（主位置代码，如 `ST`、`RW`、`CB`、`GK`）。
    - `remaining <= 20000`：追加 `{ nationality, flag }`（国籍中文名及可选国旗路径）。
  - 保留原有 `hint` 字段不变，与同轨迹消歧提示完全兼容。

### 2. 前端 80 秒规格同步与线索解锁动效（`index.html`、`client.js`、`style.css`）
- **`index.html`**：在 `.clue-badges` 内新增 `#timed-clues` 实时线索容器。
- **`client.js`**：
  - 将大厅、1v1 等人页的规格标与倒计时进度条基准统一更新为 **`80s` / `80000ms`**。
  - 新增 `renderTimedClues(s)`：收到主位置时展示青色徽标 `主位置 ST · 中锋`（若原同轨迹 `hint` 已含位置则自动去重），收到国籍时展示金色徽标 `[国旗] 国籍 · 阿根廷`，并在首次解锁瞬间弹出顶部轻横幅（`线索解锁 · 主位置 ...` / `线索解锁 · 国籍 ...`），全程局部更新不重建答题输入框。
- **`style.css`**：新增 `.timed-clues`、`.clue-pill.is-role`、`.clue-pill.is-nat`、`.clue-flag` 与 `clueUnlock` 入场动画。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `card-catalog.js` | 新增 `playerClueMeta()` 读取主球员库主位置、国籍与国旗 | `51026ec7b80a4f97` |
| `engine.js` | 单题时长调整为 80s，按 `<=50s` / `<=20s` 在服务端分段下发 `clues` | `67897b762d1c832e` |
| `index.html` | 轨迹标题栏新增 `#timed-clues` 容器 | `64d51213ea728554` |
| `style.css` | 新增渐进线索徽标、国旗图标与 `clueUnlock` 弹出动效 | `698d84ef8f19ca24` |
| `client.js` | 同步 `80s` 倒计时基准、渲染分段位置/国籍线索及解锁轻横幅 | `bf167b1aea2d984e` |
| `game.test.js` | 更新 80s 回合时序单测，新增 50s/20s 防剧透与分段线索解锁断言 | `18bea14d26ffceef` |
| `ui.test.js` | 新增 `#timed-clues`、`renderTimedClues`、`80000` 与 `clueUnlock` 断言 | `34b7efd4aca26da0` |

---

## 三、验证与提交

- `node --check card-catalog.js engine.js client.js game.test.js ui.test.js` 通过；沙箱内 `npm test` **15 / 17 通过**（宿主机 17 / 17）。

```powershell
cd D:\YFFM1\apps\career-table
npm test
cd D:\YFFM1
git add apps/career-table/card-catalog.js apps/career-table/engine.js apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B16-80s-timer-and-progressive-clues.md
git commit -m "feat(career-table): B16 extend round to 80s with server-gated 50s role and 20s nationality clues"
```
