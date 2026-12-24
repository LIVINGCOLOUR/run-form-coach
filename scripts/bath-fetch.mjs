// バース大学の走りのデータ（Carter ら 2024、CC BY 4.0）から、使う走りのファイルだけを取る。
//   1人分の zip（約570MB）をまるごと取らず、zip の一覧を読んで、要る走りの場所だけを取る（HTTP の Range）。
//   取ったものは、もとの圧縮のまま raw/<名前>.c3d.gz に置く（gunzip で c3d にもどる。もどすときに中身の壊れも分かる）。使うところだけにするのは scripts/bath-extract.mjs
// 動かし方：node scripts/bath-fetch.mjs P044 P021 …（もう取ってあるものは飛ばす。途中で止めても、続きから取れる）
//   走りの種類は BATH_RUNS（既定は sim/plan-phone-bath.md で決めた4本。all なら zip の中の全部）、置き場所は BATH_DIR、同時に取る数は BATH_AT_ONCE（既定 4）
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const PAGE = 'https://researchdata.bath.ac.uk/1341/'
const OUT = join(process.env.BATH_DIR ?? join(homedir(), 'Developer/research-data/bath'), 'raw')
const RUNS = (process.env.BATH_RUNS ?? 'flatrun_norm,uphillrun_norm,flatrun_slow,downhillrun_slow').split(',')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
let total = 0

// 一部だけを取る。だめなときは、間をあけて3回まで
async function range(url, from, to, tries = 3) {
  try {
    const r = await fetch(url, { headers: { Range: `bytes=${from < 0 ? from : `${from}-${to}`}` } })
    if (r.status !== 206) throw new Error(`${url}：${r.status}（一部だけ取れない）`)
    const b = Buffer.from(await r.arrayBuffer())
    total += b.length
    return { b, size: Number(r.headers.get('content-range')?.split('/')[1]) }
  } catch (e) {
    if (tries <= 1) throw e
    await wait(10000)
    return range(url, from, to, tries - 1)
  }
}

// zip の一覧（4GB より小さい zip だけ）
async function members(url) {
  const { b, size } = await range(url, -65558)
  const e = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (e < 0) throw new Error(`zip の終わりが見つからない：${url}`)
  const [n, len, off] = [b.readUInt16LE(e + 10), b.readUInt32LE(e + 12), b.readUInt32LE(e + 16)]
  const start = size - b.length
  const cd = off >= start ? b.subarray(off - start, off - start + len) : (await range(url, off, off + len - 1)).b
  const out = []
  for (let p = 0, k = 0; k < n; k++) {
    const [nl, xl, cl] = [cd.readUInt16LE(p + 28), cd.readUInt16LE(p + 30), cd.readUInt16LE(p + 32)]
    out.push({ name: cd.toString('utf8', p + 46, p + 46 + nl).split('/').pop(), method: cd.readUInt16LE(p + 10), crc: cd.readUInt32LE(p + 16), csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24), offset: cd.readUInt32LE(p + 42) })
    p += 46 + nl + xl + cl
  }
  return { list: out.filter((m) => m.name), size }
}

// zip の中の1つを、解かずに gzip の形にする（頭と、終わりの確かめの数を付けかえるだけ）
async function asGzip(url, m, size) {
  // 頭の長さは読むまで分からないので、少し多めに取る。zip の終わりを越えて頼むと断られる（416）ので、終わりで止める
  const { b } = await range(url, m.offset, Math.min(size, m.offset + 30 + 1024 + m.csize) - 1)
  if (b.readUInt32LE(0) !== 0x04034b50) throw new Error(`zip の中の頭がない：${m.name}`)
  const at = 30 + b.readUInt16LE(26) + b.readUInt16LE(28)
  const z = b.subarray(at, at + m.csize)
  if (z.length !== m.csize) throw new Error(`途中までしか取れていない：${m.name}`)
  if (m.method !== 8) return gzipSync(z, { level: 1 })
  const end = Buffer.alloc(8)
  end.writeUInt32LE(m.crc, 0)
  end.writeUInt32LE(m.usize, 4)
  return Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]), z, end])
}

// 取るもの：BATH_RUNS の走り。zip にないものは名前を出す
function wanted(id, list) {
  if (RUNS[0] === 'all') return list
  return RUNS.flatMap((run) => {
    const m = list.find((x) => x.name.includes(`_${run}_`) && x.name.endsWith('.c3d'))
    if (!m) console.log(id, run, 'がない（', list.map((x) => x.name).join(' '), '）')
    return m ? [m] : []
  })
}
async function take(url, m, size) {
  const file = join(OUT, `${m.name}.gz`)
  if (existsSync(file)) return
  writeFileSync(`${file}.part`, await asGzip(url, m, size))
  renameSync(`${file}.part`, file)
  const sec = (Date.now() - t0) / 1000
  console.log(new Date().toTimeString().slice(0, 8), m.name, `合計 ${(total / 1e6).toFixed(0)}MB`, `${(total / 1e6 / sec).toFixed(1)}MB/秒`)
}
async function person(id, html) {
  const url = new RegExp(`https?://researchdata\\.bath\\.ac\\.uk/1341/\\d+/${id}\\.zip`).exec(html)?.[0].replace(/^http:/, 'https:')
  if (!url) throw new Error(`${id} のファイルがない`)
  const { list, size } = await members(url)
  for (const m of wanted(id, list)) await take(url, m, size).catch((e) => console.log(m.name, '取れなかった：', e.message))
}

const html = await (await fetch(PAGE)).text()
mkdirSync(OUT, { recursive: true })
const queue = process.argv.slice(2)
await Promise.all(Array.from({ length: Number(process.env.BATH_AT_ONCE ?? 4) }, async () => {
  for (let id = queue.shift(); id; id = queue.shift()) await person(id, html).catch((e) => console.log(id, '取れなかった：', e.message))
}))
