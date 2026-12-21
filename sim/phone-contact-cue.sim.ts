// 仮想実験：腰スマホで「接地が長くなった」を声で知らせられるか（いまは測って記録するだけ。session.ts の PHONE_MEASURED）
//   疲れでいちばんそろって出るのは、同じ速さでの接地時間の増え（Trowell 2025、research_notes の fatigue_and_deliberate_labels.md）。
//   アプリの接地の値は、有効接地時間（上下の加速度が1gを上回る時間）× ピッチ ＝ 接地の割合の、走り始めの自分からの増え（%）。仮の線 15%。
//   ① 変化を追うか：腰のスマホと両足首のセンサーがそろった走りで、窓（30・60秒）ごと・わざと崩した区間ごとに、スマホの値と足首の接地を比べる
//   ② 外れた声：ふつうの走りを、接地も声にしたとして（線 8〜25%、PHONE_SUSTAIN 5秒）アプリと同じしくみに通し、接地の声を数える
//   ③ 見つける力：わざと崩した区間（/lab/・drill）で声が出たか。ふつうの走りの1秒ごとの接地の割合に、作った崩れ（+5〜30%、90秒）を掛けて声が出たか
//   ④ 速さ：外の走りで、接地の割合が速さでどれだけ動くか。速さで止める幅（SPEED.band）の中の動きが、線に比べてどれだけか
//   道具は sim/phone-contact-cue-lib.ts。src/ は変えない
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-contact-cue.sim.ts（結果は sim/result-phone-contact-cue.md。手で直さない）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。結果の置き場所は SIM_OUT。記録はリポジトリに入れない（結果には数のまとめだけ）
import { it } from 'vitest'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PHONE, PHONE_REF, PHONE_SUSTAIN, SPEED } from '../src/modes/phone/params'
import { RUNS, listOutdoor, loadRun, mean, ols, sd } from './phone-cadence-speed-lib'
import { ankleSteps, contactSeries, corr, drillSections, isSensorRun, labSections, median, readLog, replayContact, replayCue, type AStep, type CSec, type Section } from './phone-contact-cue-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-contact-cue.md'
const LINES = [8, 10, 12, 15, 20, 25] // 10・12・15 はホームの「腰の沈みの声」のつまみの左の端・ふつう・右の端（params.ts の CUE_RANGE）
const INJ = [5, 10, 15, 20, 25, 30] // 作った崩れ（接地の割合の増え、%）
const BLOCK = 90 // 作った崩れの長さ（秒）
const EVERY = 240 // 作った崩れの間隔（秒）
const GUARD = 20 // わざと崩した区間・戻す区間のあと、この秒はふつうと数えない
const AFTER = 6 // 区間の終わりからこの秒までに出た声は、その区間の声と数える
const PRE = 20 // 区間の変化：区間の前のこの秒と比べる
const f1 = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—')
const sg = (v: number, d = 1) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) : '—')
const pc = (a: number, b: number) => (b ? `${a}/${b}（${Math.round((100 * a) / b)}%）` : '—')
const pctCh = (x: number, base: number) => ((x - base) / base) * 100
// z の分を除いた x と y の相関（偏相関）
const pcorr = (x: number[], y: number[], z: number[]) => {
  const [a, b, c] = [corr(x, y), corr(x, z), corr(y, z)]
  return (a - b * c) / Math.sqrt((1 - b * b) * (1 - c * c))
}
// Patoz ら 2022 の市民ランナーの接地の割合（sim/result-contact.md ② に写した値：時速9km 37.7%、11km 34.7%）から、速さ 1% あたりの接地の割合の変化（%）
const LIT_SLOPE = (34.7 / 37.7 - 1) / (11 / 9 - 1)

const PLAN = `## 先に決めたこと（数を出す前に書いた）

- 線（走り始めの自分からの接地の割合の増え）：${LINES.join('・')}%。声のしくみはアプリのまま（6秒の平均、1秒ごとの値が線の外に ${PHONE_SUSTAIN} 秒続いたら、前の声から12秒・同じ項目は30秒あける、声なしの見守りなど）。声にする項目はピッチと接地（ピッチが線より下がった秒は接地を判定しない）。
- **① 合格**：足首とそろった走りそれぞれで、60秒の窓の「接地の割合：スマホ と 足首」の相関が 0.5 以上、「有効接地時間（スマホ）と 足首の接地時間」の相関が 0.5 以上、窓から次の窓への変化どうしの相関が 0.3 以上。足首の窓どうしのばらつきが、偶然のぶれ（1歩ずつのばらつき ÷ √歩数）の2倍に届かない走りは「判定できない」。わざと崩した区間のうち、足首の接地時間が前の ${PRE} 秒から 5% 以上変わった区間の 80% 以上で、スマホの接地の割合が同じ向きに動く（そういう区間が4つ未満なら「数が足りない」）。
- **② 合格**：腰スマホのモードの記録のふつうの走り（外は GPS の速さで止める、トレッドミルは止めない）で、接地の声が合わせて 10 分あたり 0.1 回以下、かつどの走りも 0.5 回以下（sim/result-blender-mount-shift.md の (c) と同じ線）。センサーランの腰の記録（GPS の速さが作り直せない）は参考に並べ、合否に入れない。
- **あとから足したこと（2026-12-10、本人の決め）**：センサーランの記録は、腰スマホのモードとは別のものとして、① の足首との比べからも ② の参考からも外した（外した記録は「0. 使った記録」）。先に決めた合格の線は変えていない。
- **③ 合格**：ふつうの走りの1秒ごとの接地の割合に、作った崩れ（× (1 + X/100)、${BLOCK}秒、${EVERY}秒ごと。基準が決まったあとの秒だけ）を掛けて通し、X が線 +5 以上の崩れの区間で、どの走りでも 90% 以上で声が出る。わざとの区間（/lab/・drill）は数が少なく、正解は 11-09 の足首だけなので、合否に入れずに並べる。
- **④ 合格**：外の走りそれぞれで、30秒の窓の接地の割合の速さへの傾き（% ÷ %）× 速さで止める幅（±${SPEED.band * 100}%）の大きさが、線の 1/3 以下。
- **推し**：①〜④ をすべて通った線のうち、いちばん低い線。どれかが通らなければ「まだ声にしない」。`

interface PR { name: string; kind: 'outdoor' | 'treadmill'; secs: CSec[]; refLaterAt: number | null; sections: Section[] }
// tRaw がふつうの走りか（区間がなければ全部ふつう）
const normalAt = (r: PR, t: number) => {
  if (!r.sections.length) return true
  const s = r.sections.find((x) => t >= x.t0 && t < x.t1)
  if (!s || s.kind !== 'normal') return false
  return !r.sections.some((x) => x.kind !== 'normal' && t >= x.t1 && t < x.t1 + GUARD)
}
const afterReady = (r: PR) => {
  const i = r.secs.findIndex((s) => s.refDuty !== null)
  return i < 0 ? [] : r.secs.slice(i)
}
// drill の記録の中で、区間の始まりがスマホの記録の中にあるもの
function drillFor(file: string, ms: { t: number }[]): Section[] {
  for (const d of readdirSync(RUNS).filter((x) => /^drill-.*\.json$/.test(x))) {
    const ss = drillSections(d, file)
    if (ss.some((s) => s.kind === 'drill' && s.t0 > ms[0].t && s.t0 < ms[ms.length - 1].t)) return ss
  }
  return []
}

// 模擬の走り（iPhone アプリの模擬データ。記録の device.sim がある）は本物の走りではないので使わない
const SIMS: string[] = []
// センサーランの記録（2026-12-10 本人の決め：腰スマホのモードとは別なので使わない）。記録の phase:sensorRun の印で見分ける（lib の isSensorRun）
const SENSOR_RUNS = new Set<string>()
const isSim = (file: string) => {
  const d = readLog(file).device
  if (d?.sim === undefined || d?.sim === null) return false
  if (!SIMS.some((x) => x.startsWith(file.slice(0, 24)))) SIMS.push(`${file.slice(0, 24)}（device.sim = ${d.sim}、${d.userAgent ?? ''}）`)
  return true
}

function collect(L: string[]): PR[] {
  const out: PR[] = []
  const outdoor = new Set(listOutdoor().filter((x) => !x.why).map((x) => x.file))
  for (const file of readdirSync(RUNS).filter((x) => /^rfc-phone-.*\.json$/.test(x)).sort()) {
    if (isSim(file)) continue
    const run = loadRun(file)
    if (run.ms.length < 50 * 120) continue
    const gps = outdoor.has(file)
    const { secs, refLaterAt } = replayContact(run.ms, gps ? run.gps : null)
    const lab = labSections(run.events)
    out.push({ name: run.name, kind: gps ? 'outdoor' : 'treadmill', secs, refLaterAt, sections: lab.length ? lab : drillFor(file, run.ms) })
  }
  // センサーランの腰の iPhone の値（waistRaw）がある記録は、前は外の走りとして並べていた。いまは外す（外したことを結果に書く）
  for (const file of readdirSync(RUNS).filter((x) => /^rfc-sensor-.*\.json$/.test(x)).sort()) {
    const Lg = readLog(file)
    if (isSensorRun(Lg) && Lg.sensors?.waistRaw) SENSOR_RUNS.add(file.slice(11, 24))
  }
  L.push('## 0. 使った記録', '', '| 記録 | 種類 | 基準のあと走った秒 | うちふつうの走り | 接地を判定した秒（ふつう） | わざとの区間 | 作り直した接地の値とアプリの値が違った秒 |', '|---|---|---|---|---|---|---|')
  const used = out.filter((r) => afterReady(r).length >= 60)
  for (const r of used) {
    const a = afterReady(r).filter((s) => s.cad !== null)
    const nn = a.filter((s) => normalAt(r, s.tRaw))
    const c = contactSeries(r.secs)
    const bad = r.secs.filter((s, i) => (c[i] === undefined) !== (s.values.contact === undefined) || (c[i] !== undefined && Math.abs(c[i]! - s.values.contact!) > 1e-9)).length
    const judged = nn.filter((s) => c[r.secs.indexOf(s)] !== undefined).length
    const kinds = r.sections.filter((s) => s.kind === 'drill').map((s) => s.name)
    L.push(`| ${r.name} | ${r.kind === 'outdoor' ? '外' : 'トレッドミル'} | ${a.length} | ${nn.length} | ${pc(judged, nn.length)} | ${kinds.length ? kinds.join('・') : '—'} | ${bad} |`)
  }
  L.push('', `**使わなかったセンサーランの記録**（2026-12-10 本人の決め：センサーランの記録は、腰スマホのモードとは別のものとして分ける。① の足首との比べと ② の参考から外した）：${[...SENSOR_RUNS].sort().join('、') || 'なし'}。`)
  L.push('', `**使わなかった模擬の走り**（iPhone アプリの模擬データで、本物の走りではない）：${SIMS.length ? SIMS.join('、') : 'なし'}。`, '', `使わなかった記録：腰の生の値が2分より短い・基準のあと走った秒が60より少ない記録（${out.length - used.length}本を含む）。トレッドミルのうち drill・/lab/ の記録は、区間の印の「ふつう」だけをふつうの走りと数える（わざと崩した区間・戻す区間のあと ${GUARD} 秒も除く）。`, '')
  return used
}

// ---- ① ----
interface Win { eff: number; eff5: number; duty: number; step: number; act: number; aduty: number; noise: number }
function windows(secs: CSec[], A: AStep[], W: number): Win[] {
  const out: Win[] = []
  const live = secs.filter((s) => s.cad !== null)
  if (!live.length) return out
  for (let t0 = live[0].tRaw; t0 + W <= live[live.length - 1].tRaw; t0 += W) {
    const p = live.filter((s) => s.tRaw >= t0 && s.tRaw < t0 + W)
    const a = A.filter((x) => x.ic >= t0 && x.ic < t0 + W)
    const st = a.map((x) => x.step).filter((x): x is number => x !== null)
    if (p.length < 0.6 * W || a.length < 1.2 * W || st.length < 0.6 * W) continue
    const act = mean(a.map((x) => x.ct))
    out.push({ eff: median(p.map((s) => s.eff!)), eff5: median(p.map((s) => s.eff5!)), duty: median(p.map((s) => s.duty!)), step: median(p.map((s) => 60000 / s.cad!)), act, aduty: act / mean(st), noise: (sd(a.map((x) => x.ct)) / Math.sqrt(a.length) / act) * 100 })
  }
  return out
}
function q1(L: string[]): { pass: boolean | null; note: string } {
  L.push('## ① スマホの接地の値は、足首の接地の変化を追うか', '')
  const pairs: { name: string; secs: CSec[]; A: AStep[]; sections: Section[] }[] = []
  for (const file of readdirSync(RUNS).filter((x) => /^rfc-sensor-.*\.json$/.test(x)).sort()) {
    const Lg = readLog(file)
    const nodes: { place: string; name?: string }[] = Lg.sensors?.nodes ?? []
    if (!['左足首', '右足首'].every((p) => nodes.some((n) => n.place === p && n.name))) continue
    const stamp = file.slice(11, 24)
    if (isSim(file)) continue
    if (isSensorRun(Lg)) continue // センサーランは使わない（2026-12-10 本人の決め）
    // 腰スマホのモードの記録（同じ名前の rfc-phone-）がそろったものだけ
    const pf = readdirSync(RUNS).find((x) => x.startsWith(`rfc-phone-${stamp}_`) && !isSim(x) && loadRun(x).ms.length > 50 * 600)
    if (!pf) continue
    const ms = loadRun(pf).ms
    const A = ankleSteps(Lg)
    if (ms.length < 50 * 600 || A.length < 200) continue
    pairs.push({ name: `${stamp}（トレッドミル、腰スマホのモード）`, secs: replayContact(ms, null).secs, A, sections: drillFor(pf, ms) })
  }
  L.push(`使った走り：${pairs.map((p) => p.name).join('、')}。足首の値も推定（sensor/contact.ts）で、本当の値（床反力）ではない。スマホの有効接地時間は決め方が違う別物なので、大きさではなく動きを比べる。`, '')
  L.push('| 走り | 窓 | 窓の数 | 足首の接地時間 窓どうしのばらつき／偶然のぶれ（%） | 相関：接地の割合（スマホ・足首） | 有効接地時間・足首の接地時間 | ならした有効接地時間・足首 | 1歩の時間（スマホ）・足首の接地時間（ピッチだけで分かる分） | 1歩の時間を除いた相関：有効接地時間／ならした値 | 足首の接地の割合 窓どうしのばらつき（%） | 変化どうしの相関：割合／時間 | 傾き：スマホの割合 ÷ 足首の割合（%/%） |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
  const res: boolean[] = []
  let judgeable = true
  for (const p of pairs) {
    for (const W of [30, 60]) {
      const ws = windows(p.secs, p.A, W)
      const dev = (k: keyof Win) => { const m = median(ws.map((w) => w[k])); return ws.map((w) => pctCh(w[k], m)) }
      const spread = sd(dev('act'))
      const noise = median(ws.map((w) => w.noise))
      const d = (k: keyof Win) => ws.slice(1).map((w, i) => w[k] - ws[i][k])
      const rD = corr(ws.map((w) => w.duty), ws.map((w) => w.aduty))
      const rE = corr(ws.map((w) => w.eff), ws.map((w) => w.act))
      const dD = corr(d('duty'), d('aduty'))
      const dE = corr(d('eff'), d('act'))
      const sl = ols(dev('aduty'), dev('duty')).b
      L.push(`| ${p.name} | ${W}秒 | ${ws.length} | ${f1(spread)}／${f1(noise)} | ${f1(rD, 2)} | ${f1(rE, 2)} | ${f1(corr(ws.map((w) => w.eff5), ws.map((w) => w.act)), 2)} | ${f1(corr(ws.map((w) => w.step), ws.map((w) => w.act)), 2)} | ${f1(pcorr(ws.map((w) => w.eff), ws.map((w) => w.act), ws.map((w) => w.step)), 2)}／${f1(pcorr(ws.map((w) => w.eff5), ws.map((w) => w.act), ws.map((w) => w.step)), 2)} | ${f1(sd(dev('aduty')))} | ${f1(dD, 2)}／${f1(dE, 2)} | ${f1(sl, 2)} |`)
      if (W === 60) {
        if (!(spread >= 2 * noise)) judgeable = false
        res.push(rD >= 0.5 && rE >= 0.5 && dD >= 0.3 && dE >= 0.3)
      }
    }
  }
  // わざと崩した区間：区間の前 PRE 秒と比べた変化（区間の始めと終わりの 3 秒は捨てる）
  L.push('', `わざと崩した区間（前の ${PRE} 秒と比べた変化、%。区間の始め・終わりの3秒は捨てた）：`, '', '| 走り | 区間 | 秒 | 足首の接地時間 | 足首の接地の割合 | スマホの有効接地時間 | ならした有効接地時間 | スマホの接地の割合 | ピッチ（スマホ） |', '|---|---|---|---|---|---|---|---|---|')
  let big = 0
  let same = 0
  for (const p of pairs) {
    for (const s of p.sections.filter((x) => x.kind === 'drill')) {
      const ph = (a: number, b: number) => p.secs.filter((x) => x.cad !== null && x.tRaw >= a && x.tRaw < b)
      const an = (a: number, b: number) => p.A.filter((x) => x.ic >= a && x.ic < b)
      const [P0, P1] = [ph(s.t0 - PRE, s.t0), ph(s.t0 + 3, s.t1 - 3)]
      const [A0, A1] = [an(s.t0 - PRE, s.t0), an(s.t0 + 3, s.t1 - 3)]
      if (P0.length < 8 || P1.length < 5 || A0.length < 15 || A1.length < 10) continue
      const ch = (xs: CSec[], ys: CSec[], k: 'eff' | 'eff5' | 'duty' | 'cad') => pctCh(median(ys.map((x) => x[k]!)), median(xs.map((x) => x[k]!)))
      const adu = (xs: AStep[]) => mean(xs.map((x) => x.ct)) / mean(xs.map((x) => x.step).filter((x): x is number => x !== null))
      const act = pctCh(mean(A1.map((x) => x.ct)), mean(A0.map((x) => x.ct)))
      const pd = ch(P0, P1, 'duty')
      if (Math.abs(act) >= 5) { big++; if (Math.sign(pd) === Math.sign(act)) same++ }
      L.push(`| ${p.name.slice(0, 13)} | ${s.name} | ${Math.round(s.t1 - s.t0 - 6)} | ${sg(act)} | ${sg(pctCh(adu(A1), adu(A0)))} | ${sg(ch(P0, P1, 'eff'))} | ${sg(ch(P0, P1, 'eff5'))} | ${sg(pd)} | ${sg(ch(P0, P1, 'cad'))} |`)
    }
  }
  const segOk = big >= 4 ? same / big >= 0.8 : null
  const pass = !judgeable ? null : res.every(Boolean) && segOk !== false
  const note = `60秒の窓の相関・変化の相関：${res.map((x) => (x ? '通った' : '届かない')).join('・')}${judgeable ? '' : '（足首のばらつきが偶然のぶれの2倍に届かない走りがあり、判定できない）'}。足首の接地時間が5%以上変わった区間 ${big}、そのうちスマホの接地の割合が同じ向き ${same}${segOk === null ? '（4つ未満で数が足りない）' : ''}`
  L.push('', `- ${note}。`, '')
  return { pass, note }
}

// ---- ②・③ ----
const voicesIn = (r: PR, ts: number[], ok: (tRaw: number) => boolean) => {
  const byT = new Map(r.secs.map((s) => [s.t, s.tRaw]))
  return ts.filter((t) => ok(byT.get(t) ?? NaN))
}
function q2(L: string[], runs: PR[]): Map<number, boolean> {
  L.push('## ② ふつうの走りでの外れた声（接地も声にしたとして）', '', `| 記録 | 種類 | ふつうの走り（分） | ${LINES.map((l) => `線 ${l}%：声（10分あたり）`).join(' | ')} | 接地の値（ふつう）中央／99%／最大 | ピッチの声（同じ通し） |`, `|---|---|---|${LINES.map(() => '---|').join('')}---|---|`)
  const tot = new Map(LINES.map((l) => [l, { n: 0, min: 0, worst: 0 }]))
  for (const r of runs) {
    const min = afterReady(r).filter((s) => s.cad !== null && normalAt(r, s.tRaw)).length / 60
    if (min < 1) continue
    const cells: string[] = []
    let cad = 0
    for (const l of LINES) {
      const out = replayCue(r.secs, contactSeries(r.secs), l)
      const n = voicesIn(r, out.contact, (t) => normalAt(r, t)).length
      if (l === 15) cad = voicesIn(r, out.cadence, (t) => normalAt(r, t)).length
      cells.push(`${n}（${f1((n / min) * 10, 2)}）`)
      const x = tot.get(l)!
      x.n += n
      x.min += min
      x.worst = Math.max(x.worst, (n / min) * 10)
    }
    const c0 = contactSeries(r.secs)
    const vs = r.secs.map((s, i) => (normalAt(r, s.tRaw) ? c0[i] : undefined)).filter((x): x is number => x !== undefined).sort((a, b) => a - b)
    const q = (p: number) => vs[Math.min(vs.length - 1, Math.floor(p * vs.length))]
    L.push(`| ${r.name} | ${r.kind === 'outdoor' ? '外' : 'トレッドミル'} | ${f1(min)} | ${cells.join(' | ')} | ${sg(q(0.5))}／${sg(q(0.99))}／${sg(vs[vs.length - 1])} | ${cad} |`)
  }
  const pass = new Map<number, boolean>()
  L.push('')
  for (const l of LINES) {
    const x = tot.get(l)!
    const rate = (x.n / x.min) * 10
    pass.set(l, rate <= 0.1 && x.worst <= 0.5)
    L.push(`- 線 ${l}%：腰スマホのモード合わせて ${x.n} 回／${f1(x.min)} 分（10分あたり ${f1(rate, 2)}）、いちばん多い走り ${f1(x.worst, 2)} → ${pass.get(l) ? '合格' : '届かない'}`)
  }
  L.push('')
  return pass
}

function q3(L: string[], runs: PR[]): Map<number, boolean> {
  L.push('## ③ 見つける力', '', '### わざと崩した区間（/lab/・drill。合否に入れない）', '', `基準はアプリと同じ（区間の前のふつうの走りから作り、5〜12分の基準には区間の秒も入る）。「割合の変化」は区間の前 ${PRE} 秒と比べた接地の割合（スマホ）の変化。声は区間の始まり〜終わり +${AFTER} 秒。`, '', `| 記録 | 区間 | 秒 | 割合の変化 | ピッチの変化 | 接地を判定した秒 | 接地の値（アプリ）区間のいちばん大きい値 | ${LINES.map((l) => `線 ${l}%`).join(' | ')} |`, `|---|---|---|---|---|---|---|${LINES.map(() => '---|').join('')}`)
  for (const r of runs) {
    const segs = r.sections.filter((s) => s.kind === 'drill')
    if (!segs.length) continue
    const c = contactSeries(r.secs)
    const outs = LINES.map((l) => replayCue(r.secs, c, l).contact)
    for (const s of segs) {
      const P0 = r.secs.filter((x) => x.cad !== null && x.tRaw >= s.t0 - PRE && x.tRaw < s.t0)
      const P1 = r.secs.filter((x) => x.cad !== null && x.tRaw >= s.t0 + 3 && x.tRaw < s.t1 - 3)
      if (P0.length < 8 || P1.length < 5) continue
      const ch = (k: 'duty' | 'cad') => pctCh(median(P1.map((x) => x[k]!)), median(P0.map((x) => x[k]!)))
      const inSeg = r.secs.map((x, i) => (x.tRaw >= s.t0 && x.tRaw < s.t1 + AFTER ? c[i] : undefined)).filter((x): x is number => x !== undefined)
      const judged = r.secs.filter((x, i) => x.tRaw >= s.t0 && x.tRaw < s.t1 && c[i] !== undefined).length
      const hit = outs.map((o) => (voicesIn(r, o, (t) => t >= s.t0 && t < s.t1 + AFTER).length ? '声' : '—'))
      L.push(`| ${r.name} | ${s.name} | ${Math.round(s.t1 - s.t0)} | ${sg(ch('duty'))} | ${sg(ch('cad'))} | ${judged} | ${inSeg.length ? sg(Math.max(...inSeg)) : '—'} | ${hit.join(' | ')} |`)
    }
  }
  L.push('', `### 作った崩れ（ふつうの走りの接地の割合に掛けた。作りもの）`, '', `基準が決まったあと（5〜12分の基準に置き換えた走りは置き換えた30秒後、12分より短い走りは基準ができた60秒後）から、${EVERY}秒ごとに${BLOCK}秒、ふつうの走りの秒だけに掛けた。各欄：声が出た区間／区間（始まりから最初の声までの秒の中央値）。`, '', `| 記録 | 崩れ | ${LINES.map((l) => `線 ${l}%`).join(' | ')} |`, `|---|---|${LINES.map(() => '---|').join('')}`)
  const ok = new Map(LINES.map((l) => [l, true]))
  for (const r of runs) {
    const ready = afterReady(r)
    const last = r.secs[r.secs.length - 1].t
    const start = last > PHONE_REF.laterTo ? (r.refLaterAt ?? PHONE_REF.laterTo) + 30 : ready[0].t + 60
    const blocks: [number, number][] = []
    for (let a = start; a + BLOCK <= last; a += EVERY) {
      const ss = r.secs.filter((s) => s.t >= a && s.t < a + BLOCK)
      if (ss.length >= 0.8 * BLOCK && ss.every((s) => normalAt(r, s.tRaw))) blocks.push([a, a + BLOCK])
    }
    if (!blocks.length) continue
    for (const X of INJ) {
      const mult = (s: CSec) => (blocks.some(([a, b]) => s.t >= a && s.t < b) ? 1 + X / 100 : 1)
      const c = contactSeries(r.secs, mult)
      const cells = LINES.map((l) => {
        const cues = replayCue(r.secs, c, l).contact
        const d = blocks.map(([a, b]) => cues.find((t) => t >= a && t < b + AFTER)).filter((t): t is number => t !== undefined)
        const delays = d.map((t) => t - blocks.find(([a, b]) => t >= a && t < b + AFTER)![0])
        if (X >= l + 5 && d.length < 0.9 * blocks.length) ok.set(l, false)
        return `${d.length}/${blocks.length}（${d.length ? f1(median(delays), 0) : '—'}）`
      })
      L.push(`| ${r.name} | +${X}% | ${cells.join(' | ')} |`)
    }
  }
  L.push('', LINES.map((l) => `- 線 ${l}%：線 +5 以上の作った崩れ → ${ok.get(l) ? '合格' : '届かない'}`).join('\n'), '')
  return ok
}

// ---- ④ ----
function q4(L: string[], runs: PR[]): Map<number, boolean> {
  L.push('## ④ 速さ（外の走り）', '', `30秒の窓（GPS のならした速さとピッチが取れた秒が 18 秒以上）で、走りの真ん中の値からの変化（%）どうしの直線。止めた秒：アプリが速さで判定を止めた秒の割合（基準のあと）。研究の目安：Patoz 2022 の時速9→11km の接地の割合から、速さ 1% あたり ${f1(LIT_SLOPE, 2)}%。`, '', '| 記録 | 窓 | 速さの範囲（m/s、下1割〜上1割） | 傾き：接地の割合 ÷ 速さ | 相関 | 傾き：有効接地時間 ÷ 速さ | 傾き：ピッチ ÷ 速さ | ±10% の速さでの接地の割合の動き | 止めた秒 |', '|---|---|---|---|---|---|---|---|---|')
  const worst = { v: 0 }
  for (const r of runs.filter((x) => x.kind === 'outdoor')) {
    const a = afterReady(r)
    const ws: { v: number; duty: number; eff: number; cad: number }[] = []
    for (let t0 = a[0].t; t0 + 30 <= a[a.length - 1].t; t0 += 30) {
      const p = a.filter((s) => s.t >= t0 && s.t < t0 + 30 && s.cad !== null && s.v !== null)
      if (p.length >= 18) ws.push({ v: mean(p.map((s) => s.v!)), duty: median(p.map((s) => s.duty!)), eff: median(p.map((s) => s.eff!)), cad: median(p.map((s) => s.cad!)) })
    }
    const dev = (k: 'v' | 'duty' | 'eff' | 'cad') => { const m = median(ws.map((w) => w[k])); return ws.map((w) => pctCh(w[k], m)) }
    const fd = ols(dev('v'), dev('duty'))
    const move = Math.abs(fd.b) * SPEED.band * 100
    worst.v = Math.max(worst.v, move)
    const gated = a.filter((s) => s.cad !== null && s.values.cadence === undefined).length / a.filter((s) => s.cad !== null).length
    const vs = ws.map((w) => w.v).sort((x, y) => x - y)
    L.push(`| ${r.name} | ${ws.length} | ${f1(vs[Math.floor(vs.length * 0.1)], 2)}〜${f1(vs[Math.floor(vs.length * 0.9)], 2)} | ${f1(fd.b, 2)} | ${f1(fd.r, 2)} | ${f1(ols(dev('v'), dev('eff')).b, 2)} | ${f1(ols(dev('v'), dev('cad')).b, 2)} | ±${f1(move)}% | ${f1(gated * 100, 0)}% |`)
  }
  const ok = new Map(LINES.map((l) => [l, worst.v <= l / 3]))
  L.push('', LINES.map((l) => `- 線 ${l}%：速さで動く分 ${f1(worst.v)}% ≦ 線の1/3（${f1(l / 3)}%）→ ${ok.get(l) ? '合格' : '届かない'}`).join('\n'), '')
  return ok
}

it('腰スマホの接地の声', () => {
  if (!existsSync(RUNS)) return
  const L: string[] = ['# 腰スマホで「接地が長くなった」を声にできるか（仮想実験 sim/phone-contact-cue.sim.ts）', '', '本人の記録を、アプリと同じ見る役と声のしくみに通した（src/ は変えていない）。接地はいま声にしていない（session.ts の PHONE_MEASURED）。ここでは声にしたとして数えた。', '', PLAN, '']
  const sumAt = L.length
  const runs = collect(L)
  const r1 = q1(L)
  const r2 = q2(L, runs)
  const r3 = q3(L, runs)
  const r4 = q4(L, runs)
  const passLines = LINES.filter((l) => r1.pass === true && r2.get(l) && r3.get(l) && r4.get(l))
  const sum = ['## まとめ（合否）', '', `| 線 | ① 変化を追う | ② 外れた声 | ③ 作った崩れ | ④ 速さ |`, '|---|---|---|---|---|',
    ...LINES.map((l) => `| ${l}% | ${r1.pass === null ? '判定できない' : r1.pass ? '合格' : '届かない'} | ${r2.get(l) ? '合格' : '届かない'} | ${r3.get(l) ? '合格' : '届かない'} | ${r4.get(l) ? '合格' : '届かない'} |`),
    '', `- 推し（先に決めた決め方）：${passLines.length ? `線 ${passLines[0]}%` : 'まだ声にしない（すべてを通った線がない）'}`, `- ①：${r1.note}`, '']
  L.splice(sumAt, 0, ...sum)
  L.push('## 限り（この実験で言えないこと）', '',
    '- 記録はすべて本人1人。足首とそろった走りは1本（11-09 のトレッドミル。センサーランの外の1本は 2026-12-10 の本人の決めで外した）、外の走りは2本（本人の楽な走りだけ。速さの幅は ④ の表）。',
    '- 足首の接地時間も推定（StepDetector）で、本当の値（床反力・速いカメラ）ではない。① の「合わない」は、スマホ・足首のどちらが外れているかを分けられない。',
    '- ③ の作った崩れは、スマホの接地の割合が本当の接地と同じだけ動く（傾き 1）と仮定して掛けたもの。① でその仮定は確かめられていないので、③ の合格は「しくみの決め方（窓・5秒続く・6秒の平均）が線を越えた値を拾えるか」だけを言う。',
    `- わざとの区間は 15〜30 秒と短く、しくみが声を出すには、窓の平均（6秒）・線の外に ${PHONE_SUSTAIN} 秒・form の ${PHONE.formHold} 秒（直近の値のいちばん小さい値）が要る。区間が短いせいで声が出なかった区間がある見込み（区間の中のいちばん大きい値の列で見る）。`,
    '- 基準はアプリと同じ。/lab/・drill の記録では、5〜12分の基準にわざとの区間の秒が入る（アプリがそうするため）。',
    '- 疲れの接地の増えは数十分かけてゆっくり起きる。ここで作った崩れは 90 秒の段で、ゆっくりした増えは試していない（5〜12分の基準に入った増えは見つけられない）。', '')
  writeFileSync(OUT, L.join('\n') + '\n')
})
