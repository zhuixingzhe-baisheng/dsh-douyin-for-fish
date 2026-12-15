/**
 * dump-conversations.mjs —— 抓抖音会话列表（昵称/预览/私聊或群聊）
 * 输出：JSON { ok, conversations: [{id, name, preview, isGroup, secUids, convId, peerUid}] }
 * 供 douyin-for-fish 原生设置页的「私信许可」界面调用。
 *
 * 2026-12-13：改为纯 HTTP（get_message_by_init + im/user/info），彻底免浏览器。
 * 与 imapi-poll.mjs 同源，设置页和轮询都不再受抖音 IM 弹层 DOM 改版影响。
 */
import { fetchConversationsHttp } from './imapi-conversations.mjs'

const emit = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }
try {
  const r = await fetchConversationsHttp()
  emit(r, r.ok ? 0 : 1)
} catch (e) {
  emit({ ok: false, error: String(e?.message ?? e).slice(0, 200), conversations: [] }, 1)
}
