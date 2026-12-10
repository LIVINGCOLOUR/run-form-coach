// Running Injury Clinic のデータ（Ferber ら 2024）の zip から、走り1本ずつの「ピッチの材料」だけを取り出して CSV にする。
//   データ：figshare+ 24255795（CC BY 4.0）の ric_data.zip（22.75GB、JSON 2,506 個。Deflate64 なので macOS の unzip で解く）
//   1つずつ読み（scripts/zip-member.mjs。macOS の unzip がこの zip の一覧を読めないため）、JSON を読んで値だけ残す
//   （全体は展開しない。48GB になる）。zip の中のものは実行しない。
//   出すもの（FERBER_DIR/ferber-runs.csv）：
//     走りの長さ、dv_r（データについてくる処理のコード gait_steps.m が出した値）の STRIDE_RATE・STRIDE_LENGTH・STANCE_TIME の左右、
//     別の材料として、足の印（L_foot_1〜4・R_foot_1〜4 の平均）の上下の位置の自己相関の周期から出したストライドの数（/分）、
//     立った姿勢（joints）の腰の印（L_hip・R_hip）と母趾球・小趾球の印（first・fifth）の高さ（脚の長さの目安。測った脚の長さではない）。
// 動かし方：FERBER_DIR=~/Developer/research-data/ferber-ric node scripts/ferber-extract.mjs
//   FERBER_DIR に ric_data.zip と run_data_meta.csv を置く。4 本ずつ並べて読む（数十分）。結果は sim/cadence-ferber.sim.ts が読む。
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listMembers, readMember } from './zip-member.mjs'

const DIR = process.env.FERBER_DIR
if (!DIR) throw new Error('FERBER_DIR を指定してください')
const ZIP = join(DIR, 'ric_data.zip')
const OUT = join(DIR, 'ferber-runs.csv')
const PAR = 4

const members = listMembers(ZIP).filter((m) => m.name.endsWith('.json'))

// 足の印の上下（y、mm）の平均。欠けた印（数でないもの）は除く
function footHeight(run, side) {
  const ms = [1, 2, 3, 4].map((k) => run[`${side}_foot_${k}`]).filter(Array.isArray)
  const n = Math.max(0, ...ms.map((m) => m.length))
  return Array.from({ length: n }, (_, i) => {
    const v = ms.map((m) => m[i]?.[1]).filter((x) => typeof x === 'number' && Number.isFinite(x))
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN
  })
}

// 自己相関がいちばん高い周期（0.45〜1.2 秒）を1ストライドとする。山の頂を放物線でならす
function strideByAutocorr(y0, hz) {
  const ok = y0.filter(Number.isFinite)
  if (ok.length < 2 * hz) return { spm: NaN, r: NaN, rHalf: NaN }
  const m = ok.reduce((a, b) => a + b, 0) / ok.length
  const y = y0.map((v) => (Number.isFinite(v) ? v - m : NaN))
  const r = (L) => {
    let sxy = 0
    let sxx = 0
    let syy = 0
    for (let i = 0; i + L < y.length; i++) {
      if (!Number.isFinite(y[i]) || !Number.isFinite(y[i + L])) continue
      sxy += y[i] * y[i + L]
      sxx += y[i] ** 2
      syy += y[i + L] ** 2
    }
    return sxy / Math.sqrt(sxx * syy)
  }
  let best = -1
  let bestL = 0
  for (let L = Math.round(0.45 * hz); L <= Math.round(1.2 * hz); L++) {
    const v = r(L)
    if (v > best) [best, bestL] = [v, L]
  }
  const a = r(bestL - 1)
  const c = r(bestL + 1)
  const den = a - 2 * best + c
  const L = bestL + (den !== 0 ? (0.5 * (a - c)) / den : 0)
  // 半分の周期（反対の足の1歩ぶん）での相関も残す：1歩ではなく1ストライドを拾っていることの確かめ
  return { spm: (60 * hz) / L, r: best, rHalf: r(Math.round(L / 2)) }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
const yOf = (j, k) => num(j?.[k]?.[1])

function rowOf(m, d) {
  const [, sub, file] = m.split('/')
  const run = d.running
  const hasRun = run && !Array.isArray(run) && Object.keys(run).length > 0
  const hz = num(Array.isArray(d.hz_r) ? d.hz_r[0] : d.hz_r)
  const dv = d.dv_r && !Array.isArray(d.dv_r) ? d.dv_r : null
  const frames = hasRun ? Math.max(...Object.values(run).map((a) => (Array.isArray(a) ? a.length : 0))) : 0
  const acL = hasRun ? strideByAutocorr(footHeight(run, 'L'), hz) : { spm: NaN, r: NaN, rHalf: NaN }
  const acR = hasRun ? strideByAutocorr(footHeight(run, 'R'), hz) : { spm: NaN, r: NaN, rHalf: NaN }
  const j = d.joints ?? {}
  const mt = ['L_first', 'L_fifth', 'R_first', 'R_fifth'].map((k) => yOf(j, k)).filter(Number.isFinite)
  return {
    sub, file, hasRun: hasRun ? 1 : 0, hz, frames, durS: hasRun ? frames / hz : NaN,
    srL: num(dv?.left?.STRIDE_RATE), srR: num(dv?.right?.STRIDE_RATE),
    slL: num(dv?.left?.STRIDE_LENGTH), slR: num(dv?.right?.STRIDE_LENGTH),
    stL: num(dv?.left?.STANCE_TIME), stR: num(dv?.right?.STANCE_TIME),
    acL: acL.spm, acR: acR.spm, acRL: acL.r, acRR: acR.r, acHalfL: acL.rHalf, acHalfR: acR.rHalf,
    hipMm: (yOf(j, 'L_hip') + yOf(j, 'R_hip')) / 2, mtMm: mt.length ? mt.reduce((a, b) => a + b, 0) / mt.length : NaN,
  }
}

async function one(m, w) {
  const s = await readMember(ZIP, m, join(tmpdir(), `ferber-${process.pid}-${w}.zip`))
  if (Buffer.byteLength(s) !== m.usize) throw new Error(`大きさがちがう ${m.name}`)
  let d
  try {
    d = JSON.parse(s)
  } catch {
    d = JSON.parse(s.replace(/\bNaN\b/g, 'null').replace(/-?\bInfinity\b/g, 'null'))
  }
  return rowOf(m.name, d)
}

const rows = []
const errors = []
let next = 0
async function worker(w) {
  while (next < members.length) {
    const m = members[next++]
    try {
      rows.push(await one(m, w))
    } catch (e) {
      errors.push(`${m.name}: ${e.message}`)
    }
    if ((rows.length + errors.length) % 250 === 0) console.log(`${rows.length + errors.length}/${members.length}`)
  }
}
await Promise.all(Array.from({ length: PAR }, (_, w) => worker(w)))
const cols = Object.keys(rows[0])
rows.sort((a, b) => (a.sub + a.file).localeCompare(b.sub + b.file))
writeFileSync(OUT, [cols.join(','), ...rows.map((r) => cols.map((c) => (typeof r[c] === 'number' && !Number.isFinite(r[c]) ? '' : r[c])).join(','))].join('\n') + '\n')
console.log(`書いた：${OUT}（${rows.length} 個、読めなかったもの ${errors.length}）`)
for (const e of errors) console.log('  ' + e)
