# Dictionary Engine Spike 实验报告

**2026-12-02 · REVISE。** 暂选 B（精简版 English Wiktionary + 原生 IndexedDB）。B 达到通用词命中、词形召回和压缩体积目标。技术义项覆盖为 80%。数据库已打开时查询很快，重启后首次打开数据库再查词需要 388–402 ms。

## 评测设计

126 条冻结样本中，118 条有原始语境，8 条是拼写错误、无效输入或预期不存在的表达。纳入 15 份 GitHub README、Issue 和 PR、技术文档及 Go 技术博客，以短语境片段、预期原形、词性和英文目标含义为依据。先从语料挑选、核对并冻结词和语境，再查询词典。通用词 27、技术义项 25、多义词 17、变形场景 25、固定短语 13、日常表达 11。样本是定向挑战集，RFC 9110 和几份 Node、TypeScript、Go 文档贡献较多。结果代表该集；X、俚语和其他阅读场景的覆盖尚待测量。

词命中指任意义项出现。义项命中逐条检查原始释义能否解释语境，接受含义充分的通用释义和有明确重定向证据的同义拼写。要求模型辅助编辑判定明确选出一个实际候选，记录候选散列和完整原文，词典释义均保持原样。技术样本中的 `duplex` 词性标注有歧义，主表沿用冻结标注并另报敏感性。词形召回覆盖所有 32 条 surface 与预期原形不同的样本，包括分到通用词和技术义项的变形，要求结果包含预期原形及词性。词形候选偶有额外词性，尚缺少精确率标注。完整短语查到的分母为所有含空格的 25 条用例，含技术短语 `race condition`，重复拼写在不同语境中各算一条。例句按选中的可用义项统计，C 可取任一来源已认可的义项。

[测试集](../../spikes/dictionary-engine/benchmark/fixtures/cases.json) · [语料与校验值](../../spikes/dictionary-engine/benchmark/fixtures/corpus.json) · [编辑判定](../../spikes/dictionary-engine/benchmark/fixtures/review.json) · [结果 JSON](../../spikes/dictionary-engine/benchmark/results/summary.json)

| 方案 | 通用词命中 | 技术词命中 | 技术义项 | 全部语境义项 | 词形召回 | 完整短语 | 选中义项带例句 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A · Simple English | 25/27 | 13/25 | 4/25 | 50/118 | 31/32 | 6/25 | 45/50 |
| B · English 精简版 | 27/27 | 25/25 | 20/25 | 105/118 | 32/32 | 25/25 | 70/105 |
| C · A + B | 27/27 | 25/25 | 20/25 | 105/118 | 32/32 | 25/25 | 79/105 |
| W · WordNet 对照 | 24/27 | 17/25 | 4/25 | — | 8/32 | 17/25 | 0/4（技术） |

四方案各通过 8/8 负例。W 的义项编辑只覆盖技术词，运行环境为 Node.js，不参与浏览器性能数据。B 相比 A 新增 55 条语境命中。C 在全部测试中保留 A、B 的逐条候选，A 先返回任意结果就停止会丢掉其中 29 条 B 的有效语境命中，包含 `overhead`、`thread` 和技术含义的 `truthiness`。A 和 B 在 50 条样本同时有可用释义。按规范词头、词性和规范化完整释义文本比较，逐样本完全相同的释义为 0，语义互补和文字去重是两种不同的判断。C 在 105 条命中里多提供 9 条选中义项带例句的样本，也多返回 274 条候选。

B/C 缺失的五条严格技术义项为 `proxy` 的 HTTP 转发服务器名词义、`Duplex` 的词性争议用例、内存分配器的 `fragmentation`、解释暂存过程的 `buffering`、包仓库的 `registry`。`proxy` 出现技术动词和宽泛的接口名词，`buffering` 的原释义只指向 `buffer`。把 D026 按形容词接受可把 B/C 提高到 21/25，仍低于 95%。其他值得保留的失败用例包括将 `account for` 用作“把某情况考虑在内”，以及 Git 中的 `check out` 切换指定版本。裁剪对照及原因见[数据源报告](dictionary-sources.md)。

## 释义可读性

对两套词典在同一语境均命中的 14 条样本做模型辅助编辑抽查。按释义能否独立理解、术语负担、是否循环释义分为 1（可直接读懂）、2（可理解但较费力）、3（依赖另一次查词或较难读懂）。A 为 13/1/0 条，B 为 7/5/2 条。Simple 在 `explicitly` 的释义给出直白的解释，English 只复用形容词。English 的 `subtle` 释义有更多层次和较难措辞。两套在 `buffer` 和 `figure out` 都提供直接可用的释义。抽查结果来自编辑复核，尚无目标用户实测。每条评分可以用 review 中的散列回查原始候选。 [A 原始候选](../../spikes/dictionary-engine/benchmark/results/candidates-A.json) · [B 原始候选](../../spikes/dictionary-engine/benchmark/results/candidates-B.json)

## Chromium 性能与存储

实测为真实 Chrome for Testing 148.0.7778.97，macOS 26.4 / Apple M5 / 16 GB，无头，独立 MV3 扩展 origin。每个方案首次导入完整词库、关闭进程，再重启三次验证持久化、依次访问 45 个词，每类 15 个。冷样本指进程重启、DB 打开并读出导入标记后的首次访问，保留操作系统缓存。预热查询在独立会话预热一轮，对 115 个不同拼写测 10 轮。应用页离线后零请求，包括数据和外部网络。离线开关在本地扩展页面装载后启用，浏览器自身后台活动未作为应用查询网络开销。每项百分位用 nearest rank。

| 方案 | 首次导入 | gzip 字典 | 未打包测试扩展 | IndexedDB 目录 | Origin estimate | 预热 P50/95/99 | DB 打开后冷查 P50/95/99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 1.85 s | 2.61 MB | 2.61 MB | 19.49 MB | 15.85 MB | 0.1/0.2/0.3 ms | 0.1/0.3/0.8 ms |
| B | 67.13 s | 57.59 MB | 57.60 MB | 329.60 MB | 320.56 MB | 0.1/0.5/0.9 ms | 0.5/1.9/3.8 ms |
| C | 66.61 s | 60.20 MB | 60.21 MB | 331.26 MB | 330.30 MB | 0.1/0.4/1.0 ms | 0.4/1.8/3.0 ms |

每方案各 1,150 条预热和 135 条冷样本。B 的精确词、词形和短语冷查询 P95 分别为 1.1、2.6、0.9 ms，每类 N=45。B 的三次重启首查若从打开数据库开始计时，结果为 387.5、402.1、401.7 ms。A 对应 16.9、16.7、15.4 ms，C 为 427.0、475.8、423.6 ms。浏览器进程启动耗时在上述计时之外。每方案只测一次全量首次导入，B 和 C 的小差异不支持速度排名。扩展体积是本地未打包测试扩展的文件字节，Web Store CRX 分发大小和真实客户端安装过程尚待验证。

预热批次前后 V8 堆快照分别为 A 2.36→5.61 MB，B 3.80→21.78 MB，C 4.90→15.02 MB。堆快照包含测试页的计时数组和候选构造，受 GC 时点影响。浏览器进程 RSS、IndexedDB 原生内存及峰值未取得。Edge、低配置机器、真实页面悬浮查词和 service worker 生命周期未实测。 [A 原始计时](../../spikes/dictionary-engine/benchmark/results/browser-A.json) · [B 原始计时](../../spikes/dictionary-engine/benchmark/results/browser-B.json) · [C 原始计时](../../spikes/dictionary-engine/benchmark/results/browser-C.json) · [Chrome 扩展存储](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)

## 独立验证

独立 Verifier 检查了代码、固定语料、三份原始压缩文件的 SHA-256、候选和逐次计时，重跑了 TypeScript 检查及引擎测试。在 Simple 数据中发现反向词形索引以及少量与原始释义不一致的词形表。修订后复测 A/C，确认 `thread`、`running`、`written` 的错误反向候选消失，C 候选确实为两套结果的叠加。Verifier 最终判定 **REVISE**。在空目录执行 `npm ci` 及 TypeScript 构建，4 项引擎和 3 项 Python 清洗测试通过。以干净依赖和重新构建的词库复跑 Chromium A，126 条样本的候选文件逐字节相同。三套压缩产物在独立构建目录重建后的 SHA-256 逐一匹配。 [重建校验](../../spikes/dictionary-engine/benchmark/results/rebuild-check.json)

[复现命令](../../spikes/dictionary-engine/README.md) · [ADR 和 Phase 1 前置项](../adr/0001-dictionary-strategy.md)
