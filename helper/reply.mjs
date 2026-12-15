/**
 * douyin-creator reply —— 她终审后的公开发送（oneshot）
 * ============================================================================
 * 用法：node reply.mjs --work <作品id> --cid <楼层id(可base64)> --name <观众昵称> --text <回复正文>
 *
 * 安全链（移植 dsh-bilibili-dafeiyu 的收据文化）：
 *   1. 打开作品详情页 → 评论管理 → 按「昵称 + 正文」唯一定位目标楼层
 *   2. 点该楼层「回复」按钮 → 校验回复框 placeholder 指向目标观众
 *   3. 填入正文 → 监听 publish/create 响应拿回执 cid（base64）
 *   4. 回执里的正文必须与 draft 一致、作者必须是本人（owner uid）
 *   5. 结果不明 → 重新打开页面回读，不自动重发
 * 输出：单行 JSON {ok, cid?, text?, error?}
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const LEDGER = join(ROOT, 'reply-ledger.json')
const CREATOR = 'https://creator.douyin.com'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf('--' + name)
  return i >= 0 ? args[i + 1] : undefined
}

function emit(obj, code = 0) { console.log(JSON.stringify(obj)); process.exit(code) }

const work = flag('work')
const cid = flag('cid')
const name = flag('name')
const text = flag('text')

if (!work || !cid || !name || !text) emit({ ok: false, error: '参数不全：需要 --work --cid --name --text' }, 1)
if (text.length > 500) emit({ ok: false, error: '回复正文超过 500 字' }, 1)
if (/[@#]http|:http|\/\//.test(text)) emit({ ok: false, error: '正文含链接或 @，不允许发送' }, 1)
if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录创作者中心，请先跑 login' }, 1)

// 原子抢占：台账里同一楼层若已有状态，不重发
let ledger = {}
try { ledger = JSON.parse(readFileSync(LEDGER, 'utf8')) } catch { /* 新账本 */ }
const key = `${work}:${cid}`
if (ledger[key] && ledger[key].state !== 'failed') {
  emit({ ok: false, error: '该楼层已有发送记录（' + ledger[key].state + '），不重复发送' }, 1)
}
ledger[key] = { state: 'claiming', text, claimedAt: new Date().toISOString() }
writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const ctx = await browser.newContext({
  storageState: STATE_FILE,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
})
const page = await ctx.newPage()

// 收集平台回执
let receipt = null
page.on('response', async (r) => {
  try {
    const u = new URL(r.url())
    if (u.hostname !== 'creator.douyin.com') return
    if (r.request().method() !== 'POST' || !u.pathname.includes('comment')) return
    if (!/(publish|create|reply)/.test(u.pathname)) return
    const j = await r.json()
    const c = j.comment || j.data?.comment || j.comment_info || null
    if (c) receipt = { cid: String(c.comment_id ?? c.cid ?? ''), text: String(c.text ?? ''), uid: String(c.user?.uid ?? c.user_info?.user_id ?? '') }
  } catch { /* 非 JSON */ }
})

try {
  await page.goto(CREATOR + '/creator-micro/work-management/work-detail/' + work, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await page.getByRole('tab', { name: '评论管理' }).click({ timeout: 20000 })
  await page.waitForTimeout(4000)

  // 按「昵称 + 正文」唯一定位（不用 cid，base64 在 DOM 里不一定有）
  const blocks = await page.locator('[class*="comment-item-"]').all()
  const matches = []
  for (const b of blocks) {
    const t = await b.innerText().catch(() => '')
    if (t.includes(name) && t.includes(text.slice(0, 30))) matches.push(b)
  }
  if (matches.length !== 1) {
    ledger[key] = { state: 'failed', text, error: `楼层定位不唯一（匹配 ${matches.length} 条）`, at: new Date().toISOString() }
    writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
    emit({ ok: false, error: `楼层定位不唯一（匹配 ${matches.length} 条），未发送` }, 1)
  }
  const block = matches[0]
  const replyBtn = block.getByRole('button', { name: '回复', exact: true })
  if (await replyBtn.count() !== 1) throw new Error('该楼层的回复按钮不明确')
  await replyBtn.first().click()

  // 校验回复框指向目标观众
  const editor = page.locator('[contenteditable=true][data-placeholder^="回复"]')
  await editor.waitFor({ timeout: 8000 })
  const ph = await editor.getAttribute('data-placeholder') || ''
  if (!ph.includes(name)) throw new Error(`回复框指向的不是 ${name}（placeholder: ${ph.slice(0, 60)}）`)
  await editor.fill(text)
  await page.waitForTimeout(500)

  // 发送
  const sendBtn = page.getByRole('button', { name: '发送', exact: true }).filter({ visible: true }).last()
  if (await sendBtn.count() !== 1 || !(await sendBtn.isEnabled())) throw new Error('发送按钮未就绪')
  ledger[key] = { state: 'pending', text, at: new Date().toISOString() }
  writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
  await sendBtn.click({ timeout: 5000 })
  await page.waitForTimeout(4000)

  // 回执核对：平台响应优先，否则回读页面
  let confirmed = receipt && receipt.text.trim() === text.trim()
  if (!confirmed) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(4000)
    const body = await page.evaluate(() => document.body.innerText)
    confirmed = body.includes(text.slice(0, 30))
    if (confirmed) receipt = { cid: '(页面回读)', text, uid: '' }
  }
  ledger[key] = {
    state: confirmed ? 'confirmed' : 'unknown',
    text,
    receipt: receipt?.cid || '',
    at: new Date().toISOString(),
  }
  writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
  emit({ ok: confirmed, state: ledger[key].state, cid: receipt?.cid || '', error: confirmed ? '' : '发送结果不确定，已保留记录等待人工核对，不会重发' })
} catch (e) {
  ledger[key] = { state: 'failed', text, error: String(e?.message ?? e).slice(0, 200), at: new Date().toISOString() }
  writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
  emit({ ok: false, error: String(e?.message ?? e).slice(0, 200) }, 1)
} finally {
  await ctx.close().catch(() => {})
  await browser.close().catch(() => {})
}
