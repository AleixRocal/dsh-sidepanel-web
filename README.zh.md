<p align="center">
  <img src="https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/banner.png" alt="dsh-sidepanel-web —— DSH 右侧边栏里的浏览器，DOM 标注直达对话" width="100%">
</p>

<p align="center">
  <strong>DSH 右侧边栏里的浏览器 —— 在 DOM 里标注任意页面，把标注送进对话。</strong>
</p>

<p align="center">
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/AleixRocal/dsh-sidepanel-web/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/AleixRocal/dsh-sidepanel-web?sort=semver&label=release&display_name=tag"></a>
  <a href="https://www.npmjs.com/package/dsh-sidepanel-web"><img alt="npm 包" src="https://img.shields.io/npm/v/dsh-sidepanel-web"></a>
  <a href="https://www.npmjs.com/package/dsh-sidepanel-web"><img alt="npm 每周下载量" src="https://img.shields.io/npm/dw/dsh-sidepanel-web"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/stargazers"><img alt="GitHub 星标" src="https://img.shields.io/github/stars/AleixRocal/dsh-sidepanel-web"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/pkgs/npm/dsh-sidepanel-web"><img alt="GitHub Packages" src="https://img.shields.io/badge/GitHub%20Packages-mirror-24292f?logo=github"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/github/license/AleixRocal/dsh-sidepanel-web"></a>
  <img alt="DSH 0.2.1-rc.2 到 0.3" src="https://img.shields.io/badge/DSH-0.2.1--rc.2%20%E2%86%92%200.3-4f46e5">
  <img alt="Node 22+" src="https://img.shields.io/badge/node-%E2%89%A522-339933?logo=nodedotjs&logoColor=white">
  <a href="https://github.com/awesome-dsh-plugin/awesome-dsh-plugin"><img alt="市场：已收录" src="https://img.shields.io/badge/market-listed-2ea44f"></a>
</p>

<p align="center">
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.md">English</a> · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.ca.md">Català</a> · 中文
</p>

`dsh-sidepanel-web` 在 DeepSeek Harness Web 的右侧边栏里加了一个 **浏览器** 标签页。它是对话旁边的一个真实浏览器，而且能把页面上的任意元素变成给 agent 的一条精确消息。

选中你正在说的按钮、输入框或卡片，写下要改什么，然后插入。消息里带着你的备注、元素的身份和 selector、它所在的页面，以及一张带标注钉的截图。完整的 DOM 数据（HTML、计算样式、尺寸和位置、框架源码）写进标注 JSON，agent 只在需要推断布局时才打开它。Agent 不用再猜你指的是哪个元素，你也不用再用坐标或一堆截图去描述它。

**一眼看懂**

- **是什么：** 一个 DSH Web 插件，在右侧边栏添加 **浏览器** 标签页。
- **agent 收到什么：** 你的备注（放在第一行）、元素身份和 selector、页面 URL、指向标注 JSON 的 `文件#n`（HTML 片段、计算样式、尺寸与位置、框架源码），以及一张带标记的截图。
- **为什么有用：** agent 能在代码里找到对应组件并完成修改，而不是靠像素或“下面那个蓝色按钮”去猜。
- **它不做什么：** 不新增 agent 工具，也不自动操作。浏览器和消息仍由你来驱动。

**源码：** [github.com/AleixRocal/dsh-sidepanel-web](https://github.com/AleixRocal/dsh-sidepanel-web) · **npm 包：** [npmjs.com/package/dsh-sidepanel-web](https://www.npmjs.com/package/dsh-sidepanel-web)

> [!TIP]
> **两种载体，一个流程。** 你正在开发的页面 —— `localhost`、`*.local`、私有 IP、带自签名证书的开发服务器 —— 走同源代理，保持完全可交互。公共页面由宿主机上的真实 Chromium 通过 CDP 渲染，所以 `X-Frame-Options` 和 CSP 拦不住它。面板会自动选择；切换只需一次点击。

![对话旁边打开浏览器面板的 DSH Web](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/01-browser-panel.png)

<p align="center"><em>模拟截图：店铺、对话和 URL 都是虚构的，不包含任何真实账号或客户数据。</em></p>

## 目录

- [怎么用](#怎么用)
- [对话里收到什么](#对话里收到什么)
- [为什么在 DOM 里标注](#为什么在-dom-里标注)
- [两种载体](#两种载体)
- [功能](#功能)
- [快速开始](#快速开始)
- [用法](#用法)
- [配置](#配置)
- [工作原理](#工作原理)
- [会话与人机模式](#会话与人机模式)
- [常见问题](#常见问题)
- [截图](#截图)
- [截图与隐私](#截图与隐私)
- [安全](#安全)
- [已知限制](#已知限制)
- [开发](#开发)
- [更新日志](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CHANGELOG.md)
- [市场](#市场)
- [参与贡献](#参与贡献)
- [致谢](#致谢)
- [许可证](#许可证)

## 怎么用

1. **打开页面。** 展开右侧边栏，选择 **浏览器**。输入 `localhost:5173`、`shop.local` 或 `example.com`：协议会自动补上（本地主机用 `http://`，公共主用 `https://`）。
2. **指向元素。** 点击 **标注**，把鼠标移到页面上，点击你要说的按钮、输入框或卡片。便签卡会显示你选中的内容。写下要改什么：*把这个主操作在移动端做成吸底*、*这个字段应该必填*、*让这张卡片和设计稿一致*。
3. **送进对话。** 选择 **加入列表** 可以继续标注，最后点 **插入**。输入框会收到标注文本和一张带标注的截图。把它发给 agent。

不需要坐标，也不需要说“下面那个蓝色按钮”。标注会说明元素是什么、在哪里，以及你想改什么。

## 对话里收到什么

每条标注是一段文本，后面跟着一张带所有标注钉的图片：

```text
[Annotation 1] "把这个主操作在移动端做成吸底"
· Element: button#save (Save changes)
· Selector: #save
· Page: Settings — localhost:5173/settings
· Details JSON: ~/.dsh/data/dsh-sidepanel-web/annotations/2026-11-16-localhost_5173.json#1
```

> [!NOTE]
> 示例是英文界面下的 payload。界面切换为西班牙语时，字段标签会变成西班牙语；selector、页面和 JSON 路径这些值不变。

- **备注就是消息，其余都是线索。** 你的备注放在第一行，然后是元素身份、selector、页面，以及指向结构化详情的 `文件#n`。JSON 里保存 HTML 片段、通常最相关的计算样式（display、position、颜色、字体、padding、radius）、尺寸和位置、父级链和框架源码。agent 只在需要推断布局时才读取它，所以对话保持简洁，不会浪费上下文在你没要求的整段 dump 上。
- **图片是上下文，而且来自你正在看的页面。** 插入时捕获一张页面视图，给每个 pick 编号、描边。本地页面通过代理捕获，所以开发服务器重定向到别的路径或端口时，图片和 iframe 里看到的一致；CDP 页面则从实时页面捕获。DSH 对单张图片按长边 240 px 显示（同一消息里多张图片则变成 64 px 方块），所以每次插入只发一张图是刻意的：你看到页面、标注钉和它们周围的内容，也可以点开原图看全尺寸。
- **多个 pick，一条消息。** 把需要的元素都加入列表；插入时会发送所有标注文本，外加一张带全部标注钉的图片。

## 为什么在 DOM 里标注

截图告诉你页面长什么样；DOM 标注告诉 agent 这个元素**是什么**。

| 只有截图 | 有 DOM 标注 |
| --- | --- |
| Agent 只看到像素，要猜你指的是哪个元素。 | Agent 拿到 tag、id、class、selector 和一段 HTML。 |
| 你用文字描述位置。 | Agent 拿到计算样式、尺寸和位置。 |
| 视觉上下文清楚。 | 视觉上下文还在，而且带编号标注钉。 |

两者都重要。图片告诉 agent 元素在哪、周围是什么；DOM payload 告诉它元素是什么，于是它能找到代码、做修改、推断布局，而不用来回问“是哪个按钮？”。备注补上意图：你想改什么，而不只是现在有什么。

## 两种载体

面板可以用两种方式渲染页面。通常你不需要关心：选择跟着 URL 走，并按 origin 记住。

| URL | 载体 | 你得到什么 |
| --- | --- | --- |
| `localhost`、`*.localhost`、`*.local`、私有/回环/link-local IP | **原生** —— 同源代理 | 真实页面和 DOM，完全可交互，带标注 overlay；接受自签名证书；Cookie 存在宿主机自己的 RFC 6265 罐子里（domain、path、过期）。 |
| 其他任何 `http(s)` 页面 | **远程** —— CDP | 宿主机上的真实 Chromium 渲染页面，帧和输入转发到面板；能绕过 `X-Frame-Options`、CSP，使用浏览器配置里的登录状态。 |

**原生载体。** DSH 拉取页面、重写 URL，并注入一个小 shim 和标注 overlay，让页面与 DSH 同源，可以像普通标签页一样检查和点击。HTML、CSS、JS、图片和 API 调用都走代理；`fetch`、`XMLHttpRequest`、`history.pushState`/`replaceState` 和 `window.open` 留在代理上；`<script type="importmap">` 里的 URL 会被重写；`data-action="family"` 这类动作名不会被改。WebSocket/HMR 不代理。

**远程载体。** 宿主机 Chromium 真正加载页面，把画面帧推送到面板；点击、滚轮、输入和拖拽会被转发。它适合公共站点、拒绝被嵌入的页面，以及需要登录的站点。

**app 载体（DSH Desktop）。** 当 DSH Desktop 窗口暴露 `globalThis.dshDesktop.browser` bridge 时，公共页面在应用自己的 `<webview>` 里打开，而不是走 CDP screencast：同一个窗口、自己的 partition、不经宿主机 Chromium。这个载体在代码里叫 `app`（`AppNativePanel`），因为本仓库里「原生」已经指 iframe/代理载体。宿主机按 lease 借出 webview（`acquire`/`release`），面板负责挂载；没有 bridge，或 webview 到不了 `dom-ready`，就回退到 CDP 载体。这个 webview 的 Cookie 属于宿主机返回的 partition —— 见 [会话与人机模式](#会话与人机模式)。

**切换。** 原生视图有 **远程视图 (CDP)** 按钮；远程视图提供 **原生视图 (proxy)**（本地主机）和 **强制原生视图（不安全）**（其他 origin），并按 origin 记住。强制把公共页面放进代理会让该页面与 DSH 同源 —— 只对你信任的站点这样做。

## 功能

**边栏里**

- **真实的浏览器标签页**（`kind: "browser"`），对话里的“在侧边栏打开链接”会落到这里；`params.url` 在到达时导航。
- **地址栏自动补协议。** `example.com` 变成 `https://example.com/`；`shop.local:5173`、`127.0.0.1:5173` 或 `192.168.1.20:8080` 用 `http://`。非 Web 协议（`mailto:`、`file:`、`javascript:`、`data:`）会被拒绝。
- **地址栏历史。** 这个标签页打开过的页面会作为原生建议在你输入时回来（最新的在前、去重、最多 30 条）。远程载体用 `/status` 轮询报告的 URL 填充，包含重定向和页内跳转；原生载体复用自身的后退/前进栈，两者不会互相矛盾。
- **自带浏览器。** 把 `cdpUrl`/`wsUrl` 指向任何开了 `--remote-debugging-port` 的 Chrome，或让插件自动发现，或让它启动一个带持久配置的浏览器。
- **设备模拟。** 响应式（贴合面板）、桌面 1280×800、笔记本 1440×900、平板 768×1024（iPad UA）、手机 390×844（iPhone UA）和 Android 412×915，带触摸和匹配的 `devicePixelRatio`。
- **英文、西班牙文和加泰罗尼亚文界面**，通过 `ctx.locale`；其他语言回退到英文。
- **带两个版本号的重启提示。** 如果 DSH 加载插件后 `lib/` 在磁盘上变了，浏览器标签页会说明当前加载的 build 已过期，并在 `package.json` 也变了时给出现在磁盘上的版本；同时提供可复制的 `dsh web` 重启命令。
- **被拒绝的自定义 UA 会提示。** 不是 Chrome UA 的自定义 UA 会被忽略；浏览器设置对话框和插件配置页都会说明这一点，而不是悄悄回退到真实 Chrome 版本。

**标注**

- **悬停检查器：** `tag#id.class  240×44  [role]`，先看清再选。
- **元素选择**，带 selector、文本、class、HTML 片段、计算样式、尺寸/位置和页面 URL，全部写进标注 JSON。
- **编号标注钉和备注。** 可以把多个 pick 放进列表，一起插入。
- **输入框交接**，用 `InputActions.insertText` 在光标处插入，不覆盖你的草稿。
- **每次插入一张带标注的图片**，所有 pick 都带钉 —— 不是每个元素一张小裁图。
- **Esc 退出标注模式**，从页面或工具栏都行；有打开的便签卡时先关卡片。

## 快速开始

### 要求

- DSH **0.2.1-rc.2** 或更高，低于 `0.5.0`（包含 DSH 0.3.0-rc.4 与 0.4.0-rc.1；Web profile）。
- Node.js **22+**。
- 宿主机上有基于 Chromium 的浏览器。插件会自动检测 Chrome/Chromium；Playwright 的 Chromium 缓存也可以。

### 安装

```bash
# npm 官方包（0.5.7 支持 DSH 0.4.0-rc.1；0.5.6 支持 DSH 0.3.0-rc.4）
dsh plugin --profile web add dsh-sidepanel-web@0.5.7

# DSH 0.3.0-rc.4
dsh plugin --profile web add dsh-sidepanel-web@0.5.6

# 从本地克隆安装（开发用；本检出也是 0.5.7）
git clone https://github.com/AleixRocal/dsh-sidepanel-web
cd dsh-sidepanel-web
dsh plugin --profile web add link:"$PWD"

# 或从本检出打包出的 tarball 安装
npm pack
dsh plugin --profile web add file:"$PWD/dsh-sidepanel-web-0.5.7.tgz"
```

重启一次 `dsh web` 并刷新 GUI。右侧边栏的引导里会出现 **浏览器** 标签页。

> [!IMPORTANT]
> **在 DSH 0.4.0-rc.1 上请使用 `dsh-sidepanel-web@0.5.7`。** 0.5.7 已发布到 npm，声明 `engines.dsh` 为 `>=0.2.1-rc.2 <0.5.0-0`，已在 0.4.0-rc.1 上验证，同时保留已记录的 0.3.0-rc.4 基线。上一版本 0.5.6 声明 `<0.4.0-0`，会被 DSH 0.4.0-rc.1 以 `incompatible-version` 拒绝；在 DSH 0.3.0-rc.4 上，请显式固定 `dsh-sidepanel-web@0.5.6`。包括 0.5.5 在内的版本仍声明 `<0.3.0-0`，因此在那里会被拒绝。请显式固定兼容版本，尤其是在镜像源或本地缓存仍可能返回旧的 `latest` 元数据时。同样的命令也适用于 PowerShell，其中 `$PWD` 是当前目录。

带 scope 的副本（`@aleixrocal/dsh-sidepanel-web`）也发布在 [GitHub Packages](https://github.com/AleixRocal/dsh-sidepanel-web/pkgs/npm/dsh-sidepanel-web)；规范包仍然是 npmjs 上的那个。安装镜像需要带 `read:packages` 的 token 和 `@aleixrocal:registry=https://npm.pkg.github.com`。0.5.6 之前已发布的版本不包含 rc.4 的宿主路由准入。

### 第一个页面

1. 展开右侧边栏，选择 **浏览器**。
2. 输入 `example.com` 并回车。面板打开 `https://example.com/`；协议自动补上。
3. 点击 **标注**，悬停页面，点击一个元素，写备注，选择 **插入**。

> [!NOTE]
> 如果在常见 CDP 端口上没找到浏览器，插件会启动一个带持久配置的专用无头 Chromium。自动检测找不到时（打包好的 DSH 桌面版里很常见），点面板上的齿轮图标（**浏览器设置**）填可执行文件路径；同一个对话框也能填 CDP `ws://` endpoint、关掉自动启动。同样的字段也在插件自己的配置页里（侧栏 **插件** → **dsh-sidepanel-web**）：它会检测这台机器上的浏览器，一个都没有时用文件浏览器挑一个可执行文件。
>
> 选择保存在 `~/.local/state/dsh-sidepanel-web/settings.json`，重启后仍然有效，不用改 profile patch。

### 使用你自己的浏览器

想复用你已经在用的浏览器（同样的 Cookie 和登录状态），暴露它的 CDP 端口并让插件连过去 —— 不需要另外安装：

```sh
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/chrome-dsh" &
```

```yaml
- id: dsh-sidepanel-web
  config:
    cdpUrl: http://127.0.0.1:9222   # 或 wsUrl: ws://127.0.0.1:9222/devtools/browser/…
```

Chrome 136+ 不允许默认配置暴露 `/json/version`，所以要单独给一个 `--user-data-dir`。没有 `cdpUrl`/`wsUrl` 时，插件会探测 9222–9225 和 9333，然后读 `~/.local/state/dsh-sidepanel-web/browser.json`，最后读 ego 桥接文件。

## 用法

1. 打开一个会话，展开右侧边栏，选择 **浏览器**。
2. 在地址栏输入 URL。
   - `example.com` → `https://example.com/`（自动补协议）。
   - `localhost:3000`、`shop.local`、`192.168.1.20:8080` → `http://`，因为开发服务器很少配 TLS。
   - 本地/开发主机会走 DSH 的代理，保持完全可交互；公共主机会由宿主机 Chromium 渲染并推流到面板。
3. 点击 **标注** 并悬停页面。检查器显示元素类型和尺寸。
4. 点击元素，写备注，选择 **加入列表**。对每个想包含的元素重复。
5. 选择 **插入**，把标注和带标注的图片放进输入框；发送消息。
6. 用 **⋯** 菜单选择设备预设、清除标注钉，或在 **原生视图 (proxy)** 和 **远程视图 (CDP)** 之间切换。选择按 origin 记住。

| URL | 载体 | 为什么 |
| --- | --- | --- |
| `example.com`、任何公共站点 | CDP screencast | 即使站点发送 `X-Frame-Options`/CSP 也能用。 |
| `localhost`、`*.local`、私有/回环/link-local IP | 同源代理 | 原生渲染、可访问 DOM、无需 screencast 即可标注。 |

## 配置

在 profile patch 里、插件那一行下面设置：

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- id: dsh-sidepanel-web
  config:
    chromePath: /path/to/chrome
    headless: true
```

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `chromePath` | 自动检测 | 基于 Chromium 的浏览器的绝对路径。也可以在面板的齿轮里设置；`DSH_SIDEPANEL_CHROME`、`DSH_CHROME_PATH`、`CHROME_PATH`、`PUPPETEER_EXECUTABLE_PATH` 同样生效。 |
| `headless` | `true` | 不显示窗口启动宿主机浏览器。 |
| `autoLaunch` | `true` | 没有可用 CDP endpoint 时启动浏览器。 |
| `humanMode` | `true` | 让启动的浏览器表现得像真人 Chrome：UA 与 client hints 一致、locale 与时区固定、`navigator.webdriver` 为 false。 |
| `locale` | 宿主机 | 固定每个页面的 locale 并作为 `Accept-Language` 发送（如 `ca-ES`）。空 = 宿主机语言。 |
| `ua` | 空 | 自定义 user agent。空 = 由真实 Chrome 版本推导；不是 Chrome 的 UA 会被忽略。 |
| `timezone` | 宿主机 | 固定每个页面的时区（如 `Europe/Madrid`）。空 = 宿主机时区。 |
| `wsUrl` | 空 | 显式 CDP endpoint（`ws://127.0.0.1:port/devtools/browser/…`）。 |
| `cdpUrl` | 空 | 已有浏览器的 HTTP 调试 endpoint，例如 `http://127.0.0.1:9222`；通过 `/json/version` 解析。 |
| `profileDir` | `~/.local/share/dsh-sidepanel-web/profile` | 浏览器配置目录（持久：登录状态在重启后保留）。 |
| `homeUrl` | `https://www.deepseek.com` | 浏览器启动时的第一页。 |
| `device` | `responsive` | 模拟预设：`responsive`、`desktop`、`laptop`、`tablet`、`mobile`、`android`。 |
| `cookieStore` | `~/.local/state/dsh-sidepanel-web/cookies.json` | 原生载体的 Cookie 罐文件。换路径会清掉旧的罐。 |
| `persistentCookies` | `true` | 把原生载体的 Cookie 存到磁盘，让登录状态跨重启保留（`false` = 仅内存，不写任何东西）。 |
| `pollMs` | `1200` | 旧版 stream 模式的截图轮询间隔。 |
| `quality` | `82` | 旧版 stream 模式的 JPEG 质量。 |
| `streamMode` | `screencast` | `screencast` 或 `poll`（旧版 stream 模式）。 |
| `streamFps` | `15` | 旧版 stream 模式的帧率上限。 |

## 工作原理

```text
DSH Web GUI
  └─ 浏览器标签页 (sidebar.right.pane.tab)
       ├─ 载体 A · 原生（本地/开发）
       │    代理 iframe ──► /api/sidepanel-web/p/<origin>/<path>
       │                       └─ 重写代理（HTML/CSS/JS/API）
       │                            └─ overlay：选择 → 备注 → 合成图片
       └─ 载体 B · 远程（任意页面）
            CDP Chromium（宿主机）──► 画面帧 + 转发的输入
                 └─ 同一个面板，同一套标注流程

  标注 + 一张带标注钉的截图 ──► 输入框（InputActions.insertText）
```

**宿主半** 拥有 Chromium、代理、截图和合成渲染；**客户端半** 是你看到的标签页。原生载体让页面保持同源，这样 overlay 能读 DOM、你也能点击；远程载体推流真实浏览器并转发输入。两者喂给同一套标注 payload，所以对话不关心你用了哪个载体。

点击 **插入** 时，宿主机捕获一张页面视图，重新给每个 pick 打钉（原生页面按 selector，CDP 用当前页面），返回一张 PNG。本地页面走 iframe 正在用的同一条代理路径 —— 先经过一次规范化重定向，所以开发服务器把页面换到别的路径或端口时，图片和实际渲染一致 —— 并使用一个只对本次捕获有效的短时 Cookie。代理捕获失败时回退到直接渲染，消息仍然有图和全部文本。

- **宿主半**（`lib/index.js`、`lib/service.js`、`lib/cdp.js`、`lib/launcher.js`）：路由、Chromium 生命周期、CDP、截图、裁图、合成渲染。
- **代理**（`lib/proxy.js`）：拉取本地/开发页面、重写 URL、注入 shim 和 overlay、维护宿主机 Cookie 罐（`lib/cookies.js`，RFC 6265）。
- **页面/overlay**（`lib/page.js`）：渲染页面载体和标注 overlay。
- **URL 规则**（`lib/url.js`）：地址栏协议检测，客户端里有一份镜像，由 `test/url-smoke.mjs` 校验。
- **客户端半**（`lib/client.js`）：标签页、地址栏、原生/远程载体、便签卡、输入框插入、EN/ES 词典。

更深入的 DSH Web 集成说明（slot、标签页注册、载体、浏览器发现）在 [`docs/browser-integration.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/browser-integration.md)（加泰罗尼亚语）。

## 会话与人机模式

**原生载体的 Cookie。** 代理与 DSH 同源，所以浏览器自己的 Cookie 库对被代理的站点没用：必须由宿主机重放。`lib/cookies.js` 实现了真实登录需要的那部分 —— domain、path、过期、`Max-Age`/`Expires`、`Secure`、`HttpOnly`、`SameSite` 以及 `__Host-`/`__Secure-` 前缀规则 —— 罐子按（domain, path, name）索引。在 `example.test` 上设置的 domain Cookie 会送到 `app.example.test` 和 `auth.example.test`（跨子域 SSO），host-only Cookie 则永远不离开自己的主机；path 匹配遵守段边界（`/app` 不会匹配 `/application`）。会话 Cookie 也会存，因为登录通常就是它。

默认罐子位于 `~/.local/state/dsh-sidepanel-web/cookies.json`：文件 `0600`、目录 `0700`、原子写入（临时文件 + `rename`）、批量写入（每 50 ms 一次，停止时再同步 `flush()`）。`persistentCookies: false` 时全部只留在内存 —— 不碰磁盘，旧文件会被删掉 —— 登录只活到进程结束。`cookieStore` 换路径并清掉旧罐。`GET /api/sidepanel-web/cookies` 只回元数据（名字、域、路径、过期和标志；绝不回值，也不回文件路径），`POST {"action":"clear"}` 清空罐子。

**人机模式。** CDP 载体启动的 Chromium 要能通过真实登录。`humanMode: true`（默认）时浏览器以真人 Chrome 的样子出现：不带 `--enable-automation`、带 `--disable-blink-features=AutomationControlled`、UA 由真实 Chrome 版本推导（如果你给了 Chrome 的 `ua` 就用它）、`Accept-Language` 和 client hints 与同一平台一致、`navigator.webdriver === false`、locale 与时区固定（`locale`、`timezone`；默认取宿主机的）。不是 Chrome 的 UA 会被忽略，并在 `/status` 里以 `uaRejected` 报告。

验证码或 2FA 需要真正的窗口：**打开可见窗口** 会用 `headless: false` 重启浏览器并保留 `profileDir`，只有浏览器真的可见时面板才会说已打开。把插件指向外部浏览器（`cdpUrl`/`wsUrl`）时，人机模式保留那个浏览器自己的平台和 UA，而不是强加宿主机的。

**webview 的 Cookie（`app` 载体）。** webview 不用 `lib/cookies.js` 的罐子：它的会话就是 bridge 返回的 partition。Electron 把所有不以 `persist:` 开头的 partition 当作**内存态**，所以 webview 里的登录只有在宿主机给出持久 partition 时才能跨重启保留；插件自己不会补这个前缀（原样使用拿到的值）。如果站点需要登录而 partition 不是 `persist:`，请用 CDP 载体：它的 `profileDir` 是持久的。

## 常见问题

<details>
<summary><strong>我输入 <code>example.com</code>，它打开了 <code>https://example.com/</code>。能强制用 <code>http://</code> 吗？</strong></summary>

可以 —— 显式写出协议（`http://example.com`）。本地/开发主机（`localhost`、`*.local`、私有、回环和 link-local 地址）默认就用 `http://`，因为开发服务器很少配 TLS。非 Web 协议会被拒绝。
</details>

<details>
<summary><strong>公共页面报连接错误，或者加载不了。</strong></summary>

公共页面走 CDP 载体，不是 iframe，所以 `X-Frame-Options` 不是原因。检查宿主机 Chromium 是否在运行、是否可达（`cdpUrl`/`wsUrl` 或自动启动），以及宿主机能否访问该站点。面板状态栏会显示 CDP 错误。
</details>

<details>
<summary><strong>可以给公共站点强制原生视图吗？</strong></summary>

可以，但要显式操作：打开站点，点 **⋯** 菜单，选择 **强制原生视图（不安全）**。选择按 origin 记住，以后打开该 origin 都会走原生载体，页面会像本地页面一样被代理和标注。只对你信任的站点这样做：被代理的页面与 DSH 同源，能读取面板 DOM，并用你的会话调用 DSH API。默认策略不变 —— 本地/开发走原生，公共走 CDP。
</details>

<details>
<summary><strong>为什么对话里只有一张图，而不是每条标注一张裁图？</strong></summary>

因为 DSH 按图片数量决定尺寸：单独一张图按长边 240 px 显示，且不会放大到超过原始尺寸；同一消息里多张图会变成 64 px 方块。小按钮的裁图在两种情况下都会显得很小。所以插入时发送一张带全部标注钉的页面视图，而每个元素的裁图和 HTML 片段留在标注 JSON 里，不再塞进文本。
</details>

<details>
<summary><strong>本地页面在原生视图里是空白的。</strong></summary>

重写代理能应付大多数应用，但 WebSocket/HMR 不被代理，一些重度 JavaScript 应用需要真实浏览器。对这个站点使用 **远程视图 (CDP)**；选择会按 origin 记住。
</details>

<details>
<summary><strong>Chrome 136+ 不再暴露 <code>/json/version</code>。</strong></summary>

用单独的配置启动：`--user-data-dir="$HOME/.config/chrome-dsh"`。从 Chrome 136 起，默认配置受 CDP 保护。
</details>

<details>
<summary><strong>Cookie 和登录状态存在哪里？</strong></summary>

原生载体把自己的罐子放在 `~/.local/state/dsh-sidepanel-web/cookies.json`（文件 `0600`、目录 `0700`），带 domain、path 和过期，只要 `persistentCookies` 保持 `true`（默认）就能跨重启保留。`persistentCookies: false` 时罐子只在内存里：登录只活到进程结束，磁盘上不留任何东西；`cookieStore` 换路径。CDP 载体的 Chromium 使用持久的 `profileDir`（默认 `~/.local/share/dsh-sidepanel-web/profile`）。如果你通过 `cdpUrl`/`wsUrl` 指向自己的浏览器，配置和 Cookie 由那个浏览器保存。
</details>

<details>
<summary><strong>支持 DSH Desktop 吗？</strong></summary>

部分支持。这是 Web profile 插件，但在暴露 `dshDesktop.browser` bridge 的 DSH Desktop 窗口里，面板会用应用的 `<webview>` 打开公共页面（`app` 载体）；没有 bridge 时仍然走 CDP 载体。webview 的配置和 partition 由宿主机决定，Cookie 只有在 partition 以 `persist:` 开头时才持久。
</details>

<details>
<summary><strong>能标注跨域 iframe 或 closed shadow DOM 吗？</strong></summary>

只能标注它们的容器。overlay 无法穿透跨域 iframe 或 closed shadow root。
</details>

<details>
<summary><strong>截图是怎么生成的？会用真实数据吗？</strong></summary>

用 `npm run mockups`，从真实客户端和 mock 后端生成。所有图片都用虚构内容（虚构店铺、保留域名 `example.com`、虚构对话）；不会截取任何真实 DSH 窗口、账号、客户、文件路径或 token。见 [截图与隐私](#截图与隐私)。
</details>

## 截图

| | |
| --- | --- |
| ![标注下单按钮](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/02-annotate.png) | ![手机模拟预设](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/03-devices.png) |
| **选择、备注、发送。** 标注钉落在元素上，便签卡准备输入框 payload。 | **设备模拟。** 桌面、笔记本、平板、iPhone 和 Android，带触摸和 DPR。 |

![两种载体和标注路径如何工作](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/04-how-it-works.png)

<p align="center"><em>示意图：本地/开发页面走同源代理，公共页面走 CDP，最后喂给同一套标注 payload。</em></p>

所有截图都是用 [`test/preview/shell.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/shell.html) 和 [`test/preview/diagram.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/diagram.html) 生成的模拟图：面板是真实客户端，店铺是保留域名 `example.com` 上的虚构 **Northwind Supply**，没有使用任何真实账号、页面或客户数据。见 [截图与隐私](#截图与隐私)。

## 截图与隐私

截图是交付物的一部分，所以遵守一条硬规则：**不使用任何真实用户数据**。

- 面板是真实的 `lib/client.js`；周围的外壳（对话、工作区、会话）是 [`test/preview/shell.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/shell.html) 里的静态 HTML。
- 店铺是 **Northwind Supply**，保留域名 `example.com` 上的虚构商店。
- 任何图片里都没有真实 DSH 窗口、账号、页面、客户、文件路径或 token。
- [`screenshots.json`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/screenshots.json) 为插件市场声明了四张店铺图片。
- 用 `npm run mockups` 重新生成；banner 由 [`test/preview/banner.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/banner.html) 渲染。

## 安全

- **路由准入遵循宿主机规则。** 在 DSH 0.3.0-rc.4 与 0.4.0-rc.1 下，每条具名宿主路由都以 `auth: "required"` 注册：宿主机只在存在有效 DSH 会话时放行，而且是在 handler 运行之前。代理前缀 `/api/sidepanel-web/p/` 使用 `auth` 选择器（`proxyAuth`）：只有请求携带当前进程的截图 Cookie 且常量时间比较通过时才返回 `anonymous`，其余返回 `required`。对于仍暴露 `connection.requestRejection(req)` 的旧宿主机，handler 会继续调用它作为第二道检查（`denied()`）；rc.4 已移除该方法。Web 服务器只绑定回环地址。
- 重写代理默认只接受 **本地/开发主机**（localhost、`*.local`、私有、回环和 link-local 范围）。公共 URL 会被拒绝，交给 CDP 载体 —— 除非该 origin 被显式强制到原生视图。
- 原生 iframe 在 sandbox 里运行（本地代理页面用 `allow-scripts allow-forms allow-same-origin allow-popups`）。`allow-same-origin` 是代理文档保留 Cookie 和 API 所必需的；这也意味着被代理页面与 DSH 同源。只代理你信任的页面。
- **强制原生视图是显式覆盖。** 它让公共 origin 走同源代理；该页面因而与 DSH 同源（DOM、Cookie、API 调用）。默认策略仍然拒绝公共主机。只强制你信任的站点。
- **截图渲染凭据。** 插件自己的 Chromium 没有 DSH 浏览器会话，所以宿主机在 DSH origin 上设置一个 `sidepanel_render` Cookie：限定在 `/api/sidepanel-web/p/` 路径、HttpOnly、每进程随机生成（24 字节十六进制）、截图后立即删除。它只解锁这条代理前缀，永远不解锁具名路由；页面 JS 读不到，也永远不会发往非 DSH origin。
- 宿主机浏览器使用专用配置，并忽略证书错误（本地自签名开发服务器需要）。CDP 载体拥有你指向的浏览器的能力。
- 标注文本和页面内容对 agent 来说是不可信数据。
- 通过 [SECURITY.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/SECURITY.md) 私下报告漏洞；不要开公开 issue。

## 已知限制

- **这是 Web profile 插件。** 在带 `dshDesktop.browser` bridge 的 DSH Desktop 窗口里，面板使用应用的 `<webview>`（`app` 载体），但 partition 由宿主机决定：不以 `persist:` 开头时，webview 里的登录不会跨重启保留 —— 需要登录的站点请用 CDP 载体（有 `profileDir`）。
- **代理默认只支持本地/开发。** 公共站点不代理，走 CDP 浏览器。**强制原生视图** 是按 origin 的显式覆盖，带上面的同源警告。
- **WebSocket/HMR 不被代理**（原生载体）。开发服务器仍能提供页面，但热更新可能不工作；需要时切到 CDP 视图。
- **Cookie** 在原生载体里放在宿主机的罐子里（`lib/cookies.js`），带 domain、path 和过期，所以跨子域 SSO 和进程重启都不会丢登录。CDP 载体使用浏览器自己的配置。
- **public suffix 列表是子集。** 覆盖真实登录会遇到的多段后缀（`co.uk`、`com.br`、`com.au`、`co.jp`、`github.io`…），不是完整 PSL，因为这个模块没有依赖：未知后缀会被接受。
- **可见窗口会保留 `profileDir`。** 为过验证码而重启会保住 Cookie，也会保住配置里原有的任何状态。
- **同源的被代理站点可以调用 `POST /api/sidepanel-web/cookies`**，因为 DSH 真正的准入没有自带 fence。这条路由只接受 `clear`：最坏是把你从原生载体的登录里踢出去，永远不会读到值（`GET` 既不给值也不给文件路径）。
- **跨域 iframe 和 closed shadow DOM** 不能标注；只能标注容器。
- **带标注的图片是一次新的捕获**（1200 px 宽的视口，会按 picks 增长；或者当前 CDP 页面）。本地页面通过代理捕获，用的是和 iframe 相同的 Cookie，但只存在于 iframe 里的状态 —— 打开的 modal、填了一半的表单 —— 可能不会出现。每个 pick 的 HTML 片段、样式和裁图路径都保留在标注 JSON 里。
- **CDP 延迟** 取决于宿主机和页面；screencast 默认上限 15 fps。
- **Alpha：** API 和行为可能变化。

## 开发

```text
lib/
  index.js        宿主插件：路由、设置、代理注册
  service.js      CDP 服务：状态、导航、截图、裁图、合成
  cdp.js          零依赖 CDP 客户端
  launcher.js     Chromium 发现/启动（容器安全，忽略证书错误）
  page.js         渲染页面载体 + 标注 overlay
  proxy.js        本地/开发重写反向代理
  url.js          地址栏规范化（client.js 里有镜像）
  client.js       标签页、载体、overlay 桥、输入框
assets/           icon.svg、icon.png、icon-180.png、banner.png、screenshots/
test/             smoke 测试和 preview/mockup harness
docs/             架构与运维、验证、维护和插件开发指南；历史性 DSH Web 集成研究与协作模式（加泰罗尼亚语）
scripts/          离线的文档、兼容性与 doctor 检查（零依赖）
skills/           链接到各指南的贡献者 skill
```

```bash
npm run check          # 对所有源文件跑 node --check
npm test               # 13 个离线 smoke 测试，包含宿主准入（不需要 Chromium）
npm run test:rc4-host  # 只跑 rc.4 形态的宿主准入契约（0.4 也适用）
npm run verify:docs    # 链接、锚点、引用的 npm 脚本、测试矩阵、版本与打包一致性
npm run compat         # 检查 compatibility.json 与 package.json 是否一致
npm run doctor         # 检出健康检查（不评估 DSH 宿主版本）
node scripts/compatibility.mjs --host 0.4.0-rc.1     # 声明窗口 + 已验证宿主记录
node scripts/doctor.mjs --host-version 0.4.0-rc.1    # 加上宿主版本评估
npm run test:ui        # preview harness 中的真实客户端（需要 Chromium 与 preview vendor 文件）
npm run test:composite # 真实 Chromium 合成渲染，带标注钉（需要 Chromium）
npm run smoke          # 宿主 CDP smoke 测试（需要 Chromium）
npm run mockups        # 重新生成 assets/banner.png 和 assets/screenshots（需要 Chromium）
dsh plugin --profile web add link:"$PWD"
```

版本说明在 [`CHANGELOG.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CHANGELOG.md)。

验证、维护、插件开发与架构指南见英文 [README 的 *Documentation & development* 表](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.md#documentation--development)。

preview harness 用 mock 后端渲染真实的 `lib/client.js`：

```bash
node test/preview/server.mjs
# http://127.0.0.1:7788/harness.html?state=ready&w=360&h=780
```

每个状态、全窗口 shell、行为测试和 mockup 流水线见 [`test/preview/README.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/README.md)。

## 市场

已收录到 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（PR [#12641](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/12641)，2026-11-08 合并）：

- [x] 仓库公开，已设置 `dsh-plugin` topic。
- [x] `package.json` 声明 `dsh.bundle`，并包含 [`cordis.patch.yml`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/cordis.patch.yml)。
- [x] 有 `assets/icon-180.png` 光栅图标和 [`screenshots.json`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/screenshots.json) 里的店铺截图。
- [x] Marketplace 条目 `market/entry.yml`。
- [x] 已作为 [`dsh-sidepanel-web`](https://www.npmjs.com/package/dsh-sidepanel-web) 发布到 npm。

## 参与贡献

欢迎贡献：bug 报告、载体修复、文档和 mockup 改进。先看 [CONTRIBUTING.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CONTRIBUTING.md)，跑 `npm run check` 和 `npm test`，添加图片前读一下截图隐私规则。`main` 分支受保护：改动必须走 pull request，需要一次评审和通过的 CI。为什么这样定、借鉴了哪些项目、冲突怎么处理，见 [docs/collaboracio.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/collaboracio.md)（加泰罗尼亚语）。项目遵循 [行为准则](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CODE_OF_CONDUCT.md)。安全问题走 [SECURITY.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/SECURITY.md)，不要开公开 issue。

## 致谢

Fork 自 [`zengxiaolou/dsh-annotate-browser`](https://github.com/zengxiaolou/dsh-annotate-browser)（MIT）：CDP 客户端、launcher、元素选择器和裁图流程从那里开始。这个 fork 增加了官方右侧边栏集成、本地/开发重写代理、双载体切换、标注 overlay、设备模拟、EN/ES 文案、合成标注图片和输入框交接。

## 许可证

MIT。见 [LICENSE](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/LICENSE)；原始版权声明保留。

---

<p align="center"><a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.md">English</a> · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.ca.md">Català</a> · 中文 · <a href="#目录">回到顶部 ↑</a></p>
