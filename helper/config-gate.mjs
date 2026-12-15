/**
 * config-gate —— 抖音设置页所有控件的统一闸门读取器
 * ============================================================================
 * 背景：之前 B 站式全模块复刻时，一批控件「只存不用」——写进 browse-config.json
 * 却没有任何脚本读。本模块把 browse-config.json 里所有控件收敛到一个读取点，
 * 供各个脚本/工具调用，让每一项设置真正生效。
 *
 * 单一真相来源：~/.dsh/tools/douyin-creator/browse-config.json
 * 缺省值对齐设置页默认值；老配置缺字段时自动补齐，不破坏升级。
 *
 * 导出的检查函数都返回 {allowed:boolean, why?:string}，why 是给人看的一句话。
 * ============================================================================
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
export const CONFIG_FILE = join(ROOT, 'browse-config.json')

export const DEFAULTS = {
  topN: 4, deepRead: 6, seenDays: 7, maxFeedScrolls: 3, maxShareChats: 3,
  avoid: ['恐怖', '血腥', '鬼畜', '政治'],
  sources: ['feed', 'share', 'search'],
  avoidUps: [], minDuration: 0, danmaku: 0,
  online: { enabled: true, window: ['02:00', '23:00'] },
  video: { enabled: true, perDay: 5, frames: 9 },
  pace: { minIntervalMs: 800, jitterMs: 500 },
  sub: { enabled: false, read: 'page' },
  at: { enabled: false, scanEveryMin: 5, perDayMax: 20, others: true, ownerWake: true },
  owner: { uid: '', nickname: '', atInComment: true },
  comment: { enabled: false, perDay: 3, replyPerDay: 4, replyToReplies: true, scanEveryMin: 30, window: ['20:00', '23:00'] },
}

/** 读配置（缺字段补默认，坏文件用默认） */
export function loadConfig() {
  let cfg = {}
  try { cfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) || {} } catch { /* 用默认 */ }
  const out = { ...DEFAULTS, ...cfg }
  for (const k of ['online', 'video', 'pace', 'sub', 'at', 'owner', 'comment']) {
    out[k] = { ...(DEFAULTS[k] || {}), ...(cfg[k] || {}) }
  }
  // 兼容旧的 commentPolicy 单开关：comment.enabled 未显式设置时按它推导
  if (out.comment.enabled === undefined && cfg.commentPolicy === 'off') out.comment.enabled = false
  return out
}

/** 本地时区 HH:MM → 分钟，跨零点支持；无有效配置返回 null（视为不限） */
function parseWindow(win) {
  if (!Array.isArray(win) || win.length < 2) return null
  const m = (v) => { const x = String(v ?? '').match(/^(\d{1,2}):(\d{2})$/); return x ? (+x[1]) * 60 + (+x[2]) : null }
  const a = m(win[0]), b = m(win[1])
  if (a === null || b === null) return null
  return { a, b }
}

/** 当前时间是否落在时段内（跨零点 a>b 表示隔夜） */
export function inWindow(win, now = new Date()) {
  const w = parseWindow(win)
  if (!w) return true
  const cur = now.getHours() * 60 + now.getMinutes()
  return w.a <= w.b ? (cur >= w.a && cur < w.b) : (cur >= w.a || cur < w.b)
}

/** 总开关 + 上网时段：抖音版块所有功能的公共闸门 */
export function onlineGate(now = new Date(), cfg = loadConfig()) {
  if (cfg.online.enabled === false) return { allowed: false, why: '主人关掉了「允许她上网」——抖音版块整个停用了' }
  if (!inWindow(cfg.online.window, now)) return { allowed: false, why: '现在不在主人设定的上网时段内' }
  return { allowed: true }
}

/** 看画面闸门（总开关 + 上网时段 + 看画面开关 + 每天看几条） */
export function videoGate(countToday = 0, cfg = loadConfig()) {
  const g = onlineGate(new Date(), cfg)
  if (!g.allowed) return g
  if (cfg.video.enabled === false) return { allowed: false, why: '主人关掉了「允许看视频画面」' }
  const per = Math.max(0, Number(cfg.video.perDay ?? 0))
  if (per <= 0) return { allowed: false, why: '主人设的「每天看几条画面」是 0' }
  if (countToday >= per) return { allowed: false, why: `今天的看画面配额用完了（${countToday}/${per}）` }
  return { allowed: true }
}

/** 评论闸门（总开关 + 上网时段 + 评论权限 + 时段 + 配额 + 回复许可） */
export function commentGate({ isReply = false, countToday = 0, replyCountToday = 0 } = {}, cfg = loadConfig()) {
  const g = onlineGate(new Date(), cfg)
  if (!g.allowed) return g
  const cm = cfg.comment || {}
  if (cm.enabled !== true) return { allowed: false, why: '主人没开评论权限——她现在不能在评论区说话' }
  if (isReply && cm.replyToReplies === false) return { allowed: false, why: '主人关掉了「允许回复别人」' }
  if (!inWindow(cm.window)) return { allowed: false, why: '现在不在主人设定的评论时段内' }
  if (!isReply && countToday >= Math.max(0, Number(cm.perDay ?? 0))) return { allowed: false, why: '今天的评论配额用完了' }
  if (isReply && replyCountToday >= Math.max(0, Number(cm.replyPerDay ?? 0))) return { allowed: false, why: '今天的回复配额用完了' }
  return { allowed: true }
}

/** 请求节奏：两次请求之间应等多久（ms），供采集脚本 sleep */
export function paceDelay(cfg = loadConfig()) {
  const p = cfg.pace || {}
  const min = Math.max(0, Number(p.minIntervalMs ?? 0))
  const jitter = Math.max(0, Number(p.jitterMs ?? 0))
  return min + Math.floor(Math.random() * (jitter + 1))
}

/** 过滤候选：关键词黑名单 + 作者黑名单 + 最短时长（时长字段无则放过） */
export function passFilters(item, cfg = loadConfig()) {
  const title = String(item?.title || '')
  const author = String(item?.author || '')
  const avoid = Array.isArray(cfg.avoid) ? cfg.avoid : []
  if (avoid.some(k => (title + author).includes(k))) return false
  const avoidUps = Array.isArray(cfg.avoidUps) ? cfg.avoidUps : []
  if (avoidUps.some(id => author === id || title.includes(id))) return false
  const min = Number(cfg.minDuration || 0)
  if (min > 0 && item && item.duration > 0 && Number(item.duration) < min) return false
  return true
}
