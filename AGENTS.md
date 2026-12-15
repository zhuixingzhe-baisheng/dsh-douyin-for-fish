# 给 AI 助手的安装指南（AGENTS）

> 本节写给 AI 编码助手。若用户让你「安装这个插件/助手」，**严格按本节执行**，不要临时改命令或跳过验证。所有步骤幂等，可重复运行。

## 0. 先读这里
- 目标：把 `dsh-douyin-for-fish`（DSH 插件本体）装进 `~/.dsh`，并把它仓库 `helper/` 子目录里的外部助手脚本同步到 `~/.dsh/tools/douyin-creator/`。
- **单一仓库**：插件本体 + 助手脚本都已合并进 `https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish`，不再有第二个仓库。凭证/状态文件仍留在 `~/.dsh/tools/douyin-creator/`，不入库。

## 1. 环境检查（不满足就停下告诉用户）
- Node ≥ 18（推荐 22/24）、git、npm、pnpm 在 PATH。
- Microsoft Edge（Windows：`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。
- DSH NEXT 已安装、profile 目录存在（默认 `~/.dsh/profiles/desktop`）。
- `dsh` CLI 常常**不在 PATH**——`install.mjs` 会自动检测并回退到直写 profile，别因为找不到 `dsh` 就报错退出。

## 2. 自动安装（AI 可全权执行）
```powershell
git clone https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish.git
cd dsh-douyin-for-fish
node install.mjs --dry-run   # 必须先跑，读输出确认分支正确
node install.mjs             # 正式安装
```
脚本依次做：前置检查 → clone/定位插件源码 → **把本仓库 `helper/` 脚本同步到 `~/.dsh/tools/douyin-creator`**（只覆盖脚本，凭证/配置/账本保留）并 `npm install` → `npm pack` 到 `~/.dsh/tools/douyin-for-fish-<版本>.tgz`（打包前清 `*.tgz` 防递归膨胀）→ 装进 profile（有 dsh CLI 用它，否则幂等直写 + 备份 + `pnpm install`）→ 打印剩余手动步骤。
可覆盖变量：`DSH_HOME` / `DSH_PROFILE` / `DSH_PROFILE_DIR` / `DY_PLUGIN_REPO` / `DY_HELPER_SRC`。
`--dry-run` 下若插件源码尚未 clone，版本暂用 0.0.0 属**正常**，真装 clone 后读真实版本。

## 3. 必须由用户本人完成（AI 不要代劳，只打印命令）
1. **扫码登录**：`cd ~/.dsh/tools/douyin-creator` 后 `node qr-login.mjs scan`（换号用 `scan-fresh`）。理由：HttpOnly cookie 纯 HTTP 拿不到，必须真人用抖音 APP 扫有头 Edge 窗口。
2. **抓模板**：`node setup-templates.mjs init`；`node setup-templates.mjs send "<会话昵称>" "测试消息，可忽略"`。理由：`send` 会真发一条私信，须经用户同意。
3. **重启 DSH NEXT**：重启会杀掉当前对话，**先告知用户「重启后请说继续」**。
4. **私信许可**：设置 → 大肥鱼·刷抖音 → 私信许可，勾选要回复的会话；没挂上工具就 `POST http://127.0.0.1:<端口>/api/douyin-for-fish/equip`。

## 4. 验证（每条都要给出预期结果）
- `node --check install.mjs` → 无输出即通过。
- `node install.mjs --dry-run` → 走完 6 步、结尾「安装完成」。
- 插件仓库 `npm test` → 20/20 pass。
- `cd ~/.dsh/tools/douyin-creator && node browse.mjs` → 几秒内吐出带封面的素材 JSON。
- `node imapi-poll.mjs --dry-run` → 只读、不发送。
- `own-layer.log` 出现 `已给 fish agent 注册 16/16 个工具`。

## 5. 硬约束（踩过的坑，务必遵守）
- **不要用 PowerShell 的 `Get-Content`/`Set-Content` 改写含中文的 UTF-8 文件**（package.json/README）→ 用 `node -e` 的 fs 读写，否则 GBK 会把中文弄坏（`Bad control character in string literal`）。
- **Electron 插件里不要用 `process.execPath` 起子进程** → 用 `node.exe`；否则会启动新 DSH 实例抢单实例锁，造成 60 秒启动超时。
- **打包前清空目录里的 `*.tgz`** → 脚本已处理；手动 `npm pack` 时务必先移走历史包，否则被递归打进新包导致启动阻塞。
- **git push 遇 `SSL certificate ... unable to get local issuer certificate (20)`** → 换后端重试：`git -c http.sslBackend=schannel push` ↔ `git -c http.sslBackend=openssl push`，两个仓库表现相反且不稳定。
- **重启后 Web GUI 端口每次都变**（5xxxx~6xxxx）；fish 桥固定 `127.0.0.1:9876`。端口从 `~/.dsh/logs/desktop-next.log` 找。
- **别用命令口吻要求鱼调用工具**——她会拒绝（人格设定）；工具面验证用自然语气问「手上有哪些抖音工具」。

## 6. 完成标准
全部满足才算装好：install.mjs 跑通、扫码生成 `http-config.json`、模板生成、DSH 重启、`own-layer.log` 有 16/16、`browse.mjs` 出素材、许可名单至少一人、给那人发私信 5 分钟内鱼回话。
