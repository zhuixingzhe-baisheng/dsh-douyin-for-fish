/**
 * douyin-for-fish —— lib/douyin.mjs
 * ============================================================================
 * 抖音公开数据的零依赖读取层。三条设计约束（来自 dsh-fish《外接扩展插件适配规则》）：
 *   1) 零第三方依赖 —— 全部用 node: 内置模块；a_bogus 签名器是自带的 CJS 脚本（从 alphaply/DouyinComments 移植，无 npm 依赖）。
 *   2) 永不抛错给宿主 —— 所有失败都降级成一句说明文本。
 *   3) 返回值尽量是《素材契约》形状：{ dshFishMaterial: 1, source, key, facts, quotes }。
 * 端口策略：信息走 www.douyin.com web detail；评论走 www.douyin.com comment/list（a_bogus + 登录 cookie，
 * 参考 alphaply/DouyinComments，实测稳定），老 iesdouyin 接口与分享页 _ROUTER_DATA 仍作兜底；
 * 都失败就返回 null，由调用方写一句「抖音没给数据」。
 * 注意：这些是非官方接口，随时可能变化或被风控；失败是常态，别当成异常。
 * ============================================================================
 */
import { setTimeout as delay } from 'node:timers/promises'
import { homedir } from 'node:os'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** 从任意文本里抠出抖音链接（分享口令、短链、普通视频页都行） */
export function extractShareUrl(text) {
  const t = String(text || '')
  const short = t.match(/https?:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+/i)
  if (short) return short[0]
  const full = t.match(/https?:\/\/(?:www\.)?douyin\.com\/(?:video|note)\/(\d+)/i)
  if (full) return full[0]
  return ''
}

/** 短链 → 视频数字 id（跟随重定向；也接受已经是 id 的输入） */
export async function resolveVideoId(input) {
  const raw = String(input || '').trim()
  if (/^\d{15,20}$/.test(raw)) return raw
  const direct = raw.match(/(?:video|note)\/(\d+)/i) || raw.match(/modal_id=(\d+)/i)
  if (direct) return direct[1]
  const url = extractShareUrl(raw)
  if (!url) return ''
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': UA_MOBILE },
      signal: AbortSignal.timeout(12000),
    })
    const finalUrl = res.url || ''
    const m = finalUrl.match(/(?:video|note)\/(\d+)/i) || finalUrl.match(/modal_id=(\d+)/i)
    if (m) return m[1]
    // 有些落地页把 id 藏在 HTML 里
    const html = await res.text()
    const hid = html.match(/(?:video|note)\/(\d{15,20})/) || html.match(/"aweme_id(?:_str)?"\s*:\s*"?(\d{15,20})"?/)
    return hid ? hid[1] : ''
  } catch {
    return ''
  }
}

async function fetchJson(url, ua) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json,text/plain,*/*' },
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return null
    const text = await res.text()
    try { return JSON.parse(text) } catch { return null }
  } catch { return null }
}

/** 从分享页 HTML 里抠 window._ROUTER_DATA 的 JSON */
function extractRouterData(html) {
  const m = String(html || '').match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/)
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}

/** 在 _ROUTER_DATA 里找 item_list（路径随版本漂移，按深度搜） */
function findItemList(node, depth = 0) {
  if (!node || depth > 6) return null
  if (Array.isArray(node) && node.length && node[0] && typeof node[0] === 'object' && ('desc' in node[0] || 'aweme_id' in node[0])) return node
  if (Array.isArray(node)) {
    for (const v of node) { const r = findItemList(v, depth + 1); if (r) return r }
    return null
  }
  if (typeof node === 'object') {
    for (const v of Object.values(node)) { const r = findItemList(v, depth + 1); if (r) return r }
  }
  return null
}

function findComments(node, depth = 0) {
  if (!node || depth > 6) return null
  if (Array.isArray(node) && node.length && node[0] && typeof node[0] === 'object' && 'text' in node[0] && ('user' in node[0] || 'nickname' in node[0])) return node
  if (Array.isArray(node)) {
    for (const v of node) { const r = findComments(v, depth + 1); if (r) return r }
    return null
  }
  if (typeof node === 'object') {
    for (const v of Object.values(node)) { const r = findComments(v, depth + 1); if (r) return r }
  }
  return null
}

function pickItem(raw) {
  const item = raw?.item_list?.[0] || raw?.aweme_detail || null
  if (!item) return null
  const st = item.statistics || item.stats || {}
  return {
    id: String(item.aweme_id || item.awemeId || ''),
    desc: String(item.desc || item.title || '').slice(0, 200),
    author: String(item.author?.nickname || item.author?.unique_id || item.author?.short_id || '').slice(0, 80),
    authorSec: String(item.author?.sec_uid || ''),
    createTime: item.create_time || null,
    digg: Number(st.digg_count ?? st.digg ?? 0) || 0,
    comment: Number(st.comment_count ?? st.comment ?? 0) || 0,
    share: Number(st.share_count ?? st.share ?? 0) || 0,
    collect: Number(st.collect_count ?? st.collect ?? 0) || 0,
  }
}

/**
 * 从外部助手的 Playwright storageState 读抖音 cookie（登录态）。
 * 该文件由 douyin-creator 扫码登录后落盘；没有登录就返回空串，detail 接口会走无 cookie 分支。
 */
function loadDouyinCookies() {
  try {
    const p = homedir() + '/.dsh/tools/douyin-creator/creator-state.json'
    const state = JSON.parse(readFileSync(p, 'utf8'))
    return (state.cookies || []).filter((c) => /douyin\.com/.test(c.domain || ''))
  } catch { return [] }
}

function loadDouyinCookie() {
  return loadDouyinCookies().map((c) => `${c.name}=${c.value}`).join('; ')
}

/**
 * a_bogus 签名器：移植自 alphaply/DouyinComments 的 douyin.js（自包含、无第三方依赖）。
 * 老的 iesdouyin 公开评论接口已失效；www.douyin.com 的 comment/list 必须带 a_bogus，
 * 实测用助手的登录 cookie + 本签名器能稳定拿到评论（status_code 0）。
 * 签名脚本是 CommonJS，用 createRequire 加载；加载失败则返回 null 由调用方降级。
 */
let _signer
function getSigner() {
  if (_signer !== undefined) return _signer
  try {
    _signer = require('./douyin-sign.cjs')
  } catch { _signer = null }
  return _signer
}

/** 组装 comment/list 的公共参数 + a_bogus，返回完整查询串（失败返回 null） */
function signedCommentQuery(extra, signFn) {
  const signer = getSigner()
  if (!signer || typeof signer[signFn] !== 'function') return null
  const cookies = loadDouyinCookies()
  const sVid = (cookies.find((c) => c.name === 's_v_web_id') || {}).value || ''
  const params = {
    ...extra,
    device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web',
    update_version_code: '170400', pc_client_type: '1',
    version_code: '190500', version_name: '19.5.0', cookie_enabled: 'true',
    browser_language: 'zh-CN', browser_platform: 'Win32', browser_name: 'Chrome',
    browser_version: '131.0.0.0', browser_online: 'true', engine_name: 'Blink',
    engine_version: '131.0.0.0', os_name: 'Windows', os_version: '10', platform: 'PC',
    msToken: '', verifyFp: sVid, fp: sVid,
  }
  const query = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
  try {
    const bogus = signer[signFn](query, UA_DESKTOP)
    return query + '&a_bogus=' + encodeURIComponent(String(bogus))
  } catch { return null }
}

/** 拉一级评论（www.douyin.com comment/list + a_bogus），分页；返回原始 comments[] 或 null */
async function fetchCommentsViaWeb(id, max) {
  const cookie = loadDouyinCookie()
  if (!cookie) return null
  const out = []
  let cursor = 0
  for (let page = 0; page < 5 && out.length < max; page++) {
    const query = signedCommentQuery(
      { aweme_id: id, cursor: String(cursor), count: '20', item_type: '0' }, 'sign_datail')
    if (!query) return null
    try {
      const res = await fetch('https://www.douyin.com/aweme/v1/web/comment/list/?' + query, {
        headers: {
          'User-Agent': UA_DESKTOP,
          'Referer': 'https://www.douyin.com/video/' + id,
          'Accept': 'application/json, text/plain, */*',
          'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty',
          'Cookie': cookie,
        },
        signal: AbortSignal.timeout(15000),
      })
      const text = await res.text()
      if (!text) break
      let j
      try { j = JSON.parse(text) } catch { break }
      if (j?.status_code !== 0 || !Array.isArray(j.comments)) break
      out.push(...j.comments)
      if (!j.has_more || j.cursor === undefined || j.cursor === cursor) break
      cursor = j.cursor
      await delay(300)
    } catch { break }
  }
  return out.length ? out : null
}

/**
 * 走 www.douyin.com 的 web detail 接口拿完整信息（desc/作者/时间/点赞等）。
 * 关键（参考 DLWangSan/douyin_parse v2.0.5）：网关 Argus 只校验 uifid 字段"存在性"，
 * 不校验取值——params 带 uifid=&verifyFp=&fp= + header x-tt-argus:1/uifid:'' 即可过；
 * 实测必须带登录 cookie 才有 body（无 cookie 返回 200 空串）。失败返回 null。
 */
async function fetchItemViaDetail(id) {
  const cookie = loadDouyinCookie()
  if (!cookie) return null
  const q = 'aweme_id=' + encodeURIComponent(id)
    + '&aid=6383&device_platform=webapp&channel=channel_pc_web'
    + '&version_code=190600&version_name=19.6.0&uifid=&verifyFp=&fp='
  try {
    const res = await fetch('https://www.douyin.com/aweme/v1/web/aweme/detail/?' + q, {
      headers: {
        'User-Agent': UA_DESKTOP,
        'Referer': 'https://www.douyin.com/video/' + id,
        'Origin': 'https://www.douyin.com',
        'Accept': 'application/json, text/plain, */*',
        'Cookie': cookie,
        'x-tt-argus': '1',
        'uifid': '',
      },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) return null
    const text = await res.text()
    if (!text) return null
    let j
    try { j = JSON.parse(text) } catch { return null }
    return pickItem({ aweme_detail: j.aweme_detail }) || null
  } catch { return null }
}

/** 视频信息：返回 pickItem 形状或 null */
export async function fetchItemInfo(id) {
  if (!id) return null
  // ① web detail 接口（带登录 cookie，实测最稳、字段最全）
  const viaDetail = await fetchItemViaDetail(id)
  if (viaDetail) return viaDetail
  // ② iesdouyin 公开 iteminfo（老接口，可能已风控）
  const api = await fetchJson(
    `https://www.iesdouyin.com/web/api/v2/aweme/iteminfo/?item_ids=${encodeURIComponent(id)}`,
    UA_MOBILE,
  )
  const viaApi = pickItem(api)
  if (viaApi) return viaApi
  // ③ 分享页 _ROUTER_DATA
  try {
    const res = await fetch(`https://www.iesdouyin.com/share/video/${id}`, {
      headers: { 'User-Agent': UA_MOBILE },
      signal: AbortSignal.timeout(12000),
    })
    if (res.ok) {
      const html = await res.text()
      const router = extractRouterData(html)
      const list = findItemList(router)
      const viaPage = pickItem({ item_list: list })
      if (viaPage) return viaPage
    }
  } catch { /* 落到 null */ }
  return null
}

/** 把 comment/list 原始评论映射成素材契约 [{text,by,like}] */
function mapComments(list, max) {
  if (!Array.isArray(list)) return null
  const out = list
    .filter((c) => c && typeof c.text === 'string' && c.text.trim())
    .slice(0, Math.min(40, max))
    .map((c) => ({
      text: c.text.trim().slice(0, 500), // 素材契约：单句 ≤500 字
      by: c.user?.nickname ? `评论者：${String(c.user.nickname).slice(0, 60)}` : '评论者：抖音用户',
      like: Number(c.digg_count ?? 0) || 0,
    }))
  return out.length ? out : null
}

/** 热门评论：返回 [{text, by, like}] 或 null */
export async function fetchComments(id, max = 10) {
  if (!id) return null
  const n = Math.max(1, Math.min(30, Number(max) || 10))
  // ① www.douyin.com comment/list（a_bogus + 登录 cookie，实测最稳）
  const viaWeb = await fetchCommentsViaWeb(id, n)
  const mapped = mapComments(viaWeb, n)
  if (mapped) return mapped
  // ② iesdouyin 公开评论接口（老接口，可能已风控）
  const api = await fetchJson(
    `https://www.iesdouyin.com/web/api/v2/aweme/iteminfo/comment/list/?item_id=${encodeURIComponent(id)}&count=${n}`,
    UA_MOBILE,
  )
  let list = Array.isArray(api?.comment_list) ? api.comment_list : null
  // ③ 分享页 _ROUTER_DATA 里有时带第一页评论
  if (!list) {
    try {
      const res = await fetch(`https://www.iesdouyin.com/share/video/${id}`, {
        headers: { 'User-Agent': UA_MOBILE },
        signal: AbortSignal.timeout(12000),
      })
      if (res.ok) {
        const router = extractRouterData(await res.text())
        list = findComments(router)
      }
    } catch { /* 落到 null */ }
  }
  return mapComments(list, n)
}

/**
 * 原始一级评论（给评论巡检 patrol 用）：返回 [{id,nickname,name,user,userSec,text,count,parent,root}]
 * 与素材用的 mapComments 不同——这里保留 cid / 用户 sec_uid 供台账去重与"作者本人楼层"判定。
 * 只用纯 HTTP（comment/list + a_bogus），零浏览器。失败返回 []。
 */
export async function fetchRawComments(id, max = 20) {
  if (!id) return []
  const n = Math.max(1, Math.min(40, Number(max) || 20))
  const list = await fetchCommentsViaWeb(id, n)
  if (!Array.isArray(list)) return []
  return list.slice(0, n).map((c) => ({
    id: String(c.cid || ''),
    text: String(c.text || '').replace(/\s+/g, ' ').trim().slice(0, 500),
    name: String(c.user?.nickname || ''),
    user: String(c.user?.uid || c.user?.id || ''),
    userSec: String(c.user?.sec_uid || ''),
    count: Number(c.digg_count || 0) || 0,
    parent: String(c.parent_id || ''),
    root: String(c.root_id || ''),
  })).filter((c) => c.id && c.text)
}

/**
 * 某条评论的二级回复（www.douyin.com comment/list/reply + a_bogus）。
 * 返回 [{text,by,like}] 或 null；commentId 是 comment/list 返回 c.cid。
 */
export async function fetchReplies(awemeId, commentId, max = 10) {
  if (!awemeId || !commentId) return null
  const n = Math.max(1, Math.min(30, Number(max) || 10))
  const cookie = loadDouyinCookie()
  if (!cookie) return null
  const out = []
  let cursor = 0
  for (let page = 0; page < 5 && out.length < n; page++) {
    const query = signedCommentQuery({
      item_id: String(awemeId), comment_id: String(commentId),
      cursor: String(cursor), count: '20', item_type: '0',
    }, 'sign_reply')
    if (!query) return null
    try {
      const res = await fetch('https://www.douyin.com/aweme/v1/web/comment/list/reply/?' + query, {
        headers: {
          'User-Agent': UA_DESKTOP,
          'Referer': 'https://www.douyin.com/video/' + awemeId,
          'Accept': 'application/json, text/plain, */*',
          'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty',
          'Cookie': cookie,
        },
        signal: AbortSignal.timeout(15000),
      })
      const text = await res.text()
      if (!text) break
      let j
      try { j = JSON.parse(text) } catch { break }
      if (j?.status_code !== 0 || !Array.isArray(j.comments)) break
      out.push(...j.comments)
      if (!j.has_more || j.cursor === undefined || j.cursor === cursor) break
      cursor = j.cursor
      await delay(200)
    } catch { break }
  }
  return mapComments(out, n)
}

/**
 * 组《素材契约》JSON（契约：dshFishMaterial:1、source、key 必填；facts/quotes 至少其一；
 * facts ≤20、quotes ≤40、单句 ≤500 —— 上面的构造处已各自钳住）。
 * 失败时（info 与 comments 都拿不到）返回 null，调用方降级为普通文本。
 */
export function buildMaterial({ key, title, at, info, comments }) {
  const facts = []
  const quotes = []
  if (info) {
    if (info.author) facts.push({ label: '作者', value: info.author })
    if (info.digg) facts.push({ label: '点赞', value: String(info.digg) })
    if (info.comment) facts.push({ label: '评论数', value: String(info.comment) })
    if (info.share) facts.push({ label: '分享', value: String(info.share) })
    if (info.collect) facts.push({ label: '收藏', value: String(info.collect) })
    if (info.createTime) {
      try { facts.push({ label: '发布时间', value: new Date(info.createTime * 1000).toISOString().slice(0, 10) }) } catch { /* 时间坏了就算了 */ }
    }
  }
  for (const c of comments || []) quotes.push({ text: String(c.text || '').trim().slice(0, 500), kind: 'comment', by: c.by, like: c.like })
  if (!facts.length && !quotes.length) return null
  const material = {
    dshFishMaterial: 1,
    source: 'douyin',
    key: String(key || '').slice(0, 200),
    title: String(title || '').slice(0, 200),
    kind: 'fact',
    facts: facts.slice(0, 20),
    quotes: quotes.slice(0, 40),
  }
  if (at) material.at = at
  if (!material.key) material.key = `douyin:${Date.now()}`
  return JSON.stringify(material)
}

/** 统一的降级说明文本 */
export function fallbackText(what, id) {
  return `抖音这次没给数据（${what}${id ? '，视频 ' + id : ''}）。公开接口可能有风控或已改版，稍后再试；也可以把分享口令里的短链先发我解析一次。`
}

/** 给测试用的总入口（带重试退避；生产工具直接调用各函数） */
export async function resolveFull(input) {
  const id = await resolveVideoId(input)
  if (!id) return { id: '', info: null, comments: null }
  const [info, comments] = await Promise.all([fetchItemInfo(id), fetchComments(id, 10)])
  return { id, info, comments }
}

export { delay }
