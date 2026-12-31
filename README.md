# DevTools Copilot

在 Network 面板选中请求，把过滤后的请求和响应加入 AI 对话草稿。DevTools Copilot 提供调试面板和引用能力，[Work Browser](https://github.com/robinlg/work-browser) 提供独立浏览器。

## 选择安装方式

| 使用环境 | 需要安装 | 如何引用 |
| --- | --- | --- |
| DeepSeek Harness | Work Browser 和 [DevTools Copilot 的 DSH 插件](plugins/dsh/README.md) | 从左栏 **开发者浏览器** 打开网页，按 F12，点击 Network 行末图标。点击草稿卡片可回到原请求 |
| WorkBuddy Code 自带浏览器 | [DevTools Copilot 扩展](plugins/workbuddy/README.md) · `robinlg.devtools-copilot` | 点击编辑器标签栏的脉冲图标，在旁边的 Network 面板中添加 JSON 代码引用 |
| WorkBuddy Code 独立浏览器 | 只需 [Work Browser VSIX](https://github.com/robinlg/work-browser/tree/main/plugins/workbuddy) · `robinlg.work-browser` | 点击编辑器右上角的地球图标，打开网页后按 F12。引用后悬停接口名看中文摘要，点击查看全文 |

WorkBuddy Code 的两个入口适用于编辑器模式。独立扩展 0.2.0 的增强面板已适配 macOS 上的 WorkBuddy Code CN 5.1.1 测试版本。若内置资源不匹配，可继续用请求列表和浮窗。工作台模式暂不支持。

## 调整 DevTools 布局

在 DSH 的开发者浏览器和 WorkBuddy Code 的 Work Browser 中，点击 DevTools 右上角的 **⋮ → Dock side**，可选择在当前标签页内浮动，或停靠在左侧、底部、右侧。切换位置或调整大小时，Network 记录和调试连接都会保留。[查看菜单截图](https://github.com/robinlg/work-browser/blob/main/docs/workbuddy-dock.png)

- **停靠时**，将鼠标移到网页与面板之间的细线附近，出现双向箭头后拖动。双击分隔线恢复默认比例。
- **浮动时**，拖动标题栏移动面板，拖动右下角缩放。双击标题栏恢复默认位置和大小。
- **重新打开时**，会恢复上次的位置和各方向的尺寸。关闭面板会结束调试会话，重新打开后需再次触发请求。

WorkBuddy Code 自带浏览器使用独立的 Network 编辑器面板。拖动编辑器分组边界即可调整宽度。需要同一标签页内的 Dock side 菜单时，请从 Work Browser 进入。

## 引用范围

打开 Network 后刷新网页或触发操作，悬停目标请求并点击名称列末尾的图标。插件只添加草稿，消息由你发送。发送前请检查引用全文，尤其是请求正文、响应和内部地址。预览只显示部分内容，常见凭据过滤也无法覆盖所有业务数据。

三种入口共用请求过滤逻辑。能读取的字段取决于浏览器提供的记录。IDE 自带浏览器的请求体、分阶段耗时和发起链可能不完整。Work Browser 从独立的 Chromium 标签读取请求，并在构建 VSIX 时打入本仓库的共享模块。更新这些模块后需要重新打包 Work Browser。

## 代码结构

| 目录 | 职责 |
| --- | --- |
| [packages/core](packages/core/) | HTTP 路径检查、字段过滤、正文解析与引用快照 |
| [packages/devtools](packages/devtools/) | Chromium 请求适配、Network 按钮、调试连接和本地资源服务 |
| [packages/dock](packages/dock/) | DSH 和 Work Browser 共用的 Dock side 菜单、分隔线和浮窗 |
| [plugins/dsh](plugins/dsh/) | DSH 浏览器授权、会话卡片和请求定位 |
| [plugins/workbuddy](plugins/workbuddy/) | IDE 浏览器命令、Network 事件适配、面板、预览和代码引用 |
| [tests](tests/) | 按 shared、dsh、workbuddy 分组的单元测试和集成测试 |
| [scripts](scripts/) | 本地启动、客户端构建和独立打包 |

宿主负责选择浏览器标签、提供调试连接和写入草稿。修改 `packages/dock` 后，在本仓库运行 `npm run build` 更新 DSH 客户端，再到同级的 `work-browser` 仓库运行 `npm run pack:workbuddy` 更新浏览器扩展。

## 开发和打包

在仓库根目录使用 Node.js 24。安装开发依赖后运行 `npm test`。

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 重新生成 DSH 客户端。修改客户端后将 [dist/client.js](dist/client.js) 一同提交 |
| `npm run pack:dsh` | 在 release 目录生成 DSH 的 npm 包 |
| `npm run pack:workbuddy` | 为 IDE 自带浏览器生成 `release/devtools-copilot-0.2.0.vsix` |
| `npm run test:desktop` | 用临时 DSH 配置和本机模拟网页测试原生浏览器 |
| `npm run test:both` | 在同级目录准备好 `work-browser` 后，联调 DSH 的独立浏览器、DevTools 和请求引用 |
| `npm run test:workbuddy:vsix` | 用本地 VSIX 测试副本打开面板并点击请求行末按钮，将结果截留到临时文件 |
| `npm run test:workbuddy:cdp` | 在临时 WorkBuddy 实例准备 DevTools 资源，退出后用无调试端口的实例验证 Network 引用 |

桌面集成测试默认使用 macOS 安装路径。准备资源的实例会短暂启用本机调试端口。默认测试不调用 WorkBuddy 对话命令。详见 [WorkBuddy 测试入口](tests/workbuddy/cdp.cjs) 和 [DSH 联调说明](plugins/dsh/README.md#开发与测试)。

## 从旧版迁移

DSH 的 GitHub 直装标识和 npm 构建名统一为 `devtools-copilot`。用于 WorkBuddy Code 自带浏览器的扩展标识为 `robinlg.devtools-copilot`。两个安装包分别维护版本号，只包含各自需要的代码。

DevTools Copilot 原名 DevTool Bridge。它将网络请求加入 DSH 或 WorkBuddy Code 的 AI 对话，使用时不需要 GitHub Copilot。

- DSH 用户请先停用旧版 `devtool-bridge`、`dsh-web-devtool` 或 `dsh-plugin-web-devtools`，再安装新插件。调试面板会沿用原来的停靠位置和尺寸。
- WorkBuddy Code 用户请先禁用 `robinlg.devtool-bridge` 或 `robinlg.workbuddy-network-quote`，再安装新 VSIX，避免重复入口或快捷键冲突。自定义命令绑定应从 `devtoolBridge.*` 改为 `devtoolsCopilot.*`。
- 已有本地克隆可执行 `git remote set-url origin https://github.com/robinlg/devtools-copilot.git`，并将目录改名为 `devtools-copilot`。Work Browser 仓库名和扩展标识保持不变。
