/**
 * pb-decode —— 通用 protobuf 线格式（wire format）解码器
 * 不依赖 .proto 定义，按 varint/length-delimited/fixed32/fixed64 递归解析成字段树。
 * 用途：逆向抖音 IM 接口，抽取消息正文/方向/评论卡字段。
 */

// 读 varint，返回 [value, newOffset]
export function readVarint(buf, off) {
  let result = 0n, shift = 0n, b
  do {
    if (off >= buf.length) throw new Error('varint 越界')
    b = buf[off++]
    result |= BigInt(b & 0x7f) << shift
    shift += 7n
    if (shift > 70n) throw new Error('varint 过长')
  } while (b & 0x80)
  return [result, off]
}

const WT = { 0: 'varint', 1: 'fixed64', 2: 'len', 5: 'fixed32' }

// 递归解析一段 buffer 成 [{field, wire, value, children?}]
export function decodeFields(buf, depth = 0) {
  const out = []
  let off = 0
  if (depth > 12) return out
  while (off < buf.length) {
    try {
      const [tag, o1] = readVarint(buf, off)
      off = o1
      const field = Number(tag >> 3n)
      const wire = Number(tag & 7n)
      if (field === 0) break
      let value, children
      if (wire === 0) {
        const [v, o2] = readVarint(buf, off); off = o2; value = v
      } else if (wire === 2) {
        const [len, o2] = readVarint(buf, off); off = o2
        const n = Number(len)
        if (n < 0 || off + n > buf.length) { out.push({ field, wire: 2, error: `len=${n} 越界` }); break }
        const slice = buf.subarray(off, off + n); off += n
        // 尝试当子消息解析：只有当解析结果"看起来合理"才递归
        value = slice
        try {
          const sub = decodeFields(slice, depth + 1)
          if (sub.length && sub.every(s => !s.error)) children = sub
        } catch { /* 不是子消息，当原始字节 */ }
      } else if (wire === 1) {
        if (off + 8 > buf.length) break
        value = buf.readBigUInt64LE(off); off += 8
      } else if (wire === 5) {
        if (off + 4 > buf.length) break
        value = buf.readUInt32LE(off); off += 4
      } else {
        out.push({ field, wire, error: '未知 wire type' }); break
      }
      out.push({ field, wire: WT[wire] || wire, value, children })
    } catch (e) {
      out.push({ error: e.message.slice(0, 60), at: off })
      break
    }
  }
  return out
}

// 抽取所有可读 UTF-8 字符串（长度>=n），带字段路径
export function collectStrings(fields, path = '', minLen = 2) {
  const strings = []
  const dec = new TextDecoder('utf-8')
  const walk = (arr, p) => {
    for (const f of arr) {
      if (f.error) continue
      const fp = `${p}.${f.field}`
      if (f.wire === 'len' && Buffer.isBuffer(f.value)) {
        // 只有不包含控制字符且可解码为 utf8 才算字符串
        const s = dec.decode(f.value)
        const printable = !/[\x00-\x08\x0e-\x1f]/.test(s)
        if (printable && s.length >= minLen) strings.push({ path: fp, text: s })
        if (f.children) walk(f.children, fp + '{}')
      } else if (f.children) {
        walk(f.children, fp + '{}')
      }
    }
  }
  walk(fields, path)
  return strings
}

// 打印字段树
export function printTree(fields, indent = 0) {
  const dec = new TextDecoder('utf-8')
  const pad = '  '.repeat(indent)
  for (const f of fields) {
    if (f.error) { console.log(`${pad}ERR ${f.error}`); continue }
    let v = f.value
    if (f.wire === 'len' && Buffer.isBuffer(v)) {
      const s = dec.decode(v)
      const printable = !/[\x00-\x08\x0e-\x1f]/.test(s)
      v = printable ? `str(${v.length})="${s.slice(0, 80)}"` : `bytes(${v.length})=${v.subarray(0, 16).toString('hex')}`
    } else if (typeof v === 'bigint') v = v.toString()
    console.log(`${pad}f${f.field} [${f.wire}] ${v}`)
    if (f.children) printTree(f.children, indent + 1)
  }
}
