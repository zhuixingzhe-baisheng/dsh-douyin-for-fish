/**
 * douyin-for-fish —— lib/creator.mjs
 * ============================================================================
 * 创作者通道：通过抖音开放平台官方 CLI（douyin-open-cli）读取自己的账号数据。
 * 移植自 dsh-bilibili-dafeiyu workbench/douyin.py 的 JS 版，fish 合规改造：
 *   - 子进程短命令 + 30s 超时（非驻留，规则 §1.11）
 *   - 账号指纹 = open_id 的 sha256（不存原始 id），每个写读操作前后核对
 *   - 永不抛错给宿主；失败降级为说明文本
 * CLI 路径解析：PATH → %LOCALAPPDATA%\douyin-open-cli\bin\（官方安装器默认位置）
 * ============================================================================
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const CLI_NAME = 'douyin-open-cli'
const TIMEOUT_MS = 30000

export function resolveCli(env = process.env) {
  const local = join(env.LOCALAPPDATA || '', CLI_NAME, 'bin', CLI_NAME + (process.platform === 'win32' ? '.exe' : ''))
  if (existsSync(local)) return local
  return CLI_NAME // 交给 PATH
}

/** 跑一条 CLI 命令，返回解析后的 {ok,data} 或抛 {code,message}（调用方兜住） */
export function cliRun(cliPath, args, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = execFile(cliPath, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) return resolve({ error: { message: err.message?.slice(0, 200) || 'CLI 运行失败' } })
      let obj = null
      try { obj = JSON.parse(stdout) } catch { return resolve({ error: { message: 'CLI 返回数据格式异常' } }) }
      resolve(obj)
    })
    child.on('error', () => resolve({ error: { message: 'CLI 无法启动' } }))
  })
}

/** 账号指纹：auth status → open_id 的 sha256；未登录返回 '' */
export async function accountFingerprint(cliPath) {
  const res = await cliRun(cliPath, ['auth', 'status'])
  const d = res?.data
  if (!d || d.logged_in !== true || !d.open_id) return ''
  return createHash('sha256').write(String(d.open_id)).digest('hex')
}

/** 校验某 scope 是否在授权里；缺失返回 missing 说明 */
export function scopeCheck(statusData, scope) {
  if (!statusData) return 'CLI 未响应'
  if (statusData.logged_in !== true) return '抖音授权未完成'
  const missing = statusData.missing_scopes || []
  if (scope && missing.includes(scope)) return `抖音账号尚未授权 ${scope}`
  return ''
}

/** 作品列表信封 → 行数组（容忍 ItemIds/AwemeList/list 等格式，移植 douyin.py object_rows） */
export function objectRows(data, favorites = false) {
  if (!data || typeof data !== 'object') throw new Error('抖音返回了尚未识别的作品数据')
  for (const key of ['ItemIds', 'ItemIDs', 'item_ids']) {
    if (Array.isArray(data[key])) return data[key].map((item) => ({ item_id: item }))
  }
  if (favorites && Array.isArray(data.favorites)) return data.favorites
  for (const key of ['VideoList', 'AwemeList', 'ItemList', 'List', 'video_list', 'aweme_list', 'item_list', 'list', 'items', 'videos']) {
    if (Array.isArray(data[key])) return data[key]
  }
  for (const key of ['data', 'Data']) {
    if (data[key] && typeof data[key] === 'object') return objectRows(data[key], favorites)
  }
  throw new Error('抖音返回了尚未识别的作品列表格式')
}

export function validId(value) {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && Number(value) <= 2 ** 63 - 1
}

/** 行 → {id,title,url} 投影；缺可验证编号的行返回 null（调用方整批拒绝） */
export function projection(row) {
  if (!row || typeof row !== 'object') return null
  const key = ['aweme_id', 'item_id', 'video_id', 'AwemeId', 'AwemeID', 'ItemId', 'ItemID', 'VideoId', 'VideoID']
    .map((k) => row[k]).find((v) => v != null && String(v) !== '')
  const id = String(key ?? '')
  if (!validId(id)) return null
  const title = ['desc', 'title', 'Desc', 'Title', 'Description'].map((k) => row[k]).find((v) => typeof v === 'string') || ''
  return { id, title: title.slice(0, 500), url: 'https://www.douyin.com/video/' + id }
}

/** 作品列表（含收藏）→ 投影数组；任何一行缺编号则整批抛错（照抄原设计：宁可不写也不脏） */
export function projectAll(rows, favorites = false) {
  const items = rows.map((r) => projection(r))
  if (items.some((x) => x === null)) throw new Error('有作品缺少可验证的编号，本次不返回数据')
  return items
}

/** 作品清单 → 素材 JSON（facts：总数 + 每条作品一条；无 quotes） */
export function worksMaterial(items, kindLabel) {
  const facts = [{ label: kindLabel + '数量', value: String(items.length) }]
  for (const it of items.slice(0, 19)) facts.push({ label: (it.title || '无标题').slice(0, 80), value: it.url })
  return JSON.stringify({
    dshFishMaterial: 1,
    source: 'douyin',
    key: 'douyin:creator:' + kindLabel + ':' + new Date().toISOString().slice(0, 10),
    title: '我的抖音' + kindLabel,
    kind: 'fact',
    facts,
  })
}
