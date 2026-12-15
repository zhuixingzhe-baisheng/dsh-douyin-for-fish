/**
 * qr-login —— 有头 Edge 扫码登录，一次抓齐 cookie + UA + referer（纯 HTTP 刷抖音用）
 * ============================================================================
 * 为什么必须有头：抖音 www 页无头访问会被验证码中间页拦；cookie 含 HttpOnly，
 * Node 侧 fetch 拿不到，只能由浏览器登录后用 storageState 落盘再读。
 *
 * 用法：
 *   node qr-login.mjs scan      # 有头 Edge 刷新登录态（复用已登录会话，秒存）
 *   node qr-login.mjs scan-fresh# 备份旧登录态后，开干净的 Edge 让用户真扫码换账号
 *   node qr-login.mjs detect    # 无头读浏览器 UA + 默认 referer，stdout 单行 JSON（不扫码）
 *
 * 产物：
 *   creator-state.json  完整 storageState（沿用，巡检/扫码复用登录态）
 *   http-config.json    { cookie, userAgent, referer, owner, nickname, savedAt }
 *   qr-status.json      { status, message, ... } 供设置页轮询
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const HTTP_CONFIG = join(ROOT, 'http-config.json')
const STATUS_FILE = join(ROOT, 'qr-status.json')
const CREATOR = 'https://creator.douyin.com'
const UA_FALLBACK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const REFERER_FALLBACK = 'https://www.douyin.com/'

function writeStatus(status, extra = {}) {
  try {
    writeFileSync(STATUS_FILE, JSON.stringify({ status, message: '', ...extra, at: new Date().toISOString() }, null, 2))
  } catch { /* 落盘失败也别让登录崩 */ }
}

/** 主动查登录态：页面 fetch /web/api/media/user/info/ 拿 uid（被动监听会漏 SPA 登录） */
async function probeLogin(page) {
  try {
    const info = await page.evaluate(async () => {
      const r = await fetch('/web/api/media/user/info/', { headers: { Accept: 'application/json' } })
      return r.json()
    })
    if (info?.user?.uid) return { owner: String(info.user.uid), nickname: String(info.user.nickname || '') }
  } catch { /* 页面尚未就绪 */ }
  return null
}

function cookieFromState() {
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  const raw = (state.cookies || [])
    .filter(c => /douyin\.com$/.test(String(c.domain || '').replace(/^\./, '')))
    .map(c => `${c.name}=${c.value}`)
  // 同名 cookie 保留最后一个（越新的域路径越具体），去重
  const seen = new Map()
  for (const pair of raw) {
    const eq = pair.indexOf('=')
    seen.set(pair.slice(0, eq), pair)
  }
  return [...seen.values()].join('; ')
}

async function cmdScan(fresh = false) {
  let browser
  try {
    // fresh：先备份旧登录态，再开一个"干净"的 Edge（不注入 storageState），强制用户真扫码
    let backup = ''
    if (fresh && existsSync(STATE_FILE)) {
      backup = STATE_FILE + '.bak-' + Date.now()
      try { copyFileSync(STATE_FILE, backup) } catch { backup = '' }
    }
    writeStatus('starting', { message: fresh ? '已备份旧登录态，正在打开干净的 Edge 窗口…' : '正在打开 Edge 浏览器…', backup })
    browser = await chromium.launch({ channel: 'msedge', headless: false })
    const context = await browser.newContext({
      // 重新扫码模式不复用旧 cookie；普通刷新模式复用（所以会"秒存"）
      storageState: (!fresh && existsSync(STATE_FILE)) ? STATE_FILE : undefined,
    })
    const page = await context.newPage()

    // 从真实浏览器请求里抓 UA / referer（ douyin.com 域下的任意请求头）
    let ua = ''
    let referer = ''
    page.on('request', (r) => {
      try {
        const u = new URL(r.url())
        if (!/douyin\.com$/.test(u.hostname)) return
        const h = r.headers()
        if (h['user-agent']) ua = h['user-agent']
        if (h.referer && /douyin\.com/.test(h.referer)) referer = h.referer
      } catch { /* 非标准 URL 忽略 */ }
    })

    await page.goto(CREATOR + '/creator-micro/home', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
    writeStatus('waiting', { message: '请在打开的 Edge 窗口中扫码/登录抖音（最多 8 分钟）…' })

    const deadline = Date.now() + 480000
    let owner = ''
    let nickname = ''
    let probes = 0
    while (Date.now() < deadline && !owner) {
      probes++
      const probed = await probeLogin(page)
      if (probed) { owner = probed.owner; nickname = probed.nickname; break }
      // 登录页跳走时拉回来
      if (probes % 3 === 0 && !page.url().includes('creator-micro')) {
        await page.goto(CREATOR + '/creator-micro/home', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
      }
      await page.waitForTimeout(5000)
    }

    if (!owner) {
      writeStatus('timeout', { message: '等待扫码超时（8 分钟），未检测到登录' })
      return
    }

    // 真实 UA：请求头没抓到就问页面
    if (!ua) ua = await page.evaluate(() => navigator.userAgent).catch(() => '') || UA_FALLBACK
    // referer 强制用推荐流/搜索接口认的标准值（抓到的 creator-micro/home 虽也能用，但不是标准来源）
    referer = REFERER_FALLBACK

    // 先存完整 storageState（cookie 含 HttpOnly，供巡检/下次扫码复用）
    await context.storageState({ path: STATE_FILE })
    const cookie = cookieFromState()
    const cfg = {
      cookie,
      userAgent: ua,
      referer,
      owner,
      nickname,
      savedAt: new Date().toISOString(),
    }
    writeFileSync(HTTP_CONFIG, JSON.stringify(cfg, null, 2))
    writeStatus('success', {
      message: '登录成功，cookie / UA / referer 已保存',
      owner, nickname, cookieLen: cookie.length, userAgent: ua, referer,
    })
  } catch (e) {
    writeStatus('failed', { message: String(e?.message ?? e).slice(0, 240) })
  } finally {
    try { await browser?.close() } catch { /* 已退出 */ }
  }
}

async function cmdDetect() {
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const context = await browser.newContext()
    const page = await context.newPage()
    let ua = await page.evaluate(() => navigator.userAgent).catch(() => '') || UA_FALLBACK
    // 去抖音页面读一次真实 UA（about:blank 的 UA 有时是 Playwright 默认值）
    try {
      await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 30000 })
      ua = await page.evaluate(() => navigator.userAgent) || ua
    } catch { /* 验证码中间页也有 UA */ }
    // 无头 UA 带 Headless 标记会被风控认出，读出来时抹掉，换成正常 Chrome/Edge 版本串
    ua = String(ua).replace(/HeadlessChrome\//, 'Chrome/').replace(/HeadlessEdg\//, 'Edg/')
    console.log(JSON.stringify({ ok: true, userAgent: ua, referer: REFERER_FALLBACK }))
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, 200) }))
    process.exitCode = 1
  } finally {
    try { await browser?.close() } catch { /* 已退出 */ }
  }
}

const cmd = process.argv[2]
if (cmd === 'scan') await cmdScan(false)
else if (cmd === 'scan-fresh') await cmdScan(true)
else if (cmd === 'detect') await cmdDetect()
else {
  console.log(JSON.stringify({ ok: false, error: '用法：node qr-login.mjs scan | scan-fresh | detect' }))
  process.exitCode = 1
}
