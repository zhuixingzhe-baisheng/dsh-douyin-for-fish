/**
 * chat-http —— 纯 HTTP 读写抖音私信会话（彻底免浏览器）
 * ============================================================================
 * 替代旧的 dm-read-conversation.mjs（浏览器读）与 dm.mjs（浏览器读+发）。
 * 复用 imapi-poll / imapi-conversations 相同的 get_message_by_init 抓包模板与
 * protobuf 解析会话列表；发消息 patch /v1/message/send 抓包模板。
 *
 * 用法：
 *   node chat-http.mjs read  --name <会话名> [--limit 20]
 *   node chat-http.mjs send  --name <会话名> --text <正文>
 *
 * 输出 JSON：
 *   read: { ok, name, messages:[{kind,text,author,title,url,cover,msgId}] }
 *   send: { ok, sent, to, mid, status }
 * ============================================================================
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { decodeFields } from './pb-decode.mjs'
import { patch, replaceEqual } from './pb-editor.mjs'
import { fetchConversationsHttp } from './imapi-conversations.mjs'
import { buildPublishHeaders } from './sign-publish.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
const dec = new TextDecoder('utf-8')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const args = process.argv.slice(2)
const cmd = args[0]
const flag = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined }
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

const get = (arr, n) => (arr || []).find(x => x.field === n)
const getAll = (arr, n) => (arr || []).filter(x => x.field === n)
const str = (v) => Buffer.isBuffer(v) ? dec.decode(v) : String(v ?? '')

function cookieHeader() {
  const state = JSON.parse(readFileSync(join(ROOT, 'creator-state.json'), 'utf8'))
  return state.cookies.filter(c => /douyin\.com/.test(c.domain)).map(c => `${c.name}=${c.value}`).join('; ')
}
// 私信发送的风控头会过期（约2天）→ 每次发送实时计算（复用评论发布那套签名实现）。
const SEND_API = '/v1/message/send'
let AUTH = null
function freshSendHeaders() {
  try {
    if (!AUTH) AUTH = JSON.parse(readFileSync(join(ROOT, 'publish-auth.json'), 'utf8'))
    const h = buildPublishHeaders(SEND_API, AUTH).headers
    h['cookie'] = cookieHeader()
    h['accept'] = 'application/x-protobuf'
    h['content-type'] = 'application/x-protobuf'
    h['referer'] = 'https://www.douyin.com/'
    return h
  } catch { return null }
}
// 解析发送响应业务码：传输OK(f4="OK") + f3=0 + 无非零 status_code 才算真成功
function parseSendResult(ab) {
  const res = { mid: '', bodyHasOk: false, code: 0 }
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
      try { const j = JSON.parse(dec.decode(f6b.value)); if (j && typeof j.status_code === 'number' && j.status_code !== 0) res.code = j.status_code } catch {}
    }
    if (f4b?.value != null) res.mid = dec.decode(f4b.value)
    res.bodyHasOk = transportOk && res.code === 0
  } catch {}
  if (!res.mid) res.mid = ab.toString('utf8').match(/\d{15,}/)?.[0] || ''
  return res
}
function headersFromTemplate(base, cookie) {
  const raw = readFileSync(join(ROOT, base + '.url'), 'utf8')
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
    const body = Buffer.from(readFileSync(join(ROOT, hfn), 'utf8'), 'hex')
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
/** 解析 init → 全部消息（含 convId/peerUid/f14/kind/text/extra） */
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
      const msgConvId = str(get(mc, 1)?.value) || convId
      const msgId = get(mc, 3)?.value?.toString() || ''
      const f14 = str(get(mc, 14)?.value)
      const t8 = get(mc, 8)?.value
      let text = '', kind = 'text', author = '', itemId = '', cover = ''
      if (Buffer.isBuffer(t8)) {
        try {
          const j = JSON.parse(dec.decode(t8))
          if (typeof j.text === 'string' && j.text.trim()) text = j.text.trim()
          let ref = j.refmsg_content
          if (typeof ref === 'string') { try { ref = JSON.parse(ref) } catch {} }
          if (ref && typeof ref === 'object' && ref.comment) { text = String(ref.comment).trim(); kind = 'shared-comment' }
          else if (typeof j.comment === 'string' && j.comment.trim()) { text = j.comment.trim(); kind = 'shared-comment' }
          else if (typeof j.content_title === 'string' && j.content_title.trim()) {
            text = j.content_title.trim(); kind = 'shared-work'
            author = typeof j.content_name === 'string' ? j.content_name.trim() : ''
            itemId = String(j.itemId || '')
            cover = j.cover_url?.url_list?.[0] || ''
          }
        } catch {}
      }
      if (!text) continue
      out.push({ convId: msgConvId, peerUid, msgId, f14, kind, text, author, itemId, cover })
    }
  }
  return out
}

/** 按会话名定位 convId/peerUid（昵称由 imapi-conversations 纯 HTTP 解析） */
async function findConv(name) {
  const r = await fetchConversationsHttp()
  if (!r.ok) throw new Error(r.error || '会话列表读取失败')
  const want = String(name || '').trim()
  const cs = r.conversations || []
  let c = cs.find(x => x.name === want)
    || cs.find(x => x.name.startsWith(want) || want.startsWith(x.name))
    || cs.find(x => x.name.includes(want) || want.includes(x.name))
  return c || null
}

function loadTemplate(prefix) {
  const files = readdirSync(ROOT)
  const hf = files.filter(f => f.startsWith(prefix) && f.endsWith('.hex')).sort()
  if (!hf.length) throw new Error('no template ' + prefix)
  const hfn = hf[hf.length - 1]
  const base = hfn.replace(/\.hex$/, '')
  const body = Buffer.from(readFileSync(join(ROOT, hfn), 'utf8'), 'hex')
  const raw = readFileSync(join(ROOT, base + '.url'), 'utf8')
  const nl = raw.indexOf('\n')
  const url = raw.slice(0, nl)
  let headers = {}
  try { headers = JSON.parse(raw.slice(nl + 1)) } catch {}
  const h = {}
  for (const [k, v] of Object.entries(headers)) { if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue; h[k] = v }
  return { url, headers: h, body }
}

/** 纯 HTTP 发送：patch send body（convId/peerUid/text/UUID/stime） */
function buildSendBody(convId, peerUid, text) {
  const t = loadTemplate('imfull-SEND-send-req-')
  let b = Buffer.from(t.body)
  const textJson = JSON.stringify({ aweType: 700, type: 0, richTextInfos: [], text })
  b = patch(b, [8, 100, 1], convId)
  b = patch(b, [8, 100, 3], BigInt(peerUid))
  b = patch(b, [8, 100, 4], textJson)
  const oldUuid = '60e159f9-0181-4488-8ecd-0dbf5311a5b7'
  b = replaceEqual(b, oldUuid, randomUUID()).buf
  const oldStime = b.toString('utf8').match(/1797148737505\.\d{4}/)?.[0]
  if (oldStime) {
    const newStime = (String(Date.now()) + '.' + String(Math.floor(Math.random() * 10000)).padStart(4, '0')).slice(0, oldStime.length)
    b = replaceEqual(b, oldStime, newStime).buf
  }
  return { url: t.url, headers: t.headers, body: b }
}
async function sendHttp(convId, peerUid, text) {
  const s = buildSendBody(convId, peerUid, text)
  // 用实时计算的签名头替换会过期的模板头；算不出来才退回模板头兜底。
  const headers = freshSendHeaders() || s.headers
  const r = await fetch(s.url, { method: 'POST', headers, body: s.body, signal: AbortSignal.timeout(30000) })
  const ab = Buffer.from(await r.arrayBuffer())
  return { status: r.status, ok: r.ok, len: ab.length, ...parseSendResult(ab) }
}

async function cmdRead() {
  const name = flag('name')
  if (!name) emit({ ok: false, error: '需要 --name' }, 1)
  const limit = Math.max(1, Math.min(100, Number(flag('limit')) || 20))
  try {
    const conv = await findConv(name)
    if (!conv) emit({ ok: false, error: '会话未找到：' + name }, 1)
    const cookie = cookieHeader()
    const all = parseInit(await readInit(cookie))
    // 只取该会话、只取对方发的（排除鱼自己 —— 与原 dm-read-conversation 行为一致）
    const mine = all.filter(x => x.convId === conv.convId && !/^MS4wLjABAAAA-Z3CAkBej4UW/.test(x.f14))
    const messages = mine.slice(-limit).map(m => {
      if (m.kind === 'shared-work') {
        return {
          kind: 'shared-work', msgId: m.msgId, author: m.author || '',
          title: m.text, url: m.itemId ? 'https://www.douyin.com/video/' + m.itemId : '',
          cover: m.cover || '', id: m.itemId || '',
        }
      }
      return { kind: m.kind, msgId: m.msgId, text: m.text, author: m.author }
    })
    emit({ ok: true, name: conv.name, convId: conv.convId, messages })
  } catch (e) {
    emit({ ok: false, error: String(e?.message ?? e).slice(0, 200) }, 1)
  }
}

async function cmdSend() {
  const name = flag('name')
  const text = flag('text')
  if (!name || !text) emit({ ok: false, error: '需要 --name 与 --text' }, 1)
  if (/https?:\/\//.test(text)) emit({ ok: false, error: '正文含链接，按安全规则不发送' }, 1)
  try {
    const conv = await findConv(name)
    if (!conv) emit({ ok: false, error: '会话未找到：' + name }, 1)
    const sent = await sendHttp(conv.convId, conv.peerUid, text)
    emit({ ok: sent.ok && sent.status === 200 && sent.bodyHasOk, sent: sent.ok && sent.status === 200 && sent.bodyHasOk, to: conv.name, mid: sent.mid, status: sent.status })
  } catch (e) {
    emit({ ok: false, error: String(e?.message ?? e).slice(0, 200) }, 1)
  }
}

if (cmd === 'read') await cmdRead()
else if (cmd === 'send') await cmdSend()
else emit({ ok: false, error: '用法：node chat-http.mjs read|send --name <会话名> [--text <正文>] [--limit N]' }, 1)
