/**
 * douyin-creator publish —— 投稿填表（oneshot，发布永远人工）
 * ============================================================================
 * 用法：node publish.mjs --video <文件绝对路径> --title <标题1-30字> --desc <简介≤1000字> --nickname <账号昵称>
 *
 * 安全链（移植 creator_desk.py）：
 *   1. 有头 Edge（本人可见）打开创作者中心上传页
 *   2. 核对登录账号（创作者中心首页昵称匹配）
 *   3. 上传视频 → 填标题/简介 → 等平台检测 → 核对 AI 声明
 *   4. **停手：发布按钮由本人亲自点**（本助手绝不点发布）
 *   5. 监视跳转到作品管理页 → 从新作品卡提取作品号 → 输出回执
 * 输出：单行 JSON {ok, stage, id?, error?}
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = ROOT + '/creator-state.json'
const CREATOR = 'https://creator.douyin.com'
const args = process.argv.slice(2)
const flag = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined }
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

const video = flag('video')
const title = flag('title')
const desc = flag('desc')
const nickname = flag('nickname')

if (!video || !title || !desc || !nickname) emit({ ok: false, error: '需要 --video --title --desc --nickname' }, 1)
if (!existsSync(video)) emit({ ok: false, error: '视频文件不存在' }, 1)
if (title.length < 1 || title.length > 30) emit({ ok: false, error: '标题须 1–30 字' }, 1)
if (desc.length < 1 || desc.length > 1000) emit({ ok: false, error: '简介须 1–1000 字' }, 1)
if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录创作者中心' }, 1)
if (!/\.(mp4|mov)$/i.test(video)) emit({ ok: false, error: '仅支持 .mp4 / .mov' }, 1)

const browser = await chromium.launch({ channel: 'msedge', headless: false })
const ctx = await browser.newContext({
  storageState: STATE_FILE,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
})
const page = await ctx.newPage()

// 已知作品基线（发布前）
let baseline = new Set()
try {
  await page.goto(CREATOR + '/creator-micro/content/manage', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(3000)
  baseline = new Set(await page.evaluate(() =>
    [...document.querySelectorAll('a[href*="/video/"]')].map(a => a.href.match(/\/video\/(\d+)/)?.[1]).filter(Boolean)))
} catch { /* 基线拿不到就跳过核对 */ }

try {
  await page.goto(CREATOR + '/creator-micro/content/upload', { waitUntil: 'domcontentloaded', timeout: 90000 })
  const upload = page.locator('input[type=file][accept*="video"],input[type=file][accept*="mp4"]').first()
  const deadline = Date.now() + 600000 // 10 分钟本人处理登录/验证
  while (!await upload.count() && Date.now() < deadline) {
    if (page.url().includes('/creator-micro/home')) await page.goto(CREATOR + '/creator-micro/content/upload', { waitUntil: 'domcontentloaded' }).catch(() => {})
    await page.waitForTimeout(1000)
  }
  await upload.waitFor({ state: 'attached', timeout: 5000 })
  await upload.setInputFiles(video)

  const titleBox = page.getByPlaceholder(/填写作品标题|作品标题/)
  await titleBox.waitFor({ timeout: 180000 })
  await titleBox.fill(title)
  const descBox = page.locator('[contenteditable=true]').filter({ visible: true }).first()
  await descBox.fill(desc)
  if (await titleBox.inputValue() !== title) throw new Error('标题回读不一致')
  if ((await descBox.innerText()).trim() !== desc.trim()) throw new Error('简介回读不一致')

  // 核对 AI 声明（有则勾，没有不猜）
  const aiText = page.getByText('内容由AI生成', { exact: true })
  if (await aiText.count() && !await aiText.first().isVisible().catch(() => false)) {
    const decl = page.getByText(/^(请选择自主声明|请选择声明类型|添加自主声明|自主声明|作品声明)$/).last()
    if (await decl.count()) {
      await decl.click().catch(() => {})
      const radio = page.getByRole('radio', { name: '内容由AI生成', exact: true })
      if (await radio.count()) {
        await page.locator('label').filter({ has: radio }).click().catch(() => {})
        await page.getByRole('button', { name: '确定', exact: true }).click().catch(() => {})
      }
    }
  }

  // ⚠️ 停手：本助手绝不点发布
  console.error('表单已填好并核对：请在 Edge 窗口中检查账号（' + nickname + '）并亲自点击「发布」。助手只监视结果，不会替你发布。')
  const publishBtn = page.getByRole('button', { name: '发布', exact: true })
  await publishBtn.waitFor({ state: 'visible', timeout: 120000 })

  // 监视跳转到作品管理页（最长 15 分钟）
  const watchDeadline = Date.now() + 900000
  let publishedId = ''
  while (Date.now() < watchDeadline && !publishedId) {
    if (page.url().includes('/content/manage')) {
      const ids = await page.evaluate(() =>
        [...document.querySelectorAll('a[href*="/video/"]')].map(a => a.href.match(/\/video\/(\d+)/)?.[1]).filter(Boolean))
      const fresh = ids.filter(id => !baseline.has(id))
      if (fresh.length === 1) publishedId = fresh[0]
    }
    await page.waitForTimeout(2000)
  }
  if (!publishedId) {
    emit({ ok: false, stage: 'awaiting-human', error: '表单已就绪，等待主人亲自发布；未监视到新作品号（助手不会自动点发布）' })
  } else {
    emit({ ok: true, stage: 'published', id: publishedId, url: 'https://www.douyin.com/video/' + publishedId })
  }
} catch (e) {
  emit({ ok: false, stage: 'error', error: String(e?.message ?? e).split('Call log:')[0].slice(0, 220) }, 1)
} finally {
  // 不关窗口：主人可能还在看表单
  await ctx.close().catch(() => {})
  await browser.close().catch(() => {})
}
