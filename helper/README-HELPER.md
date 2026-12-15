# douyin-for-fish 的助手脚本（helper/）

本目录是 [`dsh-douyin-for-fish`](https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish) 主仓库的 `helper/` 子目录，随主仓库一起安装/更新，不再单独维护助手仓库。

[`douyin-for-fish`](https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish) 的外部助手：**抖音 IM 纯 HTTP 读写 + 刷推荐流 + 扫码登录**，oneshot 脚本，跑完即退。

> 本体插件（DSH 插件）只做参数转发，真正干活的是这里的一组 Node 脚本。
> 本目录**不含任何账号凭证、cookie、私信数据或抓包模板**——这些必须你在自己的账号下首次生成。

> **给 AI 助手**：完整安装指南（环境检查 / 自动安装 / 真人步骤 / 验证 / 硬约束 / 完成标准）见主仓库的 [AGENTS.md](../AGENTS.md)。

## 它能做什么

| 脚本 | 用途 | 浏览器? |
|------|------|---------|
| `qr-login.mjs` | 有头 Edge 扫码登录，抓 cookie + UA + referer | 首次需要 |
| `setup-templates.mjs` | 抓 protobuf 请求模板（纯 HTTP 读写依赖它） | 首次需要 |
| `imapi-poll.mjs` | 纯 HTTP 读全部私信 → 交给 fish → 纯 HTTP 发回 | ❌ 免浏览器 |
| `imapi-conversations.mjs` | 纯 HTTP 抓会话列表（设置页「私信许可」用） | ❌ 免浏览器 |
| `chat-http.mjs` | 纯 HTTP 读/写单个会话（read/send，替代旧浏览器版 dm-read-conversation / dm.mjs） | ❌ 免浏览器 |
| `browse.mjs` + `feed-http.mjs` | 纯 HTTP 刷推荐流/搜索/私信分享三来源（`--machine` 输出结构化 picks） | ❌ 免浏览器 |
| `fish-browse-bridge.mjs` | 自主刷桥接：把 browse 候选写成 fish 原生 browse 事件，闸门读自己的 `gate-config.json`（不碰 fish 源码） | ❌ 免浏览器 |
| `watch.mjs` | 推荐流/搜索/打开作品/状态 + 九宫格看画面（detail 拿直链 + ffmpeg 抽帧） | ❌ 免浏览器 |
| `export-auth.mjs` + `sign-publish.mjs` + `publish-comment.mjs` | **纯 HTTP 发评论**：从已登录 storageState 导出凭据、本地现算 `x-tt-session-dtrait`/`bd-ticket-guard`/`a_bogus` 签名、POST 评论；默认 dry-run，`--yes` 才真发、同内容去重 | ❌ 免浏览器 |
| `publish.mjs` | 投稿（写操作，发布按钮由本人点，需页面上下文） | 有头 Edge |
| 评论巡检（`douyin_creator_patrol` 工具） | 作品列表 + 一级评论采集，逻辑在插件 `lib/`，从不在助手目录 | ❌ 免浏览器 |
| 回复评论（`douyin_creator_reply` 工具） | 复用 `publish-comment.mjs --reply`，按楼层 cid 精确定位、纯 HTTP 发送 | ❌ 免浏览器 |
| `pb-decode.mjs` `pb-editor.mjs` | 通用 protobuf 线格式解码/编辑（无外部依赖） | — |

## 快速安装

### 一键安装（推荐，插件本体 + 助手脚本一起装）

只需 clone **一个仓库**——`install.mjs` 会自动把插件本体和 `helper/` 脚本都装好：

```powershell
# 1. clone 主仓库，进入后先看计划、不落盘：
git clone https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish.git
cd dsh-douyin-for-fish
node install.mjs --dry-run

# 2. 确认无误后真正安装：
node install.mjs
```

脚本自动完成：前置检查（Node≥18/git/npm/pnpm/Edge/DSH profile）→ clone/定位插件本体并打包 → 把本仓库 `helper/` 脚本同步到固定路径 `~/.dsh/tools/douyin-creator/`（只覆盖脚本，凭证/配置保留）→ 装进 DSH profile（有 `dsh` CLI 用它，否则幂等直写 profile 并备份，再 `pnpm install`）。

可覆盖环境变量：`DSH_HOME`（默认 `~/.dsh`）、`DSH_PROFILE`（默认 `desktop`）、`DSH_PROFILE_DIR`、`DY_PLUGIN_REPO`、`DY_HELPER_SRC`（助手脚本来源目录，默认本仓库 `helper/`）。

**装完后仍需你本人完成**（脚本不代劳）：重启 DSH NEXT → 扫码登录 → 抓模板 → `POST /api/douyin-for-fish/equip` → 设置页勾选私信许可。命令见下方第 2/3 步，或见主仓库 README 的「一键安装」段。

### 手动安装（不用一键脚本）

插件本体按固定路径 `~/.dsh/tools/douyin-creator/` 调用这些脚本，手动装时把主仓库 `helper/` 复制过去：

```powershell
# Windows（PowerShell）
$dir = Join-Path $env:USERPROFILE '.dsh\tools\douyin-creator'
git clone https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish.git
Copy-Item .\dsh-douyin-for-fish\helper\* $dir -Force
cd $dir
npm install          # 只有 playwright-core 一个依赖
```

> `~` 在 Windows 上是 `C:\Users\<你的用户名>`。macOS/Linux 上对应 `$HOME/.dsh/tools/douyin-creator`。
> 需要 Node 18+（开发机用 Node 22/24）和 Microsoft Edge（扫码/无头脚本用）。

### 后续步骤（两种方式都要做）

#### 2. 扫码登录，抓网络参数

```powershell
node qr-login.mjs scan
# 想换账号真扫码（会备份旧登录态）：
node qr-login.mjs scan-fresh
```

会弹出 Edge 窗口，用抖音 APP 扫码登录。成功后生成：
- `creator-state.json` —— 完整登录态（含 HttpOnly cookie）
- `http-config.json` —— cookie / UA / referer（刷推荐流用）
- `qr-status.json` —— 登录进度（设置页轮询）

> 如果只想手工填 cookie/UA/referer，也可以直接编辑 `http-config.json`：
> ```json
> { "cookie": "从浏览器 DevTools 复制的 Cookie 请求头", "userAgent": "浏览器 UA", "referer": "https://www.douyin.com/" }
> ```

### 3. 生成抓包模板（纯 HTTP 读写的关键）

纯 HTTP 脚本是"照着一份真实请求重放"，所以要先在你的账号下抓一次模板：

```powershell
# 抓"读全部会话"的模板，并自动写 identity.json（识别自己发的消息）
node setup-templates.mjs init

# 抓"发送消息"的模板（会真的发一条消息出去，建议发给自己的小号/朋友说明是测试）
node setup-templates.mjs send "某个会话昵称" "测试消息，可忽略"
```

产物（`imfull-*.hex/.url`、`imapi-capture.json`、`identity.json`）都含你的账号信息，**已被 .gitignore 排除，不会上传**。

### 4. 验证

```powershell
node browse.mjs                       # 应输出几条带封面的推荐流 JSON
node imapi-conversations.mjs          # 或直接 node dump-conversations.mjs
node imapi-poll.mjs --dry-run         # 只读，打印识别到的新消息，不发送
```

全部能跑通，就装好了。剩下的（插件加载、工具面、私信许可勾选）见本体插件 README 的「快速开始」。

### 自主刷抖音（桥接版）

`fish-browse-bridge.mjs` 让 fish 自己醒来就刷到抖音，不改她源码：

```powershell
node fish-browse-bridge.mjs --dry-run   # 只读：检查候选+闸门，不写事件
node fish-browse-bridge.mjs --force     # 忽略配额/时段，强制写一条（测试用）
node fish-browse-bridge.mjs             # 正常：过闸门才写
```

原理：跑 `browse.mjs --machine` 拿结构化候选，以 `fs.appendFileSync` 追加合法 JSON 行到 `~/.dsh-fish/events.jsonl`（`browsed:<作品号>` 去重 + `browse:<日期> [...]` 记账），复用 fish 原生 `quietBrowse` 的便条机制。闸门读**自己的** `gate-config.json`（和本脚本同目录，插件设置页「自动刷闸门」可改）：

| 字段 | 含义 |
| --- | --- |
| `enabled` | 总开关，false = 不自动刷（手动 `douyin_browse` 仍可用） |
| `perDay` | 每天最多刷几趟（0 点重置，0 = 不刷） |
| `window` | 允许自动刷的时钟时段 `[开始, 结束]`，支持跨零点 |
| `respectFish` | true（默认）= 叠加 fish 闸门（她断网/关自动刷/次数更少时以更严为准，次数取两边最小）；false = 只按这套走 |

默认 `{enabled:true, perDay:1, window:['02:00','23:00'], respectFish:true}`，配置缺失时自动回退。`FISH_HOME` 环境变量可改默认 `~/.dsh-fish`。插件本体每 10 分钟自动跑一次（配置 `~/.dsh/tools/douyin-creator/browse-bridge-config.json`），手动跑只是验证/补刷。

- `bvid` 位置放的是抖音作品号（fish 的 `videoUrl` 只认 BV 号，所以便条里没有可点链接），标题末尾带「用douyin_open看<作品号>」提示，她拿到号可自行打开。
- 去重读现有 `browsed:` / `browse:` / `browse-more:` 事件里的号，不重复刷。
- 这不是给她下指令，只是把「看到什么」摆到她的便条队列里，看不看、怎么看由她定。

## 数据与隐私

- **本仓库只有脚本**。登录态、cookie、抓包模板、昵称映射、去重状态全部在本地生成，且被 `.gitignore` 排除。
- `setup-templates.mjs send` 会**真的发出一条消息**，请发给自己或知情的人。
- 纯 HTTP 重放的请求头里带你的签名参数，仅在你本机使用；不要把这些 `.hex/.url` 文件发给别人或提交到 git。

## 依赖

- Node.js 18+（推荐 22/24）
- Microsoft Edge（仅扫码登录 / 抓签名模板 / 投稿这些必须人工的链路用；`channel: 'msedge'`；观看、发评论、回评论、私信均已改纯 HTTP，不再需要浏览器）
- npm 依赖：`playwright-core ^1.49.0`
- 九宫格看图（`watch.mjs` 观看 / `feed-video.mjs` / 私信分享卡 `imapi-poll.mjs`）需要 ffmpeg：设环境变量 `DSH_FISH_FFMPEG` 指向 ffmpeg.exe，或让 `ffmpeg` 在 PATH 里
- `watch.mjs screenshot` 按当前作品号走 detail 接口拿直链、ffmpeg 直读 URL 抽九宫格，落盘一张 PNG 并返回路径；鱼用自带的 `read_image` 打开这个路径看画面（视频零落盘、不开浏览器）
- 私信里收到作品分享卡时，`imapi-poll.mjs` 会按作品号拿视频直链、用 ffmpeg **直读 URL** 抽 9 帧拼成一张九宫格递给鱼（视频零落盘、不开浏览器、不需要 a_bogus 算法；依据 detail 接口 Argus 网关只校验 uifid 字段存在性）。这条只作用于分享卡，不影响纯 HTTP 刷推荐流。

## 授权

MIT
