import { test } from 'node:test'
import assert from 'node:assert/strict'
import { onlyEmoji, mergeFloors, patrolMaterial, loadLedger } from '../lib/patrol.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'

test('onlyEmoji 识别纯表情', () => {
  assert.equal(onlyEmoji('😂'), true)
  assert.equal(onlyEmoji('[赞]'), true)
  assert.equal(onlyEmoji('😂 好棒'), false)
  assert.equal(onlyEmoji(''), false)
  assert.equal(onlyEmoji(null), false)
})

function fixture() {
  return {
    floors: [
      { id: 'c1', parent: '', root: '0', user: 'u1', name: '小明', text: '太强了', count: 0, work: 'W1' },
      { id: 'c2', parent: '', root: '0', user: 'u2', name: '小红', text: '😂', count: 0, work: 'W1' },
      { id: 'c3', parent: '', root: '0', user: 'OWNER', name: '作者', text: '谢谢支持', count: 0, work: 'W1' },
    ],
    ownerUid: 'OWNER',
  }
}

test('mergeFloors：新观众评论进台账、纯表情跳过、创作者楼层不算观众', () => {
  const home = mkdtempSync(join(tmpdir(), 'dff-'))
  const ledger = loadLedger(home)
  const { newFloors, skippedEmoji, mineCount } = mergeFloors(ledger, 'acct', 'W1', fixture().floors, 'OWNER')
  assert.equal(newFloors.length, 1)
  assert.equal(newFloors[0].cid, 'c1')
  assert.equal(newFloors[0].state, 'new')
  assert.equal(skippedEmoji, 1)
  assert.equal(mineCount, 1)
  rmSync(home, { recursive: true, force: true })
})

test('mergeFloors 幂等：同一楼层第二次不重复报', () => {
  const home = mkdtempSync(join(tmpdir(), 'dff-'))
  const ledger = loadLedger(home)
  const floors = fixture().floors
  mergeFloors(ledger, 'acct', 'W1', floors, 'OWNER')
  const second = mergeFloors(ledger, 'acct', 'W1', floors, 'OWNER')
  assert.equal(second.newFloors.length, 0)
  rmSync(home, { recursive: true, force: true })
})

test('patrolMaterial 产出契约 JSON；零新评论也返回计数素材', () => {
  const newFloors = [{ cid: 'c1', work: 'W1', name: '小明', text: '太强了' }]
  const j = JSON.parse(patrolMaterial({ works: ['W1'], newFloors, skippedEmoji: 1, errors: [] }))
  assert.equal(j.dshFishMaterial, 1)
  assert.equal(j.source, 'douyin')
  assert.equal(j.quotes[0].text, '太强了')
  assert.ok(j.quotes[0].url.includes('comment_id=c1'))
  const empty = JSON.parse(patrolMaterial({ works: ['W1'], newFloors: [], skippedEmoji: 0, errors: [] }))
  assert.equal(empty.facts.find((f) => f.label === '新观众评论').value, '0')
  assert.equal(empty.quotes.length, 0)
})
