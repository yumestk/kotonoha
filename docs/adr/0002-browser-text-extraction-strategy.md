# ADR 0002 · Browser Text Extraction

状态 **已选定，Phase 0B**。日期 2026-12-02。

采用 Chromium caret 坐标加 DOM Range 验证。默认使用标准 `caretPositionFromPoint`，旧实现使用 `caretRangeFromPoint`。有界地映射当前语义块的可见文本和原始 UTF-16 位置。词边界用控制范围明确的 Unicode 规则，支持技术拼写中的点、斜线、连字符和撇号。语境用保护缩写及技术标识的英语 `Intl.Segmenter` 分句，对行、块和片段明确标注。悬浮和划选都经同一个候选消息通路进入 Phase 0A-R1 冻结的 English Wiktionary IndexedDB。用户选义，捕获留在读取标签的内存里。

## 取舍

- Option/Alt 悬浮默认等待 110 ms，划选需 Option/Alt+Shift+Enter。适合阅读时短时主动查看，保留普通移动、复制和链接行为。盘点了浏览器快捷键差异，Windows 原生键盘仍需补测。
- 使用原生 manual popover 及封闭 Shadow DOM。按可见视口与实际文本矩形定位。手动控制关闭、迟到回复和动态内容生命周期，避免菜单原生轻触关闭和网页动作被无意耦合。
- 加入最小的 X 正文和来源归属规则。其他公开网站沿用语义块提取。真实 X 尚需浏览器访问条件。Edge CDP 复跑通过字典持久性，正常开发者模式一次安装跨重启启用仍需验证。
- 采用试验站点清单。正式权限可考虑可选站点声明或用户显式激活后的 `activeTab`。只用 `activeTab` 时，未经该页用户手势无法靠 Alt 悬浮获得页面访问。

51 项真实浏览器测试均在 Chrome 和 Edge 通过。两套环境各有 80 条预热样本，取词明显低于初步 10 ms P95 预算。可见结果指标低于 100 ms P95 预算。Phase 0B 独立 Verifier 判定 CONTINUE。 [实验数据和边界](../research/browser-text-extraction-spike.md)
