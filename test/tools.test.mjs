import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractShareUrl, buildMaterial, resolveVideoId } from '../lib/douyin.mjs'

test('extractShareUrl 从分享口令里抠出短链', () => {
  const text = '7.88 Kfx:/ 复制打开抖音，看看【xxx的作品】真的假的 https://v.douyin.com/iRNBho6/ 😄'
  assert.equal(extractShareUrl(text), 'https://v.douyin.com/iRNBho6')
})

test('extractShareUrl 认得完整视频页链接', () => {
  assert.equal(extractShareUrl('看这个 https://www.douyin.com/video/7412345678901234567'), 'https://www.douyin.com/video/7412345678901234567')
})

test('extractShareUrl 没链接时返回空串', () => {
  assert.equal(extractShareUrl('今天天气不错'), '')
})

test('resolveVideoId 直接接受数字 id', async () => {
  assert.equal(await resolveVideoId('7412345678901234567'), '7412345678901234567')
})

test('resolveVideoId 从普通链接里取 id（不发网络请求）', async () => {
  assert.equal(await resolveVideoId('https://www.douyin.com/video/7412345678901234567'), '7412345678901234567')
  assert.equal(await resolveVideoId('https://www.douyin.com/discover?modal_id=7412345678901234567'), '7412345678901234567')
})

test('buildMaterial 产出符合素材契约的 JSON', () => {
  const raw = buildMaterial({
    key: 'https://www.douyin.com/video/123',
    title: '测试视频',
    at: '2026-12-11T00:00:00.000Z',
    info: { author: '某人', digg: 123, comment: 4, share: 5, collect: 6, createTime: 1765400000 },
    comments: [{ text: '第一条评论', by: '评论者：小明', like: 9 }],
  })
  const j = JSON.parse(raw)
  assert.equal(j.dshFishMaterial, 1)
  assert.equal(j.source, 'douyin')
  assert.equal(j.key, 'https://www.douyin.com/video/123')
  assert.ok(Array.isArray(j.facts) && j.facts.length >= 1)
  assert.equal(j.quotes[0].text, '第一条评论')
  assert.equal(j.kind, 'fact')
})

test('buildMaterial 单句超 500 字被钳住、条数超 40 被截断', () => {
  const long = '啊'.repeat(900)
  const many = Array.from({ length: 50 }, (_, i) => ({ text: 'c' + i, by: 'u' + i, like: i }))
  const raw = buildMaterial({ key: 'k', title: 't', info: null, comments: many.map((c) => ({ ...c, text: long })) })
  const j = JSON.parse(raw)
  assert.ok(j.quotes.length <= 40)
  for (const q of j.quotes) assert.ok(q.text.length <= 500)
})

test('buildMaterial 没有事实也没有评论时返回 null（空素材不收）', () => {
  assert.equal(buildMaterial({ key: 'k', title: 't', info: null, comments: [] }), null)
})
