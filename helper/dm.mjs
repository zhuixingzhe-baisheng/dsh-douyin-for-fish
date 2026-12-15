/**
 * douyin-creator dm —— 私信/群聊桥接助手（oneshot，跑完即退）
 * ============================================================================
 * 用法：
 *   node dm.mjs poll                     # 读消息页新消息 → 逐条 POST /say → stdout JSON
 *   node dm.mjs send --to <uid|session> --text <正文>  # 在消息页发送 → 回执
 *
 * 全脑统一：poll 把消息按《桥接契约》投递给 fish 的本机端口（bridge.port），
 * 她在自己会话里思考，通过 send 工具把正文发回来——引擎/助手不生成任何回复。
 * 会话持久化：storageState（creator-state.json）。
 * 只处理文本消息；语音/文件/名片等附件只标类型，不冒充读过内容。
 * ============================================================================
 */
import { chromium } from 'playwright-core'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const SEEN_FILE = join(ROOT, 'dm-seen.json')
const BRIDGE_CONFIG = join(ROOT, 'bridge-config.json')
const BRIDGE_DEFAULTS = {
  debounceMs: 3000,      // 同会话防抖窗口（毫秒）
  maxMessages: 12,       // 每个会话读最近几条消息
  maxTextChars: 6000,    // 投递给 fish 的素材字数上限
  fishPort: 9876,        // fish 本机桥接端口
  readerTimeoutMs: 300000, // 单会话读取超时
  // 绕开工具面：/say 的响应里直接带 herReply，脚本解析后发回同一会话。
  // fish 思考一轮实测 47 秒，原 15 秒超时必然超时——这里必须给足。
  sayTimeoutMs: 300000,    // 等 fish 回话的超时
  maxReplyChars: 2000,     // 单条回复最大字数（超长截断，避免刷屏）
  // 不要把她的思考过程发出去：只发她真正说出口的正文（type=utterance 且非工具/思考标记）。
  // /say 响应里的 herReply 会把 growth_commit 判断、工具调用回执、内心追问一并拼进来；
  // 直接原文发回群里，就会像截图里那样把"又是一行带时间戳的记录——…"这类自言自语甩给对方。
  replyOnlySpoken: true,
  replySpokenMaxChars: 1000, // 分条里单段正文上限（超长段落多半是思考，不发）
  maxPerPoll: 3,           // 一轮最多处理几条（每条约 50 秒，防止定时任务超时）
  // 看图：新分享视频抽 9 帧拼一张九宫格，和文字合并到同一次 /say（一个视频=1次图片调用）
  feedVideo: true,         // 是否把新分享视频喂给鱼看图（false 则只投文字）
  maxVideosPerPoll: 1,     // 一轮最多喂几个视频（拼图约 40 秒 + 思考约 47 秒）
}
function loadBridgeConfig() {
  try { return { ...BRIDGE_DEFAULTS, ...JSON.parse(readFileSync(BRIDGE_CONFIG, 'utf8')) } } catch { return { ...BRIDGE_DEFAULTS } }
}
const BCFG = loadBridgeConfig()
const FISH_PORT = Number(BCFG.fishPort) || 9876
// 陪伴者自己的抖音号——只用于识别「她自己发的」以便跳过；在 bridge-config.json 里配 companionDyUid。
// 她没有主人；来找她的人一律按「别人」处理（guest:true）。
const COMPANION_DY_UID = String(BCFG.companionDyUid || '')
// 许可名单：复用引擎 chat-policy.json（主人已在设置页核对过稳定会话身份）
const CHAT_POLICY = process.env.DSH_CHAT_POLICY || ''

function loadAllowlist() {
  // 优先：GUI 勾选结果（用户友好的许可名单）
  try {
    const g = JSON.parse(readFileSync(join(ROOT, 'dm-allowlist.json'), 'utf8'))
    if (Array.isArray(g.names)) return { names: new Set(g.names.map(String).filter(Boolean)), groupMentionNames: [] }
  } catch { /* 没有 GUI 配置，退回引擎配置 */ }
  try {
    const j = JSON.parse(readFileSync(CHAT_POLICY, 'utf8'))
    return {
      names: new Set((j.allowlist || []).map(x => String(x.name || '').trim()).filter(Boolean)),
      groupMentionNames: (j.groupMentionNames || []).map(String),
    }
  } catch { return { names: new Set(), groupMentionNames: [] } }
}
const HOME_URL = 'https://www.douyin.com/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'

const args = process.argv.slice(2)
const command = args[0]
const flag = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined }
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
function cliRun(bin, args, timeoutMs = 180000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      try { resolve(JSON.parse(stdout)) } catch { resolve({ error: { message: err?.message?.slice(0, 100) || 'parse error' } }) }
    })
  })
}

function loadSeen() { try { return JSON.parse(readFileSync(SEEN_FILE, 'utf8').replace(/^\uFEFF/, '')) } catch { return {} } }
function saveSeen(s) { writeFileSync(SEEN_FILE, JSON.stringify(s, null, 2)) }

/**
 * 从 /say 的响应里挑出「她真正说出口的正文」，绝不把思考过程发出去。
 * herReply 里混着三类东西：
 *   1. growth_commit 写进事件流的判断（type 里带 growth/belief/decision 等）
 *   2. 工具调用回执（"use:douyin_send_dm …fail"、"ok 已记下"）
 *   3. 她这一轮在会话里说的正文（utterance / assistant 的 spoken 段）——只有这个该发给对方。
 * 响应里的 said[] 每条形如 {type,text,uncommitted,verdict,scene}，这里只留 utterance 类、且
 * 不像工具回执/内心追问的段落。没有可发正文时返回空串（宁可不发，也不甩思考出去）。
 */
function pickSpokenReply(j) {
  const cap = Number(BCFG.replySpokenMaxChars) || 1000
  const clean = (s) => String(s ?? '')
    .replace(/^\s*(m[0-9a-f]{3,8}\s+)?/i, '')   // 去掉消息号前缀
    .replace(/^use:[^\s]+\s*/i, '')             // 去掉工具调用标记
    .trim()
  const isNoise = (t) => {
    if (!t) return true
    if (t.length > cap) return true             // 超长段落多半是思考，不是回话
    if (/^(use:|seen:|sched:|核对过了|没有新话|我记下|这一轮|这毛病|我第一反应|我留意到|我在名字上栽过|我刚才把|我不认它|我不往深里想)/.test(t)) return true
    if (/已记下|工具面|发不出去|回私聊的工具|不替.*表态|这不是给我的|不是写给我的/.test(t) && t.length > 120) return true
    // 元分析：她在「分析这条消息本身」（时间戳/格式/日期 + 像不像冲我说的），
    // 而不是在回应对方——这类正是截图里被误发出去的"思考过程"。
    const meta = /(时间戳|记录|这格式|格式我在|那次见过|11\/30|不像冲我|不是写给我|不像对我|我没藏着|哪个鬼堆|字面出现|当.*顿悟|当成.*信号)/.test(t)
    const analyzing = /(不像|不是|并非).{0,8}(冲我|写给我|对我|给我的)|(我没藏着|我不在哪个|我不往深里)/.test(t)
    if (meta && analyzing) return true
    return false
  }
  const said = Array.isArray(j?.said) ? j.said : []
  const spoken = []
  for (const s of said) {
    const type = String(s?.type || '').toLowerCase()
    // 只认她"说出口"的：utterance / assistant / message / spoken；明确排除工具与成长判断。
    if (!/(utterance|assistant|message|spoken)/.test(type)) continue
    if (/(tool|growth|belief|decision|memory|meta)/.test(type)) continue
    const t = clean(s.text)
    if (isNoise(t)) continue
    spoken.push(t)
  }
  // said 里没有可用正文时，退回 herReply（兼容老宿主），但同样按空行切段、过滤思考。
  if (!spoken.length && typeof j?.herReply === 'string') {
    for (const piece of j.herReply.split(/\n{2,}/)) {
      const t = clean(piece)
      if (!isNoise(t)) spoken.push(t)
    }
  }
  // 去重（同一句在事件流与 spoken 里可能各出现一次）
  const uniq = []
  for (const t of spoken) if (!uniq.some(u => u === t || u.includes(t) || t.includes(u))) uniq.push(t)
  const last = uniq.slice(-1).join('') // 一轮只发最后一段真正说出口的话
  // 【修复 2026-12-13 09:08】她明确说"不回/不接/不再答"并以此收尾时，整段都不发。
  // 之前这段"…削来削去没有一句是你自己的。不回。"被当成正文发出去了——她的结论
  // 就是"不回这条"，把这句表态本身发出去等于违背她的决定。宁可这一轮沉默。
  // "不回/不接/不再答"类表态，出现在句末（可带"了/吧/啊"语气词和标点）即拦。
  // 注意"…没有一句是你自己的。不回。"——"不回"是独立收尾句，前面可能还有长篇铺垫。
  const REFUSE_END = /(不回|不回答|不再回|不接|不再答|不重复答|不再解释|不再多说|不想答|懒得答|说完了|念着玩吧|你自个儿念|你自己念|用不着回|重播一遍)[了吧啦啊么嘛。！!?？!]*(也有|就是|是我)?[。！!?？!]*\s*$/
  if (REFUSE_END.test(last)) return ''
  // 再兜底：句中出现"我不(再)回/答/接/重复…"且不是"我不是不回，只是…"这种转折，也当拒绝。
  const REFUSE_ANY = /(我不(再)?(回|答|接|解释|多说|重复)|我说了不(回|答|接)|不回(你|这|这条|了)|不再(回|答|接|重播)了?)/
  if (REFUSE_ANY.test(last) && !/不是不回|不是不答|不回不是|并非不回/.test(last)) return ''
  return last
}
/** 稳定 channel 名（契约：不带时间戳） */
function channelOf(target, scene) { return (scene === 'group' ? 'douyin:group:' : 'douyin:dm:') + String(target).slice(0, 100) }

async function newContext(browser) {
  return browser.newContext({ storageState: STATE_FILE, userAgent: UA })
}

// ---------- poll：读消息页 → POST /say ----------
async function cmdPoll() {
  if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录，请先跑 login' }, 1)
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  const out = { ok: true, delivered: [], skipped: 0, errors: [] }
  const seen = loadSeen()
  // 收与发分开：循环里只读消息+问 fish，把所有回复攒在这里；
  // 等 poll 浏览器关闭、读会话的独立浏览器也都退出后，再用全新浏览器逐条发送。
  // （中途每个 dm-read-conversation.mjs 都开同 cookie 的独立浏览器，会把本页 IM 顶下线，
  //   所以绝不能在循环里复用 page 发送。）
  const pendingSends = []
  try {
    await page.goto(HOME_URL, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForTimeout(4000)
    // IM 入口 2026-12-13 变了：旧的 [data-e2e=im-entry] 已不存在，改成顶部导航"消息"
    // （hover + force click）。打不开就别投——否则会退回无方向信息的卡片预览，喂她自己的话。
    const imOpen = await openImPanel(page)
    if (!imOpen) throw new Error('消息弹层打不开（IM 入口可能又变了）')
    await page.waitForTimeout(2000)

    // 抓会话列表：每个会话的标题、最近一句、未读数（DOM 启发式，坏则不投递）
    const convos = await page.evaluate(() => {
      const out = []
      // 常见的会话卡片：带 role=listitem 或含未读红点的元素
      for (const el of document.querySelectorAll('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')) {
        const text = (el.innerText || '').trim().replace(/\n+/g, ' | ').slice(0, 200)
        if (!text) continue
        const title = (el.querySelector('[class*="name"], [class*="title"]')?.innerText || '').trim().slice(0, 60)
        // 卡片文本首行就是昵称（后面跟时间、正文），用它做稳定的显示名
        const firstLine = text.split('|')[0].trim().slice(0, 60)
        out.push({ text, title: title || firstLine })
      }
      return out.slice(0, 20)
    })

    // 只对"有未读标记"的会话投递（保守：宁可漏不可错投）
    const policy = loadAllowlist()
    if (!policy.names.size) emit({ ok: true, delivered: [], skipped: convos.length, note: '许可名单为空——请先在引擎设置页勾选允许回复的人/群' })
    let handled = 0
    let videosFed = 0
    const maxPerPoll = Number(BCFG.maxPerPoll) || 3
    for (const c of convos) {
      if (handled >= maxPerPoll) break
      const key = c.title || c.text.slice(0, 40)
      if (!key) { out.skipped++; continue }
      const rawText = String(c.text || '')
      const display = [...policy.names].find(n => rawText.startsWith(n)) || ''
      if (!display) { out.skipped++; continue }
      // 【修复 2026-12-13】会话预览只用来把许可名单里的昵称对上，绝不再用它做"是否新消息"的门。
      // 预览=最后一条消息：她回复后预览就是她自己的话，旧逻辑 seen[key]===c.text / hitMine
      // 会把"对方刚发了新评论卡、但她恰好最后回复过"的会话也挡掉，reader 根本没机会读到
      // 对方真正分享的评论正文（如「谁能绷住」）——这正是"读不到卡片内容"的根因。
      // 真正的去重交给 reader 读到的真实对方消息签名（lastIncomingId / seen['sig:'+display]），
      // 方向过滤交给 reader 内部 isFromMe 与下方 isMine。宁可多调用一次 reader，不可错挡新消息。
      void key // 保留 key 供 reader 成功后写 seen，不再作为投递 gate
      if (!policy.names.has(display)) { (out.debug = out.debug || []).push({ display, title: c.title, names: [...policy.names].slice(0, 8) }); out.skipped++; continue }
      // 全脑统一：不靠启发式判断"未读"，把会话近况交给 fish 自己判断
      // 正文从会话卡里取最后一段（可能是发言者+内容）
      let body = rawText.slice(display.length).trim()
      for (let k = 0; k < 3; k++) body = body.replace(/^(?:今天|昨天|前天|周[一二三四五六日]|\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}|\d{1,2}\/\d{1,2})\s*/, '').trim()
      body = body.slice(0, 1000)
      if (!body) { out.skipped++; continue }
      // 点开许可会话读真实消息（分享卡片含标题/链接/封面）
      let richText = ''
      let readOk = false
      let newVideo = null // 本会话里还没喂给鱼的新分享视频（try 外也要用，故提升声明）
      try {
        const rr = await cliRun('node', [
          join(ROOT, 'dm-read-conversation.mjs'), '--name', display,
        ], Number(BCFG.readerTimeoutMs) || 300000)
        if (rr && !rr.error && rr.ok === true && Array.isArray(rr.messages)) {
          readOk = true
          // 只保留 incoming 消息（reader 已过滤 isFromMe），且带消息签名去重
          // 再兜底过滤「我自己发过的回复」——reader 的 isFromMe DOM 判断不可靠，
          // 会把我发的回复当 incoming 返回；命中就丢弃，防止 fish 看到自己的话复读。
          let mineMsgs = []
          try { mineMsgs = JSON.parse(seen['selfreplies:' + display] || '[]') } catch { mineMsgs = [] }
          if (seen['selfreply:' + display]) mineMsgs.push(String(seen['selfreply:' + display]))
          const isMine = (t) => {
            const tt = String(t).replace(/\s+/g, '')
            return mineMsgs.some(m => {
              const s = String(m).replace(/\s+/g, '').slice(0, 20)
              return s && (tt.includes(s) || s.includes(tt.slice(0, 20)))
            })
          }
          const parts = []
          for (const m of rr.messages.slice(-(Number(BCFG.maxMessages) || 12))) {
            if (m.kind === 'shared-comment') {
              // 评论分享卡：commentText 才是对方真正分享的话（2026-12-13 修复）。
              // 之前只认视频卡，评论卡变成空壳，鱼只回「一张没有话的卡片」。
              parts.push('[分享评论] ' + (m.text || '') +
                (m.author ? '（评论者：' + m.author + '）' : '') +
                (m.fromVideo ? '，来自视频《' + m.fromVideo + '》' : ''))
            } else if (m.kind === 'shared-work') {
              // title 抓取会混入页面残留的会话文字（不可靠），不再作为文案投给鱼；
              // 画面靠下面的九宫格图片，文字只保留作者+链接。
              parts.push('[分享视频] 作者：' + (m.author || '未知') +
                (m.url ? '，链接：' + m.url : ''))
            } else if (m.text && !isMine(m.text)) parts.push(m.text)
          }
          richText = parts.join('；').slice(0, Number(BCFG.maxTextChars) || 6000)
          // 看图：找出本会话里还没喂给鱼的新分享视频（按 modal_id 去重，取最新一条）。
          // 抽帧拼图放进下面的 /say，和文字合并到同一次思考（一个视频=1次图片模型调用）。
          if (BCFG.feedVideo !== false) {
            for (let vi = rr.messages.length - 1; vi >= 0; vi--) {
              const m = rr.messages[vi]
              if (m.kind === 'shared-work' && m.id && /^\d{10,25}$/.test(String(m.id)) && !seen['video:' + m.id]) {
                newVideo = { id: String(m.id), author: String(m.author || '') }
                break
              }
            }
          }
          // 防抖（借鉴 fish-bridge 10s/60s）：同一会话 10 秒内的新内容先攒着，
          // 等下一轮（约 60 秒）和后续消息一起投，减少她的轮次消耗。
          // 关键：按「对方最后一条消息的 id」去重——她回复后自己发的消息被 reader 过滤，
          // 对方没发新消息时 lastIncomingId 不变，绝不重复投递（即使整段文本因其它变化而不同）
          const incoming = rr.messages.filter(m => m.kind !== 'outgoing')
          const lastIncomingId = incoming.length ? String(incoming[incoming.length - 1].msgId || '') : ''
          const sig = lastIncomingId
            ? 'last:' + lastIncomingId
            : createHash('sha256').update(richText).digest('hex').slice(0, 24)
          if (seen['sig:' + display] === sig) {
            out.skipped++
            continue
          }
          const prevAt = Number(seen['at:' + display] || 0)
          const nowMs = Date.now()
          if (prevAt && nowMs - prevAt < (Number(BCFG.debounceMs) || 3000)) {
            // 攒着：只更新签名，不投递；下一轮到期一起投
            seen['at:' + display] = prevAt // 保留首次时间，让 60 秒窗口生效
            out.skipped++
            continue
          }
          seen['at:' + display] = nowMs
          seen['sig:' + display] = sig
        }
      } catch { /* 读取失败：下面直接跳过，绝不退回卡片预览 */ }
      // 【关键修复 2026-12-13】reader 失败时绝不投递。
      // 会话卡片的预览文本（c.text / body）没有「谁说的」方向信息：当她是最后发言者时，
      // 预览里正是她自己刚发的那句回复。旧逻辑 readOk=false 时退回 body 投给 fish，
      // 她就把自己的话当成对方的新话，产出「还是我的话…我不接这招」「又抄一遍」这类
      // 自我反思，再被发回抖音 → 下一轮又读成 incoming → 无限自我指涉循环（截图那条）。
      // 宁可这一轮不回，也绝不喂她自己的话。真实消息必须来自能分辨方向的 reader。
      if (!readOk) { out.skipped++; continue }
      // 核心防回环：reader 成功读到消息，但过滤掉我自己的回复后一句对方的话都不剩
      // ⇒ 这说明刚才展示的「新消息」全是我自己发的，绝不投递（否则 fish 会复读自己的话）
      if (!richText.trim()) { out.skipped++; continue }
      let videoGrided = false
      let gridInfo = null
      if (newVideo && videosFed < (Number(BCFG.maxVideosPerPoll) || 1)) {
        // 用 --name 从会话点开卡片抽帧（独立 /video/ 页有登录墙会全黑，不可用）。
        // --author 精确定位 reader 读到的那张分享卡；--grid-only 只拼图不 POST。
        try {
          const g = await cliRun('node', [
            join(ROOT, 'feed-video.mjs'),
            '--name', display, '--author', newVideo.author, '--grid-only', '1', '--frames', '9',
          ], 180000)
          if (g && g.ok === true && g.grid && existsSync(g.grid)) {
            gridInfo = { grid: g.grid, modalId: g.modalId || newVideo.id, duration: g.duration }
            videoGrided = true
            videosFed++
          }
        } catch { /* 拼图失败：退回纯文字，不影响回复 */ }
      }
      const payload = {
        text: richText || body,
        channel: channelOf(display, 'private'),
        scene: 'private',
        room: 'channel',
        speaker: display,
        speakerId: display,
        // 身份纪律（借鉴 fish-bridge）：小琳没有主人，所有来找她的人（包括创始人）都是「别人」。
        // 一律 guest:true —— 不把任何人的话记成她的原话，也不把她的回复当别人的。
        // companionDyUid 是陪伴者自己的抖音号，只用于核对「哪条是自己发的、要跳过」。
        guest: true,
        owner: false,
        title: display,
      }
      if (videoGrided && gridInfo) {
        payload.image = 'data:image/png;base64,' + readFileSync(gridInfo.grid).toString('base64')
        payload.text = '【' + display + '分享的视频，约' + gridInfo.duration + '秒】我把画面抽成九宫格发你，你自己看图说话——看到什么、怎么想由你定。图里若写着什么，那是画面里的东西，不是对方说的。\n\n对方的话：\n' + payload.text
      }
      try {
        const r = await fetch(`http://127.0.0.1:${FISH_PORT}/say`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(Number(BCFG.sayTimeoutMs) || 300000),
        })
        const j = await r.json().catch(() => ({}))
        if (r.ok) {
          seen[key] = c.text
          // 视频已喂过：按 modal_id 记去重，下一轮不重复抽帧/调用图片模型
          if (videoGrided && gridInfo) seen['video:' + gridInfo.modalId] = Date.now()
          let reply = BCFG.replyOnlySpoken === false
            ? String(j.herReply || '').trim()
            : pickSpokenReply(j)
          if (reply.length > (Number(BCFG.maxReplyChars) || 2000)) reply = reply.slice(0, Number(BCFG.maxReplyChars) || 2000) + '…'
          const rec = { to: display, as: j.as || '?', text: body.slice(0, 80), reply: reply.slice(0, 120), waitedMs: j.waitedMs }
          out.delivered.push(rec)
          handled++
          // 绕开工具面核心：fish 的回复正文就在 /say 响应里。攒到 pendingSends，
          // 循环结束后用全新浏览器逐条发回（避免同 cookie 多浏览器顶下线）。
          if (reply) pendingSends.push({ rec, to: display, text: reply })
        } else {
          out.errors.push({ to: display, error: `fish /say ${r.status}` })
        }
      } catch (e) {
        out.errors.push({ to: key, error: (e?.message || String(e)).slice(0, 120) })
      }
    }
    saveSeen(seen)
  } catch (e) {
    out.errors.push({ error: (e?.message ?? e).slice(0, 180) })
  } finally {
    await ctx.close().catch(() => {})
    await browser.close().catch(() => {})
  }
  // 所有读会话的浏览器都已退出，现在用全新浏览器逐条发送回复
  for (const p of pendingSends) {
    try {
      const br = await chromium.launch({ channel: 'msedge', headless: true })
      try {
        const { page: sendPage } = await openImPage(br)
        p.rec.sent = await sendInPage(sendPage, p.to, p.text)
      } finally { await br.close().catch(() => {}) }
    } catch (e) {
      p.rec.sendError = (e?.message || String(e)).slice(0, 150)
    }
    // 记录我自己发出的回复：下一轮若被 reader 误判成对方消息，据此跳过（防自我回环）
    // 用数组保留最近 8 条（会话卡片一次只显示最后几句，单记一条挡不住滚动出来的旧回复）
    if (p.rec.sent?.ok && p.text) {
      const k = 'selfreplies:' + p.to
      let arr = []
      try { arr = JSON.parse(seen[k] || '[]') } catch { arr = [] }
      arr.push(p.text.slice(0, 120))
      seen[k] = JSON.stringify(arr.slice(-8))
    }
  }
  saveSeen(seen)
  emit(out)
}

// ---------- 发送正文到会话（send 与 poll 自动回复共用） ----------
// 接收一个已打开的 page（消息页弹层已展开），点开目标会话、填入正文、点发送、回执。
async function sendInPage(page, to, text) {
  let receipt = null
  const onResp = async (r) => {
    try {
      const u = new URL(r.url())
      if (u.hostname !== 'www.douyin.com' || r.request().method() !== 'POST') return
      if (!u.pathname.includes('message') && !u.pathname.includes('im')) return
      const j = await r.json()
      if (j.status_code === 0 || j.success === true) receipt = { path: u.pathname, ok: true }
    } catch { /* 非 JSON */ }
  }
  page.on('response', onResp)
  try {
    // 点开目标会话：用会话列表索引精确定位（不用 getByText 模糊匹配）。
    // 弹层可能在 openImPage 之后又被关掉，这里再确保一次；点击用 force 避免被浮层遮挡。
    const rows = page.locator('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')
    await openImPanel(page)
    await rows.first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => {})
    if (await rows.count() === 0) throw new Error('会话列表未加载')
    const shortName = String(to).slice(0, 3)
    const idx = await rows.evaluateAll((els, n) => els.findIndex(e => (e.innerText || '').trim().startsWith(n)), shortName)
    if (idx < 0) {
      // 短名对不上时再试全名
      const idx2 = await rows.evaluateAll((els, n) => els.findIndex(e => (e.innerText || '').trim().startsWith(n)), String(to))
      if (idx2 >= 0) { await rows.nth(idx2).click({ force: true, timeout: 10000 }); await page.waitForTimeout(2500) }
      else throw new Error('找不到会话：' + to + '（请确认许可名单里的显示名）')
    } else {
      await rows.nth(idx).click({ force: true, timeout: 10000 })
      await page.waitForTimeout(2500)
    }
    // 输入框：抖音消息页的 contenteditable（placeholder="发送消息"）
    const editor = page.locator('[data-e2e="msg-input"] [contenteditable=true]').first()
    await editor.waitFor({ timeout: 10000 })
    const ph = await editor.getAttribute('data-placeholder') || ''
    if (ph && ph !== '发送消息') throw new Error('输入框指向不对：' + ph.slice(0, 60))
    await editor.fill(text)
    await page.waitForTimeout(600)
    // 回读：确保草稿文字正确（contenteditable 会规范化换行，去空白后比对）
    const draft = (await editor.innerText()).replace(/\s+/g, '')
    const want = text.replace(/\s+/g, '').slice(0, 16)
    if (!want || !draft.includes(want)) throw new Error('草稿回读不一致，未发送')
    // 发送按钮是 SVG（不是 button）：class e2e-send-msg-btn
    const sendBtn = page.locator('.e2e-send-msg-btn, [class*="publishBtn"]').filter({ visible: true }).first()
    if (await sendBtn.count() !== 1) throw new Error('发送按钮不唯一')
    await sendBtn.click({ timeout: 5000 })
    await page.waitForTimeout(3000)
    const body = await page.evaluate(() => document.body.innerText)
    const confirmed = Boolean(receipt?.ok) || body.includes(text.slice(0, 30))
    return { ok: confirmed, state: confirmed ? 'confirmed' : 'unknown', error: confirmed ? '' : '发送结果不确定，不自动重发' }
  } finally {
    page.off('response', onResp)
  }
}

/**
 * 打开抖音消息弹层（会话列表）。2026-12-13 实测：入口从旧的 [data-e2e=im-entry]
 * 改成顶部导航的"消息"文字（class phl13lpd 的 p）。hover 有时能开，多数要 force click；
 * 两种都试，最多几轮，直到会话项出现。返回 true=会话列表可见。
 */
async function openImPanel(page) {
  const conv = page.locator('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')
  if (await conv.count()) return true
  let msg = page.locator('p.phl13lpd').filter({ hasText: '消息' }).first()
  if (!await msg.count()) msg = page.getByText('消息', { exact: true }).first()
  // 兜底：老入口还在的话也能用
  const entry = page.locator('[data-e2e="im-entry"]').first()
  for (let i = 0; i < 4; i++) {
    if (await conv.count()) return true
    if (await msg.count()) {
      await msg.hover({ timeout: 4000 }).catch(() => {})
      await page.waitForTimeout(1500)
      if (await conv.count()) return true
      await msg.click({ force: true, timeout: 4000 }).catch(() => {})
    } else if (await entry.count()) {
      await entry.click({ timeout: 6000 }).catch(() => {})
    }
    await page.waitForTimeout(3000)
  }
  return (await conv.count()) > 0
}

async function openImPage(browser) {
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  // 弹层打开不稳定（诊断实测常要重试到第 2 轮才成功）。反复 goto + force click，
  // 直到会话项真正出现，否则 sendInPage 会白等 40 秒然后报 conversation-item timeout。
  let ok = false
  for (let i = 0; i < 5 && !ok; i++) {
    await page.goto(HOME_URL, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForTimeout(3500)
    ok = await openImPanel(page)
    if (!ok) await page.waitForTimeout(2500)
  }
  return { ctx, page, ok }
}

// ---------- send：她在会话里拟好正文，助手发到消息页 ----------
async function cmdSend() {
  const to = flag('to')
  const text = flag('text')
  if (!to || !text) emit({ ok: false, error: '参数不全：需要 --to 与 --text' }, 1)
  if (!existsSync(STATE_FILE)) emit({ ok: false, error: '尚未登录，请先跑 login' }, 1)
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  try {
    const { page, ok } = await openImPage(browser)
    if (!ok) throw new Error('消息弹层打不开（重试 5 次仍无会话列表）')
    const r = await sendInPage(page, to, text)
    emit({ ...r, to })
  } catch (e) {
    emit({ ok: false, error: (e?.message ?? e).slice(0, 180) }, 1)
  } finally {
    await browser.close().catch(() => {})
  }
}

if (command === 'poll') await cmdPoll()
else if (command === 'send') await cmdSend()
else emit({ ok: false, error: '用法：node dm.mjs poll | send --to <名> --text <正文>' }, 1)
