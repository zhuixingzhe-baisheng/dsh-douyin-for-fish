/**
 * douyin-for-fish —— lib/patrol.mjs
 * ============================================================================
 * 评论巡检的台账与素材组装（移植 dsh-bilibili-dafeiyu 的台账思想，JSON 版）。
 *   - 台账：~/.dsh/douyin-for-fish/patrol-ledger.json（插件自己的家，不碰 fish 数据）
 *   - 楼层状态机：new →（M3 回复流程）pending → confirmed / skipped
 *   - 纯表情楼层直接跳过（移植 only_emoji 正则）
 *   - 创作者本人的楼层不是"观众评论"，单独标记
 * 永不抛错给宿主。
 * ============================================================================
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 纯表情判定（移植 douyin_comments.py 的 EMOJI 正则） */
const EMOJI = new RegExp(
  '^(?:\\s|\\[(?:图片表情|捂脸|比心|赞|爱心|玫瑰|呲牙|微笑|大笑|流泪|抱抱|笑哭|害羞|鼓掌|感谢|偷笑|色|耶|发呆|看|送心)\\]|[0-9#*]\\ufe0f?\\u20e3|' +
  '[\\u{1f000}-\\u{1faff}\\u2600-\\u27bf\\u2b50\\u2764\\u00a9\\u00ae][\\ufe0e\\ufe0f]?|\\u200d|[\\u{e0020}-\\u{e007f}])+$',
  'u',
)

export function onlyEmoji(text) {
  return typeof text === 'string' && text.trim().length > 0 && EMOJI.test(text)
}

export function ledgerPath(home) {
  return join(home, 'douyin-for-fish', 'patrol-ledger.json')
}

export function loadLedger(home) {
  try { return JSON.parse(readFileSync(ledgerPath(home), 'utf8')) } catch { return { floors: {}, ownerUid: '', nickname: '' } }
}

export function saveLedger(home, ledger) {
  const file = ledgerPath(home)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(ledger, null, 2), 'utf8')
}

const floorKey = (account, work, cid) => `${account}:${work}:${cid}`

/**
 * 把一次巡检采到的楼层并进台账。
 * 返回 {newFloors, skippedEmoji, mineCount, total} —— newFloors 是值得她看的观众新楼层。
 * 规则（移植 inspect()）：
 *   - 创作者本人（user===ownerUid）的楼层：不算观众评论；若此前有 new 状态的楼层，
 *     说明我们（M3）回复过它 → 升级 confirmed（M2 阶段先只记录）
 *   - 纯表情：新楼层直接 skipped
 *   - 其余新楼层：new
 */
export function mergeFloors(ledger, account, work, floors, ownerUid) {
  const newFloors = []
  let skippedEmoji = 0
  let mineCount = 0
  for (const f of floors || []) {
    const key = floorKey(account, work, f.id)
    const existing = ledger.floors[key]
    if (String(f.user) === String(ownerUid)) {
      mineCount++
      if (existing && existing.state === 'new') {
        existing.state = 'confirmed'
        existing.receipt = f.id
        existing.confirmedAt = new Date().toISOString()
      }
      continue
    }
    if (existing) continue // 台账里已有，不重复报
    if (onlyEmoji(f.text)) { skippedEmoji++; continue }
    const record = {
      state: 'new',
      account, work,
      cid: f.id, parent: f.parent || '', root: f.root || '0',
      name: f.name || '', text: f.text || '',
      user: f.user || '',
      count: f.count || 0,
      seenAt: new Date().toISOString(),
    }
    ledger.floors[key] = record
    newFloors.push(record)
  }
  return { newFloors, skippedEmoji, mineCount, total: (floors || []).length }
}

/** 巡检结果 → 素材 JSON（quotes：新楼层原话；facts：计数） */
export function patrolMaterial({ works, newFloors, skippedEmoji, errors }) {
  const facts = [
    { label: '本次检查作品数', value: String(works.length) },
    { label: '新观众评论', value: String(newFloors.length) },
    { label: '纯表情跳过', value: String(skippedEmoji) },
  ]
  if (errors?.length) facts.push({ label: '未能检查', value: errors.map(e => e.work).join(',').slice(0, 100) })
  const quotes = newFloors.slice(0, 40).map((f) => ({
    text: String(f.text || '').slice(0, 500),
    kind: 'comment',
    by: '评论者：' + (f.name || '抖音用户'),
    url: `https://www.douyin.com/video/${f.work}?comment_id=${f.cid}`,
  }))
  if (!facts.length && !quotes.length) return null
  return JSON.stringify({
    dshFishMaterial: 1,
    source: 'douyin',
    key: 'douyin:creator:patrol:' + new Date().toISOString().slice(0, 13),
    title: '我作品下的新评论',
    kind: 'fact',
    facts,
    quotes,
  })
}
