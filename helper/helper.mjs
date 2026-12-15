/**
 * douyin-creator helper —— oneshot 外部助手（跑完即退，无常驻）
 * ============================================================================
 * 用法：
 *   node helper.mjs login                       # 有头 Edge 打开创作者中心，本人登录后自动退出
 *   node helper.mjs patrol --works <id[,id...]> # headless 采集这些作品的评论楼层 → stdout JSON
 *
 * 登录态持久化：douyin 的会话 Cookie 是 session cookie（浏览器关闭即失效），
 * 持久化 profile 救不了——必须用 Playwright storageState 显式保存/恢复
 * （登录后存 creator-state.json，巡检时注入）。
 *
 * 评论数据从 creator.douyin.com 的 /comment/list/、/comment/reply/ XHR 响应里拿（不解析 DOM）。
 * 输出：单行 JSON 到 stdout。错误也输出 JSON {ok:false,error}，退出码 1。
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const CREATOR = 'https://creator.douyin.com'

const args = process.argv.slice(2)
const command = args[0]
const flag = (name) => {
  const i = args.indexOf('--' + name)
  return i >= 0 ? args[i + 1] : undefined
}

function emit(obj, code = 0) {
  console.log(JSON.stringify(obj))
  process.exit(code)
}

// ---------- 楼层提取（移植 extract/collect） ----------
function validId(v) { return typeof v === 'string' && /^[1-9][0-9]{0,18}$/.test(v) && Number(v) <= 2 ** 63 - 1 }

function targetOf(c) {
  for (const k of ['reply_to_reply_id', 'reply_id']) {
    const v = String(c[k] || '')
    if (validId(v)) return v
  }
  return ''
}

function extract(comment, work) {
  const user = comment.user || comment.user_info || {}
  const uid = user.uid ?? user.id ?? user.user_id ?? comment.user_id
  const cid = String(comment.cid ?? comment.comment_id ?? comment.id ?? '')
  // 新版 comment_id 是 base64 加密串；接受 base64(URL-safe) 或纯数字
  const validCid = validId(cid) || /^@?[A-Za-z0-9+/=_-]{16,200}$/.test(cid)
  if (!validCid || !uid) return null
  const aweme = String(comment.aweme_id ?? '')
  if (aweme && aweme !== work) return null
  const text = comment.text ?? comment.content ?? ''
  const parentRaw = String(comment.reply_to_reply_id ?? comment.reply_id ?? comment.parent_comment_id ?? '')
  return {
    id: cid,
    parent: parentRaw && parentRaw !== cid ? parentRaw : '',
    user: String(uid),
    name: String(user.nickname ?? user.screen_name ?? user.name ?? '').slice(0, 80),
    text: String(text ?? '').slice(0, 1000),
    count: Number(comment.reply_comment_total ?? comment.reply_count ?? 0),
    work,
    root: String(comment.reply_id ?? comment.root_comment_id ?? cid),
  }
}

/** 采集器：挂在一个 page 上，收 XHR（评论 + 账号身份） */
function makeCollector(page, work) {
  const state = { rows: new Map(), owner: '', nickname: '', read: false, more: false }
  page.on('response', async (response) => {
    try {
      const u = new URL(response.url())
      if (u.hostname !== 'creator.douyin.com') return
      if (u.pathname === '/web/api/media/user/info/') {
        const user = (await response.json()).user
        if (user?.uid) { state.owner = String(user.uid); state.nickname = String(user.nickname || '') }
        return
      }
      if (!u.pathname.includes('/comment/')) return
      const doc = await response.json()
      const isReply = u.pathname.includes('reply')
      // 新版字段：comment_info_list；兼容旧版 comments
      const list = Array.isArray(doc.comment_info_list) ? doc.comment_info_list
        : Array.isArray(doc.comments) ? doc.comments : []
      if (!list.length && !isReply) {
        // 空评论页也要标记读完成，避免等 18 秒超时
        if (doc.status_code === 0 || doc.status_code === undefined) { state.read = true; state.owner = state.owner || '' }
        return
      }
      const collect = (c) => {
        const row = extract(c, work)
        if (row) {
          state.rows.set(row.id, row)
          for (const child of (c.reply_comment || c.reply_list || c.sub_comments || [])) collect(child)
        }
      }
      for (const c of list) collect(c)
      if (!isReply) {
        state.read = true
        state.more = Boolean(doc.has_more ?? doc.hasNext)
        if (doc.total_count !== undefined && list.length >= doc.total_count) state.more = false
      }
    } catch { /* 非 JSON 或结构变化，忽略 */ }
  })
  return state
}

/** 在页面里主动查登录态（SPA 登录后不一定重新请求，被动监听会漏） */
async function probeLogin(page) {
  try {
    const info = await page.evaluate(async () => {
      const r = await fetch('/web/api/media/user/info/', { headers: { Accept: 'application/json' } })
      return r.json()
    })
    if (info?.user?.uid) return { owner: String(info.user.uid), nickname: String(info.user.nickname || '') }
    return null
  } catch { return null }
}

// ---------- login：有头窗口，本人登录，storageState 落盘 ----------
async function cmdLogin() {
  const ctx = await chromium.launch({ channel: 'msedge', headless: false })
  const context = await ctx.newContext({
    storageState: existsSync(STATE_FILE) ? STATE_FILE : undefined,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  })
  const page = await context.newPage()
  let owner = ''
  let nickname = ''
  page.on('response', (response) => {
    try {
      const u = new URL(response.url())
      if (u.hostname === 'creator.douyin.com' && u.pathname === '/web/api/media/user/info/') {
        const user = response.json().user
        if (user?.uid) { owner = String(user.uid); nickname = String(user.nickname || '') }
      }
    } catch { /* 非 JSON 忽略 */ }
  })
  await page.goto(CREATOR + '/creator-micro/home', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  console.error('请在打开的 Edge 窗口中登录创作者中心（最多等 8 分钟）…')
  const deadline = Date.now() + 480000
  let probes = 0
  while (Date.now() < deadline && !owner) {
    probes++
    const probed = await probeLogin(page)
    if (probed) { owner = probed.owner; nickname = probed.nickname }
    if (!owner && probes % 3 === 0 && !page.url().includes('creator-micro')) {
      await page.goto(CREATOR + '/creator-micro/home', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
    }
    await page.waitForTimeout(5000)
  }
  if (owner) {
    // 关键：storageState 落盘（含 session cookie），巡检时注入
    await context.storageState({ path: STATE_FILE })
  }
  await ctx.close()
  emit({ ok: true, logged: Boolean(owner), owner, nickname })
}

// ---------- patrol：headless + storageState 注入 ----------
async function cmdPatrol() {
  const works = (flag('works') || '').split(',').map(s => s.trim()).filter(validId)
  if (!works.length) emit({ ok: false, error: '未提供有效作品 id（--works id1,id2）；若未登录请先跑 login' }, 1)
  if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录（没有 creator-state.json），请先跑 login' }, 1)
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const context = await browser.newContext({
    storageState: STATE_FILE,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  })
  const out = { ok: true, works: [], errors: [] }
  try {
    for (const work of works) {
      const page = await context.newPage()
      const state = makeCollector(page, work)
      try {
        await page.goto(CREATOR + '/creator-micro/work-management/work-detail/' + work, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await page.getByRole('tab', { name: '评论管理' }).click({ timeout: 20000 })
        const end = Date.now() + 18000
        while (!(state.read && state.owner) && Date.now() < end) await page.waitForTimeout(200)
        if (!state.owner || !state.read) throw new Error('创作者中心未返回账号或评论（会话可能已过期，请重跑 login）')
        for (let i = 0; i < 100; i++) {
          const expand = page.getByText(/^(展开|查看|更多|加载更多).*回复|^展开更多$/).filter({ visible: true })
          if (await expand.count()) await expand.first().click({ timeout: 3500 }).catch(() => {})
          else if (state.more) {
            const btns = page.getByRole('button', { name: '回复', exact: true })
            await btns.last.scrollIntoViewIfNeeded().catch(() => {})
            await page.mouse.wheel(0, 1200)
          } else break
          await page.waitForTimeout(550)
        }
        out.works.push({ work, owner: state.owner, nickname: state.nickname,  floors: [...state.rows.values()] })
      } catch (e) {
        out.errors.push({ work, error: String(e?.message ?? e).split('Call log:')[0].slice(0, 180) })
      } finally {
        await page.close().catch(() => {})
      }
    }
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }
  if (!out.works.length && out.errors.length) emit(out, 1)
  emit(out)
}

// ---------- 入口 ----------
if (command === 'login') await cmdLogin()
else if (command === 'patrol') await cmdPatrol()
else emit({ ok: false, error: '用法：node helper.mjs login | patrol --works id1,id2' }, 1)
