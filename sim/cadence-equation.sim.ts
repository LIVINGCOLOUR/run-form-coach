// 仮想実験（ピッチの式の確かめ）：論文の「年齢・身長・速さからピッチを出す式」が、ほかのデータの一人ひとりのピッチをどれだけ当てるか。
//   式：Malisoux ら 2023（Orthop J Sports Med、Table 5）。ピッチ（歩/分）＝ 203.056 ＋ 0.193 × 年齢（歳）− 44.242 × 身長（m）＋ 3.067 × 速さ（km/h）。
//     趣味のランナー 860 人、トレッドミル、自分で選んだ速さ（平均 時速 9.9km）。調整済み R² 0.26（論文の値。ここでは確かめていない）
//   確かめに使うデータ：RBDS（Fukuchi 2017、28 人、トレッドミル、決めた速さ 秒速 2.5・3.5・4.5m ＝ 時速 9・12.6・16.2km、各 30 秒）。
//     年齢・身長は RBDSinfo の表。測ったピッチは床反力（上下の力が 50N を超える間を接地、sim/phone-data.ts の forcesFrom）の着地の数から。
//     別の材料での確かめとして、かかとの印（Heel.Bottom の高さ）の自己相関の周期からもピッチを出し、床反力と比べる。
//   出すもの：
//   ① 速さごとの、かたより（測った − 式、歩/分と %）・誤差の SD・相関・誤差が 5%・9% を超える割合
//   ② 速さの傾き：同じ人が速さを変えたときのピッチの傾き（歩/分 ÷ km/h）と、式の 3.067
//   ③ 身長の傾き：人どうしの、身長によるピッチの違い（年齢もいっしょに入れた回帰も）と、式の −44.2
//   ④ 式の年齢・身長の項が、ただの「その速さの平均」より当てるか（かたよりを引いたあとの誤差の SD と、ピッチそのものの SD）
// 動かし方：RBDS_DIR=~/Developer/research-data/rbds npx vitest run --config sim/vitest.config.ts sim/cadence-equation.sim.ts
//   結果は sim/result-cadence-equation.md（置き場所は SIM_OUT で変えられる。数秒〜十数秒）
// 限り：RBDS は 28 人と少なく、競技の人が多い（RBDSinfo の Level）。速さは自分で選んだのではなく決められている。
//   時速 16.2km は論文の平均（9.9km）からずっと上で、式の外挿になる。
import { it as itAll } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadForces } from './phone-data'
import { marker, table } from './rbds'

const RBDS = process.env.RBDS_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-cadence-equation.md'
const it = itAll.skipIf(!RBDS || !existsSync(RBDS))

const SPEEDS = [
  { sp: '25', ms: 2.5 },
  { sp: '35', ms: 3.5 },
  { sp: '45', ms: 4.5 },
]
const kmhOf = (ms: number) => ms * 3.6
// 論文の式（Table 5）
const EQ = { c: 203.056, age: 0.193, height: -44.242, speed: 3.067 }
const predict = (age: number, heightM: number, kmh: number) => EQ.c + EQ.age * age + EQ.height * heightM + EQ.speed * kmh

// ---- 数の道具 ----
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const sd = (xs: number[]) => {
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}
const median = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b)
  const k = s.length >> 1
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2
}
function pearson(x: number[], y: number[]) {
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
// 不完全ベータ関数（連分数。Numerical Recipes の betacf）で t 分布の両側 95% の値を出す
function betacf(a: number, b: number, x: number) {
  let c = 1
  let d = 1 - ((a + b) * x) / (a + 1)
  d = 1 / d
  let h = d
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2))
    d = 1 / (1 + aa * d)
    c = 1 + aa / c
    h *= d * c
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2))
    d = 1 / (1 + aa * d)
    c = 1 + aa / c
    h *= d * c
  }
  return h
}
function lgamma(z: number): number {
  const g = [76.18009172947, -86.5053203294168, 24.0140982408309, -1.23173957245015, 0.120865097386618e-2, -0.5395239384953e-5]
  let x = z
  let y = z
  let t = x + 5.5
  t -= (x + 0.5) * Math.log(t)
  let s = 1.00000000019
  for (const c of g) s += c / ++y
  return -t + Math.log((2.506628274631 * s) / x)
}
function ibeta(a: number, b: number, x: number) {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b
}
const tTwoSidedP = (t: number, df: number) => ibeta(df / 2, 0.5, df / (df + t * t))
function t975(df: number) {
  let lo = 0
  let hi = 50
  for (let k = 0; k < 100; k++) {
    const m = (lo + hi) / 2
    if (tTwoSidedP(m, df) > 0.05) lo = m
    else hi = m
  }
  return (lo + hi) / 2
}
// 最小二乗（切片つき）。係数・標準誤差・残差の SD
function ols(X: number[][], y: number[]) {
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
  return { beta, se: inv.map((r, i) => Math.sqrt(s2 * r[i])), df, resSd: Math.sqrt(s2) }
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
const f1 = (v: number) => v.toFixed(1)
const f2 = (v: number) => v.toFixed(2)
const sgn = (v: number, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d)
const ci = (b: number, se: number, df: number, d = 1) => `${sgn(b, d)}（95% 区間 ${sgn(b - t975(df) * se, d)}〜${sgn(b + t975(df) * se, d)}）`

// ---- データ ----
interface Person { subj: number; id: string; age: number; heightM: number; gender: string; level: string }
function people(dir: string): Person[] {
  const f = readdirSync(dir).find((x) => /^RBDSinfo.*\.txt$/.test(x))
  if (!f) throw new Error('RBDSinfo がありません')
  const rows = readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => l.split('\t'))
  const c = (n: string) => rows[0].indexOf(n)
  const out = new Map<number, Person>()
  for (const r of rows.slice(1)) {
    const subj = Number(r[c('Subject')])
    if (out.has(subj)) continue
    out.set(subj, { subj, id: `RBDS${String(subj).padStart(3, '0')}`, age: Number(r[c('Age')]), heightM: Number(r[c('Height')]) / 100, gender: r[c('Gender')], level: r[c('Level')] })
  }
  return [...out.values()].sort((a, b) => a.subj - b.subj)
}

// 床反力の着地から：全体の歩数 ÷ 時間。とびとびの歩（中央値の 0.6 倍未満・1.4 倍超）は数えて報告する
function forceCadence(dir: string, id: string, sp: string) {
  const F = loadForces(dir, id, sp)
  const on = F.contacts.map((c) => c.on)
  const steps = on.slice(1).map((t, i) => t - on[i])
  const med = median(steps)
  const odd = steps.filter((s) => s < 0.6 * med || s > 1.4 * med).length
  return { spm: (60 * (on.length - 1)) / (on[on.length - 1] - on[0]), n: on.length - 1, odd, cv: sd(steps) / mean(steps) }
}

// かかとの印の高さの自己相関がいちばん高い周期（0.5〜1.0 秒＝1歩の往復）を1ストライドとし、ピッチ＝120 ÷ 周期
function heelCadence(dir: string, id: string, sp: string) {
  const t = table(join(dir, `${id}runT${sp}markers.txt`))
  const fps = 150
  const perSide = (['R', 'L'] as const).map((s) => {
    const y0 = marker(t, `${s}.Heel.Bottom`).map((p) => p[1])
    const ok = y0.filter(Number.isFinite)
    const m = mean(ok)
    const y = y0.map((v) => (Number.isFinite(v) ? v - m : NaN))
    const r = (L: number) => {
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
    for (let L = Math.round(0.5 * fps); L <= Math.round(1.0 * fps); L++) {
      const v = r(L)
      if (v > best) {
        best = v
        bestL = L
      }
    }
    // 山の頂を放物線でならす
    const a = r(bestL - 1)
    const c = r(bestL + 1)
    const den = a - 2 * best + c
    const L = bestL + (den !== 0 ? (0.5 * (a - c)) / den : 0)
    return 120 / (L / fps)
  })
  return mean(perSide)
}

interface Run { p: Person; ms: number; kmh: number; meas: number; heel: number; n: number; odd: number; cv: number; pred: number; err: number; errPct: number }

it('ピッチの式（Malisoux 2023）を RBDS で確かめる', () => {
  const dir = RBDS!
  const ps = people(dir)
  const runs: Run[] = []
  const missing: string[] = []
  for (const p of ps)
    for (const { sp, ms } of SPEEDS) {
      if (!existsSync(join(dir, `${p.id}runT${sp}forces.txt`))) {
        missing.push(`${p.id} T${sp}`)
        continue
      }
      const fc = forceCadence(dir, p.id, sp)
      const kmh = kmhOf(ms)
      const pred = predict(p.age, p.heightM, kmh)
      runs.push({ p, ms, kmh, meas: fc.spm, heel: heelCadence(dir, p.id, sp), n: fc.n, odd: fc.odd, cv: fc.cv, pred, err: fc.spm - pred, errPct: (100 * (fc.spm - pred)) / pred })
    }
  const L: string[] = []
  const w = (s = '') => L.push(s)
  const count = (xs: string[]) => [...new Set(xs)].map((k) => `${k} ${xs.filter((x) => x === k).length}`).join('・')

  w('# 仮想実験：ピッチの式（Malisoux 2023）を RBDS で確かめる')
  w()
  w('sim/cadence-equation.sim.ts が書き出したもの。手で直さない。')
  w()
  w(`式：ピッチ（歩/分）＝ ${EQ.c} ＋ ${EQ.age} × 年齢 − ${-EQ.height} × 身長（m）＋ ${EQ.speed} × 速さ（km/h）（Malisoux ら 2023、Table 5。趣味のランナー 860 人・トレッドミル・自分で選んだ速さ、平均 時速 9.9km、調整済み R² 0.26）。`)
  w()
  w(`データ：RBDS（Fukuchi 2017）${ps.length} 人（${count(ps.map((p) => p.level))}、${count(ps.map((p) => p.gender))}。RBDSinfo）、年齢 ${Math.min(...ps.map((p) => p.age))}〜${Math.max(...ps.map((p) => p.age))} 歳、身長 ${f2(Math.min(...ps.map((p) => p.heightM)))}〜${f2(Math.max(...ps.map((p) => p.heightM)))}m。決めた速さ 秒速 2.5・3.5・4.5m（時速 9・12.6・16.2km）、各 30 秒。${runs.length} 本${missing.length ? `（ないもの：${missing.join('、')}）` : ''}。`)
  w()
  w('測ったピッチ：床反力の上下の力が 50N を超えた着地の数 ÷ 最初の着地から最後の着地までの時間（sim/phone-data.ts の forcesFrom）。')
  w('誤差 ＝ 測った − 式。% は式の値に対する割合。')
  w()

  // 0. 測ったピッチの確かめ
  const dHeel = runs.map((r) => (100 * (r.heel - r.meas)) / r.meas)
  const oddRuns = runs.filter((r) => r.odd > 0)
  w('## 0. 測ったピッチの確かめ')
  w()
  w(`- 1 本の歩数：${Math.min(...runs.map((r) => r.n))}〜${Math.max(...runs.map((r) => r.n))} 歩。歩の時間がその本の中央値の 0.6 倍未満か 1.4 倍超（着地の取りこぼし・二重取りの疑い）の歩がある本：${oddRuns.length} 本${oddRuns.length ? `（${oddRuns.map((r) => `${r.p.id} ${f1(r.kmh)}km/h ${r.odd} 歩`).join('、')}）` : ''}。`)
  w(`- 歩の時間のばらつき（変動係数）：中央値 ${f2(100 * median(runs.map((r) => r.cv)))}%、いちばん大きい本 ${f2(100 * Math.max(...runs.map((r) => r.cv)))}%。`)
  w(`- 別の材料（かかとの印の高さの周期、左右の平均）とのちがい：平均 ${sgn(mean(dHeel), 2)}%、絶対値のいちばん大きい本 ${f2(Math.max(...dHeel.map(Math.abs)))}%。`)
  w()

  // ① 速さごと
  w('## ① 速さごとの当たり具合')
  w()
  w('| 速さ | 本数 | 測った（平均 ± SD） | 式（平均 ± SD） | かたより（歩/分） | かたより（%） | 誤差の SD（歩/分） | 誤差の SD（%） | 相関（測った・式） | \\|誤差\\| > 5% | \\|誤差\\| > 9% |')
  w('|---|---|---|---|---|---|---|---|---|---|---|')
  const row = (label: string, rs: Run[]) => {
    const e = rs.map((r) => r.err)
    const ep = rs.map((r) => r.errPct)
    const share = (th: number) => `${ep.filter((v) => Math.abs(v) > th).length}/${rs.length}（${Math.round((100 * ep.filter((v) => Math.abs(v) > th).length) / rs.length)}%）`
    w(`| ${label} | ${rs.length} | ${f1(mean(rs.map((r) => r.meas)))} ± ${f1(sd(rs.map((r) => r.meas)))} | ${f1(mean(rs.map((r) => r.pred)))} ± ${f1(sd(rs.map((r) => r.pred)))} | ${sgn(mean(e))} | ${sgn(mean(ep))} | ${f1(sd(e))} | ${f1(sd(ep))} | ${f2(pearson(rs.map((r) => r.meas), rs.map((r) => r.pred)))} | ${share(5)} | ${share(9)} |`)
  }
  for (const { ms } of SPEEDS) row(`時速 ${f1(kmhOf(ms))}km`, runs.filter((r) => r.ms === ms))
  row('3つの速さ全部', runs)
  w()
  w('「全部」の相関は、速さの違いでピッチも式も上がるぶんを含む（同じ速さの中の相関が、人の違いを当てる力）。')
  w()

  // ② 速さの傾き（同じ人の中）
  w('## ② 速さの傾き（同じ人が速さを変えたとき）')
  w()
  const slopes = ps.map((p) => {
    const rs = runs.filter((r) => r.p.subj === p.subj)
    return rs.length >= 2 ? ols(rs.map((r) => [r.kmh]), rs.map((r) => r.meas)).beta[1] : NaN
  }).filter(Number.isFinite)
  const mS = mean(slopes)
  const seS = sd(slopes) / Math.sqrt(slopes.length)
  const above = slopes.filter((s) => s > EQ.speed).length
  // 曲がり：3.5 の値と、2.5 と 4.5 の真ん中との差
  const bend = ps.map((p) => {
    const at = (ms: number) => runs.find((r) => r.p.subj === p.subj && r.ms === ms)?.meas
    const a = at(2.5)
    const b = at(3.5)
    const c = at(4.5)
    return a !== undefined && b !== undefined && c !== undefined ? b - (a + c) / 2 : NaN
  }).filter(Number.isFinite)
  const seg = (lo: number, hi: number) => {
    const d = ps.map((p) => {
      const a = runs.find((r) => r.p.subj === p.subj && r.ms === lo)?.meas
      const b = runs.find((r) => r.p.subj === p.subj && r.ms === hi)?.meas
      return a !== undefined && b !== undefined ? (b - a) / (kmhOf(hi) - kmhOf(lo)) : NaN
    }).filter(Number.isFinite)
    return `${f2(mean(d))} ± ${f2(sd(d))}`
  }
  w(`- 1 人ずつの傾き（3つの速さに直線）：平均 ${ci(mS, seS, slopes.length - 1, 2)} 歩/分 ÷ km/h、SD ${f2(sd(slopes))}、範囲 ${f2(Math.min(...slopes))}〜${f2(Math.max(...slopes))}（${slopes.length} 人）。式は ${EQ.speed}。式より急な人 ${above}/${slopes.length}。`)
  w(`- 区間ごとの傾き（平均 ± SD）：時速 9→12.6km ${seg(2.5, 3.5)}、12.6→16.2km ${seg(3.5, 4.5)}。`)
  w(`- 曲がり（時速 12.6km の値 − 9 と 16.2 の真ん中）：平均 ${sgn(mean(bend))} 歩/分、SD ${f1(sd(bend))}（正なら、上の速さで傾きがゆるむ）。`)
  w(`- 式の傾きのまま 9→16.2km で上がる量は ${f1(EQ.speed * (kmhOf(4.5) - kmhOf(2.5)))} 歩/分、RBDS の平均は ${f1(mean(runs.filter((r) => r.ms === 4.5).map((r) => r.meas)) - mean(runs.filter((r) => r.ms === 2.5).map((r) => r.meas)))} 歩/分。`)
  w()
  w('注意：論文の 3.067 は、人どうし（自分で選んだ速さの違う人）の回帰の係数で、同じ人の中の傾きとして作られたものではない。')
  w()

  // ③ 身長・年齢の傾き（人どうし）
  w('## ③ 身長・年齢の傾き（人どうし）')
  w()
  w(`式：身長 ${EQ.height} 歩/分 ÷ m、年齢 +${EQ.age} 歩/分 ÷ 歳。RBDS の身長と年齢の相関 ${f2(pearson(ps.map((p) => p.heightM), ps.map((p) => p.age)))}。`)
  w()
  w('| 速さ | 人数 | 身長だけ（歩/分 ÷ m） | 身長（年齢もいっしょ） | 年齢（身長もいっしょ） | 身長と測ったピッチの相関 |')
  w('|---|---|---|---|---|---|')
  const between = (label: string, ys: { p: Person; y: number }[]) => {
    const h = ys.map((v) => v.p.heightM)
    const a = ys.map((v) => v.p.age)
    const y = ys.map((v) => v.y)
    const s1 = ols(h.map((v) => [v]), y)
    const s2 = ols(h.map((v, i) => [v, a[i]]), y)
    w(`| ${label} | ${ys.length} | ${ci(s1.beta[1], s1.se[1], s1.df)} | ${ci(s2.beta[1], s2.se[1], s2.df)} | ${ci(s2.beta[2], s2.se[2], s2.df, 2)} | ${f2(pearson(h, y))} |`)
  }
  for (const { ms } of SPEEDS) between(`時速 ${f1(kmhOf(ms))}km`, runs.filter((r) => r.ms === ms).map((r) => ({ p: r.p, y: r.meas })))
  const full = ps.filter((p) => runs.filter((r) => r.p.subj === p.subj).length === SPEEDS.length)
  between('3つの速さの平均', full.map((p) => ({ p, y: mean(runs.filter((r) => r.p.subj === p.subj).map((r) => r.meas)) })))
  w()
  w(`28 人では幅が広い。身長の幅（${f2(Math.min(...ps.map((p) => p.heightM)))}〜${f2(Math.max(...ps.map((p) => p.heightM)))}m）で式が出す差は ${f1(-EQ.height * (Math.max(...ps.map((p) => p.heightM)) - Math.min(...ps.map((p) => p.heightM))))} 歩/分。`)
  w()

  // ④ 式の人の項は、その速さの平均より当てるか
  w('## ④ 式の年齢・身長の項は、「その速さの平均」より当てるか')
  w()
  w('かたより（その速さの誤差の平均）を引いたあとの誤差の SD と、測ったピッチそのものの SD（＝全員にその速さの平均を言ったときの誤差の SD）を比べる。どちらも RBDS の中で平均を合わせているので、甘めの比べ。')
  w()
  w('| 速さ | 測ったピッチの SD | 式のかたよりを引いた誤差の SD | 式の年齢・身長の項で減った割合（分散） |')
  w('|---|---|---|---|')
  for (const { ms } of SPEEDS) {
    const rs = runs.filter((r) => r.ms === ms)
    const a = sd(rs.map((r) => r.meas))
    const b = sd(rs.map((r) => r.err))
    w(`| 時速 ${f1(kmhOf(ms))}km | ${f1(a)} | ${f1(b)} | ${Math.round(100 * (1 - (b * b) / (a * a)))}% |`)
  }
  w()

  // 1本ずつ
  w('## 1本ずつ')
  w()
  w('| 人 | 年齢 | 身長（m） | 速さ（km/h） | 測った（床反力） | かかとの印 | 式 | 誤差（歩/分） | 誤差（%） |')
  w('|---|---|---|---|---|---|---|---|---|')
  for (const r of runs) w(`| ${r.p.id} | ${r.p.age} | ${f2(r.p.heightM)} | ${f1(r.kmh)} | ${f1(r.meas)} | ${f1(r.heel)} | ${f1(r.pred)} | ${sgn(r.err)} | ${sgn(r.errPct)} |`)
  w()
  w('## 限り')
  w()
  w('- RBDS は 28 人。身長・年齢の傾きの 95% 区間は広い。')
  w('- RBDS の人は RBDSinfo で多くが Competitive（競技）。論文は趣味のランナー。速さも、論文は自分で選んだ速さ、RBDS は決めた速さ。')
  w('- 時速 9km は論文の平均（9.9km）に近いが、12.6km・16.2km は平均より上で、16.2km は式の外挿。')
  w('- 論文の 3.067 は人どうしの係数。同じ人の中の傾き（②）と同じものだという保証はない。')
  w('- 床反力は1枚の板（左右を分けない）。着地の取りこぼしは「0. 測ったピッチの確かめ」で見た。')
  writeFileSync(OUT, L.join('\n') + '\n')
  console.log(L.join('\n'))
})
