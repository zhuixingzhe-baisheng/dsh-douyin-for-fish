/**
 * setup-templates —— 首次运行：抓包生成纯 HTTP 轮询所需的 protobuf 模板
 * ============================================================================
 * 为什么需要：imapi-poll.mjs / imapi-conversations.mjs 是纯 HTTP 重放抖音 IM 接口，
 * 它们要"照着"一份真实请求模板（body 的 .hex + url/headers 的 .url）才能发出请求。
 * 这些模板含你自己的会话/签名，不能随仓库分发，必须由本脚本在你自己的账号下抓一次。
 *
 * 前置：先跑 `node qr-login.mjs scan` 生成 creator-state.json（登录态）。
 *
 * 用法：
 *   node setup-templates.mjs init       # 抓"读全部会话"模板 + user/info 模板 + 自动写 identity.json
 *   node setup-templates.mjs send <会话名> <测试文本>   # 抓"发送消息"模板（会真发一条消息！）
 *
 * 产物（都含你的账号信息，已被 .gitignore 排除）：
 *   imfull-get_message_by_init-req-N.hex / .url   —— 读全部会话（imapi-poll 的 readInit 用）
 *   imapi-capture.json                            —— user/info 请求（resolveNames 查昵称用）
 *   identity.json                                 —— { owner, nickname, ownerSecUid }
 *   imfull-SEND-send-req-N.hex / .url              —— 发送消息（buildSendBody 用）
 */
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const apiOf = (u) => String(u).split('?')[0].split('/').filter(Boolean).slice(-1)[0] || 'root'

if (!existsSync(STATE_FILE)) {
  console.error('缺少 creator-state.json，请先运行: node qr-login.mjs scan')
  process.exit(1)
}
const cmd = process.argv[2] || 'init'

async function openImAndConversations(page) {
  const rows = page.locator('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')
  let opened = false
  for (let i = 0; i < 8 && !opened; i++) {
    await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForTimeout(3500)
    await page.getByText('消息', { exact: true }).first().click({ force: true, timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(4500)
    opened = (await rows.count()) > 0
    console.log(`尝试 ${i + 1}：会话数=${await rows.count()}`)
  }
  if (!opened) throw new Error('IM 弹层未打开（可能需要先在浏览器里登录 www.douyin.com）')
  return rows
}

/** 保存一份请求模板：.hex=body 字节，.url=首行URL+后续headers JSON（与 imapi-poll 的 loadTemplate 格式一致） */
function saveReq(prefix, r, seq) {
  const pb = r.postDataBuffer?.()
  if (!pb || !pb.length) return false
  const stamp = seq + '-' + Date.now()
  writeFileSync(join(ROOT, `${prefix}-req-${stamp}.hex`), pb.toString('hex'))
  writeFileSync(join(ROOT, `${prefix}-req-${stamp}.url`), r.url() + '\n' + JSON.stringify(r.headers()))
  console.log('  [REQ]', prefix, pb.length, 'bytes')
  return true
}

async function cmdInit() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const ctx = await browser.newContext({ storageState: STATE_FILE, userAgent: UA })
  const page = await ctx.newPage()
  let ownerSecUid = '', nickname = '', owner = ''
  let userInfoReq = null
  let seq = 0

  // 请求事件：抓 get_message_by_init 的 body，和 user/info 请求（供昵称解析复用）
  page.on('request', (r) => {
    const u = String(r.url())
    if (u.includes('/im/user/info/')) {
      userInfoReq = { kind: 'req', url: u, method: r.method(), headers: r.headers(), postData: r.postData()?.slice(0, 4000) || '' }
    }
    const api = apiOf(u)
    // 只存读全量消息所需的模板；其它接口不必存
    if (api === 'get_message_by_init' || api === 'get_conversation_list' || api === 'get_user_message') {
      saveReq('imfull-' + api, r, seq++)
    }
  })
  // 响应事件：从 user/info 的 JSON 里拿 owner_sec_uid（用于方向判断）
  page.on('response', async (r) => {
    if (!String(r.url()).includes('/im/user/info/')) return
    try {
      const j = await r.json()
      if (j?.owner_sec_uid) ownerSecUid = j.owner_sec_uid
      const u = (j.data || [])[0]
      if (u?.nickname) nickname = u.nickname
      if (u?.uid) owner = u.uid
    } catch {}
  })

  try {
    const rows = await openImAndConversations(page)
    const n = Math.min(await rows.count(), 3)
    for (let i = 0; i < n; i++) {
      await rows.nth(i).click({ timeout: 10000 }).catch(() => {})
      await page.waitForTimeout(4000)
    }
    await page.waitForTimeout(2000)
  } catch (e) {
    console.error('ERR', e.message.slice(0, 200))
  } finally {
    await browser.close()
  }

  if (userInfoReq) {
    writeFileSync(join(ROOT, 'imapi-capture.json'), JSON.stringify([userInfoReq], null, 2))
    console.log('  [SAVE] imapi-capture.json（user/info 模板）')
  }
  // identity.json：ownerSecUid 用于判断"哪些消息是自己发的"。抓不到就留空（方向过滤失效，但不影响读取）。
  writeFileSync(join(ROOT, 'identity.json'), JSON.stringify({
    owner, nickname, ownerSecUid,
    note: 'ownerSecUid 用于区分自己/对方发的消息；留空则不过滤方向',
  }, null, 2))
  // 兜底：把 ownerSecUid 同步写进 imapi-names.json，identity.json 被误删时 imapi-poll 仍能读它判方向。
  if (ownerSecUid) {
    try {
      const nf = join(ROOT, 'imapi-names.json')
      let names = {}
      try { names = JSON.parse(readFileSync(nf, 'utf8').replace(/^\uFEFF/, '')) } catch {}
      names.__owner_sec_uid__ = ownerSecUid
      writeFileSync(nf, JSON.stringify(names, null, 2))
    } catch {}
  }
  const initCount = readdirSync(ROOT).filter(f => f.startsWith('imfull-get_message_by_init-req-') && f.endsWith('.hex')).length
  console.log(`完成。get_message_by_init 模板数=${initCount}，ownerSecUid=${ownerSecUid ? '已获取' : '未获取（方向过滤需手动补）'}`)
}

async function cmdSend(name, text) {
  if (!name || !text) {
    console.error('用法: node setup-templates.mjs send <会话名> <测试文本>')
    process.exit(1)
  }
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const ctx = await browser.newContext({ storageState: STATE_FILE, userAgent: UA })
  const page = await ctx.newPage()
  let seq = 0
  page.on('request', (r) => {
    if (!/imapi\.douyin\.com/.test(r.url())) return
    const api = apiOf(r.url())
    if (!/send|message|create|post/i.test(api)) return
    const pb = r.postDataBuffer?.()
    if (pb && pb.length) {
      writeFileSync(join(ROOT, `imfull-SEND-${api}-req-${seq}.hex`), pb.toString('hex'))
      writeFileSync(join(ROOT, `imfull-SEND-${api}-req-${seq}.url`), r.url() + '\n' + JSON.stringify(r.headers()))
      console.log('  [SEND CAPTURED]', api, pb.length, 'bytes')
      seq++
    }
  })
  try {
    const rows = await openImAndConversations(page)
    const idx = await rows.evaluateAll((els, n) => els.findIndex(e => (e.innerText || '').includes(n)), name)
    if (idx < 0) throw new Error('未找到会话：' + name)
    await rows.nth(idx).click({ timeout: 10000 })
    await page.waitForTimeout(3000)
    const editor = page.locator('[contenteditable="true"], textarea').last()
    await editor.click({ timeout: 10000 })
    await editor.fill(text).catch(async () => { await page.keyboard.insertText(text) })
    await page.waitForTimeout(800)
    const sendBtn = page.locator('[class*="publishBtn"], [class*="sendBtn"], .e2e-send-msg-btn')
    await sendBtn.last().click({ timeout: 10000 })
    await page.waitForTimeout(3000)
    console.log('完成。捕获发送请求数:', seq)
  } catch (e) {
    console.error('ERR', e.message.slice(0, 200))
  } finally {
    await browser.close()
  }
}

if (cmd === 'init') await cmdInit()
else if (cmd === 'send') await cmdSend(process.argv[3], process.argv[4])
else {
  console.error('未知命令:', cmd, '\n用法: setup-templates.mjs init | send <会话名> <测试文本>')
  process.exit(1)
}
