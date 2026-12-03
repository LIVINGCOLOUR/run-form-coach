// 仮想実験の材料（Blender の体）：研究データ（RBDS、Fukuchi 2017、CC BY 4.0）の印から、3Dの人の体（MakeHuman の体、CC0）を動かすための
// 関節の中心と体の部分の向きを作り、Blender（sim/blender/body.py）に渡す。Blender が書き出した動き（骨盤の骨・スマホの点・皮膚の点）を読む。
// 使うのは sim/blender.sim.ts
//
// 座標：sim/phone-data.ts と同じ 世界：x 前・y 左・z 上（m）。Blender の世界も同じ向きにする（体は +x を向かせる）
// 作り方：
//   1. 骨盤：phone-data.ts の pelvisFromMarkers で欠けを埋めた走りの印6つを、直立（static.txt）の印6つに重ねた回転と位置（剛体）。
//      直立の体の向き（左右の ASIS の真ん中 − PSIS の真ん中を水平にした向き）を +x に回したものを、Blender の体の立った形（rest）とみなす
//   2. 股関節の中心：直立の ASIS・PSIS から Harrington 2007 の式（骨盤の幅 PW・奥行き PD から、ASIS の真ん中を原点に
//      前 −0.24PD−9.9mm・上 −0.30PW−10.9mm・横 ±(0.33PW+7.3mm)）。骨盤の印の集まりで走りの各コマへ運ぶ。
//      sim/rbds.ts の loadTrial は大転子（GTR、体の外側の出っぱり）をカメラの「腰」にしているが、骨の回る中心は股関節なので、体の骨にはこちらを使う
//   3. 膝・足首の中心、かかと・つま先の付け根の下（足裏）：sim/rbds.ts の loadTrial と同じ決め方（直立の内外の印の真ん中を、太もも・すね・足の印の集まりで運ぶ）。
//      ただし、印の集まりのうち直立と走りで合わない印（1つ抜いて残りから運んだ位置が 20mm より離れる印。貼り直し・名前の取り違え）は除いて運ぶ
//      （loadTrial はその走りごと使わない。RBDS001 の秒速3.5m は右足の MT1 と MT5 の名前が入れ替わっている、など）
//   4. 体の部分の向き：長い軸（関節から関節）と、直立の「左」の向きをその部分の印の集まりで運んだもの。骨の長い軸はデータの関節に合わせ、ねじれは印の集まりで決める
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { carry, marker, table, type V3 } from './rbds'
import { PELVIS, apply, mul, nearestRotation, pelvisFromMarkers, rotZ, tr, type Mat, type PelvisMarker, type PelvisRun } from './phone-data'

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V3): V3 => scale(a, 1 / (norm(a) || 1))
const mean3 = (ps: V3[]): V3 => scale(ps.reduce(add, [0, 0, 0]), 1 / ps.length)
const ok = (p: V3) => p.every(Number.isFinite)
// RBDS の座標（X 前・Y 上・Z 右、mm）→ 世界（x 前・y 左・z 上、m）。phone-data.ts と同じ
const toWorld = (p: V3): V3 => [p[0] / 1000, -p[2] / 1000, p[1] / 1000]

export type Side = 'R' | 'L'
export const SEGMENTS = ['thighR', 'thighL', 'shankR', 'shankL', 'footR', 'footL'] as const
export type Segment = (typeof SEGMENTS)[number]
export const JOINTS = ['hipR', 'hipL', 'kneeR', 'kneeL', 'ankleR', 'ankleL', 'toeR', 'toeL', 'heelR', 'heelL'] as const
export type Joint = (typeof JOINTS)[number]

// Blender に渡すもの（JSON）。配列は コマ × 3（または 9）を1列に並べたもの
export interface BodyJob {
  id: string
  speed: string
  fps: number
  frames: number
  gender: 'M' | 'F'
  heightM: number
  massKg: number
  pelvisRot: number[] // 9N（行の順）。立った形（+x 向き）→ 世界 の回転
  hjcMid: number[] // 3N。左右の股関節の中心の真ん中
  joints: Record<Joint, number[]> // 3N
  left: Record<Segment, number[]> // 3N。体の部分の「左」の向き（立った形の左を運んだもの）
  psisRest: V3 // 腰の後ろ（左右の PSIS の真ん中）の場所。立った形の座標で、股関節の中心の真ん中から（m）
  hjcRest: Record<Side, V3> // 股関節の中心。同じく立った形の座標で、真ん中から
  floorZ: number // トレッドミルの面の高さ（m）：足裏の点（かかと・つま先の付け根の下）の高さの低いほう 2% のところ
  dropped: string[] // 印の集まりから除いた印
  gtrFromHjc: Record<Side, V3> // 大転子の印（直立）− 股関節の中心（立った形の座標、m）。股関節の式の確かめ用
  footRest: Record<Side, V3> // 直立の足首の中心 → つま先の付け根の下（立った形の座標、m）。足の骨の向きは、直立からの回り方で決める（body.py）
  // 人ごとに体を合わせる目安（body.py が MakeHuman の形と股関節の場所を合わせる）。halfW：股関節の中心の幅の半分、thighLen・calfLen：股関節の中心〜膝〜足首の長さ
  // （走りの全部のコマの平均、m）、skinGap：腰の後ろの皮膚が、PSIS の印の中心よりどれだけ前か（m。印の半径と台の厚みのぶん）
  // ankleHeight：直立のときの、足首の中心（内外のくるぶしの印の真ん中）の床からの高さ（m、左右の平均。研究データの人は靴をはいている）
  fit?: { halfW: number; thighLen: number; calfLen: number; skinGap: number; ankleHeight: number }
  shoes?: string // はかせる靴（MakeHuman の素材の .mhclo の場所）
  spine01?: 'pelvis' | 'trunk' | 'half' // 腰（spine_01）の骨の動かし方（body.py）
}

// 体の合わせ方の決まり（bodyJob の opts）。既定は、人ごとに合わせ、靴をはかせ、腰の骨は骨盤といっしょ
export interface BodyOpts {
  fit?: boolean
  shoes?: string | null
  spine01?: 'pelvis' | 'trunk' | 'half'
  skinGap?: number
}
// 既定の靴：MakeHuman の素材（makehuman_system_assets_cc0.zip、全部 CC0）の shoes06（青い運動靴）。~/Developer/research-data/blender/assets に、靴だけ取り出して置く
export const SHOES_DEFAULT = join(homedir(), 'Developer/research-data/blender/assets/clothes/shoes06/shoes06.mhclo')

// 直立と走りで合わない印を除く：1つ抜いて残りから運び、走りの本物との差（真ん中）が 20mm を超える印を、いちばん大きいものから1つずつ除く（3つは残す）
function goodCluster(s: (n: string) => V3, runM: (n: string) => V3[], names: string[], dropped: string[]): string[] {
  let use = names.filter((n) => ok(s(n)))
  for (const n of names) if (!use.includes(n)) dropped.push(`${n}（直立にない）`)
  for (;;) {
    if (use.length <= 3) return use
    let worst = ''
    let worstErr = 0
    for (const leave of use) {
      const rest = use.filter((n) => n !== leave)
      const cl = rest.map(runM)
      const got = carry(rest.map(s), s(leave), cl[0].map((_, i) => cl.map((m) => m[i])))
      const real = runM(leave)
      const err = got.map((p, i) => Math.hypot(p[0] - real[i][0], p[1] - real[i][1], p[2] - real[i][2])).filter(Number.isFinite).sort((x, y) => x - y)
      const med = err.length ? err[err.length >> 1] : Infinity
      if (med > worstErr) {
        worstErr = med
        worst = leave
      }
    }
    if (worstErr <= 20) return use
    dropped.push(`${worst}（${Number.isFinite(worstErr) ? Math.round(worstErr) + 'mm' : '走りにない'}）`)
    use = use.filter((n) => n !== worst)
  }
}

// 欠けたコマは前後の値でつなぐ（sim/rbds.ts の fill と同じ）
function fill(ps: V3[]): V3[] {
  const out = ps.slice()
  let i = 0
  while (i < out.length) {
    if (ok(out[i])) {
      i++
      continue
    }
    let j = i
    while (j < out.length && !ok(out[j])) j++
    const a = i > 0 ? out[i - 1] : out[j]
    const b = j < out.length ? out[j] : a
    for (let k = i; k < j; k++) {
      const u = (k - i + 1) / (j - i + 1)
      out[k] = [0, 1, 2].map((d) => a[d] + (b[d] - a[d]) * u) as V3
    }
    i = j
  }
  return out
}

// Harrington 2007 の股関節の中心（mm の式。印は世界の座標・m）
export function harrington(rasis: V3, lasis: V3, rpsis: V3, lpsis: V3): Record<Side, V3> {
  const am = scale(add(rasis, lasis), 0.5)
  const pm = scale(add(rpsis, lpsis), 0.5)
  const pw = norm(sub(rasis, lasis)) * 1000
  const pd = norm(sub(am, pm)) * 1000
  const z = unit(sub(rasis, lasis)) // 右
  const x0 = sub(am, pm)
  const x = unit(sub(x0, scale(z, dot(x0, z)))) // 前
  const y = cross(z, x) // 上
  const at = (side: 1 | -1): V3 => add(am, scale(add(add(scale(x, -0.24 * pd - 9.9), scale(y, -0.3 * pw - 10.9)), scale(z, side * (0.33 * pw + 7.3))), 1 / 1000))
  return { R: at(1), L: at(-1) }
}

const THIGH = (s: Side) => ['Top.Lateral', 'Bottom.Lateral', 'Top.Medial', 'Bottom.Medial'].map((p) => `${s}.Thigh.${p}`)
const SHANK = (s: Side) => ['Top.Lateral', 'Bottom.Lateral', 'Top.Medial', 'Bottom.Medial'].map((p) => `${s}.Shank.${p}`)
const FOOT = (s: Side) => ['Heel.Top', 'Heel.Bottom', 'Heel.Lateral', 'MT1', 'MT5'].map((m) => `${s}.${m}`)

export function infoOf(dir: string, subj: number): { gender: 'M' | 'F'; heightM: number; massKg: number } {
  const f = readdirSafe(dir).find((x) => /^RBDSinfo.*\.txt$/.test(x))
  if (!f) return { gender: 'M', heightM: NaN, massKg: NaN }
  const rows = readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => l.split('\t'))
  const c = (n: string) => rows[0].indexOf(n)
  const r = rows.slice(1).find((x) => Number(x[0]) === subj)
  if (!r) return { gender: 'M', heightM: NaN, massKg: NaN }
  return { gender: r[c('Gender')] === 'F' ? 'F' : 'M', heightM: Number(r[c('Height')]) / 100, massKg: Number(r[c('Mass')]) }
}
const readdirSafe = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : [])

export interface BodyData {
  job: BodyJob
  run: PelvisRun // phone-data.ts の骨盤（欠けを埋めた印と向き）。腰スマホの「印から」の道と同じもの
  psisRigid: V3[] // 腰の後ろ（直立の左右の PSIS の真ん中）を、骨盤の印の集まりで運んだ点（剛体。Blender の骨盤の骨につけた点と同じになるはず）
  // 骨盤の前（直立の左右の ASIS の真ん中）。立った形の座標で股関節の中心の真ん中から（m。psisRest と同じ形）。job には入れない
  // （job に足すと、②③④ の Blender の書き出しの指紋が全部変わるため。前の格子を作る job だけに足す：gridOut の front）
  asisRest: V3
  asisRestRL: Record<Side, V3> // 左右の ASIS（同じ座標）。前の格子の確かめ（印が体の皮膚からどれだけ離れているか）に使う
}

export function bodyJob(dir: string, id: string, speed: string, opts: BodyOpts = {}): BodyData {
  const st = table(join(dir, `${id}static.txt`))
  const rt = table(join(dir, `${id}runT${speed}markers.txt`))
  const sMm = (n: string): V3 => {
    const ps = marker(st, n).filter(ok)
    return ps.length ? mean3(ps) : [NaN, NaN, NaN]
  }
  const rMm = (n: string) => marker(rt, n)
  const sW = (n: string) => toWorld(sMm(n))
  const dropped: string[] = []

  // 1. 骨盤（phone-data.ts と同じ欠けの埋め方）
  const src = {} as Record<PelvisMarker, V3[]>
  for (const n of PELVIS) src[n] = rMm(n)
  const run = pelvisFromMarkers(src, 150)
  const N = run.frames
  const pelS = PELVIS.map(sW)
  const pelRun = Array.from({ length: N }, (_, f) => PELVIS.map((n) => run.pos[n][f]))
  // 直立の体の向き（水平の前の向き）
  const am = scale(add(sW('R.ASIS'), sW('L.ASIS')), 0.5)
  const pm = scale(add(sW('R.PSIS'), sW('L.PSIS')), 0.5)
  const yaw = (Math.atan2(am[1] - pm[1], am[0] - pm[0]) * 180) / Math.PI
  const Ys = rotZ(yaw) // 立った形（+x 向き）→ 直立の世界の向き
  // 直立 → 走りの回転：中心と、中心から x・y・z に 0.1m 離れた点を運ぶ
  const rotOf = (cl: V3[], pts: V3[][]) => {
    const ctr = mean3(cl)
    const o = carry(cl, ctr, pts)
    const ax = ([[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]] as V3[]).map((e) => carry(cl, add(ctr, e), pts))
    return o.map((p, f) => {
      const cols = ax.map((a) => scale(sub(a[f], p), 10))
      return nearestRotation([0, 1, 2].map((r) => [cols[0][r], cols[1][r], cols[2][r]]))
    })
  }
  const Rs = rotOf(pelS, pelRun)
  const pelvisR = Rs.map((R) => mul(R, Ys))
  // 2. 股関節の中心
  const hjc = harrington(sW('R.ASIS'), sW('L.ASIS'), sW('R.PSIS'), sW('L.PSIS'))
  const hjcMidS = scale(add(hjc.R, hjc.L), 0.5)
  const hipR = carry(pelS, hjc.R, pelRun)
  const hipL = carry(pelS, hjc.L, pelRun)
  const hjcMid = carry(pelS, hjcMidS, pelRun)
  const psisS = pm
  const psisRigid = carry(pelS, psisS, pelRun)
  // 3. 膝・足首・足裏の点（印の集まりで運ぶ）。4. 体の部分の左の向き
  const joints = { hipR, hipL } as Record<Joint, V3[]>
  const footRest = {} as Record<Side, V3>
  const left = {} as Record<Segment, V3[]>
  const leftS = apply(Ys, [0, 1, 0])
  const carryW = (names: string[], pts: V3[]) => {
    const cl = names.map((n) => rMm(n))
    const frames = cl[0].map((_, i) => cl.map((m) => m[i]))
    return pts.map((p) => fill(carry(names.map(sMm), p, frames)).map(toWorld))
  }
  const toMm = (p: V3): V3 => [p[0] * 1000, p[2] * 1000, -p[1] * 1000]
  let ankleHeightS = 0
  for (const s of ['R', 'L'] as Side[]) {
    ankleHeightS += (sW(`${s}.Ankle`)[2] + sW(`${s}.Ankle.Medial`)[2]) / 4 // 直立の床は RBDS の座標の高さ 0
    const kneeS = toMm(scale(add(sW(`${s}.Knee`), sW(`${s}.Knee.Medial`)), 0.5))
    const ankleS = toMm(scale(add(sW(`${s}.Ankle`), sW(`${s}.Ankle.Medial`)), 0.5))
    const hb = sMm(`${s}.Heel.Bottom`)
    const mt2 = sMm(`${s}.MT2`)
    const heelSole: V3 = [hb[0] - 10, 0, hb[2]]
    const toeSole: V3 = [mt2[0], 0, mt2[2]]
    const lMm = (p: V3): V3 => add(p, toMm(scale(leftS, 0.1)))
    footRest[s] = apply(tr(Ys), sub(toWorld(toeSole), toWorld(ankleS)))
    const th = goodCluster(sMm, rMm, THIGH(s), dropped)
    const sh = goodCluster(sMm, rMm, SHANK(s), dropped)
    const ft = goodCluster(sMm, rMm, FOOT(s), dropped)
    const [knee, kneeL] = carryW(th, [kneeS, lMm(kneeS)])
    const [ankle, ankleL] = carryW(sh, [ankleS, lMm(ankleS)])
    const [heel, toe, footO, footL] = carryW(ft, [heelSole, toeSole, ankleS, lMm(ankleS)])
    joints[`knee${s}`] = knee
    joints[`ankle${s}`] = ankle
    joints[`heel${s}`] = heel
    joints[`toe${s}`] = toe
    left[`thigh${s}`] = knee.map((p, f) => unit(scale(sub(kneeL[f], p), 10)))
    left[`shank${s}`] = ankle.map((p, f) => unit(scale(sub(ankleL[f], p), 10)))
    left[`foot${s}`] = footO.map((p, f) => unit(scale(sub(footL[f], p), 10)))
  }
  for (const k of JOINTS) if (!joints[k].every(ok)) throw new Error(`${id} ${speed}：${k} が作れません`)
  // トレッドミルの面：足裏の点の低いほう 2%
  const soles = [...joints.heelR, ...joints.heelL, ...joints.toeR, ...joints.toeL].map((p) => p[2]).sort((a, b) => a - b)
  const floorZ = soles[Math.floor(soles.length * 0.02)]
  const flat = (ps: V3[]) => ps.flatMap((p) => [p[0], p[1], p[2]])
  const restOf = (p: V3): V3 => apply(tr(Ys), sub(p, hjcMidS))
  const info = infoOf(dir, Number(id.slice(4)))
  const gtr = (s: Side) => apply(tr(Ys), sub(sW(`${s}.GTR`), hjc[s]))
  const job: BodyJob = {
    id, speed, fps: 150, frames: N, ...info,
    pelvisRot: pelvisR.flatMap((R) => [...R[0], ...R[1], ...R[2]]),
    hjcMid: flat(hjcMid),
    joints: Object.fromEntries(JOINTS.map((k) => [k, flat(joints[k])])) as Record<Joint, number[]>,
    left: Object.fromEntries(SEGMENTS.map((k) => [k, flat(left[k])])) as Record<Segment, number[]>,
    psisRest: restOf(psisS),
    hjcRest: { R: restOf(hjc.R), L: restOf(hjc.L) },
    floorZ, dropped,
    gtrFromHjc: { R: gtr('R'), L: gtr('L') },
    footRest,
  }
  if (opts.fit !== false) {
    const meanLen = (a: V3[], b: V3[]) => a.reduce((acc, p, f) => acc + norm(sub(p, b[f])), 0) / a.length
    job.fit = {
      halfW: (job.hjcRest.L[1] - job.hjcRest.R[1]) / 2,
      thighLen: (meanLen(joints.hipR, joints.kneeR) + meanLen(joints.hipL, joints.kneeL)) / 2,
      calfLen: (meanLen(joints.kneeR, joints.ankleR) + meanLen(joints.kneeL, joints.ankleL)) / 2,
      skinGap: opts.skinGap ?? 0.01,
      ankleHeight: ankleHeightS,
    }
  }
  const shoes = opts.shoes === undefined ? (existsSync(SHOES_DEFAULT) ? SHOES_DEFAULT : null) : opts.shoes
  if (shoes) job.shoes = shoes
  if (opts.spine01 && opts.spine01 !== 'pelvis') job.spine01 = opts.spine01
  return { job, run, psisRigid, asisRest: restOf(am), asisRestRL: { R: restOf(sW('R.ASIS')), L: restOf(sW('L.ASIS')) } }
}

// ---- Blender が書き出したもの（sim/blender/body.py） ----
// <名前>.json（決めた値・確かめの数）と <名前>.bin（コマ × 列 の float64、little endian。列の名前は json の cols）
export interface BodyOut {
  meta: Record<string, unknown> & { cols: string[]; frames: number }
  col: (name: string) => Float64Array
  v3: (name: string) => V3[] // name.x・name.y・name.z の3列
  mat: (name: string) => Mat[] // name.00 … name.22 の9列（行の順）
}
export function readBodyOut(base: string): BodyOut {
  const meta = JSON.parse(readFileSync(base + '.json', 'utf8')) as BodyOut['meta']
  const buf = readFileSync(base + '.bin')
  const all = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8)
  const C = meta.cols.length
  if (all.length !== C * meta.frames) throw new Error(`${base}.bin の大きさが合いません`)
  const col = (name: string) => {
    const k = meta.cols.indexOf(name)
    if (k < 0) throw new Error(`列 ${name} がありません`)
    const o = new Float64Array(meta.frames)
    for (let f = 0; f < meta.frames; f++) o[f] = all[f * C + k]
    return o
  }
  const v3 = (name: string) => {
    const [x, y, z] = ['x', 'y', 'z'].map((a) => col(`${name}.${a}`))
    return Array.from(x, (_, f) => [x[f], y[f], z[f]] as V3)
  }
  const mat = (name: string) => {
    const e = [0, 1, 2].map((r) => [0, 1, 2].map((c) => col(`${name}.${r}${c}`)))
    return Array.from({ length: meta.frames }, (_, f) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => e[r][c][f])))
  }
  return { meta, col, v3, mat }
}

// 点の動きと骨盤の向きから、phone-data.ts の PelvisRun と同じ形を作る（6つの印の場所に全部その点を入れる。BACK の重み 0.5＋0.5 でその点になる）。
// 向きは、走っている間の平均の向きを基準にする（phone-data.ts と同じ。一定の回転だけ違う向きを渡しても、同じ R になる）
export function runFromPoint(point: V3[], rot: Mat[], fps: number): PelvisRun {
  const N = point.length
  const avg = [0, 1, 2].map((r) => [0, 1, 2].map((k) => rot.reduce((s, R) => s + R[r][k], 0) / N))
  const Rbar = nearestRotation(avg)
  const R = rot.map((x) => mul(x, tr(Rbar)))
  const pos = {} as PelvisRun['pos']
  const shape = {} as PelvisRun['shape']
  for (const n of PELVIS) {
    pos[n] = point
    shape[n] = [0, 0, 0]
  }
  const zero = Object.fromEntries(PELVIS.map((n) => [n, 0])) as Record<PelvisMarker, number>
  return { fps, frames: N, pos, R, shape, missing: 0, missingBy: zero, longest: 0, lineFilled: 0, fitMm: 0 }
}

// Blender に渡す値の指紋（同じ値なら Blender を動かし直さない）
// スクリプトは、行まるごとのコメント（# で始まる行）を除いて指紋に入れる（説明を書き足しただけで、全部の走りを Blender で作り直さないように）
export const jobHash = (job: BodyJob, script: string) =>
  createHash('sha256').update(JSON.stringify(job)).update(script.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')).digest('hex').slice(0, 16)

// Blender の書き出しを読む。同じ入力（job と body.py の指紋）の書き出しが dir になければ、Blender を動かして作る。
// blend：.blend も保存するときの場所（静止画を描く走りだけ）
export function blenderOut(o: { bin: string; dir: string; work: string; job: BodyJob; tag: string; blend?: string | null; script?: string }): BodyOut {
  const scriptPath = o.script ?? 'sim/blender/body.py'
  const hash = jobHash(o.job, readFileSync(scriptPath, 'utf8'))
  mkdirSync(o.dir, { recursive: true })
  const base = join(o.dir, `${o.tag}-${hash}`)
  // .blend は名前に指紋が入らないので、横に指紋を書いた .hash を置いて、同じ入力で作ったものかを確かめる
  // （前の作り方の .blend が同じ名前で残っていて、それを今の体として描いてしまった：③ の RBDS010 秒速2.5m のふつうが裸足で描かれた）
  const blendOk = !o.blend || (existsSync(o.blend) && existsSync(o.blend + '.hash') && readFileSync(o.blend + '.hash', 'utf8') === hash)
  if (!(existsSync(base + '.json') && existsSync(base + '.bin') && blendOk)) {
    const jobFile = join(o.work, 'jobs', `${o.tag}.json`)
    mkdirSync(join(o.work, 'jobs'), { recursive: true })
    if (o.blend) mkdirSync(dirname(o.blend), { recursive: true })
    writeFileSync(jobFile, JSON.stringify(o.job))
    const log = execFileSync(o.bin, ['-b', '--python', scriptPath, '--', jobFile, base, ...(o.blend ? [o.blend] : [])], { encoding: 'utf8', maxBuffer: 64 << 20 })
    rmSync(jobFile)
    if (!log.includes('BODY_OK')) throw new Error(`${o.tag}：Blender が最後まで動きませんでした\n${log.slice(-2000)}`)
    if (o.blend) writeFileSync(o.blend + '.hash', hash)
    for (const f of readdirSync(o.dir)) if (f.startsWith(`${o.tag}-`) && !f.startsWith(`${o.tag}-${hash}`)) rmSync(join(o.dir, f))
  }
  return readBodyOut(base)
}

// ---- 腰の皮膚の格子の点（sim/blender/body_grid.py。腰スマホの付け方のずれの仮想実験、sim/plan-blender-mount.md の 3.1） ----
// body_grid.py は body.py をそのまま動かしてから格子の点を書き出す。body.py の中身が変わったら作り直すよう、job に body.py の指紋（bodyPy）を入れる。
// 書き出しは dir に置く（②③④ の書き出しと同じ名前の頭にすると、blenderOut が指紋の違う古いものとして消してしまうので、別のフォルダにする）
export interface GridPoint {
  dy: number // もとの点からの左右（cm、体の左が正）
  dz: number // 上下（cm、上が正）
  verts: number[] // 当たった面の頂点の番号
  weights: number[] // その面の中の場所（頂点の重み）
  outMm: number // 立った形で、もとにした印の点（後ろは PSIS の真ん中、前は ASIS の真ん中）より体の外へ何 mm か（負なら体の内）
  behindMm?: number // 後ろの格子だけ（outMm と同じ。前の書き出しの名前）
  normal: V3 // 立った形の面の向き
  rest: V3 // 立った形の点
}
export interface GridOut {
  body: BodyOut
  base: string // 書き出しの名前（拡張子なし）
  meta: { side: 'back' | 'front'; gridY: number[]; gridZ: number[]; psisRest: V3; origin: V3; pelvisRestRot: Mat; points: GridPoint[]; asisToSkinMm?: Record<Side, number> }
  pelvisW: Mat[] // 骨盤の骨の向き（世界）
  skin: (dy: number, dz: number) => V3[] // 皮膚の面の上の点（面の頂点の重みつきの平均）
  rigid: (dy: number, dz: number) => V3[] // 立った形の皮膚の面の点を、骨盤の骨に固く付けて運んだ点
}
// side：back（腰の後ろ。もとの点は直立の左右の PSIS の真ん中）か front（お腹の前、へその下。もとの点は左右の ASIS の真ん中の真上 FRONT_UP の高さの、お腹の皮膚の上。asisRest が要る）
export const FRONT_UP = 0.04 // m。へそは左右の ASIS を結ぶ線より 約9cm 上（検索結果の要約で、本文は確かめていない）。ポーチの真ん中はその間とみなした【仮】
// script：既定は body_grid.py。よい上体の体（sim/blender/body_ideal.py。body.py と body_grid.py を中で動かす）も同じ形で書き出すので、そのときは
// body_grid.py の指紋（gridPy）も job に入れる（body_grid.py が変わったら作り直す）
export function gridOut(o: { bin: string; dir: string; work: string; job: BodyJob; tag: string; blend?: string | null; side?: 'back' | 'front'; asisRest?: V3; asisRestRL?: Record<Side, V3>; script?: string }): GridOut {
  const script = o.script ?? 'sim/blender/body_grid.py'
  const bodyPy = jobHash({} as BodyJob, readFileSync('sim/blender/body.py', 'utf8'))
  if (o.side === 'front' && !o.asisRest) throw new Error('前の格子には asisRest が要ります')
  const extra = o.script ? { gridPy: jobHash({} as BodyJob, readFileSync('sim/blender/body_grid.py', 'utf8')) } : {}
  const job = (o.side === 'front' ? { ...o.job, bodyPy, ...extra, gridSide: 'front', asisRest: o.asisRest, asisRestRL: o.asisRestRL, frontUp: FRONT_UP } : { ...o.job, bodyPy, ...extra }) as unknown as BodyJob
  const hash = jobHash(job, readFileSync(script, 'utf8'))
  const base = join(o.dir, `${o.tag}-${hash}`)
  // 格子の書き出しがなければ（body.py の書き出しだけ残っていても）作り直す
  if (!existsSync(base + '.grid.bin')) for (const ext of ['.json', '.bin']) if (existsSync(base + ext)) rmSync(base + ext)
  const body = blenderOut({ ...o, job, script })
  if (!existsSync(base + '.grid.bin')) throw new Error(`${o.tag}：格子の点の書き出しがありません（body_grid.py が最後まで動かなかった）`)
  const meta = JSON.parse(readFileSync(base + '.grid.json', 'utf8')) as GridOut['meta'] & { cols: string[]; frames: number }
  const buf = readFileSync(base + '.grid.bin')
  const all = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8)
  const C = meta.cols.length
  if (all.length !== C * meta.frames) throw new Error(`${base}.grid.bin の大きさが合いません`)
  const ix = (name: string) => {
    const i = meta.cols.indexOf(name)
    if (i < 0) throw new Error(`格子の書き出しに ${name} の列がありません`)
    return i
  }
  const v3 = (name: string): V3[] => {
    const [a, b, c] = ['x', 'y', 'z'].map((k) => ix(`${name}.${k}`))
    return Array.from({ length: meta.frames }, (_, f) => [all[f * C + a], all[f * C + b], all[f * C + c]] as V3)
  }
  const e = [0, 1, 2].map((r) => [0, 1, 2].map((c) => ix(`pelvisW.${r}${c}`)))
  const pelvisW = Array.from({ length: meta.frames }, (_, f) => e.map((row) => row.map((i) => all[f * C + i])) as Mat)
  return { body, base, meta, pelvisW, skin: (dy, dz) => v3(`g${dy}_${dz}.skin`), rigid: (dy, dz) => v3(`g${dy}_${dz}.rigid`) }
}
