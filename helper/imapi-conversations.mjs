/**
 * imapi-conversations —— 纯 HTTP 抓抖音会话列表（彻底免浏览器）
 * ============================================================================
 * 复用 get_message_by_init 一次拿全部会话（与 imapi-poll 同源），
 * 再用 im/user/info 批量解析昵称。
 * 消费方：dump-conversations.mjs（DSH 设置页「私信许可」API 调用的助手）。
 * 独立许可 GUI 已于 2026-12-13 删除，许可设置统一走 DSH 原生设置页。
 *
 * 导出：fetchConversationsHttp() → { ok, conversations:[{id,name,preview,isGroup,secUids,convId,peerUid}] }
 * 输出格式与旧版 Playwright 版保持一致（多出 secUids/convId/peerUid 供双通道匹配）。
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeFields } from './pb-decode.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
const dec = new TextDecoder('utf-8')
const OWNER_SEC = (() => { try { return String(JSON.parse(readFileSync(ROOT + '/identity.json', 'utf8')).ownerSecUid || '') } catch { return '' } })()
const get = (arr, n) => (arr || []).find(x => x.field === n)
const getAll = (arr, n) => (arr || []).filter(x => x.field === n)
const str = (v) => Buffer.isBuffer(v) ? dec.decode(v) : String(v ?? '')

function cookieHeader() {
  const state = JSON.parse(readFileSync(ROOT + '/creator-state.json', 'utf8'))
  return state.cookies.filter(c => /douyin\.com/.test(c.domain)).map(c => `${c.name}=${c.value}`).join('; ')
}
function headersFromTemplate(base, cookie) {
  const raw = readFileSync(ROOT + '/' + base + '.url', 'utf8')
  const nl = raw.indexOf('\n')
  const url = raw.slice(0, nl)
  let hdr = {}
  try { hdr = JSON.parse(raw.slice(nl + 1)) } catch {}
  const h = {}
  for (const [k, v] of Object.entries(hdr)) { if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue; h[k] = v }
  h.cookie = cookie
  return { url, headers: h }
}

async function readInit(cookie) {
  const files = readdirSync(ROOT)
  const hfs = files.filter(f => f.startsWith('imfull-get_message_by_init-req-') && f.endsWith('.hex')).sort()
  let lastErr = ''
  for (const hfn of hfs) {
    const base = hfn.replace(/\.hex$/, '')
    const body = Buffer.from(readFileSync(ROOT + '/' + hfn, 'utf8'), 'hex')
    const { url, headers } = headersFromTemplate(base, cookie)
    try {
      const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(90000) })
      const ab = Buffer.from(await r.arrayBuffer())
      if (r.ok && ab.length >= 100000) return ab
      lastErr = `status ${r.status} len ${ab.length}`
    } catch (e) { lastErr = (e?.message ?? String(e)).slice(0, 120) }
  }
  throw new Error('readInit: ' + lastErr)
}

/** 从消息 f8 text JSON 提取可读预览（文本/评论/分享） */
function parseMsgText(value) {
  if (!Buffer.isBuffer(value)) return ''
  try {
    const j = JSON.parse(dec.decode(value))
    if (typeof j.text === 'string' && j.text.trim()) return j.text.trim()
    let ref = j.refmsg_content
    if (typeof ref === 'string') { try { ref = JSON.parse(ref) } catch {} }
    if (ref && typeof ref === 'object' && ref.comment) return '[评论] ' + String(ref.comment).trim()
    if (typeof j.comment === 'string' && j.comment.trim()) return '[评论] ' + j.comment.trim()
    if (j.content_name) return '[分享] ' + String(j.content_name).trim()
  } catch {}
  return ''
}

async function resolveNames(secUids, cookie, names) {
  const need = [...new Set(secUids)].filter(s => s && s !== OWNER_SEC && !names[s])
  if (!need.length) return names
  const cap = JSON.parse(readFileSync(ROOT + '/imapi-capture.json', 'utf8'))
  const req = cap.find(c => c.kind === 'req' && String(c.url).includes('/im/user/info/'))
  if (!req) return names
  const h = {}
  for (const [k, v] of Object.entries(req.headers || {})) { if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue; h[k] = v }
  h.cookie = cookie
  h['content-type'] = 'application/x-www-form-urlencoded'
  for (let i = 0; i < need.length; i += 20) {
    const batch = need.slice(i, i + 20)
    try {
      const r = await fetch(req.url, {
        method: 'POST', headers: h,
        body: 'sec_user_ids=' + encodeURIComponent(JSON.stringify(batch)),
        signal: AbortSignal.timeout(30000),
      })
      const j = await r.json()
      for (const u of (j.data || [])) {
        const sec = u.sec_uid || u.secUid
        const nick = u.nickname || u.nick_name || u.name
        if (sec && nick) names[sec] = String(nick)
      }
    } catch { /* 单批失败不影响整体，用兜底名 */ }
  }
  return names
}

export async function fetchConversationsHttp() {
  let cookie
  try { cookie = cookieHeader() } catch (e) { return { ok: false, error: 'cookie: ' + (e?.message ?? e), conversations: [] } }
  let buf
  try { buf = await readInit(cookie) } catch (e) { return { ok: false, error: String(e?.message ?? e).slice(0, 180), conversations: [] } }

  const f6 = get(decodeFields(buf), 6)
  const f2043 = get(f6?.children || [], 2043)
  const convs = getAll(f2043?.children || [], 1)

  const allSecs = []
  const items = []
  for (const conv of convs) {
    const meta = get(conv.children || [], 1)
    if (!meta) continue
    const convId = str(get(meta.children, 1)?.value) || ''
    const peerUid = get(meta.children, 2)?.value?.toString() || ''
    const f6v = get(meta.children, 6)?.value
    const secs = []
    if (Buffer.isBuffer(f6v)) {
      const s = dec.decode(f6v)
      // sec_uid 合法长度只有两种：55 位或 76 位（前缀 12 + 43/64 位 base64url 字符）。
      // 群聊的 protobuf 编码在每个 sec_uid 后紧跟一个 field tag 字节 0x30（ASCII '0'），
      // 贪婪匹配 [\w-]+ 会把它一起吞掉 → 55 变 56、76 变 77，尾部多一个 '0'。
      // 私聊编码不带这个字节，贪婪匹配结果就是合法长度。
      // 因此贪婪匹配后按"56 且尾部0→切回55、77 且尾部0→切回76"规整即可，
      // 既不会误伤合法的 55/76 位，也不会误删本身恰以 0 结尾的真身（那种长度是 55/76 而非 56/77）。
      const re = /MS4wLjABAAAA[\w-]+/g
      let m; while ((m = re.exec(s)) !== null) {
        let sec = m[0]
        if (sec.length === 56 && sec.endsWith('0')) sec = sec.slice(0, 55)
        else if (sec.length === 77 && sec.endsWith('0')) sec = sec.slice(0, 76)
        if (sec !== OWNER_SEC && !secs.includes(sec)) secs.push(sec)
      }
    }
    allSecs.push(...secs)
    const msgs = getAll(conv.children || [], 2)
    let preview = ''
    for (let i = msgs.length - 1; i >= 0 && !preview; i--) preview = parseMsgText(get(msgs[i].children || [], 8)?.value)
    items.push({ convId, peerUid, secs, preview })
  }

  let names = {}
  try { names = JSON.parse(readFileSync(ROOT + '/imapi-names.json', 'utf8').replace(/^\uFEFF/, '')) } catch {}
  names = await resolveNames(allSecs, cookie, names)
  try { writeFileSync(ROOT + '/imapi-names.json', JSON.stringify(names, null, 2)) } catch {}

  const conversations = items.map((it, i) => {
    const otherSecs = it.secs.filter(s => s !== OWNER_SEC)
    const isGroup = otherSecs.length > 1 || /^\d+$/.test(it.convId)
    const nicks = otherSecs.map(s => names[s] || ('用户' + String(s).slice(-8)))
    // 群名优先挑一个"真名"（接口/缓存解析到的），别死板用第一个兜底名"用户XXXX"。
    // 很多群成员只在群里出现、从未私聊，im/user/info 查不到 → 只能靠群里其他有昵称的成员代表。
    const resolvedNicks = nicks.filter(n => !/^用户[\w-]{8}$/.test(n))
    const baseName = (isGroup ? (resolvedNicks[0] || nicks[0]) : nicks[0]) || ('会话' + i)
    return {
      id: 'c' + i,
      name: isGroup && nicks.length > 1 ? baseName + '等' + nicks.length + '人' : baseName,
      preview: (it.preview || '').replace(/\n+/g, ' ').slice(0, 120),
      isGroup,
      secUids: otherSecs,
      convId: it.convId,
      peerUid: it.peerUid,
    }
  }).filter(x => x.name)
  return { ok: true, conversations }
}
