# DevTools Copilot

在 Network 请求行末点击引用按钮，将过滤后的请求和响应加入当前 AI 对话草稿。悬停接口名可预览详情，消息由你手动发送。

## 选择安装方式

| 使用环境 | 需要安装 | 打开方式 |
| --- | --- | --- |
| DeepSeek Harness（DSH） | [Work Browser](https://github.com/robinlg/work-browser) 和 [DevTools Copilot 的 DSH 插件](plugins/dsh/README.md) | 从左栏 **开发者浏览器** 打开网页，按 **F12** 或点击地址栏旁的代码图标 |
| WorkBuddy Code 编辑器模式 | 只需 [DevTools Copilot 扩展](plugins/workbuddy/README.md)（`robinlg.devtools-copilot`） | 点击窗口标题栏右上角的原生小地球。网页就绪后，扩展会自动打开增强版 Network |

## 布局与操作

### DSH · Work Browser

在 DevTools 右上角的 **⋮ → Dock side** 中选择标签页内浮窗、左侧、底部或右侧。切换位置或调整大小时，Network 记录和调试连接都会保留。点击会话草稿中的请求卡片，可以回到 Network 并高亮原请求。

- **停靠时**，将鼠标移到网页与面板之间的细线附近，出现双向箭头后拖动。双击分隔线恢复默认比例。
- **浮动时**，拖动标题栏移动面板，拖动右下角缩放。双击标题栏恢复默认位置和大小。
- **重新打开时**，会恢复上次的位置和各方向的尺寸。关闭面板会结束调试会话，重新打开后需再次触发请求。

### WorkBuddy Code · 原生浏览器

Network 工具栏右侧的三个图标可切换[下方、右侧上下或三列并排](plugins/workbuddy/README.md#三种布局)。拖动 IDE 分隔线可调节大小。切换布局时会重新读取最近的请求，筛选和滚动位置可能重置。

已打开网页或多个网页同名时，点击编辑器标题栏的脉冲图标或按 **⌘⌥⇧N** 手动连接。无需再打开原生开发者工具。点击会话中的接口名可查看引用全文。

DevTools Copilot 0.4.2 的增强面板已在 macOS 上的 WorkBuddy Code CN 5.1.1 测试。若内置资源不匹配，可继续用请求列表和浮窗。暂不支持工作台模式。

## 引用范围

打开 Network 后刷新网页或触发操作，悬停目标请求并点击名称列末尾的图标。插件只添加草稿，消息由你发送。发送前请检查引用全文，尤其是请求正文、响应和内部地址。预览只显示部分内容，常见凭据过滤也无法覆盖所有业务数据。

两个平台共用请求过滤和引用快照逻辑。DSH 通过 Work Browser 的单标签调试连接读取请求。WorkBuddy Code 使用 IDE 提供的浏览器接口，请求体、分阶段耗时和发起链可能不完整。

## 代码结构

| 目录 | 职责 |
| --- | --- |
| [packages/core](packages/core/) | HTTP 路径检查、字段过滤、正文解析与引用快照 |
| [packages/devtools](packages/devtools/) | Chromium 请求适配、Network 按钮、调试连接和本地资源服务 |
| [packages/dock](packages/dock/) | DSH 的 Dock side 菜单、分隔线和浮窗 |
| [plugins/dsh](plugins/dsh/) | DSH 浏览器授权、会话卡片和请求定位 |
| [plugins/workbuddy](plugins/workbuddy/) | 原生浏览器事件、Network 面板、三种布局和会话引用 |
| [tests](tests/) | 按 shared、dsh、workbuddy 分组的单元测试和集成测试 |
| [scripts](scripts/) | 本地启动、客户端构建和独立打包 |

修改 DSH 客户端或 `packages/dock` 后，在本仓库运行 `npm run build`。WorkBuddy Code 的 VSIX 可在本仓库独立打包。

## 开发与打包

在仓库根目录使用 Node.js 24 运行 `npm ci`，按 [package-lock.json](package-lock.json) 安装开发依赖。更新依赖时请同时提交锁文件。

WorkBuddy Code 的扩展入口是 [plugins/workbuddy/extension.cjs](plugins/workbuddy/extension.cjs)。修改扩展后先运行 `npm run pack:workbuddy` 生成 VSIX，再运行 `npm run test:workbuddy` 验证安装包。`npm run test:workbuddy:vsix` 是同一测试的别名。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行共享模块和两个平台的单元测试 |
| `npm run build` | 重新生成 DSH 客户端。修改客户端后将 [dist/client.js](dist/client.js) 一同提交 |
| `npm run pack:dsh` | 在 release 目录生成 DSH 的 npm 包 |
| `npm run pack:workbuddy` | 为 IDE 自带浏览器生成 `release/devtools-copilot-0.4.2.vsix` |
| `npm run test:desktop` | 用临时 DSH 配置和本机模拟网页测试原生浏览器 |
| `npm run test:both` | 在同级目录准备好 `work-browser` 后，联调 DSH 的独立浏览器、DevTools 和请求引用 |
| `npm run test:workbuddy` | 用本地 VSIX 测试副本打开面板并点击请求行末按钮，将结果截留到临时文件 |
| `npm run test:workbuddy:cdp` | 在临时 WorkBuddy 实例准备 DevTools 资源，退出后用无调试端口的实例验证 Network 引用 |

桌面集成测试默认使用 macOS 安装路径。准备资源的实例会短暂启用本机调试端口。默认测试不调用 WorkBuddy 对话命令。可运行 `npm run test:workbuddy -- --draft` 在隔离窗口核验真实草稿回执，不发送消息。详见 [WorkBuddy 测试入口](tests/workbuddy/cdp.cjs) 和 [DSH 联调说明](plugins/dsh/README.md#开发与测试)。
