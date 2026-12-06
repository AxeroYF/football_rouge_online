# 基线 B01：同轨迹提示修复与文档/基线初始化

- **基线编号**：`B01`
- **完成时间**：2026-12-05 21:45 (+08:00)
- **前置基线**：初始审阅态（329 题 / 378 队徽 / 238 暂缓 / 优先 41/41）
- **本轮目标**：修复同轨迹同位置球员的出生年份提示不对称问题，核对研究文档口径，并建立多 AI 协作基线机制。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `research/release.mjs` | 为首批 `decisions.txt` 中需年份区分的球员新增 `priorDob`（`s4-retired-paolo-maldini: 1968-06-26`），确保重跑 `node release.mjs` 时自动写入 `proof.dob` 与对称 `hint`。 | `d2d586849403973d` |
| `research/evidence.json` | 补齐 `s4-retired-paolo-maldini.dob = "1968-06-26"`。 | `e968755fcb19181d` |
| `released.json` | 更新保罗马尔蒂尼 `hint` 为 `"位置 CB · 1968 年生"`（与巴雷西 `"位置 CB · 1960 年生"` 对称）。 | `cec09dca2ebb0063` |
| `research/release.test.js` | 在题库一致性测试中新增回归断言：凡同轨迹且同位置需年份区分的分组，组内所有球员都必须带有 `\d{4} 年生` 提示。 | `d88db71a7c5abfd5` |
| `research/README.md` | 核对已同步至最新口径（329 题 / 378 队徽 / 238 暂缓 / 优先 41/41），未重复覆写。 | `aaa87e7b86ed1d09` |

## 保留的不变量与边界

- 题库规模、题目 ID、抽题规则、别名规范化、HTTP API 协议均未改动。
- 旧 3D 原型文件（`table.js`、`cast-runtime.js`、`build-cast.mjs`、`portraits.mjs`、`roster.js`、`profiles.sqlite`、`private-assets/`）按 `README.md` 保留在本地且继续返回 404。

## 验证结果

- `npm test`（`node --test`）：**11 / 13 通过**（含新增的同轨迹年份对称性回归断言）。
- 2 项未通过测试（`game.test.js` 第 10 行、`research/release.test.js` 第 84 行）均为校验主仓 `../../versus/...`、`../../A_profile/...`、`../../legendary_profile/...` 资源的断言，因当前执行沙盒仅授权 `apps/career-table/` 目录而无法跨目录读取，需在完整工作区根目录复验。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/released.json apps/career-table/research/evidence.json apps/career-table/research/release.mjs apps/career-table/research/release.test.js apps/career-table/research/README.md apps/career-table/baselines/INDEX.md apps/career-table/baselines/B01-data-and-docs.md
git commit -m "career-table(B01): fix symmetric birth-year hint for Maldini and add baseline manifest"
```
