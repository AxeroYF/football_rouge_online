# 基线 B02：俱乐部中文名本地化映射

- **基线编号**：`B02`
- **完成时间**：2026-12-05 21:47 (+08:00)
- **前置基线**：`B01`（[B01-data-and-docs.md](B01-data-and-docs.md)）
- **本轮目标**：大幅提升题库俱乐部名称的中文覆盖率，消除揭晓页与提示文本中高频球队的中英混排，同时把词表接入 `release.mjs` 与 `batch.py`（`labels.json`），保证后续重跑构建不丢中文名。

## 关键指标变化

- 映射词表规模：**284 家俱乐部**（`research/club-names-zh.json`），同步导出 **243 条 TM 编号词表**（`research/labels.json` 供 `batch.py` 复用）。
- 题库阶段步骤中文化率：由 **1117 / 1896（58.9%）** 提升至 **1862 / 1896（98.2%）**。
- 剩余 32 个未译俱乐部均为低级别/业余俱乐部（如 `Chmel Blšany`、`Albissola`、`Tre Penne`、`Santutxu` 等），保留原名以避免生造译名。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `research/club-names-zh.json` | 新增 284 家俱乐部 `badge -> 中文名` 权威映射表（覆盖五大联赛、南美、美职联、日韩、沙特、中超等高频球队）。 | `3c2c270b7c512f06` |
| `research/labels.json` | 同步生成 `tmId -> 中文名`（243 条），直接对接 `research/batch.py` 既有的 `labels.json` 钩子。 | `6052cb62e4d3efd5` |
| `research/release.mjs` | 新增 `localizeStep()`，构建 `released.json` 时自动套用中文名并保留 `皇马卡斯蒂亚` 与 `B 队 / C 队` 后缀。 | `20cea9018cb4894d` |
| `research/batch.json` | 应用中文化步骤名称，与 `release.mjs` 输出保持一致。 | `898765bdae50d4af` |
| `released.json` | 更新全量 329 道题的俱乐部显示名称（98.2% 步骤已中文化）。 | `607072266e244df9` |

## 保留的不变量与边界

- 仅改变 `steps[].name` 显示文案；`steps[].id`、`steps[].badge`、`steps[].type`、`steps[].loan`、`steps[].level`、`aliases`、所有审核 `fingerprint` 均保持原样。
- 全部 329 道题的可见轨迹签名与 `hint` 唯一性不变。

## 验证结果

- `npm test`（`node --test`）：**11 / 13 通过**（`release.test.js` 全部数据完整性、指纹、精选轨迹与提示对称性断言通过；2 项跨目录主仓资源测试需在 `D:\YFFM1` 完整环境下复验）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/released.json apps/career-table/research/batch.json apps/career-table/research/club-names-zh.json apps/career-table/research/labels.json apps/career-table/research/release.mjs apps/career-table/baselines/INDEX.md apps/career-table/baselines/B02-club-localization.md
git commit -m "career-table(B02): localize 284 club names to Chinese across question bank (98.2% steps)"
```
