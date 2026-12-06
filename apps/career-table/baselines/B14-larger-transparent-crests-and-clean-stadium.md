# 基线 B14：放大透明底轨迹队徽并移除球场背景绿色竖条纹

- **基线 ID**：`career-table-B14`
- **日期**：2026-12-06
- **前置基线**：`career-table-B13`（[B13-yffm-logo-badge-and-rename.md](B13-yffm-logo-badge-and-rename.md)）
- **目标**：依据实机对局截图精调视觉呈现——显著放大生涯轨迹中的俱乐部队徽、去除白色方块底托改为透明底呈现、保留球场实景背景并移除绿色相间竖条纹。

---

## 一、核心改动

- **`style.css`**：
  1. **放大队徽尺寸**：标准轨迹站点卡片扩至 `136px` 宽、队徽区 `.crest-tray` 从 `62×62px`（含 6px 内边距）放大至 **`88×88px`**（内边距 `2px`）；中等轨迹放大至 `74×74px`，长轨迹放大至 `60×60px`，360px 移动端放大至 `48×48px`。
  2. **透明底呈现**：移除 `.crest-tray` 的白色背景（`background: transparent`）、边框与盒阴影；为 `.step img` 添加柔和立体投影（`drop-shadow`）与微弱轮廓光，让深色与浅色队徽均清晰浮现；无图文字降级色改为 `var(--ink)`。
  3. **纯净球场背景**：移除 `.pitch-pattern` 中的 `repeating-linear-gradient` 绿色相间竖条纹，仅保留纯净的 `stadium-home.webp` 球场底图（暗色透明度微调至 `0.34`，日间 `0.10`）、顶部泛光灯与极淡中线暗纹。
- **`ui.test.js`**：
  - 新增无绿色条纹（`!repeating-linear-gradient`）与透明队徽底托断言。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `style.css` | 放大透明底队徽、移除球场背景绿色相间条纹、微调球场图透明度 | `a02940a11bdf65ce` |
| `ui.test.js` | 新增纯净球场背景与透明底托回归断言 | `14a773cde1252788` |

---

## 三、验证与提交

- 沙箱内 `npm test` **15 / 17 通过**（宿主机 17 / 17）。

```powershell
cd D:\YFFM1
git add apps/career-table/style.css apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B14-larger-transparent-crests-and-clean-stadium.md
git commit -m "style(career-table): B14 enlarge transparent club crests and remove stadium green stripes"
```
