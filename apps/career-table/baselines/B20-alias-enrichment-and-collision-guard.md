# B20 · 全库 559 人常用中文名、外文姓氏与绰号补齐

`career-table-B20` · 2026-12-06 · 接续 [B19](B19-difficulty-and-decade-pools.md)

## 问题根因

复查发现 `research/alias-extras.json` 仅覆盖 33 名球员，且 `research/release.mjs` 重建题库时未对其余卡片补充中文简称、常见异译、外文姓氏与球迷绰号。导致诸如 `阿尔扬·罗本`、`弗朗切斯科·托蒂`、`罗宾·范佩西`、`罗伯托·巴乔`、`路易斯菲戈`、`加雷斯·贝尔`、`亚历山德罗·德尔·皮耶罗`、`大卫·比利亚`、`劳尔·冈萨雷斯` 等大量全名卡在提交最常用简称（如“罗本、托蒂、范佩西、巴乔、菲戈、贝尔、皮耶罗、比利亚、劳尔”）时被判错；同时个别卡片含日文异体字或生僻译名（如 `徳利赫特`、`施温施泰格`、`利扎祖拉`、`柯纳特`、`施罗德贝克`、`蒂姆` 等）。

## 修复范围

1. **全库 559 人逐卡核对并建立 `research/aliases-curated.json`**：
   - 覆盖 **502 / 559 名球员**，净增 **968 条**常用别名（涵盖中文常用简称、主流中文异译修正、外文单姓/复姓如 `van Persie` / `Del Piero` / `van Dijk` / `De Bruyne`、中文球迷常用绰号与国足常用别称如 `范大将军` / `武球王` / `埃尔克森` / `李玮峰`）。
   - 特别修正了全部 9 位抽检 T1 球星（`罗本 / 托蒂 / 范佩西 / 巴乔 / 菲戈 / 贝尔 / 皮耶罗 / 比利亚 / 劳尔`）及日文汉字 `徳利赫特` → `德利赫特 / 德里赫特`、`施温施泰格` → `施魏因施泰格 / 小猪`、`利扎祖拉` → `利扎拉祖`、`蒂姆` → `克莱因丁斯特`、`米林科维奇(CB)` → `米伦科维奇` 等高频判错项。
2. **构建期强防重名冲突（`research/release.mjs`）**：
   - 将 `research/aliases-curated.json` 接入 `research/release.mjs`，按规范化键去重并保留原展示名。
   - 构建时校验无孤儿 ID，并全局扫描 559 人所有规范化别名：除题库固有的 4 个同源同名键（`埃德松` / `ederson`、`米林科维奇`、`savio`）外，**禁止产生任何跨球员别名冲突**。
   - **严格隔离相近姓氏，杜绝判混**：
     - 不向任何球员分配歧义单姓：`穆勒`、`席尔瓦`、`马丁内斯`、`图拉姆`、`费尔南德斯`、`科斯塔`、`迪亚斯`、`内维斯`、`威廉姆斯`、`基恩`、`戴维斯`、`纳瓦斯`、`桑切斯`、`戈麦斯`。
     - 保留单人专有常用名且不串扰同名家族：`罗纳尔多`（仅大罗，不含 C罗）、`托雷斯`（仅费尔南多·托雷斯，不含费兰）、`拉莫斯`（仅塞尔希奥·拉莫斯，不含贡萨洛）、`科曼`（仅金斯利·科曼，不含罗纳德·科曼）、`怀特`（仅吉布斯-怀特，不含本·怀特）、`托尼`（仅卢卡·托尼，不含伊万·托尼）、`佩德罗`（不含若昂·佩德罗）、`加西亚`（不含霍安·加西亚）、`莫雷诺`（不含 1916 莫雷诺）。
3. **重建 `released.json`**：
   - 两次运行 `node research/release.mjs` 输出逐字节一致（`ca77eca74157b941`），未改动 B18 的主位置、开题消歧、卡画、步骤或 `pools.json`。

## 验收结果

- 完整工作区 `npm test`：**25 / 25 通过，0 失败，0 跳过**。
- `pools.test.js` 新增三大回归校验：
  1. 9 位 T1 球星（`罗本 / 托蒂 / 范佩西 / 巴乔 / 菲戈 / 贝尔 / 皮耶罗 / 比利亚 / 劳尔`）逐一通过引擎 `act(..., 'guess')` 提交即刻得分揭晓。
  2. 47 项高频异译、外文姓氏与球迷绰号唯一命中校验。
  3. 559 人全库零新增冲突不变量 + 23 组近名/同姓防判混断言。
- 未操作 NAS 或正式世界存档；本地已有预览进程需重启后加载新 `released.json`。

## 文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `research/aliases-curated.json` | `aea2c774800ac65c` |
| `research/release.mjs` | `af4c039381251535` |
| `released.json` | `ca77eca74157b941` |
| `pools.test.js` | `a9855cb9ebdf69d1` |
| `baselines/INDEX.md` | `6ea4dd181c5c3819` |

## 建议 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/research/aliases-curated.json apps/career-table/research/release.mjs apps/career-table/released.json apps/career-table/pools.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B20-alias-enrichment-and-collision-guard.md
git commit -m "fix(career-table): enrich 559 player aliases with collision guard (B20)"
```
