// 仮想実験（大勢でのピッチの基準）：Running Injury Clinic のデータ（Ferber ら 2024、カルガリー、約 1,400 人、トレッドミル、自分で選んだ速さ）で、
//   ピッチ（歩/分）が身長・年齢・性別・体重・速さでどう変わるかと、「体と速さに合わせた基準」で走ったあとに「あなたの体と速さにしてはピッチがとても低い」と
//   1回だけ言えるかを確かめる。とくに背の低い人（日本の人）で基準が信じられるか。
//   式：Malisoux ら 2023（Table 5）ピッチ ＝ 203.056 ＋ 0.193 × 年齢 − 44.242 × 身長（m）＋ 3.067 × 速さ（km/h）。860 人、調整済み R² 0.26。
//   データ：figshare+ 24255795（CC BY 4.0）。人の表 run_data_meta.csv と、zip から scripts/ferber-extract.mjs で出した ferber-runs.csv。
//   ピッチ：JSON の dv_r の STRIDE_RATE（データについてくる gait_steps.m が「同じ足の着地から次の着地まで」で出した ストライド/分）の左右の和 ＝ 歩/分。
//     単位の確かめは結果の「1」（コード・足の印の周期・片足の半分の周期）。
// 動かし方：
//   1) FERBER_DIR=~/Developer/research-data/ferber-ric node scripts/ferber-extract.mjs（zip から ferber-runs.csv を作る。1回だけ）
//   2) FERBER_DIR=~/Developer/research-data/ferber-ric npx vitest run --config sim/vitest.config.ts sim/cadence-ferber.sim.ts
//   結果は sim/result-cadence-ferber.md（SIM_OUT で変えられる）。手で直さない。
import { it as itAll } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Run, RULES, bootCoef, cvPredict, firstPerPerson, loadRuns, mean, ols, pearson, quantile, sd } from './cadence-ferber-lib'
import { bodyCadenceCheck } from '../src/modes/phone/bodyCadence'
import { CADENCE_BODY } from '../src/modes/phone/params'

const DIR = process.env.FERBER_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-cadence-ferber.md'
const it = itAll.skipIf(!DIR || !existsSync(join(DIR ?? '', 'ferber-runs.csv')))

const EQ = { c: 203.056, age: 0.193, height: -44.242, speed: 3.067 }
const malisoux = (r: Run) => EQ.c + EQ.age * r.age + EQ.height * r.heightM + EQ.speed * r.kmh
const OTHER_SLOPES = 'Malisoux −44.2（860 人）、RBDS −100（28 人、sim/result-cadence-equation.md）、Burns −123（文献の値。ここでは確かめていない）'
const H_BANDS: [string, number, number][] = [['〜160cm', 0, 1.6], ['160〜170cm', 1.6, 1.7], ['170〜180cm', 1.7, 1.8], ['180cm〜', 1.8, 9]]
const S_BANDS: [string, number, number][] = [['〜8km/h', 0, 8], ['8〜10km/h', 8, 10], ['10〜12km/h', 10, 12], ['12km/h〜', 12, 99]]
const SMALL = 40 // これより少ない組は「少ない」と書く（5% の分位が下から2番目の値になる）
const LINE = -10 // 「とても低い」の線：基準より 10% 下
const SEED = 20261210

const f1 = (v: number) => v.toFixed(1)
const f2 = (v: number) => v.toFixed(2)
const sgn = (v: number, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d)
const pct = (k: number, n: number) => `${k}/${n}（${n ? f1((100 * k) / n) : '—'}%）`
const inBand = (v: number, [, lo, hi]: [string, number, number]) => v >= lo && v < hi
// 割合の 95% 区間（Wilson）。結果を見たあとに足した（帯の人数が少ないときの幅を見せるため。判定には使わない）
function wilson(k: number, n: number) {
  const z = 1.96
  const p = k / n
  const c = (p + (z * z) / (2 * n)) / (1 + (z * z) / n)
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n)
  return `${f1(100 * (c - h))}〜${f1(100 * (c + h))}`
}

// 先に決めたこと（結果を見る前に書いた）
const PLAN = [
  '## 先に決めたこと（結果を見る前に書いた）',
  '',
  '- 1人1本：絞り込みを通った走りのうち、いちばん早い日のもの（README が平均を出すときの決め方）。人どうしの比べと式の当たり具合はこれで出す。全部の本でも並べる。',
  '- 絞り込み（順に当てる）：' + Object.values(RULES).map((s, i) => `(${i + 1}) ${s}`).join('、') + '。(1)(2) だけを通したものを「ゆるい」として、結果が絞り込みで変わらないかを見る。',
  '- ① Malisoux の式：誤差 ＝ 測った − 式。かたより・誤差の SD（歩/分と %）・|誤差| が 5% と 9% を超える割合・式より 10 歩/分と 15 歩/分以上低い数・式より 10% 以上低い割合を、全体・性別・身長の帯・速さの帯・けがの有無で。',
  '- ② この人たちでの直線の式：速さだけ／年齢・身長・速さ（M1）／＋性別（M2）／＋体重（M3）／＋脚の長さの目安（M4、立った姿勢の腰の印の高さ − 足の指の付け根の印の高さ。比が身長の 0.42〜0.62 の人だけ）。10 分割の交差検証の誤差、身長の傾きの 95% 区間（t と、人を取り直す bootstrap 2,000 回）。性別ごとの身長の傾きも。',
  `- ③ 速さの帯 × 身長の帯ごとのピッチの 5%・10%・50% の分位と人数。${SMALL} 人未満の組は「少ない」と書く。`,
  '- ④ けがあり・なしで、M2 の残り（交差検証）の平均がちがうか。',
  '- 走ったあとの知らせに使えるとする線（どれも身長の帯は 40 人以上の帯だけで見る）：',
  '  - C1 かたより：どの身長の帯でも、誤差の平均が ±3 歩/分以内。',
  '  - C2 ばらつき：全体の誤差の SD が 6% 以下。',
  `  - C3 「基準より ${-LINE}% 以上低い」と言う人の割合が、どの身長の帯でも 10% 以下。`,
  '  - C4 全体の誤差の 5% の分位を線にしたとき、その線より下の人の割合が、どの身長の帯でも 10% 以下（どの帯でも、言われる割合が 2 倍を超えない）。',
  '  - 当てはめる基準：(a) Malisoux の式そのまま、(b) Malisoux の式から全体のかたよりを引いたもの（このデータで合わせたので甘い）、(c) M1 の交差検証、(d) M2 の交差検証。',
  '',
]

function errStats(rs: Run[], pred: (r: Run) => number) {
  const e = rs.map((r) => r.cad - pred(r))
  const ep = rs.map((r, i) => (100 * e[i]) / pred(r))
  const share = (f: (i: number) => boolean) => rs.filter((_, i) => f(i)).length
  return {
    n: rs.length, meas: mean(rs.map((r) => r.cad)), bias: mean(e), biasP: mean(ep), sd: sd(e), sdP: sd(ep),
    over5: share((i) => Math.abs(ep[i]) > 5), over9: share((i) => Math.abs(ep[i]) > 9),
    low10: share((i) => e[i] <= -10), low15: share((i) => e[i] <= -15), belowLine: share((i) => ep[i] <= LINE), ep,
  }
}
const ERR_HEAD = '| 組 | 本数 | 測った平均 | かたより（歩/分） | かたより（%） | 誤差の SD（歩/分） | SD（%） | \\|誤差\\|>5% | \\|誤差\\|>9% | 10 歩/分以上低い | 15 歩/分以上低い | 10% 以上低い |\n|---|---|---|---|---|---|---|---|---|---|---|---|'
function errRow(label: string, rs: Run[], pred: (r: Run) => number) {
  if (rs.length < 3) return `| ${label} | ${rs.length} | — | | | | | | | | | |`
  const s = errStats(rs, pred)
  const tag = rs.length < SMALL ? '（少ない）' : ''
  return `| ${label}${tag} | ${s.n} | ${f1(s.meas)} | ${sgn(s.bias)} | ${sgn(s.biasP)} | ${f1(s.sd)} | ${f1(s.sdP)} | ${pct(s.over5, s.n)} | ${pct(s.over9, s.n)} | ${pct(s.low10, s.n)} | ${pct(s.low15, s.n)} | ${pct(s.belowLine, s.n)} |`
}
function groups(rs: Run[]): [string, Run[]][] {
  return [
    ['全体', rs],
    ['女', rs.filter((r) => r.sex === 'F')],
    ['男', rs.filter((r) => r.sex === 'M')],
    ...H_BANDS.map((b): [string, Run[]] => [`身長 ${b[0]}`, rs.filter((r) => inBand(r.heightM, b))]),
    ...H_BANDS.map((b): [string, Run[]] => [`女・身長 ${b[0]}`, rs.filter((r) => r.sex === 'F' && inBand(r.heightM, b))]),
    ...H_BANDS.map((b): [string, Run[]] => [`男・身長 ${b[0]}`, rs.filter((r) => r.sex === 'M' && inBand(r.heightM, b))]),
    ...S_BANDS.map((b): [string, Run[]] => [`速さ ${b[0]}`, rs.filter((r) => inBand(r.kmh, b))]),
    ['けがなし', rs.filter((r) => !r.injured)],
    ['けがあり', rs.filter((r) => r.injured)],
  ]
}

type Model = { name: string; x: (r: Run) => number[]; terms: string[] }
const MODELS: Model[] = [
  { name: '速さだけ', x: (r) => [r.kmh], terms: ['速さ'] },
  { name: 'M1 年齢・身長・速さ', x: (r) => [r.age, r.heightM, r.kmh], terms: ['年齢', '身長', '速さ'] },
  { name: 'M2 ＋性別', x: (r) => [r.age, r.heightM, r.kmh, r.sex === 'M' ? 1 : 0], terms: ['年齢', '身長', '速さ', '男'] },
  { name: 'M3 ＋性別・体重', x: (r) => [r.age, r.heightM, r.kmh, r.sex === 'M' ? 1 : 0, r.massKg], terms: ['年齢', '身長', '速さ', '男', '体重'] },
]
const legOk = (r: Run) => r.legM / r.heightM >= 0.42 && r.legM / r.heightM <= 0.62
const M4: Model = { name: 'M4 ＋性別・脚の長さの目安', x: (r) => [r.age, r.heightM, r.kmh, r.sex === 'M' ? 1 : 0, r.legM], terms: ['年齢', '身長', '速さ', '男', '脚'] }
const UNIT: Record<string, string> = { 年齢: '歩/分 ÷ 歳', 身長: '歩/分 ÷ m', 速さ: '歩/分 ÷ km/h', 男: '歩/分', 体重: '歩/分 ÷ kg', 脚: '歩/分 ÷ m' }
const ci = (b: number, se: number) => `${sgn(b, 2)}（${sgn(b - 1.96 * se, 2)}〜${sgn(b + 1.96 * se, 2)}）`

function fitTable(w: (s?: string) => void, rs: Run[]) {
  w('| 式 | 人数 | 調整済み R² | 残りの SD（歩/分） | 交差検証の誤差の SD（歩/分） | 交差検証（%） | 係数（95% 区間、t） |')
  w('|---|---|---|---|---|---|---|')
  for (const m of [...MODELS, M4]) {
    const use = m === M4 ? rs.filter(legOk) : rs
    const X = use.map(m.x)
    const y = use.map((r) => r.cad)
    const f = ols(X, y)
    const cv = cvPredict(X, y, 10, SEED)
    const cvE = y.map((v, i) => v - cv[i])
    const coefs = m.terms.map((t, j) => `${t} ${ci(f.beta[j + 1], f.se[j + 1])} ${UNIT[t]}`).join('、')
    w(`| ${m.name} | ${use.length} | ${f2(f.adjR2)} | ${f1(f.resSd)} | ${f1(sd(cvE))} | ${f1(sd(cvE.map((e, i) => (100 * e) / cv[i])))} | ${coefs} |`)
  }
  w()
}

function heightSlopes(w: (s?: string) => void, rs: Run[]) {
  w('| 人 | 式 | 人数 | 身長の傾き（t の 95% 区間） | bootstrap 2,000 回の 95% 区間 |')
  w('|---|---|---|---|---|')
  const row = (label: string, use: Run[], m: Model) => {
    const X = use.map(m.x)
    const y = use.map((r) => r.cad)
    const f = ols(X, y)
    const b = bootCoef(X, y, 2, 2000, SEED)
    w(`| ${label} | ${m.name} | ${use.length} | ${ci(f.beta[2], f.se[2])} | ${sgn(b.lo, 1)}〜${sgn(b.hi, 1)} |`)
  }
  row('全員', rs, MODELS[1])
  row('全員', rs, MODELS[2])
  row('女だけ', rs.filter((r) => r.sex === 'F'), MODELS[1])
  row('男だけ', rs.filter((r) => r.sex === 'M'), MODELS[1])
  w()
  w(`くらべる値（歩/分 ÷ m）：${OTHER_SLOPES}。`)
  w()
}

function percentileTable(w: (s?: string) => void, rs: Run[]) {
  w('値は 5%・10%・50% の分位（歩/分）と人数。')
  w()
  w(`| 速さ ＼ 身長 | ${H_BANDS.map((b) => b[0]).join(' | ')} | 身長すべて |`)
  w(`|---|${H_BANDS.map(() => '---').join('|')}|---|`)
  const cell = (use: Run[]) => {
    if (use.length < 3) return `${use.length} 人`
    const c = use.map((r) => r.cad)
    return `${f1(quantile(c, 0.05))}・${f1(quantile(c, 0.1))}・${f1(quantile(c, 0.5))}（${use.length} 人${use.length < SMALL ? '、少ない' : ''}）`
  }
  for (const s of [...S_BANDS, ['速さすべて', 0, 99] as [string, number, number]]) {
    const inS = rs.filter((r) => inBand(r.kmh, s))
    w(`| ${s[0]} | ${H_BANDS.map((h) => cell(inS.filter((r) => inBand(r.heightM, h)))).join(' | ')} | ${cell(inS)} |`)
  }
  w()
}

// 基準ごとに C1〜C4 を当てはめる
function verdict(w: (s?: string) => void, rs: Run[]) {
  const shift = mean(rs.map((r) => r.cad - malisoux(r)))
  const cvOf = (m: Model) => {
    const p = cvPredict(rs.map(m.x), rs.map((r) => r.cad), 10, SEED)
    const map = new Map(rs.map((r, i) => [r, p[i]]))
    return (r: Run) => map.get(r)!
  }
  const refs: [string, (r: Run) => number][] = [
    ['(a) Malisoux そのまま', malisoux],
    [`(b) Malisoux ${sgn(shift)} 歩/分（全体のかたよりを足した）`, (r) => malisoux(r) + shift],
    ['(c) M1 の交差検証', cvOf(MODELS[1])],
    ['(d) M2 の交差検証', cvOf(MODELS[2])],
  ]
  w('| 基準 | C1 帯ごとのかたより（歩/分） | C2 誤差の SD（%） | C3 10% 以上低い割合（帯ごと） | 全体の 5% の線（%） | C4 その線より下の割合（帯ごと） | 判定 |')
  w('|---|---|---|---|---|---|---|')
  for (const [name, pred] of refs) {
    const all = errStats(rs, pred)
    const line5 = quantile(all.ep, 0.05)
    const bands = H_BANDS.map((b) => rs.filter((r) => inBand(r.heightM, b))).filter((g) => g.length >= SMALL)
    const st = bands.map((g) => errStats(g, pred))
    const c1 = st.every((s) => Math.abs(s.bias) <= 3)
    const c2 = all.sdP <= 6
    const c3 = st.every((s) => s.belowLine / s.n <= 0.1)
    const c4k = st.map((s) => s.ep.filter((v) => v <= line5).length)
    const c4s = c4k.map((k, i) => k / st[i].n)
    const c4 = c4s.every((v) => v <= 0.1)
    const ok = (b: boolean) => (b ? '満たす' : '満たさない')
    w(`| ${name} | ${st.map((s) => sgn(s.bias)).join('・')}：${ok(c1)} | ${f1(all.sdP)}：${ok(c2)} | ${st.map((s) => f1((100 * s.belowLine) / s.n)).join('・')}%：${ok(c3)} | ${sgn(line5)} | ${c4s.map((v, i) => `${f1(100 * v)}（${wilson(c4k[i], st[i].n)}）`).join('・')}%：${ok(c4)} | ${c1 && c2 && c3 && c4 ? '使える' : '使えない'} |`)
  }
  w()
  w(`帯の並びは ${H_BANDS.map((b) => b[0]).join('・')}（${SMALL} 人以上の帯だけ）。C4 のかっこは割合の 95% 区間（Wilson。結果を見たあとに足した。判定には使わない）。`)
  w()
}

function unitCheck(w: (s?: string) => void, rs: Run[], speedOf: Map<Run, number>) {
  const d = rs.map((r) => (100 * (r.acCad - r.cad)) / r.cad)
  const ad = d.map(Math.abs)
  const vd = rs.map((r) => (100 * (r.slXsr - speedOf.get(r)!)) / speedOf.get(r)!)
  w('- コード：データについてくる gait_steps.m の「3% STRIDE RATE」は `60*hz./diff(L_TD(:))`（左の着地から次の左の着地まで＝1ストライド）の中央値。右も同じ。だから dv_r の STRIDE_RATE はストライド/分で、歩/分はその 2 倍（ここでは左右の和）。')
  w(`- 別の材料（片足の印の上下の自己相関がいちばん高い周期、0.45〜1.2 秒で探す。左右の和）：dv_r とのちがいの中央値 ${f2(quantile(ad, 0.5))}%、95% の分位 ${f2(quantile(ad, 0.95))}%、2% を超える本 ${pct(ad.filter((v) => v > 2).length, ad.length)}、平均 ${sgn(mean(d), 2)}%。`)
  w(`- その周期の半分（反対の足の1歩ぶん）での片足の相関：中央値 ${f2(quantile(rs.map((r) => r.acHalf), 0.5))}（負＝半分の周期では逆向き。拾った周期は1歩ではなく1ストライド）。`)
  w(`- ピッチ（歩/分）の範囲：${f1(Math.min(...rs.map((r) => r.cad)))}〜${f1(Math.max(...rs.map((r) => r.cad)))}、中央値 ${f1(quantile(rs.map((r) => r.cad), 0.5))}。ストライド/分のままなら中央値は ${f1(quantile(rs.map((r) => r.cad), 0.5) / 2)} で、走りのピッチ（ふつう 150〜190 歩/分）としてありえない。`)
  w(`- STRIDE_LENGTH × STRIDE_RATE ÷ 60 と人の表の速さ（speed_r）のちがい：中央値 ${f2(quantile(vd.map(Math.abs), 0.5))}%。ただし gait_steps.m では STRIDE_LENGTH ＝ 速さ × ストライドの時間 なので、合うのは作り方どおり（単位の確かめにはならない。同じ処理から出た値だという確かめだけ）。`)
  w()
}

// ⑥ アプリの線（src/modes/phone/params.ts の CADENCE_BODY と bodyCadence.ts をそのまま使う）：年齢を固定し、式そのまま、決めた速さの範囲の人だけ。
//   結果を見たあとに足した（2026-12-10。線は ⑤ の 5% の分位から先に決め、ここでは言われる人の割合を数えるだけ）
const A_BANDS: [string, number, number][] = [['〜30歳', 0, 30], ['30〜40歳', 30, 40], ['40〜50歳', 40, 50], ['50歳〜', 50, 999]]
function appLine(w: (s?: string) => void, one: Run[]) {
  const C = CADENCE_BODY
  const res = one.map((r) => ({ r, c: bodyCadenceCheck({ heightCm: r.heightM * 100, base: r.cad, speedMs: r.ms, special: false }) }))
  const judged = res.filter((x) => x.c.result !== 'skip')
  const low = (xs: typeof judged) => pct(xs.filter((x) => x.c.result === 'low').length, xs.length)
  w(`## ⑥ アプリの線（1人1本。params.ts の CADENCE_BODY：年齢 ${C.age} 歳に固定・式そのまま・式より ${C.line}% 以上低い・時速 ${C.minKmh}〜${C.maxKmh}km）`)
  w()
  w('結果を見たあとに足した（言われる人の割合を数えるだけ。線は ⑤ の 5% の分位から決めた）。')
  w()
  w(`- 速さの範囲の外で見なかった人：${one.length - judged.length}/${one.length}。`)
  w(`- 言われる人（全体）：${low(judged)}。`)
  w(`- 身長の帯：${H_BANDS.map((b) => `${b[0]} ${low(judged.filter((x) => inBand(x.r.heightM, b)))}`).join('、')}。`)
  w(`- 年齢の帯：${A_BANDS.map((b) => `${b[0]} ${low(judged.filter((x) => inBand(x.r.age, b)))}`).join('、')}。`)
  w(`- 速さの帯：${S_BANDS.map((b) => `${b[0]} ${low(judged.filter((x) => inBand(x.r.kmh, b)))}`).join('、')}。`)
  w(`- 性別：女 ${low(judged.filter((x) => x.r.sex === 'F'))}、男 ${low(judged.filter((x) => x.r.sex === 'M'))}。`)
  w()
}

it('ピッチの基準を Running Injury Clinic のデータ（Ferber 2024）で確かめる', () => {
  const data = loadRuns(DIR!)
  const one = firstPerPerson(data.strict)
  const L: string[] = []
  const w = (s = '') => L.push(s)
  w('# 仮想実験：ピッチの基準を Running Injury Clinic のデータ（Ferber 2024、約 1,400 人）で確かめる')
  w()
  w('sim/cadence-ferber.sim.ts が書き出したもの。手で直さない。')
  w()
  w(`式：ピッチ（歩/分）＝ ${EQ.c} ＋ ${EQ.age} × 年齢 − ${-EQ.height} × 身長（m）＋ ${EQ.speed} × 速さ（km/h）（Malisoux ら 2023、Table 5）。`)
  w()
  w('データ：Ferber R, Brett A, Fukuchi RK, Hettinga B, Osis ST (2024) Sci Data 11:1232。figshare+ 24255795 v2（CC BY 4.0）。カルガリー大学 Running Injury Clinic、2009〜2017 年、トレッドミル、自分で選んだ速さ。速さ（speed_r）はかかとの印の動きから出した値（gait_steps.m）。')
  w()
  for (const s of PLAN) w(s)

  w('## 0. データと絞り込み')
  w()
  w(`- 人の表（run_data_meta.csv）：${data.metaRows} 本・${data.metaPeople} 人。zip から読めた JSON：${data.extracted} 個。`)
  w(`- (1) を通った本：${data.plausible}（${new Set(data.loose.map((r) => r.sub)).size} 人は (2) まで通ったあと）。`)
  for (const d of data.dropped) w(`  - 落とした：${d.n} 本 — ${d.reason}`)
  w(`- ゆるい（(1)(2)）：${data.loose.length} 本・${new Set(data.loose.map((r) => r.sub)).size} 人。決めた絞り込みを全部通った：${data.strict.length} 本・${one.length} 人（1人1本）。`)
  w(`- 1人1本の中身：女 ${one.filter((r) => r.sex === 'F').length}・男 ${one.filter((r) => r.sex === 'M').length}、けがなし ${one.filter((r) => !r.injured).length}、身長 ${f2(Math.min(...one.map((r) => r.heightM)))}〜${f2(Math.max(...one.map((r) => r.heightM)))}m、年齢 ${Math.min(...one.map((r) => r.age))}〜${Math.max(...one.map((r) => r.age))} 歳、速さ 時速 ${f1(Math.min(...one.map((r) => r.kmh)))}〜${f1(Math.max(...one.map((r) => r.kmh)))}km（中央値 ${f1(quantile(one.map((r) => r.kmh), 0.5))}）、走りの長さ 中央値 ${f1(quantile(one.map((r) => r.durS), 0.5))} 秒（${f1(Math.min(...one.map((r) => r.durS)))}〜${f1(Math.max(...one.map((r) => r.durS)))}）。`)
  w(`- 身長と速さの相関（1人1本）：${f2(pearson(one.map((r) => r.heightM), one.map((r) => r.kmh)))}。身長と年齢：${f2(pearson(one.map((r) => r.heightM), one.map((r) => r.age)))}。`)
  w()

  w('## 1. ピッチの単位の確かめ（ゆるい本すべて）')
  w()
  unitCheck(w, data.loose, new Map(data.loose.map((r) => [r, r.ms])))

  w('## ① Malisoux の式の当たり具合（1人1本）')
  w()
  w(ERR_HEAD)
  for (const [label, rs] of groups(one)) w(errRow(label, rs, malisoux))
  w()
  w('同じ表を、全部の本（同じ人の別の日も入る）とゆるい絞り込みで：')
  w()
  w(ERR_HEAD)
  w(errRow('全部の本（決めた絞り込み）', data.strict, malisoux))
  w(errRow('ゆるい・1人1本', firstPerPerson(data.loose), malisoux))
  w(errRow('ゆるい・全部の本', data.loose, malisoux))
  w()

  w('## ② この人たちでの直線の式（1人1本）')
  w()
  fitTable(w, one)
  w(`M4 の脚の長さの目安は ${one.filter(legOk).length}/${one.length} 人で使えた（比が 0.42〜0.62）。使えなかった人の多くは、立った姿勢の記録に足の指の付け根の印（first・fifth）がない（${one.filter((r) => !Number.isFinite(r.legM)).length} 人）。比の中央値 ${f2(quantile(one.filter(legOk).map((r) => r.legM / r.heightM), 0.5))}。測った脚の長さではない。`)
  w()
  w('### 身長の傾き')
  w()
  heightSlopes(w, one)
  w('ゆるい絞り込み・1人1本での M1 の身長の傾き：')
  const lo1 = firstPerPerson(data.loose)
  const fl = ols(lo1.map(MODELS[1].x), lo1.map((r) => r.cad))
  w(`${ci(fl.beta[2], fl.se[2])} 歩/分 ÷ m（${lo1.length} 人）。`)
  w()

  w('## ③ 速さ × 身長ごとのピッチの分位（1人1本）')
  w()
  percentileTable(w, one)

  w('## ④ けがの有無（1人1本、M2 の交差検証の残り）')
  w()
  const p2 = cvPredict(one.map(MODELS[2].x), one.map((r) => r.cad), 10, SEED)
  const res = one.map((r, i) => r.cad - p2[i])
  const ri = res.filter((_, i) => one[i].injured)
  const rn = res.filter((_, i) => !one[i].injured)
  const dif = mean(ri) - mean(rn)
  const se = Math.sqrt(sd(ri) ** 2 / ri.length + sd(rn) ** 2 / rn.length)
  w(`けがあり ${ri.length} 人 ${sgn(mean(ri))}、けがなし ${rn.length} 人 ${sgn(mean(rn))} 歩/分。差 ${sgn(dif)}（95% 区間 ${sgn(dif - 1.96 * se)}〜${sgn(dif + 1.96 * se)}）。残りの SD：あり ${f1(sd(ri))}、なし ${f1(sd(rn))}。`)
  w()

  w('## ⑤ 走ったあとの知らせに使えるか（先に決めた C1〜C4、1人1本）')
  w()
  verdict(w, one)

  appLine(w, one)

  w('## 限り')
  w()
  w('- 速さは本人が選んだ楽なペースで、1人1つ。同じ人の中で速さを変えたときの傾きは、このデータからは出ない（人どうしの傾きだけ）。')
  w('- カルガリーの人。人種・国籍の列はない。日本の人に当てはまるかは、このデータだけでは言えない（背の低い人の帯は、ほとんどが女）。')
  w('- けがのある人が多く入る（けがの列で分けた結果は ④ と ① の表）。')
  w('- トレッドミル。外の走りではない。走りの長さは本によって短い（0. の範囲）。')
  w('- 脚の長さは立った姿勢の印から作った目安で、測った値ではない。')
  w('- C1〜C4 の線は、このデータを見る前に決めたもの。(b)・(c)・(d) はこのデータで合わせたので、ほかの人たちに持っていくと悪くなりうる（(c)・(d) は交差検証で、同じ人たちの中では甘さを抑えている）。')
  writeFileSync(OUT, L.join('\n') + '\n')
  console.log(L.join('\n'))
})
