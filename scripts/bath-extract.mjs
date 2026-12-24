// バース大学の走りのデータ（Carter ら 2024、doi 10.15125/BATH-01341、CC BY 4.0）から、使うものだけを取り出す。
//   残すもの：腰（仙骨）と背中（T10）のセンサーの加速度・角速度、走る側の床の力、骨盤4つと首・胸の上の印。走りの記録だけ（歩き・立ちは使わない）
//   走り1本 約45MB（元の圧縮のまま）→ 約3MB。元のファイル（raw/）は消さずに残す
// 動かし方：node scripts/bath-extract.mjs [P002 P003 …]（なければ全員。もう出してあるものは飛ばす）
//   同時に流すときは、人を分けて何本か動かす：ls <BATH_DIR>/raw | cut -c1-4 | sort -u | xargs -P 6 -n 5 node scripts/bath-extract.mjs
//   読むのは scripts/bath-fetch.mjs が取った BATH_DIR（既定 ~/Developer/research-data/bath）の raw/<名前>.c3d.gz、出す先は runs/<名前>.json.gz。使うのは sim/bath-data.ts
// リポジトリには入れない
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

const DIR = process.env.BATH_DIR ?? join(homedir(), 'Developer/research-data/bath')
const RAW = join(DIR, 'raw')
const OUT = join(DIR, 'runs')
const MARKERS = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS', 'CV7', 'SJN']
const STEP = 3 // アナログ 1500Hz → 500Hz（もとは、センサー 519Hz・床の力 1000Hz）
const MISSING = -32768

// C3D の頭：項目の名前 → 値（Intel の並び・小数の形だけ読む）
export function header(b) {
  const p0 = (b[0] - 1) * 512
  if (b[p0 + 3] !== 84) throw new Error('Intel 以外の C3D は読めません')
  const groups = new Map()
  const raw = []
  for (let i = p0 + 4; ; ) {
    const n = Math.abs(b.readInt8(i))
    const g = b.readInt8(i + 1)
    if (n === 0) break
    const name = b.toString('latin1', i + 2, i + 2 + n)
    const off = i + 2 + n
    if (g < 0) groups.set(-g, name)
    else raw.push({ g, name, at: off + 2 })
    const next = b.readUInt16LE(off)
    if (next === 0) break
    i = off + next
  }
  const out = new Map()
  for (const { g, name, at } of raw) out.set(`${groups.get(g) ?? g}:${name}`, value(b, at))
  return out
}
function value(b, at) {
  const type = b.readInt8(at)
  const nd = b[at + 1]
  const dims = [...b.subarray(at + 2, at + 2 + nd)]
  const n = dims.reduce((s, d) => s * d, 1)
  const p = at + 2 + nd
  if (type === -1) return Array.from({ length: dims[0] ? n / dims[0] : 0 }, (_, k) => b.toString('latin1', p + k * dims[0], p + (k + 1) * dims[0]).trim())
  const read = { 1: (k) => b.readInt8(p + k), 2: (k) => b.readInt16LE(p + 2 * k), 4: (k) => b.readFloatLE(p + 4 * k) }[type]
  return Array.from({ length: n }, (_, k) => read(k))
}

const int16 = (v, unit) => (Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round(v / unit))) : MISSING)
const pack = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')

export function extract(b) {
  const h = header(b)
  const labels = h.get('ANALOG:LABELS')
  const used = h.get('POINT:USED')[0]
  const chans = h.get('ANALOG:USED')[0]
  const rate = h.get('POINT:RATE')[0]
  const aRate = h.get('ANALOG:RATE')[0]
  const per = Math.round(aRate / rate)
  const width = used * 4 + chans * per
  const from = (h.get('POINT:DATA_START')[0] - 1) * 512
  // コマの数は、頭の2バイトの数（65535 で頭打ち）でなく LONG_FRAMES から。ファイルの大きさも超えない
  const frames = Math.min(h.get('POINT:LONG_FRAMES')?.[0] ?? Infinity, Math.floor((b.length - from) / 4 / width))
  const d = new DataView(b.buffer, b.byteOffset + from)
  const f32 = (k) => d.getFloat32(k * 4, true)
  const scale = h.get('ANALOG:SCALE').map((s) => s * h.get('ANALOG:GEN_SCALE')[0])
  const cal = h.get('FORCE_PLATFORM:CAL_MATRIX') // 6×6 を2枚。対角だけ（V → N）
  const n = Math.floor((frames * per) / STEP)
  const analog = (c, unit, k = 1) => {
    const o = new Int16Array(n)
    for (let i = 0; i < n; i++) {
      const s = i * STEP
      o[i] = int16(f32(Math.floor(s / per) * width + used * 4 + (s % per) * chans + c) * scale[c] * k, unit)
    }
    return pack(o)
  }
  const imu = (place) => Object.fromEntries(['ACC X', 'ACC Y', 'ACC Z', 'GYRO X', 'GYRO Y', 'GYRO Z'].map((k) => {
    const c = labels.indexOf(`${place}_${k}`)
    if (c < 0) throw new Error(`${place}_${k} がない`)
    return [k.replace(' ', '').toLowerCase(), analog(c, k.startsWith('ACC') ? 0.0005 : 0.0625)]
  }))
  const points = Object.fromEntries(MARKERS.map((m) => {
    const j = h.get('POINT:LABELS').indexOf(m)
    const o = new Int16Array(frames * 3).fill(MISSING)
    if (j >= 0) for (let f = 0; f < frames; f++) {
      const at = f * width + j * 4
      if (f32(at + 3) >= 0) for (let k = 0; k < 3; k++) o[f * 3 + k] = int16(f32(at + k), 0.1)
    }
    return [m, pack(o)]
  }))
  return {
    seconds: frames / rate, cropped: h.get('PROCESSING:Cropped Measurement Start Frame')?.[0] ?? null,
    imuHz: aRate / STEP, imuUnits: { acc: 0.0005, gyro: 0.0625 }, sacrum: imu('Sacrum'), t10: imu('T10'), // g・°/s
    forceHz: aRate / STEP, forceUnit: 0.1, force: { x: analog(0, 0.1, cal[0]), y: analog(1, 0.1, cal[7]), z: analog(2, 0.1, cal[14]) }, // N（床が押す向きは負）
    pointHz: rate, pointUnit: 0.1, points, // mm
  }
}

function main(ids) {
  mkdirSync(OUT, { recursive: true })
  const files = readdirSync(RAW).filter((f) => /^P\d+_(flat|uphill|downhill)run_.*\.c3d\.gz$/.test(f) && (!ids.length || ids.includes(f.slice(0, 4)))).sort()
  for (const f of files) {
    const file = join(OUT, f.replace(/\.c3d\.gz$/, '.json.gz'))
    if (existsSync(file)) continue
    try {
      const o = extract(gunzipSync(readFileSync(join(RAW, f))))
      writeFileSync(file, gzipSync(JSON.stringify(o)))
      console.log(f, `${o.seconds.toFixed(1)}秒`)
    } catch (e) {
      console.log(f, '読めなかった：', e.message)
    }
  }
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) main(process.argv.slice(2))
