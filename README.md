# Writing Lab

**Writing Lab 的新方向是个人文章风格管理器。** 在本机整理文章和写作习惯，需要改稿时，把选定的写法交给 Codex。日常管理无需 API 密钥。

[项目需求 v0.4](./docs/PRD.md) · [Codex 增强版提示词模板](./docs/PRD.md#润色提示词示例) · [本机文库](./docs/local-library.md) · [体验离线分析](./web/index.html)

**当前进度**　已有文章分组、写法统计、规则、偏好和快照。在「写作风格 → 提炼风格」可以把文章交给 Codex 归纳写法，再核对并导入结果。在「导出风格」可以核对写法和范例，复制或下载 Codex 增强版提示词。写作台导出的是稿件。

## 既有功能与技术文档

[架构与技术决策](docs/architecture.md) · [第一阶段任务与验收](docs/phase-1.md) · [第二阶段任务与验收](docs/phase-2.md) · [第三阶段任务与验收](docs/phase-3.md) · [第四阶段技术路线](docs/phase-4.md) · [首版验收](docs/phase-4-validation.md) · [第五阶段 · 体裁与风格分离](docs/phase-5.md)

[第六阶段 · 个人风格学习](docs/phase-6.md) · [第七阶段计划 · 写作诊断、局部编辑与作者反馈](docs/phase-7.md)

## 现在可以使用什么

**本机文库**　安装 Node.js 24.14 或更高版本，在根目录执行以下命令。首次安装依赖需要网络，之后可以断网启动。

```sh
npm ci
npm start
```

在浏览器打开 [本机文库](http://127.0.0.1:4317)，用 Ctrl+C 停止服务。支持批量导入、[体裁建议与一键确认](docs/local-library.md#体裁与未分类)、自选文章组成写作风格、版本与恢复、文章及段句排除、素材证据、快照和旧实验。详见[本机文库使用与数据管理](docs/local-library.md)。

**模拟切换身份**　在右上角点击“默认用户”，创建并进入独立文库。文章、原件、风格、素材、写作历史和自检结果按身份保存。仅供本机模拟，无密码，任何能打开页面的人都可以切换。详见[身份与数据目录](docs/local-library.md#切换本机身份)。需要清理测试数据时，切换到目标身份，在右上角昵称菜单选择[删除当前用户](docs/local-library.md#删除当前用户)。

**本机自检**　[安装中文模型](docs/local-library.md#中文本机自检)后，在文章详情或历史稿中按需检查。本机分数仅供参考。中文代拟稿或待核实稿需为当前版本[登记外检结果](docs/local-library.md#登记外检结果)，GPTZero 全文 Human 或 Turnitin 通过才可作为人类风格样本。版本对照会列出变化句子。原始创作记录和个人事实仍独立管理。

**写作台**　点「新建草稿」直接写正文，自动保存到本机，可收起设置栏、切换草稿或导出 TXT。「AI 辅写」支持选区润色和光标续写，默认保留原文，核对红绿差异后[逐处合并建议](docs/local-library.md#保留手写正文逐处合并建议)。还可预览选材、导入外部成稿并做同题对照。点右上角昵称 → **模型设置**，按身份配置 DeepSeek 或兼容服务，在 Windows 上加密保存密钥。详见[设置与逐次授权](docs/local-library.md#可选的-deepseek-连接)。远程请求可能计费，默认关闭。

**修订与反馈**　从写作台进入「写作历史 → 修订历史稿」。选中文字即可锁定、局部修改或逐次预览模型建议。保存会追加版本。可以比较任意两版、恢复旧稿、确认偏好的适用范围、复查事实并导出 TXT 或 Markdown。[离线演示和验收记录](docs/phase-4-validation.md)包含可直接使用的合成例子。

**独立离线分析**　直接在 Chrome 或 Edge 中打开 `web/index.html`，即可用合成示例体验导入范文、对比多版稿件、逐句核查来源和保存实验。无需账户、服务或 API 密钥。该页面仅在内存中编辑，离开前请手动保存。

![Writing Lab 合成示例](./docs/preview.png)

## 后续方向

Codex 增强版已支持预览、复制和下载同一份 Markdown 提示词。先用真实原稿试用，再决定如何管理其他作者的参考作品。站内生成、模型对比和检测优化暂缓扩展。既有设计与实验可查阅[数据库设计](./docs/database-design.md)、[模型选型](./docs/native-writing-reuse.md)、[算法说明](./docs/guide.md)和[原稿修订实验](./experiments/first-study.md)。

## 工作区

| 路径 | 用途 |
| --- | --- |
| [web/](./web/) | 原有静态应用和演示数据。核心算法集中在 [engine.js](./web/engine.js) |
| [client/](./client/) | 新文库页面，复用原有文件解析 |
| [server/](./server/) | 本机 HTTP 服务、数据库迁移与文库业务 |
| [tests/](./tests/) | 引擎单测、桌面与移动端浏览器回归测试 |
| [docs/](./docs/) | 操作说明、计算方法和合成示例截图 |
| [experiments/](./experiments/) | 实验设计、后续复算脚本和可公开结果 |
| [private/](./private/) | 本机个人材料。除说明文件外默认被 Git 忽略 |

## 开发与测试

引擎测试无第三方依赖。完整测试使用 Node.js 24.14 或更新版本、本机 Chrome 和开发依赖，可以用环境变量 `CHROME_PATH` 指定 Chromium 可执行文件。

```sh
npm run test:engine
npm ci
npm run check
npm run test:library
npm test
```

完整回归应检查 skipped 数量为零。若发布静态演示，仅发布 `web/` 目录，避免打包个人实验材料。项目级 npm 缓存在 private/cache/npm/，不会改变全局配置。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。改写自其他项目的代码见[第三方代码](THIRD-PARTY.md)。
