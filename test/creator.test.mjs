import { test } from 'node:test'
import assert from 'node:assert/strict'
import { objectRows, validId, projection, projectAll, worksMaterial } from '../lib/creator.mjs'

test('objectRows 认得 ItemIds 信封（官方 CLI 实测格式）', () => {
  const rows = objectRows({ ItemIds: [7627691867282609317], AwemeList: [] })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].item_id, 7627691867282609317)
})

test('objectRows 认得 AwemeList 与嵌套 data', () => {
  const rows = objectRows({ data: { aweme_list: [{ aweme_id: '123', desc: 'a' }] } })
  assert.equal(rows[0].aweme_id, '123')
})

test('objectRows favorites 走 favorites 字段', () => {
  const rows = objectRows({ favorites: [{ item_id: '456' }] }, true)
  assert.equal(rows[0].item_id, '456')
})

test('objectRows 不认识的格式抛错', () => {
  assert.throws(() => objectRows({ hello: 1 }), /尚未识别/)
})

test('validId 边界', () => {
  assert.equal(validId('7412345678901234567'), true)
  assert.equal(validId('0123'), false)
  assert.equal(validId(''), false)
  assert.equal(validId('99999999999999999999999'), false)
})

test('projection 投影出 id/title/url', () => {
  const p = projection({ aweme_id: '7412345678901234567', desc: '测试' })
  assert.equal(p.id, '7412345678901234567')
  assert.equal(p.url, 'https://www.douyin.com/video/7412345678901234567')
  assert.equal(p.title, '测试')
})

test('projection 缺编号返回 null；projectAll 整批拒绝', () => {
  assert.equal(projection({ desc: '没id' }), null)
  assert.throws(() => projectAll([{ aweme_id: '123' }, { desc: 'x' }]), /缺少可验证的编号/)
})

test('worksMaterial 产出契约 JSON，works 条目进 facts', () => {
  const items = [
    { id: '111', title: '第一个', url: 'https://www.douyin.com/video/111' },
    { id: '222', title: '第二个', url: 'https://www.douyin.com/video/222' },
  ]
  const j = JSON.parse(worksMaterial(items, '作品'))
  assert.equal(j.dshFishMaterial, 1)
  assert.equal(j.source, 'douyin')
  assert.equal(j.facts[0].label, '作品数量')
  assert.equal(j.facts[1].value, 'https://www.douyin.com/video/111')
  assert.ok(j.facts.length <= 20)
})
