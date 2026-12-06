# B04 完整工作区复验

2026-12-05 从 [B03](B03-yffm1-frontend-rebuild.md) 接手。接手时，B03 的五个文件及 [B02](B02-club-localization.md) 的五个文件均与各自清单的 SHA-256 前 16 位一致。本轮补充验收，保留 B03 的运行代码、API 契约、页面选择器和题库。未变更主项目文件，未部署 NAS。

## 验收结果

| 检查 | 实测 |
|---|---|
| 完整工作区 | 接手时和补充断言后，`npm test` 均为 14/14，无失败或跳过。B03 中受限的两项跨目录测试已通过。HTTP 测试覆盖 378 枚队徽、170 张肖像及 6 张卡底和卡框。 |
| 题库 | 329 题，238 张暂缓。马尔蒂尼提示为“位置 CB · 1968 年生”。俱乐部词表 284 项，TM 词表 243 项。按阶段名称包含汉字计算，1,862 / 1,896，约 98.2%。 |
| 真实双人对局 | 本机临时端口，Edge 两个独立浏览器上下文。原版和扩展版脚本均通过建房、凭码加入、准备、打字状态、错答、刷新回房、正确答案延迟公开、五轮揭晓、再战和凭码返回。扩展版核对每轮实际队徽数和终场五条复盘的姓名、双方得分与明细，确认终场无残留的单题日志。 |
| 双主题与长轨迹 | 独立触屏模拟页使用题库最长的真实轨迹（哈梅斯·罗德里格斯，15 站）。只替换该页的轮询响应，使用引擎生成作答快照，队徽从本机服务加载。360 × 780 下核对顺序、加载、控件边界及无横向溢出。夜间 → 日间 → 夜间，每次刷新后主题正确。 |
| 本地旧资产 | 12 条旧资源路径均返回 HTTP 404，包含旧脚本、磁盘上实际存在的 GLB、压缩组件及 `profiles.sqlite`。旧文件未删改，私有素材与数据库继续被 Git 忽略。 |

## 变更清单

| 文件 | 内容 | SHA-256 前 16 位 |
|---|---|---|
| [smoke.mjs](../smoke.mjs) | 新增长轨迹与主题检查，加强真实对局的队徽和复盘断言 | `638f727013858bc1` |
| [cast.test.js](../cast.test.js) | 扩展旧资源路径检查，失败时输出对应路径 | `f51278c65c6cf809` |
| [INDEX.md](INDEX.md) | 添加 B04 入口 | `19383c08c3cefbba` |

## 复现

环境为 Windows、Node.js 22.17.1、npm 10.9.2、Playwright 1.62.1 和本机 Edge。项目没有安装 Playwright，直接运行脚本会报 `ERR_MODULE_NOT_FOUND`。本轮通过已有的 `PLAYWRIGHT_MODULE` 入口使用宿主模块，无需修改依赖。若 Playwright 已在模块搜索路径中，可省去设置变量的两行。

```powershell
Set-Location D:\YFFM1\apps\career-table
npm test
$entry = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'
$env:PLAYWRIGHT_MODULE = ([System.Uri]::new((Resolve-Path $entry).Path)).AbsoluteUri
node smoke.mjs
```

脚本退出时关闭浏览器和临时服务。截图生成于 `outputs/career-quiz/web/`，包括 [夜间长轨迹](../../../outputs/career-quiz/web/long-route-dark.png) 和 [日间长轨迹](../../../outputs/career-quiz/web/long-route-light.png)。长轨迹检查使用固定快照验证布局，双人对局仍走真实随机抽题和计时。未进行实体手机软键盘及正式账号联调。

## 交接边界

接手时分支为 `codex/yffm1`，仓库 HEAD 为 `59d076d`。应用目录尚无 Git 跟踪文件，也未查到 `career-table-B03` 标签。B03 与 B04 均以工作区清单识别。本轮未暂存、提交或打标签。若后续决定首次入库，需要包含应用运行所需的基础文件，单独提交各轮差异无法还原完整应用。下一轮独立优化使用 B05 并更新索引。
