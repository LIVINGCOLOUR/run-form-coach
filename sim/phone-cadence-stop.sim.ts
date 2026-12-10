// 仮想実験：腰スマホのピッチの声が、止まる直前（信号待ちなど）に出ないようにできるか（本人の案：ピッチが落ちて、速さは落ちていないときだけ言う）
//   前の実験（sim/result-phone-cadence-speed.md）で、外の走りでピッチの 6 秒の平均が線を越えたのは、どれも止まる 1〜2 秒前だった。
//   GPS のならした速さは遅れて下がるので、いまの速さの止め（±10%）では防げない。
//   ここでは、声の決め方だけを変えて比べる（判定の値はいまのまま）：(a) いま、(d) 線の外に N 秒続いたら（しくみの sustain）、
//   (e) (d) ＋ 言う秒の GPS の速さの確かめ、(f) (e) ＋ 言う秒に直近 2.6 秒でも走っているかの確かめ。どれも、いまより後の秒は見ない。
//   本人の記録を、アプリと同じ見る役と声のしくみに通す（道具は sim/phone-cadence-stop-lib.ts、sim/phone-cadence-speed-lib.ts）。src/ は変えない。
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-cadence-stop.sim.ts（結果は sim/result-phone-cadence-stop.md。手で直さない）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。結果の置き場所は SIM_OUT。記録はリポジトリに入れない（結果には数のまとめだけ）
import { it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PHRASES } from '../src/core/phrases'
import { PHONE_LIMITS, SPEED } from '../src/modes/phone/params'
import { RUNS, loadRun, mean, quantile, type Run } from './phone-cadence-speed-lib'
import { SHORT_WIN, eligible, findStops, passCheck, peaks, replayStop, replayStopApp, type Inject, type Stop, type StopRule, type StopSec } from './phone-cadence-stop-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-cadence-stop.md'
const NS = [2, 3, 4, 5, 6, 8] // 待つ秒数（5・6・8 は本人の希望で足した）
const X = 0.05 // 言う秒の速さの確かめ：基準の速さ・N 秒前の速さから、これより下がっていたら言わない
const PRE = 10 // 止まる前のこの秒数（記録の時刻）に入った山・声を「止まる直前」と数える
const GAP = 5 // 走っている秒がこれ（記録の時刻、秒）より途切れたら「止まった」
const MIN_LIVE = 60 // 基準ができたあと走った秒がこれより少ない記録は使わない
const SAME = 0.03 // 本人の問い：速さが基準からこの割合の中なら「同じ」
const INJ = { every: 120, len: 60, after: 6 }
const LINE = PHONE_LIMITS.cadence.cue
const DROPS: { key: string; cad: number; speed: number; pass: 'hit' | 'miss' | 'info' }[] = [
  { key: '−4%（線の内側）', cad: 0.96, speed: 1, pass: 'miss' },
  { key: '−6%', cad: 0.94, speed: 1, pass: 'hit' },
  { key: '−8%', cad: 0.92, speed: 1, pass: 'hit' },
  { key: '−6%・速さ −5%', cad: 0.94, speed: 0.95, pass: 'hit' },
  { key: '−8%・速さ −5%', cad: 0.92, speed: 0.95, pass: 'hit' },
]
const RULES_GPS: StopRule[] = [{ key: '(a)', sustain: 0, speedX: null, short: false }, ...NS.flatMap((n) => [
  { key: `(d${n})`, sustain: n, speedX: null, short: false },
  { key: `(e${n})`, sustain: n, speedX: X, short: false },
  { key: `(f${n})`, sustain: n, speedX: X, short: true },
])]
// トレッドミル（GPS なし）では速さを確かめられないので、(f) は歩の確かめだけ
const RULES_TM: StopRule[] = [{ key: '(a)', sustain: 0, speedX: null, short: false }, ...NS.flatMap((n) => [
  { key: `(d${n})`, sustain: n, speedX: null, short: false },
  { key: `(f${n})`, sustain: n, speedX: null, short: true },
])]
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—')
const pct = (a: number, b: number) => (b ? `${a}/${b}（${((100 * a) / b).toFixed(0)}%）` : '—')
const sgn = (v: number, d = 1) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) : '—')

const PLAN = `## 先に決めたこと（決まりごとの比べを流す前に書いた）

結果を見る前に分かっていたこと：前の実験で、外の2本（11-26、12-03 18:09）で 6 秒の平均が線を越えた山は 3 つ、どれも 12-03 の止まる 1〜2 秒前（GPS の速さはまだ −5.4%、−0.4%、+0.9%）。アプリの声は 0。ほかの外の記録・トレッドミルの記録の止まるところは、まだ見ていない。

- 使う記録：腰スマホの記録すべてから、外（where が outdoor・同じ名前の drill の記録がない）で、アプリと同じに通して基準の速さができ、基準のあと走った秒が ${MIN_LIVE} 以上のもの（短くても使う）。止まるところを増やすため、トレッドミル（と drill のある記録）も、GPS なしで通して、止まる直前だけを見る別の材料にする（(e) は確かめられない。(f) は歩の確かめだけ）。センサーランの記録も、腰の生の値と GPS の速さがあるか見る。
- 止まった：基準のあと、走っている秒（ピッチが出た秒）が記録の時刻で ${GAP} 秒以上途切れたところ（走りの終わりも数える）。止まる直前：止まる前の ${PRE} 秒に始まった山・声。
- 判定の値（いまの ±${SPEED.band * 100}% の速さの止め、SPEED.hold ${SPEED.hold} 秒）はどの決まりも同じ。変えるのは言うかだけ。いまより後の秒は見ない。
- 決まり：(a) いま（sustain 0）。(dN) 1秒ごとの値が線の外に N 秒続いたら（しくみの sustain。N = 2・3・4）。(eN) (dN) ＋ 言う秒の GPS のならした速さが、基準の速さより ${X * 100}% 以上、N 秒前の速さより ${X * 100}% 以上下がっていない。(fN) (eN) ＋ 言う秒に、直近 ${SHORT_WIN} 秒だけで見ても走っている（いまのアプリにはない見分け。いまの「走っている」は 4 秒の窓で、判定した秒ならいつも満たすので、確かめにならない）。
- 山：しくみの静かに見守る時間・間・上限によらず、声の条件（6 秒の平均・N 秒続いた・言う秒の確かめ）がそろった秒。30 秒より離れたら別の山。声：しくみが実際に出したピッチの声。
- 作った崩れ：前の実験と同じ（基準ができて 60 秒後から ${INJ.every} 秒ごとに ${INJ.len} 秒、1秒ごとのピッチ・速さに掛ける。崩れごとに通し直す）。見つけた：始まり〜終わり +${INJ.after} 秒に山・声があった。遅れ：始まりから最初の山・声までの秒（中央値）。
- 合格（その決まりが、全部を満たしたとき。外の記録で見る）：
  1. 止まる直前の山・声が 0。トレッドミルの止まるところは別に並べ、0 でなければ「材料でひっくり返る」と書く。
  2. 止まる直前でない山・声が、合わせて (a) より多くない。走りごとに見て、1本でも増えたら書く。
  3. 作った崩れ（−6%・−8%・−6% と速さ −5%・−8% と速さ −5%）で、山・声が見つかった割合が、(a) より 5 ポイント以上下がらない。−4% で見つかった割合が、(a) より 5 ポイント以上増えない。
  4. 作った崩れ（同じ4つ）で、山の遅れの中央値の増えが N ＋ 1 秒以内。
- **本人の希望で足したこと（司令塔から、上の線を書いたあと・結果を見る前に）**：N = 5・6・8 も同じ線で比べる（本人は 5 秒以上待つほうがよい）。また、ふつうの走り（止まる直前・走り出し直後を除く）でピッチが線の外だった秒に、GPS のならした速さが基準より低い・同じ（±${SAME * 100}%）・高いかを数える（本人は「ピッチが落ちるときは、歩幅がのびて速さはむしろ上がっていることが多い」と見ている）。本人の記録の数からは、わけ（歩幅がのびたから、など）は言わない。`

interface R { name: string; tm: boolean; run: Run; secs: StopSec[]; byT: Map<number, StopSec>; stops: Stop[]; appCues: number }
const preOf = (r: R, t: number) => {
  const raw = r.byT.get(t)?.tRaw
  return raw !== undefined && r.stops.some((s) => raw >= s.tRaw - PRE && raw <= s.tRaw)
}

// ---- 0. 記録 ----
function collect(L: string[]): R[] {
  const out: R[] = []
  L.push('## 0. 使った記録', '', '| 記録 | 使う？ | 基準のあと走った秒 | 判定した秒 | 基準の速さ（m/s） | アプリの声／通し直し |', '|---|---|---|---|---|---|')
  for (const file of readdirSync(RUNS).filter((f) => /^rfc-phone-.*\.json$/.test(f)).sort()) {
    const stamp = file.slice(10, 23)
    const J = JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log
    const used = (J.gps ?? []).filter((x: (number | null)[]) => x[(J.gpsColumns as string[]).indexOf('used')]).length
    const tm = J.where !== 'outdoor' || existsSync(join(RUNS, `drill-${stamp}.json`))
    const run = loadRun(file)
    const app = replayStopApp(run, !tm)
    const live = app.secs.filter((s) => s.refCad !== null && s.cad !== null)
    const judged = live.filter((s) => s.values.cadence !== undefined).length
    const base = app.secs.find((s) => s.refSpeed !== null)?.refSpeed ?? null
    const appEv = run.events.filter((e) => e[1] === PHRASES.phoneCadence || e[1].startsWith('tone:on:cadence')).length
    let why: string | null = null
    // シミュレータの模擬の走り（device.sim。12-02 の /lab/ の確かめが誤って Blob に送られた）は本物ではないので使わない（2026-12-10 に見つけて外した）
    if (J.device?.sim != null) why = `シミュレータの模擬の走り（device.sim ${J.device.sim}）`
    else if (live.length < MIN_LIVE) why = `基準のあと走った秒 ${live.length}（記録の秒 ${app.secs.length}、使える GPS の点 ${used}）`
    else if (!tm && base === null) why = '基準の速さができない'
    const kind = tm ? (J.where !== 'outdoor' ? 'トレッドミル' : 'drill（トレッドミル。GPS は屋内）') : '外'
    L.push(`| ${stamp} | ${why ? `使わない：${kind}・${why}` : `使う：${kind}${tm ? '（止まる直前だけ）' : ''}`} | ${live.length} | ${judged} | ${tm ? '—' : f1(base ?? NaN)} | ${appEv}／${app.cues.length} |`)
    if (why) continue
    out.push({ name: stamp, tm, run, secs: app.secs, byT: new Map(app.secs.map((s) => [s.t, s])), stops: findStops(run, app.secs, GAP), appCues: app.cues.length })
  }
  // センサーランの記録：腰の生の値（waistRaw）と GPS の速さ（sec の gpsV）があるか
  const sens = readdirSync(RUNS).filter((f) => /^rfc-sensor-.*\.json$/.test(f)).sort().map((f) => {
    const S = (JSON.parse(readFileSync(join(RUNS, f), 'utf8')).log ?? {}).sensors ?? {}
    const c: string[] = S.secCols ?? []
    const sec: (number | null)[][] = S.sec ?? []
    return `${f.slice(11, 24)}（腰の生の値 ${(S.waistRaw ?? []).length} 行・GPS の速さがある秒 ${sec.filter((x) => x[c.indexOf('gpsV')] != null).length}/${sec.length}）`
  })
  L.push('', `- アプリの声の数は、記録の出来事（ピッチの言葉・メトロノーム）から。通し直しは、記録の生の値をアプリと同じ順でしくみに通したもの（GPS は記録に残ったならした速さ）。`,
    `- トレッドミルの古い記録では、アプリの声の数と通し直しの声の数が合わないものがある（判定の値は下の確かめのとおり同じ）。記録したときのアプリの声のしくみが、いまと違う見込み（確かめていない）。止まる直前の数には、通し直しのほうを使う。`,
    `- センサーランの記録は使わない。腰の生の値と GPS の速さの両方がないか、GPS の速さがほとんどの秒にない（GPS の点はならさずに1秒ごとの最後の値だけを残していて、ならした速さを作り直せない）：${sens.join('、')}。`, '')
  return out
}

// (a) を通した値が、アプリの判定の値と同じか
function selfCheck(r: R): string {
  const app = new Map(r.secs.filter((s) => s.values.cadence !== undefined).map((s) => [s.t, s.values.cadence!]))
  const mine = replayStop(r.secs, RULES_GPS[0], null, !r.tm).recs.filter((x) => x.value !== undefined)
  const same = mine.filter((x) => app.has(x.t))
  const d = Math.max(0, ...same.map((x) => Math.abs(app.get(x.t)! - x.value!)))
  return `${r.name}：アプリ ${app.size}・通し直し ${mine.length}・重なり ${same.length}・差の最大 ${d.toExponential(1)}`
}

// ---- 1. 止まったところ ----
function stopsTable(L: string[], rs: R[]) {
  L.push('## 1. 止まったところ', '', `基準のあと、走っている秒が ${GAP} 秒以上途切れたところ。「前に判定」は、止まる前の 10 秒にピッチを判定した秒があった（なければ、どの決まりでも声は出ない）。`, '',
    '| 記録 | 材料 | 止まった数 | 前に判定 | 中身（走った分・途切れた秒・その間の GPS のならした速さのいちばん小さい値 m/s・前に判定） |', '|---|---|---|---|---|')
  for (const r of rs) L.push(`| ${r.name} | ${r.tm ? 'トレッドミル' : '外'} | ${r.stops.length} | ${r.stops.filter((s) => s.judged).length} | ${r.stops.map((s) => `${f1(s.t / 60)}分・${Math.round(s.len)}秒・${r.tm ? '—' : f1(s.minV ?? NaN)}・${s.judged ? '○' : '×'}`).join('／') || '—'} |`)
  const g = rs.filter((r) => !r.tm).flatMap((r) => r.stops)
  const t = rs.filter((r) => r.tm).flatMap((r) => r.stops)
  L.push('', `- 合わせて：外 ${g.length}（前に判定 ${g.filter((s) => s.judged).length}）、トレッドミル ${t.length}（前に判定 ${t.filter((s) => s.judged).length}）。`, '')
}

// ---- 2. 本人の問い：ピッチが線の外の秒の速さ ----
function ownerSpeed(L: string[], rs: R[]) {
  L.push('## 2. ピッチが線の外だった秒の、GPS の速さ（本人の問い）', '', `外の記録。基準のあと走った秒のうち、止まる前 ${PRE} 秒・走り出し（止まったあと）${PRE} 秒・付け方で止めた後を除き、GPS のならした速さがある秒。ピッチの値は基準からの下がり（速さで止めた秒も、ここでは値を出す）。速さは基準の速さから：低い（−${SAME * 100}% より下）・同じ・高い（+${SAME * 100}% より上）。`, '',
    '| 記録 | 秒 | 数 | 低い | 同じ | 高い | 速さの中央値（基準から） |', '|---|---|---|---|---|---|---|')
  const row = (name: string, label: string, ds: number[]) => {
    const lo = ds.filter((d) => d < -SAME).length
    const hi = ds.filter((d) => d > SAME).length
    L.push(`| ${name} | ${label} | ${ds.length} | ${pct(lo, ds.length)} | ${pct(ds.length - lo - hi, ds.length)} | ${pct(hi, ds.length)} | ${sgn(quantile(ds, 0.5) * 100)}% |`)
  }
  const all = { a: [] as number[], s: [] as number[], w: [] as number[] }
  for (const r of rs.filter((x) => !x.tm)) {
    const after = (raw: number) => r.stops.some((s) => raw > s.tRaw + s.len && raw <= s.tRaw + s.len + PRE)
    const ok = r.secs.filter((s) => s.refCad !== null && s.cad !== null && s.v !== null && s.refSpeed !== null && !s.stop && !preOf(r, s.t) && !after(s.tRaw))
    const val = (s: StopSec) => ((s.refCad! - s.cad!) / s.refCad!) * 100
    const dv = (s: StopSec) => (s.v! - s.refSpeed!) / s.refSpeed!
    const okT = new Set(ok.map((s) => s.t))
    const win = ok.filter((s) => {
      const vs = ok.filter((x) => x.t > s.t - 6 && x.t <= s.t && okT.has(x.t)).map(val)
      return vs.length >= 4 && mean(vs) > LINE
    })
    const one = ok.filter((s) => val(s) > LINE)
    row(r.name, 'すべての秒', ok.map(dv))
    row(r.name, '1秒のピッチが線の外', one.map(dv))
    row(r.name, '6 秒の平均が線の外', win.map(dv))
    all.a.push(...ok.map(dv))
    all.s.push(...one.map(dv))
    all.w.push(...win.map(dv))
  }
  row('合わせて', 'すべての秒', all.a)
  row('合わせて', '1秒のピッチが線の外', all.s)
  row('合わせて', '6 秒の平均が線の外', all.w)
  L.push('', '- 秒どうしは独立ではない（となりの秒はほぼ同じ値。ピッチは 4 秒、速さは時定数 3 秒でならしている）。数が多く見えても、離れた出来事の数はずっと少ない。', '- 速さの基準は走り始めのもの。坂・風・疲れで、ピッチと速さが一緒に動くことも入っている。わけは、この数からは分からない。', '')
}

// ---- 3. ふつうの走り ----
interface Normal { prePk: number; preV: number; othPk: number; othV: number; min: number; judged: number; blocked: number; offEl: number }
function normal(r: R, rule: StopRule): Normal {
  const x = replayStop(r.secs, rule, null, !r.tm)
  const el = eligible(x.recs, r.secs, rule)
  const pk = peaks(el)
  const elS = new Set(el)
  const judged = x.recs.filter((y) => y.value !== undefined)
  const blocked = judged.filter((y) => !passCheck(r.byT, y.t, rule, null)).length
  const live = r.secs.filter((s) => s.refCad !== null && s.cad !== null).length
  return {
    prePk: pk.filter((t) => preOf(r, t)).length, othPk: pk.filter((t) => !preOf(r, t)).length,
    preV: x.cues.filter((t) => preOf(r, t)).length, othV: x.cues.filter((t) => !preOf(r, t)).length,
    min: live / 60, judged: judged.length, blocked, offEl: x.cues.filter((t) => !elS.has(t)).length,
  }
}
function normalTables(L: string[], rs: R[]): Map<string, Normal> {
  L.push('## 3. ふつうの走り：止まる直前とそれ以外の山・声', '', '「確かめで止めた秒」：判定した秒のうち、言う秒の確かめ（速さ・歩）を通らなかった秒。「山でない秒の声」：しくみの声が、ここで書き直した声の条件と合わなかった数（0 なら書き直しが合っている）。', '',
    '| 記録 | 材料 | 決まり | 走った分 | 止まる直前の山 | 止まる直前の声 | それ以外の山 | それ以外の声 | 確かめで止めた秒 | 山でない秒の声 |', '|---|---|---|---|---|---|---|---|---|---|')
  const tot = new Map<string, Normal>()
  const totTm = new Map<string, Normal>()
  const flips: string[] = []
  for (const r of rs) {
    const base = normal(r, RULES_GPS[0])
    for (const rule of r.tm ? RULES_TM : RULES_GPS) {
      const n = rule.key === '(a)' ? base : normal(r, rule)
      const m = r.tm ? totTm : tot
      const o = m.get(rule.key) ?? { prePk: 0, preV: 0, othPk: 0, othV: 0, min: 0, judged: 0, blocked: 0, offEl: 0 }
      m.set(rule.key, { prePk: o.prePk + n.prePk, preV: o.preV + n.preV, othPk: o.othPk + n.othPk, othV: o.othV + n.othV, min: o.min + n.min, judged: o.judged + n.judged, blocked: o.blocked + n.blocked, offEl: o.offEl + n.offEl })
      if (!r.tm && (n.othPk > base.othPk || n.othV > base.othV)) flips.push(`${r.name} の ${rule.key}（山 ${base.othPk}→${n.othPk}、声 ${base.othV}→${n.othV}）`)
      L.push(`| ${r.name} | ${r.tm ? 'トレッドミル' : '外'} | ${rule.key} | ${f1(n.min)} | ${n.prePk} | ${n.preV} | ${n.othPk} | ${n.othV} | ${pct(n.blocked, n.judged)} | ${n.offEl} |`)
    }
  }
  for (const [label, m] of [['外', tot], ['トレッドミル', totTm]] as const) {
    L.push('', `合わせて（${label}）：`, '', '| 決まり | 走った分 | 止まる直前の山 | 止まる直前の声 | それ以外の山 | それ以外の声 | 確かめで止めた秒 | 山でない秒の声 |', '|---|---|---|---|---|---|---|---|')
    for (const [k, n] of m) L.push(`| ${k} | ${f1(n.min)} | ${n.prePk} | ${n.preV} | ${n.othPk} | ${n.othV} | ${pct(n.blocked, n.judged)} | ${n.offEl} |`)
  }
  L.push('', `- 外で、(a) より止まる直前でない山か声が増えた走り：${flips.length ? flips.join('、') : 'なし'}。`, '- トレッドミルの記録には /lab/ の付け方の区間などがあり、ふつうの走りとは限らない。「それ以外」は参考。', '')
  for (const [k, n] of totTm) tot.set(`tm:${k}`, n)
  return tot
}

// 止まる直前の中身：止まる前に、1秒ごとの値が線の外に続いた秒数など
function preDetail(L: string[], rs: R[]): { runG: number; runT: number; lastX: number; n: number } {
  const o = { runG: 0, runT: 0, lastX: 0, n: 0 }
  L.push('止まる前に判定していたところの中身（(a) の値）：', '', `| 記録 | 走った分 | 止まる前 ${PRE} 秒の 6 秒の平均のいちばん大きい値（%） | 最後に線の外に続いた秒数 | 最後の秒の速さ（基準から・3 秒前から） | 直近 ${SHORT_WIN} 秒で走っている（最後の 3 秒） | 山が出た決まり |`, '|---|---|---|---|---|---|---|')
  for (const r of rs) {
    const recs = replayStop(r.secs, RULES_GPS[0], null, !r.tm).recs
    for (const st of r.stops.filter((s) => s.judged)) {
      const w = recs.filter((x) => { const raw = r.byT.get(x.t)?.tRaw ?? -1e9; return raw >= st.tRaw - PRE && raw <= st.tRaw })
      let best = NaN
      w.forEach((x, i) => {
        const vs = w.slice(0, i + 1).filter((y) => y.t > x.t - 6 && y.value !== undefined).map((y) => y.value!)
        if (vs.length >= 4) best = Number.isFinite(best) ? Math.max(best, mean(vs)) : mean(vs)
      })
      let run = 0
      for (let i = w.length - 1; i >= 0; i--) {
        if (w[i].value === undefined) continue
        if (w[i].value! <= LINE) break
        run++
      }
      const last = r.byT.get(st.t)!
      const prev = r.byT.get(st.t - 3)
      const dvB = last.v !== null && last.refSpeed ? (last.v / last.refSpeed - 1) * 100 : NaN
      const dvP = last.v !== null && prev?.v ? (last.v / prev.v - 1) * 100 : NaN
      const sh = [st.t - 2, st.t - 1, st.t].map((t) => { const s = r.byT.get(t); return s ? (s.short ? '○' : '×') : '・' }).join('')
      const hit = (r.tm ? RULES_TM : RULES_GPS).filter((rule) => peaks(eligible(replayStop(r.secs, rule, null, !r.tm).recs, r.secs, rule)).some((t) => preOf(r, t) && Math.abs((r.byT.get(t)?.tRaw ?? 0) - st.tRaw) <= PRE)).map((x) => x.key)
      if (r.tm) o.runT = Math.max(o.runT, run)
      else o.runG = Math.max(o.runG, run)
      o.n++
      if (!last.short) o.lastX++
      L.push(`| ${r.name}${r.tm ? '（トレッドミル）' : ''} | ${f1(st.t / 60)} | ${f1(best)} | ${run} | ${r.tm ? '—' : `${sgn(dvB)}%・${sgn(dvP)}%`} | ${sh} | ${hit.join(' ') || 'なし'} |`)
    }
  }
  L.push('', '- 「最後に線の外に続いた秒数」：止まる前の最後の判定した秒からさかのぼって、1秒ごとの値が線の外だった秒数。これより長く待てば（N がこれより大きければ）、その止まるところでは山にならない。', '')
  return o
}

// ---- 4. 作った崩れ ----
type Det = { el: number; v: number; n: number; dEl: number[]; dV: number[] }
function inject(L: string[], rs: R[]): Map<string, Det> {
  const det = new Map<string, Det>()
  for (const r of rs.filter((x) => !x.tm)) {
    const start = r.secs.find((s) => s.refCad !== null)?.t
    if (start === undefined) continue
    const end = r.secs[r.secs.length - 1].t
    const starts: number[] = []
    for (let t = start + 60; t + INJ.len + 10 <= end; t += INJ.every) starts.push(t)
    for (const rule of RULES_GPS) for (const d of [null, ...DROPS]) {
      const k = `${d?.key ?? '崩れなし'}|${rule.key}`
      const o = det.get(k) ?? { el: 0, v: 0, n: 0, dEl: [], dV: [] }
      for (const from of starts) {
        const inj: Inject | null = d ? { from, to: from + INJ.len, cad: d.cad, speed: d.speed } : null
        const x = replayStop(r.secs, rule, inj)
        const inside = (t: number) => t >= from && t <= from + INJ.len + INJ.after
        const e = eligible(x.recs, r.secs, rule, inj).filter(inside)
        const v = x.cues.filter(inside)
        o.n++
        if (e.length) { o.el++; o.dEl.push(e[0] - from) }
        if (v.length) { o.v++; o.dV.push(v[0] - from) }
      }
      det.set(k, o)
    }
  }
  L.push('## 4. 作った崩れ（本物の崩れではない。外の記録）', '', '各ますは「山が出た割合・遅れの中央値（秒）／声が出た割合・遅れの中央値」。崩れはピッチを掛けた割合（速さの書いていないものは速さそのまま）。', '',
    `| 決まり | 崩れなし（偶然） | ${DROPS.map((d) => d.key).join(' | ')} |`, `|---|---|${DROPS.map(() => '---').join('|')}|`)
  for (const rule of RULES_GPS) {
    const cell = (k: string) => {
      const o = det.get(`${k}|${rule.key}`)!
      return `${pct(o.el, o.n)}・${f1(quantile(o.dEl, 0.5))}／${pct(o.v, o.n)}・${f1(quantile(o.dV, 0.5))}`
    }
    L.push(`| ${rule.key} | ${cell('崩れなし')} | ${DROPS.map((d) => cell(d.key)).join(' | ')} |`)
  }
  L.push('', `- 崩れの数：${rs.filter((r) => !r.tm).map((r) => r.name).join('・')} の中で位置をずらしたもので、独立ではない。崩れは1秒ごとの値に掛けただけで、4 秒の窓での立ち上がり（本物なら数秒かけて下がる）はまねていない。遅れは、本物ではもう少し長くなる見込み（確かめていない）。`, '')
  return det
}

// ---- 5. 合否 ----
function verdict(L: string[], tot: Map<string, Normal>, det: Map<string, Det>) {
  L.push('## 5. 先に決めた線との比べ', '')
  const rate = (k: string, d: string, f: 'el' | 'v') => { const o = det.get(`${d}|${k}`)!; return (100 * o[f]) / o.n }
  const dly = (k: string, d: string) => quantile(det.get(`${d}|${k}`)!.dEl, 0.5)
  const A = tot.get('(a)')!
  for (const rule of RULES_GPS.slice(1)) {
    const n = tot.get(rule.key)!
    const tm = tot.get(`tm:${rule.key}`)
    const c1 = n.prePk === 0 && n.preV === 0
    const c2 = n.othPk <= A.othPk && n.othV <= A.othV
    const f3 = DROPS.filter((d) => d.pass !== 'info').flatMap((d) => (['el', 'v'] as const).filter((f) => (d.pass === 'hit' ? rate('(a)', d.key, f) - rate(rule.key, d.key, f) > 5 : rate(rule.key, d.key, f) - rate('(a)', d.key, f) > 5)).map((f) => `${d.key}の${f === 'el' ? '山' : '声'}`))
    const f4 = DROPS.filter((d) => d.pass === 'hit').filter((d) => !(dly(rule.key, d.key) - dly('(a)', d.key) <= rule.sustain + 1)).map((d) => `${d.key} ${f1(dly('(a)', d.key))}→${f1(dly(rule.key, d.key))} 秒`)
    const tmTxt = tm ? `（トレッドミル${rule.short ? '・歩の確かめだけ' : ''}：山 ${tm.prePk}・声 ${tm.preV}${tm.prePk + tm.preV ? '、材料でひっくり返る' : ''}）` : '（トレッドミルでは確かめられない）'
    L.push(`- ${rule.key}：1 止まる直前 山 ${n.prePk}・声 ${n.preV} ${c1 ? '満たす' : '満たさない'}${tmTxt}／2 それ以外 山 ${A.othPk}→${n.othPk}・声 ${A.othV}→${n.othV} ${c2 ? '満たす' : '満たさない'}／3 作った崩れの見つけ ${f3.length ? `満たさない（${f3.join('、')}）` : '満たす'}／4 遅れ ${f4.length ? `満たさない（${f4.join('、')}）` : '満たす'}。**${c1 && c2 && !f3.length && !f4.length ? '合格' : '不合格'}**`)
  }
  L.push('')
}

it('腰スマホのピッチの声を、止まる直前に出さない', () => {
  const L: string[] = ['# 仮想実験：腰スマホのピッチの声を、止まる直前（信号待ちなど）に出さないために、少し待つ・速さと歩を確かめ直す', '', 'sim/phone-cadence-stop.sim.ts が書き出したもの。手で直さない。', '', PLAN, '']
  if (!existsSync(RUNS)) {
    console.warn(`記録がない（${RUNS}）`)
    return
  }
  const rs = collect(L)
  L.push(`- (a) で通し直した判定の値と、アプリ（1回目）の値の確かめ：${rs.map(selfCheck).join('／')}。`, '')
  stopsTable(L, rs)
  ownerSpeed(L, rs)
  const tot = normalTables(L, rs)
  const pd = preDetail(L, rs)
  const det = inject(L, rs)
  verdict(L, tot, det)
  const blk = RULES_GPS.filter((r) => r.speedX !== null && !r.short).map((r) => { const n = tot.get(r.key)!; return `${r.key} ${((100 * n.blocked) / n.judged).toFixed(0)}%` })
  L.push('結果を見たあとに足した読み方（先に決めた線ではない）：',
    `- 止まる前に、1秒ごとの値が線の外に続いたのは、外でいちばん長くて ${pd.runG} 秒、トレッドミルで ${pd.runT} 秒。N がこれより大きければ、見た止まるところでは山にならない。余裕は N − ${Math.max(pd.runG, pd.runT)} 秒しかなく、止まり方がもっとゆっくりな人・場所では足りないかもしれない（確かめていない）。`,
    '- 作った崩れの山の遅れが N = 6 まで増えないのは、6 秒の窓の平均が線を越えるまでに、もともと時間がかかるため（(a) でも −6% で中央値 5 秒。窓のほとんどの秒が線の外になって初めて平均が越える）。外の止まる直前の山は、ピッチが一気に約 20% 以上落ちて（前の実験の表：133〜141 歩/分、基準 176）、1〜2 秒で平均を押し上げたもの。',
    `- 言う秒の速さの確かめ（(e)）は、外のふつうの走りで判定した秒の一部を止める（${blk.join('、')}）。この記録では、待つだけ（(d)）で足りた N（4 以上）では、止まる直前の山と、線の外の作った崩れ（4つ）の見つけには、確かめを足した違いは出なかった（線の内側の −4% の山は、確かめを足すと少し減る）。`,
    `- 直近 ${SHORT_WIN} 秒の見分けは、止まる前に判定していた ${pd.n} か所のうち ${pd.lastX} か所で、最後の秒に「走っていない」になった。ふつうの走りで止めた秒は少ない（3 の表の (f) と (e) の差、トレッドミルの (f)）。`,
    '')
  L.push('## 6. 確かめていないこと・限界', '',
    '- 止まるところの数がとても少ない（上の 1 の表）。外で、止まる前にピッチを判定していたところは数か所しかなく、前の実験で見つけた 3 つの山もその中にある（同じ材料で案を立てて、同じ材料で確かめている）。トレッドミルの止まり方（ベルトがゆっくり止まる・降りる）は、外の信号待ちとは違う。',
    '- 本当にピッチが落ちた外の記録（答えつき）はない。見つけた割合・遅れは、作った崩れでの値。',
    '- 走りは本人の外の記録だけ（時速 8〜9km の楽な走り）。速い走り・インターバル・坂の多い道・ほかの人は試していない。',
    `- 直近 ${SHORT_WIN} 秒の「走っている」は、いまのアプリにない見分け（estimate を短い窓で動かしただけ）。iPhone で毎秒動かしたときの重さは見ていない。`,
    '- GPS の速さは記録に残ったならした値をそのまま使った。言う秒の速さの確かめの割合（5%）は、根拠のない仮の値。',
    '- 声の数は、しくみの静かに見守る時間・メトロノームのだんだん減らす決まりにも左右される。「山」はそれによらない数。',
    '')
  writeFileSync(OUT, L.join('\n') + '\n')
})
