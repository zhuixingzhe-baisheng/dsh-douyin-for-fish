import { fetchFeedHttp, searchHttp, fetchShareHttp } from './feed-http.mjs'
console.log('=== 推荐流 fetchFeedHttp ===')
try {
  const feed = await fetchFeedHttp(8)
  console.log('条数=', feed.length)
  for (const v of feed.slice(0, 5)) console.log(`  [${v.id}] ${v.author}: ${v.title.slice(0, 40)} (赞${v.digg}/评${v.comment}) ${v.cover ? '有封面' : '无封面'}`)
} catch (e) { console.log('ERR', String(e?.message ?? e)) }
console.log('=== 搜索 searchHttp ===')
try {
  const s = await searchHttp('我的世界', 6)
  console.log('条数=', s.length)
  for (const v of s.slice(0, 5)) console.log(`  [${v.id}] ${v.author}: ${v.title.slice(0, 40)}`)
} catch (e) { console.log('ERR', String(e?.message ?? e)) }
console.log('=== 私信分享 fetchShareHttp ===')
try {
  const sh = await fetchShareHttp()
  console.log('条数=', sh.length)
  for (const v of sh.slice(0, 5)) console.log(`  [${v.id}] ${v.author}: ${v.title.slice(0, 40)} ${v.cover ? '有封面' : '无封面'}`)
} catch (e) { console.log('ERR', String(e?.message ?? e)) }
