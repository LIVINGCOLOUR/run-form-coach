// sim/cadence-ferber.sim.ts の道具：Running Injury Clinic のデータ（Ferber 2024）の読み込み・絞り込みと、数の道具。
//   読むもの（FERBER_DIR の中）：run_data_meta.csv（データについてくる人の表）と ferber-runs.csv（scripts/ferber-extract.mjs が zip から出したもの）
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// ---- 数の道具 ----
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
export const sd = (xs: number[]) => {
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}
// 分位（並べて直線で補う。R の type 7）
export function quantile(xs: number[], q: number) {
  const s = xs.slice().sort((a, b) => a - b)
  const h = (s.length - 1) * q
  const lo = Math.floor(h)
  return s[lo] + (h - lo) * ((s[Math.min(lo + 1, s.length - 1)] ?? s[lo]) - s[lo])
}
export function pearson(x: number[], y: number[]) {
  const mx = mean(x)
  const my = mean(y)
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
  }
  return sxy / Math.sqrt(sxx * syy)
}
// 決まった種から同じ乱数を出す（mulberry32）。流し直しても同じ結果になる
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function invert(M: number[][]) {
  const n = M.length
  const A = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    ;[A[c], A[piv]] = [A[piv], A[c]]
    const d = A[c][c]
    for (let j = 0; j < 2 * n; j++) A[c][j] /= d
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = A[r][c]
      for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j]
    }
  }
  return A.map((r) => r.slice(n))
}
// 最小二乗（切片つき）。係数・標準誤差・残差の SD・調整済み R²
export function ols(X: number[][], y: number[]) {
  const n = y.length
  const A = X.map((r) => [1, ...r])
  const p = A[0].length
  const XtX = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)))
  const Xty = Array.from({ length: p }, (_, i) => A.reduce((s, r, k) => s + r[i] * y[k], 0))
  const inv = invert(XtX)
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * Xty[j], 0))
  const res = A.map((r, k) => y[k] - r.reduce((s, v, j) => s + v * beta[j], 0))
  const df = n - p
  const s2 = res.reduce((s, e) => s + e * e, 0) / df
  const ss = y.reduce((s, v) => s + (v - mean(y)) ** 2, 0)
  return { beta, se: inv.map((r, i) => Math.sqrt(s2 * r[i])), df, resSd: Math.sqrt(s2), adjR2: 1 - s2 / (ss / (n - 1)) }
}
export const predictWith = (beta: number[], x: number[]) => beta[0] + x.reduce((s, v, j) => s + v * beta[j + 1], 0)
// k 分割の交差検証：それぞれの本を、その本を含まない残りで作った式で当てた値
export function cvPredict(X: number[][], y: number[], k: number, seed: number) {
  const r = rng(seed)
  const fold = y.map(() => Math.floor(r() * k))
  const pred = new Array<number>(y.length)
  for (let f = 0; f < k; f++) {
    const tr = y.map((_, i) => i).filter((i) => fold[i] !== f)
    const fit = ols(tr.map((i) => X[i]), tr.map((i) => y[i]))
    y.forEach((_, i) => {
      if (fold[i] === f) pred[i] = predictWith(fit.beta, X[i])
    })
  }
  return pred
}
// 人を取り直す bootstrap で、係数 j の 95% 区間（分位の 2.5%・97.5%）
export function bootCoef(X: number[][], y: number[], j: number, reps: number, seed: number) {
  const r = rng(seed)
  const bs: number[] = []
  for (let b = 0; b < reps; b++) {
    const idx = y.map(() => Math.floor(r() * y.length))
    bs.push(ols(idx.map((i) => X[i]), idx.map((i) => y[i])).beta[j])
  }
  return { lo: quantile(bs, 0.025), hi: quantile(bs, 0.975) }
}

// ---- 読み込み ----
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  const t = text.replace(/^﻿/, '')
  const endCell = () => {
    row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    rows.push(row)
    row = []
  }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q && c === '"' && t[i + 1] === '"') {
      cell += '"'
      i++
    } else if (c === '"') q = !q
    else if (q) cell += c
    else if (c === ',') endCell()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      endRow()
    } else cell += c
  }
  if (cell || row.length) endRow()
  const head = rows[0]
  return rows.slice(1).filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

export interface Run {
  sub: string; file: string; age: number; heightM: number; massKg: number; sex: 'F' | 'M'; ms: number; kmh: number
  injured: boolean; level: string
  cad: number // dv_r の左右のストライドの数（/分）の和 ＝ 歩/分
  cadL: number; cadR: number // 片足ずつ（ストライド/分 × 2）
  acCad: number // 足の印の上下の周期から出した歩/分（左右の平均 × 2）
  acHalf: number; durS: number; duty: number; legM: number; slXsr: number
}
export interface Dropped { reason: string; n: number }

const n = (s: string | undefined) => (s === undefined || s === '' || s === 'NaN' ? NaN : Number(s))
// README の「けがなし」：InjDefn が No injury で、InjJoint が No injury か空、SpecInjury が空
function uninjured(m: Record<string, string>) {
  const j = m.InjJoint.toLowerCase().replace(/\s/g, '')
  const empty = (s: string) => s === '' || s === 'NULL' || s === 'N/A' || s === 'NaN'
  return m.InjDefn.toLowerCase() === 'no injury' && (empty(m.InjJoint) || /^noinjury(,noinjury)?$/.test(j)) && empty(m.SpecInjury)
}

// 絞り込みの決まり（結果を見る前に決めた）。順に当て、落ちた理由ごとに数える
export const RULES = {
  plaus: '身長 120〜215cm・体重 30〜160kg・年齢 10〜90 歳・性別が女か男（前の調べと同じ）',
  json: 'zip の中に JSON があり、走りの印と dv_r のストライドの数が左右ともある',
  range: 'ピッチ（dv_r）が 120〜230 歩/分',
  lr: 'dv_r の左と右のちがいが 3% 以内（片足の着地の取りこぼしの疑いを除く）',
  ac: 'dv_r と、足の印の周期から出したピッチのちがいが 3% 以内',
  duty: '接地時間 × ストライドの数 ÷ 60 が 0.5 未満（片足の接地がストライドの半分を超えるのは歩き。走りでは両足が浮く時間がある）',
}
export function loadRuns(dir: string) {
  const meta = parseCsv(readFileSync(join(dir, 'run_data_meta.csv'), 'utf8'))
  const ex = new Map(parseCsv(readFileSync(join(dir, 'ferber-runs.csv'), 'utf8')).map((r) => [`${r.sub}/${r.file}`, r]))
  const dropped: Dropped[] = []
  const drop = (reason: string, before: number, after: number) => dropped.push({ reason, n: before - after })
  const all = meta.map((m) => ({ m, e: ex.get(`${m.sub_id}/${m.filename}`) }))
  let rs = all.filter(({ m }) => {
    const [h, w, a] = [n(m.Height), n(m.Weight), n(m.age)]
    return h >= 120 && h <= 215 && w >= 30 && w <= 160 && a >= 10 && a <= 90 && (m.Gender === 'Female' || m.Gender === 'Male')
  })
  drop(RULES.plaus, all.length, rs.length)
  const plausible = rs.length
  const ok1 = (e: Record<string, string> | undefined) => !!e && e.hasRun === '1' && n(e.srL) > 0 && n(e.srR) > 0
  let k = rs.length
  rs = rs.filter(({ e }) => ok1(e))
  drop(RULES.json, k, rs.length)
  const runs: Run[] = rs.map(({ m, e }) => toRun(m, e!))
  const loose = runs.slice()
  const steps: [string, (r: Run) => boolean][] = [
    [RULES.range, (r) => r.cad >= 120 && r.cad <= 230],
    [RULES.lr, (r) => Math.abs(r.cadL - r.cadR) / r.cad <= 0.03],
    [RULES.ac, (r) => Math.abs(r.acCad - r.cad) / r.cad <= 0.03],
    [RULES.duty, (r) => r.duty < 0.5],
  ]
  let strict = runs
  for (const [why, f] of steps) {
    k = strict.length
    strict = strict.filter(f)
    drop(why, k, strict.length)
  }
  return { metaRows: meta.length, metaPeople: new Set(meta.map((m) => m.sub_id)).size, plausible, extracted: ex.size, dropped, loose, strict }
}
function toRun(m: Record<string, string>, e: Record<string, string>): Run {
  const ms = n(m.speed_r)
  const srL = n(e.srL)
  const srR = n(e.srR)
  const sr = (srL + srR) / 2
  const stance = (n(e.stL) + n(e.stR)) / 2
  const leg = (n(e.hipMm) - n(e.mtMm)) / 1000
  return {
    sub: m.sub_id, file: m.filename, age: n(m.age), heightM: n(m.Height) / 100, massKg: n(m.Weight), sex: m.Gender === 'Female' ? 'F' : 'M',
    ms, kmh: ms * 3.6, injured: !uninjured(m), level: m.Level || '（空）',
    cad: srL + srR, cadL: 2 * srL, cadR: 2 * srR, acCad: n(e.acL) + n(e.acR), acHalf: (n(e.acHalfL) + n(e.acHalfR)) / 2,
    durS: n(e.durS), duty: (stance * sr) / 60, legM: leg, slXsr: (((n(e.slL) + n(e.slR)) / 2) * sr) / 60,
  }
}
// 1人1本：いちばん早い日の走り（README が平均を出すときの決め方と同じ）。ファイル名は日時（YYYYMMDDTHHMMSS）なので並べ替えで決まる
export function firstPerPerson(runs: Run[]) {
  const by = new Map<string, Run>()
  for (const r of runs) {
    const cur = by.get(r.sub)
    if (!cur || r.file < cur.file) by.set(r.sub, r)
  }
  return [...by.values()]
}
