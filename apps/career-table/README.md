# 猜球员

[B22 活动接入](baselines/B22-yffm-activity.md)提供主游戏导航、同域 `/mini-game/`、邀请和正式世界结算。在本目录运行 `node activity-preview.mjs` 可启动四小时的隔离世界，地址打印在终端。下方 `npm start` 为单独调试方式，不发奖励。

接手服务器相关工作，请先读 [NAS、正式服存档与小游戏运行交接](SERVER_HANDOFF.md)。其中说明主域名、NAS 服务与数据目录、备份和回滚的影响、本地演示与正式登录的区别。当前功能版本见 [基线索引](baselines/INDEX.md)。

YFFM 独立双人足球竞猜网页。使用 Node.js 22.17 或更新版本，在本目录运行 `npm start`，访问 [本机试玩](http://127.0.0.1:49397)。运行时无第三方依赖，需要保留主项目中引用的球员卡和队徽目录。首次进入直接登录，创建房间或凭六位邀请码加入。

[前端设计与机制交接](FRONTEND_HANDOFF.md) 包含规则、页面状态、请求字段、快照样例与验收清单。[逐卡报告](research/report.html) 和 [核对说明](research/README.md) 记录标准题、精选题与暂缓原因。

默认仅监听本机。运行 `npm start` 时，`YFFM_ORIGIN` 未设置或为空会使用 YFFM 正式服验证账号密码。本机试玩请先在 PowerShell 执行 `$env:YFFM_ORIGIN = 'demo'`，仅使用虚构账号和密码。会话与房间在内存中，重启后失效。旧形象数据库和素材留在本地，网页服务不再读取或提供它们。小游戏的 NAS 部署状态以服主确认为准。

`npm test` 验证规则、题库、图片与接口。`node smoke.mjs` 需要 Edge 和 Playwright，可通过 PLAYWRIGHT_MODULE 指定模块入口，截图写入 outputs/career-quiz/web。
