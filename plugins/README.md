# hooks — Claude Code Mods

这里记录各 Claude Code Mod 的入口、职责、运行范围和验证方法。

## 1. 目录与加载关系

```text
plugins/
├── cc-power/hooks/
├── prompts/hooks/
├── html-link/hooks/
├── prompt-band/hooks/
├── prompt-optimize/hooks/
├── sidebar-clear/hooks/
├── diff-changes/
│   ├── hooks/
│   ├── install.mjs
│   ├── rust-image/
│   └── tools/                        # 点选命令与 Node 测试
├── file-diff/
│   ├── hooks/
│   │   ├── hooks.json
│   │   ├── file-diff.js
│   │   ├── diff.js
│   │   ├── diff-view.js
│   │   └── drag.js
│   └── scripts/trackpad.py
└── development-flow/hooks/
    ├── hooks.json
    ├── development-flow.js
    ├── review-snapshot.js
    └── subagent-notes/
```

每个 Mod 的 `hooks/hooks.json` 通过 `modules` 指向自己的入口文件，入口导出 `register`。

## 2. 模块索引

| 模块 | 注册事件 | 运行范围 | 职责 |
|---|---|---|---|
| `cc-power.ts` | `session.start`、`session.end`、`tool.call`、`ui.render` | Claude Code 2.1.334+ 终端 | 折叠、展开和复制工具详情、代码、diff 和长输出，按终端宽度排版 Markdown |
| `prompts.js` | `session.start`、`command.run{command=prompts}`、`ui.render`、`ui.close` | Terminal、Desktop 显示面板；其他 surface 返回文本 | 搜索、浏览本地 Markdown 提示词并填入输入框 |
| `html-link.js` | `ui.render{component=AssistantMessage}`、`session.end` | 仅 Terminal 全屏消息视图 | 将存在的本地 HTML 文件路径显示为可点击链接；会话结束时清缓存 |
| `prompt-band.js` | `ui.render{component=AbovePromptList}` | Terminal | 聚合已安装的草稿优化、子代理派发、文件差异、改动记录、组件点选和提示词库控件 |
| [`diff-changes/hooks/register.js`](diff-changes/README.md) | `session.start`、`command.run`、`prompt.submit`、`turn.start`、`turn.complete`、`tool.call`、`ui.render` | Terminal 面板及会话工具事件 | 记录本轮与会话改动，提供页面和组件对比、点选、逐次审批与轮末验收 |
| `file-diff.js` | `session.start`、`command.run`、`ui.render`、`ui.scroll`、`ui.key`、`ui.message` | Terminal | 打开工作区行内差异面板，长行可横滑 |
| `sidebar-clear.js` | `ui.open` | 支持插件面板的界面 | 为默认背景的插件侧栏补上透明背景 |
| `prompt-optimize.js` | `ui.render{component=AbovePrompt}`、`prompt.edit`、`prompt.change` | Terminal、Desktop | 普通草稿改写与 UI 需求改写；装了 `prompt-band` 时改用 Powerline 控件 |
| `development-flow.js` | `ui.render{component=AbovePrompt}`、`agent.spawn`、`tool.call`、`turn.complete`、`session.end` | 按钮仅 Terminal、Desktop 的主对话 | 直接派发当前草稿给内置子代理，交回结果并审查实际改动；装了 `prompt-band` 时改用 Powerline 控件 |

这里的运行范围是各模块当前代码中的实际判断，不代表所有 Claude Code surface 都支持相同的界面能力。

从仓库根目录试用界面 Mods：

```bash
claude --plugin-dir ./plugins
```

- `prompt-band` 使用 `cc-band-pro` 的配色、圆帽和箭头分隔。输入区可用宽度达到 48 列时，已安装的草稿优化、子代理派发和提示词库可加入 Powerline。达到 64 列时，文件差异也可加入。主对话达到 80 列时，`diff-changes` 显示开关和启用时的审批模式；达到 112 列时，启用状态下还显示「点选组件」及有改动时的「改动记录」。低于 80 列时 `diff-changes` 使用独立按钮行；80～111 列可通过斜杠命令点选或查看改动。各 Mod 支持独立使用，并通过 `powerlineSegments` 渲染入口提供带底色的按钮分段。布局和分隔符由 `prompt-band` 绘制。上游代码采用 MIT 许可。[cc-band-pro](https://github.com/linxuan-sys/cc-skin-pro/tree/main/plugins/cc-band-pro)
- `file-diff` 可通过 Powerline 的 `diff` 按钮或 `/file-diff` 打开。「全部」比较工作区与 `HEAD`，「未暂存」比较索引与工作区，「已暂存」比较 `HEAD` 与索引，「未跟踪」显示新文件。仅「未暂存」用绿色底标出新增行，用红色底标出删除行。每组显示文件数量，列表最多同时显示八项。在列表上滚动鼠标滚轮，或聚焦面板后按 `Shift+↑` / `Shift+↓`，可逐项浏览。面板统一显示行内差异。按住代码区域左右拖动可横滑长行，代码区的滚轮上下浏览差异。横滑时行号和增删标记固定，代码保留语法高亮。按 `r` 刷新，`Esc` 关闭。终端字符宽度处理参考 MIT 许可的 [cc-split-diff-view](https://github.com/neteye-platform/cc-split-diff-view)。
- `sidebar-clear` 改编自 [上游 sidebar-clear](https://github.com/linxuan-sys/cc-skin-pro/tree/main/plugins/sidebar-clear)，保留 MIT 许可。显式背景、设置面板和变更面板继续使用原背景。已装 `prompts` 时，打开 `/prompts` 可以查看效果。半透明程度由终端自身的不透明度设置决定。

`scripts/trackpad.py` 可作为交互式 Claude 的终端输入转接层。若 zsh 已配置透明调用，平时仍输入 `claude --plugin-dir ./plugins`。打开「文件差异」，把指针放在代码区即可双指横滑。实测 tmux 3.4 会丢失一个横滚方向，双向触摸板操作请在 tmux 外使用。

### cc-power

`cc-power` 是独立的 Claude Code 终端 Mod，可从仓库根目录用 `claude --plugin-dir ./plugins/cc-power` 试用。它沿用终端当前主题、原生权限对话和现有 Powerline。

- 工具行带摘要和耗时，点击箭头查看参数及结果，失败时默认展开。Web 和 MCP 的参数、结果各有分隔。纯读取和搜索的连续调用合并为一行。
- Shell 在同一个框里用 Claude 原生配色显示命令，保留换行和缩进。超过终端绘制上限的命令显示预览，并可复制完整命令。标准输出和标准错误分开，长输出保留前 8 行、后 4 行，提供展开和复制。失败的错误输出默认展示。
- 代码和 diff 使用 Claude 原生语法高亮与行号，超过 24 行会折叠。复制按钮取原文，diff 也可以只复制新侧。
- Markdown 表格用青蓝色表头线和白色网格，单元格内的公式转成 Unicode，长内容折行时保持列线对齐。超过 14 条数据可展开。斜杠命令的键值输出用紧凑的双列显示。
- Mermaid 与显示公式用终端字符绘制，行内公式转成 Unicode。无法绘制的图保留源码。

解析和字符绘制改编自 MIT 许可的 [cc-skin-pro 中的 skins 源码](https://github.com/linxuan-sys/cc-skin-pro/tree/0b0c3ae0f2af5fbf3d2b8802126b1d83bacdcf87/plugins/skins)。版权声明见 [cc-power 的 LICENSE](cc-power/LICENSE) 和随附的 Mermaid 渲染器文件头。

## 3. prompts：本地提示词库

使用 Powerline 的 `prompts` 按钮或 `/prompts [关键词]` 打开 Prompt Library。它读取本地 Markdown 文件，在面板中浏览、搜索和选择提示词，再将内容填入当前输入框。

### 配置与扫描

- **目录配置**：读取插件清单 `userConfig.promptsDirectory`，默认 `~/.claude/prompts`；支持 `~/` 开头的路径或绝对路径。
- **扫描范围**：递归扫描目录及普通子目录中的 `.md` 文件。
- **跳过内容**：符号链接、空文件，以及任意层级中名称为 `CLAUDE.md`、`AGENTS.md`、`README.md` 的文件（文件名不区分大小写）。
- **显示名称**：使用文件中第一个一级标题（`# 标题`）；没有标题时使用文件名。
- **目录导航**：没有搜索词时，只显示当前目录的提示词和直接子目录；进入子目录后可以返回上一级。
- **全文搜索**：有搜索词时，跨所有已扫描目录匹配名称、相对路径和文件全文，不需要先进入对应目录。

### 预览与填入

面板选择提示词后，会显示文件开头的 YAML Frontmatter。点击「正文预览」可在滚动区查看正文，底部始终保留填入操作。预览最多显示正文的前 90,000 个字符，填入仍使用全文。可执行以下操作：

| 操作 | 行为 |
|---|---|
| 插入光标处 | 将提示词全文插入输入框当前光标位置 |
| 追加到末尾 | 将提示词全文追加到输入框末尾 |
| 替换输入内容 | 用提示词全文替换当前输入 |
| 插入文件路径 | 将该提示词文件的绝对路径插入光标位置 |

填入后面板保持打开，可以继续选择其他提示词。刷新按钮会重新扫描目录；重新执行 `/prompts` 也会重新加载。

### 运行边界与成本

- Terminal 和 Desktop 支持面板。终端全屏和固定搜索栏、操作栏的纵向滚动需要 Claude Code `2.1.337` 或更高版本。
- 其他 surface（例如 `claude -p`、VS Code 聊天面板）不绘制面板，而是返回提示词列表文本。
- 面板先打开，再分批读取符合条件的 Markdown 文件。全文搜索会随加载更新，结果每页最多显示 100 条。
- 文件内容、搜索词、当前目录和选择状态保存在模块级变量中。面板关闭后释放已加载的文件内容，重新打开时重置搜索和选择并重新扫描；模块重载也会重置状态。提示词内容不会写入插件自己的持久化存储。

**使用建议**：将配置目录指向专用 Prompt 文件夹。不要直接把包含大量文档的整个知识库当作提示词目录，否则每次打开或刷新都可能产生较多文件读取和内存占用。

## 4. prompt-optimize：提示词优化与 UI 优化

在 Powerline 或独立优化栏提供两个入口。成功时结果回填输入框，按 Enter 手动发送。

- **提示词优化**沿用原高档的任务重构指令。
- **UI 优化**使用随 Mod 安装的完整 [finesse-term](https://github.com/mouse-lin/finesse-term) 技能。它读入技能指令，使用上游脚本按草稿原话本地查词，再由当前模型把 Web 或移动 H5 的口语描述改写成可交给 Agent 的界面需求。查词需要 Node.js 20+，词库和许可证随插件分发。

`/update-all finesse-term` 同步工作区内的技能源码。安装副本由 `prompt-optimize` 的市场发布更新。

### 模型调用

- 两个入口都使用当前会话模型的 `high` 推理档，`maxTokens` 为 2048，由宿主管理请求生命周期。
- 模型收到当前草稿和该入口的指令。UI 优化另外提供本地检索到的候选词条。

### 比较、回填与还原

- 如果输入框仍是上一次优化结果，两种方式都从最初草稿开始，便于比较。
- 优化成功后，只回填改写结果，不把原文附加到结果末尾。
- 「还原上次优化」仅在输入框仍保持该次优化结果时恢复原稿。
- 用户在优化期间修改草稿时，模块会检测到内容变化并放弃回填，避免覆盖新内容。
- 用户手动编辑已优化的草稿后，还原快照会失效，不会用旧原稿覆盖新编辑。

### 输入与输出校验

- 输入草稿长度限制为 6～6000 个字符。
- 模型可以返回 `IMPROVE_SKIP`，表示原文已足够清晰或不值得重写。
- 改写结果必须使用约定的 `REWRITE` 输出格式，正文长度为 12～2200 个字符。
- 程序会检查输出格式，并检查原稿中的 URL、`@` 引用、特定形式的路径（如 `~/`、`/home/`、`./`、`../`）和数字字面量是否保留；不满足时拒绝回填。
- 这些程序检查**不等于语义验证**。否定条件、授权边界、业务含义是否被准确保留，主要依赖模型指令，仍需要用户检查优化结果。

### 失败与数据边界

模型取消、超时、空响应、格式异常、硬约束遗漏、权限错误、限流或网络问题都会给出状态提示；失败时保留当前草稿。模块不会因为优化成功而自动发送内容。

草稿会作为模型请求内容发送给当前会话模型。不要把「不自动发送」理解为「内容不会离开本机」；处理敏感信息前应先检查草稿内容及当前模型的数据处理边界。

## 5. html-link：本地 HTML 路径链接

在符合运行条件的助手消息下方追加一行链接，例如：

```text
⎿  report.html ↗
```

点击链接时重新检查文件是否存在，然后尝试使用系统浏览器打开本地文件。

### 识别与展示

- **识别内容**：裸写的本地路径、行内代码中的路径、Markdown 链接目标，以及裸写的 `file://` 绝对路径。
- **忽略内容**：代码围栏中的路径、`http://` / `https://` 等普通网络 URL，以及 `.xhtml`。
- **中文相邻文本**：ASCII 开头的 token（例如 `23-张截图.html`）优先作为完整路径；中文开头的 token（例如 `见index.html`）会先尝试从中文与 ASCII 的边界处分割，再尝试完整 token。像 `见中文文件.html` 这种正文和文件名都可能成立的情况，无法仅凭纯文本可靠区分。
- **相对路径**：按该消息第一次进入处理时记录的 cwd 解析，避免用户之后执行 `cd` 导致旧消息指向改变。
- **存在性**：只有 `$.fs.stat()` 确认目标是文件时才展示链接。
- **数量**：每条消息最多展示 20 个候选文件。
- **追加方式**：先调用 `await next(e)` 获取后续渲染结果，再追加自己的链接行；不替换原消息正文。
- **点击时复查**：点击时再次 stat。文件已被删除或不再是文件时，通过 toast 提示，不会继续打开。

### 缓存与去重边界

- `cwdOf` 按 `requestId` 保存消息首次绘制时的 cwd，采用最多 **512 条**的 LRU 缓存。命中时不重复读取 cwd；超出容量时淘汰最久未使用的消息记录。极旧消息若在记录被淘汰后再次重绘，会按当时的 cwd 重新解析相对路径。
- `statCache` 按绝对路径缓存文件状态，采用最多 **1024 条**的 LRU 缓存。确认存在的文件缓存 **30 秒**；不存在或 stat 失败的路径缓存 **1 秒**，避免流式重绘反复触发文件系统查询。
- `session.end` 会清空两类缓存，覆盖会话结束以及 `/clear`、`/resume`、`/branch` 等会话切换；模块重载也会自然重置缓存。
- 文件在正向缓存有效期内被删除时，消息中的链接可能暂时仍显示；点击时会重新 stat，确认文件不存在后提示用户。文件新建后，负向缓存最多延迟 1 秒才会重新检查。
- 按**绝对路径**去重。同一文件的不同锚点只保留一个链接；不同目录下的同名文件分别保留。只有发生同名冲突时，才把链接标签从 basename 扩展为相对 cwd 的路径；cwd 之外的文件显示绝对路径。

### 打开方式

- **Linux**：优先读取 `xdg-settings get default-web-browser`，解析默认网页浏览器的 desktop 文件 `Exec=`，并直接向浏览器传入本地 `file://` URL。默认浏览器解析结果缓存 30 秒。无法解析时回退到 `xdg-open`，再尝试 `open`。
- **Windows**：使用 `cmd /c start` 打开文件。
- **参数安全**：通过参数数组启动进程，不拼接 shell 命令；每次尝试的超时为 5 秒。
- **反馈**：打开成功或失败都会显示 toast。

### 与 mdview 的依赖

`html-link` 必须位于 `mdview` 的外层，也就是插件加载顺序中 **html-link 应先于 mdview**。

原因：本模块需要先执行自己的 hook，再通过 `await next(e)` 获取内层渲染结果并追加链接。如果 `mdview` 位于外层，并在处理含 `.md` 的消息时直接替换整棵树且不调用 `next`，本模块就没有机会执行。

检查当前启用配置，确保 `html-link` 排在 `mdview` 前面。

**手动验收**：让助手在同一条回复中同时输出一个存在的 `.md` 路径和一个存在的 `.html` 路径，确认 mdview 的 Markdown 展示正常，且下方仍出现 HTML 链接。单独含 HTML 路径的消息不足以覆盖这个顺序冲突场景。

## 6. development-flow：原生子代理派发与回交

在主对话的输入框写好任务后，可以直接点上方右侧按钮，无需 Enter，也不会改写或清空草稿。

- **探索**：直接启动内置 `Explore`，附上 [探索补充说明](development-flow/hooks/subagent-notes/explore.md)。优先使用 `Read`、`Glob`、`Grep`；缺少 `Glob` 或 `Grep` 时，用宿主已有的 `Bash` 执行约定格式的只读 `find` 或 `grep`，无需额外启动参数。插件仍拒绝其他 Shell 命令，保留原生 `SubagentHandback` 回交。宿主禁用了所需的读取或搜索工具时，提示并停止派发。完成后发起主对话汇总。
- **实现（可写）**：直接启动内置 `general-purpose`，将草稿和 [实现补充说明](development-flow/hooks/subagent-notes/general-purpose.md) 送给该代理。点击委派草稿明确写出的实现范围，仍服从宿主权限；Plan Mode 下拒绝启动实现。完成时比较 Git 状态和内容指纹，再让主对话只审查变化路径，包括已暂存、未暂存和未跟踪文件。审查不自动修复，由主对话遵循任务指令，未额外限制主对话工具。

补充说明随插件分发，每次点击读取插件所加载版本的文件正文。两个按钮均传递当前文本草稿、角色说明和主对话最近一条可见回复；没有回复时只传前两项。回复仅作参考，不扩大草稿授权。不传更早的消息、工具调用及结果、图片或附件。普通原生代理派发不受按钮的说明影响；不指定模型，沿用 `CLAUDE_CODE_SUBAGENT_MODEL` 等宿主配置。一次只允许一个按钮派发的任务运行。操作会使用对应的模型额度，汇总或审查还会占一轮主对话。任务本身可在原生任务视图查看。

本机 2.1.310 通过 `turn.complete` 的 `agentId` 关联宿主交付的报告，不从子代理 transcript 旁路读取，也不注册该版本没有的 `agent.report`。如果结束事件未到，下次点击根据宿主任务状态释放已停止的旧任务；切换会话后不会把迟到的结果转交到新会话。

Git 快照以当前工作树为准。不在 Git 仓库、快照失败、HEAD 或分支变化、未合并条目、子模块或超出 100 个变化路径时，不自动确定审查范围，提示需要手动检查。快照能识别期间变化的路径，不能区分同一路径内原有内容或期间并发编辑的作者；忽略文件不纳入自动范围。

没有报告、也没有可审查的 Git 变化时，只显示提示，不开启新的主对话回合。即使没有报告，只要快照确认有变化，仍可审查实际 diff。

插件不依赖或改写 `/plan` 和 `Shift+Tab` 的原生规划流程。

## 7. 测试与验证

从仓库根目录 `/home/duan/plugins` 执行：

```bash
# 运行插件内自动化测试
claude plugin test ./plugins/development-flow

# diff-changes 的 Node 测试（单独执行）
node --test plugins/diff-changes/tools/*.test.mjs

# 检查插件清单、Mod 注册事件和 API 调用
claude plugin validate ./plugins/prompts --strict

# 使用本地工作副本启动 Claude Code，便于实际交互验收
claude --plugin-dir ./plugins/prompts
```

### 当前自动化测试覆盖

主要自动化测试：

- `plugins/prompt-optimize/tests/prompt-optimize.test.ts`：双入口、当前会话模型、UI 技能加载与检索结果注入、原稿复用与还原、输出校验、编辑冲突保护和失败状态。
- `plugins/html-link/tests/html-link.test.ts`：同名不同路径分别展示与同一文件重复锚点去重、重复渲染复用缓存与会话结束后清理缓存、文件状态缓存容量上限淘汰最久未使用记录。
- `plugins/development-flow/tests/development-flow.test.ts`：探索派发草稿并注入说明、默认工具集派发 Explore 且只带最近一条回复、无可用搜索工具时不派发、普通原生派发不加插件说明、空草稿与说明缺失时的拒绝、实现派发给 general-purpose、启动确认后关闭重复派发并强制探索只读与按代理 ID 回交、不改写宿主规划提醒。未运行真实子代理模型。
- `plugins/prompt-band/tests/prompt-band.test.ts` 覆盖分段拼接、按钮点击归属、宽度阈值和独立行回退。
- `plugins/sidebar-clear/tests/sidebar-clear.test.ts` 覆盖第三方插件默认背景、显式背景和宿主内置面板。
- `plugins/file-diff/tests/file-diff.test.ts` 覆盖行内差异的增删顺序与长行横滑到末尾，以及 Git 状态分组时的未暂存文件、新文件和跨分组文件。
- `plugins/cc-power/tests/cc-power.test.ts` 覆盖失败详情的展开与关闭、长代码的折叠与复制、表格和公式的识别。
- `plugins/diff-changes/tools/*.test.mjs` 覆盖视觉历史存储、最新预览队列、原生图片能力检测、审阅配置和轮末验收逻辑。

**prompts 目前没有对应的自动化测试文件。** `html-link` 的真实浏览器启动、点击后的桌面表现与 `mdview` 的跨插件顺序，`file-diff` 的真实横滑与终端宽度差异，以及 `prompt-band` 和 `sidebar-clear` 的实际视觉效果仍需手动验收；`claude plugin validate` 通过不代表这些界面和集成行为已经验证。

### 手动验收清单

- **prompts**：检查目录扫描、跳过规则、嵌套导航、跨目录全文搜索、四种填入操作、刷新和非 Terminal/Desktop 的文本降级。
- **prompt-optimize**：检查普通和 UI 两个入口、UI 术语改写、还原和编辑冲突保护，以及 Enter 正常发送。
- **html-link**：检查裸路径、行内代码、Markdown 链接目标、代码围栏排除、文件不存在、点击打开，以及与 mdview 的混合消息场景。
- **development-flow**：在默认工具集下先获得一条主对话回复，再填草稿点「探索」，确认原生任务收到回复和草稿、能执行搜索且草稿保留；再在普通模式用一个小改动验证「实现（可写）」及主对话 diff 审查。中断无改动的实现任务时，只应显示提示。
- **prompt-band** 检查输入区达到 48 列时的优化、派发分段，64 列时的文件差异分段，80 列时的 Diff 开关及模式，以及 112 列时的点选和改动记录。缩窄窗口后检查独立按钮，再检查优化状态和还原按钮。
- **diff-changes**：在本机已运行的前端中点选组件，确认保存后组件信息进入草稿；检查逐次审批、轮末验收及历史截图对比。实际浏览器和终端图片效果需交互验收。
- **sidebar-clear**：打开 `/prompts` 面板，确认背景沿用终端；设置面板和变更面板保持原背景。

## 8. 维护约定

新增或调整 Mod 时，同步检查以下内容：

1. `hooks/hooks.json` 是否指向导出 `register` 的入口文件。
2. 本文的模块索引、事件、surface 和行为说明是否与代码一致。
3. 是否引入新的模块间或跨插件执行顺序依赖。
4. 是否需要增加自动化测试；无法自动化的部分应列入手动验收清单。
5. 对缓存、权限、模型调用和文件系统行为的描述，是否准确反映实际实现，而不是把设计意图写成程序保证。

本文记录当前实现及其已知限制。若文档与代码冲突，应先核实代码和运行行为，再同步修正文档；不要仅为让测试或文档通过而改变既定行为。
