# DevTools Copilot · DeepSeek Harness

在 DeepSeek Harness 的开发者浏览器中打开 Chromium DevTools。找到失败的请求后，点击 Network 行末的引用按钮，就能把请求和响应放进当前会话草稿。

[安装](#安装) · [引用请求](#引用请求) · [引用内容](#引用内容) · [常见问题](#常见问题) · [开发与测试](#开发与测试)

![左侧草稿中的两条请求引用与右侧网页和 Network 调试面板](../../docs/request-quote.png)

## 安装

请先安装 Work Browser，再安装 DevTools Copilot。Work Browser 的新构建名为 `work-browser`，目前 npm 已发布的浏览器包名为 `dsh-plugin-dev-browser`。从 DevTool Bridge 迁移时，请先停用 `devtool-bridge`，再安装新插件。DevTools Copilot 发布到 npm 后，可在 DSH 的 **插件 → 添加插件** 中选择 **npm 官方源**，输入 `devtools-copilot` 安装。

### 通过 GitHub 安装

两个插件单独安装。已在 Apple Silicon Mac 和 DeepSeek Harness `0.4.0-rc.2` 上验证。无需手动编译。

1. 在 DSH 打开 **插件 → 添加插件**。如尚未安装 [开发者浏览器](https://github.com/robinlg/work-browser)，先粘贴以下地址，点击 **安装 → 立即启用**。

   ```text
   https://github.com/robinlg/work-browser
   ```

2. 再次打开 **添加插件**，将以下地址粘贴到顶部输入框，安装源保持默认，点击 **安装 → 立即启用**。如果 DSH 提示重启，请按提示操作。

   ```text
   https://github.com/robinlg/devtools-copilot
   ```

3. 从左栏 **开发者浏览器** 打开 HTTP 或 HTTPS 网页。首次打开需等待浏览器下载并校验 Electron 运行环境。
4. 按 <kbd>F12</kbd> 或点击地址栏旁的代码图标。部分 Mac 键盘需要按 <kbd>fn</kbd> + <kbd>F12</kbd>。

## 调整面板位置

打开 DevTools，点击工具面板右上角的 **⋮**，在 **Dock side** 一行选择位置。从左到右依次为 **标签页内浮窗、左侧、底部、右侧**。首次打开默认停靠在底部，切换位置时会保留 Network 记录。

- **停靠**时把鼠标移到 1 像素分隔线附近，出现双向箭头后拖动调整宽度或高度，双击恢复当前方向的默认比例。
- **浮动**时拖动标题栏移动面板，拖动右下角缩放，双击标题栏恢复默认位置和大小。浮窗仅在当前网页区域内移动。
- 也可以聚焦分隔线、标题栏或缩放手柄后按方向键微调。插件在本机记住上次选择、各方向的比例和浮窗位置及大小。

## 引用请求

1. 打开 **Network**，再操作网页触发请求。面板打开之前的请求不会自动补抓。
2. 将鼠标移到目标请求行末，点击引用按钮。插件只添加草稿卡片，不会发送消息或重放请求。
3. 在草稿或已发送的消息中悬停引用，通过 **Request**、**Payload**、**Response**、**Timing** 和 **Initiator** 查看详情。选择 **原文** 可核对交给 DSH 的整段引用，按 <kbd>Esc</kbd> 收起。
4. 点击草稿中的卡片可返回 Network 并高亮原请求，即使多次调用了相同地址也能区分。
5. 检查引用原文，确认可以共享后再发送。

![Network 中同一路径的两次请求，分别返回 HTTP 200 和 500](../../docs/network.png)

例如，选中一次成功和一次失败的请求后，可以这样提问。

> 对比这两次请求的状态码、耗时和发起链。哪些差异值得优先检查？还缺哪些信息？

## 引用内容

卡片保存添加时的快照。以下字段按实际可用情况写入。

| 分组 | 内容 |
| --- | --- |
| Request | 页面来源、方法、请求来源和处理后的路径、请求 ID、部分请求头 |
| Payload | Request 中的查询参数和请求体，重复的表单参数按顺序保留 |
| Response | HTTP 状态码、部分响应头、可识别的数字业务码和响应正文 |
| Timing | 发起时间、总耗时、排队、连接和等待等阶段耗时 |
| Request initiator chain | 触发请求的页面、脚本或上游请求路径 |

> [!WARNING]
> 发送消息时，AI 会收到引用中的查询参数、表单、请求体和响应正文。插件排除敏感 HTTP 头，跳过部分登录、口令和验证码路径，并用 `[已隐藏]` 替换匹配的凭据。**自动过滤无法识别所有隐私信息，请在发送前查看原文。**

字段按完整名称匹配，忽略大小写、下划线和连字符。例如 `access_token` 会被隐藏，`tokenCount`、`passwordPolicy`、`key` 和 `sid` 会保留。如果 `key` 或 `name` 指向敏感字段（如 `password`），对应的 `value` 或 `values` 中的值会隐藏。明显的 Bearer 令牌、JWT 和 PEM 私钥也会按内容过滤。

插件只读取引用当时 DevTools 中可用的文本，不重放请求。文件、二进制数据、未完成或不可读的正文会显示说明。旧引用没有保存的正文需要从 Network 重新引用。

## 常见问题

**切换会话后，调试记录还在吗？**

在开发者浏览器中，面板和 Network 记录跟随原标签保留。切回原会话即可继续调试。只有当前网页能向所属草稿添加引用。再次按 <kbd>F12</kbd>、关闭网页或跨来源跳转会断开当前调试连接。

**为什么点击卡片只显示摘要？**

原面板已关闭、记录被清空或被过滤时，卡片仍能显示快照。每个面板最多保留最近 256 个引用的定位信息。

**为什么从右侧打开网页后无法调试？**

先确认入口是否为 **开发者浏览器**。DSH 内置的 **浏览器** 在常规启动下缺少单标签调试通道。需要排查兼容性时，请使用下面的临时诊断实例。

## 开发与测试

[宿主端入口](host/index.js) 由 DSH 直接加载。修改前端源码后运行 `npm run build`，并将生成的 [dist/client.js](../../dist/client.js) 一同提交。

[scripts/](../../scripts/) 下的「启动 DSH 原生诊断.command」用于临时诊断。普通开发者浏览器无需运行主 DSH 调试脚本。以下 npm 命令均在仓库根目录执行。

安装开发依赖并重新构建。

```sh
npm install
npm run build
npm test
```

将 [Work Browser](https://github.com/robinlg/work-browser) 克隆到与 `devtools-copilot` 同级的 `work-browser` 目录。在两个仓库中分别执行 `npm run build` 后再联调。

| 命令 | 用途 |
| --- | --- |
| `npm run start:both` | 在临时 DSH 配置中试用两个插件，沿用浏览器的本地数据目录 |
| `npm run test:both` | 用本机模拟网页验证调试、引用和会话隔离 |
| `npm run test:both -- --check-tools` | 验证分隔线拖动、停靠切换、F12 和跨会话记录保留 |

<details>
<summary>DSH 内置浏览器的兼容性诊断</summary>

`npm start` 使用临时 DSH 配置启动原生调试模式，`npm run test:desktop` 运行对应的自动化测试。调试端口只监听本机，其他本机进程仍可能通过它访问调试实例。请只使用测试账号，完成后退出该实例。

仓库中的主 DSH 调试启动脚本会作用于日常使用的配置。普通开发者浏览器无需运行该脚本。

</details>

[共享过滤与快照](../../packages/core/quote.mjs) · [DevTools 请求适配](../../packages/devtools/request.js) · [调试连接](host/browser.js) · [引用卡片](client/cards.js) · [ws 许可](../../vendor/ws/LICENSE)
