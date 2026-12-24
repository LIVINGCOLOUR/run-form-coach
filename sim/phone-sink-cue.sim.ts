// 仮想実験：腰スマホで、腰落ち（腰を落として走る）を、ふつうのアプリの声にできるところまで来ているか
//   本人の記録の生の値を、アプリと同じ見る役に1秒ずつ通し（道具は sim/phone-sink-cue-lib.ts）、
//   腰の沈み込み・接地の割合・上下の加速度の山・上下動・見分けの値（WAIST_SIT の式）を、走り始めの自分からの変わりにして、
//   1. わざとの腰落ちの区間が、すぐ前後のふつうと分かれるか（猫背・弾むなどと取り違えないか）
//   2. ふつうの走りで、候補の決まり（線の外に 5 秒続いたら言う）が何回外れた声を出すか
//   3. わざとの腰落ちの区間で、同じ決まりが声を出すか（遅れ）
//   4. みんなに同じ線でよいか、人ごとの線しかないか（ただし本人1人の記録しかない）
//   を数える。src/ は変えない。声にするかを決めるのは本人。
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-sink-cue.sim.ts（結果は sim/result-phone-sink-cue.md。手で直さない）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。結果の置き場所は SIM_OUT。記録はリポジトリに入れない（結果には数のまとめだけ）
import { it } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { WaistSit } from '../src/modes/sensor/waistSit'
import { CUE } from '../src/core/params'
import { FREE, SPEED } from '../src/modes/phone/params'
import { LAB_SETTLE } from '../src/modes/phone/labValues'
import { RUNS } from './phone-cadence-speed-lib'
import { findJump } from '../scripts/treadmill/replay'
import {
  MEASURES, M_NAME, RUN_BASE, SUSTAIN, auc, baseOf, judgeable, loadPhone, median, quantile, runBase, runMin, sdOf, secondsOf, valueOf, valuesOf, voices,
  type Measure, type Rec, type Sec1,
} from './phone-sink-cue-lib'
import type { LabBase } from '../src/modes/phone/labValues'
import { isSensorRun, readLog } from './phone-contact-cue-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-sink-cue.md'
const LAG = WAIST_SIT.window // 区間が終わってからも、窓に崩しの歩が残る秒
const LAG_SETTLE_MS = LAB_SETTLE * 1000
const LINES: Record<Measure, number[]> = { idx: [2, 3, 4, 5], duty: [5, 8, 12], peakDown: [5, 9, 15], sinkUp: [10, 20, 30], sinkDown: [10, 20, 30], bounceDown: [10, 20, 30] }
const UNIT: Record<Measure, string> = { idx: '', duty: '%', peakDown: '%', sinkUp: '%', sinkDown: '%', bounceDown: '%' }
// 答えつきの記録（崩しの区間の時刻は Mac の drill の記録。スマホの時計とのずれは 0 とみる。11-09 はジャンプで確かめる）
const LABELLED = [
  { drill: 'drill-20261109-2046.json', phone: 'rfc-phone-20261109-2046_', note: '腰の iPhone（腰スマホのモード）・トレッドミル 9km/h。腰を落とす 15 秒 ×2' },
  { drill: 'drill-20261019-1514.json', phone: 'rfc-phone-20261019-1525_', note: '腰の Huawei（Android）・トレッドミル 8km/h。腰を落とす 26 秒 ×1。スマホの記録は最初のふつうの終わりから始まる' },
]

const PLAN = `## 先に決めたこと（数える前に書いた）

数える前に分かっていたこと（この実験の答えではなく、前から文書にあったこと）：
- \`WAIST_SIT\` の数字（線 3、接地の割合 +8%・山 −9%、決めたばらつき、窓 6 秒）は、ここで使う答えつきの記録（11-09 の腰落ち2回、10-19 の1回）と 11-09 のふつうの走りから置いた（\`src/modes/sensor/params.ts\`）。**見分けの値がこの3区間で当たっても、別の証拠にならない（循環）**。
- 11-09 の腰の沈み込みは、腰落ちで 4.3cm、ふつう 4.5cm で分かれなかったと \`docs/phone-spec.md\` にある（沈み込みの向きは、Runmetrix の考え〔深く沈む＝増える〕と逆の見込み）。沈み込みの線はどの記録からも置いていない。
- 2026-12-02 19:33・19:35 の腰スマホの記録（/lab/ の印つき、腰を少し・中・深く）は、記録の device.sim があり、シミュレータの模擬の走り（\`notes.local/todo.md\`：誤って Blob に送られた確かめの記録）。**本物の走りではないので使わない**。腰を少し・中・深くの本物の記録は、まだ1本もない。

決まり（候補）：
- 項目（どれも腰落ちの向きが正）：${MEASURES.map((m) => M_NAME[m]).join('・')}。見分けの値は WAIST_SIT と同じ式・同じばらつきの決め方（\`labValues.ts\` の labBaseOf）。
- 基準：ふつうの走りは、走った時間 ${RUN_BASE.from}〜${RUN_BASE.to} 秒の真ん中（外は、その間の GPS の速さの真ん中も）。答えつきの記録は、最初のふつうの始めの 60 秒を除いた秒（10-19 は最初のふつうが記録にないので、腰落ちより前の戻しの秒）。
- 判定する秒：走っている・基準ができたあと・外は基準の速さの ±${SPEED.band * 100}% の中（トレッドミルとセンサーランの記録は速さで止めない）。止まったあと ${FREE.afterStop} 秒、判定しなかった秒のあと ${FREE.after} 秒は判定しない（/lab/ の自由走と同じ）。
- 声：1秒ごとの値が線の外に **${SUSTAIN} 秒続いたら**1回（ピッチの声と同じ）。同じ項目は ${CUE.cooldown} 秒あける。
- 線：${MEASURES.map((m) => `${M_NAME[m]} ${LINES[m].join('・')}`).join('、')}。

合格（その項目と線が、全部を満たしたとき）：
1. **外れた声**：ふつうの走り（外の走りすべて、答えつきの記録の最後の長いふつう）を合わせて、判定した 60 分あたり 1 回以下、かつ、どの1本でも 2 回以上出ない。
2. **当たり**：本物の腰落ち 3 区間のうち 2 つ以上で、区間の始まりから終わり ＋${LAG} 秒（窓に崩しの歩が残る秒）までに声が出る。
3. **取り違え**：ほかの崩し（猫背・胸を開く・頭・弾む ほか）と戻しの区間（始まり〜終わり ＋${LAG} 秒）で声が 0。
4. **走りによらない**：1 と 2 が、iPhone（11-09）と Huawei（10-19）の両方で成り立つ（11-09 は 2 回のうち 1 回以上、10-19 は 1 回）。
- 合格しても「声にしてよい」とは言わない（区間が3つだけ・本人1人・見分けの値は循環）。言えるのは、いまの材料で落ちたか、落ちなかったか。
- 人ごとの線（4）：/lab/ の自由走と同じ作り方（ふつうの 95% の分位と、腰落ちの真ん中の間の真ん中）で、1本の記録で作った線を、**別の記録**で確かめる（同じ記録で作って確かめた数は、循環として分けて書く）。

あとから足したこと（2026-12-10、本人の決め）：センサーランの記録は、腰スマホのモードとは別のものとして、ふつうの走りから外した（外した記録は「0. 使った記録」）。先に決めた合格の線は変えていない。`

const f = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '—')
const sg = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}` : '—')
const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null && Number.isFinite(x))

interface Sect { key: string; kind: string; start: number; end: number }
interface Run { name: string; label: string; rec: Rec; secs: Sec1[]; base: LabBase; from: number; speedRef: number | null; ok: boolean[]; normal: boolean[]; sects: Sect[]; labelled: boolean }

// ---- 記録を読む ----
function drillSects(file: string): { sects: Sect[]; jumpAt: number | null } {
  const J = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
  return { sects: (J.sections as { key: string; kind: string; start: number; end: number }[]).map((s) => ({ key: s.key, kind: s.kind, start: s.start, end: s.end > s.start ? s.end : Infinity })), jumpAt: J.jumpAt ?? null }
}
const inT = (s: Sec1, a: number, b: number) => s.T >= a && s.T < b

function labelledRun(x: (typeof LABELLED)[number], L: string[]): Run | null {
  const file = readdirSync(RUNS).find((f) => f.startsWith(x.phone))
  if (!file || !existsSync(join(RUNS, x.drill))) {
    L.push(`- ${x.phone}：記録がない`)
    return null
  }
  const rec = loadPhone(file)
  const d = drillSects(x.drill)
  let sects = d.sects
  const secs = secondsOf(rec, false)
  // 時計のずれ：ジャンプが「はい」から 1 秒より遅れて見つかったら、（ずれ − 0.5）秒をスマホの時計のずれとして区間をずらす（採点の --phone-offset と同じ考え）
  let jump = '—'
  if (d.jumpAt) {
    const j = findJump({ log: JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log }, d.jumpAt)
    const lag = j ? (j.T - d.jumpAt) / 1000 : NaN
    const off = lag > 1 ? lag - 0.5 : 0
    sects = sects.map((s) => ({ ...s, start: s.start + off * 1000, end: s.end + off * 1000 }))
    jump = j ? `${f(lag, 2)} 秒（目立ち ${f(j.strength)}）${off ? `→ 区間を ${f(off, 2)} 秒ずらした` : ''}` : '見つからない'
  }
  const n1 = sects.find((s) => s.key === 'normal1')!
  const n2 = sects.find((s) => s.key === 'normal2')!
  let baseSecs = secs.filter((s) => inT(s, n1.start + 60_000, n1.end))
  let how = '最初のふつう（始めの60秒を除く）'
  let from = Math.max(...baseSecs.map((s) => s.t))
  if (baseSecs.filter((s) => s.cad !== null).length < 60) {
    // 10-19：スマホの記録が最初のふつうの終わりから始まり、崩しのあいだの戻しは走りと見なされない秒が多い（区間の替わり目にスマホを触った見込み。未確認）。
    // 基準は、あとの長いふつうの始め 60〜240 秒から作る（走ったときのアプリにはできない、あとから作った基準）
    baseSecs = secs.filter((s) => inT(s, n2.start + RUN_BASE.from * 1000, n2.start + RUN_BASE.to * 1000))
    how = '**あと**の長いふつうの 60〜240 秒（あとから作った基準）'
    from = rec.ms[0].t
  }
  const base = baseOf(baseSecs, how)!
  // 答えつきの記録はトレッドミル（ベルトは一定）なので、止まったあとの待ちを入れない。外れた声は、基準を作った秒より後だけ数える
  const ok = judgeable(secs, from, null, false)
  const baseEnd = Math.max(...baseSecs.map((s) => s.t))
  const normal = secs.map((s) => s.T >= n2.start && s.t > baseEnd)
  const judgedMin = ok.filter((v, i) => v && normal[i]).length / 60
  L.push(`| ${rec.name} | ${x.note} | ${how} ${base.n} 秒 | ${f(judgedMin)} 分 | ${jump} |`)
  return { name: rec.name, label: `${rec.name}（答えつき）`, rec, secs, base, from, speedRef: null, ok, normal, sects, labelled: true }
}

function normalRun(rec: Rec, gps: boolean, L: string[]): Run | null {
  const secs = secondsOf(rec, gps)
  const rb = runBase(secs)
  const runMinTot = secs.filter((s) => s.cad !== null).length / 60
  if (!rb) {
    L.push(`| ${rec.name} | ${rec.device.slice(0, 30)} | 使わない：走った時間 ${f(runMinTot)} 分で、基準（${RUN_BASE.to} 秒）ができない | — | — |`)
    return null
  }
  const speedRef = gps ? rb.speed : null
  const ok = judgeable(secs, rb.end, speedRef)
  const judgedMin = ok.filter(Boolean).length / 60
  L.push(`| ${rec.name} | 外・${rec.device.includes('Bluefy') ? 'Bluefy' : 'iPhone アプリ'} | 走った ${f(runMinTot)} 分、基準の速さ ${speedRef === null ? '—' : `${f(speedRef * 3.6)} km/h`} | ${f(judgedMin)} 分 | — |`)
  return { name: rec.name, label: rec.name, rec, secs, base: rb.base, from: rb.end, speedRef, ok, normal: secs.map(() => true), sects: [], labelled: false }
}

// 記録の1秒ごとの値（アプリが走ったとき）と、通し直した値の確かめ
function checkLogged(r: Run): string {
  const lg = r.rec.logged
  if (!lg.length) return `${r.name}：記録の1秒ごとの値がない`
  const byT = new Map(r.secs.map((s) => [Math.round(s.t), s]))
  const pairs = (a: string, b: (s: Sec1) => number | null) => {
    const d: number[] = []
    for (const x of lg) {
      const s = byT.get(Math.round(x.t as number))
      const v = x[a]
      const w = s ? b(s) : null
      if (typeof v === 'number' && w !== null) d.push(Math.abs(v / w - 1))
    }
    return d.length ? `${a} ${d.length} 秒・差の真ん中 ${f(median(d) * 100, 2)}%・90% ${f(quantile(d, 0.9) * 100, 1)}%` : null
  }
  const out = [pairs('cadence', (s) => s.cad), pairs('sinkCm', (s) => s.sink), pairs('bounceCm', (s) => s.bounce)]
  return `${r.name}：${out.filter(Boolean).join('／') || '比べられる列がない'}`
}

// ---- 1. 区間ごとの分かれ方 ----
function sepTable(runs: Run[], L: string[]) {
  L.push('| 記録 | 区間 | 秒（崩し／前後のふつう） | ' + MEASURES.map((m) => M_NAME[m]).join(' | ') + ' |', '|---|---|---|' + MEASURES.map(() => '---|').join(''))
  for (const r of runs.filter((x) => x.labelled)) {
    const drills = r.sects.filter((s) => s.kind === 'drill')
    for (const d of drills) {
      const i = r.sects.indexOf(d)
      const prev = r.sects[i - 1]
      const next = r.sects[i + 1]
      const nearOf = (xs: (Sect | undefined)[]) => xs.filter((x): x is Sect => !!x && (x.kind === 'gap' || x.kind === 'normal')).flatMap((x) => {
        const a = x.key === 'normal1' ? Math.max(x.start, x.end - 60_000) : x.start + LAB_SETTLE * 1000
        const b = Math.min(x.end, x.key === 'normal2' ? x.start + 60_000 : x.end)
        return r.secs.filter((s) => inT(s, a, b) && s.cad !== null)
      })
      let near = nearOf([prev, next])
      // 前後の戻しに走りの秒がほとんどない（10-19）ときは、あとの長いふつうの始め 60 秒を足す
      if (near.length < 20) near = [...near, ...nearOf([r.sects.find((s) => s.key === 'normal2')])]
      const xs = r.secs.filter((s) => inT(s, d.start + LAB_SETTLE * 1000, d.end) && s.cad !== null)
      if (!xs.length) continue
      const cells = MEASURES.map((m) => {
        const a = nums(xs.map((s) => valueOf(m, s, r.base)))
        const b = nums(near.map((s) => valueOf(m, s, r.base)))
        if (!a.length || !b.length) return '—'
        const dd = (median(a) - median(b)) / sdOf(b)
        return `${sg(median(a) - median(b))}${UNIT[m]}・d ${sg(dd)}・AUC ${f(auc(a, b), 2)}`
      })
      L.push(`| ${r.name} | ${d.key === 'sit' ? '**腰を落とす**' : d.key} | ${xs.length}／${near.length} | ${cells.join(' | ')} |`)
    }
  }
}

// ---- 2・3. 声 ----
interface Cnt { voices: number; judgedMin: number }
function falseOn(r: Run, m: Measure, line: number): Cnt {
  const vals = valuesOf(r.secs, r.ok, m, r.base).map((v, i) => (r.normal[i] ? v : null))
  return { voices: voices(vals, line, SUSTAIN, r.secs).length, judgedMin: nums(vals).length / 60 }
}
// 区間（始まり〜終わり ＋LAG）で出た声。声は走り全体で数えるので、前の声から CUE.cooldown 秒の間は出ない（アプリと同じ）
function hitsOn(r: Run, m: Measure, line: number, base = r.base): { sect: Sect; delay: number | null }[] {
  const vals = valuesOf(r.secs, r.ok, m, base)
  const vs = voices(vals, line, SUSTAIN, r.secs)
  // 崩しは始まり〜終わり ＋LAG、戻しは始まり ＋LAG〜終わり（前の崩しの窓の残りは崩しの声として数える）
  return r.sects.filter((s) => s.kind === 'drill' || s.kind === 'gap').map((s) => {
    const [a, b] = s.kind === 'gap' ? [s.start + LAG * 1000, s.end] : [s.start, s.end + LAG * 1000]
    const v = vs.find((i) => r.secs[i].T >= a && r.secs[i].T < b)
    return { sect: s, delay: v === undefined ? null : (r.secs[v].T - s.start) / 1000 }
  })
}

// ---- 線によらない見方：ふつうの天井（続けて5秒の小さいほうの値の最大）と、腰落ちの区間の山 ----
function ceil(r: Run, m: Measure, base = r.base): number {
  const rm = runMin(valuesOf(r.secs, r.ok, m, base)).map((v, i) => (r.normal[i] ? v : null))
  return Math.max(...nums(rm), -Infinity)
}
function peakIn(r: Run, m: Measure, s: Sect): number {
  const rm = runMin(valuesOf(r.secs, r.ok, m, r.base))
  return Math.max(...nums(rm.filter((_, i) => r.secs[i].T >= s.start && r.secs[i].T < s.end + LAG * 1000)), -Infinity)
}
const sitPeaks = (r: Run, m: Measure): number[] => r.sects.filter((s) => s.key === 'sit').map((s) => peakIn(r, m, s))

// 人ごとの線（free.ts の build と同じ考え）：その走りのふつう（最初のふつう・戻し・最後のふつう）の 95% の分位と、腰落ちの秒の真ん中の間の真ん中
function personLine(r: Run, m: Measure): { line: number; hi: number; crit: number; nCrit: number } | null {
  const pick = (kinds: (s: Sect) => boolean, skip: number) => r.sects.filter(kinds).flatMap((x) => r.secs.filter((s) => inT(s, x.start + skip * 1000, x.end) && s.cad !== null))
  const nv = nums(pick((s) => s.kind === 'gap' || s.kind === 'normal', LAB_SETTLE).map((s) => valueOf(m, s, r.base)))
  const cv = nums(pick((s) => s.key === 'sit', LAB_SETTLE).map((s) => valueOf(m, s, r.base)))
  if (!nv.length || !cv.length) return null
  const hi = quantile(nv, FREE.normalQ)
  const crit = median(cv)
  return crit > hi ? { line: (hi + crit) / 2, hi, crit, nCrit: cv.length } : null
}

// いまの WaistSit をそのまま声にしたら（胸なし・外は GPS の速さ km/h）：waist:sit の回数
function waistSitReplay(r: Run): number {
  let n = 0
  const ws = new WaistSit((_, text) => {
    if (text.startsWith('waist:sit ')) n++
  })
  r.secs.forEach((s, i) => {
    if (!r.normal[i]) return
    const g = s.cad !== null && s.duty !== null && s.peakG !== null ? { cad: s.cad, bounceCm: s.bounce ?? 0, contactMs: s.contact ?? 0, duty: s.duty, peakG: s.peakG } : null
    ws.second(s.t, g, s.cad !== null, false, s.v === null ? null : s.v * 3.6)
  })
  return n
}

it('腰スマホの腰落ちを声にできるか', () => {
  if (!existsSync(RUNS)) {
    console.log(`記録の置き場所 ${RUNS} がないので飛ばした`)
    return
  }
  const L: string[] = ['# 腰スマホで、腰落ちをふつうのアプリの声にできるか（仮想実験 sim/phone-sink-cue.sim.ts）', '', '本人の記録の生の値を、アプリと同じ見る役に1秒ずつ通して数えた（src/ は変えていない）。記録はリポジトリに入れず、数のまとめだけを書く。', '', PLAN, '', '## 0. 使った記録', '', '| 記録 | 中身 | 基準 | 判定したふつうの走り | ジャンプのずれ（スマホ − Mac） |', '|---|---|---|---|---|']
  const runs: Run[] = []
  for (const x of LABELLED) {
    const r = labelledRun(x, L)
    if (r) runs.push(r)
  }
  const files = readdirSync(RUNS).sort()
  const used = new Set(LABELLED.map((x) => x.phone))
  const skipped: string[] = []
  for (const file of files.filter((f) => /^rfc-phone-.*\.json$/.test(f))) {
    if ([...used].some((p) => file.startsWith(p))) continue
    const J = JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log
    if (J.device?.sim) {
      skipped.push(`${file.slice(10, 23)}（シミュレータの模擬の走り）`)
      continue
    }
    if (J.where !== 'outdoor' || existsSync(join(RUNS, `drill-${file.slice(10, 23)}.json`))) {
      skipped.push(`${file.slice(10, 23)}（トレッドミルの短い試し・drill の記録あり）`)
      continue
    }
    const r = normalRun(loadPhone(file), true, L)
    if (r) runs.push(r)
  }
  // センサーランの記録（腰の iPhone の生の値 waistRaw があるもの）は、前はふつうの走りに入れていた。2026-12-10 の本人の決めで外す
  const sensorRuns = files.filter((f) => /^rfc-sensor-.*\.json$/.test(f)).filter((f) => {
    const Lg = readLog(f)
    return isSensorRun(Lg) && Lg.sensors?.waistRaw
  }).map((f) => f.slice(11, 24))
  L.push('', `- 使わなかった腰スマホの記録：${skipped.join('、')}。`)
  L.push(`- 使わなかったセンサーランの記録（腰の iPhone の値つき）：${sensorRuns.join('、') || 'なし'}。2026-12-10 の本人の決め：センサーランの記録は、腰スマホのモードとは別のものとして分ける（記録の phase:sensorRun の印で見分けた）。`)
  L.push('- 答えつきの記録は、崩しの区間の時刻を Mac の drill の記録から取り、スマホの時計とのずれは 0 とした。11-09 はジャンプの合図から跳んだのが見つかるまでの秒（ふつう 0.3〜0.8 秒）を上の表に出した。10-19 は、スマホの記録がジャンプのあとから始まるので確かめていない。')
  L.push('- 付け方の確認（腰以外・ずれた）とスマホの上向きの傾きでは止めていない（アプリより判定する秒が多い）。', '', '通し直した値と、アプリが走ったときに記録した1秒ごとの値の比べ（同じ見る役のはずなので、ほぼ同じなら読み込みが合っている）：', '')
  for (const r of runs) L.push(`- ${checkLogged(r)}`)

  L.push('', '## 1. わざとの崩しの区間は、すぐ前後のふつうと分かれるか', '', `区間の始めの ${LAB_SETTLE} 秒を除いた1秒の値と、すぐ前と後のふつう（戻し。始めの ${LAB_SETTLE} 秒を除く。最初のふつうは最後の60秒、最後のふつうは始めの60秒）の1秒の値を比べた。差は真ん中どうし（見分けの値はそのままの差、ほかは基準に対する % の差）。d は差 ÷ 前後のふつうのばらつき。AUC は崩しの秒がふつうの秒より大きい割合（0.5 で分かれない、1 で全部上、0 で全部下）。どれも腰落ちの向きが正。1秒の値は窓（4〜6秒）が重なるので、秒の数は独立した数ではない。`, '')
  sepTable(runs, L)

  const normals = runs.filter((r) => r.normal.some(Boolean))
  L.push('', `## 2. ふつうの走りでの外れた声（${SUSTAIN} 秒続いたら1回）`, '', '回数（判定した分）。答えつきの記録は最後の長いふつうだけを数える。', '')
  L.push('| 項目 | 線 | ' + normals.map((r) => r.label).join(' | ') + ' | 合わせて（10分あたり・60分あたり） |', '|---|---|' + normals.map(() => '---|').join('') + '---|')
  const pass: Record<string, { p1: boolean; p2: boolean; p3: boolean; p4: boolean; per60: number; hits: string }> = {}
  for (const m of MEASURES) for (const line of LINES[m]) {
    const cs = normals.map((r) => falseOn(r, m, line))
    const tot = cs.reduce((a, c) => a + c.voices, 0)
    const min = cs.reduce((a, c) => a + c.judgedMin, 0)
    const per60 = (tot / min) * 60
    L.push(`| ${M_NAME[m]} | ${line}${UNIT[m]} | ${cs.map((c) => `${c.voices}（${f(c.judgedMin, 0)}分）`).join(' | ')} | ${tot}（${f(per60 / 6, 2)}・${f(per60, 2)}） |`)
    pass[`${m}|${line}`] = { p1: per60 <= 1 && cs.every((c) => c.voices < 2), p2: false, p3: false, p4: false, per60, hits: '' }
  }

  L.push('', `## 3. わざとの腰落ちの区間での声と、ほかの崩しでの声`, '', `声が出たか（区間の始まり〜終わり ＋${LAG} 秒）。数字は始まりからの秒。ほかの崩し・戻しは、声が出た区間の数／区間の数。`, '')
  const lab = runs.filter((r) => r.labelled)
  L.push('| 項目 | 線 | ' + lab.map((r) => `${r.name} 腰を落とす`).join(' | ') + ' | ほかの崩し | 戻し | 合格（1・2・3・4） |', '|---|---|' + lab.map(() => '---|').join('') + '---|---|---|')
  for (const m of MEASURES) for (const line of LINES[m]) {
    const hs = lab.map((r) => hitsOn(r, m, line))
    const sitCells = hs.map((h) => h.filter((x) => x.sect.key === 'sit').map((x) => (x.delay === null ? '×' : `${f(x.delay, 0)}秒`)).join('・'))
    const sitHits = hs.map((h) => h.filter((x) => x.sect.key === 'sit' && x.delay !== null).length)
    const other = hs.flat().filter((x) => x.sect.kind === 'drill' && x.sect.key !== 'sit')
    const gaps = hs.flat().filter((x) => x.sect.kind === 'gap')
    const p = pass[`${m}|${line}`]
    p.p2 = sitHits.reduce((a, b) => a + b, 0) >= 2
    p.p3 = other.every((x) => x.delay === null) && gaps.every((x) => x.delay === null)
    p.p4 = sitHits.every((n) => n >= 1) && normals.every((r) => falseOn(r, m, line).voices < 2)
    const otherHit = other.filter((x) => x.delay !== null)
    L.push(`| ${M_NAME[m]} | ${line}${UNIT[m]} | ${sitCells.join(' | ')} | ${otherHit.length}／${other.length}${otherHit.length ? `（${otherHit.map((x) => x.sect.key).join('・')}）` : ''} | ${gaps.filter((x) => x.delay !== null).length}／${gaps.length} | ${[p.p1, p.p2, p.p3, p.p4].map((b) => (b ? '○' : '×')).join('')} |`)
  }

  L.push('', '## 4. 線によらない見方：ふつうの天井と、腰落ちの山', '', `ふつうの天井：その走りのふつうの判定した秒で、続けて ${SUSTAIN} 秒の値の小さいほう（その ${SUSTAIN} 秒ずっと越えていた値）のいちばん大きい値。線をこれより上に置けば、その走りの外れた声は 0。腰落ちの山：腰落ちの区間（〜終わり ＋${LAG} 秒）での同じ値のいちばん大きい値。線をこれより下に置けば当たる。**腰落ちの山が、どのふつうの天井よりも上なら、みんなに同じ線（この本人の中では）を置ける余地がある。**`, '')
  L.push('| 項目 | ' + normals.map((r) => `${r.label} 天井`).join(' | ') + ' | ' + lab.map((r) => `${r.name} 腰落ちの山`).join(' | ') + ' |', '|---|' + normals.map(() => '---|').join('') + lab.map(() => '---|').join(''))
  const room: string[] = []
  for (const m of MEASURES) {
    const cs = normals.map((r) => ceil(r, m))
    const ps = lab.map((r) => sitPeaks(r, m))
    L.push(`| ${M_NAME[m]} | ${cs.map((c) => f(c, m === 'idx' ? 2 : 1)).join(' | ')} | ${ps.map((p) => p.map((x) => f(x, m === 'idx' ? 2 : 1)).join('・')).join(' | ')} |`)
    const top = Math.max(...cs)
    const above = ps.flat().filter((x) => x > top).length
    room.push(`${M_NAME[m]}：ふつうの天井のいちばん上 ${f(top, 2)}、それを越えた腰落ち ${above}／${ps.flat().length}`)
  }
  L.push('', ...room.map((x) => `- ${x}`))
  L.push('', `崩しの区間ごとの山（同じ見方。取り違えを、線によらず見る。—は判定できた ${SUSTAIN} 秒の続きがない）：`, '')
  L.push('| 記録 | 区間 | ' + MEASURES.map((m) => M_NAME[m]).join(' | ') + ' |', '|---|---|' + MEASURES.map(() => '---|').join(''))
  for (const r of lab) for (const s of r.sects.filter((x) => x.kind === 'drill')) L.push(`| ${r.name} | ${s.key === 'sit' ? '**腰を落とす**' : s.key} | ${MEASURES.map((m) => f(peakIn(r, m, s), m === 'idx' ? 2 : 1)).join(' | ')} |`)

  L.push('', '### 人ごとの線（/lab/ の自由走と同じ作り方）を、別の記録で確かめる', '', `線＝その記録のふつう（戻し・最初と最後のふつう）の ${FREE.normalQ * 100}% の分位と、腰落ちの秒の真ん中の間の真ん中。同じ記録の腰落ちで作って同じ記録で当てた数は循環なので「同じ記録」と書いた。外れた声は、作った記録以外のふつうの走りすべて。`, '')
  L.push('| 項目 | 作った記録 | 線（ふつうの上の端・腰落ちの真ん中、腰落ちの秒） | 同じ記録の腰落ち（循環） | 別の記録の腰落ち | 別の記録のふつうの外れた声（60分あたり） |', '|---|---|---|---|---|---|')
  for (const m of MEASURES) for (const r of lab) {
    const pl = personLine(r, m)
    if (!pl) {
      L.push(`| ${M_NAME[m]} | ${r.name} | 作れない（腰落ちがふつうの上の端より上にない） | — | — | — |`)
      continue
    }
    const same = hitsOn(r, m, pl.line).filter((x) => x.sect.key === 'sit').map((x) => (x.delay === null ? '×' : `${f(x.delay, 0)}秒`)).join('・')
    const others = lab.filter((o) => o !== r)
    const cross = others.map((o) => hitsOn(o, m, pl.line).filter((x) => x.sect.key === 'sit').map((x) => (x.delay === null ? '×' : `${f(x.delay, 0)}秒`)).join('・')).join('／')
    const fo = normals.filter((o) => o !== r).map((o) => falseOn(o, m, pl.line))
    const tot = fo.reduce((a, c) => a + c.voices, 0)
    const mins = fo.reduce((a, c) => a + c.judgedMin, 0)
    L.push(`| ${M_NAME[m]} | ${r.name} | ${f(pl.line, 2)}（${f(pl.hi, 2)}・${f(pl.crit, 2)}、${pl.nCrit} 秒） | ${same} | ${cross} | ${tot}（${f((tot / mins) * 60, 2)}。${fo.map((c) => c.voices).join('・')}） |`)
  }

  L.push('', '## 5. いまの WAIST_SIT（センサーランの腰落ち）を、そのまま声にしたら', '', '`WaistSit` をそのまま（基準は走って2分から1分・6〜10分で置き換え、決まりを満たした走りが10秒〔続けて5秒〕で1回）、胸なし・外は GPS の速さで通した waist:sit の回数（ふつうの走りだけ。答えつきの記録は最後の長いふつうより前も走りとして通すが、数えるのは最後の長いふつうの間）。', '')
  L.push('| 記録 | waist:sit | 判定した分（上の項目の見分けの値と同じ秒） |', '|---|---|---|')
  for (const r of normals) L.push(`| ${r.label} | ${waistSitReplay(r)} | ${f(falseOn(r, 'idx', 3).judgedMin, 0)} |`)

  L.push('', '## 6. 合格した項目と線', '')
  const ok = Object.entries(pass).filter(([, p]) => p.p1 && p.p2 && p.p3 && p.p4)
  // 合格した線について：ほかの崩しの区間の1秒の値の真ん中（始めの8秒を除く）が、もう線を越えていないか（区間が短くて声が間に合わなかっただけか）
  const medIn = (r: Run, m: Measure, s: Sect) => median(nums(r.secs.filter((x) => inT(x, s.start + LAG_SETTLE_MS, s.end)).map((x) => valueOf(m, x, r.base))))
  for (const [k, p] of ok) {
    const m = k.split('|')[0] as Measure
    const line = Number(k.split('|')[1])
    const over = lab.flatMap((r) => r.sects.filter((s) => s.kind === 'drill' && s.key !== 'sit').map((s) => ({ r, s, v: medIn(r, m, s) }))).filter((x) => x.v > line)
    L.push(`- ${M_NAME[m]} ${line}${UNIT[m]}：1〜4 を満たした（外れた声 60分あたり ${f(p.per60, 2)}）。ただし、ほかの崩しで1秒の値の真ん中がもう線を越えていた区間：${over.length ? over.map((x) => `${x.r.name} ${x.s.key}（${f(x.v)}${UNIT[m]}）`).join('、') : 'なし'}（崩しの区間が 15〜26 秒と短く、${SUSTAIN} 秒続く前に区間が終わっただけかもしれない）`)
  }
  if (!ok.length) L.push('- どの項目・線も、1〜4 を全部は満たさなかった。')
  L.push('', '## 7. この実験で言えないこと', '',
    '- 本物の腰落ちは3区間（11-09 の 15 秒 ×2・10-19 の 26 秒 ×1）だけ。どれもトレッドミル。外の腰落ち、腰を少し・中・深くの段は1つもない（12-02 の /lab/ の記録はシミュレータ）。',
    '- 見分けの値と接地の割合・山の線の目安（WAIST_SIT）は、この3区間から置いた。ここで並べた線（接地の割合 +5・8・12% など）も、その数を読んだあとで決めたので、当たりの数は別の証拠にならない（循環）。',
    '- 10-19 は、基準をあとの長いふつうから作った（走ったときのアプリにはできない）。区間の替わり目で走りと見なされない秒が多い（わけは確かめていない）。',
    '- 崩しの区間が短く（15〜26 秒）、窓（6 秒）と続ける秒（5 秒）を引くと、声が出られるのは区間の終わりの数秒だけ。ほかの崩しで声が出なかったのは、そのためかもしれない。',
    `- ふつうの走りは、外 ${normals.filter((r) => !r.labelled).length} 本（${normals.filter((r) => !r.labelled).map((r) => r.name).join('・')}）とトレッドミル ${lab.length} 本の長いふつうで、判定した時間は合わせて ${f(normals.reduce((a, r) => a + falseOn(r, 'idx', 3).judgedMin, 0), 0)} 分。本人1人だけ。ほかの人で天井がどれだけ違うかは分からない。センサーランの記録は入れていない（2026-12-10 本人の決め）。`,
    '- 付け方の確認（腰以外・ずれた）とスマホの上向きの傾きで止める秒を入れていない（アプリより判定する秒が多い）。外でわざと腰を落とすと遅くなり、速さの止め（±10%）で判定されない秒が出るはずだが、外の腰落ちの記録がないので数えていない。')
  writeFileSync(OUT, L.join('\n') + '\n')
  console.log(`書いた：${OUT}`)
})
