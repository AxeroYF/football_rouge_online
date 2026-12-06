# 球员轨迹核对记录

主位置取自 YFFM 加载正式内容配置后的球员库。运营配置变动时，先按 [B18](../baselines/B18-effective-yffm-roles.md) 重新导出 `primary-roles.json`，再生成发布题库。

截至 2026 年 12 月 5 日，cards.json 共 567 张卡。原有 43 张，本批复核 524 张。优先 41 张全部可出题，余下 483 张接入 475 张。题库累计 559 张，覆盖 517 枚队徽。8 张暂缓，均不参与抽题。

B05 对上轮暂缓的 238 张逐卡作出决定，新接入 44 张标准题和 186 张精选题。`b05-input.json` 保留入轮清单，`b05-decisions.json` 保存原始资料校验值、选段顺序、补证链接及暂缓理由。详见 [B05 基线](../baselines/B05-card-review.md)。

此前从 334 张暂缓卡中新增 96 张。93 张题面标记为精选，省去未确认或不适宜展示的阶段，以能确认的主要效力经历为线索。3 张补证后按标准轨迹接入。精选逐卡选择，没有统一的俱乐部规模阈值。selections.json 固定原始轨迹指纹和疑点，skip 为原候选中不展示的阶段下标，从 0 开始。部分争议球队原本仅出现在另一来源中，skip 可为空。原始信息有变化会回到待核。被省略的节点和原疑点保存在 batch-audit.json 的 omitted 和 priorIssues。精选至少展示两个不同队徽。

打开 [逐卡报告](report.html) 可按批次、姓名、球队或原因筛选。queue.json 覆盖全部卡，reviewed 表示已入库，withheld 表示暂缓。batch-audit.json 保存本批逐段记录。withheld.json 单独列出待核原因，可能有多个疑点。暂缓项中的候选身份、球队、年份和缺段均不能作为定论。

## 来源与口径

observations.jsonl 从英文维基百科各球员生涯表抽取球队、年份、联赛出场与租借标记，保留条目链接、版本和采集日期。transfers.jsonl、appearances.jsonl 是 [Transfermarkt 数据集镜像](https://github.com/salimt/football-datasets/tree/da9227e1f42baf74561324290dbf1ad2e3c00edd/datalake/transfermarkt) 中的转会和赛季上场事实。两文件同源，转会不能直接证明出场，镜像也可能缺少早期或近期比赛。evidence.json 记录已审条目的资料入口、对应球员 ID 与处理理由。部分另附俱乐部或赛事资料，未全面核对到逐场比赛或精确日期。采集日期不等于资料覆盖到该日。每次更新需要复核新赛季和现役转会。

展示最后一家出道青训。成年联赛的预备队另列，青年联赛 U18/U21 不单列。同期梯队按培养层级顺序排列，不能据此推断精确首秀日期。成年队按出场阶段排列，租借标注，实际回归重新列出，先租后买分列。国家队、教练经历、未出场的合同归属与空窗期省略。遇同轨迹增加位置提示。队徽以当前标识为主，梯队沿用母队徽章并标注阶段。主项目之外的图片来自 ESPN 球队目录及 Transfermarkt 球队图片，来源与校验值见 ../badges/index.json，尚未核实公网再分发授权。

本批使用英德文生涯表比对最后的青训和成年阶段。两个语言版本可能互引。另查上述转会与赛季记录、同源的[比赛与转会数据](https://github.com/dcaribou/transfermarkt-datasets)和 [National Football Teams](https://www.national-football-teams.com/) 的俱乐部赛季表。按姓名、生日和外部编号核对身份。对部分争议阶段另查当地比赛记录、本人自述、足协或俱乐部资料。季表跨度可能包含租期，缺乏具体比赛日期时只能推定阶段。相邻梯队长期交叉时概括主要阶段，不逐场罗列升降。审核结合程序比对与重点补证，未逐场验证所有球员全部比赛。

## 复核与构建

从本目录运行 node collect.mjs 获取候选记录，可断点续取。从上述镜像获取 player_profiles、transfer_history、player_performances 三个 CSV，分别存到项目 outputs/career-quiz/research 下的 profiles.csv、transfers.csv、perf.csv，执行 python crosscheck.py 提取同名候选和赛季记录。手工核对真实身份、青训、成年预备队、先后顺序、租借和出场后更新 decisions.txt 与 references.json。运行 node release.mjs 检查来源对应、顺序、徽章、身份重复与题面冲突，生成发布题库及进度记录。回上级目录运行 npm test。游戏仅加载 released.json，更新后重启本地服务生效。

原 43 张沿用 decisions.txt，本批由 batch.py 合并多方资料。现成记录可直接运行 `node release.mjs` 和 `python report.py` 重建游戏数据和报告。要重新跑比对，需要本地 outputs/career-quiz/research 的 cache.json、resources.json、crests 图片及清单，Python 环境需安装 Pillow。prepare.py 生成索引，dates.py 加入逐场日期，review.py 检测差异，adjudicate.py 记录逐人补证。运行 `python batch.py` 会输出候选至缓存目录的 eligible.json，`python contact.py` 生成队徽总览。对照原始记录检查身份、先后、出场与徽章后，逐条更新 approvals.json 的 fingerprint，再运行 batch.py、release.mjs、report.py 并测试。未获确认或指纹变化的候选留在待核列表。

