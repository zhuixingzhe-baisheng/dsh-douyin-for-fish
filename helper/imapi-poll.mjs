/**
 * imapi-poll —— 纯 HTTP 抖音私信轮询（彻底免浏览器）
 * ============================================================================
 * 读：replay get_message_by_init → 一次 HTTP 请求拿全部会话的消息
 * 方向：f14 = 发送者 sec_uid；自己 = identity.json 里的 ownerSecUid（setup 时自动生成）
 * 正文：f8 text JSON（普通文本 j.text；评论卡 j.refmsg_content.comment；作品分享卡 content_title）
 * 去重：msgId（f3），稳定，比文本哈希可靠
 * 发：replay /v1/message/send（patch convId + peerUid + text + UUID + stime）
 * 分享卡：正文用 content_title；按作品号拿直链 + ffmpeg 直读URL抽 9 帧拼九宫格喂鱼（视频零落盘）。
 *
 * 用法：
 *   node imapi-poll.mjs --dry-run     # 只读+打印识别到的对方新消息，不 /say 不发送
 *   node imapi-poll.mjs --baseline    # 把当前所有消息 msgId 标记为已见，不处理（首次建基线）
 *   node imapi-poll.mjs --baseline-before <毫秒时间戳>  # 只标记该时刻之前的，之后的保留待投
 *   node imapi-poll.mjs               # 正式：读→找新消息→POST /say→纯HTTP发回
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { decodeFields } from './pb-decode.mjs'
import { patch, replaceEqual } from './pb-editor.mjs'
import { loadConfig, onlineGate } from './config-gate.mjs'
import { buildPublishHeaders } from './sign-publish.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
const dec = new TextDecoder('utf-8')
// 方向判定兜底：identity.json 可能在某些清理/迁移中被误删。丢失时从外置的 imapi-names.json
// 读 __owner_sec_uid__ 键（setup 时写入）；两者都没有才留空。
// 否则 ownerSecUid 变空串→鱼自己发的消息全被当成「对方新消息」→发回鱼自己的会话（用户看不到发送）。
const OWNER_SEC = (() => {
  try {
    const v = String(JSON.parse(readFileSync(ROOT + '/identity.json', 'utf8')).ownerSecUid || '').trim()
    if (v) return v
  } catch {}
  try {
    const v = String(JSON.parse(readFileSync(ROOT + '/imapi-names.json', 'utf8'))['__owner_sec_uid__'] || '').trim()
    if (v) return v
  } catch {}
  return ''
})()
const SEEN_FILE = ROOT + '/imapi-seen.json'
const BRIDGE_CONFIG = ROOT + '/bridge-config.json'
const SEEN_NAME_FILE = ROOT + '/imapi-names.json'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const baseline = args.includes('--baseline')
// --baseline-before <毫秒时间戳>：只把该时刻之前的消息标记已见，之后的保留待投。
const baselineBeforeArg = (() => { const i = args.indexOf('--baseline-before'); return i >= 0 ? args[i + 1] : null })()
const baselineBefore = baselineBeforeArg != null ? Number(baselineBeforeArg) : null
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

const get = (arr, n) => (arr || []).find(x => x.field === n)
const getAll = (arr, n) => (arr || []).filter(x => x.field === n)
const str = (v) => Buffer.isBuffer(v) ? dec.decode(v) : String(v ?? '')
// 抖音雪花 ID 高 32 位是秒，乘 1000 得毫秒（与 Date.now() 同量纲），供 --baseline-before 用。
const msgTimeOf = (id) => { try { return Number(BigInt(String(id)) >> 32n) * 1000 } catch { return 0 } }
function loadSeen() { try { return JSON.parse(readFileSync(SEEN_FILE, 'utf8').replace(/^\uFEFF/, '')) } catch { return {} } }
function saveSeen(s) { writeFileSync(SEEN_FILE, JSON.stringify(s, null, 2)) }
function loadNames() { try { return JSON.parse(readFileSync(SEEN_NAME_FILE, 'utf8').replace(/^\uFEFF/, '')) } catch { return {} } }
function saveNames(n) { writeFileSync(SEEN_NAME_FILE, JSON.stringify(n, null, 2)) }
function loadBridge() {
  const defaults = { fishPort: 9876, sayTimeoutMs: 300000, maxReplyChars: 2000, replyOnlySpoken: true, replySpokenMaxChars: 1000, maxPerPoll: 3 }
  try { return { ...defaults, ...JSON.parse(readFileSync(BRIDGE_CONFIG, 'utf8')) } } catch { return defaults }
}
const BCFG = loadBridge()
{
  const g = onlineGate(new Date(), loadConfig())
  if (!g.allowed && !baseline) emit({ ok: true, skipped: true, note: g.why })
}

// ---- cookie + 抓包模板 ----
const state = JSON.parse(readFileSync(ROOT + '/creator-state.json', 'utf8'))
const cookie = state.cookies.filter(c => /douyin\.com/.test(c.domain)).map(c => `${c.name}=${c.value}`).join('; ')
// 私信发送的风控头（x-tt-session-dtrait / bd-ticket-guard-client-data 等）会过期（约2天），
// 旧抓包模板里的头一旦过期就被业务层拦（status_code 8610）。改为每次发送用 sign-publish
// 实时计算——这套实现当初评论发布纯HTTP真发成功过，头只绑 path+时间戳、不绑 body，
// path 换成 /v1/message/send 即可。body 仍用抓包模板（结构稳定）。
const SEND_API = '/v1/message/send'
let AUTH = null
function freshSendHeaders() {
  try {
    if (!AUTH) AUTH = JSON.parse(readFileSync(ROOT + '/publish-auth.json', 'utf8'))
    const h = buildPublishHeaders(SEND_API, AUTH).headers
    h['cookie'] = cookie
    h['accept'] = 'application/x-protobuf'
    h['content-type'] = 'application/x-protobuf'
    h['referer'] = 'https://www.douyin.com/'
    return h
  } catch (e) {
    // 实时算头失败（缺 publish-auth.json 等）——退回模板头，不至于完全不能发
    return null
  }
}
function loadTemplate(prefix) {
  const files = readdirSync(ROOT)
  const hf = files.filter(f => f.startsWith(prefix) && f.endsWith('.hex')).sort()
  if (!hf.length) throw new Error('no template ' + prefix)
  const hfn = hf[hf.length - 1]
  const base = hfn.replace(/\.hex$/, '')
  const body = Buffer.from(readFileSync(ROOT + '/' + hfn, 'utf8'), 'hex')
  const raw = readFileSync(ROOT + '/' + base + '.url', 'utf8')
  const nl = raw.indexOf('\n')
  const url = raw.slice(0, nl)
  let headers = {}
  try { headers = JSON.parse(raw.slice(nl + 1)) } catch {}
  const h = {}
  for (const [k, v] of Object.entries(headers)) {
    if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue
    h[k] = v
  }
  h.cookie = cookie
  return { url, headers: h, body }
}

// ---- 读 init（一次拿全部）----
async function readInit() {
  // 抓包里有多个 init 请求模板：req-0 返回完整 1.75MB，req-1 只有 88B 空响应。
  // 逐个尝试，取第一个能解析出会话容器的响应（body >= 100KB）。
  const files = readdirSync(ROOT)
  const hfs = files.filter(f => f.startsWith('imfull-get_message_by_init-req-') && f.endsWith('.hex')).sort()
  let lastErr = ''
  for (const hfn of hfs) {
    const base = hfn.replace(/\.hex$/, '')
    const body = Buffer.from(readFileSync(ROOT + '/' + hfn, 'utf8'), 'hex')
    const raw = readFileSync(ROOT + '/' + base + '.url', 'utf8')
    const nl = raw.indexOf('\n')
    const url = raw.slice(0, nl)
    let headers = {}
    try { headers = JSON.parse(raw.slice(nl + 1)) } catch {}
    const h = {}
    for (const [k, v] of Object.entries(headers)) { if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue; h[k] = v }
    h.cookie = cookie
    try {
      const r = await fetch(url, { method: 'POST', headers: h, body, signal: AbortSignal.timeout(90000) })
      const ab = Buffer.from(await r.arrayBuffer())
      if (r.ok && ab.length >= 100000) return ab
      lastErr = `status ${r.status} len ${ab.length}`
    } catch (e) { lastErr = (e?.message ?? String(e)).slice(0, 120) }
  }
  throw new Error('readInit: ' + lastErr)
}

// ---- 解析 init → 消息列表 ----
function parseInit(buf) {
  const f6 = get(decodeFields(buf), 6)
  const f2043 = get(f6?.children || [], 2043)
  const convs = getAll(f2043?.children || [], 1)
  const out = []
  for (const conv of convs) {
    const meta = get(conv.children || [], 1)
    if (!meta) continue
    const convId = str(get(meta.children, 1)?.value)
    const peerUid = get(meta.children, 2)?.value?.toString() || ''
    const msgs = getAll(conv.children || [], 2)
    for (const m of msgs) {
      const mc = m.children || []
      // 消息 f1 = 完整 convId（0:1:xxx:yyy），与 send 请求格式一致，优先用它。
      // 容器 meta.f1 是 2 段式短 id，只作兜底。
      const msgConvId = str(get(mc, 1)?.value) || convId
      const msgId = get(mc, 3)?.value?.toString() || ''
      const f14 = str(get(mc, 14)?.value)
      const isFish = OWNER_SEC ? f14 === OWNER_SEC : false
      const t8 = get(mc, 8)?.value
      let text = '', kind = 'text', extra = ''
      if (Buffer.isBuffer(t8)) {
        try {
          const j = JSON.parse(dec.decode(t8))
          if (typeof j.text === 'string' && j.text.trim()) text = j.text.trim()
          let ref = j.refmsg_content
          if (typeof ref === 'string') { try { ref = JSON.parse(ref) } catch {} }
          if (ref && typeof ref === 'object' && ref.comment) { text = String(ref.comment).trim(); kind = 'comment' }
          else if (typeof j.comment === 'string' && j.comment.trim()) { text = j.comment.trim(); kind = 'comment' }
          // 作品分享卡（aweType=800）：正文在 content_title，作者 content_name，作品号 itemId。
          else if (typeof j.content_title === 'string' && j.content_title.trim()) {
            text = j.content_title.trim(); kind = 'shared-work'
            const author = typeof j.content_name === 'string' ? j.content_name.trim() : ''
            extra = JSON.stringify({ author, itemId: String(j.itemId || ''), cover: j.cover_url?.url_list?.[0] || '' })
          }
        } catch {}
      }
      if (!text) continue
      out.push({ convId: msgConvId, peerUid, msgId, f14, isFish, kind, text, extra })
    }
  }
  return out
}

// ---- main ----
const seen = loadSeen()
let all
try {
  all = parseInit(await readInit())
} catch (e) {
  emit({ ok: false, error: 'readInit: ' + (e?.message ?? String(e)).slice(0, 180) }, 1)
}
const fishN = all.filter(x => x.isFish).length
const otherN = all.length - fishN
// 有缓存回复的消息，即使 msgId 已见也要重新进入待发（上一轮 /say 成功但发送失败）
const retryIdsPending = new Set(Object.keys(seen).filter(k => k.startsWith('reply:')).map(k => k.slice(6)))
const fresh = all.filter(x => !x.isFish && (!seen['msg:' + x.msgId] || retryIdsPending.has(x.msgId)))
const byConv = {}
for (const x of fresh) (byConv[x.convId] ||= []).push(x)

if (baseline || baselineBefore != null) {
  let marked = 0, kept = 0
  for (const x of all) {
    if (baselineBefore != null && msgTimeOf(x.msgId) >= baselineBefore) { kept++; continue }
    seen['msg:' + x.msgId] = 1; marked++
  }
  saveSeen(seen)
  emit({ ok: true, baseline: true, before: baselineBefore, marked, kept })
}
if (dryRun) {
  console.log('init 消息总数:', all.length, '| 鱼自己:', fishN, '| 对方:', otherN, '| 未处理新消息:', fresh.length, '| 会话:', Object.keys(byConv).length)
  for (const [conv, msgs] of Object.entries(byConv)) {
    console.log('\n--- conv=' + conv.slice(-24) + ' peerUid=' + msgs[0].peerUid + ' (' + msgs.length + '条) ---')
    for (const m of msgs.slice(-6)) console.log('  [' + m.kind + '] ' + m.text.slice(0, 90).replace(/\n/g, ' '))
  }
  emit({ ok: true, dryRun: true, all: all.length, fish: fishN, other: otherN, fresh: fresh.length, convs: Object.keys(byConv).length })
}

// ---- 正式：只处理许可名单内的会话，按每个会话最后一条对方新消息投递一次 ----
const allow = (() => {
  try {
    const g = JSON.parse(readFileSync(ROOT + '/dm-allowlist.json', 'utf8'))
    return new Set((g.names || []).map(String))
  } catch { return new Set() }
})()
const names = loadNames()
const out = { ok: true, delivered: [], skipped: 0, errors: [] }

// 昵称映射（user/info 批量查）——若失败则用 sec_uid 后8位兜底
async function resolveNames(secUids) {
  const need = secUids.filter(s => s && !names[s])
  if (!need.length) return
  try {
    const cap = JSON.parse(readFileSync(ROOT + '/imapi-capture.json', 'utf8'))
    const req = cap.find(c => c.kind === 'req' && String(c.url).includes('/im/user/info/'))
    if (!req) return
    const h = {}
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue
      h[k] = v
    }
    h.cookie = cookie
    h['content-type'] = 'application/x-www-form-urlencoded'
    const body = 'sec_user_ids=' + encodeURIComponent(JSON.stringify(need))
    const r = await fetch(req.url, { method: 'POST', headers: h, body, signal: AbortSignal.timeout(30000) })
    const j = await r.json()
    for (const u of (j.data || [])) {
      const sec = u.sec_uid || u.secUid
      const nick = u.nickname || u.nick_name || u.name
      if (sec && nick) names[sec] = String(nick)
    }
    saveNames(names)
  } catch { /* 兜底：用 sec_uid 后8位 */ }
}

const freshSecs = [...new Set(fresh.map(x => x.f14))]
await resolveNames(freshSecs)

function displayOf(x) {
  return names[x.f14] || ('用户' + String(x.f14).slice(-8))
}
function channelOf(target) { return 'douyin:dm:' + String(target).slice(0, 100) }

// pickSpokenReply：只发她真正说出口的正文（不泄露思考过程）
function pickSpokenReply(j) {
  const cap = Number(BCFG.replySpokenMaxChars) || 1000
  const clean = (s) => String(s ?? '').replace(/^\s*(m[0-9a-f]{3,8}\s+)?/i, '').replace(/^use:[^\s]+\s*/i, '').trim()
  const isNoise = (t) => {
    if (!t || t.length > cap) return true
    if (/^(use:|seen:|sched:|核对过了|没有新话|我记下|这一轮|这毛病|我第一反应|我留意到|我在名字上栽过|我刚才把|我不认它|我不往深里想)/.test(t)) return true
    if (/已记下|工具面|发不出去|回私聊的工具|不替.*表态|这不是给我的|不是写给我的/.test(t) && t.length > 120) return true
    const meta = /(时间戳|记录|这格式|格式我在|那次见过|11\/30|不像冲我|不是写给我|不像对我|我没藏着|哪个鬼堆|字面出现|当.*顿悟|当成.*信号)/.test(t)
    const analyzing = /(不像|不是|并非).{0,8}(冲我|写给我|对我|给我的)|(我没藏着|我不在哪个|我不往深里)/.test(t)
    if (meta && analyzing) return true
    return false
  }
  const said = Array.isArray(j?.said) ? j.said : []
  const spoken = []
  for (const s of said) {
    const type = String(s?.type || '').toLowerCase()
    if (!/(utterance|assistant|message|spoken)/.test(type)) continue
    if (/(tool|growth|belief|decision|memory|meta)/.test(type)) continue
    const t = clean(s.text)
    if (!isNoise(t)) spoken.push(t)
  }
  if (!spoken.length && typeof j?.herReply === 'string') {
    for (const piece of j.herReply.split(/\n{2,}/)) { const t = clean(piece); if (!isNoise(t)) spoken.push(t) }
  }
  const uniq = []
  for (const t of spoken) if (!uniq.some(u => u === t || u.includes(t) || t.includes(u))) uniq.push(t)
  const last = uniq.slice(-1).join('')
  const REFUSE_END = /(不回|不回答|不再回|不接|不再答|不重复答|不再解释|不再多说|不想答|懒得答|说完了|念着玩吧|你自个儿念|你自己念|用不着回|重播一遍)[了吧啦啊么嘛。！!?？!]*(也有|就是|是我)?[。！!?？!]*\s*$/
  if (REFUSE_END.test(last)) return ''
  const REFUSE_ANY = /(我不(再)?(回|答|接|解释|多说|重复)|我说了不(回|答|接)|不回(你|这|这条|了)|不再(回|答|接|重播)了?)/
  if (REFUSE_ANY.test(last) && !/不是不回|不是不答|不回不是|并非不回/.test(last)) return ''
  return last
}

// 按作品号拿视频直链 + ffmpeg 直读 URL 抽 9 帧拼九宫格 → data URL 喂鱼。
// 参考 DLWangSan/douyin_parse v2.0.5：detail 接口网关 Argus 只校验 uifid 字段"存在性"，
// 不校验取值——cookie 无 UIFID 也可带 uifid=&verifyFp=&fp= + header x-tt-argus:1/uifid:'' 拿 200。
// 不需要 a_bogus 算法；视频零落盘（ffmpeg 直读 URL），仅一张临时九宫格 PNG 读后即删。
const FFMPEG = process.env.DSH_FISH_FFMPEG || 'ffmpeg'
async function getVideoDirectUrl(awemeId) {
  if (!/^\d+$/.test(String(awemeId || ''))) return null
  const id = String(awemeId)
  const h = {
    'user-agent': UA, 'referer': 'https://www.douyin.com/video/' + id,
    'origin': 'https://www.douyin.com', 'cookie': cookie,
    'accept': 'application/json, text/plain, */*', 'x-tt-argus': '1', 'uifid': '',
  }
  const q = 'aweme_id=' + id + '&aid=6383&device_platform=webapp&channel=channel_pc_web'
    + '&version_code=190600&version_name=19.6.0&uifid=&verifyFp=&fp='
  try {
    const r = await fetch('https://www.douyin.com/aweme/v1/web/aweme/detail/?' + q, { headers: h, signal: AbortSignal.timeout(25000) })
    if (!r.ok) return null
    const a = (await r.json()).aweme_detail || {}
    const url = a?.video?.play_addr?.url_list?.[0] || ''
    if (!/^https?:\/\//.test(url)) return null
    return { url, durationMs: Number(a?.video?.duration) || 0, title: String(a?.desc || a?.content || '') }
  } catch { return null }
}
function fetchVideoGridDataUrl(video) {
  const tmp = ROOT + '/_grid-' + process.pid + '-' + randomUUID().slice(0, 8) + '.png'
  try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
  try {
    const sec = Math.max(1, Math.round((video.durationMs || 16000) / 1000))
    const ss = Math.min(2, Math.max(0, Math.floor(sec / 8)))
    const args = ['-hide_banner', '-loglevel', 'error', '-user_agent', UA,
      '-referer', 'https://www.douyin.com/', '-ss', String(ss), '-i', video.url,
      '-t', String(Math.min(12, Math.max(3, sec - ss))), '-vf', 'fps=1,scale=280:-1,tile=3x3',
      '-frames:v', '1', '-y', tmp]
    const p = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 })
    if (p.status !== 0 || !existsSync(tmp)) return ''
    const b = readFileSync(tmp)
    if (!b.length || b.length > 8 * 1024 * 1024) return ''
    return 'data:image/png;base64,' + b.toString('base64')
  } catch { return '' }
  finally { try { if (existsSync(tmp)) unlinkSync(tmp) } catch {} }
}

// 纯 HTTP 发送：patch send body（convId/peerUid/text/UUID/stime）
function buildSendBody(convId, peerUid, text) {
  const t = loadTemplate('imfull-SEND-send-req-')
  let b = Buffer.from(t.body)
  const textJson = JSON.stringify({ aweType: 700, type: 0, richTextInfos: [], text })
  // pb-editor.patch 会沿 len 字段递归并自动重算长度前缀——文本/会话/id 都变长也没问题。
  b = patch(b, [8, 100, 1], convId)
  b = patch(b, [8, 100, 3], BigInt(peerUid))
  b = patch(b, [8, 100, 4], textJson)
  // UUID 出现多处（f8.100.5 client_message_id / f8.100.8 / 签名串里）：全文等长替换。
  const oldUuid = b.toString('latin1').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0] || randomUUID()
  const nu = randomUUID()
  b = replaceEqual(b, oldUuid, nu).buf
  // stime 等长替换（18 字符 毫秒.4位小数）
  const oldStime = b.toString('latin1').match(/\b1\d{12}\.\d{4}\b/)?.[0]
  if (oldStime) {
    const newStime = (String(Date.now()) + '.' + String(Math.floor(Math.random() * 10000)).padStart(4, '0')).slice(0, oldStime.length)
    b = replaceEqual(b, oldStime, newStime).buf
  }
  return { url: t.url, headers: t.headers, body: b }
}

async function sendHttp(convId, peerUid, text) {
  const s = buildSendBody(convId, peerUid, text)
  // 用实时计算的签名头替换模板头（模板头会过期→8610）；算不出来才退回模板头。
  const headers = freshSendHeaders() || s.headers
  const r = await fetch(s.url, { method: 'POST', headers, body: s.body, signal: AbortSignal.timeout(30000) })
  const ab = Buffer.from(await r.arrayBuffer())
  return { status: r.status, ok: r.ok, len: ab.length, ...parseSendResult(ab) }
}

// 解析发送响应的业务层结果。响应结构（protobuf）：
//   f4="OK"          传输层：网关收到请求（旧判定只看这个 → 业务失败也误报"已回复"）
//   f6.f100.f3       业务结果码：0=真正成功，非0=业务拒绝
//   f6.f100.f6       业务详情 JSON，含 status_code（如 8610 风控拦截）/status_msg
// 成功样本：f3=0 且无 status_code；失败样本：f3=3 且 status_code=8610。
function parseSendResult(ab) {
  const res = { mid: '', bodyHasOk: false, code: 0, msg: '', detail: '' }
  try {
    const fields = decodeFields(ab)
    const f4 = get(fields, 4)
    const transportOk = f4?.value != null && dec.decode(f4.value) === 'OK'
    const f6 = get(fields, 6)
    const f100 = get(f6?.children || [], 100)
    const f3 = get(f100?.children || [], 3)
    const f6b = get(f100?.children || [], 6)
    const f4b = get(f100?.children || [], 4)
    res.code = f3?.value != null ? Number(f3.value) : 0
    if (f6b?.value != null) {
      res.detail = dec.decode(f6b.value)
      try {
        const j = JSON.parse(res.detail)
        if (j && typeof j.status_code === 'number' && j.status_code !== 0) {
          res.code = j.status_code
          res.msg = String(j.status_msg?.msg_content?.tips || j.tips || '')
        }
      } catch {}
    }
    if (f4b?.value != null) res.mid = dec.decode(f4b.value)
    res.bodyHasOk = transportOk && res.code === 0
  } catch {}
  if (!res.mid) res.mid = ab.toString('utf8').match(/\d{15,}/)?.[0] || ''
  return res
}

// 主循环：每个会话取最后一条对方新消息，投递一次
let handled = 0
for (const [convId, msgs] of Object.entries(byConv)) {
  if (handled >= (Number(BCFG.maxPerPoll) || 3)) break
  const last = msgs[msgs.length - 1]
  const display = displayOf(last)
  // 身份纪律：许可名单过滤（名单为空则全放行）
  if (allow.size && !allow.has(display)) { out.skipped++; continue }
  let extraInfo = '', videoGrid = ''
  if (last.kind === 'shared-work' && last.extra) {
    try {
      const e = JSON.parse(last.extra)
      extraInfo = '（来自作品《' + (e.author || '未知') + '》' + (e.itemId ? '，作品号 ' + e.itemId : '') + '）'
      if (!dryRun && e.itemId) {
        // 别人主动分享过来的作品：照常抽画面，不受「每天看几条」配额约束。
        // 配额只管她自己主动刷（browse/open/watch）；总开关 onlineGate 已在主循环入口把关。
        const video = await getVideoDirectUrl(e.itemId)
        if (video) videoGrid = fetchVideoGridDataUrl(video)
      }
    } catch {}
  }
  const payload = {
    text: (last.kind === 'comment' ? '[分享评论] ' : last.kind === 'shared-work' ? '[分享作品] ' : '') + last.text + extraInfo
      + (videoGrid ? '\n附了几格画面给你自己看，不用一格格念，看完说你自己的反应就行，别做成看图说话。' : ''),
    ...(videoGrid ? { image: videoGrid } : {}),
    channel: channelOf(display), scene: 'private', room: 'channel',
    speaker: display, speakerId: last.f14, guest: true, owner: false, title: display,
  }
  const cached = seen['reply:' + last.msgId]
  let reply = ''
  // 有缓存（上一轮已思考、发送失败）时不再惊动 fish，直接重发缓存。
  if (!cached) {
    try {
      const r = await fetch('http://127.0.0.1:' + (Number(BCFG.fishPort) || 9876) + '/say', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(Number(BCFG.sayTimeoutMs) || 300000),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error('fish /say ' + r.status)
      reply = BCFG.replyOnlySpoken === false ? String(j.herReply || '').trim() : pickSpokenReply(j)
      if (reply.length > (Number(BCFG.maxReplyChars) || 2000)) reply = reply.slice(0, Number(BCFG.maxReplyChars) || 2000) + '…'
    } catch (e) {
      out.errors.push({ to: display, error: (e?.message || String(e)).slice(0, 120) })
    }
  }
  const toSend = cached || reply
  if (toSend) {
    // 先试发：只有真正发出去才标记已见。失败则缓存 reply，下一轮直接重发，不再重复惊动 fish。
    let sentOk = false
    try {
      const sent = await sendHttp(last.convId, last.peerUid, toSend)
      sentOk = sent.ok && (sent.status === 200) && sent.bodyHasOk
      out.delivered.push({ to: display, conv: convId.slice(-20), reply: toSend.slice(0, 100), sent, retried: !!cached })
      if (sentOk) delete seen['reply:' + last.msgId]
      else seen['reply:' + last.msgId] = toSend
    } catch (e) {
      seen['reply:' + last.msgId] = toSend
      out.delivered.push({ to: display, conv: convId.slice(-20), reply: toSend.slice(0, 100), sendError: (e?.message || String(e)).slice(0, 150), retried: !!cached })
    }
    if (sentOk) for (const m of msgs) seen['msg:' + m.msgId] = 1
  } else {
    // 她明确不回（或无可发正文）：标记已见，避免反复追问。
    for (const m of msgs) seen['msg:' + m.msgId] = 1
    out.skipped++
  }
  handled++
}
saveSeen(seen)
emit(out)
