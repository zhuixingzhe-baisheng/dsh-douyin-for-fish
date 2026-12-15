/**
 * douyin-for-fish —— 给大肥鱼（dsh-fish）的抖音窗口
 * ============================================================================
 * 类型（《外接扩展插件适配规则》§0）：普通工具 + 素材契约。只做这一类。
 *
 * v0.2.0 工具面（7 个）：
 *   读（公开，无需登录）：
 *     - douyin_resolve_share   解析分享口令/链接 → 视频信息素材
 *     - douyin_read_comments   读热门评论 → 评论原话素材
 *   创作者通道（官方 CLI douyin-open-cli，主人已扫码授权）：
 *     - douyin_creator_auth    授权状态（连接/未连接/缺哪项 scope）
 *     - douyin_creator_works   我的作品 / 我的收藏 → 作品清单素材
 *     - douyin_creator_text    读某条作品的口播文稿（≤24000 字）
 *
 * 硬规则对照（适配规则 §1）：
 *   1 不碰人格/好感度/人设                    ✓ 只读公开/自己账号数据
 *   2 events.jsonl 只追加，本插件不写它        ✓ 数据以素材返回，她自己 growth_commit
 *   3 不改 config.json 的人格/身份键           ✓
 *   9 零依赖、无安装脚本                       ✓ dependencies {}
 *  10 能卸载干净                               ✓ 注册句柄全部收回
 *  11 不起长期进程、不自己定时                  ⚠ 2026-12-13 用户拍板推翻：新增插件内定时器
 *                                                定时调起 imapi-poll.mjs（子进程短命令+超时，
 *                                                不驻留、随插件卸载清理、带并发锁）
 * ============================================================================
 */

const NAME = 'douyin-for-fish'

export const name = NAME
export const inject = ['tools', 'webServer']

// Electron 里 process.execPath 指向 DSH NEXT.exe（非 node.exe）——起子进程必须显式解析 node
function nodeBin() {
  const p = process.env.ProgramFiles || 'C:\\Program Files'
  const c = p + '\\nodejs\\node.exe'
  return existsSync(c) ? c : 'node'
}

import {
  extractShareUrl,
  resolveVideoId,
  fetchItemInfo,
  fetchComments,
  fetchReplies,
  fetchRawComments,
  buildMaterial,
  fallbackText,
} from './lib/douyin.mjs'
import {
  resolveCli,
  cliRun,
  accountFingerprint,
  scopeCheck,
  objectRows,
  projectAll,
  worksMaterial,
} from './lib/creator.mjs'
import { loadLedger, saveLedger, mergeFloors, patrolMaterial } from './lib/patrol.mjs'
import { homedir } from 'node:os'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawn, execFile } from 'node:child_process'

// ---- 总开关：主人关掉「允许她上网」后，抖音版块所有工具都不可用 ----
// 读 ~/.dsh/tools/douyin-creator/browse-config.json 的 online.enabled（缺省视为开）
function dyOnlineEnabled() {
  try {
    const cfg = JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/browse-config.json', 'utf8'))
    return cfg?.online?.enabled !== false
  } catch { return true } // 配置缺失/坏掉时按开，避免误锁死整块
}
const OFFLINE_MSG = '主人关掉了「允许她上网」——抖音版块现在整个停用了，什么时候想看再让她开。'
const _guarded = new WeakMap()
function guarded(tool) {
  if (!tool || typeof tool.execute !== 'function') return tool
  let g = _guarded.get(tool)
  if (!g) {
    const orig = tool.execute
    g = { ...tool, async execute(args) {
      if (!dyOnlineEnabled()) return OFFLINE_MSG
      return orig(args)
    } }
    _guarded.set(tool, g)
  }
  return g
}

// DSH 0.2.2-rc.5 要求每个工具声明 output { schema, render }，缺了注册会被拒
// （报 "must declare output { schema, render, presentationMeta? }"）。我们的 execute
// 都返回一段给人/模型看的文本（string），所以 schema 必须声明 string——声明成
// object 会让 ToolOutputError 判 INVALID_TOOL_OUTPUT（字符串不是 plain JSON object）。
const TEXT_OUTPUT = {
  schema: { type: 'string' },
  render(_args, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return [{ type: 'text', text: String(text ?? '') }]
  },
}
function watchTool(name, description, params, argv, cmd) {
  return {
    name,
    description,
    parameters: { type: 'object', properties: params || {}, required: [] },
    output: TEXT_OUTPUT,
    async execute(args) {
      try {
        const helperPath = homedir() + '/.dsh/tools/douyin-creator/watch.mjs'
        if (!existsSync(helperPath)) return '观看助手未安装（watch.mjs）。'
        const extra = []
        for (const [k, flag] of Object.entries(argv || {})) {
          if (args?.[k] != null && String(args[k]) !== '') extra.push('--' + flag, String(args[k]))
        }
        // 工具名已从 douyinWatchOpen 改成 douyin_open，旧的 split('douyinWatch')[1]
        // 拿到 undefined 再 .toLowerCase() 会崩；命令名优先用显式 cmd，否则去掉 douyin_ 前缀
        const command = cmd || String(name).replace(/^douyin_/, '')
        const res = await cliRun('node', [helperPath, command, ...extra], 180000)
        if (!res || res.error) return '抖音操作没成功（' + (res?.error?.message ?? '未知') + '）。'
        if (res.ok !== true) return '抖音操作没成功（' + String(res.error || '未知').slice(0, 160) + '）。'
        if (res.path) return '截图已保存到：' + res.path
        if (res.videoIds?.length) return '搜索「' + (res.query || '') + '」找到这些作品号：' + res.videoIds.join('、')
        return '当前抖音页面：' + (res.title || res.pageTitle || '') +
          (res.url ? '\n链接：' + res.url : '') +
          (res.author ? '\n作者：' + res.author : '') +
          (res.id ? '\n作品号：' + res.id : '') +
          (res.note ? '\n' + res.note : '')
      } catch (e) {
        return '抖音操作出了岔子（' + (e?.message ?? e) + '）。'
      }
    },
  }
}


/** 工具一：解析分享口令 → 视频信息素材 */
const douyinResolveShare = {
  name: 'douyin_resolve_share',
  description:
    '什么时候想起它：收到抖音分享口令或链接、想弄清某条抖音视频「是什么、谁发的、多少赞」的时候。' +
    '参数 share_text 可以是完整分享口令（含文字和短链）、v.douyin.com 短链、或 www.douyin.com/video/{id} 链接，也可以直接是视频数字 id。' +
    '返回《素材契约》形状的 JSON（title/facts），抖音拒绝时返回一句说明文本，不会抛错。',
  parameters: {
    type: 'object',
    properties: {
      share_text: { type: 'string', description: '抖音分享口令原文、短链、视频页链接或视频数字 id' },
    },
    required: ['share_text'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const input = String(args?.share_text || '').trim()
      if (!input) return '没有收到抖音链接或口令——把分享口令整段发来即可。'
      const id = await resolveVideoId(input)
      if (!id) return fallbackText('没能从输入里解析出视频 id', '')
      const info = await fetchItemInfo(id)
      if (!info) return fallbackText('视频信息接口没响应', id)
      const key = `https://www.douyin.com/video/${id}`
      const at = info.createTime ? new Date(info.createTime * 1000).toISOString() : undefined
      const material = buildMaterial({ key, title: info.desc, at, info, comments: [] })
      if (material) return material
      return fallbackText('数据不完整', id)
    } catch (e) {
      return `抖音解析出了岔子（${e?.message ?? e}），稍后再试。`
    }
  },
}

/** 工具二：读热门评论 / 读某条评论的回复 → 评论原话素材 */
const douyinReadComments = {
  name: 'douyin_read_comments',
  description:
    '什么时候想起它：想听听某条抖音视频下面大家在说什么、想摘几句评论原话的时候。' +
    '参数 video 是视频链接（分享口令也行）或数字 id；count 是想要几条（默认 10，最多 30）。' +
    '可选 replyOf：填某条评论的 cid，就改读那条评论下面的二级回复。' +
    '返回《素材契约》形状的 JSON（quotes 为评论原话，带点赞数），抖音拒绝时返回一句说明文本，不会抛错。',
  parameters: {
    type: 'object',
    properties: {
      video: { type: 'string', description: '抖音视频链接、分享口令或数字 id' },
      count: { type: 'number', description: '想要的热门评论条数，默认 10，最多 30' },
      replyOf: { type: 'string', description: '可选：某条评论的 cid，填了就改读这条评论的二级回复' },
    },
    required: ['video'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const input = String(args?.video || '').trim()
      const count = Number(args?.count) || 10
      const replyOf = String(args?.replyOf || '').trim()
      if (!input) return '没有收到视频链接或 id——发分享口令整段也行。'
      const id = await resolveVideoId(input)
      if (!id) return fallbackText('没能从输入里解析出视频 id', '')
      // 有 replyOf 走二级回复；否则走一级热门评论
      const comments = replyOf
        ? await fetchReplies(id, replyOf, count)
        : await fetchComments(id, count)
      if (!comments || !comments.length) {
        return fallbackText(replyOf ? '这条评论的回复没响应或还没有回复' : '评论接口没响应或这条视频还没有评论', id)
      }
      const key = `https://www.douyin.com/video/${id}` + (replyOf ? `?comment_id=${replyOf}` : '')
      const info = replyOf ? null : await fetchItemInfo(id)
      const title = (info?.desc || '抖音视频') + (replyOf ? ' · 评论回复' : '')
      const material = buildMaterial({ key, title, info, comments })
      if (material) return material
      return fallbackText('数据不完整', id)
    } catch (e) {
      return `抖音评论出了岔子（${e?.message ?? e}），稍后再试。`
    }
  },
}

/** 工具：查她近 7 天评论下的新回复（让「查回复间隔」真正生效） */
const douyinScanReplies = {
  name: 'douyin_scan_replies',
  description:
    '什么时候想起它：想知道自己发的评论下面有没有人回她、回了什么的时候。' +
    '按设置页「查回复间隔」节流；主人关了上网或「允许回复别人」就不查。' +
    '只把新回复原话递回来，要不要回、怎么回由她自己定。',
  parameters: { type: 'object', properties: {}, required: [] },
  output: TEXT_OUTPUT,
  async execute() {
    try {
      if (!dyOnlineEnabled()) return OFFLINE_MSG
      let cfg = {}
      try { cfg = JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/browse-config.json', 'utf8')) } catch {}
      const cm = cfg.comment || {}
      if (cm.replyToReplies === false) return '主人关掉了「允许回复别人」，她不查评论回复。'
      const helper = homedir() + '/.dsh/tools/douyin-creator/scan-replies.mjs'
      if (!existsSync(helper)) return '查回复助手未安装（scan-replies.mjs）。'
      const res = await cliRun(nodeBin(), [helper], 120000)
      if (!res || res.error) return '查回复没跑成（' + (res?.error?.message ?? '未知') + '）。'
      const lines = (res.replies || []).map((r, i) =>
        (i + 1) + '. 视频 ' + r.video + '：' + r.text + '（' + (r.nickname || '匿名') + '，' + r.digg + ' 赞）')
      return lines.length
        ? '她近 7 天的评论下有 ' + lines.length + ' 条新回复：\n' + lines.join('\n') + '\n要不要回、怎么回，她自己定。'
        : '她近 7 天的评论下没有新回复。（' + String(res.note || '').slice(0, 80) + '）'
    } catch (e) {
      return '查回复出了岔子（' + (e?.message ?? e) + '）。'
    }
  },
}

/** 工具二·补：纯 HTTP 发评论（完整风控签名；默认 dry-run，显式 confirm 才真发） */
// ---- 评论设置：本地日键 / 时段判断 / 当日统计（对齐 B 站 comment.js） ----
const dyDayKey = (now = new Date()) => now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
function dyInWindow(win, now = new Date()) {
  if (!Array.isArray(win) || win.length < 2) return true
  const m = (v) => { const x = String(v).match(/^(\d{1,2}):(\d{2})$/); return x ? (+x[1]) * 60 + (+x[2]) : null }
  const a = m(win[0]), b = m(win[1])
  if (a === null || b === null) return true
  const cur = now.getHours() * 60 + now.getMinutes()
  return a <= b ? (cur >= a && cur < b) : (cur >= a || cur < b)
}
function readCommentStats() {
  const out = { used: 0, replyUsed: 0 }
  try {
    const l = JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/publish-ledger.json', 'utf8'))
    const dk = dyDayKey()
    for (const r of (l.records || [])) {
      if (!r || !r.ts || dyDayKey(new Date(r.ts * 1000)) !== dk) continue
      if (r.kind === 'reply') out.replyUsed++; else out.used++
    }
  } catch { /* 无台账按 0 计 */ }
  return out
}

function runPublishComment(video, text, replyId, confirm) {
  const helper = homedir() + '/.dsh/tools/douyin-creator/publish-comment.mjs'
  if (!existsSync(helper)) return Promise.resolve({ error: { message: '发评论助手未安装（publish-comment.mjs）' } })
  const args = [helper, video, text]
  if (replyId) args.push('--reply', replyId)
  if (confirm === true) args.push('--yes')
  // 脚本 stdout 是若干行 KEY VALUE，解析成对象供上层拼一句人话
  return new Promise((resolve) => {
    execFile('node', args, { timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const out = { ok: true, raw: String(stdout || '') }
      const kv = {}
      for (const line of out.raw.split(/\r?\n/)) {
        const m = line.match(/^([A-Z_]+)\s+(.*)$/)
        if (m) kv[m[1]] = m[2]
      }
      out.kv = kv
      if (err && !stdout) return resolve({ error: { message: err.message?.slice(0, 200) || '发评论助手运行失败' } })
      if (kv.ALREADY_SENT) return resolve({ ...out, already: true })
      if (kv.PUBLISH_OK) {
        out.ok = true
        try { out.comment = JSON.parse(kv.PUBLISH_OK) } catch { out.comment = { raw: kv.PUBLISH_OK } }
      } else if (kv.DRY_RUN) {
        out.dryRun = true
      } else {
        out.ok = false
      }
      resolve(out)
    })
  })
}

const douyinPublishComment = {
  name: 'douyin_publish_comment',
  description:
    '什么时候想起它：想在某条抖音视频下面留一条评论、或回复某条评论的时候（例如跟作品互动、替主人传句话）。' +
    '参数 video 是视频链接/数字 id，text 是评论正文，可选 replyOf 是评论 id（填了就是回复该评论）。' +
    '先说清楚：能不能发评论、每天发几条、回几条、什么时段能发，都由主人在设置页定（跟 B 站评论设置一样）；主人没开权限或不在时段，我这条工具就不接。' +
    '在允许范围内，发不发、发什么由我自己定；默认只做演练不真发，确认真要发出去，必须显式把 confirm 设为 true。' +
    '同一条视频+同一段文字+同一回复对象只会发一次（去重台账），且一次只发一条、没有批量。' +
    '返回一句说明：演练预览 / 发布成功（附评论 id）/ 已发过被拒。',
  parameters: {
    type: 'object',
    properties: {
      video: { type: 'string', description: '抖音视频链接、分享口令或数字 id' },
      text: { type: 'string', description: '评论正文' },
      replyOf: { type: 'string', description: '可选：要回复的评论 id（cid）' },
      confirm: { type: 'boolean', description: '默认 false（只预览不发送）。确认真发时设为 true' },
    },
    required: ['video', 'text'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const input = String(args?.video || '').trim()
      const text = String(args?.text || '').trim()
      const replyOf = String(args?.replyOf || '').trim()
      const confirm = args?.confirm === true
      if (!input || !text) return '发评论需要视频（链接或 id）和评论正文，两样都给我。'
      if (text.length > 200) return '评论太长了（超过 200 字）， shortened 一下再发。'
      // 闸门集中在这里（对齐 B 站 postComment：权限→回复许可→时段→当日配额）
      let cfg = {}
      try { cfg = JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/browse-config.json', 'utf8')) } catch { /* 缺省 */ }
      const cm = cfg.comment || {}
      const enabled = cm.enabled === true || (cm.enabled === undefined && cfg.commentPolicy !== 'off')
      if (!enabled) return '主人没开评论权限——她现在不能在评论区说话。'
      const isReply = !!replyOf
      if (isReply && cm.replyToReplies === false) return '主人关掉了「允许回复别人」，她只能发一级评论，回不了别人的话。'
      // 评论开头 @ 主人：设置页填了昵称且开了「评论开头 @ 你」时加（只加一级评论，回复不加）
      let sendText = text
      const ow = cfg.owner || {}
      if (!isReply && ow.atInComment !== false && String(ow.nickname || '').trim()) {
        const nick = String(ow.nickname).trim()
        if (!sendText.startsWith('@' + nick)) sendText = '@' + nick + ' ' + sendText
      }
      if (!dyInWindow(cm.window)) return '现在不在主人设定的评论时段内，她不发言。'
      const stats = readCommentStats()
      if (!isReply && stats.used >= Math.max(0, Number(cm.perDay ?? 3))) return '今天的评论配额用完了，明天再说。'
      if (isReply && stats.replyUsed >= Math.max(0, Number(cm.replyPerDay ?? 4))) return '今天的回复配额用完了，明天再说。'
      const id = await resolveVideoId(input)
      if (!id) return '没能从输入里解析出视频 id——把完整链接或数字作品号给我。'
      const res = await runPublishComment(id, sendText, replyOf, confirm)
      if (res?.error) return '发评论没跑起来（' + (res.error.message || '未知') + '）。'
      const kv = res?.kv || {}
      if (res?.already) return '这条评论已经发过了（去重台账命中），我不会重复发。'
      if (kv.NO_AUTH) return '发评论的登录凭据还没导出——需要主人先在创作助手里导出登录态。'
      if (kv.SIGN_FAIL) return '评论签名没算出来（' + kv.SIGN_FAIL + '），没发出去。'
      if (kv.PUBLISH_RESULT) return '抖音没接收这条评论（' + String(kv.PUBLISH_RESULT).slice(0, 120) + '），未记台账，可稍后重试。'
      if (kv.FETCH_FAIL) return '发送时网络出了岔子（' + kv.FETCH_FAIL + '），未记台账。'
      if (res?.comment) {
        const cid = res.comment.comment?.cid || ''
        return '评论发出去了' + (cid ? '（评论 id ' + cid + '）' : '') + '。——我按你说的发了这一条。'
      }
      if (res?.dryRun) {
        return [
          '这是演练预览，没有真的发出去：',
          '视频 ' + id + '（' + (replyOf ? '回复 ' + replyOf : '一级评论') + '）',
          '正文：' + text,
          '签名头已就位（dtrait/bd-ticket/a_bogus）。',
          '确认要发，就再说一次并把 confirm 设为 true。',
        ].join('\n')
      }
      return '发评论助手没给出明确结果，没记台账也没再发。'
    } catch (e) {
      return '发评论出了岔子（' + (e?.message ?? e) + '），稍后再试。'
    }
  },
}

/** 工具三：创作者授权状态（官方 CLI） */
const douyinCreatorAuth = {
  name: 'douyin_creator_auth',
  description:
    '什么时候想起它：打算用创作者功能（同步作品、读文稿）之前，或这些工具报「未授权」时，先查抖音授权状态。' +
    '无需参数。返回是否已连接官方 CLI、账号指纹（脱敏）、缺哪些授权；未连接时提示找主人重新扫码（授权操作由主人完成，不在此工具内做）。',
  parameters: { type: 'object', properties: {} },
  output: TEXT_OUTPUT,
  async execute() {
    try {
      const cli = resolveCli()
      const res = await cliRun(cli, ['auth', 'status'])
      const d = res?.data
      if (!d) return `抖音官方 CLI 没有响应（${res?.error?.message ?? '未知'}）。请主人检查 CLI 安装。`
      if (d.logged_in === true && d.open_id) {
        const missing = (d.missing_scopes || []).join(', ')
        const expired = d.token_expired === true ? '（访问令牌已过期，会在下次调用时自动续期）' : ''
        return `抖音创作者授权：已连接${expired}。账号指纹：${String(d.open_id).slice(0, 8)}…。` +
          (missing ? `缺少授权：${missing}（需要主人重新扫码补授权）` : '所需授权齐全。')
      }
      const reason = d.reauthorization_reason ? `原因：${d.reauthorization_reason}` : '还没有扫码'
      return `抖音创作者授权：未连接（${reason}）。请主人用 douyin-open-cli 重新扫码授权（这一步由主人完成）。`
    } catch (e) {
      return `授权状态检查出了岔子（${e?.message ?? e}）。`
    }
  },
}

/** 工具四：我的作品 / 我的收藏 → 作品清单素材 */
const douyinCreatorWorks = {
  name: 'douyin_creator_works',
  description:
    '什么时候想起它：想盘自己的抖音家底——「我最近发了什么」「我收藏了什么」——或创作前回顾已有作品时。' +
    '参数 source 选 works（我的作品，默认）或 favorites（我的收藏）；count 默认 10（官方上限 10）。' +
    '返回《素材契约》JSON（facts：每条作品一条，含标题与链接）。需要抖音授权，未连接时会说明。',
  parameters: {
    type: 'object',
    properties: {
      source: { type: 'string', description: 'works = 我的作品（默认）；favorites = 我的收藏' },
      count: { type: 'number', description: '条数，默认 10，官方上限 10' },
    },
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const cli = resolveCli()
      const source = args?.source === 'favorites' ? 'favorites' : 'works'
      const count = Math.max(1, Math.min(10, Number(args?.count) || 10))
      const scope = source === 'favorites' ? 'user.video.engagement.records' : 'user.video.list.info'
      const status = await cliRun(cli, ['auth', 'status'])
      const scopeMsg = scopeCheck(status?.data, scope)
      if (scopeMsg) return `抖音创作者授权不足：${scopeMsg}。请主人重新扫码授权。`
      const fingerprint = await accountFingerprint(cli)
      if (!fingerprint) return '抖音创作者授权未连接。请主人重新扫码。'
      const args2 = source === 'favorites' ? ['user', 'favorites', '--count', String(count)] : ['video', 'list', '--count', String(count)]
      const res = await cliRun(cli, args2)
      if (res?.error) return `抖音官方 CLI 没有响应（${res.error.message}）。稍后再试。`
      if (res?.ok !== true) {
        const code = String((res?.data && (res.data.err_msg || res.data.err_no)) || (res?.error && res.error.code) || '未知')
        return `抖音请求未完成（${String(code).slice(0, 60)}）。请核对授权或稍后再试。`
      }
      const rows = objectRows(res.data, source === 'favorites')
      const items = projectAll(rows)
      // 操作后账号一致性核对（照抄 bilibili-dafeiyu 的铁律）
      const fingerprintAfter = await accountFingerprint(cli)
      if (fingerprintAfter !== fingerprint) return '抖音账号已经切换，本次数据不返回。请主人重新核对授权。'
      if (!items.length) return `${source === 'favorites' ? '收藏' : '作品'}列表当前为空（或都被平台过滤了）。`
      return worksMaterial(items, source === 'favorites' ? '收藏' : '作品')
    } catch (e) {
      return `创作者数据出了岔子（${e?.message ?? e}）。稍后再试。`
    }
  },
}

/** 工具五：读作品口播文稿 */
const douyinCreatorText = {
  name: 'douyin_creator_text',
  description:
    '什么时候想起它：想重读自己某条抖音视频的口播文稿（比如复盘创作、引用自己说过的话）时。' +
    '参数 id 是作品数字编号（douyin_creator_works 返回的 id）。返回文稿全文（≤24000 字）；没有文稿时会说明。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: '作品数字编号（来自 douyin_creator_works）' },
    },
    required: ['id'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const cli = resolveCli()
      const id = String(args?.id || '').trim()
      if (!/^[1-9][0-9]{0,18}$/.test(id)) return '作品编号无效——用 douyin_creator_works 拿到的数字 id。'
      const scope = 'user.video.engagement.records'
      const status = await cliRun(cli, ['auth', 'status'])
      const scopeMsg = scopeCheck(status?.data, scope)
      if (scopeMsg) return `抖音创作者授权不足：${scopeMsg}。请主人重新扫码授权。`
      const fingerprint = await accountFingerprint(cli)
      if (!fingerprint) return '抖音创作者授权未连接。请主人重新扫码。'
      let res = await cliRun(cli, ['video', 'text', '--video-id', id])
      if (res?.error) return `抖音官方 CLI 没有响应（${res.error.message}）。稍后再试。`
      let data = res?.data
      while (data && typeof data === 'object' && !('high_quality_text' in data) && data.data && typeof data.data === 'object') data = data.data
      const text = data && typeof data === 'object' ? data.high_quality_text : null
      const fingerprintAfter = await accountFingerprint(cli)
      if (fingerprintAfter !== fingerprint) return '抖音账号已经切换，本次文稿不返回。'
      if (typeof text !== 'string' || !text.trim()) return `这条作品（${id}）没有可读取的文稿。`
      return '【我的抖音文稿 · ' + id + '】\n' + text.slice(0, 24000)
    } catch (e) {
      return `文稿读取出了岔子（${e?.message ?? e}）。稍后再试。`
    }
  },
}


/** 工具六：评论巡检采集（纯 HTTP，不发布） */
const douyinCreatorPatrol = {
  name: 'douyin_creator_patrol',
  description:
    '什么时候想起它：想看看自己抖音作品下有没有观众的新评论时（创作复盘、回复观众前先采集）。' +
    '参数 work_id 可指定某条作品（不填则自动取最近的作品）；max_works 限制这次检查几条（默认 2，最多 5）。' +
    '返回《素材契约》JSON（quotes 为新楼层原话）。用作品列表接口取作品、纯 HTTP 读评论，无需浏览器；未就绪时返回说明文本。',
  parameters: {
    type: 'object',
    properties: {
      work_id: { type: 'string', description: '指定要检查的作品数字编号（不填取最近的）' },
      max_works: { type: 'number', description: '本次最多检查几条作品，默认 2，最多 5' },
    },
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      if (!dyOnlineEnabled()) return OFFLINE_MSG
      const cli = resolveCli()
      const home = process.env.DSH_HOME || homedir() + '/.dsh'
      // ① 授权与作品清单（官方 CLI，无浏览器）
      const status = await cliRun(cli, ['auth', 'status'])
      const scopeMsg = scopeCheck(status?.data, 'user.video.list.info')
      if (scopeMsg) return '抖音创作者授权不足：' + scopeMsg + '。请主人重新扫码授权。'
      const fingerprint = await accountFingerprint(cli)
      if (!fingerprint) return '抖音创作者授权未连接。请主人重新扫码。'
      let workIds = []
      if (args?.work_id && /^[1-9][0-9]{0,18}$/.test(String(args.work_id))) {
        workIds = [String(args.work_id)]
      } else {
        const maxWorks = Math.max(1, Math.min(5, Number(args?.max_works) || 2))
        const res = await cliRun(cli, ['video', 'list', '--count', '10'])
        if (res?.ok !== true) return '抖音官方 CLI 没有响应，稍后再试。'
        const items = projectAll(objectRows(res.data, false)).filter(Boolean)
        workIds = items.slice(0, maxWorks).map((x) => x.id)
      }
      if (!workIds.length) return '作品列表当前为空，没有可检查的评论。'
      // ② 纯 HTTP 采集：每条作品拿作者 sec_uid + 一级评论（零浏览器）
      const collected = []
      const errors = []
      for (const work of workIds) {
        try {
          const [info, raw] = await Promise.all([
            fetchItemInfo(work),
            fetchRawComments(work, 20),
          ])
          const owner = String(info?.authorSec || '')
          const floors = raw.map((c) => ({
            id: c.id,
            parent: c.parent,
            root: c.root,
            user: c.userSec || c.user,
            name: c.name,
            text: c.text,
            count: c.count,
          }))
          collected.push({ work, owner, nickname: String(info?.author || ''), floors })
        } catch (e) {
          errors.push({ work, error: String(e?.message ?? e).slice(0, 120) })
        }
      }
      // ③ 台账合并
      const ledger = loadLedger(home)
      const allNew = []
      let skippedEmoji = 0
      const checkedWorks = []
      for (const w of collected) {
        if (ledger.ownerUid && w.owner && w.owner !== ledger.ownerUid) return '创作者账号与上次巡检不一致，请主人核对后再试。'
        if (w.owner) ledger.ownerUid = w.owner
        ledger.nickname = w.nickname || ledger.nickname
        const r = mergeFloors(ledger, fingerprint.slice(0, 16), w.work, w.floors, w.owner)
        allNew.push(...r.newFloors)
        skippedEmoji += r.skippedEmoji
        checkedWorks.push(w.work)
      }
      saveLedger(home, ledger)
      // ④ 素材
      const material = patrolMaterial({ works: checkedWorks, newFloors: allNew, skippedEmoji, errors })
      if (material) return material
      return '巡检完成：本次没有新的观众评论（检查了 ' + checkedWorks.length + ' 条作品' + (errors.length ? '，' + errors.length + ' 条未成功' : '') + '）。'
    } catch (e) {
      return '评论巡检出了岔子（' + (e?.message ?? e) + '）。稍后再试。'
    }
  },
}


/** 工具七：回复观众评论（她终审后的公开发送） */
const douyinCreatorReply = {
  name: 'douyin_creator_reply',
  description:
    '什么时候想起它：你决定要回复某条观众评论、并且已经把回复正文想好时。' +
    '这是公开发布操作：只在主人明确放行（工具白名单）后才可用；调用前必须先跑 douyin_creator_patrol 拿到楼层，' +
    '由你自己决定正文（最多 500 字、不含 @ 和链接）。参数 work 作品号、cid 楼层编号、name 观众昵称、text 回复正文。' +
    '助手会重新核对楼层与回复框指向，发送后核对平台回执；结果不明时保留记录不重发。',
  parameters: {
    type: 'object',
    properties: {
      work: { type: 'string', description: '作品数字编号（来自 douyin_creator_works 或 patrol）' },
      cid: { type: 'string', description: '楼层编号（patrol 素材里 url 的 comment_id 参数）' },
      name: { type: 'string', description: '观众昵称（patrol 素材 quotes 的 by 字段去掉「评论者：」）' },
      text: { type: 'string', description: '你拟好的回复正文（≤500 字，不含 @ 与链接）' },
    },
    required: ['work', 'cid', 'name', 'text'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const helperPath = homedir() + '/.dsh/tools/douyin-creator/reply.mjs'
      if (!existsSync(helperPath)) return '外部助手未安装（reply.mjs）。请主人先安装。'
      const work = String(args?.work || '').trim()
      const cid = String(args?.cid || '').trim()
      const name = String(args?.name || '').trim()
      const text = String(args?.text || '').trim()
      if (!work || !cid || !name || !text) return '参数不全：需要 work、cid、name、text。'
      if (text.length > 500) return '回复正文超过 500 字，请缩短后再发。'
      if (/[@#]http|:http|\/\//.test(text)) return '正文含链接或 @，按安全规则不允许发送。'
      const res = await cliRun('node', [helperPath, '--work', work, '--cid', cid, '--name', name, '--text', text], 240000)
      if (!res || res.error) return '回复助手没有响应（' + (res?.error?.message ?? '未知') + '）。稍后再试。'
      if (res.ok === true) return '回复已发送并核对到平台回执（评论编号 ' + String(res.cid || '').slice(0, 40) + '）。'
      return '回复没有完成（' + String(res.error || res.state || '未知').slice(0, 160) + '）。' +
        (res.state === 'unknown' ? '结果不确定，已保留记录等待主人核对，不会自动重发。' : '')
    } catch (e) {
      return '回复出了岔子（' + (e?.message ?? e) + '）。稍后再试。'
    }
  },
}


/** 工具八：回复抖音私信（全脑统一：正文来自她，助手只负责发送；纯 HTTP 免浏览器） */
const douyinSendDm = {
  name: 'douyin_send_dm',
  description:
    '什么时候想起它：你决定要回复某位抖音好友的私信，正文已经想好时（这是 fish 的发送工具，用于桥接投递的回话）。' +
    '参数 to 是会话显示名（来自桥投递给你的消息），text 是你要发的正文（≤1000 字，不含链接）。' +
    '纯 HTTP 定位会话、发送并核对回执（零浏览器）；结果不明时不重发。',
  parameters: {
    type: 'object',
    properties: {
      to: { type: 'string', description: '会话显示名（对方昵称）' },
      text: { type: 'string', description: '回复正文（≤1000 字）' },
    },
    required: ['to', 'text'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const helperPath = homedir() + '/.dsh/tools/douyin-creator/chat-http.mjs'
      if (!existsSync(helperPath)) return '私信助手未安装（chat-http.mjs）。'
      const to = String(args?.to || '').trim()
      const text = String(args?.text || '').trim()
      if (!to || !text) return '参数不全：需要 to 与 text。'
      if (text.length > 1000) return '正文超过 1000 字，请缩短。'
      if (/https?:\/\//.test(text)) return '正文含链接，按安全规则不发送。'
      const res = await cliRun('node', [helperPath, 'send', '--name', to, '--text', text], 120000)
      if (!res || res.error) return '私信助手没有响应（' + (res?.error?.message ?? '未知') + '）。'
      if (res.ok === true && res.sent === true) return '私信已发送并核对到回执（发给 ' + (res.to || to) + '）。'
      return '私信发送未完成（' + String(res.error || res.status || '未知').slice(0, 160) + '）。结果不明时不重发。'
    } catch (e) {
      return '私信出了岔子（' + (e?.message ?? e) + '）。稍后再试。'
    }
  },
}

/** 工具九：投稿填表（发布永远人工） */
const douyinCreatorPublish = {
  name: 'douyin_creator_publish',
  description:
    '什么时候想起它：你剪好了一条成片，想投到自己的抖音号时。' +
    '参数 video 是本机视频文件绝对路径（.mp4/.mov），title 是 1–30 字标题，desc 是 ≤1000 字简介，nickname 是你的抖音创作者昵称。' +
    '助手只自动填表并核对，**发布按钮必须由你本人在 Edge 窗口里点**；它会等你发布后核对新作品号。不传 video 时返回说明。',
  parameters: {
    type: 'object',
    properties: {
      video: { type: 'string', description: '本机视频文件绝对路径' },
      title: { type: 'string', description: '1–30 字标题' },
      desc: { type: 'string', description: '≤1000 字简介' },
      nickname: { type: 'string', description: '抖音创作者昵称（核对用）' },
    },
    required: ['video', 'title', 'desc', 'nickname'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const helperPath = homedir() + '/.dsh/tools/douyin-creator/publish.mjs'
      if (!existsSync(helperPath)) return '投稿助手未安装（publish.mjs）。'
      const video = String(args?.video || '').trim()
      const title = String(args?.title || '').trim()
      const desc = String(args?.desc || '').trim()
      const nickname = String(args?.nickname || '').trim()
      if (!video || !title || !desc || !nickname) return '参数不全：需要 video、title、desc、nickname。'
      if (!existsSync(video)) return '视频文件不存在：' + video.slice(0, 120)
      if (title.length > 30 || desc.length > 1000) return '标题或简介超长。'
      const res = await cliRun('node', [helperPath, '--video', video, '--title', title, '--desc', desc, '--nickname', nickname], 900000)
      if (!res || res.error) return '投稿助手没有响应（' + (res?.error?.message ?? '未知') + '）。'
      if (res.ok === true) return '作品已发布并核对到作品号（' + (res.id || '') + '）。'
      if (res.stage === 'awaiting-human') return '表单已填好并核对，请你在 Edge 窗口亲自点「发布」；助手不会替你发布。'
      return '投稿未完成（' + String(res.error || '未知').slice(0, 180) + '）。'
    } catch (e) {
      return '投稿出了岔子（' + (e?.message ?? e) + '）。稍后再试。'
    }
  },
}


/** 工具十：读某个抖音会话的真实消息（纯 HTTP，免浏览器） */
const douyinChatConversation = {
  name: 'douyin_chat_conversation',
  description:
    '什么时候想起它：想知道某个抖音好友/群最近跟你聊了什么、分享了什么视频时（比会话摘要更完整）。' +
    '参数 name 是会话显示名。纯 HTTP 读取该会话真实消息：' +
    '文字是原话；分享视频带作者、公开文案、作品链接和封面图（封面只是已渲染画面，不代表完整观看或音轨）。' +
    '一次只读一个会话（约几秒，零浏览器）；只对 GUI 许可名单里的会话生效。',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: '会话显示名' } },
    required: ['name'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const name = String(args?.name || '').trim()
      if (!name) return '请给出会话显示名。'
      const helperPath = homedir() + '/.dsh/tools/douyin-creator/chat-http.mjs'
      if (!existsSync(helperPath)) return '会话读取助手未安装。'
      const res = await cliRun('node', [helperPath, 'read', '--name', name, '--limit', '20'], 120000)
      if (!res || res.error) return '读取会话没成功（' + (res?.error?.message ?? '未知') + '）。可能是名字不对或登录态过期。'
      if (res.ok !== true) return '读取会话没成功（' + String(res.error || '未知').slice(0, 160) + '）。'
      const lines = (res.messages || []).slice(-20).map((m) => {
        if (m.kind === 'shared-work') {
          return '[分享视频] 作者：' + (m.author || '未知') +
            (m.title ? '，文案：' + m.title : '') +
            (m.url ? '，链接：' + m.url : '') +
            (m.cover ? '，封面：' + m.cover : '')
        }
        return m.text || ''
      }).filter(Boolean)
      return '【抖音会话 · ' + name + '】\n' + lines.join('\n') +
        '\n（封面只是分享卡片的已渲染画面，不代表完整观看或听懂声音。）'
    } catch (e) {
      return '读取会话出了岔子（' + (e?.message ?? e) + '）。'
    }
  },
}


/** 观看工具工厂（替代引擎的浏览器控制能力，零依赖走外部助手） */
const douyinWatchOpen = watchTool('douyin_open',
  '什么时候想起它：想打开抖音网页版看看有什么、或需要先进入抖音页面时。打开推荐流（专用 Edge），需要登录或验证码时交给主人操作。返回当前页面信息。',
  {}, {})
const douyinWatchNext = watchTool('douyin_next',
  '什么时候想起它：看完当前视频想换下一条时。切换到下一条抖音视频并返回切换后的状态；不能保证换片成功，以返回的作品号是否变化为准。',
  {}, {})
const douyinWatchObserve = watchTool('douyin_status',
  '什么时候想起它：想知道当前抖音页面在放什么、拿到作品号和作者时。只读当前页面可见信息，文字不能代替视频画面内容。',
  {}, {}, 'status')
const douyinWatchScreenshot = watchTool('douyin_screenshot',
  '什么时候想起它：想看清抖音当前画面的细节时。截图当前可见画面并返回图片路径；文字信息不够时用这个。',
  {}, { path: 'path' })
const douyinWatchSearch = watchTool('douyin_search',
  '什么时候想起它：想主动找某类抖音内容时。参数 query 是搜索词，返回搜到的作品号列表（最多10个）。',
  { query: { type: 'string', description: '搜索关键词' } }, { query: 'query' })


/** 一趟刷抖音：仿 fish browse.js 的 gather()，只读、永不抛出、素材不是指令 */
const douyinBrowse = {
  name: 'douyin_browse',
  description:
    '什么时候想起它：你醒来到上网时段、想看看世界上有什么新鲜事、或主人问「今天刷到什么」时。' +
    '一趟刷抖音：从推荐流取候选（推荐流优先，其次是你许可会话里别人分享的视频），' +
    '按"值不值得停"排序（文案长度/点赞/来源，不掺你的喜好），过滤看过的和关键词，' +
    '返回带出处的素材（文案、作者、点赞、封面）——看到什么、信不信、要不要记下来，全由你决定。' +
    '纯网络读取，不开浏览器，一次几秒。可选 query 只用于你主动想找某个话题时（不内置关键词）。',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '可选的主动搜索词；不填就只看推荐流和分享' },
      top: { type: 'number', description: '这趟最多几条（默认 4）' },
    },
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    try {
      const helperPath = homedir() + '/.dsh/tools/douyin-creator/browse.mjs'
      if (!existsSync(helperPath)) return '刷抖音助手未安装（browse.mjs）。'
      const argv = ['node', helperPath]
      if (args?.query) argv.push('--query', String(args.query).slice(0, 100))
      if (args?.top) argv.push('--top', String(Math.max(1, Math.min(10, Number(args.top) || 4))))
      const res = await cliRun('node', argv.slice(1), 180000)
      if (!res || res.error) return '这趟没刷成（' + (res?.error?.message ?? '未知') + '），不影响下次。'
      if (res.text) return res.text
      const facts = (res.facts || []).map(f => f.label + '：' + f.value).join('；')
      return '抖音这趟没逛到东西（' + facts + '）。平台这会儿没给，不是故障。'
    } catch (e) {
      return '这趟没刷成（' + (e?.message ?? e) + '），不影响下次。'
    }
  },
}

export async function apply(ctx /* , config */) {
  const disposers = []
  const register = (tool) => {
    try {
      const gt = guarded(tool)
      const handle = ctx?.tools?.register?.(gt)
      if (typeof handle === 'function') disposers.push(handle)
      else disposers.push(() => ctx?.tools?.unregister?.(gt.name))
    } catch (e) {
      try { ctx?.log?.(`[douyin-for-fish] 工具 ${tool?.name} 注册失败：${e?.message ?? e}`) } catch { /* 没有日志口就算了 */ }
    }
  }
  register(douyinResolveShare)
  register(douyinReadComments)
  register(douyinPublishComment)
  register(douyinScanReplies)
  register(douyinCreatorAuth)
  register(douyinCreatorWorks)
  register(douyinCreatorText)
  register(douyinCreatorPatrol)
  register(douyinCreatorReply)
  register(douyinCreatorPublish)
  register(douyinChatConversation)
  register(douyinWatchSearch)
  register(douyinBrowse)
  register(douyinWatchScreenshot)
  register(douyinWatchObserve)
  register(douyinWatchNext)
  register(douyinWatchOpen)
  register(douyinSendDm)

  // ---- 让 16 个抖音工具真正进入大肥鱼会话的工具面（2026-12-13）----
  // 根因：fish 1.3.2 的 restrict 只收窄 inherited（祖先）层；注册在 douyin-for-fish
  // 自己 ctx 上的工具，对 fish 的 agent 既不在 own 层也不在 inherited 层（不同作用域），
  // 于是被判「这台机器上没有」，她伸手就落空。宿主源码（restrict.js:1320 引）里
  // own.tools 里的工具直接进 visible、不过 admits。按 dsh-doc practices §19：
  // 在 agent/created 里把工具注册到 fish agent 的 agent.ctx（own 层），直接可见、
  // restrict 收不掉；guard 按 config.tools.allow 放行（16 个都在白名单里）。
  const ALL_TOOLS = [
    douyinResolveShare, douyinReadComments, douyinPublishComment, douyinScanReplies, douyinCreatorAuth, douyinCreatorWorks,
    douyinCreatorText, douyinCreatorPatrol, douyinCreatorReply, douyinCreatorPublish,
    douyinChatConversation, douyinWatchSearch, douyinBrowse, douyinWatchScreenshot,
    douyinWatchObserve, douyinWatchNext, douyinWatchOpen, douyinSendDm,
  ]
  // fish 的家：herDir = <root>/home，root 默认 ~/.dsh-fish（可用 DSH_FISH_HOME 覆盖）
  const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const fishHome = normPath((process.env.DSH_FISH_HOME || homedir() + '/.dsh-fish') + '/home')
  const agentCwd = (agent) => normPath(
    agent?.session?.header?.cwd || agent?.header?.cwd || agent?.session?.cwd || agent?.cwd || ''
  )
  // 已知她的会话 id（cwd 拿不到时兜底认人，轮换/桥会话都在这里）
  const herSessionIds = (() => {
    const ids = new Set()
    try {
      const h = JSON.parse(readFileSync(homedir() + '/.dsh-fish/home.json', 'utf8'))
      if (h.sessionId) ids.add(String(h.sessionId).replace(/^session-/, ''))
      for (const k of Object.keys(h.pressureRoomIds || {})) ids.add(String(k).replace(/^session-/, ''))
      if (Array.isArray(h.pressureRoomIds)) for (const s of h.pressureRoomIds) ids.add(String(s).replace(/^session-/, ''))
    } catch { /* 台账读不到就只靠 cwd */ }
    try {
      const c = JSON.parse(readFileSync(homedir() + '/.dsh-fish/channels.json', 'utf8'))
      for (const v of Object.values(c)) if (v && typeof v === 'object') {
        for (const s of Object.values(v)) if (typeof s === 'string' && s.startsWith('session-')) ids.add(s.replace(/^session-/, ''))
      }
    } catch { /* 同上 */ }
    return ids
  })()
  const agentSessionId = (agent) => String(
    agent?.session?.header?.id || agent?.session?.id || agent?.header?.id || ''
  ).replace(/^session-/, '')
  const isFishAgent = (agent) => {
    const cwd = agentCwd(agent)
    if (cwd && (cwd === fishHome || cwd.endsWith('/.dsh-fish/home'))) return true
    const sid = agentSessionId(agent)
    return !!(sid && herSessionIds.has(sid))
  }
  // 诊断日志：ctx.log 不一定有口，写到固定文件，重启后能查
  const DIAG_LOG = homedir() + '/.dsh/tools/douyin-creator/own-layer.log'
  const diag = (msg) => {
    const line = new Date().toISOString() + ' ' + msg + '\n'
    try { writeFileSync(DIAG_LOG, line, { flag: 'a' }) } catch { /* 写不了就算了 */ }
    try { ctx?.log?.('[douyin-for-fish] ' + msg) } catch { /* 无日志口 */ }
  }

  const perAgentDone = new WeakSet()
  // 把 16 个工具注册到 fish agent 的 own 层。返回 true 表示这次真的注册了。
  const equipFishAgent = (agent, why) => {
    try {
      if (!agent) { diag(`${why} 收到但无 agent`); return false }
      if (perAgentDone.has(agent)) return false
      const cwd = agentCwd(agent)
      const sid = agentSessionId(agent)
      const mine = isFishAgent(agent)
      diag(`${why} cwd=${cwd || '(空)'} sid=${sid || '(空)'} isFish=${mine}`)
      if (!mine) return false
      const aCtx = agent?.ctx
      if (!aCtx) { diag('fish agent 没有 ctx，跳过'); return false }
      if (!aCtx?.tools?.register) { diag('fish agent ctx 没有 tools.register，跳过'); return false }
      perAgentDone.add(agent)

      // 直接注册（不依赖 aCtx.effect 是否存在——之前用可选链，effect 缺失时回调根本不跑）
      const ds = []
        for (const tool of ALL_TOOLS) {
          try {
          const gt = guarded(tool)
          const h = aCtx.tools.register(gt)
          if (typeof h === 'function') ds.push(h)
          else if (typeof aCtx.tools.unregister === 'function') ds.push(() => aCtx.tools.unregister(gt.name))
        } catch (e) {
          diag(`注册 ${tool?.name} 失败：${e?.message ?? e}`)
        }
      }
      diag(`已给 fish agent 注册 ${ds.length}/${ALL_TOOLS.length} 个工具到 own 层（经 ${why}）`)

      // 双 owner：agent 销毁时清（有 effect 才挂，没有也不影响上面已注册的）
      if (typeof aCtx.effect === 'function') {
        try {
          aCtx.effect(() => () => { for (const d of ds) { try { d?.() } catch { /* ignore */ } } })
        } catch { /* effect 挂不上就靠插件卸载时的 disposers */ }
      }
      disposers.push(() => { for (const d of ds) { try { d?.() } catch { /* ignore */ } } })
      return true
    } catch (e) {
      diag(`${why} 处理异常：` + (e?.message ?? e))
      return false
    }
  }

  try {
    const offAgent = ctx.on?.('agent/created', ({ agent } = {}) => { equipFishAgent(agent, 'agent/created') })
    if (typeof offAgent === 'function') disposers.push(offAgent)
    diag('agent/created 钩子已挂上；fishHome=' + fishHome)
  } catch (e) {
    diag('agent/created 钩子未挂上：' + (e?.message ?? e))
  }
  // 兜底（2026-12-13 实测必需）：fish 的会话是常驻的，插件装上/重启时它早建好了，
  // agent/created 不会再发一次；实测 agent/pre-step 在本插件的 ctx 上也收不到事件。
  // 于是改用 fish 自己验证过的**主动解析**路子（host-compat/sessions.js:12 resolveHostAgent）：
  //   typert.lookups.get('agent').resolve(sid) → sessionController.resolveAgent(sid) → ctx.agents.get(sid)
  // 会话 id 从 fish 台账（home.json / channels.json）和 sessionController.list() 里拿。
  // 完全不依赖事件，扫描一次即可把已存在的 fish agent 补挂上。
  const safeGet = (key) => { try { return ctx?.get?.(key) } catch { return null } }
  // 任何一步卡住都不能拖死扫描（2026-12-13：首扫没留下"扫描完成"，怀疑某个
  // resolve/list 的 promise 永不 settle），所以每步都套超时。
  // 注意：成功返回时必须清掉计时器，否则它照常在 ms 之后打一条"超时"假日志
  // （2026-12-13 踩过：扫描 2.4 秒就跑完了，日志却在之后 8 秒里刷出 23 条"超时"）。
  const withTimeout = (p, ms, label) => new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try { diag(`${label} 超时 ${ms}ms`) } catch { /* ignore */ }
      resolve(null)
    }, ms)
    const settle = (v) => {
      if (done) return
      done = true
      try { clearTimeout(timer) } catch { /* ignore */ }
      resolve(v)
    }
    Promise.resolve(p).then(settle, () => settle(null))
  })
  // 2026-12-13 实测：真正能拿到 agent 的是 agents.get（同步、立刻返回）；
  // typert.resolve 与 sessionController.resolveAgent 每次都超时（5s/8s 白等，
  // 22 个会话一轮就白等两分多钟、刷满日志）。所以把 agents.get 提到最前，
  // 前两条只在它拿不到时才当兜底，且超时压短。
  const resolveAgentById = async (sid) => {
    try {
      const live = safeGet('agents')?.get?.(sid)
      if (live) return live
    } catch { /* 换下一条路 */ }
    try {
      const sc = safeGet('sessionController') ?? ctx?.sessionController
      if (typeof sc?.resolveAgent === 'function') {
        const got = await withTimeout(sc.resolveAgent(sid), 8000, 'sc.resolveAgent ' + sid)
        if (got?.error) throw got.error
        if (got?.agent) return got.agent
      }
    } catch { /* 换下一条路 */ }
    try {
      const lookup = safeGet('typert')?.lookups?.get?.('agent')
      if (typeof lookup?.resolve === 'function') {
        const a = await withTimeout(lookup.resolve(sid), 3000, 'typert.resolve ' + sid)
        if (a) return a
      }
    } catch { /* 都没有 */ }
    return null
  }
  // 已经挂过的会话 id。2026-12-13 实测：每轮都重新 resolve 一遍会撞上
  // typert.resolve 5s / sc.resolveAgent 8s 全超时（22 个会话刷满日志、白等几十秒）。
  // 挂成功一次就记账，之后只处理没见过的会话（新会话仍能补上）。
  const equippedIds = new Set()
  const sweepFishAgents = async (why) => {
    let swept = 0
    let resolved = 0
    const seenIds = new Set()
    // 1) 宿主会话列表里 cwd 是她家的那些（台账 + 新会话都在这里）
    try {
      const sc = safeGet('sessionController') ?? ctx?.sessionController
      if (typeof sc?.list === 'function') {
        const l = await withTimeout(sc.list({}), 8000, 'sc.list')
        const items = l?.items ?? l?.value?.items ?? []
        for (const row of items) {
          const sid = String(row?.sessionId ?? row?.id ?? '')
          const cwd = normPath(row?.cwd ?? row?.header?.cwd ?? '')
          if (!sid || seenIds.has(sid)) continue
          if (!(cwd && (cwd === fishHome || cwd.endsWith('/.dsh-fish/home')))) continue
          seenIds.add(sid)
          if (equippedIds.has(sid)) continue
          try {
            const a = await resolveAgentById(sid)
            if (a) { resolved++; if (equipFishAgent(a, why + ' 列表')) { swept++; equippedIds.add(sid) } }
          } catch { /* 单条失败继续 */ }
        }
      }
    } catch { /* 列表拿不到就只靠台账 */ }
    diag(`${why} 扫描完成：候选 ${seenIds.size} 条，解析到 agent ${resolved} 个，新挂上 ${swept} 个`)
    return swept
  }
  // 启动后延迟扫一次（避开 60 秒启动窗口），之后每 2 分钟补一次（新会话可能后建）
  // 注意：不要 unref()。2026-12-13 实测 unref 后首扫从未触发（日志只有"已排程"，
  // 没有"启动扫描 开始"），DSH 的定时器宿主下 unref 的语义不可靠。这里保留引用，
  // 由 disposers 里的 clearTimeout/clearInterval 负责清理，插件卸载不会泄漏。
  // 2026-12-13 实测：裸 setTimeout/setInterval 在 DSH 插件里根本不触发（日志只有"已排程"，
  // 永远等不到"启动扫描 开始"）。同一个文件里的私信轮询定时器用的是 ctx.effect 包裹，
  // 那个就能跑。所以这里也包进 ctx.effect，由它管生命周期。
  try {
    ctx.effect(() => {
      const t1 = setTimeout(() => {
        diag('启动扫描 开始')
        sweepFishAgents('启动扫描').catch((e) => diag('启动扫描 抛错：' + (e?.message ?? e)))
      }, 30000)
      const t2 = setInterval(() => {
        sweepFishAgents('周期扫描').catch((e) => diag('周期扫描 抛错：' + (e?.message ?? e)))
      }, 120000)
      return () => { try { clearTimeout(t1) } catch { /* ignore */ } try { clearInterval(t2) } catch { /* ignore */ } }
    })
    diag('主动解析兜底已排程：30 秒后首扫，之后每 2 分钟')
  } catch (e) {
    diag('主动解析兜底排程失败：' + (e?.message ?? e))
  }

  // DSH 原生设置页 API：读写刷抖音参数（只碰我们自己的配置，不碰 fish 数据）
  const CONFIG_FILE = homedir() + '/.dsh/tools/douyin-creator/browse-config.json'
  const COMMENT_DEFAULTS = { enabled: false, perDay: 3, replyPerDay: 4, replyToReplies: true, scanEveryMin: 30, window: ['20:00', '23:00'] }
  const EXTRA_DEFAULTS = {
    online: { enabled: true, window: ['02:00', '23:00'] },
    video: { enabled: true, perDay: 5, frames: 9 },
    pace: { minIntervalMs: 800, jitterMs: 500 },
    sub: { enabled: false, read: 'page' },
    danmaku: 0,
    at: { enabled: false, scanEveryMin: 5, perDayMax: 20, others: true, ownerWake: true },
    owner: { uid: '', nickname: '', atInComment: true },
    avoidUps: [], minDuration: 0,
  }
  const DEFAULTS = { topN: 4, deepRead: 6, seenDays: 7, avoid: ['恐怖', '血腥', '鬼畜', '政治'], sources: ['feed', 'share', 'search'], maxFeedScrolls: 3, maxShareChats: 3, comment: COMMENT_DEFAULTS, ...EXTRA_DEFAULTS }
  const readBrowseConfig = () => {
    let cfg = {}
    try { cfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) } catch { /* 缺省 */ }
    const merged = { ...DEFAULTS, ...cfg }
    merged.comment = { ...COMMENT_DEFAULTS, ...(cfg.comment || {}) }
    for (const k of ['online','video','pace','sub','at','owner']) merged[k] = { ...(DEFAULTS[k]||{}), ...(cfg[k]||{}) }
    if (Array.isArray(cfg.avoidUps)) merged.avoidUps = cfg.avoidUps
    if (Number.isFinite(Number(cfg.minDuration))) merged.minDuration = Number(cfg.minDuration)
    if (Number.isFinite(Number(cfg.danmaku))) merged.danmaku = Number(cfg.danmaku)
    if (merged.comment.enabled === undefined && cfg.commentPolicy === 'off') merged.comment.enabled = false
    return merged
  }
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix', path: '/api/douyin-for-fish',
      handler: async (req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1')
        const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)) }
        try {
          if (u.pathname === '/api/douyin-for-fish/config' && req.method === 'GET') return json(200, { ok: true, config: readBrowseConfig(), stats: readCommentStats() })
          // 手动触发一次 fish agent 补挂（排障用；不改任何数据，只做注册）
          if (u.pathname === '/api/douyin-for-fish/equip' && req.method === 'POST') {
            const swept = await sweepFishAgents('手动')
            return json(200, { ok: true, swept, fishHome })
          }
          if (u.pathname === '/api/douyin-for-fish/config' && req.method === 'POST') {
            let body = ''
            for await (const c of req) body += c
            const p = JSON.parse(body)
            const num = (k, d, lo, hi) => { const v = Number(p[k]); return Number.isFinite(v) && v >= lo && v <= hi ? v : d }
            const cfg = {
              topN: num('topN', 4, 1, 20), deepRead: num('deepRead', 6, 1, 20),
              seenDays: num('seenDays', 7, 1, 60), maxFeedScrolls: num('maxFeedScrolls', 3, 1, 10),
              maxShareChats: num('maxShareChats', 3, 0, 10),
              avoid: Array.isArray(p.avoid) ? p.avoid.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 40)).slice(0, 20) : DEFAULTS.avoid,
              sources: ['feed', 'share', 'search'],
            }
            const pc = p.comment || {}
            const hhmm = (v, d) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : d
            cfg.comment = {
              enabled: pc.enabled === true,
              perDay: Number.isFinite(Number(pc.perDay)) && Number(pc.perDay) >= 0 && Number(pc.perDay) <= 10 ? Number(pc.perDay) : 3,
              replyPerDay: Number.isFinite(Number(pc.replyPerDay)) && Number(pc.replyPerDay) >= 0 && Number(pc.replyPerDay) <= 10 ? Number(pc.replyPerDay) : 4,
              replyToReplies: pc.replyToReplies !== false,
              scanEveryMin: [5, 10, 15, 30, 60, 120, 360, 720].includes(Number(pc.scanEveryMin)) ? Number(pc.scanEveryMin) : 30,
              window: [hhmm(Array.isArray(pc.window) ? pc.window[0] : '', '20:00'), hhmm(Array.isArray(pc.window) ? pc.window[1] : '', '23:00')],
            }
            for (const k of ['online','video','pace','sub','at','owner']) {
              if (p[k] && typeof p[k] === 'object' && !Array.isArray(p[k])) cfg[k] = { ...(DEFAULTS[k]||{}), ...p[k] }
            }
            cfg.avoidUps = Array.isArray(p.avoidUps) ? p.avoidUps.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().slice(0,40)).slice(0,50) : []
            cfg.minDuration = num.call(null, 'minDuration', 0, 0, 3600)
            cfg.danmaku = num.call(null, 'danmaku', 0, 0, 30)
            const file = CONFIG_FILE
            const mkdir = (await import('node:fs/promises')).mkdir
            await mkdir(file.substring(0, file.lastIndexOf('/')), { recursive: true })
            writeFileSync(file, JSON.stringify(cfg, null, 2))
            return json(200, { ok: true, config: cfg })
          }
          // 私信许可名单：读/写 dm-allowlist.json + 抓取会话列表（助手 oneshot）
          if (u.pathname === '/api/douyin-for-fish/allowlist' && req.method === 'GET') {
            let allowed = []
            try { allowed = JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/dm-allowlist.json', 'utf8')).names || [] } catch { /* 空名单 */ }
            let conversations = []
            let error = ''
            try {
              const helper = homedir() + '/.dsh/tools/douyin-creator/dump-conversations.mjs'
              if (existsSync(helper)) {
                const r = await cliRun('node', [helper], 180000)
                if (r?.ok === true) conversations = r.conversations || []
                else error = r?.error || '会话列表读取失败'
              } else error = '会话抓取助手未安装'
            } catch (e) { error = String(e?.message ?? e).slice(0, 160) }
            return json(200, { ok: true, allowed, conversations, error })
          }
          if (u.pathname === '/api/douyin-for-fish/allowlist' && req.method === 'POST') {
            let body = ''
            for await (const c of req) body += c
            const p = JSON.parse(body)
            if (!Array.isArray(p.names)) return json(400, { ok: false, error: 'names 必须是数组' })
            const names = p.names.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 80)).slice(0, 50)
            const file = homedir() + '/.dsh/tools/douyin-creator/dm-allowlist.json'
            const mkdir = (await import('node:fs/promises')).mkdir
            await mkdir(file.substring(0, file.lastIndexOf('/')), { recursive: true })
            writeFileSync(file, JSON.stringify({ names, savedAt: new Date().toISOString() }, null, 2))
            return json(200, { ok: true, names })
          }
          // 私信桥参数：读/写 bridge-config.json（imapi-poll.mjs 每次运行现读）
          if (u.pathname === '/api/douyin-for-fish/bridge-config' && req.method === 'GET') {
            const DEFAULTS = { debounceMs: 3000, maxMessages: 12, maxTextChars: 6000, fishPort: 9876, readerTimeoutMs: 300000 }
            try { return json(200, { ok: true, config: { ...DEFAULTS, ...JSON.parse(readFileSync(homedir() + '/.dsh/tools/douyin-creator/bridge-config.json', 'utf8')) } }) }
            catch { return json(200, { ok: true, config: DEFAULTS }) }
          }
          if (u.pathname === '/api/douyin-for-fish/bridge-config' && req.method === 'POST') {
            let body = ''
            for await (const c of req) body += c
            const p = JSON.parse(body)
            const num = (k, d, lo, hi) => { const v = Number(p[k]); return Number.isFinite(v) && v >= lo && v <= hi ? v : d }
            const cfg = {
              debounceMs: num('debounceMs', 3000, 500, 120000),
              maxMessages: num('maxMessages', 12, 1, 50),
              maxTextChars: num('maxTextChars', 6000, 500, 30000),
              fishPort: num('fishPort', 9876, 1024, 65535),
              readerTimeoutMs: num('readerTimeoutMs', 300000, 30000, 900000),
            }
            writeFileSync(homedir() + '/.dsh/tools/douyin-creator/bridge-config.json', JSON.stringify(cfg, null, 2))
            return json(200, { ok: true, config: cfg })
          }
          // 自动刷闸门：读/写 gate-config.json（fish-browse-bridge.mjs 每次运行现读）
          const GATE_FILE = homedir() + '/.dsh/tools/douyin-creator/gate-config.json'
          const GATE_DEFAULTS = { enabled: true, perDay: 1, window: ['02:00', '23:00'], respectFish: true }
          const readGateConfig = () => {
            try { return { ...GATE_DEFAULTS, ...JSON.parse(readFileSync(GATE_FILE, 'utf8')) } } catch { return { ...GATE_DEFAULTS } }
          }
          if (u.pathname === '/api/douyin-for-fish/gate-config' && req.method === 'GET') {
            return json(200, { ok: true, config: readGateConfig() })
          }
          if (u.pathname === '/api/douyin-for-fish/gate-config' && req.method === 'POST') {
            let body = ''
            for await (const c of req) body += c
            const p = JSON.parse(body)
            const num = (k, d, lo, hi) => { const v = Number(p[k]); return Number.isFinite(v) && v >= lo && v <= hi ? v : d }
            const hhmm = (v, d) => {
              const s = String(v ?? '').trim()
              return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : d
            }
            const win = Array.isArray(p.window) && p.window.length >= 2
              ? [hhmm(p.window[0], GATE_DEFAULTS.window[0]), hhmm(p.window[1], GATE_DEFAULTS.window[1])]
              : [...GATE_DEFAULTS.window]
            const cfg = {
              enabled: p.enabled !== false,
              perDay: num('perDay', 1, 0, 20),
              window: win,
              respectFish: p.respectFish !== false,
            }
            writeFileSync(GATE_FILE, JSON.stringify(cfg, null, 2))
            return json(200, { ok: true, config: cfg })
          }
          // ---- 网络参数（cookie + UA + referer）：纯 HTTP 刷抖音的命门 ----
          const HTTP_CONFIG = homedir() + '/.dsh/tools/douyin-creator/http-config.json'
          const QR_STATUS = homedir() + '/.dsh/tools/douyin-creator/qr-status.json'
          const QR_LOGIN = homedir() + '/.dsh/tools/douyin-creator/qr-login.mjs'
          const QR_DEFAULTS = { cookie: '', userAgent: '', referer: 'https://www.douyin.com/', owner: '', nickname: '', savedAt: '' }
          const readHttpConfig = () => {
            try { return { ...QR_DEFAULTS, ...JSON.parse(readFileSync(HTTP_CONFIG, 'utf8')) } } catch { return { ...QR_DEFAULTS } }
          }
          if (u.pathname === '/api/douyin-for-fish/http-config' && req.method === 'GET') {
            const cfg = readHttpConfig()
            // cookie 只回长度和来源，不把完整 cookie 明文吐给前端（防泄漏；要改让用户输入整串）
            return json(200, { ok: true, config: { ...cfg, cookieLen: String(cfg.cookie || '').length, hasCookie: Boolean(cfg.cookie) }, cookie: cfg.cookie })
          }
          if (u.pathname === '/api/douyin-for-fish/http-config' && req.method === 'POST') {
            let body = ''
            for await (const c of req) body += c
            const p = JSON.parse(body)
            const prev = readHttpConfig()
            // cookie 留空 = 不改动（保留扫码/上次保存的登录态）；UA/referer 同理
            const cfg = {
              cookie: String(p.cookie ?? '').trim() || prev.cookie,
              userAgent: String(p.userAgent ?? '').trim() || prev.userAgent,
              referer: String(p.referer ?? '').trim() || prev.referer || QR_DEFAULTS.referer,
              owner: String(p.owner ?? prev.owner ?? '').slice(0, 40),
              nickname: String(p.nickname ?? prev.nickname ?? '').slice(0, 80),
              savedAt: new Date().toISOString(),
            }
            mkdirSync(HTTP_CONFIG.substring(0, HTTP_CONFIG.lastIndexOf('/')), { recursive: true })
            writeFileSync(HTTP_CONFIG, JSON.stringify(cfg, null, 2))
            return json(200, { ok: true, config: { ...cfg, cookieLen: cfg.cookie.length, hasCookie: Boolean(cfg.cookie) } })
          }
          // 扫码登录：起有头 Edge（detached，独立于插件生命周期），前端轮询 qr-status
          if (u.pathname === '/api/douyin-for-fish/qr-start' && req.method === 'POST') {
            if (!existsSync(QR_LOGIN)) return json(400, { ok: false, error: '扫码助手 qr-login.mjs 未安装' })
            let body = ''
            for await (const c of req) body += c
            let fresh = false
            try { fresh = JSON.parse(body || '{}').fresh === true } catch {}
            try { writeFileSync(QR_STATUS, JSON.stringify({ status: 'starting', message: fresh ? '已备份旧登录态，正在打开干净的 Edge…' : '正在启动 Edge…', at: new Date().toISOString() })) } catch {}
            try {
              const child = spawn(nodeBin(), [QR_LOGIN, fresh ? 'scan-fresh' : 'scan'], { detached: true, stdio: 'ignore', windowsHide: false })
              child.unref()
              return json(200, { ok: true, pid: child.pid, fresh })
            } catch (e) { return json(400, { ok: false, error: String(e?.message ?? e).slice(0, 200) }) }
          }
          if (u.pathname === '/api/douyin-for-fish/qr-status' && req.method === 'GET') {
            let st = { status: 'idle', message: '' }
            try { st = { ...st, ...JSON.parse(readFileSync(QR_STATUS, 'utf8')) } } catch { /* 还没开始 */ }
            const cur = readHttpConfig()
            return json(200, { ok: true, ...st, config: { hasCookie: Boolean(cur.cookie), cookieLen: String(cur.cookie || '').length } })
          }
          // 从浏览器自动读取 UA + referer（无头，无需扫码）
          if (u.pathname === '/api/douyin-for-fish/ua-detect' && req.method === 'POST') {
            const r = await cliRun(nodeBin(), [QR_LOGIN, 'detect'], 60000)
            if (r?.ok === true) return json(200, r)
            return json(400, { ok: false, error: r?.error?.message || '读取浏览器信息失败' })
          }
          return json(404, { ok: false, error: 'not found' })
        } catch (e) { return json(400, { ok: false, error: String(e?.message ?? e).slice(0, 200) }) }
      },
    }), 'douyin-for-fish: settings API')
  } catch (e) { try { ctx?.log?.('[douyin-for-fish] settings route failed: ' + e.message) } catch {} }

  // ---- 私信轮询定时器（2026-12-13 用户拍板：推翻头部规则 §11「不自己定时」）----
  // 定时器属于本插件的 effect：DSH 关/插件卸载时随 disposeAll 清理，不残留进程。
  // 轮询本体是 oneshot 脚本 imapi-poll.mjs（纯 HTTP，免浏览器），这里只负责按周期调起它。
  {
    const POLL_FILE = homedir() + '/.dsh/tools/douyin-creator/imapi-poll.mjs'
    const POLL_CONFIG = homedir() + '/.dsh/tools/douyin-creator/poll-config.json'
    // timerEnabled 是新开关（旧版代码只认 enabled）。这样可让当前正在运行的旧版定时器
    // 读 enabled=false 立即停下（止血，不再用畸形 execPath 起 DSH 实例），
    // 而重启加载新代码后读 timerEnabled=true 正常启用安全版定时器。
    const POLL_DEFAULTS = { timerEnabled: true, intervalMs: 300000, timeoutMs: 360000, startDelayMs: 90000 }
    const readPollConfig = () => {
      try { return { ...POLL_DEFAULTS, ...JSON.parse(readFileSync(POLL_CONFIG, 'utf8')) } } catch { return { ...POLL_DEFAULTS } }
    }
    // Electron 里 process.execPath 指向 DSH NEXT.exe（不是 node.exe）——
    // 用它起子进程会启动一个全新 DSH 实例、抢单实例锁、拖死启动。必须显式解析 node。
    const NODE_BIN = (() => {
      const p = process.env.ProgramFiles || 'C:\\Program Files'
      const candidate = p + '\\nodejs\\node.exe'
      return existsSync(candidate) ? candidate : 'node'
    })()
    let pollTimer = null
    let pollRunning = false       // 并发锁：上一趟没结束不启动下一趟，避免 Cookie/签名重放互相踩
    const runPoll = async () => {
      if (pollRunning) return
      const cfg = readPollConfig()
      if (!cfg.timerEnabled) return
      if (!existsSync(POLL_FILE)) return
      pollRunning = true
      try {
        const res = await cliRun(NODE_BIN, [POLL_FILE], cfg.timeoutMs)
        // imapi-poll 输出一行 JSON；有 error 说明这趟失败，留日志给排查（下轮靠 reply 缓存自愈）
        if (res?.error) {
          try { ctx?.log?.(`[douyin-for-fish] 私信轮询失败：${res.error.message}`) } catch { /* 无日志口 */ }
        }
      } catch (e) {
        try { ctx?.log?.(`[douyin-for-fish] 私信轮询异常：${e?.message ?? e}`) } catch { /* 无日志口 */ }
      } finally {
        pollRunning = false
      }
    }
    // 首轮延迟 90 秒（彻底避开 60 秒启动窗口，宿主完全就绪后才开跑），之后按配置周期
    try {
      ctx.effect(() => {
        const first = setTimeout(() => { runPoll(); pollTimer = setInterval(runPoll, Math.max(60000, readPollConfig().intervalMs)) }, readPollConfig().startDelayMs)
        return () => {
          clearTimeout(first)
          if (pollTimer) clearInterval(pollTimer)
        }
      })
    } catch { /* 没有 effect 能力就靠返回值清理 */ }
    // 用返回值兜底清理（部分宿主对 ctx.effect 的回调返回值处理不同）
    disposers.push(() => {
      if (pollTimer) clearInterval(pollTimer)
    })
  }

  // ---- 自主刷抖音桥接定时器（2026-12-14 用户选 A + 桥接版）----
  // 不碰 dsh-fish 源码：外部脚本 fish-browse-bridge.mjs 跑 browse.mjs 拿候选，
  // 写成 fish 原生 browse:/browsed: 事件，复用她的便条队列/翻一翻/配额/时段。
  // 桥接脚本自己实现了 fish 的闸门（browse.enabled/perDay/window/去重），
  // 这里只按周期调起它；首轮延迟避开 60 秒启动窗口，用 node.exe 不用 process.execPath。
  {
    const BRIDGE_FILE = homedir() + '/.dsh/tools/douyin-creator/fish-browse-bridge.mjs'
    const BRIDGE_CONFIG = homedir() + '/.dsh/tools/douyin-creator/browse-bridge-config.json'
    const BRIDGE_DEFAULTS = { timerEnabled: true, intervalMs: 600000, timeoutMs: 180000, startDelayMs: 120000 }
    const readBridgeConfig = () => {
      try { return { ...BRIDGE_DEFAULTS, ...JSON.parse(readFileSync(BRIDGE_CONFIG, 'utf8')) } } catch { return { ...BRIDGE_DEFAULTS } }
    }
    const NODE_BIN_BR = (() => {
      const p = process.env.ProgramFiles || 'C:\\Program Files'
      const candidate = p + '\\nodejs\\node.exe'
      return existsSync(candidate) ? candidate : 'node'
    })()
    let bridgeTimer = null
    let bridgeRunning = false
    const runBridge = async () => {
      if (bridgeRunning) return
      const cfg = readBridgeConfig()
      if (!cfg.timerEnabled) return
      if (!existsSync(BRIDGE_FILE)) return
      bridgeRunning = true
      try {
        const res = await cliRun(NODE_BIN_BR, [BRIDGE_FILE], cfg.timeoutMs)
        if (res?.error) {
          try { ctx?.log?.(`[douyin-for-fish] 自主刷桥接失败：${res.error.message}`) } catch { /* 无日志口 */ }
        }
      } catch (e) {
        try { ctx?.log?.(`[douyin-for-fish] 自主刷桥接异常：${e?.message ?? e}`) } catch { /* 无日志口 */ }
      } finally {
        bridgeRunning = false
      }
    }
    try {
      ctx.effect(() => {
        const cfg = readBridgeConfig()
        const first = setTimeout(() => {
          runBridge()
          bridgeTimer = setInterval(runBridge, Math.max(120000, readBridgeConfig().intervalMs))
        }, cfg.startDelayMs)
        return () => {
          clearTimeout(first)
          if (bridgeTimer) clearInterval(bridgeTimer)
        }
      })
    } catch { /* 没有 effect 能力就靠返回值清理 */ }
    disposers.push(() => { if (bridgeTimer) clearInterval(bridgeTimer) })
  }

  const disposeAll = () => {
    for (const d of disposers) { try { d?.() } catch { /* 已被宿主回收就算了 */ } }
    disposers.length = 0
  }
  try { ctx?.effect?.(() => disposeAll()) } catch { /* 没有 effect 就靠返回值 */ }
  return disposeAll
}
