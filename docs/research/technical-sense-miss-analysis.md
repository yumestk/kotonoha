# 技术义项的五条失败回溯

检查顺序为冻结语境和预期含义、固定 Kaikki 英文原始行、清洗及索引、R1 MV3 实测候选、评测判断。原始输入系 2026-10-01 英文 Wiktionary dump，Kaikki 2026-10-30 提取。原始行号可在 gzip 流中复查，包含同拼写、词性和条目关系。R1 用相同标准匹配已通过的义项，并把唯一明确的标注修正另外计分。 [冻结样本](../../spikes/dictionary-engine/benchmark/fixtures/cases.json) · [原始词条摘录](../../spikes/dictionary-engine/benchmark/results-r1/raw-english-audit.json) · [Chrome MV3 候选](../../spikes/dictionary-engine/benchmark/results-r1/candidates-chrome-B.json)

| 样本 / 词 | 原语境及目标 | 原始词典 | 清洗、查询和评测 | 根因、处理及结果 |
| --- | --- | --- | --- | --- |
| D018 `proxy` | “A proxy MUST forward unrecognized header fields”。名词，替客户端转发请求的服务器 | `proxy` 原始行 268361–268364 有软件接口名词、转发服务器动词。452018 的独立 `proxy server` 有目标概念 | 归一化为 `proxy`。相关名词及动词仍在同名候选中。独立短语有自己的索引键，原行没有可用的名词缩略/同义重定向边 | `SOURCE_MISSING`，缺的是该表层词的精确名词义。完整短语可查，保留两个词头的原义，不添加猜测链接。失败 → 失败 |
| D026 `duplex` | “Duplex streams are streams that implement …”，下文给出 `Readable` 和 `Writable`。词在名词 `streams` 前表双向 | 192460 的形容词有 “Bidirectional (in two directions).” 未标历史。192461 是住宅等名词义 | 归一化为 `duplex`。导入的形容词义在旧和 R1 查词中都存在，候选同时保留名词 | `EVALUATION_ERROR`。旧 gold 把整个短语的名词含义分给单词。冻结 gold 保持失败，修订标注为形容词后命中，单列 [校正记录](../../spikes/dictionary-engine/benchmark/evaluation-r1.json) |
| D029 `fragmentation` | “fewer fragmentation problems than libc malloc”。分配器长期运行时内存碎片化 | 530074 的计算义是文件在磁盘上的碎片和数据包分片。精确短语 `memory fragmentation` 未在这份抽取中找到 | 归一化为 `fragmentation`，原有磁盘及网络义均返回。清洗未删可表达内存分配的目标义 | `SOURCE_MISSING`，接受词库边界。失败 → 失败 |
| D100 `buffering` | “limit the buffering of data to acceptable levels”。临时保存数据以应对速度差异 | 1501952 的名词原义只有 “The use of a buffer.”，原条无结构化名词义项链接。1501951 另有合法 `form_of → buffer` | 归一化为 `buffering`，返回原始名词、合法的动词词形及相关词根词义。两层信息可以帮助继续查找，名词本身仍缺少可独立理解的目标义 | `SOURCE_MISSING`，缺少够具体的独立释义。保留原文和现有词形链接。失败 → 失败 |
| D101 `registry` | “check the npm registry to see if there's something”。软件包索引和分发服务 | 802768 有记录册、登记及 Windows 注册表。精确短语 `package registry`、`software registry` 在此快照未找到 | 归一化为 `registry`，原有名词义都返回。较宽的记录义和 Windows 配置数据库缺少包服务含义 | `SOURCE_MISSING`，接受词库边界。失败 → 失败 |

没有观察到应命中义项被清洗、词形、IndexedDB 导入或查询丢弃。四条缺失维持原判断，共同规范化后的词头和候选在 MV3 查询中复现。D026 同一词义和词性在两轮查询中相同，故 20/25 → 21/25 来自标注修订。 [HTTP 原语境](https://www.rfc-editor.org/rfc/rfc9110.html) · [Node Streams 原语境](https://nodejs.org/download/release/v22.22.0/docs/api/stream.html) · [Redis README](https://github.com/redis/redis/blob/8.2.0/README.md) · [npm 包配置](https://github.com/npm/cli/blob/v11.6.2/docs/lib/content/configuring-npm/package-json.md)
