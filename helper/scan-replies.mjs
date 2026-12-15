/**
 * scan-replies —— 扫她近 7 天发出的评论下面有没有新回复
 * 让设置页「查回复间隔 / 每天最多递几条 / 允许回复别人」真正生效。
 * 依赖：publish-ledger.json（她发过的评论，含 cid）+ comments-http.mjs（读二级回复）
 * 输出：单行 JSON {ok, replies:[{video,cid,text,nickname,digg}], scanned, note}
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = dirname(fileURLToPath(import.meta.url))
const LEDGER = join(ROOT, 'publish-ledger.json')
const STATE = join(ROOT, 'scan-replies-state.json')
const CFG_FILE = join(ROOT, 'browse-config.json')

const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

function loadCfg() {
  try {
    const c = JSON.parse(readFileSync(CFG_FILE, 'utf8'))
    return { comment: c.comment || {}, owner: c.owner || {}, online: c.online || {} }
  } catch { return { comment: {}, owner: {}, online: {} } }
}

function allowed() {
  const cfg = loadCfg()
  if (cfg.online.enabled === false) return { ok: false, why: '主人关掉了「允许她上网」' }
  if (cfg.comment.replyToReplies === false) return { ok: false, why: '主人关掉了「允许回复别人」，不扫回复' }
  const per = Number(cfg.comment.replyPerDay ?? 4)
  return { ok: true, cfg, per }
}

function lastScanOk(scanEveryMin) {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'))
    const min = Math.max(1, Number(scanEveryMin) || 30)
    return (Date.now() - Number(s.at || 0)) < min * 60000
  } catch { return false }
}

function loadSeen() { try { return JSON.parse(readFileSync(STATE, 'utf8')).seen || {} } catch { return {} } }
function saveState(seen) {
  try { writeFileSync(STATE, JSON.stringify({ at: Date.now(), seen }, null, 2), 'utf8') } catch {}
}

async function main() {
  const { ok, why, cfg, per } = allowed()
  if (!ok) emit({ ok: true, scanned: 0, replies: [], note: why })
  const min = Number(cfg.comment.scanEveryMin ?? 30)
  if (lastScanOk(min) && !process.argv.includes('--force')) {
    emit({ ok: true, scanned: 0, replies: [], note: `上次查过还没到间隔（${min} 分钟），这趟跳过` })
  }
  if (!existsSync(LEDGER)) emit({ ok: true, scanned: 0, replies: [], note: '她还没发过评论，没有可查的楼层' })

  const ledger = JSON.parse(readFileSync(LEDGER, 'utf8'))
  const recs = (ledger.records || []).filter(r => r.cid && r.video && (Date.now() / 1000 - Number(r.ts || 0) < 7 * 86400)).slice(-20)
  if (!recs.length) { saveState(loadSeen()); emit({ ok: true, scanned: 0, replies: [], note: '近 7 天没有她发过的评论' }) }

  const { fetchReplies } = await import(pathToFileURL(join(ROOT, 'comments-http.mjs')).href)
  const seen = loadSeen()
  const fresh = []
  for (const r of recs) {
    try {
      const list = await fetchReplies(r.video, r.cid, 10)
      for (const c of list) {
        const key = String(c.cid || (r.cid + '|' + c.text))
        if (seen[key]) continue
        seen[key] = Date.now()
        fresh.push({ video: r.video, cid: c.cid, text: c.text, nickname: c.nickname, digg: c.digg })
        if (fresh.length >= per) break
      }
    } catch {}
    if (fresh.length >= per) break
  }
  saveState(seen)
  emit({ ok: true, scanned: recs.length, replies: fresh, note: fresh.length ? '查到新回复' : '近 7 天的评论下没有新回复' })
}

main().catch(e => emit({ ok: false, note: String(e?.message || e).slice(0, 200) }))
