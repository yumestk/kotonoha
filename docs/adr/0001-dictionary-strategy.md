# ADR 0001 · MVP 离线词典策略

状态 **已选定，Phase 0A-R1**。日期 2026-12-02。

采用 B，单份精简版 English Wiktionary 和原生 IndexedDB。扩展 origin 流式导入本地词库，查词按规范化表层和词形索引取候选，由用户选择词义。在活动 Service Worker 生命周期内复用连接，打开连接时检查一次导入标记。Chrome 实测支持本地消息和已导入词库，断网查询无应用网络请求。

## 取舍

B 在冻结集查到 27/27 通用词、32/32 个预期词形和 25/25 条完整短语。保留原标准计 20/25 技术义项，D026 标注修正后为 21/25，另外四条属于原词条覆盖边界。双词典语境覆盖相同，额外返回 274 条候选。Simple 的清晰措辞有学习价值，九条旧研究例句中六条对当前语境可用，默认分发数据已去掉未核实的例句。保留 Simple 作为将来可单独验证的可选学习增强。 [根因和选型证据](../research/dictionary-spike-revision-r1.md) · [原始五样本回溯](../research/technical-sense-miss-analysis.md)

默认发布候选为 52.90 MB gzip，实际 IndexedDB 约 318.54 MB。Chrome 中真实 Worker 冷查 P95 5.5 ms，进程重启后首查 P95 360.3 ms。后者主要花在数据库打开，记录为当前硬件上可接受的低频取舍。首次导入需要约一分钟，导入应与首次查询区分。后续再在 Edge 正常安装链路和较慢设备上验证体验。 [原始生命周期结果](../../spikes/dictionary-engine/benchmark/results-r1/lifecycle-chrome-B.json)

派生字典在分发时附带来源、版本、归属和数据许可。默认构建省略无法确认例句级分发权利的文本。复习时可优先使用用户当地收集的语境，任何日后补充的共享例句应携带可核实来源与适用条款。应用代码许可证由项目所有者单独决定。 [数据许可和例句审计](../../licenses/README.md)

Phase 0A 的决定为暂定，这份 R1 ADR 更新了选择。旧实验报告与原始评分仍供追溯。 [Phase 0A 报告](../research/dictionary-spike-report.md)
