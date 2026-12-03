// 胸のセンサーなしでいけるか：公開データで確かめる（計画は sim/plan-no-chest.md の 3.5。線は結果を見る前に決めた）
//   問い：胸の角度（胸のセンサーが測るもの）を、頭の角度（頭のセンサー）と骨盤の角度（腰のスマホ）から言い当てられるか。
//         体ごと前に倒したとき、骨盤（腰のスマホ）はどれだけいっしょに動くか。
//   Riglet 2024（30人。立つ・楽なペース・速いペース。頭・胸・骨盤の印がある）：立つ → 走る、楽 → 速い、走りの中の5秒ごとの値で、胸を頭と骨盤から当てる
//   Van Hooren 2024（19人。同じ速さのふつうの走りと「上体を少し前に倒して走る」。胸と骨盤の印。頭の印はない）：胸の増えと骨盤の増えを人ごとに比べる
// 角度（横から見た面。前は骨盤の印の向き。度）：
//   頭＝頭の後ろ → 前の印の線が水平から下を向く角度（＋がうなずく向き）。胸（胸骨＝胸のセンサーの場所）＝ 胸骨の下 → 上の印の線が鉛直から前に倒れる角度。
//   胸（体幹の軸）＝ T10 と胸骨の下の真ん中 → C7 と胸骨の上の真ん中。背中＝ T10 → C7。骨盤＝ PSIS → ASIS の線が水平から下を向く角度（＋が前傾）
// 限り：どちらのデータにも、わざとの猫背はない（Van Hooren の「上体を前に」は体ごとの前傾の指示）。言えるのは、ふつうの走りの中の胸・頭・骨盤の関係まで。
//   印は骨の上の皮膚に貼ったもの。腰のスマホはお腹の上のポーチで、骨盤そのものではない。頭のセンサー・胸のセンサーの付け方のずれも入っていない
// 動かし方：RIGLET_DIR=<…/riglet> VH_DIR=<…/vanhooren> npx vitest run --config sim/vitest.config.ts sim/no-chest-public.sim.ts
//   結果は sim/result-no-chest-public.md
import { it as itAll } from 'vitest'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readC3D, type C3D } from './c3d'

const RIGLET = process.env.RIGLET_DIR ?? ''
const VH = process.env.VH_DIR ?? ''
const OUT = process.env.SIM_OUT ?? 'sim/result-no-chest-public.md'
const it = itAll.skipIf(!RIGLET || !VH || !existsSync(RIGLET) || !existsSync(VH))

const DEG = 180 / Math.PI
type P3 = number[]
const fin = (x: number) => Number.isFinite(x)
const ok = (p: P3 | undefined) => !!p && fin(p[0]) && fin(p[1]) && fin(p[2])
const mid = (a: P3, b: P3): P3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const sd = (xs: number[]) => {
  const m = mean(xs)
  return xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)) : NaN
}
const quant = (xs: number[], p: number) => {
  const s = xs.filter(fin).sort((a, b) => a - b)
  if (!s.length) return NaN
  const i = (s.length - 1) * p
  const lo = Math.floor(i)
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo)
}
const med = (xs: number[]) => quant(xs, 0.5)
const f1 = (x: number, d = 1) => (fin(x) ? x.toFixed(d) : '—')
const corr = (xs: number[], ys: number[]) => {
  const mx = mean(xs)
  const my = mean(ys)
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN
}

// 最小二乗：y ≈ b0 + Σ bj xj（X は行ごとの説明の値）。係数を返す（解けなければ null）
function ols(X: number[][], y: number[]): number[] | null {
  const k = X[0].length + 1
  const A = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0))
  for (let i = 0; i < y.length; i++) {
    const r = [1, ...X[i]]
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) A[a][b] += r[a] * r[b]
      A[a][k] += r[a] * y[i]
    }
  }
  for (let c = 0; c < k; c++) {
    let piv = c
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    if (Math.abs(A[piv][c]) < 1e-12) return null
    ;[A[c], A[piv]] = [A[piv], A[c]]
    for (let r = 0; r < k; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j]
    }
  }
  return A.map((row, i) => row[k] / row[i])
}
const predict = (b: number[], x: number[]) => b[0] + x.reduce((a, v, j) => a + b[j + 1] * v, 0)
// 当てはめの R² と、グループ（人）を1つ抜いて当てた誤差（RMSE）。base：平均だけで当てた誤差（同じ抜き方）
function fit(X: number[][], y: number[], group: string[]) {
  const b = ols(X, y)
  const my = mean(y)
  const sst = y.reduce((a, v) => a + (v - my) ** 2, 0)
  const sse = b ? y.reduce((a, v, i) => a + (v - predict(b, X[i])) ** 2, 0) : NaN
  const ids = [...new Set(group)]
  let e2 = 0
  let b2 = 0
  for (const id of ids) {
    const tr = y.map((_, i) => i).filter((i) => group[i] !== id)
    const te = y.map((_, i) => i).filter((i) => group[i] === id)
    const bb = ols(tr.map((i) => X[i]), tr.map((i) => y[i]))
    const m = mean(tr.map((i) => y[i]))
    for (const i of te) {
      e2 += bb ? (y[i] - predict(bb, X[i])) ** 2 : NaN
      b2 += (y[i] - m) ** 2
    }
  }
  return { b, r2: 1 - sse / sst, rmse: Math.sqrt(e2 / y.length), base: Math.sqrt(b2 / y.length), n: y.length, sdY: sd(y) }
}

// ---- 角度 ----

interface Angles {
  head: number
  chest: number // 胸骨（胸のセンサーの場所）
  thorax: number // 体幹の軸
  spine: number // T10 → C7
  pelvis: number
}
type Names = { fh?: [string, string]; bh?: [string, string]; c7: string; t10: string; clav: string; strn: string; asi: [string, string]; psi: [string, string]; feet: string[] }
const RIG: Names = { fh: ['LFHD', 'RFHD'], bh: ['LBHD', 'RBHD'], c7: 'C7', t10: 'T10', clav: 'CLAV', strn: 'STRN', asi: ['LASI', 'RASI'], psi: ['LPSI', 'RPSI'], feet: ['LHEE', 'RHEE', 'LTOE', 'RTOE'] }
const VHN: Names = { c7: 'C7', t10: 'T10', clav: 'JN', strn: 'XIPH', asi: ['LASIS', 'RASIS'], psi: ['LPSIS', 'RPSIS'], feet: ['LHEE', 'RHEE', 'LMT2', 'RMT2'] }

interface Series {
  fps: number
  frames: number
  ang: (Angles | null)[] // コマごと（印が欠けたコマは null）
  belt: number[] // 1秒ごとのベルトの速さ（m/s。足の印が床の近くで後ろへ動く速さ。立った記録では意味がない）
  model?: { thorax: P3[]; head: P3[]; pelvis: P3[] } // データに入っている角度（Riglet）
}

function seriesOf(c: C3D, N: Names): Series {
  const pt = (n: string) => {
    const k = c.labels.indexOf(n)
    if (k < 0) throw new Error(`${n} がない`)
    return c.points[k]
  }
  const asiL = pt(N.asi[0])
  const asiR = pt(N.asi[1])
  const psiL = pt(N.psi[0])
  const psiR = pt(N.psi[1])
  // 前の向き：骨盤の前（ASIS）− 後ろ（PSIS）の水平成分の平均（座標は Z が上）
  let fx = 0
  let fy = 0
  for (let f = 0; f < c.frames; f++) {
    if (!ok(asiL[f]) || !ok(asiR[f]) || !ok(psiL[f]) || !ok(psiR[f])) continue
    const a = mid(asiL[f], asiR[f])
    const b = mid(psiL[f], psiR[f])
    fx += a[0] - b[0]
    fy += a[1] - b[1]
  }
  const h = Math.hypot(fx, fy)
  const [cx, cy] = [fx / h, fy / h]
  const fwd = (a: P3, b: P3) => (a[0] - b[0]) * cx + (a[1] - b[1]) * cy // b → a の前向きの成分
  const up = (a: P3, b: P3) => a[2] - b[2]
  const lean = (top: P3, bottom: P3) => Math.atan2(fwd(top, bottom), up(top, bottom)) * DEG // 鉛直から前に倒れる角度
  const dip = (front: P3, back: P3) => Math.atan2(-up(front, back), fwd(front, back)) * DEG // 水平から下を向く角度
  const P = { c7: pt(N.c7), t10: pt(N.t10), clav: pt(N.clav), strn: pt(N.strn) }
  const H = N.fh && N.bh ? { fl: pt(N.fh[0]), fr: pt(N.fh[1]), bl: pt(N.bh[0]), br: pt(N.bh[1]) } : null
  const ang: (Angles | null)[] = []
  for (let f = 0; f < c.frames; f++) {
    const need = [asiL[f], asiR[f], psiL[f], psiR[f], P.c7[f], P.t10[f], P.clav[f], P.strn[f], ...(H ? [H.fl[f], H.fr[f], H.bl[f], H.br[f]] : [])]
    if (!need.every(ok)) {
      ang.push(null)
      continue
    }
    ang.push({
      head: H ? dip(mid(H.fl[f], H.fr[f]), mid(H.bl[f], H.br[f])) : NaN,
      chest: lean(P.clav[f], P.strn[f]),
      thorax: lean(mid(P.c7[f], P.clav[f]), mid(P.t10[f], P.strn[f])),
      spine: lean(P.c7[f], P.t10[f]),
      pelvis: dip(mid(asiL[f], asiR[f]), mid(psiL[f], psiR[f])),
    })
  }
  // ベルトの速さ：1秒ごとに、床に近い（低いほうから 25mm 以内の）足の印が後ろへ動く速さの真ん中（sim/vh-run.ts と同じ見方）
  const feet = N.feet.map(pt)
  const hs = feet.flatMap((m) => m.map((p) => p[2])).filter(fin).sort((a, b) => a - b)
  const floor = hs[Math.floor(hs.length * 0.02)]
  const fps = c.rate
  const belt: number[] = []
  for (let s = 0; s < Math.floor(c.frames / fps); s++) {
    const v: number[] = []
    for (let f = s * fps + 1; f < Math.min(c.frames - 1, (s + 1) * fps); f++)
      for (const m of feet) {
        const a = m[f - 1]
        const b = m[f + 1]
        if (ok(a) && ok(b) && ok(m[f]) && m[f][2] - floor < 25) v.push((-fwd(b, a) / 1000) * (fps / 2))
      }
    belt.push(v.length >= 10 ? med(v) : NaN)
  }
  const mo = (n: string) => (c.labels.includes(n) ? pt(n) : null)
  const [mt, mh, mp] = [mo('LThoraxAngles'), mo('LHeadAngles'), mo('LPelvisAngles')]
  return { fps, frames: c.frames, ang, belt, ...(mt && mh && mp ? { model: { thorax: mt, head: mh, pelvis: mp } } : {}) }
}

// 決めた速さで走っている、いちばん長い続き（秒の範囲）。ベルトの速さのいちばん速いところの 9割以上の真ん中から ±band の内。両端を2秒落とす
//   Van Hooren（止まった状態から速さを上げ下げする区間が入っている）は ±3%。
//   Riglet（印があるのは決めた速さの約1分だけ）は ±25%：足の印の速さは、着地の仕方で1秒ごとに 2割ほど揺れる人がいて、±3% では 30人のうち 6人が落ちた
function steady(s: Series, band = 0.03): { s0: number; s1: number; belt: number } | null {
  const b = s.belt
  const bs = b.map((_, i) => med(b.slice(Math.max(0, i - 2), i + 3)))
  const topv = med(bs.filter(fin).sort((x, y) => y - x).slice(0, 10))
  const plateau = med(bs.filter((v) => v >= 0.9 * topv))
  let best = [0, 0]
  for (let i = 0, st = -1; i <= bs.length; i++) {
    const good = i < bs.length && Math.abs(bs[i] - plateau) <= band * plateau
    if (good && st < 0) st = i
    if (!good && st >= 0) {
      if (i - st > best[1] - best[0]) best = [st, i]
      st = -1
    }
  }
  const s0 = best[0] + 2
  const s1 = best[1] - 2
  return s1 - s0 >= 20 ? { s0, s1, belt: med(b.slice(s0, s1)) } : null
}

const KEYS: (keyof Angles)[] = ['head', 'chest', 'thorax', 'spine', 'pelvis']
// [s0, s1) 秒の、win 秒ごとの平均（印のそろったコマが半分より少ない窓は捨てる）
function windows(s: Series, s0: number, s1: number, win: number): Angles[] {
  const out: Angles[] = []
  for (let a = s0; a + win <= s1 + 1e-9; a += win) {
    const xs = s.ang.slice(Math.round(a * s.fps), Math.round((a + win) * s.fps)).filter((x): x is Angles => x !== null)
    if (xs.length < (win * s.fps) / 2) continue
    out.push(Object.fromEntries(KEYS.map((k) => [k, mean(xs.map((x) => x[k]))])) as unknown as Angles)
  }
  return out
}
const meanOf = (ws: Angles[]): Angles => Object.fromEntries(KEYS.map((k) => [k, mean(ws.map((w) => w[k]))])) as unknown as Angles

it('胸のセンサーなしでいけるか（公開データ）', () => {
  const md: string[] = []
  const p = (s = '') => md.push(s)
  p('# 胸のセンサーなしでいけるか：公開データ（sim/no-chest-public.sim.ts が書き出す。手で直さない）')
  p()
  p('計画と線は `sim/plan-no-chest.md`（結果を見る前に決めた）。どちらのデータにも、わざとの猫背はない。言えるのは、ふつうの走りの中の胸・頭・骨盤の角度の関係まで。')
  p('角度は印から出したもの（横から見た面、度）：頭＝頭の後ろ → 前の線が水平から下を向く角度、胸＝胸骨の下 → 上の線が鉛直から前に倒れる角度（胸のセンサーの場所）、骨盤＝ PSIS → ASIS の線が水平から下を向く角度。')
  p()

  // ---- Riglet ----
  const ids = readdirSync(RIGLET).filter((d) => existsSync(join(RIGLET, d, 'Session1')))
  type Person = { id: string; stand: Angles; comf: Angles; fast: Angles | null; vComf: number; vFast: number; win: { run: string; w: Angles }[] }
  const people: Person[] = []
  const skipped: string[] = []
  const check: { id: string; thorax: number; head: number; pelvis: number }[] = []
  for (const id of ids) {
    try {
      const st = seriesOf(readC3D(join(RIGLET, id, 'Session1/Calibration/Calibration.c3d')), RIG)
      // 立った記録は短いもの（0.2秒ほど）もあるので、印のそろったコマ全部の平均
      const stand = meanOf(st.ang.filter((x): x is Angles => x !== null))
      const run = (name: string) => {
        const path = join(RIGLET, id, `Session1/Treadmill_Run/Treadmill_Run_${name}/Post_Process/Treadmill_Run_${name}.c3d`)
        if (!existsSync(path)) return null
        const s = seriesOf(readC3D(path), RIG)
        const sd0 = steady(s, 0.25)
        if (!sd0) return null
        return { s, ...sd0, w: windows(s, sd0.s0, sd0.s1, 5) }
      }
      const c = run('Comfortable')
      const f = run('Fast')
      if (!c || !fin(stand.chest) || c.w.length < 4) {
        skipped.push(`${id}（楽なペースの走りが読めない）`)
        continue
      }
      const win = [...c.w.map((w) => ({ run: 'c', w })), ...(f ? f.w.map((w) => ({ run: 'f', w })) : [])]
      people.push({ id, stand, comf: meanOf(c.w), fast: f && f.w.length >= 4 ? meanOf(f.w) : null, vComf: c.belt, vFast: f ? f.belt : NaN, win })
      // 角度の出し方の確かめ：データに入っている角度（3つの成分のうち、いちばん合うもの）と、1秒ごとの値の相関
      if (c.s.model) {
        const secs: { mine: Angles; model: { thorax: P3; head: P3; pelvis: P3 } }[] = []
        for (let a = c.s0; a + 1 <= c.s1; a++) {
          const fr = [Math.round(a * c.s.fps), Math.round((a + 1) * c.s.fps)]
          const idx: number[] = []
          for (let i = fr[0]; i < fr[1]; i++) if (c.s.ang[i] && ok(c.s.model.thorax[i]) && ok(c.s.model.head[i]) && ok(c.s.model.pelvis[i])) idx.push(i)
          if (idx.length < 50) continue
          const m3 = (xs: P3[]): P3 => [0, 1, 2].map((j) => mean(idx.map((i) => xs[i][j])))
          secs.push({ mine: meanOf(idx.map((i) => c.s.ang[i]!)), model: { thorax: m3(c.s.model.thorax), head: m3(c.s.model.head), pelvis: m3(c.s.model.pelvis) } })
        }
        const best = (mine: number[], comp: (j: number) => number[]) => Math.max(...[0, 1, 2].map((j) => Math.abs(corr(mine, comp(j)))))
        if (secs.length >= 20)
          check.push({
            id,
            thorax: best(secs.map((x) => x.mine.thorax), (j) => secs.map((x) => x.model.thorax[j])),
            head: best(secs.map((x) => x.mine.head), (j) => secs.map((x) => x.model.head[j])),
            pelvis: best(secs.map((x) => x.mine.pelvis), (j) => secs.map((x) => x.model.pelvis[j])),
          })
      }
    } catch (e) {
      skipped.push(`${id}（${(e as Error).message}）`)
    }
  }
  p('## Riglet 2024（頭・胸・骨盤の印がある）')
  p()
  p(`使えた人 ${people.length}/${ids.length}${skipped.length ? `。使えなかった：${skipped.join('、')}` : ''}。走りは、印がそろっている続き（約1分）の5秒ごとの平均。速さ（印から）：楽 真ん中 ${f1(med(people.map((x) => x.vComf)) * 3.6)} km/h・速い ${f1(med(people.map((x) => x.vFast).filter(fin)) * 3.6)} km/h。`)
  p()
  p('角度の出し方の確かめ：データに入っている角度（ThoraxAngles・HeadAngles・PelvisAngles の3つの成分のうち、いちばん合うもの）と、楽なペースの走りの1秒ごとの値の相関（絶対値。1 に近いほど、同じ動きを見ている）。')
  p()
  p(`| | 人 | 真ん中 | 下から1/4 | いちばん低い |`)
  p('|---|---|---|---|---|')
  for (const k of ['thorax', 'head', 'pelvis'] as const) p(`| ${k === 'thorax' ? '胸（体幹の軸）' : k === 'head' ? '頭' : '骨盤'} | ${check.length} | ${f1(med(check.map((x) => x[k])), 2)} | ${f1(quant(check.map((x) => x[k]), 0.25), 2)} | ${f1(quant(check.map((x) => x[k]), 0), 2)} |`)
  p()

  const d = (a: Angles, b: Angles): Angles => Object.fromEntries(KEYS.map((k) => [k, a[k] - b[k]])) as unknown as Angles
  const sr = people.map((x) => ({ id: x.id, v: d(x.comf, x.stand) }))
  const cf = people.filter((x) => x.fast).map((x) => ({ id: x.id, v: d(x.fast!, x.comf) }))
  // 走りの中：5秒ごとの値の、その走りの平均からのずれ
  const wr: { id: string; v: Angles }[] = []
  for (const x of people)
    for (const r of ['c', 'f']) {
      const ws = x.win.filter((q) => q.run === r).map((q) => q.w)
      if (ws.length < 4) continue
      const m = meanOf(ws)
      for (const w of ws) wr.push({ id: x.id, v: d(w, m) })
    }
  p('変わりの大きさ（人の真ん中 [下から1/4〜上から1/4]。走りの中は、5秒ごとの値のばらつき＝標準偏差の、人の真ん中）：')
  p()
  p('| | 頭 | 胸（胸骨） | 胸（体幹の軸） | 背中（T10→C7） | 骨盤 | 胸 − 骨盤 |')
  p('|---|---|---|---|---|---|---|')
  const q3 = (xs: number[]) => `${f1(med(xs))} [${f1(quant(xs, 0.25))}〜${f1(quant(xs, 0.75))}]`
  const rowOf = (name: string, xs: { v: Angles }[]) => p(`| ${name} | ${KEYS.map((k) => q3(xs.map((x) => x.v[k]))).join(' | ')} | ${q3(xs.map((x) => x.v.chest - x.v.pelvis))} |`)
  rowOf(`立つ → 走る（楽。${sr.length}人）`, sr)
  rowOf(`楽 → 速い（${cf.length}人）`, cf)
  const sdBy = (k: keyof Angles | 'cp') => med(people.map((x) => sd(wr.filter((q) => q.id === x.id).map((q) => (k === 'cp' ? q.v.chest - q.v.pelvis : q.v[k])))))
  p(`| 走りの中（5秒ごとの値のばらつき） | ${KEYS.map((k) => f1(sdBy(k), 2)).join(' | ')} | ${f1(sdBy('cp'), 2)} |`)
  p()

  p('立った記録は、印を合わせるための立ち方（Calibration）で、ふだんの立ち姿勢とは限らない。(a) はその分だけ弱い材料（(b)・(c) は立った記録を使わない）。')
  p()
  p('胸を、頭と骨盤から当てる（最小二乗。誤差は1人抜きで当てたもの。「平均だけ」は、頭も骨盤も使わずに当てた誤差）：')
  p()
  p('| 何の変わり | 当てるもの | 使うもの | 数 | R² | 1人抜きの誤差 ° | 平均だけの誤差 ° | 係数（頭・骨盤） |')
  p('|---|---|---|---|---|---|---|---|')
  const results: Record<string, ReturnType<typeof fit>> = {}
  for (const [key, name, xs] of [['a', '(a) 立つ → 走る', sr], ['b', '(b) 楽 → 速い', cf], ['c', '(c) 走りの中の5秒ごと', wr]] as const) {
    for (const target of ['chest', 'thorax'] as const) {
      for (const [uk, uname, cols] of [['hp', '頭 ＋ 骨盤', ['head', 'pelvis']], ['h', '頭だけ', ['head']], ['p', '骨盤だけ', ['pelvis']]] as const) {
        const r = fit(xs.map((x) => cols.map((c) => x.v[c as keyof Angles])), xs.map((x) => x.v[target]), xs.map((x) => x.id))
        results[`${key}:${target}:${uk}`] = r
        p(`| ${name} | ${target === 'chest' ? '胸（胸骨）' : '胸（体幹の軸）'} | ${uname} | ${r.n} | ${f1(r.r2, 2)} | ${f1(r.rmse, 2)} | ${f1(r.base, 2)} | ${r.b ? r.b.slice(1).map((v) => f1(v, 2)).join('・') : '—'} |`)
      }
    }
  }
  p()
  const rc = (k: keyof Angles) => people.map((x) => {
    const xs = wr.filter((q) => q.id === x.id)
    return corr(xs.map((q) => q.v.chest), xs.map((q) => q.v[k]))
  }).filter(fin)
  p(`走りの中の、人ごとの相関（5秒ごとの値）：胸（胸骨）と頭 真ん中 ${f1(med(rc('head')), 2)} [${f1(quant(rc('head'), 0.25), 2)}〜${f1(quant(rc('head'), 0.75), 2)}]、胸と骨盤 ${f1(med(rc('pelvis')), 2)} [${f1(quant(rc('pelvis'), 0.25), 2)}〜${f1(quant(rc('pelvis'), 0.75), 2)}]。`)
  p()

  // あとから足した見方（線なし）：胸のセンサーを胸骨でなく背中の上（T10 → C7 の線）に付けたら、同じものが見えるか
  p('（あとから足した見方。線は決めていない）胸骨の角度を、背中（T10 → C7 の線）の角度から当てる。胸ベルトの代わりに、背中の上のほう（えりの後ろなど）に付けても同じものが見えるかの見当：')
  p()
  p('| 何の変わり | 数 | R² | 1人抜きの誤差 ° | 平均だけの誤差 ° | 係数 |')
  p('|---|---|---|---|---|---|')
  for (const [name, xs] of [['(a) 立つ → 走る', sr], ['(b) 楽 → 速い', cf], ['(c) 走りの中の5秒ごと', wr]] as const) {
    const r = fit(xs.map((x) => [x.v.spine]), xs.map((x) => x.v.chest), xs.map((x) => x.id))
    p(`| ${name} | ${r.n} | ${f1(r.r2, 2)} | ${f1(r.rmse, 2)} | ${f1(r.base, 2)} | ${r.b ? f1(r.b[1], 2) : '—'} |`)
  }
  p()
  p('印は骨の上の皮膚に貼ったもので、服に付けたセンサーの揺れ・ずれは入っていない。わざとの猫背もない（猫背では、背中の上のほうは胸骨より大きく回るはずだが、ここでは確かめられない）。')
  p()

  // ---- Van Hooren ----
  const subs = [...new Set(readdirSync(VH).map((f) => /^Sub_(\d+)_/.exec(f)?.[1]).filter((x): x is string => !!x))].sort()
  type VR = { id: string; lean: Angles; norm: Angles; vLean: number; vNorm: number; which: string }
  const vh: VR[] = []
  const vskip: string[] = []
  for (const id of subs) {
    try {
      const load = (name: string) => {
        const path = join(VH, `Sub_${id}_${name}.c3d`)
        if (!existsSync(path)) return null
        const s = seriesOf(readC3D(path), VHN)
        const st = steady(s)
        if (!st) return null
        const w = windows(s, st.s0, st.s1, 5)
        return w.length >= 4 ? { m: meanOf(w), v: st.belt } : null
      }
      if (!existsSync(join(VH, `Sub_${id}_trunklean.c3d`))) {
        vskip.push(`${id}（「上体を前に」のファイルがない）`)
        continue
      }
      const lean = load('trunklean')
      if (!lean) {
        vskip.push(`${id}（「上体を前に」が読めない）`)
        continue
      }
      // 同じ速さのふつうの走り：ベルトの速さがいちばん近いもの
      let best: { m: Angles; v: number; name: string } | null = null
      for (const name of ['278ms', '3ms', '333ms', '4ms', '5ms']) {
        let r: ReturnType<typeof load> = null
        try {
          r = load(name)
        } catch {
          r = null
        }
        if (r && (!best || Math.abs(r.v - lean.v) < Math.abs(best.v - lean.v))) best = { ...r, name }
      }
      if (!best || Math.abs(best.v - lean.v) > 0.05 * lean.v) {
        vskip.push(`${id}（同じ速さのふつうの走りがない）`)
        continue
      }
      vh.push({ id, lean: lean.m, norm: best.m, vLean: lean.v, vNorm: best.v, which: best.name })
    } catch (e) {
      vskip.push(`${id}（「上体を前に」のファイルに ${(e as Error).message}）`)
    }
  }
  p('## Van Hooren 2024（同じ速さのふつうの走りと「上体を少し前に倒して走る」。胸と骨盤の印）')
  p()
  p(`使えた人 ${vh.length}/${subs.length}${vskip.length ? `。使えなかった：${vskip.join('、')}` : ''}。倒す量は決めず目で見ただけの条件（論文）。猫背ではなく、体ごとの前傾。`)
  p()
  p('| 人 | 速さ m/s（倒す / ふつう） | 胸（胸骨）の増え ° | 胸（体幹の軸）の増え ° | 背中（T10→C7）の増え ° | 骨盤の増え ° | 骨盤 ÷ 胸（体幹の軸） |')
  p('|---|---|---|---|---|---|---|')
  const dv = vh.map((x) => ({ id: x.id, v: d(x.lean, x.norm), x }))
  for (const q of dv) p(`| ${q.id} | ${f1(q.x.vLean, 2)} / ${f1(q.x.vNorm, 2)}（${q.x.which}） | ${f1(q.v.chest)} | ${f1(q.v.thorax)} | ${f1(q.v.spine)} | ${f1(q.v.pelvis)} | ${f1(q.v.pelvis / q.v.thorax, 2)} |`)
  p()
  const leaned = dv.filter((q) => q.v.thorax >= 2)
  const ratio = leaned.map((q) => q.v.pelvis / q.v.thorax)
  const same = leaned.filter((q) => q.v.pelvis > 0).length
  p(`胸骨の増えと背中（T10→C7）の増えの相関 ${f1(corr(dv.map((q) => q.v.chest), dv.map((q) => q.v.spine)), 2)}（${dv.length}人。差の真ん中 ${f1(med(dv.map((q) => q.v.spine - q.v.chest)))}°）。`)
  p()
  p(`胸（体幹の軸）が 2° 以上前に倒れた人 ${leaned.length}/${dv.length}。その人たちで：胸の増え 真ん中 ${f1(med(leaned.map((q) => q.v.thorax)))}°、骨盤の増え 真ん中 ${f1(med(leaned.map((q) => q.v.pelvis)))}°、骨盤 ÷ 胸 真ん中 ${f1(med(ratio), 2)} [${f1(quant(ratio, 0.25), 2)}〜${f1(quant(ratio, 0.75), 2)}]、骨盤が同じ向き（前）に動いた ${same}/${leaned.length}。胸の増えと骨盤の増えの相関 ${f1(corr(leaned.map((q) => q.v.thorax), leaned.map((q) => q.v.pelvis)), 2)}。`)
  p()

  // ---- 線に当てる ----
  p('## 線に当てる（`sim/plan-no-chest.md` の 4.）')
  p()
  const a = results['a:chest:hp']
  const c = results['c:chest:hp']
  const pass5 = a.rmse <= 2.5 && a.r2 >= 0.5 && c.rmse <= 2.5 && c.r2 >= 0.5
  p('| 項目 | 線 | 結果 | 満たす |')
  p('|---|---|---|---|')
  p(`| 1 ⑤ 胸の角度を、頭と骨盤から当てられる | (a) と (c) の両方で、1人抜きの誤差 2.5° 以内 かつ R² 0.5 以上 | (a) 立つ → 走る：誤差 ${f1(a.rmse, 2)}°・R² ${f1(a.r2, 2)}（平均だけの誤差 ${f1(a.base, 2)}°）。(c) 走りの中：誤差 ${f1(c.rmse, 2)}°・R² ${f1(c.r2, 2)}（平均だけ ${f1(c.base, 2)}°） | ${pass5 ? '○' : '×'} |`)
  const pass3 = leaned.length > 0 && med(ratio) >= 0.5 && same / leaned.length >= 0.8
  p(`| 3（参考）体ごとの前傾が、骨盤（腰のスマホ）で見えそうか | 骨盤の増えが胸の増えの半分以上（人の真ん中）・8割以上の人で同じ向き | 骨盤 ÷ 胸 真ん中 ${f1(med(ratio), 2)}、同じ向き ${same}/${leaned.length} | ${pass3 ? '見える見込み' : '見えにくい'} |`)
  p()
  writeFileSync(OUT, md.join('\n'))
})
