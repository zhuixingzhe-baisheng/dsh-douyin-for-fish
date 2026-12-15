/**
 * comments-http —— 纯 HTTP 读评论 / 读评论回复（带 a_bogus 签名）
 * 供 browse.mjs 的 deepRead（每条读几条热评）与回复扫描使用。
 * 复用同目录 douyin-sign.cjs 的 sign_datail / sign_reply。
 */
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = dirname(fileURLToPath(import.meta.url))
const STATE_FILE = join(ROOT, 'creator-state.json')
const HTTP_CONFIG = join(ROOT, 'http-config.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'

function cookieAndUa() {
  let cookie = '', ua = UA
  try {
    const cfg = JSON.parse(readFileSync(HTTP_CONFIG, 'utf8'))
    cookie = String(cfg.cookie || '').trim()
    if (cfg.userAgent) ua = String(cfg.userAgent)
  } catch {}
  if (!cookie) {
    try {
      const st = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
      const seen = new Map()
      for (const c of (st.cookies || [])) {
        if (!/douyin\.com$/.test(String(c.domain || '').replace(/^\./, ''))) continue
        seen.set(c.name, `${c.name}=${c.value}`)
      }
      cookie = [...seen.values()].join('; ')
    } catch {}
  }
  return { cookie, ua }
}

function signer() {
  try { return require('./douyin-sign.cjs') } catch { return null }
}

function signedQuery(extra, ua, fn) {
  const s = signer()
  if (!s || typeof s[fn] !== 'function') return null
  let sVid = ''
  try {
    const { cookie } = cookieAndUa()
    const m = cookie.match(/(?:^|;\s*)s_v_web_id=([^;]+)/)
    sVid = m ? m[1] : ''
  } catch {}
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
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
  try { return q + '&a_bogus=' + encodeURIComponent(String(s[fn](q, ua))) } catch { return null }
}

async function fetchList(extra, max, fn, videoId) {
  const { cookie, ua } = cookieAndUa()
  if (!cookie) return []
  const out = []
  let cursor = 0
  for (let page = 0; page < 4 && out.length < max; page++) {
    const q = signedQuery({ ...extra, cursor: String(cursor), count: '20', item_type: '0' }, ua, fn)
    if (!q) break
    try {
      const r = await fetch('https://www.douyin.com/aweme/v1/web/comment/list/?' + q, {
        headers: {
          'User-Agent': ua,
          'Referer': 'https://www.douyin.com/video/' + videoId,
          'Accept': 'application/json, text/plain, */*',
          'Cookie': cookie,
        },
        signal: AbortSignal.timeout(15000),
      })
      const text = await r.text()
      if (!text) break
      const j = JSON.parse(text)
      if (j?.status_code !== 0 || !Array.isArray(j.comments)) break
      out.push(...j.comments)
      if (!j.has_more || j.cursor === undefined || j.cursor === cursor) break
      cursor = j.cursor
      await new Promise(r => setTimeout(r, 250))
    } catch { break }
  }
  return out
}

/** 一级热评：返回 [{text, digg_count, nickname, cid}] */
export async function fetchTopComments(videoId, max = 6) {
  const list = await fetchList({ aweme_id: String(videoId) }, max, 'sign_datail', videoId)
  return list.slice(0, max).map(c => ({
    text: String(c.text || '').replace(/\s+/g, ' ').trim(),
    digg: Number(c.digg_count || 0),
    nickname: String(c.user?.nickname || ''),
    cid: String(c.cid || ''),
  })).filter(c => c.text)
}

/** 某条评论的二级回复 */
export async function fetchReplies(videoId, commentId, max = 6) {
  const list = await fetchList({ aweme_id: String(videoId), comment_id: String(commentId) }, max, 'sign_reply', videoId)
  return list.slice(0, max).map(c => ({
    text: String(c.text || '').replace(/\s+/g, ' ').trim(),
    digg: Number(c.digg_count || 0),
    nickname: String(c.user?.nickname || ''),
    cid: String(c.cid || ''),
  })).filter(c => c.text)
}
