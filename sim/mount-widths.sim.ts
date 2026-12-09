// 記録から、腰のスマホの付け方の幅を出す（sim/plan-blender-mount.md の直し②。2026-12-09 本人「過去の走りは、どれも付け直した1回」）
//   ① 付け直しごとの向きのばらつき：記録ごとに、走り始め（走った秒の 30〜180 秒。アプリの HIP_REF と同じ）のスマホの上向き（と前向き）を出し、
//      同じ端末の記録どうしで比べる。上の端を左・右に入れ替えた形（画面の向きの軸まわり 180°）は別の形として数え、たたんでから比べる
//   ② 走っている間のずれ：上向きの、走り始めからの傾き（PHONE.upShiftDeg と同じ見方）を、ふつうの区間だけで時間に沿って見る（ゆっくりした傾き・急な飛び）
//   ③ トレッドミルと外を分ける。トレッドミルで横のカメラを同時に撮った走りでは、スマホの上向きの前後の傾きを、カメラの体幹の傾きと 10秒ごとに並べ、
//      体の傾きで説明できない残りを、付け方のずれとみなす
// 記録は src/modes/phone/axes.ts の currentPhoneLog・currentSensorWaist で、いまの軸の決まりにそろえて読む
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/mount-widths.sim.ts（結果は sim/result-mount-widths.md）。RFC_RUNS_DIR：記録（既定 ~/Developer/research-data/runs）
import { expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { RUNNING, HIP_REF } from '../src/core/params'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, type PhoneMeasure, type Vec3 } from '../src/modes/phone/signal'

const DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const OUT = process.env.SIM_OUT ?? 'sim/result-mount-widths.md'
const DEG = 180 / Math.PI
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / n, a[1] / n, a[2] / n]
}
const ang = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * DEG
const flip = (a: Vec3): Vec3 => [-a[0], -a[1], a[2]] // 画面の向きの軸（端末の z）まわり 180°
const mean3 = (xs: Vec3[]): Vec3 => unit(xs.reduce<Vec3>((s, x) => [s[0] + x[0], s[1] + x[1], s[2] + x[2]], [0, 0, 0]))
const med = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}
const fx = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// 1秒（走っていた秒）。epoch：ふつうの時刻（ms）、u：上向き、f：前向き（生の値がある記録だけ）、normal：ふつうの区間か（崩しの区間でない）
interface Sec { epoch: number; u: Vec3; f?: Vec3; normal: boolean; gpsV?: number | null }
interface Mounting {
  file: string
  label: string
  device: 'huawei' | 'iphone'
  mode: 'phone' | 'sensor'
  secs: Sec[] // 走っていた秒
  where: 'treadmill' | 'outdoor' | '?'
  whereBy: string
}

// 崩しの区間（Mac の drill の記録と、スマホの記録の protocol の印）。この時刻（ms）の中は「ふつう」でない
type Span = { a: number; b: number; kind: string }
function drillSpans(): Span[] {
  const out: Span[] = []
  for (const f of readdirSync(DIR).filter((x) => /^drill-.*\.json$/.test(x))) {
    const d = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { sections: { kind: string; start: number; end: number | null }[] }
    for (const s of d.sections) if (s.end !== null) out.push({ a: s.start, b: s.end, kind: s.kind })
  }
  return out
}
const SPANS = drillSpans()
// 区間の外（drill のない時刻）はふつうとみなす。drill の中は kind が normal の区間だけ
const normalAt = (ms: number, own: Span[]) => {
  const all = [...SPANS, ...own]
  const hit = all.filter((s) => ms >= s.a && ms <= s.b)
  return !hit.length || hit.every((s) => s.kind === 'normal')
}

function loadPhone(file: string): Mounting | string {
  const L = JSON.parse(readFileSync(join(DIR, file), 'utf8'))
  const raw = L.log ?? L
  if (raw.device?.sim) return `模擬データ（device.sim ${raw.device.sim}）`
  const log = currentPhoneLog(raw)
  const c = log.columns
  const [it, ix, iy, iz] = ['t', 'ax', 'ay', 'az'].map((n: string) => c.indexOf(n))
  const ms: PhoneMeasure[] = log.rows.map((r: (number | null)[]) => ({ t: r[it] as number, ax: r[ix] as number, ay: r[iy] as number, az: r[iz] as number }))
  if (ms.length < 600) return `走った値がほとんどない（生の値 ${ms.length} 行、約 ${fx(ms.length ? ms[ms.length - 1].t - ms[0].t : 0, 0)} 秒）`
  const toEpoch = (t: number) => log.clock.epochMs + (t * 1000 - log.clock.perfMs)
  // スマホの記録の protocol の印（10-13 の崩しの撮影など）
  const own: Span[] = []
  const opened = new Map<string, number>()
  for (const [t, x] of log.events as [number, string][]) {
    const m = /^protocol:([a-zA-Z]+)\d*:(start|end)$/.exec(x)
    if (!m) continue
    if (m[2] === 'start') opened.set(m[1], toEpoch(t))
    else if (opened.has(m[1])) own.push({ a: opened.get(m[1])!, b: toEpoch(t), kind: m[1] === 'normal' ? 'normal' : m[1] })
  }
  // GPS の速さ（外かどうかの見分け）
  const gi = log.gpsColumns ? log.gpsColumns.indexOf('speed') : -1
  const gps = gi >= 0 && log.gps ? log.gps.map((r: (number | null)[]) => r[gi]).filter((v: number | null): v is number => typeof v === 'number') : []
  const secs: Sec[] = []
  let still = 0
  let a = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (ms[a].t < end - PHONE.window) a++
    let b = a
    while (b < ms.length && ms[b].t <= end) b++
    const e = estimate(ms.slice(a, b))
    if (e && e.accRms < 0.3) still++
    if (!isRunning(e, RUNNING.runSpm)) continue
    const ep = toEpoch(end)
    secs.push({ epoch: ep, u: e!.up, f: e!.forward, normal: normalAt(ep, own) })
  }
  if (!secs.length && still > 30) return `走った秒が 0 秒（上下の加速度のばらつきが 0.3 m/s² より小さい秒が ${still} 秒：スマホが体に付いていない・動いていない見込み）`
  const ua: string = raw.device?.userAgent ?? ''
  const device = /Android/.test(ua) ? 'huawei' : 'iphone'
  const gpsMed = med(gps)
  // 記録の where は、トレッドミルでも outdoor のままのことがある（11-09 はトレッドミルで撮ったが outdoor）。GPS の速さで見分ける
  const where = log.where === 'treadmill' || (gps.length > 60 && gpsMed < 1) ? 'treadmill' : gps.length > 20 && gpsMed > 1.5 ? 'outdoor' : '?'
  return {
    file, label: file.slice(4, 22), device, mode: 'phone', secs, where,
    whereBy: `記録の where ${log.where ?? 'なし'}・GPS の速さの真ん中 ${fx(gpsMed, 1)} m/s（${gps.length} 点）`,
  }
}

function loadSensor(file: string): Mounting | string {
  const L = JSON.parse(readFileSync(join(DIR, file), 'utf8'))
  const log = L.log ?? L
  if (!log.sensors?.sec) return '腰のスマホの値がない'
  const { sensors } = currentSensorWaist(log.sensors, log.events)
  const sc: string[] = sensors.secCols ?? []
  const [it, ig, iw, ic, iv, ir] = ['t', 'wgx', 'wCad', 'cad', 'gpsV', 'run'].map((n) => sc.indexOf(n))
  if (ig < 0) return '腰の重力の向きの列（wgx〜wgz）がない'
  const toEpoch = (t: number) => log.clock.epochMs + (t * 1000 - log.clock.perfMs)
  const secs: Sec[] = []
  for (const r of sensors.sec as (number | null)[][]) {
    const g = [r[ig], r[ig + 1], r[ig + 2]]
    if (g.some((x) => typeof x !== 'number')) continue
    // 走っていた秒：腰のピッチ（wCad。11-14 から）か、足首のピッチ（cad）が線以上、または しくみが走っているとした秒（run が 1）
    const cad = iw >= 0 ? r[iw] : ic >= 0 ? r[ic] : null
    if (!((typeof cad === 'number' && cad >= RUNNING.runSpm) || (ir >= 0 && r[ir] === 1))) continue
    const ep = toEpoch(r[it] as number)
    secs.push({ epoch: ep, u: unit(g as Vec3), normal: normalAt(ep, []), gpsV: iv >= 0 ? (r[iv] as number | null) : null })
  }
  if (secs.length < 200) return `腰のスマホの走った秒が少ない（${secs.length} 秒）`
  const gv = secs.map((s) => s.gpsV).filter((v): v is number => typeof v === 'number')
  const gpsMed = med(gv)
  // gpsV は km/h（センサーランの記録の単位）
  const where = gv.length > 60 && gpsMed > 4 ? 'outdoor' : gv.length > 60 && gpsMed < 2 ? 'treadmill' : '?'
  return { file, label: file.slice(4, 23), device: 'iphone', mode: 'sensor', secs, where, whereBy: `GPS の速さの真ん中 ${fx(gpsMed, 1)} km/h（${gv.length} 秒）` }
}

// 走り始め（走った秒の HIP_REF）の向き
function refOf(m: Mounting): { u: Vec3; f?: Vec3 } {
  const xs = m.secs.slice(HIP_REF.from, HIP_REF.to)
  const u = mean3(xs.map((s) => s.u))
  if (!xs.every((s) => s.f)) return { u }
  const fh = xs.map((s) => unit(cross(cross(u, s.f!), u)))
  return { u, f: unit(cross(cross(u, mean3(fh)), u)) }
}
// 上向きの主な軸（端末の軸の名前）
const axisName = (u: Vec3) => {
  const k = [0, 1, 2].reduce((b, i) => (Math.abs(u[i]) > Math.abs(u[b]) ? i : b), 0)
  return `${u[k] > 0 ? '+' : '−'}${'xyz'[k]}`
}
// 上向き u の、基準の向き（上 ur・前 fr）からの前後・左右の傾き（度。前後：上の端が前へ倒れると正、左右：左へ倒れると正）
const tiltOf = (u: Vec3, ur: Vec3, fr: Vec3) => {
  const l = cross(ur, fr)
  return { pitch: Math.atan2(dot(u, fr), dot(u, ur)) * DEG, roll: Math.atan2(dot(u, l), dot(u, ur)) * DEG }
}

// カメラの記録（横の iPhone）：体幹の傾き（trunk）を 10秒ごとに
function cameraTrunk(): { file: string; a: number; b: number; at: (ms0: number, ms1: number) => number }[] {
  const out = []
  for (const f of readdirSync(DIR).filter((x) => /^rfc-\d{8}-\d{4}_log-.*\.json$/.test(x))) {
    const l = JSON.parse(readFileSync(join(DIR, f), 'utf8')).log
    const it = l.columns.indexOf('t')
    const itr = l.columns.indexOf('trunk')
    const iv = l.columns.indexOf('visible')
    const rows = (l.rows as number[][]).filter((r) => r[itr] > -900 && r[iv] === 1)
    const ep = rows.map((r) => l.clock.epochMs + (r[it] * 1000 - l.clock.perfMs))
    if (!rows.length) continue
    out.push({
      file: f, a: ep[0], b: ep[ep.length - 1],
      at: (ms0: number, ms1: number) => med(rows.filter((_, i) => ep[i] >= ms0 && ep[i] < ms1).map((r) => r[itr])),
    })
  }
  return out
}

it('記録から付け方の幅を出す', () => {
  if (!existsSync(DIR)) {
    console.log('記録がないので飛ばした')
    return
  }
  const files = readdirSync(DIR).filter((f) => /^rfc-(phone|sensor)-.*\.json$/.test(f)).sort()
  const used: Mounting[] = []
  const skipped: { file: string; why: string }[] = []
  for (const f of files) {
    const r = f.startsWith('rfc-phone-') ? loadPhone(f) : loadSensor(f)
    if (typeof r === 'string') skipped.push({ file: f, why: r })
    else if (r.secs.length < HIP_REF.to + 60) skipped.push({ file: f, why: `走った秒が ${r.secs.length} 秒で、走り始めの基準（${HIP_REF.from}〜${HIP_REF.to} 秒）と、そのあとの 60 秒がとれない` })
    else used.push(r)
  }
  expect(used.length).toBeGreaterThan(0)
  // 横のカメラ（トレッドミルの横に置いた iPhone）の記録と 3分以上重なる走りは、トレッドミル
  const cams = cameraTrunk()
  for (const m of used) {
    const a = m.secs[0].epoch
    const b = m.secs[m.secs.length - 1].epoch
    const c = cams.find((x) => Math.min(b, x.b) - Math.max(a, x.a) >= 180_000)
    if (c && m.where !== 'outdoor') {
      m.where = 'treadmill'
      m.whereBy += `・横のカメラの記録 ${c.file.slice(0, 17)} と重なる`
    }
  }

  say('# 記録から出した、腰のスマホの付け方の幅（sim/mount-widths.sim.ts）')
  say()
  say('sim/plan-blender-mount.md の直し②の材料。過去の走りの記録は、どれも腰のスマホを付け直した1回（2026-12-09 本人）。記録は src/modes/phone/axes.ts の currentPhoneLog・currentSensorWaist で、いまの軸の決まり（端末の x＝画面の右・y＝上の端・z＝画面から外、加速度は W3C の向き）にそろえて読んだ。')
  say(`上向き：スマホ版の記録は生の値から 1秒ごとに直近 ${PHONE.window} 秒の estimate（アプリと同じ）の up と forward。センサーランの記録は、アプリが1秒ごとに残した腰の重力の向き（wgx〜wgz。前向きはない）。` +
    `走っていた秒（ピッチ ${RUNNING.runSpm} 歩/分 以上）だけ。基準は走った秒の ${HIP_REF.from}〜${HIP_REF.to} 秒目の平均（アプリの HIP_REF と同じ区間）。`)
  say()
  say('## 使った記録・使わなかった記録')
  say()
  say('| 記録 | 端末 | 走った秒 | トレッドミル・外 | 見分けの材料 | 基準の上向き（端末の座標） | 主な軸 | 前向き |')
  say('|---|---|---|---|---|---|---|---|')
  const refs = new Map<Mounting, { u: Vec3; f?: Vec3 }>()
  for (const m of used) {
    const r = refOf(m)
    refs.set(m, r)
    say(`| ${m.file} | ${m.device === 'huawei' ? 'Huawei（Android、ウェブ）' : `iPhone（${m.mode === 'phone' ? 'スマホ版' : 'センサーラン'}）`} | ${m.secs.length} | ${m.where === 'treadmill' ? 'トレッドミル' : m.where === 'outdoor' ? '外' : '分からない'} | ${m.whereBy} | ${r.u.map((x) => fx(x, 3)).join(', ')} | ${axisName(r.u)} | ${r.f ? 'あり' : 'なし'} |`)
  }
  say()
  say('使わなかった記録：')
  say()
  for (const s of skipped) say(`- ${s.file}：${s.why}`)
  say()

  // ---- ① 付け直しごとの向きのばらつき ----
  say('## ① 付け直しごとの向きのばらつき（端末ごと）')
  say()
  say('上の端を左・右に入れ替えた形（端末の z まわり 180°）は、別の形として数え、比べるときはたたむ（その端末の最初の記録の側にそろえる）。縦・横（90°）の違いは、主な軸で分かる。')
  say('ばらつき＝その端末の記録の基準の上向きの平均から、それぞれの記録の基準の上向きまでの角度。この角度には、付け方の違いのほかに、その日の骨盤の傾き（走り方・速さ・トレッドミルか外か）の違いも入っている（分けられない）。')
  say()
  const widths: Record<string, { n: number; maxDeg: number; sdDeg: number; flips: number; classes: string[] }> = {}
  for (const dev of ['iphone', 'huawei'] as const) {
    const ms = used.filter((m) => m.device === dev)
    if (!ms.length) continue
    const u0 = refs.get(ms[0])!.u
    const folded = ms.map((m) => {
      const u = refs.get(m)!.u
      const isFlip = ang(flip(u), u0) < ang(u, u0)
      return { m, u: isFlip ? flip(u) : u, isFlip }
    })
    const um = mean3(folded.map((x) => x.u))
    say(`### ${dev === 'iphone' ? 'iPhone' : 'Huawei'}（${ms.length} 回の付け方）`)
    say()
    say('| 記録 | 主な軸 | 上の端の入れ替え（最初の記録に対して） | 平均からの角度（°） | トレッドミル・外 |')
    say('|---|---|---|---|---|')
    const ds: number[] = []
    for (const x of folded) {
      const d = ang(x.u, um)
      ds.push(d)
      say(`| ${x.m.file.slice(0, 26)} | ${axisName(refs.get(x.m)!.u)} | ${x.isFlip ? '入れ替え' : 'そのまま'} | ${fx(d)} | ${x.m.where} |`)
    }
    const sd = Math.sqrt(ds.reduce((s, d) => s + d * d, 0) / ds.length)
    widths[dev] = { n: ms.length, maxDeg: Math.max(...ds), sdDeg: sd, flips: folded.filter((x) => x.isFlip).length, classes: [...new Set(ms.map((m) => axisName(refs.get(m)!.u)))] }
    say()
    say(`- ${dev === 'iphone' ? 'iPhone' : 'Huawei'}：平均からの角度の最大 ${fx(Math.max(...ds))}°・二乗平均 ${fx(sd)}°（${ms.length} 回）。上の端の入れ替え ${widths[dev].flips}/${ms.length} 回`)
    // 前向きがある記録どうし：ひねり（上下の軸まわり）
    const wf = folded.filter((x) => refs.get(x.m)!.f)
    if (wf.length >= 2) {
      const fs = wf.map((x) => (x.isFlip ? flip(refs.get(x.m)!.f!) : refs.get(x.m)!.f!))
      const fm = unit(cross(cross(um, mean3(fs)), um))
      const yaw = fs.map((f) => Math.atan2(dot(cross(fm, unit(cross(cross(um, f), um))), um), dot(fm, unit(cross(cross(um, f), um)))) * DEG)
      say(`- 前向きがある記録（${wf.length} 回、スマホ版）の、ひねり（上下の軸まわり）の平均からの角度：${yaw.map((y) => fx(y)).join('・')}°`)
      // 端末の y（上の端）と z（画面から外）が、体のどちらを向いていたか（前向きは estimate の forward。前後の向きの決め方は仮定：signal.ts）
      for (const x of wf) {
        const r = refs.get(x.m)!
        const l = cross(r.u, r.f!)
        const dir = (v: Vec3) => {
          const c = [dot(v, r.f!), dot(v, l), dot(v, r.u)]
          const k = [0, 1, 2].reduce((b, i) => (Math.abs(c[i]) > Math.abs(c[b]) ? i : b), 0)
          return `${['前', '左', '上'][k]}${c[k] < 0 ? 'の逆' : ''}（${fx(c[k], 2)}）`
        }
        say(`  - ${x.m.file.slice(0, 26)}：上の端（端末の y）は ${dir([0, 1, 0])}、画面（端末の z）は ${dir([0, 0, 1])}、端末の x は ${dir([1, 0, 0])}`)
      }
    }
    say()
  }

  // ---- ② 走っている間のずれ ----
  say('## ② 走っている間のずれ（ふつうの区間だけ）')
  say()
  say(`走り始めの基準の上向きからの傾き（PHONE.upShiftDeg ${PHONE.upShiftDeg}° と同じ見方）。10秒ごとの真ん中（10秒のうち ふつうの区間の走った秒が 5秒以上の箱だけ）。崩しの区間（Mac の drill の記録・スマホの記録の protocol の印）は外した。止まって再開した走りでは、止まったあいだに付け直した見込みがある（分けていない）。`)
  say('飛び：となりの 10秒の箱どうしの上向きの角度（走りが続いている箱どうし。間が 30 秒より空いた箱は数えない）。')
  say()
  say('| 記録 | トレッドミル・外 | ふつうの走った秒 | 5分ごとの傾きの真ん中（°） | 傾きの最大（10秒の箱、°） | 傾きが 5° を越えた箱の割合 | 飛びの最大（°、その分） | 飛びが 3° 以上の数 | 15分あたりの傾きの増え（直線、°） |')
  say('|---|---|---|---|---|---|---|---|---|')
  const drift: { m: Mounting; maxTilt: number; maxJump: number; slope15: number; jumps3: number }[] = []
  for (const m of used) {
    const r = refs.get(m)!
    const t0 = m.secs[0].epoch
    const bins = new Map<number, Sec[]>()
    for (const s of m.secs) {
      if (!s.normal) continue
      const k = Math.floor((s.epoch - t0) / 10000)
      if (!bins.has(k)) bins.set(k, [])
      bins.get(k)!.push(s)
    }
    const bs = [...bins.entries()].filter(([, v]) => v.length >= 5).sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ k, u: mean3(v.map((s) => s.u)) }))
    const tilts = bs.map((b) => ({ min: b.k / 6, tilt: ang(b.u, r.u) }))
    const by5 = new Map<number, number[]>()
    for (const t of tilts) {
      const k = Math.floor(t.min / 5)
      if (!by5.has(k)) by5.set(k, [])
      by5.get(k)!.push(t.tilt)
    }
    const jumps: number[] = []
    const jumpAt: number[] = []
    for (let i = 1; i < bs.length; i++)
      if (bs[i].k - bs[i - 1].k <= 3) {
        jumps.push(ang(bs[i].u, bs[i - 1].u))
        jumpAt.push(bs[i].k / 6)
      }
    // 直線：傾き = a + b × 分（ふつうの区間の箱、走り始めの基準の区間のあとから）
    const late = tilts.filter((t) => t.min * 60 >= HIP_REF.to)
    const n = late.length
    const mx = late.reduce((s, t) => s + t.min, 0) / (n || 1)
    const my = late.reduce((s, t) => s + t.tilt, 0) / (n || 1)
    // 直線は、基準のあとの箱が 10 個以上・5分以上に広がっているときだけ
    const spanMin = n ? late[n - 1].min - late[0].min : 0
    const slope = n >= 10 && spanMin >= 5 ? late.reduce((s, t) => s + (t.min - mx) * (t.tilt - my), 0) / late.reduce((s, t) => s + (t.min - mx) ** 2, 0) : NaN
    const maxTilt = Math.max(...tilts.map((t) => t.tilt))
    const maxJump = jumps.length ? Math.max(...jumps) : NaN
    drift.push({ m, maxTilt, maxJump, slope15: slope * 15, jumps3: jumps.filter((j) => j >= 3).length })
    say(`| ${m.file.slice(0, 26)} | ${m.where} | ${m.secs.filter((s) => s.normal).length} | ${[...by5.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k * 5}分〜 ${fx(med(v))}`).join('・')} | ${fx(maxTilt)} | ${fx(tilts.filter((t) => t.tilt > PHONE.upShiftDeg).length / Math.max(1, tilts.length) * 100, 0)}% | ${fx(maxJump)}（${fx(jumpAt[jumps.indexOf(maxJump)], 1)}分） | ${jumps.filter((j) => j >= 3).length} | ${fx(slope * 15)} |`)
  }
  say()

  // ---- ③ カメラと並べる（トレッドミル） ----
  say('## ③ 横のカメラと同時に撮ったトレッドミルの走り：体の傾きで説明できない上向きのずれ')
  say()
  say('カメラの記録（横の iPhone、体幹の傾き trunk、見えたコマだけ）と、腰のスマホの記録を、ふつうの時刻（それぞれの記録の clock）で重ねた。重なりが 3分以上ある組だけ。' +
    '10秒ごとに、スマホの上向きの前後の傾き（前向きがあれば前後の成分、なければ傾きの角度の大きさ）と、カメラの体幹の傾きを並べ、ふつうの区間と崩しの区間を合わせて直線を当て、残りの幅を見る（崩しの区間は、体が大きく傾くので、体とスマホの関係の手がかりになる）。')
  say('限界：カメラの角度は日ごとに置き方で約 7° ずれる（同じ走りの中では落ち着いている）。骨格は腰のところでゆれが大きい。体幹の傾きは骨盤の傾きそのものではない。二つの端末の時計は ふつうの時刻（ネットの時計）で合わせただけで、1秒ほどずれうる（10秒の箱には小さい）。')
  say()
  say('| 腰のスマホの記録 | カメラの記録 | 重なり（分） | 10秒の箱 | 体幹の傾きの幅（ふつう、°） | スマホの傾きの幅（ふつう、°） | 直線の傾き（スマホ° ÷ 体幹°） | 相関 | 体で説明できない残りの幅（ふつう、5〜95%、°） |')
  say('|---|---|---|---|---|---|---|---|---|')
  const camRes: { file: string; resid: number }[] = []
  for (const m of used) {
    const a = m.secs[0].epoch
    const b = m.secs[m.secs.length - 1].epoch
    for (const c of cams) {
      const ov = Math.min(b, c.b) - Math.max(a, c.a)
      if (ov < 180_000) continue
      const r = refs.get(m)!
      const t0 = Math.max(a, c.a)
      const rows: { x: number; y: number; normal: boolean }[] = []
      for (let s = t0; s + 10_000 <= Math.min(b, c.b); s += 10_000) {
        const xs = m.secs.filter((q) => q.epoch >= s && q.epoch < s + 10_000)
        if (xs.length < 5) continue
        const tr = c.at(s, s + 10_000)
        if (!Number.isFinite(tr)) continue
        const u = mean3(xs.map((q) => q.u))
        const y = r.f ? tiltOf(u, r.u, r.f).pitch : ang(u, r.u)
        rows.push({ x: tr, y, normal: xs.filter((q) => q.normal).length >= xs.length / 2 })
      }
      if (rows.length < 10) continue
      const n = rows.length
      const mx = rows.reduce((s, q) => s + q.x, 0) / n
      const my = rows.reduce((s, q) => s + q.y, 0) / n
      const sxx = rows.reduce((s, q) => s + (q.x - mx) ** 2, 0)
      const syy = rows.reduce((s, q) => s + (q.y - my) ** 2, 0)
      const sxy = rows.reduce((s, q) => s + (q.x - mx) * (q.y - my), 0)
      const k = sxy / sxx
      const corr = sxy / Math.sqrt(sxx * syy)
      const nr = rows.filter((q) => q.normal)
      const res = nr.map((q) => q.y - my - k * (q.x - mx))
      const q5 = (xs: number[], p: number) => [...xs].sort((u, v) => u - v)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
      const span = (xs: number[]) => (xs.length ? q5(xs, 0.95) - q5(xs, 0.05) : NaN)
      camRes.push({ file: m.file, resid: span(res) })
      say(`| ${m.file.slice(0, 26)} | ${c.file.slice(0, 17)} | ${fx(ov / 60000)} | ${n}（ふつう ${nr.length}） | ${fx(span(nr.map((q) => q.x)))} | ${fx(span(nr.map((q) => q.y)))} | ${fx(k, 2)} | ${fx(corr, 2)} | ${fx(span(res))} |`)
    }
  }
  say()
  if (!camRes.length) say('- 重なる組がなかった')
  say()

  // ---- 計画の仮の幅との並び ----
  say('## 計画書の仮の幅と、記録から出した幅')
  say()
  const ip = widths.iphone
  const hw = widths.huawei
  const ds = drift.filter((d) => d.m.device === 'iphone')
  say('| 種類 | 計画書の仮の幅（3.2） | 記録から出した幅 | 出どころ |')
  say('|---|---|---|---|')
  say(`| 向き（前後・左右の傾き） | ±20° の一様 | iPhone：平均から最大 ${fx(ip?.maxDeg)}°（二乗平均 ${fx(ip?.sdDeg)}°）。Huawei：最大 ${fx(hw?.maxDeg)}°（二乗平均 ${fx(hw?.sdDeg)}°） | iPhone ${ip?.n ?? 0} 回・Huawei ${hw?.n ?? 0} 回の付け方（上の①の表の記録） |`)
  say(`| 向き（上の端の入れ替え） | なし（直し③で足す） | iPhone ${ip?.flips ?? 0}/${ip?.n ?? 0} 回・Huawei ${hw?.flips ?? 0}/${hw?.n ?? 0} 回が、最初の記録と逆 | 同じ |`)
  say(`| 向き（縦・横） | 0°・90° | 主な軸：iPhone ${ip?.classes.join('・')}、Huawei ${hw?.classes.join('・')} | 同じ |`)
  say(`| 走っている間：ゆっくり傾く | 15分で 0〜12° | iPhone：15分あたりの増え ${ds.map((d) => fx(d.slope15)).join('・')}°、傾きの最大 ${ds.map((d) => fx(d.maxTilt)).join('・')}° | iPhone ${ds.length} 回（②の表） |`)
  say(`| 走っている間：急にずれる | 1回、5〜25° | iPhone：10秒の箱どうしの飛びの最大 ${ds.map((d) => fx(d.maxJump)).join('・')}° | 同じ |`)
  say()
  writeFileSync(OUT, lines.join('\n') + '\n')
}, 1800_000)
