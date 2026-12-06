# 基线 B04：移除多余小字描述，界面极简化

- **基线编号**：`B04`（对外基线 ID：`career-table-B04`）
- **完成时间**：2026-12-05 22:58 (+08:00)
- **前置基线**：`B03`（[B03-yffm1-frontend-rebuild.md](B03-yffm1-frontend-rebuild.md)）
- **本轮目标**：移除各页面多余的说明小字、英文副标、重复规则文案与冗余图例，让界面保持极简、干练的 YFFM1 视觉密度。

## 精简清单

- **顶栏与页面头**：移除 `CAREER CLUB · DUEL` 英文副标、各状态 `#chapter` 眉标及重复 `#desc` 描述行（空元素自动隐藏不占空间）。
- **登录页**：去掉左侧整块规则长文面板，收敛为居中单卡片（仅保留 `2 人对战 / 5 题 / 60 秒/题` 三个紧凑标签 + 输入框 + 进入按钮）。
- **大厅页**：移除 `HOST · 建房` / `JOIN · 参战` 眉标、卡片介绍段、公开方式长提示及底部题数重复文案。
- **比分牌与等待页**：精简顶栏文案为 `房间码 / 即时公开或揭晓后公开 / 题号`，去掉时钟下方多余小字标签；等待页去掉邀请码提示长句与准备说明段。
- **作答页与揭晓页**：移除队徽下方重复的阶段图例（每枚队徽本身已标明文字阶段）、移除“答错不扣分 / 回车提交 / 退出不释放座位 / 6秒后自动进入下一题 / 无需手动确认”等辅助小字，将提交与跳过收拢到同一操作行。
- **终场页**：移除 `FULL TIME` 眉标、“点击可展开”提示与底部邀请码重复条，复制邀请码按钮直接并入顶部操作组。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `index.html` | 移除顶栏副标与轨迹底部图例 DOM。 | `1126a1c36f1b04b8` |
| `style.css` | 隐藏空眉标/描述，登录改为居中紧凑单卡，清理多余规则与 `.done-room-bar` 死样式。 | `c2f433352d82abef` |
| `client.js` | 移除所有页面多余小字提示与重复描述，保留全部功能、接口契约与 `smoke.mjs` 选择器。 | `c12147bb93ea8491` |

## 验证结果

- `node --check client.js`：通过。
- `npm test`（`node --test`）：**12 / 14 通过**（含 `ui.test.js` 全项契约断言；2 项主仓跨目录资源断言需在完整宿主环境运行）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B04-ui-copy-simplification.md
git commit -m "career-table(B04): remove redundant microcopy for cleaner YFFM1 UI"
```
