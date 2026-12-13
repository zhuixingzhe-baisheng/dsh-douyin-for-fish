# dsh-douyin-for-fish

给大肥鱼（[dsh-fish](https://github.com/mochi-fish/dsh-fish)）的抖音窗口插件：解析分享口令、读视频与热门评论、创作者通道、私信自动回复、自主观看，并接入 fish 的原生设置页。

> **定位**：这是一个与个人本地环境深度定制的实验性项目，不是开箱即用的通用插件。插件本体零第三方依赖，但**后台轮询、私信发送、看图能力依赖仓库外的助手脚本和已登录的抖音会话**（见下文「外部依赖」）。请在理解数据流后再决定是否使用。

## 给 AI 助手的安装指南（AGENTS）

> 本节写给 AI 编码助手。若用户让你「安装这个插件/助手」，**严格按本节执行**，不要临时改命令或跳过验证。所有步骤幂等，可重复运行。

### 0. 先读这里
- 目标：把 `dsh-douyin-for-fish`（DSH 插件本体）和 `douyin-creator-helper`（外部助手）都装进 `~/.dsh`。
- 两个仓库各有一份**完全相同**的 `install.mjs`，**从任一仓库运行效果一致**。
- 仓库：插件 `https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish`；助手 `https://github.com/zhuixingzhe-baisheng/douyin-creator-helper`。

### 1. 环境检查（不满足就停下告诉用户）
- Node ≥ 18（推荐 22/24）、git、npm、pnpm 在 PATH。
- Microsoft Edge（Windows：`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。
- DSH NEXT 已安装、profile 目录存在（默认 `~/.dsh/profiles/desktop`）。
- `dsh` CLI 常常**不在 PATH**——`install.mjs` 会自动检测并回退到直写 profile，别因为找不到 `dsh` 就报错退出。

### 2. 自动安装（AI 可全权执行）
```powershell
git clone https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish.git
cd dsh-douyin-for-fish
node install.mjs --dry-run   # 必须先跑，读输出确认分支正确
node install.mjs             # 正式安装
```
脚本依次做：前置检查 → clone/定位插件源码 → clone 助手到 `~/.dsh/tools/douyin-creator` 并 `npm install` → `npm pack` 到 `~/.dsh/tools/douyin-for-fish-<版本>.tgz`（打包前清 `*.tgz` 防递归膨胀）→ 装进 profile（有 dsh CLI 用它，否则幂等直写 + 备份 + `pnpm install`）→ 打印剩余手动步骤。
可覆盖变量：`DSH_HOME` / `DSH_PROFILE` / `DSH_PROFILE_DIR` / `DY_PLUGIN_REPO` / `DY_HELPER_REPO`。
从助手仓库运行时，`--dry-run` 会出现「插件源码尚未 clone，版本暂用 0.0.0」——属**正常**，真装 clone 后读真实版本。

### 3. 必须由用户本人完成（AI 不要代劳，只打印命令）
1. **扫码登录**：`cd ~/.dsh/tools/douyin-creator` 后 `node qr-login.mjs scan`（换号用 `scan-fresh`）。理由：HttpOnly cookie 纯 HTTP 拿不到，必须真人用抖音 APP 扫有头 Edge 窗口。
2. **抓模板**：`node setup-templates.mjs init`；`node setup-templates.mjs send "<会话昵称>" "测试消息，可忽略"`。理由：`send` 会真发一条私信，须经用户同意。
3. **重启 DSH NEXT**：重启会杀掉当前对话，**先告知用户「重启后请说继续」**。
4. **私信许可**：设置 → 大肥鱼·刷抖音 → 私信许可，勾选要回复的会话；没挂上工具就 `POST http://127.0.0.1:<端口>/api/douyin-for-fish/equip`。

### 4. 验证（每条都要给出预期结果）
- `node --check install.mjs` → 无输出即通过。
- `node install.mjs --dry-run` → 走完 6 步、结尾「安装完成」。
- 插件仓库 `npm test` → 20/20 pass。
- `cd ~/.dsh/tools/douyin-creator && node browse.mjs` → 几秒内吐出带封面的素材 JSON。
- `node imapi-poll.mjs --dry-run` → 只读、不发送。
- `own-layer.log` 出现 `已给 fish agent 注册 16/16 个工具`。

### 5. 硬约束（踩过的坑，务必遵守）
- **不要用 PowerShell 的 `Get-Content`/`Set-Content` 改写含中文的 UTF-8 文件**（package.json/README）→ 用 `node -e` 的 fs 读写，否则 GBK 会把中文弄坏（`Bad control character in string literal`）。
- **Electron 插件里不要用 `process.execPath` 起子进程** → 用 `node.exe`；否则会启动新 DSH 实例抢单实例锁，造成 60 秒启动超时。
- **打包前清空目录里的 `*.tgz`** → 脚本已处理；手动 `npm pack` 时务必先移走历史包，否则被递归打进新包导致启动阻塞。
- **git push 遇 `SSL certificate ... unable to get local issuer certificate (20)`** → 换后端重试：`git -c http.sslBackend=schannel push` ↔ `git -c http.sslBackend=openssl push`，两个仓库表现相反且不稳定。
- **重启后 Web GUI 端口每次都变**（5xxxx~6xxxx）；fish 桥固定 `127.0.0.1:9876`。端口从 `~/.dsh/logs/desktop-next.log` 找。
- **别用命令口吻要求鱼调用工具**——她会拒绝（人格设定）；工具面验证用自然语气问「手上有哪些抖音工具」。

### 6. 完成标准
全部满足才算装好：install.mjs 跑通、扫码生成 `http-config.json`、模板生成、DSH 重启、`own-layer.log` 有 16/16、`browse.mjs` 出素材、许可名单至少一人、给那人发私信 5 分钟内鱼回话。

## 快速开始

插件分两层：**插件本体**（本仓库，负责把工具挂进 fish + 转发）和**外部助手**（`~/.dsh/tools/douyin-creator/`，真正干活）。本机两层都已就位时，按下面 4 步确认可用；约 5 分钟。

### 第 1 步：确认插件已加载
- DSH 设置 → 插件管理里 `douyin-for-fish` 为 enabled；
- 或看宿主日志 `~/.dsh/logs/desktop-next.log`，没有 `douyin-for-fish ... failed to import`。

### 第 2 步：确认 16 个工具挂进 fish 的工具面（重启后自动，只需一次）
- 重启 DSH 约 30 秒后扫描自动完成，日志 `~/.dsh/tools/douyin-creator/own-layer.log` 出现 `已给 fish agent 注册 16/16 个工具`。
- 没挂上就手动触发：`POST http://127.0.0.1:<DSH端口>/api/douyin-for-fish/equip`。
- 验证：问大肥鱼「手上有哪些抖音工具」，她能报出「开页面、换下一条、截画面、读评论、翻自己作品」。

### 第 3 步：网络参数（cookie / UA / referer）
- 设置 → 大肥鱼·刷抖音 → **网络参数**。
- cookie 快到期 → 「刷新登录态（复用已登录）」；换号/失效 → 「重新扫码（换账号）」（会先备份旧登录态）。
- 三项自动写入 `~/.dsh/tools/douyin-creator/http-config.json`，缺项回退 `creator-state.json`。纯 HTTP 拿不到 HttpOnly cookie，扫码必须走有头 Edge。

### 第 4 步：私信许可（决定谁的消息会被回复）
- 设置 → 私信许可，勾选要放行的会话（昵称旁显示 sec_uid 可核对身份）。**只有名单里的人会被投递给鱼。**
- 后台定时器每 5 分钟跑一趟 `imapi-poll.mjs`：读新消息 → 投递 fish → 发回她说出口的那句。总开关在 `~/.dsh/tools/douyin-creator/poll-config.json` 的 `timerEnabled`。

### 验证清单
- [ ] `own-layer.log` 有 `16/16 注册成功`
- [ ] 网络参数页 cookie 长度 > 0
- [ ] 私信许可里勾了至少一人
- [ ] `cd ~/.dsh/tools/douyin-creator && node browse.mjs` 几秒内吐出带封面的素材
- [ ] 给许可名单里的人发条私信，5 分钟内鱼回话

> **全新环境**：先装 `douyin-open-cli` 并扫码授权、把外部助手脚本放进 `~/.dsh/tools/douyin-creator/`、装 Playwright-core + Edge + ffmpeg，再回到第 1 步。详见下方「外部依赖」。

## 它做什么

1. **16 个工具**供 fish 按需调用（读素材 / 创作者通道 / 私信 / 观看）。
2. **后台私信自动回复**：插件内定时器每 5 分钟跑一次纯 HTTP 轮询（走抖音 IM 的 protobuf 接口，无需浏览器），读到对方新消息 → 通过 fish 的 `/say` 投递 → 取回她说出口的那句话 → 纯 HTTP 发回。**绕开 fish 工具面限制**（见下文）。
3. **看图**：把视频抽 9 帧拼成九宫格，base64 喂给 fish 的 `/say`，她用 `read_image` 直接看画面。
4. **DSH 原生设置页**：在大肥鱼设置页里以子标签形式提供「浏览设置 / 私信桥参数 / 私信许可」三个子页面，许可名单可勾选、昵称旁显示 sec_uid 便于核对身份。

## 工具清单（16 个）

| 分类 | 工具名 | 用途 |
| --- | --- | --- |
| 公开读取 | `douyin_resolve_share` | 分享口令/链接 → 视频信息（作者/点赞/评论/分享/发布时间） |
| 公开读取 | `douyin_read_comments` | 视频 → 热门评论原话 |
| 创作者通道 | `douyin_creator_auth` | 授权状态（脱敏账号指纹 + 缺失 scope） |
| 创作者通道 | `douyin_creator_works` | 自己的作品 / 收藏清单 |
| 创作者通道 | `douyin_creator_text` | 某条作品的口播文稿 |
| 创作者通道 | `douyin_creator_patrol` | 作品下的新评论（台账持久化） |
| 创作者通道 | `douyin_creator_reply` | 回评论 |
| 私信 | `douyin_send_dm` | 发私信 |
| 私信 | `douyin_chat_conversation` | 会话列表 / 消息读取 |
| 创作者通道 | `douyin_creator_publish` | 投稿（走创作者后台，人工确认发布） |
| 观看 | `douyin_open` | 打开播放窗口 |
| 观看 | `douyin_next` | 下一条 |
| 观看 | `douyin_status` | 当前播放状态 |
| 观看 | `douyin_screenshot` | 当前画面截图 |
| 观看 | `douyin_search` | 搜索 |
| 观看 | `douyin_browse` | 仿 B 站「刷抖音」：推荐流优先 → 私信分享 → 搜索，topN 可配；纯 HTTP 读取，不开浏览器，一次几秒 |

公开读取接口（`iesdouyin.com`）是**非官方**的，随时可能改版或风控；失败时返回一句说明文本，不抛错、不当素材。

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

**为什么要绕开工具面**：这 16 个工具注册在插件自己的作用域，fish 的会话 `view.visible` 看不到它们（她的工具面只认自己 registered 集合里的名字），主动调用会报「这台机器上没有」。因此后台回复链路用 `POST /say` 直接投递与取回，不依赖 fish 主动调工具。

### 把 16 个工具真正挂进她的工具面（0.14.0 起，已实测）

后台链路不依赖她的工具面，但如果你想让她**自己主动**刷抖音、读评论、发私信，工具必须真的出现在她的 `visible` 里。做法是把工具注册到 fish agent 的 own 层（own 层工具直接进 visible，restrict 收不掉）：

1. **每个工具必须声明 `output: { schema, render }`**——DSH 0.2.2-rc.5 起缺了会直接拒绝注册（报 `must declare output { schema, render, presentationMeta? }`），而且这个错误会被 `try/catch` 静默吞掉，表现为「工具凭空消失」。本插件用统一的 `TEXT_OUTPUT` 包装（`schema` 宽松、`render` 转成 text 块）。
2. **`agent/created` 钩子对已存在的会话不触发**——fish 的会话是按需创建的，但 `/say` 常复用旧会话，插件加载时那些 agent 早已存在，钩子永远不会再响。所以必须**主动解析**：用 `agents.get(sessionId)`（同步、立刻返回）拿到 agent，再从 `sessionController.list({})` 里筛出 `cwd == fishHome` 的会话来发现新会话。
3. **定时器必须包在 `ctx.effect()` 里**——裸 `setTimeout`/`setInterval` 在 DSH 插件里不触发（日志只有「已排程」，永远等不到回调）。
4. **首轮延迟要避开 60 秒启动窗口**，且子进程要用 `node.exe` 而不是 `process.execPath`（Electron 里那是 `DSH NEXT.exe`，会拉起第二个实例抢单实例锁，导致宿主启动超时）。

实测：22 个 fish 会话全部挂上 16/16 个工具，扫描 1.9 秒完成，她的「工具面收窄」日志彻底停止。手动补挂端点：`POST /api/douyin-for-fish/equip`。

**刷抖音（0.15.0 起纯 HTTP，不开浏览器）**：`browse.mjs` 调用 `feed-http.mjs`，走三个逆向接口——推荐流 `POST /aweme/v2/web/module/feed/`、私信分享（IM init protobuf 的 f18.2 分享卡）、搜索 `GET /aweme/v1/web/general/search/stream/`。都只需 cookie+UA+referer，`a_bogus` 签名非必需；一次返回文案/作者/点赞/评论/封面全字段，无需再逐条开视频页深读，一趟几秒。原 playwright 无头浏览器版已废弃。

**网络参数（0.16.0 起，设置页可配）**：纯 HTTP 的三个接口都吃 `cookie + userAgent + referer`，抖音风控较严、三项要对。设置 → 大肥鱼·刷抖音 → **网络参数** 子页有两个按钮：
- **刷新登录态（复用已登录）**：复用已保存的登录会话开 Edge，通常一打开就秒存（不会真让你扫码）——适合「cookie 快到期、同步一下」。
- **重新扫码（换账号）**：会先把旧登录态备份成 `creator-state.json.bak-<时间戳>`，再开一个**干净的 Edge**（不注入旧 cookie），用抖音 App 真扫码换账号——适合换号或登录失效。

两者都会自动落盘三项（cookie 含 HttpOnly，只能靠浏览器抓，纯 HTTP 拿不到）；也可手动粘贴 cookie / 填 UA / referer，或点「从浏览器读取 UA」自动抓。referer 统一固定为推荐流接口认的 `https://www.douyin.com/`。三项存在 `~/.dsh/tools/douyin-creator/http-config.json`，`feed-http.mjs` 优先读它，缺失项回退旧的 `creator-state.json`。抖音无头访问 www 页会被验证码中间页拦，所以扫码必须走有头窗口。

**看视频**：`feed-video.mjs` 从会话点开分享卡 → 抽 9 帧 → ffmpeg 拼 3×3 → base64 塞进 `/say` 的 `image` 字段。必须走「从会话点开卡片」这条路；直接开 `/video/{id}` 会撞登录墙或全黑。

## 外部依赖（仓库外，需自行准备）

本仓库只含插件本体。要跑后台链路，需要另外准备 `~/.dsh/tools/douyin-creator/`：

| 脚本 | 作用 |
| --- | --- |
| `imapi-poll.mjs` | 纯 HTTP 读私信 + 投递 fish + 发回（主链路） |
| `imapi-conversations.mjs` | 纯 HTTP 抓会话列表（设置页许可勾选的数据源） |
| `browse.mjs` + `feed-http.mjs` | 纯 HTTP 刷抖音（推荐流/私信分享/搜索三来源，不开浏览器） |
| `qr-login.mjs` | 有头 Edge 扫码抓 cookie+UA+referer（扫描时落盘 http-config.json + qr-status.json） |
| `dm.mjs` | 早期浏览器版轮询（已被 imapi 版取代，保留备用） |
| `feed-video.mjs` | 视频抽帧拼九宫格喂鱼 |
| `pb-decode.mjs` / `pb-editor.mjs` | protobuf 线格式解码 / 请求改写 |
| `creator-state.json` | Playwright storageState（登录凭证，**绝不入库**） |
| `http-config.json` | 网络参数 cookie+UA+referer（设置页可改，**绝不入库**） |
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
3. **外部助手**：clone `douyin-creator-helper` 到 `~/.dsh/tools/douyin-creator` 并 `npm install`（已装过会跳过/沿用）。
4. **打包插件**：`npm pack` 到临时目录后复制到稳定位置 `~/.dsh/tools/douyin-for-fish-<版本>.tgz`（打包前清空临时目录里的 `*.tgz`，**避免历史 tgz 被递归打进新包**）。
5. **装进 profile**：检测到 `dsh` CLI 就用 `dsh plugin --profile <name> add <tgz>`；否则幂等直写 `<profile>/package.json` 的 `dependencies` + `dsh.profile.bundles`（改前自动备份 `.bak-<时间戳>`）再 `pnpm install`。

可覆盖的环境变量（一般不用改）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DSH_HOME` | `~/.dsh` | DSH 主目录 |
| `DSH_PROFILE` | `desktop` | 目标 profile 名 |
| `DSH_PROFILE_DIR` | `<DSH_HOME>/profiles/<DSH_PROFILE>` | profile 目录，直接指定则忽略上面两项 |
| `DY_PLUGIN_REPO` | 本仓库地址 | 插件仓库地址（fork 时改） |
| `DY_HELPER_REPO` | 外部助手仓库地址 | 助手仓库地址 |

**安装后仍需你本人（脚本不代劳）**：

```powershell
cd ~/.dsh/tools/douyin-creator
# ① 有头 Edge 扫码登录（抓 cookie + UA + referer）；换账号用 scan-fresh
node qr-login.mjs scan
# ② 抓 IM 模板（首次运行必需，会真发一条测试消息）
node setup-templates.mjs init
node setup-templates.mjs send
# ③ 重启 DSH NEXT，再 POST /api/douyin-for-fish/equip 把 16 工具挂进 fish 工具面
# ④ 在大肥鱼设置页 → 刷抖音 → 私信许可 勾选要回复的人
```

### 手动安装

```powershell
# 从源码打包（打包前先移走目录里的 *.tgz，避免 npm pack 递归把他们打进去）
npm pack
# 用 DSH 的插件管理器安装生成的 tgz，或直接放进 profile 的 node_modules
```

插件通过 `cordis.patch.yml` 注入（`id: douyin-for-fish`）。

## 配置

- **许可名单**：DSH 大肥鱼设置页 → 刷抖音 → 私信许可（写 `dm-allowlist.json`）。只有名单里的人会被投递给鱼。
- **轮询参数**：`~/.dsh/tools/douyin-creator/poll-config.json`
  - `timerEnabled` 总开关；`intervalMs` 周期（默认 300000 = 5 分钟）；`startDelayMs` 首轮延迟（默认 90000，**别调小**：启动窗口内跑子进程会触发宿主 60 秒启动超时）；`timeoutMs` 单趟超时。
- **桥参数**：设置页「私信桥参数」子页（`bridge-config.json`）：防抖窗口、每趟条数、最多条数、看图开关等。
- **fish 白名单**：把工具名写进 `~/.dsh-fish/config.json` 的 `tools.allow`（16 个名字见上表）。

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
