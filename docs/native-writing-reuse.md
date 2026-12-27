# Writing Lab · 母语写作首版选型与复用清单

**调研日期**　2026-12-26　｜　**当前范围**　以中文为例，使用本人中文范文指导中文新稿。外语写作单独规划。

**选型已更新**　[项目需求](PRD.md) 确定首版优先接入 DeepSeek API，保留模型替换接口和离线分析能力。下文保留本地权重的调研结果，首版无需安装推理服务或下载权重。外语写作留待后续。第三方项目均处于源码评估阶段。

## 1. 首版要交付的体验

作者添加自己写过的中文文章，指定这次想写的内容、文体和读者。系统让作者检查它理解的写作习惯，展示本次选中的几条规则、示例和事实，再生成中文稿。每条规则能点回原文，每个版本能看到改动，删除一篇文章后可以看到哪些判断失去了依据。

开发分两步。先做**从提纲写新稿**，检验作者组织观点的方式能否迁移到新内容。再做**按原稿修订**，优先保留本人合适表达，支持锁定句子和仅修改选中段落。两条路径的明细、权限和历史版本共用同一套数据。

## 2. 最值得打开的源码

下列结论来自仓库说明、接口定义与静态源码检查。许可证按检索时仓库文件记录。复用前固定提交，保留所用文件的许可及版权声明，单独核对依赖、示例语料和权重条款。

### 2.1 规则如何进入写作任务

**[Liltloom / 语织](https://github.com/Adkid-Zephyr/Liltloom)**　[MIT](https://github.com/Adkid-Zephyr/Liltloom/blob/main/LICENSE)

- 从 [types.ts](https://github.com/Adkid-Zephyr/Liltloom/blob/main/src/types.ts) 看独立偏好条目。每条带所属场景、证据数量、来源类别、状态、锁定标记。明确指令、用户修订、强弱观察可以分别处理。
- 从 [compiler.ts](https://github.com/Adkid-Zephyr/Liltloom/blob/main/src/compiler.ts) 看如何将大量偏好筛成一次任务可用的说明。compileStyle 根据优先级和上下文预算保留规则，记录被选中的 ID，并可带入最多三条示例。这个数量是上游实现选择。
- [core.ts](https://github.com/Adkid-Zephyr/Liltloom/blob/main/src/core.ts) 将规则逻辑与宿主插件分开。[features.ts](https://github.com/Adkid-Zephyr/Liltloom/blob/main/src/features.ts) 依赖 Node 内建模块，适合评估在本机 Node 服务接入。原生 UI 依赖 DeepSeek Harness，现有静态网页不能直接加载整套插件。
- **需要补齐**　它的基础统计面向消息。长文需要按作品、段落和句子重算，不能将长期累加值视为唯一证据。保留每篇原始贡献后才能从档案中完全移除一篇。

### 2.2 中文风格档案应该长什么样

**[Style Alchemy](https://github.com/snowmays/style-alchemy)**　[MIT](https://github.com/snowmays/style-alchemy/blob/main/LICENSE)

先看[结构化档案规范](https://github.com/snowmays/style-alchemy/blob/main/references/style-profile-schema.md)，再看[分析框架](https://github.com/snowmays/style-alchemy/blob/main/references/analysis-framework.md)。可以沿用标题、开头、段落节奏、语言风格、结尾、场景补充、避免项和可调参数等分组。Markdown 用于人读，JSON 或 YAML 供程序使用。建议内部只维护一套字段，由同一份记录导出不同格式。

**需要补齐**　风格结论下附证据集合、反例、适用体裁、提取版本和用户修订。标题习惯只对需要标题的任务有效。技术报告不应被强加公众号开头。

### 2.3 中文样本如何清洗和计量

**[persona-voice-skill](https://github.com/KarolYan1215/persona-voice-skill)**　[MIT](https://github.com/KarolYan1215/persona-voice-skill/blob/main/LICENSE)

- [screen_corpus.py](https://github.com/KarolYan1215/persona-voice-skill/blob/main/scripts/screen_corpus.py) 支持按文件或条目筛选，输出保留清单与报告。可以先作为独立离线工具评估，筛选结果交给用户确认。
- [corpus_stats.py](https://github.com/KarolYan1215/persona-voice-skill/blob/main/scripts/corpus_stats.py) 用标准库统计中文句长中位数、分位数、每千字标点、连接词、缓和与肯定用语，并可对照新稿、输出 JSON。适合核对当前八项指标遗漏的部分。
- **注意**　它的中文分句与汉字计数和 [Writing Lab 现有引擎](../web/engine.js) 有差异。先用同一批短句、引号、列表和中英混排样例核对两套结果。保留原口径，给新增特征标注单位和版本。特定短语出现频率不能用于推断作者身份。

### 2.4 档案、样本和生成流程怎样组织

**[AuthorStyle](https://github.com/paladini/authorstyle)**　[MIT](https://github.com/paladini/authorstyle/blob/main/LICENSE)

[架构文档](https://github.com/paladini/authorstyle/blob/main/docs/architecture.md) 把语义、风格、场景和示例分开。可参考[档案构建](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/profile/builder.py)和[候选生成](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/generation/pipeline.py)的模块边界，保留来源片段，分开检查风格、内容和复用，避免用单一分数决定成稿。

**关键限制**　[默认配置](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/config.py)使用测试编码器和模拟生成器。[编码器工厂](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/embeddings/encoders.py)里两种实现均用输入派生的种子生成伪随机向量。[生成适配器](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/generation/providers.py)有真实兼容接口，但不等于有实际风格模型。[统计代码](https://github.com/paladini/authorstyle/blob/main/src/authorstyle/stylometry/base.py)有英语和葡萄牙语规则。[环境要求](https://github.com/paladini/authorstyle/blob/main/pyproject.toml)为 Python 3.11 以上，本机默认 Python 为 3.9.13。优先参考结构，无需为此重建现有项目。

### 2.5 选范文、学修改与管理场景

| 项目 | 可参考的部分 | 接入取舍 |
| --- | --- | --- |
| [Style Distiller](https://github.com/MiaIria/style-distiller) · [MIT](https://github.com/MiaIria/style-distiller/blob/main/LICENSE) | [样本排序脚本](https://github.com/MiaIria/style-distiller/blob/main/scripts/retrieve_samples.py)组合关键词、维度与新鲜度，另有草稿检查和规则导出 | 原权重为 0.5、0.3、0.2。其正则会把连续中文当成长片段，不宜照搬。先按语言、文体与权限筛选，再按写作功能选片段 |
| [Copy Writing](https://github.com/loong-solvable/copy-writing) · [MIT](https://github.com/loong-solvable/copy-writing/blob/main/LICENSE) | [工作流](https://github.com/loong-solvable/copy-writing/blob/main/SKILL.md)分整篇与逐段对照，保留原稿到定稿的变化 | 复用交互设计。改错别字、修事实、改语气应分别记录。一次任务的调整需经作者确认才成为长期偏好 |
| [WriterDNA](https://github.com/liangjfblue/writer-dna) | [场景组织与证据分类](https://github.com/liangjfblue/writer-dna/blob/master/CLAUDE.md)将个人材料与学习对象分开 | 根目录 LICENSE 与 LICENSE.md 未核实到，先参考流程，不复制原文或代码 |
| [Writing DNA Skill](https://github.com/larashero3-dotcom/writing-dna-skill) | 六层文风拆解及可读档案 | [许可证](https://github.com/larashero3-dotcom/writing-dna-skill/blob/main/LICENSE)标为 PolyForm Noncommercial 1.0.0。考虑未来产品用途，首版不依赖其代码或模板 |

## 3. 首版 API 与后续备选模型

**首版选用 DeepSeek API。** 依据[官方接入说明](https://api-docs.deepseek.com/zh-cn/)，可通过兼容 OpenAI 的对话格式调用。拟从本机服务接入，按任务授权发送片段。模型 ID 可配置，凭据与厂商协议只由适配器处理。接口边界和验收见[项目需求](PRD.md)第 8.5 和 10.4 节。免费使用方式与 B 端接入尚未定案。

### 后续需要本地推理或专门检索时再评估

模型的职责要分清。生成模型负责读范文、提取规则和写文章。语义模型查找相关事实。风格编码器提供附加的相似度信号。后两者均不能独立写稿。下表为远端文件标示大小，未计分词器、上下文缓存与运行时内存。

| 角色 | 具体资源 | 文件与许可 | 决策 |
| --- | --- | --- | --- |
| 本地生成备选 | [Qwen3-4B 官方 GGUF](https://huggingface.co/Qwen/Qwen3-4B-GGUF) | [Q4_K_M 单文件 2.50 GB](https://huggingface.co/Qwen/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf) · Apache-2.0 | 后续本地试跑可从这个权重开始。优先测试真实中文段落、规则服从和事实保留 |
| 备选生成 | [Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B) | [Unsloth 社区量化 Q4_K_M 2.74 GB](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/main) · Apache-2.0 | 同一提纲下比较效果。无需同时加载两款，社区量化与原始发布分开记录 |
| 中文素材检索 | [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) | [原始 safetensors 95.8 MB](https://huggingface.co/BAAI/bge-small-zh-v1.5/tree/main) · MIT | 文库较小时先手选。检索困难时再加。JS 可评估 [Xenova 转换版](https://huggingface.co/Xenova/bge-small-zh-v1.5/blob/main/README.md)，[量化 ONNX 权重 24 MB](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/main/onnx)，分发前另核转换版许可 |
| 风格向量 | [mStyleDistance](https://huggingface.co/StyleDistance/mstyledistance) | [safetensors 556 MB](https://huggingface.co/StyleDistance/mstyledistance/tree/main) · MIT | 训练包含中文，论文中的作者身份验证实验使用希腊语、西班牙语和荷兰语。先检验同一作者不同题目与不同作者同题目的区分能力。[验证范围](https://aclanthology.org/2025.findings-acl.869.pdf#page=5) |
| 备选作者向量 | [Multilingual Style Representation](https://huggingface.co/Blablablab/multilingual-style-representation) | [safetensors 2.24 GB](https://huggingface.co/Blablablab/multilingual-style-representation/tree/main)，512 token 输入、1024 维。未核实权重许可证 | 可关注作者表示思路，体量及许可尚不适合首版打包 |
| 固定文风改写 | [StyleLLM](https://github.com/stylellm/stylellm_models) 与 [中文四大名著风格权重示例](https://huggingface.co/wptoux/style-llm-qwen-0.5b) | 两个不同发布，分别有自己的模型卡与底模 | 可参考固定风格迁移的界面。目标是指定文学风格，不能直接替代任意用户档案 |

**本地推理备选。** 后续若需要本地推理，可用 [llama.cpp](https://github.com/ggml-org/llama.cpp) 的 [llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) 读取 GGUF，利用聊天接口和 JSON Schema 约束结构化提取结果。运行时为 [MIT](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE)。结构化输出仍要逐条检查文章 ID、引文及数字能否回到原文。

**设备预算。** 本机为 RTX 3060 Laptop 6 GB 显存、约 16 GB 系统内存，已有 Node.js 24。建议小上下文、单请求、按篇提取，先试 4K 上下文，再按实际显存与截断情况调整。权重文件大小不等于推理显存，本次未测速度、峰值显存或生成质量。模型文件、项目缓存和用户库均放在 E 盘指定数据目录，避免默认下载进系统盘。若选用 Transformers.js，可设置[本地模型位置、缓存与远程加载控制](https://huggingface.co/docs/transformers.js/api/env)。

## 4. 接回当前项目的最短路径

1. **保留现有应用。** [输入输出](../web/files.js)、[中文统计、逐句溯源与版本对照](../web/engine.js)、[交互页面](../web/app.js)继续用。现有[静态入口](../web/index.html)禁止网络连接，保留离线模式。新增写作模式由本机服务提供同源页面与受控模型接口，按权限调用 DeepSeek。浏览器不持有 API 密钥。
2. **一篇一份记录。** 文档按版本存正文、段句位置、权限、体裁、统计和候选规则。长文分段、逐篇汇总，多个片段仍只算一篇。生成时读取当前场景的规则和少量短例，不把全部旧文交给模型。
3. **两份清单独立选择。** 写法看文体、段落功能和作者确认，素材看任务事实与使用授权。作者可查看、换选、锁定或关闭。优先手选，后续再做语义检索。
4. **只生成两份候选供首轮对照。** 同一模型、提纲、事实和长度，一份直接给模型看两三段同体裁范文，请它模仿写作，另一份给相同范文并加入附有原文证据的个人规则。这样可以判断建立档案比直接粘贴范文多带来了什么。隐藏组别请作者选更愿意直接使用的一份，逐句检查是否挪用了旧稿事实、套话或未经授权的原句。
5. **把编辑保存为证据。** 作者从“本次改动、此文体偏好、长期习惯”中选择适用范围。用户明确偏好优先于模型观察。删除一篇后，失去来源的推断退出新任务，其他文章贡献与用户独立确认的偏好继续保留。

### 第一轮验收样例

以中文技术随笔为例，准备几篇本人独立撰写的同类文章、一份新项目的事实清单和一个未用过的提纲。要求工作台能回答四个问题。

- **凭什么这么写？** 点开“常从具体故障开始讲”能看到支持与反例、来源文章和段落。
- **有没有写错事？** 新项目的角色、结果、数字与限制来自本次素材。旧范文中的经历不会凭空出现。
- **改了以后能否生效？** 把某条规则改成“仅博客使用”，技术报告任务不再收到它。禁用唯一证据后，相关推断不再参与写作。
- **作者是否省力？** 记录更喜欢哪版、实际修改用时和主要改动。允许两版都不喜欢。先找到值得复用的写作行为，再决定是否加风格编码器。

**首版明确暂缓**　翻译与外语偏好模型、跨语言风格对齐、LoRA 训练、专用向量数据库、外部检测自动化、插件发布。先让用户用一个中文提纲得到一份愿意继续编辑的中文稿。
