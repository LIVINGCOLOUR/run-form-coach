// 仮想実験：腰スマホの「腰の沈み」の声が、坂や速さが変わっただけで出ないかを、本人以外の人の本物の腰のセンサーで確かめる
//   材料：バース大学の走り（Carter ら 2024。腰の後ろのセンサーと、床の力を同時に測ってある）
//   先に決めたこと（人の選び方・合格の線・使える記録）：sim/plan-phone-bath.md（数字を見る前に書いた。結果を見てから動かさない）
//   声は、アプリの1回の走りの部品（PhoneRun）をそのまま動かして数える。src/ は変えない
// 動かし方：
//   1. node scripts/bath-fetch.mjs <人> … で走りのファイルを取り、node scripts/bath-extract.mjs で使うところだけにする
//   2. npx vitest run --config sim/vitest.config.ts sim/phone-bath.sim.ts（結果は sim/result-phone-bath.md。手で直さない）
//   人は BATH_IDS（既定は参加者の全員）、結果の置き場所は SIM_OUT。1人 約20秒かかるので、人を分けて同時に流すときは、BATH_PARTS に空のフォルダを渡す：
//   BATH_IDS=<1人> で1つずつ流すと途中の結果がそこにたまり、最後に BATH_IDS なしで流すと、たまった結果だけで書き出す（コードを変えたら空にする）
import { it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CUE } from '../src/core/params'
import type { PhoneItem } from '../src/modes/phone/analyzer'
import { CUE_RANGE, PHONE, PHONE_LIMITS, PHONE_SUSTAIN } from '../src/modes/phone/params'
import { PHONE_VOICED, PhoneRun } from '../src/modes/phone/session'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { join2, loadBath, people, piece, runFiles, type BathRun, type Grade, type Pace, type Person, type Piece } from './bath-data'
import { stepTruths, type StepTruth } from './phone-data'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-bath.md'
const FC = 25 // iPhone の値にする前のならし（Hz）
const LINE = PHONE_LIMITS.contact.cue
const ALIVE = 5 // アプリにはない低い線。「声が 0人」が、しくみが動いていないせいでないかを見る（この線なら声が出るはず）
const LINES = [ALIVE, CUE_RANGE.contact.low, LINE, CUE_RANGE.contact.high]
const PITCH = PHONE_LIMITS.cadence.cue
const PITCHES = [CUE_RANGE.cadence.low, PITCH, CUE_RANGE.cadence.high]
const SKIP = 5 // 走りの始めと、つないだあとの、比べに使わない秒（アプリの窓 4秒より長く）
const REF = [30, 180] // 基準の区間（秒。アプリの仮の基準と同じ）
const JUDGED = 0.9 // アプリが値を出せた秒の割合が、これより小さい走りは数字に入れない（計画の 3。声は数える）
const FLAT_FULL = 185 // 平ら・norm に要る長さ（秒。基準の区間が入る長さ）。短く切れた人は、FLAT_MIN 秒より長ければ、30秒から後をつなぎ足す（計画の「直したこと 4」）
const FLAT_MIN = 90

interface Test { key: string; grade: Grade; pace: Pace; name: string }
const TESTS: Test[] = [
  { key: 'up', grade: 'uphill', pace: 'norm', name: '上り・同じ速さ' },
  { key: 'slow', grade: 'flat', pace: 'slow', name: '平ら・−10%' },
  { key: 'fast', grade: 'flat', pace: 'fast', name: '平ら・+10%' },
  { key: 'upslow', grade: 'uphill', pace: 'slow', name: '上り・−10%' },
  { key: 'down', grade: 'downhill', pace: 'norm', name: '下り・同じ速さ' }, // ある人だけ
  { key: 'downslow', grade: 'downhill', pace: 'slow', name: '下り・−10%' },
  { key: 'downfast', grade: 'downhill', pace: 'fast', name: '下り・+10%' },
]

const NAMES: Record<string, string> = { 'flat-norm': '平ら・同じ速さ', 'flat-fixed': '平ら・時速12km', ...Object.fromEntries(TESTS.map((t) => [`${t.grade}-${t.pace}`, t.name])) }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const LONGEST = 0.6 // これより長い1歩は、床の力で着地を1つ見落としたもの（秒）
const sg = (v: number, d = 1) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) : '—')
const f1 = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—')
const change = (x: number, ref: number) => ((x - ref) / ref) * 100

// ---- アプリに通す ----
// contact・pitch：線と比べる値（%。判定しなかった秒はない）、shift：スマホの上向きの、基準からの傾き（度）
interface Sec { t: number; cad: number | null; duty: number | null; contact?: number; pitch?: number; shift: number | null }
interface Cue { t: number; item: PhoneItem }
interface Replay { secs: Sec[]; cues: Cue[]; refDuty: number; judgedAll: number }

// アプリの部品をそのまま動かす。secs：1秒ごとの値（t は、渡した値の時刻）、cues：出た知らせ。line・pitch：声の線（%。つまみで変わる）
function replay(ms: PhoneMeasure[], line = LINE, pitch = PITCH): Replay {
  const run = new PhoneRun({ perfMs: 0, epochMs: 0 }, { userAgent: 'bath', intervalMs: null }, 'treadmill', undefined, PHONE_VOICED, { cadence: pitch, contact: line })
  const secs: Sec[] = []
  const at = new Map<number, number>() // しくみの時刻 → 渡した値の時刻
  for (const m of ms) {
    run.feed(m)
    const ss = run.coach.samples
    if (ss.length === secs.length) continue
    const s = ss[ss.length - 1]
    at.set(s.t, m.t)
    secs.push({ t: m.t, cad: s.cadence, duty: s.cadence !== null && s.fat ? (s.fat.contactMs * s.cadence) / 60000 : null, contact: s.values.contact, pitch: s.values.cadence, shift: run.analyzer.upShift })
  }
  // 1回の知らせは1つと数える（ピッチは、初めの1回が言葉とメトロノームの両方）。ほめる言葉などは数えない
  const cues = run.coach.cues.flatMap((c) => (c.item === 'praise' || c.item === 'recover' || c.lead ? [] : [{ t: at.get(c.t) ?? c.t, item: c.item as PhoneItem }]))
  const total = Math.floor(ms[ms.length - 1].t - ms[0].t)
  return { secs, cues, refDuty: run.analyzer.ref?.duty ?? NaN, judgedAll: secs.filter((s) => s.duty !== null).length / total }
}

// ---- 正解（床の力・骨盤の印） ----
// duty：上下の力が体重を上回る時間の割合（アプリの値と同じ意味）、ground：足が着いている時間（50N より上）の割合
interface Truth { cad: number; duty: number; ground: number; sink: number; steps: number }
function truth(run: BathRun, from: number, to = Infinity): Truth {
  const st = stepTruths(run.force, run.pelvis.z, run.pelvis.hz).filter((s) => s.on >= from && s.on < to && s.step < LONGEST)
  const sum = (k: 'eff' | 'step' | 'contact') => st.reduce((a, s) => a + s[k], 0)
  const sinks = st.map((s: StepTruth) => s.sink).filter(Number.isFinite)
  return { cad: (60 * st.length) / sum('step'), duty: sum('eff') / sum('step'), ground: sum('contact') / sum('step'), sink: mean(sinks), steps: st.length }
}

// ---- 床の力だけで見る（腰のセンサーが使えない人も入れる。40人の結果を見たあとに足した見方） ----
// secs：1秒ごとのピッチ（アプリと同じ、直近 PHONE.window 秒の歩から）
interface Ground { id: string; key: string; cad: number; duty: number; secs: number[] }
function groundOf(file: string): Ground {
  const r = loadBath(file, true)
  const key = `${r.grade}-${r.pace}`
  const [from, to] = key === 'flat-norm' ? REF : [SKIP, r.seconds]
  const st = stepTruths(r.force, r.pelvis.z, r.pelvis.hz).filter((s) => s.step < LONGEST)
  const secs: number[] = []
  for (let t = from; t <= to; t++) secs.push(60 / mean(st.filter((s) => s.on > t - PHONE.window && s.next <= t).map((s) => s.step)))
  const { cad, duty } = truth(r, from, to)
  return { id: r.id, key, cad, duty, secs }
}
// アプリのピッチの声の条件（6秒の平均が線を越え、1秒ごとの値も5秒続けて線の外）がそろう秒があるか
function wouldSay(secs: number[], ref: number, line: number): boolean {
  const drop = secs.map((c) => -change(c, ref))
  const last = (i: number, n: number) => drop.slice(i + 1 - n, i + 1)
  return drop.some((_, i) => i + 1 >= CUE.window && mean(last(i, CUE.window)) >= line && last(i, PHONE_SUSTAIN).every((v) => v >= line))
}

// ---- 1人・1つの試し ----
interface Row {
  id: string; test: Test; judged: number; appCad: number; trueCad: number; pitchCh: number; appCh: number; trueCh: number; groundCh: number; sinkCh: number
  asked: number // つないだあと、アプリが腰の沈みを判定した秒の割合（判定しなかった秒には、声は出ない）
  shift: number // スマホの上向きの、基準からの傾き（度。平均）
  cues: Cue[] // つないだあとに出た声（アプリのまま）
  byLine: Record<number, number> // 腰の沈みの線（%）→ 声の数
  byPitch: Record<number, number> // ピッチの線（%）→ 声の数
}
// 平ら・norm。短く切れた人は、30秒から後をもう一度つないで、基準の区間が入る長さにする
function baseOf(r: BathRun, fc: number | null): Piece {
  let p = piece(r, fc)
  while (p.ms[p.ms.length - 1].t < FLAT_FULL) p = join2(p, piece(r, fc), REF[0])
  return p
}
// 線ごとの声の数。lines：いまのアプリの線のほかも数えるか（線ごとに、アプリを初めから動かし直す）
// 1秒ごとの値が1回もその線に届かなければ、声は出ないので、動かし直さずに 0 とする
function byLines(r: Replay, at: number, k: 'contact' | 'cadence', all: number[], usual: number, lines: boolean, go: (l: number) => Replay): Record<number, number> {
  const count = (x: Replay) => x.cues.filter((c) => c.t >= at && c.item === k).length
  const top = Math.max(...r.secs.filter((s) => s.t >= at).map((s) => (k === 'contact' ? s.contact : s.pitch) ?? -Infinity))
  return Object.fromEntries(all.filter((l) => lines || l === usual).map((l) => [l, l === usual ? count(r) : top < l ? 0 : count(go(l))]))
}
function rowOf(flat: BathRun, base: Piece, run: BathRun, test: Test, fc: number | null, lines: boolean): Row {
  const { ms, at } = join2(base, piece(run, fc))
  const r = replay(ms)
  const after = r.secs.filter((s) => s.t >= at + SKIP)
  const share = (f: (s: Sec) => boolean) => Math.min(1, after.filter(f).length / Math.floor(ms[ms.length - 1].t - at - SKIP))
  const avg = (k: 'cad' | 'duty' | 'shift') => mean(after.map((s) => s[k]).filter((x): x is number => x !== null))
  const [ref, now] = [truth(flat, REF[0], REF[1]), truth(run, SKIP)]
  return {
    id: run.id, test, judged: share((s) => s.duty !== null), asked: share((s) => s.contact !== undefined), shift: avg('shift'),
    appCad: avg('cad'), trueCad: now.cad, pitchCh: change(now.cad, ref.cad),
    appCh: change(avg('duty'), r.refDuty), trueCh: change(now.duty, ref.duty), groundCh: change(now.ground, ref.ground), sinkCh: change(now.sink, ref.sink),
    cues: r.cues.filter((c) => c.t >= at),
    byLine: byLines(r, at, 'contact', LINES, LINE, lines, (l) => replay(ms, l)),
    byPitch: byLines(r, at, 'cadence', PITCHES, PITCH, lines, (l) => replay(ms, LINE, l)),
  }
}
interface Flat { id: string; person: Person; seconds: number; cut: boolean; missing: number; kg: number; judged: number; appCad: number; refDuty: number; cues: Cue[]; t: Truth }
interface Data { flats: Flat[]; rows: Row[]; skipped: string[]; grounds: Ground[] }
function flatOf(run: BathRun, base: Piece, person: Person): Flat {
  const r = replay(base.ms)
  const cad = r.secs.filter((x) => x.t >= REF[0] && x.t < REF[1] && x.cad !== null).map((x) => x.cad!)
  return { id: run.id, person, seconds: run.seconds, cut: run.cut, missing: run.missing, kg: run.force.bw / 9.80665, judged: r.judgedAll, appCad: mean(cad), refDuty: r.refDuty, cues: r.cues, t: truth(run, REF[0], REF[1]) }
}
// 使えない記録の理由（計画の 3 と、直したこと 1・3・4）：抜けが 10% を超える、加速度の平均の大きさが 9.81 の ±5% を外れる、短い
function unusable(r: BathRun): string | null {
  const g = Math.hypot(...[0, 1, 2].map((k) => mean(r.imu[k])))
  if (r.missing > 0.1) return `抜け ${f1(100 * r.missing, 0)}%`
  if (Math.abs(g / 9.81 - 1) > 0.05) return `加速度の平均 ${sg(100 * (g / 9.81 - 1))}%`
  return r.seconds < (r.grade === 'flat' && r.pace === 'norm' ? FLAT_MIN : 60) ? `${f1(r.seconds, 0)}秒で切れた` : null
}
function one(id: string, fc: number | null, lines: boolean): Data {
  const out: Data = { flats: [], rows: [], skipped: [], grounds: lines ? runFiles(id).map(groundOf) : [] }
  const all = runFiles(id).map((f) => loadBath(f))
  const runs = all.filter((r) => !unusable(r))
  out.skipped.push(...all.filter(unusable).map((r) => `${id} ${NAMES[`${r.grade}-${r.pace}`]}（${unusable(r)}）`))
  const flat = runs.find((r) => r.grade === 'flat' && r.pace === 'norm')
  // 平ら・同じ速さか、上り・同じ速さが使えない人は、数に入れない
  if (!flat || !runs.some((r) => r.grade === 'uphill' && r.pace === 'norm')) return out
  const base = baseOf(flat, fc)
  out.flats.push(flatOf(flat, base, people().find((p) => p.id === id)!))
  for (const test of TESTS) {
    const run = runs.find((r) => r.grade === test.grade && r.pace === test.pace)
    if (run) out.rows.push(rowOf(flat, base, run, test, fc, lines))
  }
  return out
}
function collect(ids: string[], fc: number | null, lines: boolean): Data {
  const parts = process.env.BATH_PARTS
  const ds = ids.map((id) => {
    const file = parts && join(parts, `${id}-${fc ?? 'raw'}.json`)
    if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'), (_, v) => (v === 'NaN' ? NaN : v)) as Data
    const d = one(id, fc, lines)
    if (file) writeFileSync(file, JSON.stringify(d, (_, v) => (Number.isNaN(v) ? 'NaN' : v)))
    return d
  })
  return { flats: ds.flatMap((d) => d.flats), rows: ds.flatMap((d) => d.rows), skipped: ds.flatMap((d) => d.skipped), grounds: ds.flatMap((d) => d.grounds) }
}

// ---- 書き出し ----
const of = (r: Row, item: PhoneItem) => r.cues.filter((c) => c.item === item).length
const MOUNTS: PhoneItem[] = ['mount', 'place']
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)]
// 人の間のばらつき：いちばん小さい ／ 下から4分の1 ／ 真ん中 ／ 上から4分の1 ／ いちばん大きい
function spread(xs: number[]): string {
  const a = xs.filter(Number.isFinite).sort((x, y) => x - y)
  if (!a.length) return '—'
  return [0, 0.25, 0.5, 0.75, 1].map((q) => sg(a[Math.round(q * (a.length - 1))])).join(' ／ ')
}
// n人のうち k人だったとき、本当の割合がこれより小さいと 95% で言える数（Clopper–Pearson の片側）
function upper95(k: number, n: number): number {
  if (k >= n) return 1
  const upTo = (p: number) => {
    let term = (1 - p) ** n
    let sum = term
    for (let i = 1; i <= k; i++) sum += term *= ((n - i + 1) / i) * (p / (1 - p))
    return sum
  }
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 50; i++) {
    const p = (lo + hi) / 2
    if (upTo(p) > 0.05) lo = p
    else hi = p
  }
  return hi
}
const byTest = (d: Data) => TESTS.flatMap((t) => { const rs = d.rows.filter((r) => r.test.key === t.key); return rs.length ? [{ t, rs }] : [] })

function verdict(d: Data): string[] {
  const rows = d.rows.filter((r) => r.judged >= JUDGED)
  const worst = Math.max(...rows.map((r) => Math.abs(r.appCad - r.trueCad)), ...d.flats.map((f) => Math.abs(f.appCad - f.t.cad)))
  const err = mean(rows.map((r) => Math.abs(r.appCh - r.trueCh)))
  const who = (keys: string[], items: PhoneItem[]) => [...new Set(d.rows.filter((r) => keys.includes(r.test.key) && items.some((k) => of(r, k) > 0)).map((r) => r.id))]
  const mounts = [...new Set([...who(TESTS.map((t) => t.key), MOUNTS), ...d.flats.filter((f) => f.cues.some((c) => MOUNTS.includes(c.item))).map((f) => f.id)])]
  const line = (name: string, got: string, ok: boolean) => [name, got, ok ? '**合格**' : '**届かない**']
  const none = (name: string, ids: string[]) => line(name, `${ids.length}／${d.flats.length}人${ids.length ? `（${ids.join('・')}）` : ''}。本当の割合は、95% の確かさで ${f1(100 * upper95(ids.length, d.flats.length), 0)}% より小さい`, !ids.length)
  return table(['先に決めた合格', '結果', '判定'], [
    line('1 ピッチ：どの走りでも平均のずれ 1 歩/分以内', `いちばん大きいずれ ${f1(worst, 2)} 歩/分`, worst <= 1),
    line('1 接地の割合の変化：アプリと正解のずれの大きさの平均が 4 ポイント以下', `${f1(err)} ポイント`, err <= 4),
    none('2 腰の沈みの声：上り・同じ速さで 0人', who(['up'], ['contact'])),
    none('2 腰の沈みの声：平ら・速さが変わっただけで 0人', who(['slow', 'fast'], ['contact'])),
    none('3 ピッチの声：坂・速さが変わっただけで 0人', who(TESTS.map((t) => t.key), ['cadence'])),
    none('4 付け方の声：どの走りでも 0人', mounts)])
}
// 何人に声が出たか
function voices(d: Data): string[] {
  if (!d.rows.length) return ['（使える人がいない）']
  const [ls, ps] = [LINES.filter((l) => l in d.rows[0].byLine), PITCHES.filter((l) => l in d.rows[0].byPitch)]
  return table(['試し', '人数', `腰の沈みの声が出た人：線 ${ls.join(' ／ ')}%`, `ピッチの声が出た人：線 ${ps.join(' ／ ')}%`, '付け方の声が出た人', 'アプリが腰の沈みを、半分より多い秒で判定した人'], byTest(d).map(({ t, rs }) => {
    const n = (f: (r: Row) => boolean) => `${rs.filter(f).length}`
    return [t.name, `${rs.length}`, ls.map((l) => n((r) => r.byLine[l] > 0)).join(' ／ '), ps.map((l) => n((r) => r.byPitch[l] > 0)).join(' ／ '), n((r) => MOUNTS.some((k) => of(r, k) > 0)), n((r) => r.asked > 0.5)]
  }))
}
function spreads(d: Data): string[] {
  return table(['試し', '接地の割合：アプリ', '接地の割合：正解', '足が着いている時間の割合', '腰の沈み（骨盤の印）', 'ピッチ（正解）', 'スマホの傾き（度）'], byTest(d).map(({ t, rs }) => [t.name, ...(['appCh', 'trueCh', 'groundCh', 'sinkCh', 'pitchCh', 'shift'] as const).map((k) => spread(rs.map((r) => r[k])))]))
}
// 床の力だけで見た、平ら・同じ速さとの差と、坂だけの差（同じ速さの平らとの差）
const PAIRS: [string, string, string][] = [
  ...TESTS.map((t): [string, string, string] => [t.name, `${t.grade}-${t.pace}`, 'flat-norm']),
  ['坂だけ：上り（−10% どうし）', 'uphill-slow', 'flat-slow'],
  ['坂だけ：下り（−10% どうし）', 'downhill-slow', 'flat-slow'],
  ['坂だけ：下り（+10% どうし）', 'downhill-fast', 'flat-fast'],
]
function pairsOf(d: Data, key: string, ref: string) {
  return d.grounds.filter((g) => g.key === key).flatMap((g) => {
    const f = d.grounds.find((x) => x.id === g.id && x.key === ref)
    return f ? [{ id: g.id, cad: change(g.cad, f.cad), duty: change(g.duty, f.duty), says: (line: number) => wouldSay(g.secs, f.cad, line) }] : []
  })
}
function byForce(d: Data): string[] {
  return table(['比べ', '人数', 'ピッチ（%）', `ピッチの声の条件がそろう人：線 ${PITCHES.join(' ／ ')}%`, `線 ${PITCH}% の人`, '接地の割合（%）', `接地の割合が ${LINE}% より増えた人`], PAIRS.flatMap(([name, key, ref]) => {
    const xs = pairsOf(d, key, ref)
    if (!xs.length) return []
    const who = (l: number) => xs.filter((x) => x.says(l)).map((x) => x.id)
    return [[name, `${xs.length}`, spread(xs.map((x) => x.cad)), PITCHES.map((l) => who(l).length).join(' ／ '), who(PITCH).join('・') || '—', spread(xs.map((x) => x.duty)), `${xs.filter((x) => x.duty >= LINE).length}`]]
  }))
}
// 腰の沈みの声が出る人の見積もり：床の力で見た変化（全員）に、アプリのずれ（センサーが使えた人）を総当たりで足したとき、線を越える割合（%）
function guess(d: Data): string[] {
  return table(['試し', '床の力の人数 × アプリのずれの人数', ...LINES.map((l) => `線 ${l}% を越える割合（%）`)], byTest(d).map(({ t, rs }) => {
    const [truths, errs] = [pairsOf(d, `${t.grade}-${t.pace}`, 'flat-norm').map((x) => x.duty), rs.filter((r) => r.judged >= JUDGED).map((r) => r.appCh - r.trueCh)]
    const sums = truths.flatMap((a) => errs.map((b) => a + b))
    return [t.name, `${truths.length} × ${errs.length}`, ...LINES.map((l) => f1((100 * sums.filter((v) => v >= l).length) / sums.length))]
  }))
}
// 声が出た人（いまのアプリの線）
function spoken(d: Data): string[] {
  const rs = d.rows.filter((r) => r.cues.length)
  return rs.length ? table(['人', '試し', '出た声（つないでからではなく、走り始めからの秒）', 'ピッチの変化（%）', '接地の割合の変化（%）：アプリ ／ 正解', '腰の沈み（骨盤の印）の変化（%）'], rs.map((r) => [r.id, r.test.name, r.cues.map((c) => `${c.item} ${Math.round(c.t)}秒`).join('・'), sg(r.pitchCh), `${sg(r.appCh)} ／ ${sg(r.trueCh)}`, sg(r.sinkCh)])) : ['なし。']
}
function tableFlats(d: Data): string[] {
  return table(['人', '性別・年齢・身長', '楽なペース（km/h）', '体重（kg）：表 → 床の力', '平らの長さ（秒）', '抜け（%）', '値が出た秒（%）', 'ピッチ（歩/分）', 'ピッチ：アプリ − 正解', '接地の割合（%）：アプリ ／ 正解', '平らのまま出た声'], d.flats.map((f) => {
    const p = f.person
    const len = `${f1(f.seconds, 0)}${f.cut ? `（止まったので切った${f.seconds < FLAT_FULL ? '。つなぎ足し' : ''}）` : ''}`
    return [f.id, `${p.female ? '女' : '男'}・${p.age}・${p.heightCm}`, `${p.normKmh}`, `${p.massKg} → ${f1(f.kg)}`, len, f1(100 * f.missing), f1(100 * f.judged, 0), f1(f.t.cad), sg(f.appCad - f.t.cad, 2), `${f1(100 * f.refDuty)} ／ ${f1(100 * f.t.duty)}`, f.cues.map((c) => `${c.item} ${Math.round(c.t)}秒`).join('・') || 'なし']
  }))
}
// 1つのます：接地の割合の変化（アプリ ／ 正解）、ピッチの変化。声が出たら「声」、腰の沈みを半分も判定しなかったら「判定なし」
function tablePeople(d: Data): string[] {
  const cell = (r?: Row) => (r ? `接地 ${sg(r.appCh)} ／ ${sg(r.trueCh)}・ピッチ ${sg(r.pitchCh)}${r.cues.length ? '・**声**' : ''}${r.asked <= 0.5 ? '・判定なし' : ''}` : '—')
  return table(['人', ...TESTS.map((t) => t.name)], d.flats.map((f) => [f.id, ...TESTS.map((t) => cell(d.rows.find((r) => r.id === f.id && r.test.key === t.key)))]))
}

it('腰スマホの声：バース大学の走り', () => {
  const ids = process.env.BATH_IDS?.split(',') ?? people().map((p) => p.id)
  const main = collect(ids, FC, true)
  const raw = collect(ids, null, false)
  const out = ids.filter((id) => !main.flats.some((f) => f.id === id))
  const later = people().map((p) => p.id).filter((id) => !ids.includes(id))
  const L = ['# 腰スマホの声を、バース大学の走りで確かめた結果（sim/phone-bath.sim.ts が書き出す。手で直さない）', '',
    `先に決めたことは \`sim/plan-phone-bath.md\`。データ：Carter ら 2024、University of Bath、doi 10.15125/BATH-01341（CC BY 4.0）。いまのアプリの声の線：腰の沈み ${LINE}%・ピッチ ${PITCH}%。`, '',
    `読んだのは ${ids.length}人${later.length ? `（まだ見ていない人：${later.join('・')}。計画の「直したこと 6」）` : ''}。使えたのは ${main.flats.length}人（女 ${main.flats.filter((f) => f.person.female).length}・男 ${main.flats.filter((f) => !f.person.female).length}）。平ら・同じ速さか、上り・同じ速さが使えず、数に入れていない人：${out.join('・') || 'なし'}（${out.length}人）。`, '',
    '## 合格の線との比べ', '', ...verdict(main), '',
    '## 何人に声が出たか', '', `腰の沈みの線 ${ALIVE}% はアプリにはない低い線で、しくみが動いているか（声が 0人なのは、出ないしかけになっているせいではないか）を見るためのもの。`, '', ...voices(main), '',
    '### 声が出た走り', '', ...spoken(main), '',
    '## 値の変化（%。本人の平ら・同じ速さから）', '', '人の間のばらつきを、いちばん小さい ／ 下から4分の1 ／ 真ん中 ／ 上から4分の1 ／ いちばん大きい の順に。正解の接地の割合は、床の力が体重を上回る時間 ÷ 1歩の時間（アプリの値と同じ意味）。足が着いている時間の割合は、床の力が 50N を超える時間 ÷ 1歩の時間。', '', ...spreads(main), '',
    '## 床の力だけで見ると（40人の結果を見たあとに足した見方）', '',
    `腰のセンサーが使えなかった人も入れて、床の力だけから出した。ピッチの声の条件：直近 ${PHONE.window}秒の歩から出した1秒ごとのピッチの、${CUE.window}秒の平均が線を越え、${PHONE_SUSTAIN}秒続けて線の外（アプリと同じ決まり。アプリをそのまま動かした数ではないので、線の近くの人は合わないことがある）。`, '', ...byForce(main), '',
    '腰の沈みの声が出る人の見積もり：床の力で見た変化に、アプリのずれ（アプリ − 正解）を総当たりで足して、線を越える割合。', '', ...guess(main), '',
    `## ならさない値でも同じか（${FC}Hz の低域フィルタをかけない）`, '', ...verdict(raw), '', ...voices(raw), '',
    '## 人ごと：平ら・同じ速さ（基準）', '', ...tableFlats(main), '',
    '## 人ごと：試し（変化は %）', '', ...tablePeople(main), '',
    '## 使えなかった記録', '', main.skipped.join('、') || 'なし', '']
  writeFileSync(OUT, L.join('\n'))
})
