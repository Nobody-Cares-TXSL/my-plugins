# Obsidian 工具栈文档的更新

> 从 SKILL.md 渐进披露。更新工具链后同步 `~/Project/obsidian/04 调研/工具栈/README.md` 的字段细节与原则。

## 目标文件

`~/Project/obsidian/04 调研/工具栈/README.md`

## 要改哪些字段

- **信息获取章节**：last30days 通道状态、agent-reach 版本号 + 通道数 + 级别（level: default/optional/experimental）分布
- **全局技能表**：agent-reach 的 skill 描述
- **插件表**：第三方市场插件的技能列表（claude-plugins-official、obsidian-skills、last30days-skill、answer-me-with-html 等）。本仓库自己的 `my-plugins` 市场不在此表内——它的包由本仓库维护，版本随提交走

## 版本检测命令

- agent-reach 版本号：`agent-reach doctor` 输出 JSON 的 `.result.version`（不支持 `--version`，会报 BAD_INPUT）
- agent-reach 通道数：`env agent-reach doctor 2>&1 | grep -oE '"status": *"[^"]+"' | sort | uniq -c`（默认输出 JSON；`--text` 为人类可读表，无"状态："字段）
- last30days 通道状态：在 last30days 技能目录执行 `sh scripts/run-python.sh scripts/last30days.py doctor --cached --json`，按 `.sources[*].audit_state` 分组（working / unverified / could-be-on / not-working；输出开头可能带空行，解析前先取首个 `{`）。技能目录在插件缓存下，用 `ls -d ~/.claude/plugins/cache/last30days-skill/last30days/*/skills/last30days | sort -V | tail -1` 定位

## 文档原则

- 只修改版本/状态字段，不重构结构
- 无变更的工具不改动，在简报里说明「已实测核对，无需改动」即可
- 先 Read 文件再 Edit，保持格式一致
- 不要写 `### v1.xx 主要更新` 版本更新日志段落
- **改完自检**：复核关键版本号与统计数字已同步，避免漏改

## 注意

该文档**无独立日期字段**，不存在「至少更新日期」这回事。版本信息内嵌在标题与表格中。
