/**
 * dm-read-conversation —— 点开会话，读真实消息（方案 B：分享卡片点开取标题/作者/链接）
 * ============================================================================
 * 用法：node dm-read-conversation.mjs --name <会话名> [--shots <目录>]
 * 输出：JSON { ok, name, messages: [{kind, text, author, title, url, cover}] }
 *
 * 分享卡片：点开 → URL modal_id 拿作品号 → 页面读 video-desc 文案 → 返回会话
 * 只读取已渲染的公开资料；封面图不代表完整观看，不含音轨。
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const args = process.argv.slice(2)
const flag = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined }
const name = flag('name')
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

if (!name) emit({ ok: false, error: '需要 --name' }, 1)
if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录' }, 1)
const shotsDir = flag('shots') || join(ROOT, 'shares')
mkdirSync(shotsDir, { recursive: true })

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const ctx = await browser.newContext({ storageState: STATE_FILE, userAgent: UA })
const page = await ctx.newPage()
const IM_URL = 'https://www.douyin.com/'

try {
  await page.goto(IM_URL, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await page.waitForTimeout(3500)
  // IM 入口 2026-12-13 变了：[data-e2e=im-entry] 已不存在，改成顶部"消息"（hover+force click）
  const rows = page.locator('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')
  if (!(await rows.count())) {
    let msg = page.locator('p.phl13lpd').filter({ hasText: '消息' }).first()
    if (!await msg.count()) msg = page.getByText('消息', { exact: true }).first()
    for (let i = 0; i < 4 && !(await rows.count()); i++) {
      if (await msg.count()) {
        await msg.hover({ timeout: 4000 }).catch(() => {})
        await page.waitForTimeout(1500)
        if (await rows.count()) break
        await msg.click({ force: true, timeout: 4000 }).catch(() => {})
      } else {
        await page.locator('[data-e2e="im-entry"]').first().click({ timeout: 6000 }).catch(() => {})
      }
      await page.waitForTimeout(3000)
    }
  }
  if (!(await rows.count())) emit({ ok: false, error: '消息弹层打不开（IM 入口可能又变了）' }, 1)
  await rows.first().waitFor({ state: 'attached', timeout: 10000 })
  const shortName = String(name).slice(0, 3)
  const idx = await rows.evaluateAll((els, sn) => els.findIndex(e => (e.innerText || '').trim().startsWith(sn)), shortName)
  if (idx < 0) emit({ ok: false, error: '会话未找到：' + name }, 1)
  const row = rows.nth(idx)
  await row.click()
  await page.waitForTimeout(5000)

  // 读取消息（文字 + 分享卡片）
  const messages = await page.evaluate(() => {
    const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim()
    // 内容哈希做 msgId：稳定、不受 DOM 重排影响（必须在浏览器上下文内定义）
    const msgId = (el, hint) => {
      const s = String(hint || '')
      let h = 2166136261
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
      return (h >>> 0).toString(36)
    }
    // 只遍历消息内容节点；外层容器不遍历（避免同一条消息被处理两次）
    const rows = [...document.querySelectorAll('[data-e2e="im-dialog"] [data-e2e="msg-item-content"]')]
    const out = []
    const seen = new Set()
    for (const r of rows) {
      // 方向：从内容节点向上找 isFromMe（标记在 MessageBoxContentcolumnBox / messageMessageBoxcontentBox 上）
      let fromMe = false
      for (let e = r; e && e !== document.body; e = e.parentElement) {
        const cls = typeof e.className === 'string' ? e.className : ''
        if (/isFromMe|is-from-me/i.test(cls) || e.getAttribute('data-direction') === 'outgoing' || e.getAttribute('data-is-self') === 'true' || e.getAttribute('data-is-from-me') === 'true') { fromMe = true; break }
      }
      if (fromMe) continue
      // 评论分享卡（2026-12-13）：正文在 [class*="commentText"]，这才是对方真正分享的话。
      // 旧版只认视频卡，评论卡被当成空壳跳过 → 鱼只看到「分享[评论]的卡片，没有你的话」。
      const commentCard = r.querySelector('[class*="MessageItemCommentSharecontainer"]')
      if (commentCard) {
        const commentText = clean(commentCard.querySelector('[class*="commentText"]')?.innerText || '')
        const who = clean(commentCard.querySelector('[class*="titleName"]')?.innerText || '')
        const fromVideo = clean(commentCard.querySelector('[class*="awemeTitle"]')?.innerText || '')
        const key = 'sc:' + commentText + ':' + who
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
          kind: 'shared-comment',
          text: commentText,
          author: who,
          fromVideo,
          msgId: msgId(r, 'sc:' + commentText + who),
        })
        continue
      }
      // 视频分享卡：作者名；文案靠下面逐个点开取 modal_id + video-desc
      const card = r.querySelector('[class*="MessageItemShareAwemecontainer"],[data-e2e="shared-video-card"]')
      if (card) {
        const author = clean(card.querySelector('[class*="authorName"]')?.innerText || '')
        const key = 'c:' + author
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ kind: 'shared-work', author, msgId: msgId(r, 'card:' + author) })
        continue
      }
      const txt = r.querySelector('[data-e2e="msg-item-content"],[data-e2e="message-text"],[class*="MessageItemTextcontainer"]')
      const text = clean(txt?.innerText || '')
      if (!text || seen.has('t:' + text)) continue
      seen.add('t:' + text)
      out.push({ kind: 'text', text: text.slice(0, 1000), msgId: msgId(r, 't:' + text) })
    }
    return out.slice(-25)
  })

  // 方案 B：逐个点开分享卡片，取 modal_id + 文案
  // 只取别人的分享卡片（isFromMe 是她自己发的）
  const cardLocators = page.locator('[data-e2e="im-dialog"] [class*="MessageItemShareAwemecontainer"]')
  const count = await cardLocators.count()
  const maxCards = Math.min(count, 3) // 只点开最近 3 张，避免累计超时
  const cardMeta = new Array(count).fill(null)
  for (let i = count - maxCards; i < count; i++) {
    const meta = { id: '', title: '', cover: '' }
    try {
      // 封面先截
      const shot = join(shotsDir, `share-${randomUUID().slice(0, 8)}.png`)
      await cardLocators.nth(i).screenshot({ path: shot, timeout: 5000 }).catch(() => {})
      if (existsSync(shot)) meta.cover = shot

      // 点开 → modal_id
      await cardLocators.nth(i).click({ timeout: 8000 })
      await page.waitForTimeout(3500)
      const u = new URL(page.url())
      const modal = u.searchParams.get('modal_id')
      if (modal && /^\d{10,25}$/.test(modal)) meta.id = modal
      if (meta.id) {
        // 读页面文案（visible desc）
        const desc = await page.evaluate(() => {
          const noise = /^(搜索|清屏|打开|分享|收藏|点赞|评论|关注|合集|举报|更多|返回)$/
          const sels = '[data-e2e="video-desc"],[class*="videoDesc"],[class*="desc"],[class*="Desc"],[class*="title"],h1'
          const texts = [...document.querySelectorAll(sels)]
            .map(e => String(e.innerText || '').replace(/\s+/g, ' ').trim())
            .filter(t => t.length > 5 && !noise.test(t))
          // 优先带话题标签(#)的文案，其次最长的（合集/标题类提示通常较短且无 #）
          texts.sort((a, b) => ((b.includes('#') ? 100 : 0) + b.length) - ((a.includes('#') ? 100 : 0) + a.length))
          return texts.length ? texts[0].slice(0, 300) : ''
        })
        meta.title = desc
      }
      // 返回会话
      await page.goto(IM_URL, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForTimeout(3000)
      await page.locator('[data-e2e="im-entry"]').first().click({ timeout: 8000 }).catch(() => {})
      await row.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
      await row.click().catch(() => {})
      await page.waitForTimeout(2000)
    } catch { /* 这张卡片跳过，保留已有 meta */ }
    cardMeta[i] = meta
  }

  // 把卡片元数据按顺序贴回 messages（shared-work 按出现顺序；未点开的留空）
  let ci = 0
  for (const m of messages) {
    if (m.kind !== 'shared-work') continue
    const meta = cardMeta[ci++]
    if (meta) {
      m.title = meta.title || ''
      m.url = meta.id ? 'https://www.douyin.com/video/' + meta.id : ''
      m.id = meta.id || ''
      m.cover = meta.cover || ''
    }
  }

  emit({
    ok: true,
    name,
    messages,
    note: '只返回对方发来的消息（已排除自己发出的）；分享卡片文案与作品号已点开读取，封面不代表完整观看，不含音轨',
  })
} catch (e) {
  emit({ ok: false, error: String(e?.message ?? e).split('Call log:')[0].slice(0, 200) }, 1)
} finally {
  await ctx.close().catch(() => {})
  await browser.close().catch(() => {})
}
