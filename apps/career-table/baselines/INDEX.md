# 轨迹俱乐部（career-table）优化基线索引

本目录按轮次记录每一次独立优化的基线清单，供多 AI 协作（如 Antigravity / Codex / Neon）快速核对改动范围、校验值、接口契约与测试状态，避免跨轮覆盖或误判状态。

| 基线 ID | 日期 | 主题 | 状态 | 基线文档 |
|---|---|---|---|---|
| `B01` | 2026-12-05 | 同轨迹提示对称性修复、文档核对与协作基线初始化 | 已完成 | [B01-data-and-docs.md](B01-data-and-docs.md) |
| `B02` | 2026-12-05 | 俱乐部中文名本地化映射（284 家俱乐部，步骤中文化 58.9% → 98.2%） | 已完成 | [B02-club-localization.md](B02-club-localization.md) |
| `B03` | 2026-12-05 | 遵循 YFFM1 主项目 UI 体系的前端完整重构与静态缓存规范化 | 已完成 | [B03-yffm1-frontend-rebuild.md](B03-yffm1-frontend-rebuild.md) |
| `B04` | 2026-12-05 | 移除多余小字描述，界面极简化 | 已完成 | [B04-ui-copy-simplification.md](B04-ui-copy-simplification.md) |
| `B05` | 2026-12-05 | 复核剩余 238 张，接入 230 张，暂缓 8 张 | 已完成 | [B05-card-review.md](B05-card-review.md) |
| `B06` | 2026-12-05 | 唯一答案揭晓规则、YFFM 盾形球员卡展示与流动卡墙入口重做 | 已完成 | [B06-entry-wall-and-shield-reveal.md](B06-entry-wall-and-shield-reveal.md) |
| `B07` | 2026-12-06 | 默认接入 YFFM 正式服账号密码登录（以经理名为玩家身份） | 已完成 | [B07-yffm-official-login.md](B07-yffm-official-login.md) |
| `B08` | 2026-12-06 | 1:1 复刻 YFFM1 官方盾形球员卡（含总评、卡画定位、国旗、队徽与中英文铭牌） | 已完成 | [B08-authentic-yffm-shield-cards.md](B08-authentic-yffm-shield-cards.md) |
| `B09` | 2026-12-06 | 修正登录表单为「账号 + 密码 + 登录」并禁止空环境变量回退试玩 | 已完成 | [B09-account-password-login-fix.md](B09-account-password-login-fix.md) |
| `B10` | 2026-12-06 | 1v1 赛场对战视觉重构、YFFM 球队徽章头像、球场暗纹底图与适中节奏动效 | 已完成 | [B10-match-arena-redesign.md](B10-match-arena-redesign.md) |
| `B11` | 2026-12-06 | 大厅开房页与 1v1 赛前等人席位重做（含 6 格邀请码与 `?room=` 链接直达） | 已完成 | [B11-lobby-and-waiting-room-redesign.md](B11-lobby-and-waiting-room-redesign.md) |
| `B12` | 2026-12-06 | 修复登录框左偏定位问题并补全宽屏流动卡墙铺满 | 已完成 | [B12-login-centering-and-wall-fill.md](B12-login-centering-and-wall-fill.md) |
| `B13` | 2026-12-06 | 修复 YFFM 账号队徽拉取（改走 standings 并补齐 53 枚俱乐部徽章）、替换官方 Logo 并更名为「猜球员」 | 已完成 | [B13-yffm-logo-badge-and-rename.md](B13-yffm-logo-badge-and-rename.md) |
| `B14` | 2026-12-06 | 放大生涯轨迹透明底队徽并移除球场背景绿色相间竖条纹 | 已完成 | [B14-larger-transparent-crests-and-clean-stadium.md](B14-larger-transparent-crests-and-clean-stadium.md) |
| `B15` | 2026-12-06 | 视觉收口：1v1 赛后战报颁奖台、五题盾形卡复盘与队徽即时悬停/点按浮层 | 已完成 | [B15-done-podium-and-instant-crest-tooltip.md](B15-done-podium-and-instant-crest-tooltip.md) |
| `B16` | 2026-12-06 | 单题时长提升至 80 秒，服务端控权释放 50s 主位置与 20s 国籍渐进线索 | 已完成 | [B16-80s-timer-and-progressive-clues.md](B16-80s-timer-and-progressive-clues.md) |
| `B17` | 2026-12-06 | 统一主库位置、消歧提示与揭晓卡，固定计时测试并校验全题库 | 已完成 | [B17-primary-role-consistency.md](B17-primary-role-consistency.md) |
| `B18` | 2026-12-06 | 按 YFFM 正式内容配置重建主位置，核对 567 张卡并修正 B17 的三处偏差 | 已完成 | [B18-effective-yffm-roles.md](B18-effective-yffm-roles.md) |
| `B19` | 2026-12-06 | 559 人双维度难度（知名度 T1–T4）与出生年代（60前–00后）题库池落地与开房筛选 | 已完成 | [B19-difficulty-and-decade-pools.md](B19-difficulty-and-decade-pools.md) |
| `B20` | 2026-12-06 | 全库 559 人常用中文名、外文姓氏与绰号补齐（+968 条，零新增重名冲突） | 已完成 | [B20-alias-enrichment-and-collision-guard.md](B20-alias-enrichment-and-collision-guard.md) |
| `B21` | 2026-12-06 | 组队界面 YFFM 好友栏 UI（含真实玩家徽章头像）与直接邀请预留接口 | 已完成 | [B21-waiting-friends-panel-and-invite-hook.md](B21-waiting-friends-panel-and-invite-hook.md) |
| `B22` | 2026-12-06 | `/mini-game/` 双入口、右下角邀请和每日胜负奖励 | 本地候选已验证 | [B22-yffm-activity.md](B22-yffm-activity.md) |
| `B23` | 2026-12-06 | 右下角邀请弹窗新增圆形球队徽章与经理名 | 本地候选已验证 | [B23-inviter-profile.md](B23-inviter-profile.md) |
| `B24` | 2026-12-06 | 纯代码 Web Audio 轻音效、SSE 实时推送升级与 3 账号双端全流程上线前巡检修复 | 已完成 | [B24-sfx-sse-and-prelaunch-qa.md](B24-sfx-sse-and-prelaunch-qa.md) |
| `B25` | 2026-12-06 | 合并 YFFM 视觉提交 `90f7c544` 与猜球员 B24 | 本地候选 | [B25-unified-release.md](B25-unified-release.md) |
| `B26` | 2026-12-06 | S 卡层级、折叠侧栏、跨设备赛季复盘与 62 家俱乐部队徽 | 本地候选 | [B26-test-server-feedback.md](B26-test-server-feedback.md) |
| `B27` | 2026-12-06 | 猜球员成为联赛导航页，随主游戏切换主题 | 本地候选 | [B27-league-page.md](B27-league-page.md) |
| `B28` | 2026-12-06 | 联赛内猜球员按可用高度居中，房间与好友列表适配窗口 | 本地候选 | [B28-workspace-height.md](B28-workspace-height.md) |

## 协作约定

涉及 NAS、主游戏正式存档、版本切换或小游戏登录环境时，先查 [服务器运行交接](../SERVER_HANDOFF.md)。这份运维说明独立于功能基线。

1. **每轮一基线**：每完成一轮目标明确的优化，立即在 `baselines/` 新增对应 `Bxx-*.md`，记录改动文件、SHA-256 前 16 位、不变量/契约说明、实测结果与下一轮待办。
2. **保护主仓边界**：本应用位于 `apps/career-table/`，引用主仓 `../../` 的核心队徽（46 枚）、卡画（252 张题目有肖像）与卡框 SVG（9 张：S/A/B 的 `background`、`plate`、`frame`）。跨目录验证与 Git 提交需在 `D:\YFFM1` 根目录执行。
3. **旧资产不误删**：`private-assets/`、`profiles.sqlite` 等旧 3D 原型文件按 `README.md` 约定保留在本地且不通过 HTTP 暴露，除非用户明确要求清理，否则后续轮次不得删改。
