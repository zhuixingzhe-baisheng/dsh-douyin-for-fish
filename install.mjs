#!/usr/bin/env node
/**
 * ============ 给 AI 助手的安装指南（AGENTS）============
 * 若AI被要求「安装 douyin-for-fish / 外部助手」，严格按本文件执行，
 * 不要临时改命令或跳过验证。插件本体与外部助手脚本已合并进同一个仓库：
 * 助手脚本在仓库的 helper/ 子目录，安装时同步到 ~/.dsh/tools/douyin-creator/，
 * 凭证/状态文件仍留在运行时目录、永不入库。
 *
 * 【环境检查】不满足就停：Node>=18、git、npm、pnpm、Edge、DSH profile 存在。
 *   dsh CLI 常不在 PATH —— 本脚本会自动检测并回退直写 profile，别因找不到 dsh 就退出。
 *
 * 【AI 可全权执行】
 *   node install.mjs --dry-run   # 必须先跑，读输出确认分支正确
 *   node install.mjs             # 正式安装（幂等，可重复）
 *   自动做：前置检查 → clone/定位插件源码 → 把本仓库 helper/ 脚本同步到 ~/.dsh/tools/douyin-creator
 *   + npm install → npm pack 到稳定 tgz（先清 *.tgz 防递归膨胀）→ 装进 profile。
 *   可覆盖变量：DSH_HOME / DSH_PROFILE / DSH_PROFILE_DIR / DY_PLUGIN_REPO / DY_HELPER_SRC。
 *   dry-run 时若插件源码尚未 clone，版本暂用 0.0.0 属正常。
 *
 * 【必须真人完成，AI 不要代劳，只打印命令】
 *   1. cd ~/.dsh/tools/douyin-creator && node qr-login.mjs scan  (换号 scan-fresh)
 *      —— HttpOnly cookie 纯 HTTP 拿不到，须真人用抖音 APP 扫有头 Edge。
 *   2. node setup-templates.mjs init ; node setup-templates.mjs send "<昵称>" "测试消息"
 *      —— send 会真发私信，须经用户同意。
 *   3. 重启 DSH NEXT —— 会杀掉当前对话，先告知用户「重启后请说继续」。
 *   4. 设置页勾选私信许可；没挂上工具就 POST /api/douyin-for-fish/equip。
 *
 * 【验证】node --check 本文件；--dry-run 走完6步；插件仓库 npm test 20/20；
 *   node browse.mjs 出带封面素材；imapi-poll.mjs --dry-run 只读；own-layer.log 有 16/16。
 *
 * 【硬约束，踩过的坑】
 *   - 别用 PowerShell Get-Content/Set-Content 改含中文的 UTF-8 文件 → 用 node fs。
 *   - Electron 插件里别用 process.execPath 起子进程 → 用 node.exe（否则抢单实例锁，60s 启动超时）。
 *   - 打包前清空 *.tgz → 否则递归膨胀。
 *   - git push 遇 SSL certificate (20) → schannel ↔ openssl 换后端重试。
 *   - 重启后 Web GUI 端口每次变，fish 桥固定 9876；端口从 ~/.dsh/logs/desktop-next.log 找。
 *   - 别用命令口吻让鱼调工具（她会拒绝），用自然语气问「手上有哪些抖音工具」。
 *
 * 【完成标准】扫码生成 http-config.json、模板生成、重启、16/16、browse 出素材、
 *   许可名单至少一人、发私信 5 分钟内鱼回话。
 * =====================================================
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync, readFileSync, writeFileSync, mkdirSync,
  copyFileSync, readdirSync, unlinkSync,
} from 'node:fs';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---------------- 常量 ---------------- */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const IS_WIN = platform() === 'win32';
const HOME = homedir();
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh');
const PROFILE = process.env.DSH_PROFILE || 'desktop';
const PROFILE_DIR = process.env.DSH_PROFILE_DIR || path.join(DSH_HOME, 'profiles', PROFILE);
const TOOLS_DIR = path.join(DSH_HOME, 'tools');
const HELPER_DIR = path.join(TOOLS_DIR, 'douyin-creator');
const PLUGIN_SRC_DIR = path.join(TOOLS_DIR, 'dsh-douyin-for-fish-src');
const PLUGIN_NAME = 'douyin-for-fish';

const PLUGIN_REPO = process.env.DY_PLUGIN_REPO
  || 'https://github.com/zhuixingzhe-baisheng/dsh-douyin-for-fish.git';
// 助手脚本已并入本仓库 helper/ 子目录，不再单独 clone 第二个仓库。
// DY_HELPER_SRC 仅用于从别的本地目录取脚本（迁移/离线场景），一般留空。
const HELPER_SRC = process.env.DY_HELPER_SRC
  || (existsSync(path.join(HERE, 'helper', 'imapi-poll.mjs')) ? path.join(HERE, 'helper') : null);

const DRY = process.argv.includes('--dry-run');
const HELP = process.argv.includes('--help') || process.argv.includes('-h');

/* ---------------- 输出 ---------------- */
const log = (...a) => console.log(...a);
const step = (i, t) => log(`\n[${i}] ${t}`);
const good = (m) => log(`    OK  ${m}`);
const note = (m) => log(`    !!  ${m}`);
const die = (m) => { log(`    XX  ${m}`); process.exit(1); };
const q = (s) => `"${String(s).replace(/"/g, '""')}"`;

/* ---------------- 命令 ---------------- */
// 只读探测：dry-run 下也真跑（拿真实状态决定分支）
function probe(line) {
  try {
    return spawnSync(line, { shell: true, encoding: 'utf8', stdio: 'pipe', windowsHide: false }).status === 0;
  } catch { return false; }
}
// 执行：dry-run 下只打印
function run(line, opts = {}) {
  if (DRY) { log(`    (dry-run) ${line}`); return { code: 0, out: '', err: '' }; }
  const r = spawnSync(line, {
    shell: true,
    encoding: 'utf8',
    stdio: opts.quiet ? 'pipe' : 'inherit',
    windowsHide: false,
    cwd: opts.cwd,
  });
  if (r.error) return { code: -1, out: '', err: String(r.error) };
  return { code: r.status ?? -1, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
function must(line, opts = {}) {
  const r = run(line, opts);
  if (r.code !== 0) die(`命令失败 (exit ${r.code}): ${line}${r.err ? '\n' + r.err : ''}`);
  return r;
}

/* ---------------- help ---------------- */
if (HELP) {
  log(`douyin-for-fish 一键安装 —— 给 AI 助手的执行指南

用法:
  node install.mjs            安装插件本体 + 外部助手（幂等）
  node install.mjs --dry-run  只打印计划，不改文件 —— AI 必须先跑这个

AI 执行顺序:
  1) 环境检查: Node>=18/git/npm/pnpm/Edge/DSH profile（dsh CLI 可缺省，脚本会回退）
  2) node install.mjs --dry-run → 读输出确认分支 → node install.mjs
  3) 验证: node --check install.mjs; npm test(插件仓库 20/20); browse.mjs 出素材;
     imapi-poll.mjs --dry-run 只读; own-layer.log 有 16/16
  4) 只打印以下命令，交真人执行，不要代劳:
       cd ~/.dsh/tools/douyin-creator
       node qr-login.mjs scan                # 真人扫码（HttpOnly cookie）
       node setup-templates.mjs init
       node setup-templates.mjs send "<昵称>" "测试消息"   # 会真发私信，需同意
     然后重启 DSH NEXT（会断当前对话，先说「重启后请说继续」），
     设置页勾选私信许可，必要时 POST /api/douyin-for-fish/equip。

可覆盖的环境变量:
  DSH_HOME        默认 ~/.dsh
  DSH_PROFILE     默认 desktop
  DSH_PROFILE_DIR 默认 <DSH_HOME>/profiles/<DSH_PROFILE>
  DY_PLUGIN_REPO  插件仓库地址
  DY_HELPER_SRC   助手脚本来源目录（默认本仓库 helper/）

硬约束: 别用 PS 改 UTF-8 中文文件; 别用 process.execPath 起子进程; 打包前清 *.tgz;
git push 遇 SSL(20) 换 schannel/openssl 后端; 重启后 GUI 端口会变, fish 桥固定 9876。
详见仓库根目录 AGENTS.md。`);
  process.exit(0);
}

/* ---------------- 主流程 ---------------- */
log('============================================================');
log(' douyin-for-fish 一键安装' + (DRY ? '  [DRY RUN]' : ''));
log('============================================================');
log(`  DSH_HOME       = ${DSH_HOME}`);
log(`  PROFILE        = ${PROFILE}`);
log(`  PROFILE_DIR    = ${PROFILE_DIR}`);
log(`  HELPER_DIR     = ${HELPER_DIR}`);

/* [1] 前置检查 */
step(1, '前置检查');
const major = Number((process.version.match(/v(\d+)/) || [])[1] || 0);
if (major < 18) die(`Node ${process.version} 太低，需要 >= 18（本机当前 ${process.version}）`);
good(`Node ${process.version}`);
if (!probe('git --version')) die('git 未安装或不在 PATH');
good('git 可用');
if (!probe('npm --version')) die('npm 未安装或不在 PATH');
good('npm 可用');
if (existsSync(PROFILE_DIR)) good(`DSH profile 目录存在: ${PROFILE_DIR}`);
else note(`DSH profile 目录不存在: ${PROFILE_DIR}（继续，稍后会尝试）`);
if (IS_WIN) {
  const edges = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  if (edges.some((p) => existsSync(p))) good('Microsoft Edge 已安装（扫码登录需要）');
  else note('未找到 Edge，扫码登录那一步需要它');
}

/* [2] 定位插件源码 */
step(2, '定位插件本体源码');
let src = null;
try {
  const herePkg = path.join(HERE, 'package.json');
  if (existsSync(herePkg) && existsSync(path.join(HERE, 'index.js'))) {
    const pkg = JSON.parse(readFileSync(herePkg, 'utf8'));
    if (pkg.name === PLUGIN_NAME) src = HERE;
  }
} catch { /* 当前目录不是插件仓库 */ }
if (!src) {
  note(`当前目录不是插件仓库，clone 到 ${PLUGIN_SRC_DIR}`);
  if (!existsSync(path.join(PLUGIN_SRC_DIR, '.git'))) {
    mkdirSync(TOOLS_DIR, { recursive: true });
    must(`git clone ${q(PLUGIN_REPO)} ${q(PLUGIN_SRC_DIR)}`);
  } else {
    const r = run(`git -C ${q(PLUGIN_SRC_DIR)} pull --ff-only`, { quiet: true });
    if (r.code === 0) good('插件源码已更新'); else note('git pull 失败，沿用现有源码');
  }
  src = PLUGIN_SRC_DIR;
} else {
  good(`当前目录就是插件仓库: ${src}`);
}

/* [3] 外部助手（脚本来自本仓库 helper/，不再 clone 第二个仓库） */
step(3, '安装外部助手脚本（来自本仓库 helper/）');
if (!HELPER_SRC || !existsSync(path.join(HELPER_SRC, 'imapi-poll.mjs'))) {
  die(`找不到助手脚本目录 helper/（可用 DY_HELPER_SRC 指定）: ${HELPER_SRC}`);
}
good(`助手脚本来源: ${HELPER_SRC}`);
if (DRY) {
  log(`    (dry-run) 同步 ${HELPER_SRC}/*.mjs|*.cjs|package.json -> ${HELPER_DIR}（只覆盖脚本，凭证/配置保留）`);
} else {
  mkdirSync(HELPER_DIR, { recursive: true });
  // 只覆盖脚本文件；凭证/状态/配置（creator-state.json、*ledger*、*seen*、*.log 等）一律保留
  let n = 0;
  for (const f of readdirSync(HELPER_SRC)) {
    if (/\.(mjs|cjs)$/.test(f) || f === 'package.json') {
      copyFileSync(path.join(HELPER_SRC, f), path.join(HELPER_DIR, f));
      n++;
    }
  }
  good(`已同步 ${n} 个助手脚本（凭证/配置保留）`);
}
must(`npm install --prefix ${q(HELPER_DIR)} --no-audit --no-fund`);
good('外部助手依赖安装完成');

/* [4] 打包插件本体 */
step(4, '打包插件本体');
// dry-run 下第 2 步只是打印 clone、并不真的 clone，源码可能还不存在 → 用占位版本，别崩
let version = '0.0.0';
const srcPkg = path.join(src, 'package.json');
if (existsSync(srcPkg)) {
  try { version = JSON.parse(readFileSync(srcPkg, 'utf8')).version || '0.0.0'; } catch { /* 占位版本 */ }
} else if (DRY) {
  note('dry-run 下插件源码尚未 clone，版本暂用 0.0.0（真装 clone 后会读真实版本）');
} else {
  die(`找不到插件源码的 package.json: ${srcPkg}`);
}
const stableTgz = path.join(TOOLS_DIR, `${PLUGIN_NAME}-${version}.tgz`);
const tmpPack = path.join(TOOLS_DIR, '.dsh-douyin-pack');
if (DRY) {
  log(`    (dry-run) npm pack ${src} -> ${stableTgz}`);
} else {
  mkdirSync(tmpPack, { recursive: true });
  for (const f of readdirSync(tmpPack)) if (f.endsWith('.tgz')) unlinkSync(path.join(tmpPack, f));
  must(`npm pack --pack-destination ${q(tmpPack)}`, { cwd: src, quiet: true });
  const tgzName = readdirSync(tmpPack).find((f) => f.endsWith('.tgz'));
  if (!tgzName) die('npm pack 没有产出 .tgz');
  copyFileSync(path.join(tmpPack, tgzName), stableTgz);
}
good(`插件包就位: ${stableTgz}`);

/* [5] 装进 DSH profile */
step(5, '把插件装进 DSH profile');
const fileSpec = 'file:' + stableTgz.replace(/\\/g, '/');
let installed = false;
if (probe('dsh --version')) {
  note('检测到 dsh CLI，先走官方命令');
  const r = run(`dsh plugin --profile ${q(PROFILE)} add ${q(stableTgz)}`);
  if (r.code === 0) { good('dsh plugin add 成功'); installed = true; }
  else note('dsh plugin add 失败，回退到直接改 profile');
}
if (!installed) {
  const pjPath = path.join(PROFILE_DIR, 'package.json');
  if (!existsSync(pjPath)) die(`找不到 profile 的 package.json: ${pjPath}`);
  const pj = JSON.parse(readFileSync(pjPath, 'utf8'));
  pj.dependencies ||= {};
  pj.dependencies[PLUGIN_NAME] = fileSpec;
  pj.dsh ||= {};
  pj.dsh.profile ||= {};
  const bundles = (pj.dsh.profile.bundles ||= []);
  if (!bundles.includes(PLUGIN_NAME)) bundles.push(PLUGIN_NAME);
  if (!DRY) {
    copyFileSync(pjPath, `${pjPath}.bak-${Date.now()}`);
    writeFileSync(pjPath, JSON.stringify(pj, null, 2) + '\n', 'utf8');
  }
  good('profile package.json 已更新（改前已备份 .bak-*）');

  if (!probe('pnpm --version')) die('pnpm 不可用，无法安装 profile 依赖；请安装 pnpm 或手动执行 dsh plugin add');
  must('pnpm install', { cwd: PROFILE_DIR });
  good('profile 依赖安装完成');
}

/* [6] 后续手动步骤 */
log('\n============================================================');
log(' 安装完成。还差这几步，必须你本人操作（脚本不代劳）');
log('============================================================');
log(' 1. 重启 DSH NEXT —— 插件代码与 profile 依赖变更需重启才生效。');
log(' 2. 有头 Edge 扫码抓 cookie（HttpOnly，纯 HTTP 拿不到）:');
log(`      cd ${q(HELPER_DIR)}`);
log('      node qr-login.mjs scan');
log('    （换账号用 scan-fresh，会先备份旧登录态）');
log(' 3. 抓 protobuf 请求模板（纯 HTTP 读写依赖它）:');
log('      node setup-templates.mjs init');
log('      node setup-templates.mjs send "某个会话昵称" "测试消息，可忽略"');
log('    （send 会真的发一条私信，请发给知情的人）');
log(' 4. 重启后约 30 秒自动把 16 个工具挂进鱼的工具面；没挂上就:');
log('      POST http://127.0.0.1:<DSH端口>/api/douyin-for-fish/equip');
log(' 5. 设置 → 大肥鱼·刷抖音 → 私信许可，勾选要回复的会话。');
log(' 6. 验证:');
log('      node browse.mjs                 # 几秒吐出带封面的素材');
log('      node imapi-poll.mjs --dry-run   # 只读，不发送');
log('   然后给许可名单里的人发条私信，5 分钟内鱼回话即全通。');
log('');
if (DRY) note('这是一次 DRY RUN，上面写文件/安装/打包步骤都没有真正执行。');
