# YFFM1 工作区与版本索引

## 从哪里开始

- 全项目日常开发使用 `codex/yffm1`。本轮以已验收的 B28 为起点，补入工作区说明、忽略规则、赔率研究与本地平衡分析源码、阵容推荐和比赛日教练测试。后续 B29 候选修复猜球员的房间交接、答题提交和肖像解析，整仓标签为 `yffm1-B29`，待部署验收。
- 已验收的整仓版本使用 `yffm1-B28`。它和 `career-table-B28` 都指向 `8ccfeec138b901b2927aa773acf9b0ee4d8b088a`。部署时选择完整提交 ID。猜球员的历次变更见 [基线索引](apps/career-table/baselines/INDEX.md)。
- `yffm1-integration-20261206` 固定本轮整合后的主项目提交。仓库默认分支 `main` 有独立历史，保持原样。新克隆可用 `git switch codex/yffm1` 进入本项目。
- `codex/yffm1-workspace-20261206` 保留整理前主目录可公开的源码与未提交测试。它基于早期版本，适合逐文件比较。合入其中的改动前先核对 B28 是否已有后续实现。
- 功能分支保留原名与原提交。下表记录整理时的分支头。标为独立开发的分支有 B28 未包含的提交，后续可单独评审。

## 项目目录

| 路径 | 用途 |
|---|---|
| `versus/`、`admin/`、`devtool/` | 联赛服务、玩家前端、管理端、构建与开发工具 |
| `apps/career-table/` | 猜球员活动、题库、队徽、独立页与站内组件 |
| `test/`、`scripts/`、`modeling/` | 回归测试、分析脚本与研究源码。训练数据和本地导出材料单独管理 |
| `data/` | 仅版本化审核过的游戏内容与资源。运行世界、账号和数据库留在本地 |
| `handoff/local/`、`outputs/` | 本机交接副本、备份和验收产物，克隆仓库时不会包含 |

## 发布与隐私

新改动从 `codex/yffm1` 创建功能分支。合入前查看 `git diff --cached --name-status` 和 `git diff --cached`，按路径暂存。忽略规则仅作用于未跟踪文件，已跟踪内容仍需检查。推送时指定分支和需要发布的标签。正式存档、账号数据、NAS 私有配置、报表及原始训练数据不进入公开仓库。运营脚本及其配置留在原机器。Git 推送与 NAS 发布分别执行。

可用 `git worktree list` 查看本地工作树，用 `git branch -vv` 查看跟踪分支，用 `git tag --list 'yffm1-*'` 查整仓基线。构建使用 `node devtool/build.js`，小游戏测试在应用目录执行 `npm test`。涉及真实存档的操作应使用原有发布控制台。

## 历史产物

发布时使用本页列出的整仓基线。活动旧版本见 [历史基线索引](apps/career-table/baselines/HISTORY.md)，原标签和历史文档路径保留。旧发布包与回归产物在原机器的 `backups/workspace-archive/` 下按日期归档，每份归档包含校验清单和恢复说明。归档可能包含本地测试资料，仅供本机恢复。

## 整理时的分支头

| 分支 | 提交 | 与 B28 的关系 |
|---|---|---|
| `codex/1131-release-notice` | `542ed79e992a` | 已包含 |
| `codex/ai-manager-entry-cache` | `cd09f8604c49` | 已包含 |
| `codex/ai-manager-match-history` | `64fab742b4fa` | 已包含 |
| `codex/ai-team-manager-v1` | `1d9b17bac0c6` | 已包含 |
| `codex/bench-spirit-commentary` | `34d3b32109a5` | 已包含 |
| `codex/cup-navigation-reports` | `087248d3f68a` | 独立开发 |
| `codex/cup-navigation-stage` | `3cda5e0e3b4c` | 已包含 |
| `codex/doubao-classic-badge` | `a70bed2f8178` | 已包含 |
| `codex/engine-v5` | `c4cc17e6818a` | 独立开发 |
| `codex/frontend-fixes` | `90f7c544eafb` | 已包含 |
| `codex/guess-player-b25` | `8ccfeec138b9` | 已包含 |
| `codex/league-balance-v4-overcap` | `a0c7bf76f384` | 独立开发 |
| `codex/lineup-board-v2` | `e7ad57df0aad` | 已包含 |
| `codex/live-broadcast-audience` | `f9911ca26f02` | 已包含 |
| `codex/llm-club-badges` | `db9433f806bf` | 已包含 |
| `codex/nas-1130-limited-shop` | `c7c24e297944` | 已包含 |
| `codex/nas-1130-market-columns` | `2f4789f33416` | 已包含 |
| `codex/nas-1130-market-profile` | `a3bb6f143c9c` | 已包含 |
| `codex/nas-1130-market-ranking` | `816d1150788c` | 已包含 |
| `codex/odds-pricing-v11` | `22773225bf08` | 独立开发 |
| `codex/odds-v11-on-449332c` | `4b542555e22f` | 已包含 |
| `codex/production-odds-v2` | `4768c55b16ee` | 已包含 |
| `codex/swiss-champions-cup` | `190f93598f5c` | 已包含 |
| `codex/swiss-cup-launch` | `7ffe308216d9` | 已包含 |
| `codex/swiss-cup-standings` | `a8da2190b9b4` | 已包含 |
| `codex/v4-box-marking` | `90f7c544eafb` | 已包含 |
| `codex/yffm1-workspace-20261206` | `df61212e57d3` | 开发检查点 |
