# My Plugins

Claude Code 和 Codex 共用一份 `master-plugin` 技能包。Claude Code 的界面 Mods 可以按需独立安装。

## 安装

Claude Code 安装通用技能包

```bash
claude plugin marketplace add Nobody-Cares-TXSL/my-plugins
claude plugin install master-plugin@my-plugins
```

Codex 安装同一套通用技能

```bash
codex plugin marketplace add Nobody-Cares-TXSL/my-plugins
codex plugin add master-plugin@my-plugins
```

Claude Code 中用 `/master-plugin:push` 调用示例技能，Codex 中用 `$push`。要单装某个 Mod，例如提示词库，执行 `claude plugin install prompts@my-plugins`。本地开发时，市场来源可以填写仓库的绝对路径。

## 通用 Skills

| 技能 | 用途 |
| --- | --- |
| `deep-read` | 智能阅读与长文压缩 |
| `distill-session` | 复盘工具与插件摩擦，逐条确认修复 |
| `explain` | 解释代码。有渲染工具时生成 HTML 图解，也可输出 Markdown |
| `push` | 拟定约定式提交，分别确认提交和推送 |
| `sync-statusline` | 同步 Claude Code 状态栏中已启用插件的命令速查 |
| `update-all` | 更新本地开发工具链和 Claude Code 插件，支持按组件执行 |
| `update-my-plugins` | 维护、发布和刷新本市场里的指定技能或 Mod |
| `write-docx` | 使用 docx.js 生成中文 Word 文档 |

## Claude Code Mods

| 插件 | 用途 |
| --- | --- |
| `cc-power` | 展开工具调用和长输出，在终端显示代码、diff、表格、Mermaid 和公式 |
| `development-flow` | 从当前草稿派发原生子代理，回交报告并审查实际变更 |
| [`diff-changes`](plugins/diff-changes/README.md) | 查看本轮及会话改动、点选组件、回看视觉差异，并支持逐次审批与轮末验收 |
| `file-diff` | 在终端查看 Git 工作区的行内差异，支持长行横滑 |
| `html-link` | 将消息里的本地 HTML 路径显示为可点击链接 |
| `prompt-band` | 在终端输入框上方用 `cc-band-pro` 的 Powerline 样式聚合已安装的草稿优化、子代理派发、文件差异、改动记录、组件点选和提示词库控件 |
| `prompt-optimize` | 普通提示词优化和基于 `finesse-term` 的 UI 需求改写，结果回填输入框 |
| `prompts` | 用 `/prompts [关键词]` 浏览、搜索和填入本地提示词 |
| `sidebar-clear` | 让未指定背景的插件侧栏沿用终端背景和透明度 |

Claude Code Mod 的配置、行为和测试见 [Mod 说明](plugins/README.md)。

## 从旧版迁移

1. Claude Code 中若自定义过 Prompt Library 目录，先记下旧插件的 `promptsDirectory`。
2. 刷新 Git 市场。Claude Code 用 `claude plugin marketplace update my-plugins`，Codex 用 `codex plugin marketplace upgrade my-plugins`。
3. 更新已安装的 `master-plugin`。Claude Code 用 `claude plugin update master-plugin@my-plugins`，Codex 用 `codex plugin add master-plugin@my-plugins` 刷新安装。
4. 在 Claude Code 中按需安装 Mods。装好 `prompts` 后，在插件管理中把自定义目录填到它的 `promptsDirectory`，默认目录为 `~/.claude/prompts`。重开会话加载插件更新。

## 仓库结构

```text
.
├── .claude-plugin/marketplace.json    # Claude Code 市场
├── .agents/plugins/marketplace.json   # Codex 市场
├── master-plugin/                     # 双端共用的技能包
│   ├── .claude-plugin/plugin.json
│   ├── .codex-plugin/plugin.json
│   └── skills/
├── plugins/                           # Claude Code Mods
│   ├── README.md
│   ├── cc-power/
│   ├── development-flow/
│   ├── diff-changes/
│   ├── file-diff/
│   ├── html-link/
│   ├── prompt-band/
│   ├── prompt-optimize/
│   ├── prompts/
│   └── sidebar-clear/
└── tests/run-all.sh                    # 仓库测试入口
```

`DOC/` 用于本地文档剪藏，由 Git 整体忽略。
