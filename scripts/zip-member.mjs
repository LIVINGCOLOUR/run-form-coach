// 大きい zip（Zip64・Deflate64）から1つずつ取り出す道具。scripts/ferber-extract.mjs が使う。
//   macOS の unzip 6.0 は Deflate64 を解けるが、22GB の ric_data.zip では中身の一覧（central directory）を見つけられない
//   （「extra bytes at beginning」「start of central directory not found」。md5 は figshare と一致している）。
//   そこで一覧はここで Zip64 の決まりどおりに読み、1つのメンバーの圧縮されたままのバイトを「そのメンバーだけの小さい zip」に組み直して unzip -p で解く。
//   unzip が中で CRC を確かめるので、組み直しの間違いは unzip のエラーになる。
import { spawn } from 'node:child_process'
import { closeSync, openSync, readSync, statSync, unlinkSync, writeFileSync } from 'node:fs'

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len)
  readSync(fd, b, 0, len, pos)
  return b
}
const u64 = (b, o) => Number(b.readBigUInt64LE(o))

// central directory を読む：[{ name, method, crc, csize, usize, offset }]
export function listMembers(zip) {
  const fd = openSync(zip, 'r')
  const size = statSync(zip).size
  const tail = readAt(fd, size - 65558, 65558)
  const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (e < 0) throw new Error('EOCD がない')
  let count = tail.readUInt16LE(e + 10)
  let cdSize = tail.readUInt32LE(e + 12)
  let cdOff = tail.readUInt32LE(e + 16)
  const loc = e - 20
  if (loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
    const z = readAt(fd, u64(tail, loc + 8), 56)
    if (z.readUInt32LE(0) !== 0x06064b50) throw new Error('Zip64 の EOCD がない')
    count = u64(z, 32)
    cdSize = u64(z, 40)
    cdOff = u64(z, 48)
  }
  const cd = readAt(fd, cdOff, cdSize)
  closeSync(fd)
  const out = []
  for (let p = 0, k = 0; k < count; k++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error(`central directory が壊れている（${k}）`)
    const [nl, xl, cl] = [cd.readUInt16LE(p + 28), cd.readUInt16LE(p + 30), cd.readUInt16LE(p + 32)]
    const m = { name: cd.toString('utf8', p + 46, p + 46 + nl), method: cd.readUInt16LE(p + 10), crc: cd.readUInt32LE(p + 16), csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24), offset: cd.readUInt32LE(p + 42) }
    zip64Extra(m, cd.subarray(p + 46 + nl, p + 46 + nl + xl))
    out.push(m)
    p += 46 + nl + xl + cl
  }
  return out
}
// Zip64 の追加欄（0x0001）：0xFFFFFFFF になっている値だけが、usize・csize・offset の順に入る
function zip64Extra(m, x) {
  for (let q = 0; q + 4 <= x.length; ) {
    const [id, len] = [x.readUInt16LE(q), x.readUInt16LE(q + 2)]
    if (id === 1) {
      let r = q + 4
      for (const k of ['usize', 'csize', 'offset'])
        if (m[k] === 0xffffffff) {
          m[k] = u64(x, r)
          r += 8
        }
    }
    q += 4 + len
  }
}

// 1つのメンバーを、そのメンバーだけの zip（tmp）に組み直して unzip -p で解き、文字列で返す
export function readMember(zip, m, tmp) {
  const fd = openSync(zip, 'r')
  const lh = readAt(fd, m.offset, 30)
  if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`local header がない ${m.name}`)
  const data = readAt(fd, m.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28), m.csize)
  closeSync(fd)
  const fn = Buffer.from(m.name.split('/').pop())
  const h = Buffer.alloc(30)
  h.writeUInt32LE(0x04034b50, 0)
  h.writeUInt16LE(21, 4)
  h.writeUInt16LE(m.method, 8)
  h.writeUInt32LE(m.crc, 14)
  h.writeUInt32LE(m.csize, 18)
  h.writeUInt32LE(m.usize, 22)
  h.writeUInt16LE(fn.length, 26)
  const c = Buffer.alloc(46)
  c.writeUInt32LE(0x02014b50, 0)
  c.writeUInt16LE(21, 4)
  c.writeUInt16LE(21, 6)
  c.writeUInt16LE(m.method, 10)
  c.writeUInt32LE(m.crc, 16)
  c.writeUInt32LE(m.csize, 20)
  c.writeUInt32LE(m.usize, 24)
  c.writeUInt16LE(fn.length, 28)
  const e = Buffer.alloc(22)
  e.writeUInt32LE(0x06054b50, 0)
  e.writeUInt16LE(1, 8)
  e.writeUInt16LE(1, 10)
  e.writeUInt32LE(46 + fn.length, 12)
  e.writeUInt32LE(30 + fn.length + data.length, 16)
  writeFileSync(tmp, Buffer.concat([h, fn, data, c, fn, e]))
  return new Promise((resolve, reject) => {
    const p = spawn('unzip', ['-p', tmp])
    const chunks = []
    let err = ''
    p.stdout.on('data', (b) => chunks.push(b))
    p.stderr.on('data', (b) => (err += b))
    p.on('error', reject)
    p.on('close', (code) => {
      unlinkSync(tmp)
      if (code !== 0) reject(new Error(`unzip ${code} ${m.name} ${err.trim()}`))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}
