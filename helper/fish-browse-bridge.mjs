/**
 * fish-browse-bridge —— 把抖音"逛到的"写成大肥鱼(fish)原生 browse 事件
 * ============================================================================
 * 不碰 fish 源码、不 import fish 内部模块：直接用 node fs 以 a+ 追加合法 JSON 行到
 * events.jsonl（fish 的 store.js 读侧只认有 id 的对象，readEventFile 逐行 JSON.parse）。
 *
 * 写两类 meta 事件（fish 的 read 侧语义）：
 *   browsed:<作品号>              —— 供 fish 原生 gather 去重（browse.js browsedBvids slice(8)）
 *   browse:<YYYY-MM-DD> [{...}]   —— 进 pendingGlances 便条队列，鱼醒来能"翻到"
 *
 * 每条 item 的 bvid 放抖音作品号（fish 的 videoUrl() 只认 BV 号，所以便条里没有可点
 * 链接，但 browseDigestLine 会把这个号原样念出来，她拿到后可用 douyin_open 打开）。
 * title 末尾带工具提示——"想看用 douyin_open"，是说明不是指令。
 *
 * 闸门来自自己的 gate-config.json（设置页可配）：enabled / perDay / window / respectFish。
 *   respectFish=true（默认）叠加 fish 原生闸门（bili.enabled / browse.enabled / perDay /
 *   window、browseCountToday）：自己的 perDay 取更严值、window 覆盖 fish；
 *   respectFish=false 则完全用自己的，不读 fish 配置。
 * 复用 fish 原生的便条队列、翻一翻，不改一个字节的 fish 源码。
 *
 * 用法：node fish-browse-bridge.mjs [--dry-run] [--force]
 *   --dry-run  只读：跑 browse --machine、读配额、算闸门，不写事件（验证用）
 *   --force    忽略配额/时段（手动补一次用）
 * 永不抛出：失败输出一行 {ok:false,...}，由定时器记录，不影响下次。
 * ============================================================================
 */
import { existsSync, readFileSync, appendFileSync, openSync, fstatSync, readSync, closeSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadConfig, onlineGate } from './config-gate.mjs'
import { randomBytes } from 'node:crypto'

const ROOT = dirname(fileURLToPath(import.meta.url))
const FISH_HOME = process.env.DSH_FISH_HOME || join(process.env.HOME || process.env.USERPROFILE || '', '.dsh-fish')
const EVENTS = join(FISH_HOME, 'events.jsonl')
const CONFIG = join(FISH_HOME, 'config.json')
const GATE_FILE = join(ROOT, 'gate-config.json')
const BROWSE = join(ROOT, 'browse.mjs')
const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')
const FORCE = args.includes('--force')
const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

/** 本地时区 YYYY-MM-DD（照抄 fish settings.js:1271 dateKey） */
function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
/** inWindow（照抄 fish settings.js:1255-1267） */
function inWindow(cfg, d = new Date()) {
  const windows = Array.isArray(cfg?.windows) && cfg.windows.length ? cfg.windows
    : Array.isArray(cfg?.window) && cfg.window.length ? [cfg.window] : []
  if (!windows.length) return true
  const cur = d.getHours() * 60 + d.getMinutes()
  return windows.some(([a, b]) => {
    const [sh, sm] = String(a).split(':').map(Number)
    const [eh, em] = String(b).split(':').map(Number)
    const start = (Number(sh) || 0) * 60 + (Number(sm) || 0)
    const end = (Number(eh) || 0) * 60 + (Number(em) || 0)
    return start <= end ? cur >= start && cur <= end : cur >= start || cur <= end
  })
}
/** ULID 风格唯一 id（fish 事件 id 形如 ev_01M9R0FT...；read 侧只要求非空字符串） */
function newId() {
  const t = Date.now().toString(36).toUpperCase().padStart(10, '0')
  const r = randomBytes(8).toString('hex').toUpperCase().slice(0, 16)
  return 'ev_' + t + r
}
/** a+ 追加一行，末尾非 \n 先补 \n（照抄 fish store.js:319 appendLine） */
function appendLine(file, line) {
  const fh = openSync(file, 'a+')
  try {
    const size = fstatSync(fh).size
    let glued = false
    if (size > 0) {
      const buf = Buffer.alloc(1)
      const n = readSync(fh, buf, 0, 1, size - 1)
      glued = n === 1 && buf[0] !== 0x0a
    }
    appendFileSync(fh, (glued ? '\n' : '') + line + '\n', 'utf8')
  } finally { closeSync(fh) }
}
/** 读现有事件（逐行 JSON.parse，只认有 id 的对象——同 fish readEventFile） */
function readEvents() {
  if (!existsSync(EVENTS)) return []
  const out = []
  for (const line of readFileSync(EVENTS, 'utf8').split('\n')) {
    const s = line.trim()
    if (!s) continue
    try { const ev = JSON.parse(s); if (ev && typeof ev === 'object' && ev.id) out.push(ev) } catch { /* 跳过坏行 */ }
  }
  return out
}
function meta(text, ts) {
  return { id: newId(), v: 1, ts, day: 0, stage: 1, type: 'meta', source: 'system',
    text, refs: [], verdict: null, confidence: 0.5, flags: [] }
}

/**
 * 让已经在便条里摆过的抖音作品退出积压队列。
 *
 * 为什么需要：fish 的 parseDigestLine（whatseen.js:467）只认 BV 号，抖音的数字作品号
 * 全被滤掉 → digest: 里明明念过的作品，fish 从没算作"已摆过" → 最早那一批永远卡在
 * pendingGlances 队首反复出现，新的刷不到。judged: 标记（whatseen.js:72）不挑 ID 格式，
 * 用它补一笔"已摆过"，让队列按批次轮换。不碰 fish 源码。
 */
function retireSurfaced(events) {
  const surfaced = new Set()
  for (const e of events) {
    if (e?.type !== 'meta' || typeof e.text !== 'string' || !e.text.startsWith('digest:')) continue
    // digest:<日期> <id>... —— 跳过日期，只收纯数字作品号
    for (const tok of e.text.slice(7).trim().split(/\s+/).slice(1)) {
      if (/^\d{10,25}$/.test(tok)) surfaced.add(tok)
    }
  }
  const judged = new Set()
  for (const e of events) {
    if (e?.type !== 'meta' || typeof e.text !== 'string' || !e.text.startsWith('judged:')) continue
    judged.add(e.text.slice(7).trim().split(/\s+/)[0])
  }
  return [...surfaced].filter(id => !judged.has(id))
}

try {
  const dk = dateKey()
  const events = readEvents()

  // 先把"摆过但 fish 没算已摆"的抖音号划掉（治本；闸门关着也照做，只是清理队列）
  const retired = retireSurfaced(events)
  if (!DRY && retired.length) {
    const ts0 = new Date().toISOString()
    for (const id of retired) appendLine(EVENTS, JSON.stringify(meta('judged:' + id, ts0)))
  }

  // 总开关 + 上网时段：主人关掉「允许她上网」时，连一趟自动刷都不跑
  if (!FORCE) {
    const g = onlineGate(new Date(), loadConfig())
    if (!g.allowed) emit({ ok: false, note: g.why, retired: retired.length })
  }

  // ---- 自己的闸门配置（设置页可写；缺失即沿用旧默认：跟随 fish）----
  const GATE_DEFAULTS = { enabled: true, perDay: 1, window: ['02:00', '23:00'], respectFish: true }
  let gate = { ...GATE_DEFAULTS }
  try { if (existsSync(GATE_FILE)) gate = { ...gate, ...JSON.parse(readFileSync(GATE_FILE, 'utf8')) } } catch { /* 用默认 */ }

  // ---- 闸门（--force 全跳过）----
  if (!FORCE) {
    const respectFish = gate.respectFish !== false
    // 自己的总开关
    if (gate.enabled === false) emit({ ok: false, note: '自动刷已关（闸门.enabled=false）', retired: retired.length })

    // 读 fish 配置（仅 respectFish=true 时作为约束叠加）
    let config = null, bw = {}
    if (respectFish && existsSync(CONFIG)) {
      try { config = JSON.parse(readFileSync(CONFIG, 'utf8')); bw = config?.browse || {} } catch { /* fish 配置坏则忽略 */ }
    }
    if (respectFish) {
      if (config?.bili?.enabled === false) emit({ ok: false, note: 'fish 现在上不了网（bili.enabled=false）', retired: retired.length })
      if (bw.enabled === false) emit({ ok: false, note: 'fish 的自动刷没开（browse.enabled=false）', retired: retired.length })
    }

    // perDay：自己的次数；respectFish 时取两者更严（fish perDay>0 才参与）
    let perDay = Math.max(0, Number(gate.perDay ?? 1))
    if (respectFish) {
      const fishPerDay = Number(bw.perDay ?? 0)
      if (fishPerDay > 0) perDay = Math.min(perDay, fishPerDay)
    }
    if (!(perDay > 0)) emit({ ok: false, note: '今天没给次数（闸门次数=0）', retired: retired.length })

    // window：自己的时段优先；没有才回退 fish
    let win = Array.isArray(gate.window) && gate.window.length ? gate.window
      : respectFish ? (Array.isArray(bw.window) ? bw.window : config?.window) : null
    if (win && !inWindow({ window: win })) emit({ ok: false, note: '不在上网时段', retired: retired.length })

    // browseCountToday：数 text 以 browse: 开头且含今日 dk 的事件（含抖音+B站，沿用 fish 口径）
    const count = events.filter(e => e?.type === 'meta' && typeof e.text === 'string' &&
      e.text.startsWith('browse:') && e.text.includes(dk)).length
    if (count >= perDay) emit({ ok: false, note: `今天的次数用完了（${count}/${perDay}）` })
  }

  // ---- 跑 browse.mjs --machine 拿结构化条目 ----
  if (!existsSync(BROWSE)) emit({ ok: false, note: 'browse.mjs 不存在：' + BROWSE })
  const nodeBin = process.execPath
  const r = spawnSync(nodeBin, [BROWSE, '--machine'], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 })
  const out = String(r.stdout || '').trim().split('\n').filter(Boolean).pop() || ''
  let parsed = null
  try { parsed = JSON.parse(out) } catch { emit({ ok: false, note: 'browse.mjs 输出解析失败：' + out.slice(0, 200) }) }
  if (!parsed?.ok || !Array.isArray(parsed.picks) || !parsed.picks.length) {
    emit({ ok: true, wrote: 0, retired: retired.length, note: parsed?.note || '这次没逛到可写的（' + String(parsed?.error || '').slice(0, 120) + '）' })
  }

  // ---- 去重：已 browsed: 或已在 browse: 队列里的作品号不再写 ----
  const known = new Set()
  for (const e of events) {
    if (e?.type !== 'meta' || typeof e.text !== 'string') continue
    if (e.text.startsWith('browsed:')) known.add(e.text.slice(8).trim())
    if (e.text.startsWith('browse:') || e.text.startsWith('browse-more:')) {
      const sp = e.text.indexOf(' ')
      if (sp < 0) continue
      try { for (const it of JSON.parse(e.text.slice(sp + 1))) if (it?.bvid) known.add(String(it.bvid)) } catch { /* 跳过坏行 */ }
    }
  }
  const fresh = parsed.picks.filter(p => p?.bvid && !known.has(String(p.bvid)))
  if (!fresh.length) emit({ ok: true, wrote: 0, retired: retired.length, note: '这批都在队列里了，没重复写' })

  // ---- 写事件：每条 browsed:<id> + 一条 browse:<dk> [slim] ----
  const ts = new Date().toISOString()
  if (DRY) {
    emit({ ok: true, dryRun: true, wouldWrite: fresh.length, dk, retired: retired.length,
      retireIds: retired, sample: fresh.slice(0, 3).map(p => ({ bvid: p.bvid, title: p.title })) })
  }
  for (const p of fresh) appendLine(EVENTS, JSON.stringify(meta('browsed:' + String(p.bvid), ts)))
  const slim = fresh.slice(0, 20).map(p => ({
    bvid: String(p.bvid), title: String(p.title || '').slice(0, 80), up: String(p.up || '').slice(0, 40),
    duration: Number(p.duration) || 0, view: Number(p.view) || 0, pic: String(p.pic || '').slice(0, 200),
  }))
  appendLine(EVENTS, JSON.stringify(meta('browse:' + dk + ' ' + JSON.stringify(slim), ts)))
  emit({ ok: true, wrote: fresh.length, browsedEvents: fresh.length, dk, retired: retired.length,
    ids: fresh.slice(0, 5).map(p => p.bvid) })
} catch (e) {
  emit({ ok: false, note: '桥接异常：' + String(e?.message ?? e).slice(0, 200) })
}
