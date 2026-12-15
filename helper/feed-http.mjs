/**
 * feed-http —— 纯 HTTP 采集抖音推荐流 / 搜索（零浏览器）
 * ============================================================================
 * 逆向结论（2026-12-13 实测）：
 *   - 推荐流 POST /aweme/v2/web/module/feed/ 只需 cookie+UA+referer，
 *     参数极简（device_platform/aid/channel/module_id/count/version_*）即可，
 *     a_bogus / msToken / verifyFp 全部不需要；每次返回实时新内容。
 *   - 搜索 GET /aweme/v1/web/general/search/stream/ 需完整固定参数集，
 *     但 a_bogus 同样不需要；响应是按字节长度分块的 chunked JSON。
 *   - 两个接口都返回完整字段（文案/作者/点赞/评论/封面），无需再打开视频页深读。
 * 只依赖 creator-state.json 里的 cookie，不依赖任何抓包临时文件。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeFields, collectStrings } from './pb-decode.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const HTTP_CONFIG = join(ROOT, 'http-config.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const REFERER = 'https://www.douyin.com/'
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/**
 * 网络参数来源（设置页「网络参数」子页可改）：
 *   1) http-config.json —— 扫码落盘 / 手动设置的 cookie+UA+referer（优先）
 *   2) creator-state.json —— 旧的登录 storageState，只拼 cookie（回退，UA/referer 用默认）
 * 缺项各自回退，保证老用户不升级配置也能继续刷。
 */
function baseHeaders() {
  let cfg = {}
  try { cfg = JSON.parse(readFileSync(HTTP_CONFIG, 'utf8')) } catch { /* 没有新配置 */ }
  let cookie = String(cfg.cookie || '').trim()
  if (!cookie) {
    // 回退：从旧 storageState 拼 cookie（HttpOnly 也在这里）
    try {
      const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
      const seen = new Map()
      for (const c of (state.cookies || [])) {
        if (!/douyin\.com$/.test(String(c.domain || '').replace(/^\./, ''))) continue
        seen.set(c.name, `${c.name}=${c.value}`)
      }
      cookie = [...seen.values()].join('; ')
    } catch { /* 连旧 state 都没有 */ }
  }
  const userAgent = String(cfg.userAgent || '').trim() || UA
  const referer = String(cfg.referer || '').trim() || REFERER
  return { cookie, 'user-agent': userAgent, referer }
}

/** 推荐流：一次 HTTP 拿一批，返回统一候选结构 */
export async function fetchFeedHttp(count = 12) {
  const q = new URLSearchParams({
    device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web',
    module_id: '3003101', count: String(Math.max(1, Math.min(20, count))),
    version_code: '170400', version_name: '17.4.0',
  })
  const url = 'https://www.douyin.com/aweme/v2/web/module/feed/?' + q
  const resp = await fetch(url, { method: 'POST', headers: baseHeaders(), signal: AbortSignal.timeout(30000) })
  if (!resp.ok) throw new Error('推荐流 HTTP ' + resp.status)
  const j = await resp.json()
  const list = j.aweme_list || j.data?.aweme_list || []
  if (!Array.isArray(list)) return []
  return list.map(a => ({
    id: String(a.aweme_id || a.item_id || ''),
    title: clean(a.desc).slice(0, 300),
    author: clean(a.author?.nickname).slice(0, 80),
    digg: Number(a.statistics?.digg_count ?? 0) || 0,
    comment: Number(a.statistics?.comment_count ?? 0) || 0,
    duration: Math.round(Number(a.video?.duration ?? 0) / 1000),
    cover: a.video?.cover?.url_list?.[0] || a.video?.dynamic_cover?.url_list?.[0] || '',
    source: 'feed',
  })).filter(v => /^\d{10,25}$/.test(v.id))
}

/** 搜索：完整固定参数集（无签名），解析 chunked JSON，只取 type=1 视频 */
export async function searchHttp(keyword, count = 10) {
  const p = {
    aid: '6383', browser_language: 'zh-CN', browser_name: 'Edge', browser_online: 'true',
    browser_platform: 'Win32', browser_version: '131.0.0.0', channel: 'channel_pc_web',
    cookie_enabled: 'true', count: String(Math.max(1, Math.min(20, count))), cpu_core_num: '20',
    device_memory: '32', device_platform: 'webapp', disable_rs: '0', downlink: '10',
    effective_type: '4g', enable_history: '1', engine_name: 'Blink', engine_version: '131.0.0.0',
    from_group_id: '', is_filter_search: '0', keyword: String(keyword).slice(0, 60),
    list_type: 'single', need_filter_settings: '1', offset: '0', os_name: 'Windows', os_version: '10',
    pc_client_type: '1', pc_libra_divert: 'Windows', pc_search_top_1_params: '{"enable_ai_search_top_1":1}',
    platform: 'PC', query_correct_type: '1', round_trip_time: '150', screen_height: '900', screen_width: '1280',
    search_channel: 'aweme_general', search_source: 'normal_search', support_dash: '0', support_h265: '1',
    update_version_code: '0', version_code: '190600', version_name: '19.6.0',
  }
  const url = 'https://www.douyin.com/aweme/v1/web/general/search/stream/?' + new URLSearchParams(p)
  const resp = await fetch(url, { method: 'GET', headers: baseHeaders(), signal: AbortSignal.timeout(40000) })
  if (!resp.ok) throw new Error('搜索 HTTP ' + resp.status)
  const buf = Buffer.from(await resp.arrayBuffer())
  const out = []
  for (const chunk of parseChunks(buf)) {
    let j
    try { j = JSON.parse(chunk.toString('utf8')) } catch { continue }
    for (const d of (j.data || [])) {
      if (d.type !== 1) continue
      const a = d.aweme_info || d
      const id = String(a.aweme_id || '')
      if (!/^\d{10,25}$/.test(id)) continue
      out.push({
        id, title: clean(a.desc).slice(0, 300), author: clean(a.author?.nickname).slice(0, 80),
        digg: Number(a.statistics?.digg_count ?? 0) || 0,
        comment: Number(a.statistics?.comment_count ?? 0) || 0,
        duration: Math.round(Number(a.video?.duration ?? 0) / 1000),
        cover: a.video?.cover?.url_list?.[0] || '', source: 'search',
      })
    }
  }
  return out
}

/** 私信分享：复用 IM init 的 protobuf 响应，抽 f18.2 JSON 里的 [分享视频] 卡片 */
export async function fetchShareHttp() {
  const files = readdirSync(ROOT).filter(f => f.startsWith('imfull-get_message_by_init-req-') && f.endsWith('.hex')).sort()
  const headers = baseHeaders()
  let buf
  for (const hfn of files) {
    const base = hfn.replace(/\.hex$/, '')
    const body = Buffer.from(readFileSync(join(ROOT, hfn), 'utf8'), 'hex')
    const raw = readFileSync(join(ROOT, base + '.url'), 'utf8')
    const nl = raw.indexOf('\n')
    const url = raw.slice(0, nl)
    let saved = {}
    try { saved = JSON.parse(raw.slice(nl + 1)) } catch {}
    const h = { ...headers }
    for (const [k, v] of Object.entries(saved)) {
      if (k.startsWith(':') || k.toLowerCase() === 'content-length') continue
      h[k] = v
    }
    try {
      const r = await fetch(url, { method: 'POST', headers: h, body, signal: AbortSignal.timeout(90000) })
      const ab = Buffer.from(await r.arrayBuffer())
      if (r.ok && ab.length >= 100000) { buf = ab; break }
    } catch {}
  }
  if (!buf) return []
  const get = (a, n) => (a || []).find(x => x.field === n)
  const getAll = (a, n) => (a || []).filter(x => x.field === n)
  const f6 = get(decodeFields(buf), 6)
  const f2043 = get(f6?.children || [], 2043)
  const convs = getAll(f2043?.children || [], 1)
  const out = new Map()
  for (const conv of convs) {
    for (const m of getAll(conv.children || [], 2)) {
      const f18 = get(m.children || [], 18)
      if (!f18) continue
      const s = collectStrings([f18], '', 3).find(x => x.text.includes('[分享视频]'))
      if (!s) continue
      let outer
      try { outer = JSON.parse(s.text) } catch { continue }
      let ref = outer.refmsg_content
      if (typeof ref === 'string') { try { ref = JSON.parse(ref) } catch { continue } }
      if (!ref || typeof ref !== 'object') continue
      const id = String(ref.itemId || ref.aweme_id || '')
      if (!/^\d{10,25}$/.test(id)) continue
      const cover = ref.cover_url?.url_list?.[0] || ref.content_thumb?.url_list?.[0] || ''
      out.set(id, {
        id,
        title: clean(outer.content || ref.content_title || '').slice(0, 300),
        author: clean(outer.nickname || '').slice(0, 80),
        digg: 0, comment: 0,
        cover, source: 'share',
      })
    }
  }
  return [...out.values()]
}

/** 按字节长度切分 chunked 响应 */
function parseChunks(buf) {
  const out = []
  let i = 0
  while (i < buf.length) {
    const nl = buf.indexOf(0x0a, i)
    if (nl < 0) break
    const s = buf.subarray(i, nl).toString('ascii').replace(/\r/g, '').trim()
    if (!/^[0-9a-fA-F]+$/.test(s)) break
    const len = parseInt(s, 16)
    if (!len || len > 50_000_000) break
    i = nl + 1
    out.push(buf.subarray(i, i + len))
    i += len
    while (buf[i] === 0x0d || buf[i] === 0x0a) i++
  }
  return out
}
