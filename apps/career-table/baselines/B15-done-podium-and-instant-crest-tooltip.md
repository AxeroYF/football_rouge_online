# 基线 B15：视觉收口——1v1 赛后战报颁奖台、五题盾形卡复盘与队徽即时浮层

- **基线 ID**：`career-table-B15`
- **日期**：2026-12-06
- **前置基线**：`career-table-B14`（[B14-larger-transparent-crests-and-clean-stadium.md](B14-larger-transparent-crests-and-clean-stadium.md)）
- **目标**：完成前端全流程视觉收口——将终场结算页升级为与 B10–B14 一脉相承的 1v1 赛后战报台与五题盾形卡复盘，并将轨迹队徽的俱乐部名称提示从延迟的原生 `title` 升级为桌面悬停/手机点按即时轻浮层。

---

## 一、核心改动

### 1. 终场结算页重做为「1v1 赛后战报台」（`phase === 'done'`）
- **`server.js`**：
  - 仅在 `snapshot.phase === 'done'` 时为 `history[]` 的 5 道已揭晓题目补全官方盾形卡元数据（`card: enrichCard(...)`），作答阶段不泄露任何额外信息。
- **`client.js` & `style.css`**：
  - `done` 阶段隐藏顶部重复记分牌（`#match`），聚焦展示 **`.done-podium` 赛后战报台**：
    - 顶栏显示 `FT · 终场战报`、5 轮胜负进度点（`.round-pips`）与结果徽标（`胜利` / `平局` / `惜败`）。
    - 中央 1v1 对阵终场比分台：展示双方 YFFM 球队徽章头像、经理名、俱乐部名、大号终场比分（如 `3 : 2`），胜者阵营亮起金色高光边框与 `胜者` 徽标；对手点击「再来一局」后即时亮起 `已准备再战 ✓`。
    - 底部操作区集成 `#ready`（再来一局）、`#copy`（复制邀请码）、`#copy-link`（复制邀请链接）与 `#back`（返回大厅）。
  - **五题盾形卡复盘（`.done-recap` / `.history-list`）**：
    - 保留精确 5 项 `#panel li` 列表，每行展示轮次号、`S/A/B/C` 等级徽标、球员名、位置与总评，以及清晰的得分归属标签（`你 +1` / `对手 +1` / `无人得分`）。
    - 点开任意一轮即展开该球员的 **YFFM1 官方盾形球员卡（`size-recap`, `112px`）** 与双方本轮出招记录。

### 2. 轨迹队徽即时浮层（`.step-tip`）
- **`client.js` & `style.css`**：
  - 移除延迟的浏览器原生 `title`，为每站 `.step` 节点增加 `tabindex="0"` 与自定义 `.step-tip` 轻浮层。
  - 桌面端鼠标悬停或键盘聚焦、移动端单指轻点即刻在卡片上方浮现高对比俱乐部中文名（0.14s 丝滑弹出），点击空白处自动收起；默认状态下界面保持零常驻冗余文字。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `server.js` | `done` 阶段为 `history[]` 补全 `enrichCard()` 官方盾牌卡数据 | `e22717ef27aa8d8b` |
| `client.js` | 实现 `renderDoneStage` 赛后战报台、五题盾牌卡复盘与 `.step-tip` 点按/悬停浮层 | `678d9d28a53a0532` |
| `style.css` | 1v1 赛后战报台、五题盾牌卡复盘、即时队徽浮层及 360px 移动端适配 | `71198db8bba4c2af` |
| `ui.test.js` | 新增 `.done-podium`、`.step-tip`、`.size-recap` 与 `renderDoneStage` 契约断言 | `4efdc69dac3c3556` |

---

## 三、验证与提交

- `node --check server.js client.js ui.test.js` 通过；沙箱内 `npm test` **15 / 17 通过**（宿主机 17 / 17）。

```powershell
cd D:\YFFM1\apps\career-table
npm test
cd D:\YFFM1
git add apps/career-table/server.js apps/career-table/client.js apps/career-table/style.css apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B15-done-podium-and-instant-crest-tooltip.md
git commit -m "feat(career-table): B15 redesign post-match podium with shield card recap and instant crest tooltips"
```
