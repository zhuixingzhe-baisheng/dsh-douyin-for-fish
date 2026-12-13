#!/usr/bin/env node
/**
 * 一键安装 douyin-for-fish（插件本体）+ douyin-creator-helper（外部助手）
 *
 * 用法:
 *   node install.mjs             # 真正安装
 *   node install.mjs --dry-run   # 只打印计划，不改任何东西（只读探测仍会真跑）
 *
 * 自动完成:
 *   1. 前置检查（Node / git / npm / Edge / DSH profile）
 *   2. 定位插件源码（当前目录或自动 clone）
 *   3. clone 外部助手到 ~/.dsh/tools/douyin-creator 并 npm install
 *   4. 打包插件本体到稳定位置 ~/.dsh/tools/douyin-for-fish-<version>.tgz
 *   5. 装进 DSH profile（有 dsh CLI 走官方命令，否则幂等直写 profile + pnpm install）
 *
 * 必须真人完成（脚本只给命令，不代劳）:
 *   - 有头 Edge 扫码抓 cookie
 *   - setup-templates.mjs 抓 protobuf 请求模板（含真发一条测试私信）
 *   - 重启 DSH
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
const HELPER_REPO = process.env.DY_HELPER_REPO
  || 'https://github.com/zhuixingzhe-baisheng/douyin-creator-helper.git';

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
  log(`douyin-for-fish 一键安装

用法:
  node install.mjs            安装插件本体 + 外部助手
  node install.mjs --dry-run  只打印计划，不改文件

可覆盖的环境变量:
  DSH_HOME        默认 ~/.dsh
  DSH_PROFILE     默认 desktop
  DSH_PROFILE_DIR 默认 <DSH_HOME>/profiles/<DSH_PROFILE>
  DY_PLUGIN_REPO  插件仓库地址
  DY_HELPER_REPO  外部助手仓库地址

安装后仍需你本人完成: 有头 Edge 扫码、setup-templates 抓模板、重启 DSH。
详见本仓库 README 的「一键安装」段落。`);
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

/* [3] 外部助手 */
step(3, '安装外部助手 douyin-creator-helper');
if (!existsSync(HELPER_DIR)) {
  mkdirSync(TOOLS_DIR, { recursive: true });
  must(`git clone ${q(HELPER_REPO)} ${q(HELPER_DIR)}`);
  good('已 clone 外部助手');
} else if (existsSync(path.join(HELPER_DIR, '.git'))) {
  const r = run(`git -C ${q(HELPER_DIR)} pull --ff-only`, { quiet: true });
  if (r.code === 0) good('外部助手已更新'); else note('git pull 失败，沿用现有版本');
} else if (existsSync(path.join(HELPER_DIR, 'imapi-poll.mjs'))) {
  note(`目录已存在且不是 git 仓库，但看起来是已装好的外部助手，沿用: ${HELPER_DIR}`);
} else {
  die(`目录已存在、既不是 git 仓库也不像外部助手，请手动处理: ${HELPER_DIR}`);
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
