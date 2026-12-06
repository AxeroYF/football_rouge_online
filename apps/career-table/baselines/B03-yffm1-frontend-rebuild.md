# 基线 B03：遵循 YFFM1 主项目 UI 体系的前端完整重构

- **基线编号**：`B03`
- **完成时间**：2026-12-05 22:46 (+08:00)
- **前置基线**：`B02`（[B02-club-localization.md](B02-club-localization.md)）
- **本轮目标**：完全对齐 `YFFM1` 主项目视觉设计系统（`versus/public/yffm1-tokens.css` + `styles.css` + `club-interface.css`），重构前端界面、交互与静态资源响应头，同时 100% 兼容现有后端 `/api` 契约与 `smoke.mjs` 自动化选择器。

## 视觉与交互升级要点

1. **完全继承 YFFM1 设计语言**：
   - 沿用 YFFM1 官方双主题设计令牌：默认 **Night Match 夜间绿茵暗黑**（`#0B0F17` / `#111827` / `#1E293B` / 主色 `#10B981` / 赛事金 `#F59E0B` / 青蓝 `#06B6D4`），并在顶栏提供 **日间（Tactical Daylight `#F1F5F9` / `#FFFFFF` / `#059669`）** 一键切换与 `localStorage.ctTheme` 持久化。
   - 顶栏采用 YFFM1 64px 粘性转播栏 + 绿茵盾牌标志；房内采用三栏式 `.scoreboard` 比分计时 HUD；揭晓卡采用 `26/35` 比例盾牌卡及 S/A/B 级专属描边色（`#E7BD58` / `#65D6D0` / `#AD8B96`）。
   - 深色模式下每枚队徽配独立浅色底托（`--crest-bg: #F8FAFC`），确保深色队徽（尤文、国米、AC米兰等）清晰不糊边；缺图自动回退为球队中文名文本。
2. **修复原前端遗留缺陷**：
   - **本地 100ms 平滑倒计时插值** + 剩余时间进度条（`play` 最后 10 秒红警，`reveal` 6 秒琥珀金倒计时），且仅在非时钟字段变化时重建比分牌 DOM，消除轮询导致的动画抖动。
   - **终场五题复盘升级**：移除原 `done` 阶段底部残留的第 5 题 `#log`，改为 5 条可展开 `<details>` 答案回顾（含每题双方得分与提交明细，严格维持 `#panel li` 为 5 个以兼容 `smoke.mjs`）。
   - **输入与状态体验**：修复 `typing` 400ms 节流丢尾（清空输入框立即发 `on: false`）、保留 IME 中文输入法防误提交、桌面端新题自动聚焦 `#answer`。
   - **响应式适配**：桌面宽屏作答/揭晓页为双栏竞技区（左轨迹流、右交锋日志与输入），`< 900px` 与 `360px` 手机窄屏自动单栏叠排，15 阶段长轨迹紧凑网格不产生横向滚动条。
3. **服务端静态资源规范化**：
   - [server.js](../server.js) 展开格式化，移除废弃的 `.gz` 3D 资源分支，为 `html/css/js` 补全 `charset=utf-8` 与 `Cache-Control: no-cache`，为 `/badge/*`、`/art/*`、`/frame/*` 增加 `Cache-Control: public, max-age=86400`。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `index.html` | 重构语义结构：YFFM1 顶栏 + 主题防闪烁脚本 + 阶段头 + 比分 HUD + 竞技双栏容器 + 单一 `#panel` 与 `#status-bar`。 | `1afe83c3b75923b1` |
| `style.css` | 完整重写为 YFFM1 Night Match / Tactical Daylight 双主题样式体系，含完整桌面/平板/360px 手机响应式与减弱动态支持。 | `75e878375a778b6c` |
| `client.js` | 完整重构为可读性良好的 ESM 客户端：平滑时钟插值、防抖尾包修正、S/A/B 盾牌揭晓、五题展开复盘、缺图回退、主题切换。 | `381ac25b86da8f77` |
| `server.js` | 格式化并清理废弃 `.gz` 分支，补充 `charset=utf-8` 与静态资源 `Cache-Control` 响应头，API 行为完全不变。 | `8963c99ef0d95fda` |
| `ui.test.js` | 新增静态资源头、页面结构及 `smoke.mjs` / `FRONTEND_HANDOFF.md` 契约完整性单元测试。 | `5b72a8c0f9e7ecef` |

## 保留的不变量与边界

- 所有 `/api` 动作、请求字段、错误码与 `sessionStorage.ctSession` / `ctRoom` 恢复机制保持 100% 不变。
- `smoke.mjs` 依赖的全部选择器（`#nick`、`#enter`、`#rules`、`#create`、`#invite`、`#join button`、`#ready`、`#answer`、`#submit`、`#pass`、`#caption`、`#log`、`#kind`、`.step img`、`#card`、`#title`、`#panel li`、`#back`）均已对齐兼容。
- 零第三方运行时依赖，不引入 `<canvas>` / WebGL / 外部 CDN。

## 验证结果

- `node --check server.js`、`node --check client.js`：语法校验通过。
- `npm test`（`node --test`）：**12 / 14 通过**（含新增 `ui.test.js`；另 2 项跨目录主仓资源测试因沙盒未挂载 `D:\YFFM1\versus\` 受限，需在完整工作区复验）。
- 同命令 HTTP 实测探针：验证 `/`、`/style.css`、`/client.js`、`/badge/parma` 状态码与响应头，以及完整双人登录 → 建房 → 加房 → 准备 → 进入第 1 轮出题链路通过。
- **待在完整宿主环境复验**：在 `D:\YFFM1\apps\career-table` 运行 `npm test`（预期 14/14）与 `node smoke.mjs`（Edge + Playwright 实测双端截图与 360px 宽度）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/server.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B03-yffm1-frontend-rebuild.md
git commit -m "career-table(B03): rebuild frontend following YFFM1 design system and add static cache headers"
```
