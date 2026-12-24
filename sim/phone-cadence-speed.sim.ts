// 仮想実験：腰スマホのピッチの声を、GPS の速さで直すと当たりがよくなるか（声の仕組みはそのまま。判定の値だけ変える）
//   いま：ピッチが走り始めの自分（基準）より 5% 下がったら声（PHONE_LIMITS.cadence）。外では、速さが基準の速さから ±10% を外れた秒は判定しない（SPEED.band）。
//   案：期待するピッチ ＝ 基準のピッチ ＋ 傾き ×（いまの速さ − 基準の速さ）（km/h）と比べる。傾きは文献の 3.2 歩/分 ÷ km/h
//     （Ferber 2024 の人どうし 3.0〜3.4、RBDS 28 人の同じ人の中 3.05。sim/result-cadence-ferber.md・sim/result-cadence-equation.md）と、本人の別の走りから出した値。
//   本人の外の記録（腰スマホ・GPS あり）を、アプリと同じ見る役と声のしくみに通す（道具は sim/phone-cadence-speed-lib.ts）。src/ は変えない。
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-cadence-speed.sim.ts（結果は sim/result-phone-cadence-speed.md。手で直さない）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。結果の置き場所は SIM_OUT。記録はリポジトリに入れない（結果には数のまとめだけ）
import { it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { PHRASES } from '../src/core/phrases'
import { SPEED } from '../src/modes/phone/params'
import { RUNS, episodeList, listOutdoor, loadRun, mean, ols, overEpisodes, quantile, replayApp, replayRule, sd, type Inject, type Judged, type Rule, type Run, type Sec } from './phone-cadence-speed-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-cadence-speed.md'
const LIT = 3.2 // 文献の傾き（歩/分 ÷ km/h）
const MIN_SEC = 300 // 基準ができたあと、走った秒がこれより少ない走りは使わない
const INJ = { every: 120, len: 60, after: 6 } // わざと入れる崩れ：基準ができて 60 秒後から 120 秒ごとに 60 秒。声は始まり〜終わり +6 秒（CUE.window）
const DROPS: { key: string; cad: number; speed: number; pass: 'hit' | 'miss' | 'info' }[] = [
  { key: 'ピッチ −4%・速さそのまま（線の内側）', cad: 0.96, speed: 1, pass: 'miss' },
  { key: 'ピッチ −6%・速さそのまま', cad: 0.94, speed: 1, pass: 'hit' },
  { key: 'ピッチ −8%・速さそのまま', cad: 0.92, speed: 1, pass: 'hit' },
  { key: 'ピッチ −6%・速さ −5%', cad: 0.94, speed: 0.95, pass: 'hit' },
  { key: 'ピッチ −8%・速さ −12%（参考）', cad: 0.92, speed: 0.88, pass: 'info' },
]
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—')
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '—')
const f3 = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : '—')
const pct = (a: number, b: number) => (b ? `${a}/${b}（${((100 * a) / b).toFixed(0)}%）` : '—')
const sgn = (v: number, d = 2) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) : '—')

const PLAN = `## 先に決めたこと（決まりごとの比べを流す前に書いた）

結果を見る前に分かっていたこと：記録の出来事から、アプリは 11-26 と 12-03 18:09 の走りでピッチの声を1回も出していない（声の誤りは、いまでもほぼ 0 の見込み）。12-03 18:09 は記録の秒の約 2 割が速さで止まっていた。

- 使う記録：外（where が outdoor）・GPS の使える点が 300 以上・同じ名前の drill の記録がない（トレッドミルの崩しの撮影ではない）・アプリと同じに通して、基準ができたあと走った秒が ${MIN_SEC} 以上。
- 「ふつうの走り」：使う記録を全部ふつうの走りとみなし、出たピッチの声は全部「外れた声」と数える。本人がわざとピッチを落とした外の記録はない（/lab/ の答えつきの記録はトレッドミルで GPS がなく、ピッチを落とす区間もない。ピッチの練習の記録〔kind:practice〕はない）。
- 本当の崩れの代わりに、**作った崩れ**を本物の記録に足す（1秒ごとのピッチ・速さに掛ける。生の加速度は変えない）。基準（アプリの1回目のまま）は変えない。
- 決まり：(a) いま（±10%・直さない）、(a2) ±20%・直さない（幅を広げただけの効き目を分ける）、(b) ±10%・傾き ${LIT}、(c) ±20%・傾き ${LIT}、(b′)(c′) 傾きを本人の**ほかの**走りの 30 秒ごとの値から出したもの（同じ秒で合わせて同じ秒で試さない）。
- 速さが戻ってからの待ち（SPEED.hold ${SPEED.hold} 秒）・GPS が取れない秒・基準の速さがない走りで止めるのは、どの決まりも同じ。
- 合格（「直すと当たりがよくなる」と言う条件。(b)(c) それぞれ、全部を満たしたとき）：
  1. ふつうの走りで、ピッチの声（しくみの数）が 10 分あたり (a) より多くない。線を越えた山（しくみの静かな時間・間によらない数）も (a) より多くない。走りごとに見て、1本でも増えたら「走りでひっくり返る」と書く。
  2. 判定した秒の割合（基準ができたあと走った秒のうち）：(b) は (a) より下がらない。(c) は (a) より 5 ポイント以上増える。
  3. 同じ秒（(a) と、その決まりの両方で判定した秒）で、ピッチの値（基準からの下がり %）の SD が (a) より小さい。
  4. 作った崩れ：「ピッチ −6%・速さそのまま」「−8%・速さそのまま」「−6%・速さ −5%」で声が出た割合が、(a) より 5 ポイント以上下がらない。「−4%（線の内側）」で声が出た割合が、(a) より 5 ポイント以上増えない。「−8%・速さ −12%」は参考（いまは止める幅の外なので言わない。広げたとき言うべきかは決めていない）。
  - 声が出た：ピッチの声（言葉かメトロノーム）が、崩れの始まり〜終わり +${INJ.after} 秒にあった。同じ走りで崩れを入れないときに同じ時間に声があった割合（偶然）も並べる。
- GPS の速さが直しに足りるかは、3 の「値の SD が減るか」で直接見る（雑音の多い速さで直すと、SD はむしろ増える）。`

// ---- 1. GPS の速さのゆれ ----
function gpsNoise(run: Run, secs: Sec[]): string[] {
  const g = run.gps
  const used = g.filter((r) => r.used)
  const diffs: number[] = []
  for (let i = 1; i < g.length; i++) {
    const a = g[i - 1]
    const b = g[i]
    const dt = b.t - a.t
    if (a.used && b.used && b.device !== null && b.stepM !== null && dt >= 0.5 && dt <= 1.5) diffs.push(b.device - b.stepM / dt)
  }
  const ref = secs.find((s) => s.refSpeed !== null)?.refSpeed ?? null
  const steady = secs.filter((s) => s.v !== null && ref !== null && Math.abs(s.v - ref) / ref <= 0.3)
  const wob: number[] = []
  for (const s of steady) {
    const near = steady.filter((x) => Math.abs(x.t - s.t) <= 15)
    if (near.length >= 20) wob.push(s.v! - mean(near.map((x) => x.v!)))
  }
  const dsd = sd(diffs)
  return [
    `| ${run.name} | ${used.length}/${g.length} | ${f1(quantile(g.map((r) => r.accuracy), 0.5))} | ${pct(g.filter((r) => r.device !== null).length, g.length)} | ${diffs.length} | ${sgn(mean(diffs))} | ${f2(dsd)}（${f2(dsd * 3.6)} km/h） | ${f2(sd(wob))}（${f2(sd(wob) * 3.6)} km/h、${f1(sd(wob) * 3.6 * LIT)} 歩/分） |`,
  ]
}

// ---- 2. 本人のピッチと速さ ----
const steadySecs = (secs: Sec[]) => secs.filter((s) => s.cad !== null && s.v !== null && s.refSpeed !== null && s.refCad !== null && !s.stop && Math.abs(s.v - s.refSpeed) / s.refSpeed <= 0.3)
function blocks(ss: Sec[], len = 30, need = 20): { kmh: number; cad: number }[] {
  const by = new Map<number, Sec[]>()
  for (const s of ss) by.set(Math.floor(s.t / len), [...(by.get(Math.floor(s.t / len)) ?? []), s])
  return [...by.values()].filter((b) => b.length >= need).map((b) => ({ kmh: mean(b.map((s) => s.v! * 3.6)), cad: mean(b.map((s) => s.cad!)) }))
}
function slopeOf(secs: Sec[]) {
  const ss = steadySecs(secs)
  const bl = blocks(ss)
  const half = ss.length ? ss[Math.floor(ss.length / 2)].t : 0
  const h1 = blocks(ss.filter((s) => s.t < half))
  const h2 = blocks(ss.filter((s) => s.t >= half))
  const fit = (xs: { kmh: number; cad: number }[]) => (xs.length >= 4 ? ols(xs.map((x) => x.kmh), xs.map((x) => x.cad)) : null)
  return { ss, bl, per: ss.length > 10 ? ols(ss.map((s) => s.v! * 3.6), ss.map((s) => s.cad!)) : null, blk: fit(bl), h1: fit(h1), h2: fit(h2) }
}

// ---- 3・4. 決まりごとの比べ ----
interface Score { min: number; judged: number; cues: number; eps: number; vals: Map<number, number> }
function scoreRule(secs: Sec[], rule: Rule): Score {
  const r = replayRule(secs, rule)
  const live = secs.filter((s) => s.refCad !== null && s.cad !== null)
  const vals = new Map(r.judged.filter((j): j is Judged & { value: number } => j.value !== null).map((j) => [j.t, j.value]))
  return { min: live.length / 60, judged: vals.size, cues: r.cues.length, eps: overEpisodes(r.judged), vals }
}
function injections(secs: Sec[]): number[] {
  const start = secs.find((s) => s.refCad !== null)?.t
  if (start === undefined) return []
  const end = secs[secs.length - 1].t
  const out: number[] = []
  for (let t = start + 60; t + INJ.len + 10 <= end; t += INJ.every) out.push(t)
  return out
}
function detect(secs: Sec[], rule: Rule, drop: (typeof DROPS)[number] | null, starts: number[]) {
  let voice = 0
  let over = 0
  for (const from of starts) {
    const inj: Inject | null = drop ? { from, to: from + INJ.len, cad: drop.cad, speed: drop.speed } : null
    const r = replayRule(secs, rule, inj)
    const hit = (t: number) => t >= from && t <= from + INJ.len + INJ.after
    if (r.cues.some(hit)) voice++
    if (overEpisodes(r.judged.filter((j) => hit(j.t))) > 0) over++
  }
  return { voice, over, n: starts.length }
}

// 2回目の道具を (a) いまの決まりで通すと、アプリ（1回目）の判定の値と同じになるか
function selfCheck(name: string, secs: Sec[]): string {
  const app = new Map(secs.filter((s) => s.values.cadence !== undefined).map((s) => [s.t, s.values.cadence!]))
  const mine = replayRule(secs, { key: '(a)', band: SPEED.band, slope: null }).judged.filter((j) => j.value !== null)
  const same = mine.filter((j) => app.has(j.t))
  const maxd = Math.max(0, ...same.map((j) => Math.abs(app.get(j.t)! - j.value!)))
  return `- 2回目の道具を (a) で通した確かめ（${name}）：アプリの判定した秒 ${app.size}、通し直し ${mine.length}、重なり ${same.length}、値の差の最大 ${maxd.toExponential(1)} %。`
}

// ふつうの走りで線を越えた山の中身（いつ・どれだけ・そのときのピッチと速さ・しくみが声なしで見守っていたか）
function episodeLines(name: string, secs: Sec[], rule: Rule): string[] {
  const r = replayRule(secs, rule)
  const by = new Map(secs.map((s) => [s.t, s]))
  return episodeList(r.judged).map((e) => {
    const s = by.get(e.t)!
    const dv = s.v !== null && s.refSpeed ? ((s.v - s.refSpeed) / s.refSpeed) * 100 : NaN
    const stops = !secs.some((x) => x.t > e.t && x.t <= e.t + 3)
    return `| ${name} | ${rule.key} | ${f1(e.t / 60)} | ${f1(e.peak)} | ${f1(s.cad ?? NaN)}（基準 ${f1(s.refCad ?? NaN)}） | ${sgn(dv, 1)}% | ${stops ? 'はい' : 'いいえ'} | ${r.quiet.has(e.t) ? 'はい' : 'いいえ'} |`
  })
}

it('腰スマホのピッチの声を GPS の速さで直す', () => {
  const L: string[] = ['# 仮想実験：腰スマホのピッチの声を、GPS の速さで直すと当たりがよくなるか', '', 'sim/phone-cadence-speed.sim.ts が書き出したもの。手で直さない。', '', PLAN, '']
  if (!existsSync(RUNS)) {
    console.warn(`記録がない（${RUNS}）`)
    return
  }
  // ---- 0. 記録と、アプリと同じに通せたか ----
  L.push('## 0. 使った記録と、アプリと同じに通せたか', '', '| 記録 | 使う？ | 走った秒（基準のあと） | 記録の秒（アプリ）／通し直した秒 | ピッチの差（同じ時刻、中央値・95%） | 速さで止めた秒の割合（アプリ／通し直し） | 基準の速さ（m/s、アプリの出来事／通し直し） | ピッチの声（アプリの出来事／通し直し） |', '|---|---|---|---|---|---|---|---|')
  const runs: { run: Run; secs: Sec[] }[] = []
  const checks: string[] = []
  for (const c of listOutdoor()) {
    if (c.why) {
      L.push(`| ${c.stamp} | 使わない：${c.why} | | | | | | |`)
      continue
    }
    const run = loadRun(c.file)
    const app = replayApp(run)
    const live = app.secs.filter((s) => s.refCad !== null && s.cad !== null).length
    const lg = run.logged.filter((x) => x.cadence !== null)
    const dif: number[] = []
    for (const s of app.secs) {
      const m = lg.find((x) => Math.abs(x.t - s.tRaw) < 0.5)
      if (m && s.cad !== null) dif.push(Math.abs(m.cadence! - s.cad))
    }
    const gl = run.logged.filter((x) => x.gate !== null && x.gate !== 0).length
    const gr = app.secs.filter((s) => s.gate !== null).length
    const refEv = run.events.filter((e) => e[1].startsWith('ref:speed:')).map((e) => e[1].slice(10)).join('→') || '—'
    const refRe = [...new Set(app.secs.map((s) => s.refSpeed).filter((v) => v !== null).map((v) => v!.toFixed(2)))].join('→') || '—'
    const cueEv = run.events.filter((e) => e[1] === PHRASES.phoneCadence || e[1].startsWith('tone:on:cadence')).length
    const use = live >= MIN_SEC
    L.push(`| ${c.stamp} | ${use ? '使う' : `使わない：基準のあと ${live} 秒`} | ${live} | ${run.logged.length}／${app.secs.length} | ${dif.length ? `${f2(quantile(dif, 0.5))}・${f2(quantile(dif, 0.95))} 歩/分（${dif.length} 秒）` : '—'} | ${pct(gl, run.logged.length)}／${pct(gr, app.secs.length)} | ${refEv}／${refRe} | ${cueEv}／${app.cues.length} |`)
    if (use) runs.push({ run, secs: app.secs })
    if (use) checks.push(selfCheck(c.stamp, app.secs))
  }
  L.push('', '- 通し直しは、記録の生の加速度・角速度を、アプリと同じ順（feed → しくみの update）で PhoneAnalyzer と CueEngine に通したもの。GPS の速さは、記録に残ったならした速さ（speed の列）をそのまま使う。値が途切れたときのタイマー（tick）はまねていない。', ...checks, '')
  if (!runs.length) {
    writeFileSync(OUT, L.join('\n') + '\n')
    return
  }

  // ---- 1. GPS ----
  L.push('## 1. GPS の速さのゆれ', '', '| 記録 | 使えた点 | 横の誤差の中央値（m） | 端末の速さがある点 | 比べた点の組 | 端末の速さ − 位置から出した速さ（平均、m/s） | その差の SD | ならした速さの、前後 15 秒の平均からのゆれの SD（本当のペースの変化も入る） |', '|---|---|---|---|---|---|---|---|')
  for (const r of runs) L.push(...gpsNoise(r.run, r.secs))
  L.push('', '- 「端末の速さ」はドップラーから、「位置から出した速さ」は前の点からの距離 ÷ 時間。2つは別の出し方なので、差の SD は2つの雑音を足したもの（片方ずつの雑音は分からない）。', `- いちばん右の列を傾き ${LIT} で歩/分に直した値が、速さで直したときに足される（または除かれる）ピッチの動きの大きさの目安。`, '')

  // ---- 2. 傾き ----
  L.push('## 2. 本人のピッチは、外の走りの中で速さとどれだけ動くか', '', '基準の速さから ±30% の秒だけ（信号待ち・歩きを除く）。付け方で判定を止めた後の秒は除く。', '', '| 記録 | 秒 | 速さの範囲（km/h、5〜95%） | 1秒ごとの傾き（歩/分 ÷ km/h、r） | 30 秒ごとの平均の傾き（r、区間の数） | 前半の 30 秒ごと | 後半の 30 秒ごと | 30 秒ごとの速さの SD（km/h） |', '|---|---|---|---|---|---|---|---|')
  const slopes = runs.map((r) => ({ name: r.run.name, ...slopeOf(r.secs) }))
  for (const s of slopes) {
    const kmh = s.ss.map((x) => x.v! * 3.6)
    const fs = (o: ReturnType<typeof ols> | null) => (o ? `${sgn(o.b)}（r ${f2(o.r)}、${o.n}）` : '—')
    L.push(`| ${s.name} | ${s.ss.length} | ${f1(quantile(kmh, 0.05))}〜${f1(quantile(kmh, 0.95))} | ${s.per ? `${sgn(s.per.b)}（r ${f2(s.per.r)}）` : '—'} | ${fs(s.blk)} | ${fs(s.h1)} | ${fs(s.h2)} | ${f2(sd(s.bl.map((b) => b.kmh)))} |`)
  }
  L.push('', '- 速さに雑音があると、傾きは 0 のほうへ小さく出る（1秒ごとの傾きはとくに）。30 秒ごとに平均すると雑音は減るが、区間の数が少ない。', '- 坂（上りでペースが落ちてもピッチは変えない、など）や、時間とともに疲れて両方が変わることも傾きに入る。ここでは分けていない。', '')

  // ---- 3. 決まりごとの比べ ----
  const own = (name: string) => {
    const xs = slopes.filter((s) => s.name !== name && s.blk).map((s) => s.blk!.b)
    return xs.length ? mean(xs) : null
  }
  const rulesFor = (name: string): Rule[] => {
    const o = own(name)
    return [
      { key: '(a) いま ±10%', band: SPEED.band, slope: null },
      { key: '(a2) ±20%・直さない', band: 0.2, slope: null },
      { key: `(b) ±10%・${LIT}`, band: SPEED.band, slope: LIT },
      { key: `(c) ±20%・${LIT}`, band: 0.2, slope: LIT },
      ...(o === null ? [] : [{ key: `(b′) ±10%・本人のほかの走り`, band: SPEED.band, slope: o }, { key: `(c′) ±20%・本人のほかの走り`, band: 0.2, slope: o }]),
    ]
  }
  L.push('## 3. ふつうの走りで（決まりごと）', '', '| 記録 | 決まり | 傾き | 走った分（基準のあと） | 判定した秒の割合 | ピッチの声 | 10 分あたり | 線を越えた山 | 10 分あたり | 値の SD（判定した秒すべて、%） | 値の 95% の分位 | 同じ秒の SD（(a) → この決まり、秒数） |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
  const total = new Map<string, { min: number; live: number; judged: number; cues: number; eps: number }>()
  const flips: string[] = []
  const paired = new Map<string, { a: number[]; x: number[] }>()
  for (const r of runs) {
    const rules = rulesFor(r.run.name)
    const base = scoreRule(r.secs, rules[0])
    for (const rule of rules) {
      const s = rule === rules[0] ? base : scoreRule(r.secs, rule)
      const live = Math.round(s.min * 60)
      const vs = [...s.vals.values()]
      const both = [...s.vals.keys()].filter((t) => base.vals.has(t))
      const short = rule.key.slice(0, rule.key.indexOf(')') + 1)
      const tot = total.get(short) ?? { min: 0, live: 0, judged: 0, cues: 0, eps: 0 }
      total.set(short, { min: tot.min + s.min, live: tot.live + live, judged: tot.judged + s.judged, cues: tot.cues + s.cues, eps: tot.eps + s.eps })
      const p = paired.get(short) ?? { a: [], x: [] }
      for (const t of both) {
        p.a.push(base.vals.get(t)!)
        p.x.push(s.vals.get(t)!)
      }
      paired.set(short, p)
      if (s.cues > base.cues || s.eps > base.eps) flips.push(`${r.run.name} の ${rule.key}（声 ${base.cues}→${s.cues}、山 ${base.eps}→${s.eps}）`)
      L.push(`| ${r.run.name} | ${rule.key} | ${rule.slope === null ? '—' : f2(rule.slope)} | ${f1(s.min)} | ${pct(s.judged, live)} | ${s.cues} | ${f2((s.cues / s.min) * 10)} | ${s.eps} | ${f2((s.eps / s.min) * 10)} | ${f2(sd(vs))} | ${f2(quantile(vs, 0.95))} | ${f2(sd(both.map((t) => base.vals.get(t)!)))} → ${f2(sd(both.map((t) => s.vals.get(t)!)))}（${both.length}） |`)
    }
  }
  L.push('', '合わせると：', '', '| 決まり | 走った分 | 判定した秒の割合 | 声（10 分あたり） | 山（10 分あたり） | 同じ秒の SD（(a) → この決まり） |', '|---|---|---|---|---|---|')
  for (const [k, t] of total) {
    const p = paired.get(k)!
    L.push(`| ${k} | ${f1(t.min)} | ${pct(t.judged, t.live)} | ${t.cues}（${f2((t.cues / t.min) * 10)}） | ${t.eps}（${f2((t.eps / t.min) * 10)}） | ${f3(sd(p.a))} → ${f3(sd(p.x))}（${sgn((sd(p.x) / sd(p.a) - 1) * 100, 1)}%、${p.a.length} 秒） |`)
  }
  L.push('', `- (a) より声か山が増えた走り：${flips.length ? flips.join('、') : 'なし'}`)
  for (const r of runs) {
    const js = r.secs.filter((x) => x.values.cadence !== undefined && x.v !== null && x.refSpeed)
    const far = (k: number) => js.filter((x) => Math.abs(x.v! - x.refSpeed!) / x.refSpeed! > k).length
    L.push(`- ${r.run.name}：(a) で判定した秒のうち、速さが基準から 5% より離れていた秒 ${pct(far(0.05), js.length)}、8% より ${pct(far(0.08), js.length)}。`)
  }
  L.push('', '線を越えた山の中身（(a)・(a2)・(c)）：', '', '| 記録 | 決まり | 走った分 | 6 秒の平均のいちばん大きい値（%） | その秒のピッチ | 速さ（基準から） | 3 秒以内に走りの秒が途切れた（止まった） | しくみは声なしで見守っていた |', '|---|---|---|---|---|---|---|---|')
  for (const r of runs) for (const rule of rulesFor(r.run.name).filter((x) => /^\((a|a2|c)\)/.test(x.key))) L.push(...episodeLines(r.run.name, r.secs, rule))
  L.push('', '- 止まる直前の山は、ピッチの 4 秒の窓に止まりかけの歩が入ってピッチが下がり、GPS のならした速さ（時定数 3 秒）がまだ下がっていない秒。速さで直しても、速さで止めても、この秒は防げない（速さが遅れて来るため）。', '')

  // ---- 4. 作った崩れ ----
  L.push('## 4. 作った崩れ（本物の崩れではない）', '', `基準ができて 60 秒後から ${INJ.every} 秒ごとに、${INJ.len} 秒の崩れを1つずつ入れて、走りの始めからしくみに通し直す（崩れごとに別に通す）。声：ピッチの声が始まり〜終わり +${INJ.after} 秒にあった。山：その間に 6 秒の平均が線を越えた（しくみの静かな時間によらない）。`, '', '| 崩れ | 決まり | 声が出た | 山があった |', '|---|---|---|---|')
  const det = new Map<string, { voice: number; over: number; n: number }>()
  const add = (k: string, d: { voice: number; over: number; n: number }) => {
    const o = det.get(k) ?? { voice: 0, over: 0, n: 0 }
    det.set(k, { voice: o.voice + d.voice, over: o.over + d.over, n: o.n + d.n })
  }
  for (const r of runs) {
    const starts = injections(r.secs)
    for (const rule of rulesFor(r.run.name)) {
      const short = rule.key.slice(0, rule.key.indexOf(')') + 1)
      add(`偶然（崩れなし）|${short}`, detect(r.secs, rule, null, starts))
      for (const d of DROPS) add(`${d.key}|${short}`, detect(r.secs, rule, d, starts))
    }
  }
  for (const [k, d] of det) {
    const [drop, rule] = k.split('|')
    L.push(`| ${drop} | ${rule} | ${pct(d.voice, d.n)} | ${pct(d.over, d.n)} |`)
  }
  L.push('', `- 崩れの数：${runs.map((r) => `${r.run.name} ${injections(r.secs).length}`).join('、')}（同じ走りの中で位置をずらしたもので、独立ではない）。`, '')

  // ---- 5. 合否 ----
  L.push('## 5. 先に決めた線との比べ', '')
  const T = (k: string) => total.get(k)!
  const rate = (k: string, d: string) => {
    const x = det.get(`${d}|${k}`)!
    return (100 * x.voice) / x.n
  }
  const share = (k: string) => (100 * T(k).judged) / T(k).live
  for (const k of ['(b)', '(c)', '(b′)', '(c′)']) {
    if (!total.has(k)) continue
    const c1 = T(k).cues / T(k).min <= T('(a)').cues / T('(a)').min && T(k).eps / T(k).min <= T('(a)').eps / T('(a)').min
    const need = k.startsWith('(c') ? 5 : 0
    const c2 = share(k) - share('(a)') >= need
    const p = paired.get(k)!
    const c3 = sd(p.x) < sd(p.a)
    const fails = DROPS.filter((d) => d.pass !== 'info').filter((d) => (d.pass === 'hit' ? rate('(a)', d.key) - rate(k, d.key) > 5 : rate(k, d.key) - rate('(a)', d.key) > 5))
    const c4 = fails.length === 0
    L.push(`- ${k}：1 声・山 ${c1 ? '満たす' : '満たさない'}／2 判定した秒 ${f1(share('(a)'))}% → ${f1(share(k))}%（${need ? '+5 ポイント以上' : '下がらない'}）${c2 ? '満たす' : '満たさない'}／3 同じ秒の SD ${f2(sd(p.a))} → ${f2(sd(p.x))} ${c3 ? '満たす' : '満たさない'}／4 作った崩れ ${c4 ? '満たす' : `満たさない（${fails.map((d) => d.key).join('、')}）`}。**${c1 && c2 && c3 && c4 ? '合格' : '不合格'}**`)
  }
  const sdCh = (k: string) => (sd(paired.get(k)!.x) / sd(paired.get(k)!.a) - 1) * 100
  const slow = DROPS.filter((d) => d.speed < 1)
  const rates = (k: string) => slow.map((d) => `${d.key} ${f1(rate(k, d.key))}%`).join('・')
  L.push('', '結果を見たあとに足した読み方（先に決めた線ではない）：',
    `- 同じ秒の SD の変わり：${['(b)', '(c)', '(b′)', '(c′)'].filter((k) => total.has(k)).map((k) => `${k} ${sgn(sdCh(k), 1)}%`).join('、')}。1% に届かない変わりは「直しても値は変わらない」と読む（合格でも、良くなったとは言えない）。`,
    `- 幅を広げただけ（(a2)）：判定した秒 ${f1(share('(a)'))}% → ${f1(share('(a2)'))}%、山 ${T('(a)').eps} → ${T('(a2)').eps}。速さも落ちる崩れで声が出た割合：(a) ${rates('(a)')}／(a2) ${rates('(a2)')}／(c) ${rates('(c)')}。`)
  L.push('', '## 6. 確かめていないこと・限界', '',
    '- 本当にピッチが落ちた外の記録（答えつき）はない。声が出た割合は、作った崩れ（1秒ごとの値に掛けただけ。生の加速度・4 秒の窓での立ち上がりはまねていない）での値。',
    '- ふつうの走りの声を全部「外れ」と数えた。疲れで本当に落ちた秒があっても分からない。',
    '- 走りは本人の外の記録だけで、数が少ない（上の表の本数）。ペースはほぼ時速 8〜9km の楽な走りだけ。速い走り・インターバル・坂の多い道は試していない。',
    '- 基準（アプリの1回目のもの）は、どの決まりでも同じにした。崩れを入れても基準は変えていない（崩れが 5〜12 分の区間にかかると、アプリでは基準の置き換えに影響しうる）。',
    '- 声のしくみの「静かに見守る時間」では、メトロノームの項目は点数の 30 秒の平均が 50 を切るまで声にならない（ピッチ −6% は点数 57 なので、その間は言わない）。「山」の列は、それによらない数。',
    '- GPS の速さは記録に残ったならした値をそのまま使った（時定数 3 秒の遅れ・ピッチの 4 秒の窓とのずれは直していない）。',
    '')
  writeFileSync(OUT, L.join('\n') + '\n')
})
