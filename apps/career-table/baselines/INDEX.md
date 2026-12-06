# 猜球员当前基线

当前已验收版本为 `career-table-B28`，与整仓标签 `yffm1-B28` 指向同一提交 `8ccfeec138b901b2927aa773acf9b0ee4d8b088a`。

| 基线 ID | 日期 | 主题 | 状态 | 基线文档 |
|---|---|---|---|---|
| `B29` | 2026-12-06 | 房主交接、弱网提交去重与主游戏卡画 | 待部署验收 | [B29-room-input-art.md](B29-room-input-art.md) |
| `B28` | 2026-12-06 | 联赛内猜球员按可用高度居中，房间与好友列表适配窗口 | 已验收 | [B28-workspace-height.md](B28-workspace-height.md) |

[B01 至 B27 历史索引](HISTORY.md)保留各轮原始文档链接。日常开发分支与整仓版本见 [YFFM1 工作区索引](../../../YFFM1-WORKSPACE.md)。

## 协作约定

涉及 NAS、主游戏正式存档、版本切换或小游戏登录环境时，先查 [服务器运行交接](../SERVER_HANDOFF.md)。这份运维说明独立于功能基线。

1. **每轮一基线**：每完成一轮目标明确的优化，立即在 `baselines/` 新增对应 `Bxx-*.md`，记录改动文件、SHA-256 前 16 位、不变量/契约说明、实测结果与下一轮待办。
2. **保护主仓边界**：本应用位于 `apps/career-table/`，引用主仓 `../../` 的核心队徽（46 枚）、卡画（B29 按主游戏解析 559 张肖像）与卡框 SVG（9 张：S/A/B 的 `background`、`plate`、`frame`）。跨目录验证与 Git 提交需在 `D:\YFFM1` 根目录执行。
3. **旧资产不误删**：`private-assets/`、`profiles.sqlite` 等旧 3D 原型文件按 `README.md` 约定保留在本地且不通过 HTTP 暴露，除非用户明确要求清理，否则后续轮次不得删改。
