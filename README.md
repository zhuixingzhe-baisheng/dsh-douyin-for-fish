# dsh-douyin-for-fish

给大肥鱼（[dsh-fish](https://github.com/mochi-fish/dsh-fish)）的抖音窗口插件：解析分享口令、读视频与热门评论、创作者通道、私信自动回复、自主观看，并接入 fish 的原生设置页。

> **定位**：这是一个与个人本地环境深度定制的实验性项目，不是开箱即用的通用插件。插件本体零第三方依赖，但**后台轮询、私信发送、看图能力依赖仓库外的助手脚本和已登录的抖音会话**（见下文「外部依赖」）。请在理解数据流后再决定是否使用。

> **给 AI 助手**：完整安装指南（环境检查 / 自动安装 / 真人步骤 / 验证 / 硬约束 / 完成标准）见 [AGENTS.md](AGENTS.md)。

## 快速开始

插件分两层：**插件本体**（本仓库，负责把工具挂进 fish + 转发）和**外部助手**（`~/.dsh/tools/douyin-creator/`，真正干活）。本机两层都已就位时，按下面 4 步确认可用；约 5 分钟。

### 第 1 步：确认插件已加载
- DSH 设置 → 插件管理里 `douyin-for-fish` 为 enabled；
- 或看宿主日志 `~/.dsh/logs/desktop-next.log`，没有 `douyin-for-fish ... failed to import`。

### 第 2 步：确认 18 个工具挂进 fish 的工具面（重启后自动，只需一次）
- 重启 DSH 约 30 秒后扫描自动完成，日志 `~/.dsh/tools/douyin-creator/own-layer.log` 出现 `已给 fish agent 注册 18/18 个工具`。
- 没挂上就手动触发：`POST http://127.0.0.1:<DSH端口>/api/douyin-for-fish/equip`。
- 验证：问大肥鱼「手上有哪些抖音工具」，她能报出「开页面、换下一条、截画面、读评论、翻自己作品」。

### 第 3 步：网络参数（cookie / UA / referer）
- 设置 → 上网 → 抖音 → **网络参数**（四块合成单一长页，往下滚即可）。
- cookie 快到期 → 「刷新登录态（复用已登录）」；换号/失效 → 「重新扫码（换账号）」（会先备份旧登录态）。
- 三项自动写入 `~/.dsh/tools/douyin-creator/http-config.json`，缺项回退 `creator-state.json`。纯 HTTP 拿不到 HttpOnly cookie，扫码必须走有头 Edge。

### 第 4 步：私信许可（决定谁的消息会被回复）
- 设置 → 私信许可，勾选要放行的会话（昵称旁显示 sec_uid 可核对身份）。**只有名单里的人会被投递给鱼。**
- 后台定时器每 5 分钟跑一趟 `imapi-poll.mjs`：读新消息 → 投递 fish → 发回她说出口的那句。总开关在 `~/.dsh/tools/douyin-creator/poll-config.json` 的 `timerEnabled`。

### 验证清单
- [ ] `own-layer.log` 有 `18/18 注册成功`
- [ ] 网络参数页 cookie 长度 > 0
- [ ] 私信许可里勾了至少一人
- [ ] `cd ~/.dsh/tools/douyin-creator && node browse.mjs` 几秒内吐出带封面的素材
- [ ] 给许可名单里的人发条私信，5 分钟内鱼回话

> **全新环境**：先装 `douyin-open-cli` 并扫码授权、把外部助手脚本放进 `~/.dsh/tools/douyin-creator/`、装 Playwright-core + Edge + ffmpeg，再回到第 1 步。详见下方「外部依赖」。

## 它做什么

1. **18 个工具**供 fish 按需调用（读素材 / 创作者通道 / 私信 / 观看）。
2. **后台私信自动回复**：插件内定时器每 5 分钟跑一次纯 HTTP 轮询（走抖音 IM 的 protobuf 接口，无需浏览器），读到对方新消息 → 通过 fish 的 `/say` 投递 → 取回她说出口的那句话 → 纯 HTTP 发回。**绕开 fish 工具面限制**（见下文）。
3. **看图**：把视频抽 9 帧拼成九宫格，base64 喂给 fish 的 `/say`，她用 `read_image` 直接看画面。
4. **DSH 原生设置页**：并入大肥鱼设置页的「上网」页：上网页内分 **B站 / 抖音** 两个子标签（B站是 fish 原本的，抖音是本插件），点「抖音」后以**单一长页**依次提供「浏览设置 / 网络参数 / 私信许可 / 私信桥参数」四块（往下滚，不再分小标签），许可名单可勾选、昵称旁显示 sec_uid 便于核对身份。「浏览设置」页的视觉与分组**照大肥鱼 B 站设置页复刻**（卡片 / 两列网格 / 蓝色胶囊开关 / 数字步进器 / 24 小时制时段 / 每项配说明），共十个模块：上网、按时间自动替她逛一圈（自动刷闸门）、翻视频、看视频画面、请求节奏、字幕、屏蔽、发评论、有人 @ 她、领养人验证。现在**改动任一控件即自动保存**（防抖约 0.7 秒，无需再按保存按钮；按钮仅作兜底）；同时写 `browse-config.json` 与 `gate-config.json`。其中「字幕」「有人 @ 她」两组抖音目前没有稳定接口，为**预留**（设置会存下，等能力补上再启用）；「弹幕」也暂无接口。
5. **发评论（纯 HTTP）**：`douyin_publish_comment` 用完整的 `x-tt-session-dtrait` + `bd-ticket-guard` + `a_bogus` 动态签名（移植自 cv-cat/DouYin_Spider），从已登录的 `creator-state.json` 导出凭据本地现算，**不需要浏览器、零 Python 依赖**。默认演练、显式 `confirm:true` 才真发，同内容去重、一次一条。发评论的规矩照 B 站那套做成集中闸门（在 `douyin_publish_comment` 里检查）：没开权限 / 关了回复别人 / 不在评论时段 / 当天评论或回复配额用完，都会直接拒绝——工具只是薄壳。
6. **后台自主刷抖音（桥接版）**：定时器跑 `browse.mjs --machine` 拿候选，写成 fish 原生 `browsed:` / `browse:` 事件塞进事件流，复用她自带的「翻一翻 / 便条」调度——**不碰 fish 源码、不改 B 站专用调度器**。闸门用自己的 `gate-config.json`，在设置页「浏览设置」一节（长页前部「自动刷闸门」区可配。详见下文「自主刷抖音（桥接版）」。

## 工具清单（18 个）

| 分类 | 工具名 | 用途 |
| --- | --- | --- |
| 公开读取 | `douyin_resolve_share` | 分享口令/链接 → 视频信息（作者/点赞/评论/分享/发布时间） |
| 公开读取 | `douyin_read_comments` | 视频 → 热门评论原话；可选 `replyOf`（评论 cid）改读该评论下的二级回复 |
| 创作者通道 | `douyin_creator_auth` | 授权状态（脱敏账号指纹 + 缺失 scope） |
| 创作者通道 | `douyin_creator_works` | 自己的作品 / 收藏清单 |
| 创作者通道 | `douyin_creator_text` | 某条作品的口播文稿 |
| 创作者通道 | `douyin_creator_patrol` | 作品下的新评论（台账持久化） |
| 创作者通道 | `douyin_creator_reply` | 回评论（纯 HTTP，按楼层 cid 精确定位） |
| 私信 | `douyin_send_dm` | 发私信 |
| 私信 | `douyin_chat_conversation` | 会话列表 / 消息读取 |
| 创作者通道 | `douyin_creator_publish` | 投稿（走创作者后台，人工确认发布） |
| 观看 | `douyin_open` | 打开播放窗口 |
| 观看 | `douyin_next` | 下一条 |
| 观看 | `douyin_status` | 当前播放状态 |
| 观看 | `douyin_screenshot` | 当前画面截图 |
| 观看 | `douyin_search` | 搜索 |
| 观看 | `douyin_browse` | 仿 B 站「刷抖音」：推荐流优先 → 私信分享 → 搜索，topN 可配；纯 HTTP 读取，不开浏览器，一次几秒 |
| 写操作 | `douyin_publish_comment` | 纯 HTTP 发评论/回复（完整风控签名）；**默认只演练不真发**，须显式 `confirm:true` 才发；同内容去重、一次只发一条；受设置页「发评论」六项规矩约束（权限/配额/时段） |
| 读操作 | `douyin_scan_replies` | 扫她近 7 天评论下的新回复；按设置页「查回复间隔」节流，关了上网或「允许回复别人」就不查；只把新回复原话递回来，回不回由她定 |

### 上网总开关与「只存不用」控件（本次修复）

- **允许她上网（总开关）**：设置页「浏览设置」里的总开关，落在 `browse-config.json` 的 `online.enabled`。关掉后**抖音版块整体停用**——18 个工具全部返回离线提示、自动刷桥接不跑、后台私信投递跳过（基线标注除外）、看画面/刷列表/查评论/发评论一律不执行。配置缺失或坏掉时按「开」处理，避免误锁死。
- 本次把此前「保存了却没脚本读」的控件逐项接上真实逻辑（统一由外部助手的 `config-gate.mjs` 读取 `browse-config.json`）：
  - **看画面**：`video.enabled` 控制 `douyin_open/screenshot` 与私信分享卡抽帧；`video.perDay` 每天最多看几条（`view-log.json` 计数，7 天清理）；`video.frames` 决定九宫格抽几帧（4–30）。
  - **翻视频**：`topN` 每趟几条；`deepRead` 每条读几条热评；`maxFeedScrolls` 推荐流多拉几屏；`maxShareChats` 私信分享最多补几个会话；`avoidUps`（作者黑名单）+ `minDuration`（最短时长秒）+ `avoid`（关键词）一起过滤候选。
  - **请求节奏**：`pace.minIntervalMs` + `pace.jitterMs` 在连续抓取之间随机停顿，避免规律性请求。
  - **发评论**：`comment.window` 时段 / `perDay` / `replyPerDay` 配额 / `replyToReplies` 许可全部在 `douyin_publish_comment` 里真校验。
  - **查回复间隔**：`comment.scanEveryMin` 通过新增的 `douyin_scan_replies` 工具节流（被查过的 cid 记在 `scan-replies-state.json`，不重复递）。
- 仍为**预留**（抖音无稳定公开接口，UI 已标「预留」，保存但不执行）：字幕 `sub`、弹幕 `danmaku`、有人 @ 她 `at.*`。

### 评论获取（0.16.1 增强，纯 HTTP）

`douyin_read_comments` 走 `www.douyin.com/aweme/v1/web/comment/list/`，参数含 `a_bogus` 签名（移植自 [alphaply/DouyinComments](https://github.com/alphaply/DouyinComments) 的 `douyin.js`，随包附带 `lib/douyin-sign.cjs`，零 npm 依赖）+ 助手登录 cookie（`creator-state.json` 的 `s_v_web_id` 作 verifyFp/fp），实测稳定拿到 20 条/页，支持 `has_more/cursor` 翻页。二级回复走 `comment/list/reply/`（同样签名，用 `sign_reply`），把 `replyOf` 设为一级评论的 `cid` 即可。老的 `iesdouyin.com` 接口与分享页 `_ROUTER_DATA` 仍作兜底。

公开读取接口都是**非官方**的，随时可能改版或风控；失败时返回一句说明文本，不抛错、不当素材。

### 发评论凭据（只需导出一次）
`douyin_publish_comment` 用的是从已登录 `creator-state.json` 导出的精简凭据（`publish-auth.json`），不含浏览器、随登录态到期需重导：
```bash
cd ~/.dsh/tools/douyin-creator
node export-auth.mjs          # 读 creator-state.json → 写 publish-auth.json（ticket/ts_sign/EC 私钥/证书/cookie）
node sign-publish.mjs --selfcheck   # 自检签名链（可选）
```
配套的 `sign-publish.mjs`（纯 node:crypto）+`douyin-sign.cjs`+ `publish-comment.mjs` 都在外部助手里。微信登录态过期后重新导出即可。

## 架构与数据流

```
[插件内定时器 poll-config.json]
        │ 每 5 分钟
        ▼
imapi-poll.mjs  ──纯 HTTP/protobuf──▶ 抖音 IM（读全部会话消息）
        │ 筛出对方新消息（靠 f14=发送者 sec_uid 判方向，排除自己）
        ▼
POST 127.0.0.1:9876/say  ──▶ dsh-fish（guest:true / owner:false，带 channel 落分对话）
        │ herReply（只取她说出口的 utterance，过滤思考/工具回执/拒绝收尾）
        ▼
纯 HTTP/protobuf 发送 ──▶ 抖音 IM（回同一会话）
```

**为什么要绕开工具面**：这 18 个工具注册在插件自己的作用域，fish 的会话 `view.visible` 看不到它们（她的工具面只认自己 registered 集合里的名字），主动调用会报「这台机器上没有」。因此后台回复链路用 `POST /say` 直接投递与取回，不依赖 fish 主动调工具。

### 把 18 个工具真正挂进她的工具面（0.14.0 起，已实测）

后台链路不依赖她的工具面，但如果你想让她**自己主动**刷抖音、读评论、发私信，工具必须真的出现在她的 `visible` 里。做法是把工具注册到 fish agent 的 own 层（own 层工具直接进 visible，restrict 收不掉）：

1. **每个工具必须声明 `output: { schema, render }`**——DSH 0.2.2-rc.5 起缺了会直接拒绝注册（报 `must declare output { schema, render, presentationMeta? }`），而且这个错误会被 `try/catch` 静默吞掉，表现为「工具凭空消失」。本插件用统一的 `TEXT_OUTPUT` 包装（`schema` 宽松、`render` 转成 text 块）。
2. **`agent/created` 钩子对已存在的会话不触发**——fish 的会话是按需创建的，但 `/say` 常复用旧会话，插件加载时那些 agent 早已存在，钩子永远不会再响。所以必须**主动解析**：用 `agents.get(sessionId)`（同步、立刻返回）拿到 agent，再从 `sessionController.list({})` 里筛出 `cwd == fishHome` 的会话来发现新会话。
3. **定时器必须包在 `ctx.effect()` 里**——裸 `setTimeout`/`setInterval` 在 DSH 插件里不触发（日志只有「已排程」，永远等不到回调）。
4. **首轮延迟要避开 60 秒启动窗口**，且子进程要用 `node.exe` 而不是 `process.execPath`（Electron 里那是 `DSH NEXT.exe`，会拉起第二个实例抢单实例锁，导致宿主启动超时）。

实测：22 个 fish 会话全部挂上 18/18 个工具，扫描 1.9 秒完成，她的「工具面收窄」日志彻底停止。手动补挂端点：`POST /api/douyin-for-fish/equip`。

**刷抖音（0.15.0 起纯 HTTP，不开浏览器）**：`browse.mjs` 调用 `feed-http.mjs`，走三个逆向接口——推荐流 `POST /aweme/v2/web/module/feed/`、私信分享（IM init protobuf 的 f18.2 分享卡）、搜索 `GET /aweme/v1/web/general/search/stream/`。都只需 cookie+UA+referer，`a_bogus` 签名非必需；一次返回文案/作者/点赞/评论/封面全字段，无需再逐条开视频页深读，一趟几秒。原 playwright 无头浏览器版已废弃。

**网络参数（0.16.0 起，设置页可配）**：纯 HTTP 的三个接口都吃 `cookie + userAgent + referer`，抖音风控较严、三项要对。设置 → 上网 → 刷抖音 → **网络参数** 一节有两个按钮：
- **刷新登录态（复用已登录）**：复用已保存的登录会话开 Edge，通常一打开就秒存（不会真让你扫码）——适合「cookie 快到期、同步一下」。
- **重新扫码（换账号）**：会先把旧登录态备份成 `creator-state.json.bak-<时间戳>`，再开一个**干净的 Edge**（不注入旧 cookie），用抖音 App 真扫码换账号——适合换号或登录失效。

两者都会自动落盘三项（cookie 含 HttpOnly，只能靠浏览器抓，纯 HTTP 拿不到）；也可手动粘贴 cookie / 填 UA / referer，或点「从浏览器读取 UA」自动抓。referer 统一固定为推荐流接口认的 `https://www.douyin.com/`。三项存在 `~/.dsh/tools/douyin-creator/http-config.json`，`feed-http.mjs` 优先读它，缺失项回退旧的 `creator-state.json`。抖音无头访问 www 页会被验证码中间页拦，所以扫码必须走有头窗口。

**看视频（0.16.1 起纯 HTTP）**：`feed-video.mjs` 已改为按作品号走 detail 接口（uifid 空值过 Argus 网关）拿 `play_addr` 直链、ffmpeg 直读 URL 抽九宫格 → base64 塞进 `/say` 的 `image` 字段；视频零落盘、临时拼图读后即删、零浏览器。私信分享卡（`imapi-poll.mjs`）和观看工具（`watch.mjs`）走同一条纯 HTTP 抽帧路径。旧的「从会话点开卡片抽帧」浏览器版已删除（撞登录墙/全黑/多浏览器竞争）。

**观看工具（0.16.1 起 `watch.mjs` 改纯 HTTP）**：`douyin_open/next/status/screenshot/search` 调用的 `watch.mjs` 已从「每次新开无头 Edge」改为纯 HTTP——`open/search` 走 `feed-http.mjs` 推荐流/搜索拿到作品号存 `watch-state.json` 维持列表位置，`screenshot` 按当前作品号走 detail 接口拿 `play_addr` 直链、ffmpeg 直读 URL 抽九宫格落盘一张 PNG、返回路径让鱼用她自带的 `read_image` 打开看画面（视频零落盘、不开浏览器、无状态调用次次有画面）。旧的浏览器版「open 后进程退出、下次 screenshot 新浏览器停在 about:blank」导致纯白截图的问题就此解决。

### 自主刷抖音（桥接版）

让鱼**自己醒来就去刷**，不用改 dsh-fish 的源码（它的调度器是 B 站专用的，一升级就作废）。做法是把抖音候选写成 fish 原生的 browse 事件塞进事件流，复用她自带的「翻一翻 / 便条 / 配额 / 时段」机制：

- `browse.mjs --machine` 输出结构化 picks（`bvid` 位置放抖音作品号、标题末尾带「用douyin_open看<作品号>」提示）。
- `fish-browse-bridge.mjs` 用 `fs.appendFileSync` 以 a+ 追加合法 JSON 行到 `~/.dsh-fish/events.jsonl`（`browsed:<作品号>` 去重 + `browse:<日期> [...]` 记账），`--dry-run` 只读、`--force` 忽略闸门；`FISH_HOME` 可用环境变量覆盖。
- **自己的闸门（`gate-config.json`，设置页「浏览设置」一节（长页前部「自动刷闸门」区可改）**：
  - `enabled`：总开关，关掉后她不会自己刷（手动 `douyin_browse` 仍可用）。
  - `perDay`：每天最多刷几趟（按 0 点重置，0 = 不刷）。
  - `window`：允许自动刷的时钟时段 `[开始, 结束]`，支持跨零点。
  - `respectFish`：勾上（默认）= 叠加 fish 原生闸门（她断网 / 关自动刷 / 次数更少时以更严为准，次数取两边最小）；取消 = 完全按上面这套走。
  - 默认 `{enabled:true, perDay:1, window:['02:00','23:00'], respectFish:true}`，与旧行为一致；配置文件缺失时自动回退到这套。
- 插件内定时器（`browse-bridge-config.json`：`timerEnabled` / `intervalMs=600000` / `startDelayMs=120000`）每 10 分钟跑一次桥接。首轮延迟 + `node.exe` 子进程，避开启动 60 秒窗口。
- 效果：她下次醒来会收到一行便条「最近后台自动刷到了 N 条……《标题》作品号…（用douyin_open看…）」，想看哪条用 `douyin_open` 打开。
- 注意：fish 的 `browseDigestLine` 写死了「用 bili_look/bili_watch」字样，且 `videoUrl` 只认 BV 号，所以抖音号没有可点链接——这是文案层面的小瑕疵，不影响她按作品号打开。验证：`--dry-run` 后读 `events.jsonl`；真跑后看她的便条。

## 外部依赖（仓库外，需自行准备）

本仓库只含插件本体。要跑后台链路，需要另外准备 `~/.dsh/tools/douyin-creator/`：

| 脚本 | 作用 |
| --- | --- |
| `imapi-poll.mjs` | 纯 HTTP 读私信 + 投递 fish + 发回（主链路） |
| `imapi-conversations.mjs` | 纯 HTTP 抓会话列表（设置页许可勾选的数据源） |
| `browse.mjs` + `feed-http.mjs` | 纯 HTTP 刷抖音（推荐流/私信分享/搜索三来源，不开浏览器） |
| `fish-browse-bridge.mjs` | 自主刷桥接：把 browse 候选写成 fish 原生事件，复用她的便条调度；闸门读自己的 `gate-config.json`（不碰 fish 源码） |
| `config-gate.mjs` | 统一配置闸门：读 `browse-config.json`，提供上网总开关 / 看画面配额 / 评论权限 / 候选过滤 / 请求节奏（本次新增） |
| `comments-http.mjs` / `scan-replies.mjs` | 纯 HTTP 读评论/回复 + 扫她评论下的新回复（让「查回复间隔」生效，本次新增） |
| `qr-login.mjs` | 有头 Edge 扫码抓 cookie+UA+referer（扫描时落盘 http-config.json + qr-status.json） |
| `chat-http.mjs` | 纯 HTTP 读/写单个会话（替代旧浏览器版 dm-read-conversation / dm.mjs） |
| `feed-video.mjs` | 视频抽帧拼九宫格喂鱼（纯 HTTP：detail 拿直链 + ffmpeg 直读） |
| `pb-decode.mjs` / `pb-editor.mjs` | protobuf 线格式解码 / 请求改写 |
| `creator-state.json` | Playwright storageState（登录凭证，**绝不入库**） |
| `http-config.json` | 网络参数 cookie+UA+referer（设置页可改，**绝不入库**） |
| `gate-config.json` | 自动刷闸门 enabled/perDay/window/respectFish（设置页「浏览设置」上半部可改） |
| `imapi-names.json` / `imapi-seen.json` / `dm-allowlist.json` | 昵称表 / 已见消息去重 / 许可名单 |

前置：`douyin-open-cli`（官方 CLI，扫码授权一次）、Playwright-core + Edge（抓包/登录用）、ffmpeg、Node ≥ 20。

## 安装

### 一键安装（推荐）

`install.mjs` 会自动完成文件层面的全部安装，**跨平台、无需 PowerShell**：

```powershell
# 1. 进入本仓库（install.mjs 所在目录），先看计划、不落盘：
node install.mjs --dry-run

# 2. 确认无误后真正安装：
node install.mjs
```

它会依次做：

1. **前置检查**：Node ≥ 18、git、npm、Edge、DSH profile 是否存在。
2. **定位插件源码**：当前目录就是本仓库则直接用；否则自动 clone/pull 到 `~/.dsh/tools/dsh-douyin-for-fish-src`。
3. **外部助手**：把本仓库 `helper/` 子目录的脚本同步到 `~/.dsh/tools/douyin-creator` 并 `npm install`。**只覆盖脚本，凭证/配置/账本一律保留**（不再需要单独 clone 第二个仓库）。
4. **打包插件**：`npm pack` 到临时目录后复制到稳定位置 `~/.dsh/tools/douyin-for-fish-<版本>.tgz`（打包前清空临时目录里的 `*.tgz`，**避免历史 tgz 被递归打进新包**）。
5. **装进 profile**：检测到 `dsh` CLI 就用 `dsh plugin --profile <name> add <tgz>`；否则幂等直写 `<profile>/package.json` 的 `dependencies` + `dsh.profile.bundles`（改前自动备份 `.bak-<时间戳>`）再 `pnpm install`。

可覆盖的环境变量（一般不用改）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DSH_HOME` | `~/.dsh` | DSH 主目录 |
| `DSH_PROFILE` | `desktop` | 目标 profile 名 |
| `DSH_PROFILE_DIR` | `<DSH_HOME>/profiles/<DSH_PROFILE>` | profile 目录，直接指定则忽略上面两项 |
| `DY_PLUGIN_REPO` | 本仓库地址 | 插件仓库地址（fork 时改） |
| `DY_HELPER_SRC` | 本仓库 `helper/` | 助手脚本来源目录（迁移/离线时可指向别处） |

**安装后仍需你本人（脚本不代劳）**：

```powershell
cd ~/.dsh/tools/douyin-creator
# ① 有头 Edge 扫码登录（抓 cookie + UA + referer）；换账号用 scan-fresh
node qr-login.mjs scan
# ② 抓 IM 模板（首次运行必需，会真发一条测试消息）
node setup-templates.mjs init
node setup-templates.mjs send
# ③ 重启 DSH NEXT，再 POST /api/douyin-for-fish/equip 把 18 工具挂进 fish 工具面
# ④ 在大肥鱼设置页 → 上网 → 刷抖音 → 私信许可 勾选要回复的人
```

### 手动安装

```powershell
# 从源码打包（打包前先移走目录里的 *.tgz，避免 npm pack 递归把他们打进去）
npm pack
# 用 DSH 的插件管理器安装生成的 tgz，或直接放进 profile 的 node_modules
```

插件通过 `cordis.patch.yml` 注入（`id: douyin-for-fish`）。

## 配置

- **许可名单**：DSH 大肥鱼设置页 → 上网 → 刷抖音 → 私信许可（写 `dm-allowlist.json`）。只有名单里的人会被投递给鱼。
- **轮询参数**：`~/.dsh/tools/douyin-creator/poll-config.json`
  - `timerEnabled` 总开关；`intervalMs` 周期（默认 300000 = 5 分钟）；`startDelayMs` 首轮延迟（默认 90000，**别调小**：启动窗口内跑子进程会触发宿主 60 秒启动超时）；`timeoutMs` 单趟超时。
- **桥参数**：设置页长页末尾「私信桥参数」一节（`bridge-config.json`）：防抖窗口、每趟条数、最多条数、看图开关等。
- **fish 白名单**：把工具名写进 `~/.dsh-fish/config.json` 的 `tools.allow`（18 个名字见上表）。

⚠️ **关键坑**：插件内定时器必须用真正的 `node.exe` 起子进程，不能用 `process.execPath`——在 Electron 宿主里后者指向 `DSH NEXT.exe`，会启动一个新的 DSH 实例抢单实例锁，导致宿主启动失败。

## 隐私与安全

- 仓库**不含**任何 cookie / token / sec_uid 真实值 / 账号 UID；登录态只存在仓库外的 `creator-state.json`。
- 私信桥一律以 `guest:true / owner:false` 投递，不把抖音来客当成鱼的主人。
- 回复只发送她「说出口」的那一句：过滤思考过程、growth 判断、工具回执，以及「不回 / 不再答」这类拒绝收尾（她说不回就不发）。
- 去重靠消息签名，方向靠发送者 sec_uid，避免把鱼自己的旧回复当新消息造成自我回声循环。

## 已知限制

- 会话昵称解析偶尔失败，回退显示为「用户+sec_uid 后 8 位」；群聊名可能显示不全。
- 工具面修复（0.14.0）已在单机实测通过，但依赖 fish 内部实现（`restrict.js` 的 own 层语义、`agents.get` 解析），fish 升级后可能失效；后台回复链路（`POST /say` 绕开方案）不依赖它，仍是最稳的一条。
- 抖音 IM 与公开接口都是非官方/逆向所得，改版即可能失效。
- 高度个人定制（路径、账号、许可名单），通用部署需要自行适配助手脚本。

## 测试

```bash
npm test   # node --test test/tools.test.mjs test/creator.test.mjs test/patrol.test.mjs
```

## 许可

MIT — 见 [LICENSE](LICENSE)（如有）。作者：lead + 大肥鱼。
