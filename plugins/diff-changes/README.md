# Diff Changes

在 Git 项目中使用 `/diff-changes` 查看插件记录的本轮和会话改动。查看整个工作区与 HEAD 的差异请用独立的 `/file-diff`。

市场发布后可运行 `claude plugin install diff-changes@my-plugins`。本地从仓库根目录试用：

```bash
claude --plugin-dir ./plugins/diff-changes --plugin-dir ./plugins/prompt-band
```

主对话输入区达到 80 列时，Powerline 显示 Diff 开关和启用时的审批模式；达到 112 列时，启用状态下还显示「点选组件」及有改动时的「改动记录」。低于 80 列或未安装 Powerline 时，按钮显示在独立行。80～111 列可通过 `/diff-pick-component` 点选、`/diff-changes` 查看改动。通过 `/diff-picker-status` 查看点选进度，`/diff-cancel-picker` 取消点选。

保存点选后自动将组件名称、页面地址、CSS 选择器和规则文件路径追加到 Claude 输入框草稿，等待用户补充需求并发送。输入框暂不可写时会给出提示。

Powerline 的「Diff:开 / Diff:关」是本会话的总开关，也可运行 `/diff-toggle`。默认关闭；开启后使用逐次审批模式，Edit / Write 先弹出待审批差异。轮末验收模式按 Claude 自身权限写入后进行验收。记录已落盘的改动和组件点选也随总开关启用。关闭不清空既有历史，只停止预览、采集和点选，并保留 Claude 本身的权限与自动模式规则。

## 运行依赖与配置

| 功能 | 依赖 / 入口 |
| --- | --- |
| 基本 Changes | Claude Code CLI（旧包验过 2.1.353）、支持该 Mod Hook 的宿主、Git、Node.js 22+ |
| 图片 | Python 3 + Pillow 保留为回退。在 Linux 可运行安装入口自动编译 Rust；需要 rustc、系统链接器（通常是 cc）和 libpng16；不附浏览器 |
| 整页与组件 | 本机已有 Playwright 与可用 Chromium（不随插件打包）；设置 `CLAUDE_DIFF_UI_URL` 为显式本机页面，必要时指定 `CLAUDE_DIFF_UI_CHROMIUM`。带登录态等未验证场景不要直接套用 |
| 点选 | `/diff-pick-component`；或调用 `node /绝对路径/diff-changes/tools/pick.mjs http://127.0.0.1:5173/`。默认规则 `.claude/component-diff.json`；无需手动添加标记，自动使用已有属性、CSS 类名或 DOM 位置。页面结构变化后可重新点选 |
| Vue / JSX / TSX / Svelte 隔离预览 | 项目已装 esbuild 及对应框架编译依赖；按实际入口设置 `CLAUDE_DIFF_APPROVAL_SOURCE_ROOT`、`CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY`、`CLAUDE_DIFF_APPROVAL_SOURCE_HTML` |
| 本机前端未启时 | 可选 `CLAUDE_DIFF_UI_DEV_ARGV`（信任的 argv JSON，不经 shell）；monorepo 可设 `CLAUDE_DIFF_UI_FRONTEND_DIR`。先让已有服务器正常运行，跑通基本路径后再开自动启动 |
| 并行预览 | 可选 `CLAUDE_DIFF_UI_PARALLEL_CAPTURE=1`，只并行生成前后画面，不代表并行审批或自动写入 |

## 自动识别与启动

手动设置的 `CLAUDE_DIFF_UI_URL` 优先。未设置时，点击「点选组件」才从当前项目的有限目录及明确元数据识别。不执行配置文件、不扫描公网、不从网页接收命令、不安装依赖。已有页面显示标题和地址待确认；身份标记匹配可以复用。Vite 只对有本地依赖、标准简单 dev 配置的单一项目提供冷启动；确认界面显示命令与目录。遇到多个候选、地址占用但不匹配、接口文档、HTTP 重定向或不明确的框架配置时，不猜测、不换端口启动、不关闭原服务。

Spring Boot 和独立 HTML 只识别并复用已在运行的本机页面，不自动执行 Maven、Gradle 或开启一个未经配置的静态服务器。动态端口、Profile 等未能定位时，直接配实际 URL。前端在同一文档内完成初始化路由切换时，点选使用实际显示的地址；保存后会话记住该地址和前端目录，供同会话的组件前后对比和已配置的待审隔离预览用。临时 Vite 关闭后不会被截图功能偷偷重启；若要持续实时对比，请在项目终端手动启动开发服务，再点选确认一次。前端服务换进程后也应重新点选，旧图不会冒充本轮。不会通过点击配置自动打开源码编译等独立功能。

## 复用本机 Playwright

点选器和前后截图共用同一个解析顺序：可信绝对路径 → 当前 Node 的标准全局目录 → npm 自定义全局目录 → 项目已有依赖。不会安装依赖、修改项目清单，或自动下载浏览器。Linux/macOS 的标准全局目录直接查找，特殊安装位置通过与 Node 相邻的 npm CLI 查询；Windows 可用显式路径。找不到包、配置无效或 Chromium 不能启动会分别提示。

如果同一 Node 环境已经有全局 Playwright，不需要再安装。没有时，可在项目以外的目录执行一次：

```sh
npm install -g playwright
playwright install chromium
```

用 nvm 换 Node 版本后，全局安装位置可能不同。要锁定已有安装，可在可信 shell（不是项目配置）里指定：

```sh
export CLAUDE_DIFF_UI_PLAYWRIGHT_PATH="$(npm root -g)/playwright"
claude
```

如已有经验证兼容的 Chromium 可执行文件，可用原有的 `CLAUDE_DIFF_UI_CHROMIUM` 指定。显式 Playwright 路径无效时不会悄悄换用另一份。普通文本 Changes 不需要浏览器。

## 安装 Rust 图片加速

从本仓库根目录运行一次：

```sh
node plugins/diff-changes/install.mjs
```

这条命令只安装本插件的图片加速器，不替你迁移或启用 Claude 插件。使用已有的 Rust 工具链和 libpng16，无需 Cargo，不联网、不提权。编译后先做一次真实 PNG 自检，再把可执行文件原子保存到用户目录；同版本再次安装会复用，不覆盖未知文件。重开 Claude，插件会自动找到已安装的 helper，不再编译。只在实际需要加速的图片操作时查找，并在会话内缓存查找结果。

缺 `rustc`、编译失败或产物自检失败时，安装结果会明确说明原因；Pillow 仍是回退，继续保留它。若你以前设置过 `CLAUDE_DIFF_RUST_IMAGE_BIN`，它仍优先；要切换到这版自动发现，先取消旧变量。明确停用加速可从可信 shell 设置 `CLAUDE_DIFF_RUST_IMAGE_BIN=off`。

当前 Rust 加速用于待审批面板的滑动对比合成。上下布局直接依次显示前后两张图片，由面板滚动浏览。

## Ghostty / Kitty + tmux 图片预览

Claude Code 的 `Image` 负责把 PNG 透传到外层终端。支持直接运行于 Ghostty / Kitty，以及已启用 `allow-passthrough on`、`focus-events on`、窗口未超出客户端尺寸且仅有一个 Ghostty / Kitty 客户端连接的 tmux 会话。未识别、脱离终端、多客户端或关闭透传时，改动记录回退为色块，待审批面板按代码审阅。可设 `CLAUDE_DIFF_UI_NATIVE_IMAGES=0` 强制回退。

更新后在 Claude Code 执行 `/reload-plugins`。如果点选时临时绑定的开发页消失，重新点选或用 `CLAUDE_DIFF_UI_URL` 配置已运行的开发页。列表中的历史快照仍明确标成历史，不会冒充新一轮。

## 回看视觉改动历史

在「改动记录」点「历史」（快捷键 `6`），或在 Claude Code 输入 `/diff-history`。按时间倒序查看最近 20 轮已成功配对的视觉改动，支持翻页、整页 / 完整组件和三种对比布局。这里只读本机已保存的截图，不会启动前端、修改源码或替你恢复版本。没有视觉变化、采集失败的轮次不进入历史。

历史按项目和 Claude 会话隔离，重载插件或恢复同一个会话后仍可查看；新会话不会混入旧会话。升级前程序已清理的旧截图不可恢复；旧版仍留存的最新截图会在原页面重新绑定后纳入历史。

## 自动弹出写入前的审批

直接用 Powerline 切换，无需项目配置。Diff 开启且选择逐次审批时，即使 Claude 设为 Auto 模式，Edit / Write 也会先停在「待审批差异」，可应用、取消或批注返工；只有选应用才交给 Claude 的文件工具。MultiEdit、NotebookEdit 以及子代理的 Edit / Write 在此模式下会被拒绝。没有可靠画面时明确显示「仅按代码应用」。不拦截终端或其他程序自行改文件；不要指示 Claude 用 Bash 绕过这一审批。

独立 HTML 和只有单一模块入口的 Vue / TS 项目可自动识别入口；不能可靠识别时只审代码。特殊项目仍可选用 `.claude/diff-review.json`（包含 `"version":1,"enabled":true`）配置本机 `url`、页面就绪选择器 `ready`、项目内前端目录 `frontend`、源码 `root`、入口 `entry` 和页面壳 `html`。预览使用内存候选稿、当前项目依赖和隔离 Chromium，不写源文件、不启动 Vite、不访问真实后端。独立快照可能无法还原登录态或依赖接口的数据；不能核实身份的点选组件不会当作组件级证据。

## 轮末验收模式

Powerline 的「逐次审批 / 轮末验收」或 `/diff-mode` 切换当前会话模式。逐次审批的动作不变。轮末验收**已经按 Claude 自己的权限写入**，不是写入前的预览；使用它前先点选一个组件并保持前端运行。使用显式 `CLAUDE_DIFF_UI_URL` 且该页面只有一条点选规则时，可自动锁定该规则。

整轮固定一个组件。完成代码编辑后，Claude 用 `diff_ready` 提交一到六条源于用户要求的浏览器断言，例如文案、属性、启用状态、普通 / 悬停的计算样式。插件独立检查、等待画面稳定，正常收尾时再验证；如果验收后再编辑或执行终端操作、中断、出现后台编辑、断言失败、组件身份不一致，均不自动弹。验收通过但组件没有视觉差异不弹。终端太窄时用「改动记录」入口。当前对比图捕获的是默认状态；悬停等交互可以参与断言，但不是一组额外截图。

## 鼠标查看高清差异

「滑动」模式可用鼠标点百分比轨道，终端按档位移动分割线；点击终端里的图片或「放大原图」会在本机浏览器打开已保存的原始 PNG，可直接点击或连续拖动分割线，支持 1:1 像素。浏览器查看器不访问网络。终端和浏览器的「上下」都按先前、后后连续显示，用滚轮查看，不再拆成上一屏/下一屏。终端图片以面板宽度为限；过大的原图只在浏览器里以完整分辨率查看。

## 复用 Chrome 已打开的页面

点「点选组件」后，已运行的前端可选「复用 Chrome 标签页」或「新开隔离窗口」。复用需要 Chrome 144+，并在 `chrome://inspect/#remote-debugging` 启用远程调试，由用户在 Chrome 的授权提示中同意。该入口只连本机 Chrome、只操作匹配项目地址的标签；不会新建标签、重载、关掉浏览器或读取 Cookie。多个标签同样匹配时不猜，指定具体页面 URL 或关闭重复标签再试。点选完或取消后会移除点选层、恢复原有页面行为并断开连接。差异取证仍使用原来的隔离浏览器，不继承登录状态。
