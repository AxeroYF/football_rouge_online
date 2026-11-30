# 球队交接

用 Node.js 22 或以上版本。将 team.json、recent-matches.json、plan.json 和 tactics.json 交给 Agent。

recent-matches.json 按时间从新到旧列出本俱乐部队史中最近 10 场已完赛比赛，包含保留的跨赛季记录。summary 统计这批比赛的胜平负和得失球。每场的 goalsFor 和 goalsAgainst 都以本队为准。胜平负与游戏队史一致，点球大战单列；点球、半场和事件中的比分均按主队、客队排列。detail.own 和 detail.opponent 分别是本队和对手的阵型、比赛统计、出场球员及评分，events 记录关键事件。旧比赛可能只保留比分和部分球员统计，detail 为 null 或字段缺失表示没有记录。结合赛事、对手和样本场数解释调整理由。

## 全赛事战术码 YFT2

从 all-plans.json（全赛事导出时也叫 plan.json）开始修改。schemes 包含全部 1–3 套战术板；assignments 为 league、cup、friendly 各指定一个方案 ID，可共用；activeSchemeId 是打开战术板时的方案。保留需要沿用的方案。添加方案时复制一份并使用未占用的 lineup-1、lineup-2 或 lineup-3。

每套方案含 preferredStarterIds（按顺序排列的 11 个槽位）、positionPresets（三阶段坐标）、formationLinePresets（三阶段阵型线）、positionPresetOverrides（独立站位或跟随）、captainId、captainStyle、fitnessThreshold、攻防侧重和 tacticalPlans（opening、leading、trailing）。球员 ID 在这里同时是槽位标识和首选球员。所有坐标、队长和 playerDuties 引用相同的槽位 ID。换人时同步替换所有引用，也可用固定的自定义槽位名由接收方自动配人。position2 或 position3 独立编辑时将对应 override 设为 true。

运行 `node encode.mjs all-plans.json`，把 YFT2 码交给玩家，也可直接上传 JSON。跨日或跨球队使用时，游戏按当前可用球员补位，预览显示赛事绑定及具体补位结果。确认后整套生效。YFS2 是服务器为已保存的全队备份生成的索引码。

## 兼容的单方案 YFT1

1. 在 team.json 中查看本队的名册、实际能力、体能、伤停、当前轮次、赛事绑定和已有方案。plan.json 以下载时选中的方案为起点。一个方案可以同时绑定多个赛事，修改会影响所有使用它的赛事。
2. 保留 format、teamId、seasonId、schemeId、snapshot。starters 必须恰有 11 个不同的本队球员 ID，每人给出整数 x（8–92）和 y（6–94）。左上为原点，己方球门在下。默认站位须有一名门将，并保留前、中、后三条线。若当前名单不满 11 人，先补全。captainId 填首发 ID 或 null，fitnessThreshold 为 45–100 的整数。
3. phases 下的 opening、leading、trailing 分别控制开局、领先和落后。空对象保留原有战术；preset 选用 tactics.json 中的预设，可再按 fields 覆盖心态、出球、防守、压迫、角球等。领先和落后可指定 triggerGoalDifference（1–5）。例如 `{"preset":"press","buildUpRoute":"center"}`。保留原来的三条阵型线设置和独立比分站位；换人时独立站位按原首发槽位继承。跟随默认站位的预案随主阵型移动。
4. 在 reason 用最多 500 字说明调整。运行 `node encode.mjs plan.json`，把输出的一行战术码交给玩家。无法执行脚本时直接返回完整 plan.json。编码为 UTF-8 JSON → 原始 DEFLATE → 无填充 Base64URL，加前缀 `YFT1.`。
5. 玩家在 AI 球队管理页面粘贴或上传并预览，核对目标赛事、首发、队长和三种预案后确认。若球队数据已变化，重新下载并调整。战术码携带阵容信息，任何拿到码的人都能解码。

每个比分阶段可附 playerDuties 对象，以首发球员 ID 为键、tactics.json 中与该场上位置相容的职责为值。领先或落后阶段可附 positions，以 11 个首发 ID 为键、{x,y} 为值，或填字符串 "follow" 跟随默认站位。team.json 中 fixtures 的比分顺序是本队、对手。

同站公开源码下载路径为 `/api/versus/ai-research.zip`。研究包中的测试种子只控制离线演示的随机过程。
