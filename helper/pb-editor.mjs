/**
 * pb-editor —— protobuf 字节级编辑器（不丢未知字段）
 * parseFields/encodeFields 保留所有字段原始字节，只重算 len 字段的长度前缀。
 * patch(buf, path, value) 按字段路径替换值，自动向上重算长度。
 * 用途：动态替换 IM 请求里的 conversation_id / 文本 / UUID / stime。
 */
import { readVarint } from './pb-decode.mjs'

export function encodeVarint(v) {
  let x = BigInt(v), out = []
  while (x > 0x7fn) {
    out.push(Number((x & 0x7fn) | 0x80n))
    x >>= 7n
  }
  out.push(Number(x))
  return Buffer.from(out)
}

// 只按 wire type 切分，len 字段 payload 原样保留为 Buffer（不递归猜测子消息）
export function parseFields(buf) {
  const out = []
  let off = 0
  while (off < buf.length) {
    const [tag, o1] = readVarint(buf, off); off = o1
    const field = Number(tag >> 3n), wire = Number(tag & 7n)
    if (field === 0) break
    if (wire === 0) {
      const [v, o] = readVarint(buf, off); off = o
      out.push({ field, wire, value: v })
    } else if (wire === 2) {
      const [len, o] = readVarint(buf, off); off = o
      const n = Number(len)
      out.push({ field, wire, payload: buf.subarray(off, off + n) }); off += n
    } else if (wire === 1) {
      out.push({ field, wire, payload: buf.subarray(off, off + 8) }); off += 8
    } else if (wire === 5) {
      out.push({ field, wire, payload: buf.subarray(off, off + 4) }); off += 4
    } else break
  }
  return out
}

export function encodeFields(fields) {
  const parts = []
  for (const f of fields) {
    if (f.wire === 0) {
      parts.push(encodeVarint((BigInt(f.field) << 3n)), encodeVarint(f.value))
    } else {
      parts.push(encodeVarint((BigInt(f.field) << 3n) | BigInt(f.wire)), encodeVarint(BigInt(f.payload.length)), f.payload)
    }
  }
  return Buffer.concat(parts)
}

// path: [字段号, 字段号, ...]，沿 len 字段递归到叶子；叶子按 wire 写入新值
export function patch(buf, path, value) {
  const fields = parseFields(buf)
  const descend = (fs, pi) => {
    const target = path[pi]
    const f = fs.find(x => x.field === target)
    if (!f) throw new Error(`字段 ${target} 不存在 (path=${path.join('.')}, level=${pi})`)
    if (pi === path.length - 1) {
      if (f.wire === 2) f.payload = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8')
      else f.value = BigInt(value)
    } else {
      if (f.wire !== 2) throw new Error(`字段 ${target} 非 len，不能递归`)
      const sub = parseFields(f.payload)
      descend(sub, pi + 1)
      f.payload = encodeFields(sub)
    }
  }
  descend(fields, 0)
  return encodeFields(fields)
}

// 字节级等长替换（用于 UUID 等已存在多次的值）
export function replaceEqual(buf, oldS, newS) {
  const a = Buffer.from(oldS, 'utf8'), b = Buffer.from(newS, 'utf8')
  if (a.length !== b.length) throw new Error(`不等长: ${a.length} vs ${b.length}`)
  const out = Buffer.from(buf)
  let count = 0, idx = 0
  while ((idx = out.indexOf(a, idx)) >= 0) {
    b.copy(out, idx); idx += b.length; count++
  }
  return { buf: out, count }
}
