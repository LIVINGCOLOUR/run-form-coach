import { LAB, DRILL, readMarks, TEST1 } from './compare'
import { currentPhoneLog } from './axes'
import type { PhoneLog } from './log'
import type { PhoneMeasure } from './signal'
import { waistGait } from '../sensor/waistSit'
import { WAIST_SIT } from '../sensor/params'
import { FreeCoach, type FreeItem, type FreeLine, type FreeSec } from './free'
import { FREE } from './params'
import { MOUNT_DROP, MOUNT_NORMAL, MOUNT_SIT, MOUNT_STILL, MOUNT_STOPS } from './drill'
import { baroTable } from './baro'

// 答えつきの記録（/lab/ の腰スマホ1台の走り。drill.ts の labPlan）と崩しの撮影の、区間ごとの値の表。採点（scripts/treadmill-grade.mjs）から使う。
// Mac の drill の記録がなくても、スマホの記録の区間の印（protocol:<key>:start / end）から区間を作れる（sectionsFromMarks）。
//
// 1秒ごとの値：
//   記録の1秒ごとの値（アプリが出した、直近4秒の窓）：ピッチ・有効接地時間・上下動・ブレーキ・腰の沈み込み（sinkCm・sinkCt）・GPS の速さ
//   記録の生の値から出し直す値（センサーランの腰の iPhone の腰落ちと同じ見方。sensor/waistSit.ts の waistGait、窓は WAIST_SIT.window 秒）：
//     接地の割合（有効接地時間 ÷ 1歩の時間）・1歩ごとの上下の加速度の山（重力を含む、g）
// 比べる相手（基準）：最初の「ふつう」（normal1）の、走り始めの BASE_SKIP 秒を除いた秒の真ん中。
//   見分けの値（index）は WaistSit と同じ式：((接地の割合 ÷ 基準 − 1) ÷ sdD − (山 ÷ 基準 − 1) ÷ sdP) ÷ sdC。
//   ばらつき（sdD・sdP・sdC）は、基準の秒が WAIST_SIT.sdMinN 以上あればその走りから（決めた値の半分が下限）、なければ決めた値（WaistSit の setRef と同じ）
// 区間の始めの settle 秒は除く（窓が区間の値に入れ替わる時間と、合図から崩し始めるまで）

export const LAB_SETTLE = 8 // 区間の始めに除く秒（窓6秒 ＋ 合図から崩すまで約2秒）
export const BASE_SKIP = 60 // 最初のふつうの始めに除く秒（走り始めは速さとフォームが落ち着かない）

// 区間（時刻はふつうの時刻 ms）。kind は Mac の drill の記録（scripts/treadmill/plan.mjs）と同じ名前
export interface LabSection {
  key: string
  kind: string // normal・drill・gap（ふつうに戻す）・free（答えつきの区間のあとの自由走）・jump・prep など
  name: string
  start: number
  end: number
  after?: string // gap のとき、前の崩しの key。付け方の区間のふつう・腰を落とす（mnormal・msit）のとき、前の付け方の key
}

// 生の値は、いまの決まり（axes.ts：端末の x・y・z 軸、加速度は W3C の向き）にそろえて読む。印のない前の記録は並び・符号を直す
const unwrap = (x: unknown): PhoneLog => currentPhoneLog(((x as { log?: PhoneLog }).log ?? x) as PhoneLog)

const NAMES = [...DRILL, ...LAB, ...TEST1]
const nameOf = (key: string) => (key === 'jump1' || key === 'jump2' ? 'その場でジャンプ' : key === 'still' ? 'じっと立つ' : NAMES.find((s) => s.key === key)?.name ?? key)
// 付け方の区間（drill.ts の MOUNT_STOPS）：止まって付け直す間は mount、立つ・引き下げる間は prep、付け直したあとのふつうは mnormal、腰を落とすは drill
const MOUNT_STOP_KEYS = MOUNT_STOPS.map((m) => m.key)
const kindOf = (key: string) =>
  key === 'jump1' || key === 'jump2' ? 'jump' : key === 'still' || key === MOUNT_STILL.key || key === MOUNT_DROP.key ? 'prep' : MOUNT_STOP_KEYS.includes(key) ? 'mount' : key === MOUNT_NORMAL.key ? 'mnormal' :
  /^normal\d*$/.test(key) ? 'normal' : key === 'back' ? 'gap' : key === 'free' ? 'free' : 'drill'

// スマホの記録の区間の印から、採点の区間を作る（Mac の drill の記録の代わり）。印がなければ sections は空
export function sectionsFromMarks(file: unknown): { sections: LabSection[]; startedAt: number; jumpAt: number | null; done: boolean; stoppedAt: number | null; endedAt: number; kind: string | null } {
  const log = unwrap(file)
  const marks = readMarks(log)
  const it = log.columns.indexOf('wallMs')
  const lastRow = log.rows[log.rows.length - 1]
  const endedAt = lastRow && it >= 0 ? (lastRow[it] as number) : log.startedAt
  const T = (t: number) => log.clock.epochMs + t * 1000 - log.clock.perfMs
  const ev = (text: string) => log.events.find(([, x]) => x === text)
  const stopped = ev('protocol:stopped')
  const sections: LabSection[] = []
  let prevRun: string | undefined
  let prevMount: string | undefined
  for (const m of marks) {
    const kind = kindOf(m.key)
    const s: LabSection = { key: m.key, kind, name: nameOf(m.key), start: Math.round(m.start * 1000), end: m.end === null ? endedAt : Math.round(m.end * 1000) }
    if (kind === 'gap') s.after = prevRun
    if (kind === 'mount') prevMount = m.key
    if (m.key === MOUNT_NORMAL.key || m.key === MOUNT_SIT.key) s.after = prevMount
    if (kind === 'drill') prevRun = m.key
    sections.push(s)
  }
  const jump = sections.find((s) => s.key === 'jump1')
  return {
    sections,
    startedAt: log.startedAt,
    jumpAt: jump ? jump.start : null,
    done: !!ev('protocol:done'),
    stoppedAt: stopped ? T(stopped[0]) : null,
    endedAt,
    kind: log.events.find(([, x]) => x.startsWith('kind:'))?.[1] ?? null,
  }
}

// 1秒ごとの値
export interface LabSecond {
  T: number // ふつうの時刻 ms
  cadence: number | null
  contactMs: number | null
  bounceCm: number | null
  brakingMs: number | null
  sinkCm: number | null
  sinkCt: number | null
  kmh: number | null // GPS のならした速さ（外だけ）
  duty: number | null // 接地の割合（生の値から WAIST_SIT.window 秒の窓で出し直した値）
  peakG: number | null // 1歩ごとの上下の加速度の山（g、同じ窓）
}

export function labSeconds(file: unknown): LabSecond[] {
  const log = unwrap(file)
  const c = log.columns
  const [it, ix, iy, iz, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => c.indexOf(n))
  const raw: PhoneMeasure[] = log.rows.map((r) => ({ t: r[it] as number, ax: r[ix] as number, ay: r[iy] as number, az: r[iz] as number, gx: r[gx] ?? undefined, gy: r[gy] ?? undefined, gz: r[gz] ?? undefined }))
  const sc = log.secondColumns
  const k = (n: string) => sc.indexOf(n)
  const [st, sw, scad, sct, sbo, sbr, ssk, sskt, ssp] = ['t', 'wallMs', 'cadence', 'contactMs', 'bounceCm', 'brakingMs', 'sinkCm', 'sinkCt', 'speed'].map(k)
  const val = (r: (number | null)[], i: number) => (i < 0 ? null : r[i] ?? null)
  const out: LabSecond[] = []
  let a = 0
  let b = 0
  for (const r of log.seconds) {
    const t = r[st] as number
    // 直近 window 秒の生の値
    while (b < raw.length && raw[b].t <= t) b++
    while (a < b && raw[a].t < t - WAIST_SIT.window) a++
    const g = b - a > 50 ? waistGait(raw.slice(a, b)) : null
    const kmh = val(r, ssp)
    out.push({
      T: r[sw] as number,
      cadence: val(r, scad),
      contactMs: val(r, sct),
      bounceCm: val(r, sbo),
      brakingMs: val(r, sbr),
      sinkCm: val(r, ssk),
      sinkCt: val(r, sskt),
      kmh: kmh === null ? null : kmh * 3.6,
      duty: g?.duty ?? null,
      peakG: g?.peakG ?? null,
    })
  }
  return out
}

const median = (xs: (number | null)[]) => {
  const s = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((p, q) => p - q)
  if (!s.length) return null
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const sdOf = (xs: number[]) => {
  const m = xs.reduce((p, q) => p + q, 0) / xs.length
  return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length)
}

// 比べる相手（基準）
export interface LabBase {
  from: string // 何から作ったか
  n: number
  cadence: number | null
  contactMs: number | null
  bounceCm: number | null
  brakingMs: number | null
  sinkCm: number | null
  kmh: number | null
  duty: number | null
  peakG: number | null
  sdD: number
  sdP: number
  sdC: number
  fixedSd: boolean
}

const inside = (secs: LabSecond[], s: LabSection, skipSec: number) => secs.filter((x) => x.T >= s.start + skipSec * 1000 && x.T < s.end)

export function labBase(secs: LabSecond[], sections: LabSection[]): LabBase | null {
  const n1 = sections.find((s) => s.key === 'normal1')
  const xs = n1 ? inside(secs, n1, Math.min(BASE_SKIP, (n1.end - n1.start) / 2000)) : sections.filter((s) => s.kind === 'normal').flatMap((s) => inside(secs, s, LAB_SETTLE))
  return labBaseOf(xs, n1 ? `最初のふつう（始めの${Math.round(Math.min(BASE_SKIP, (n1.end - n1.start) / 2000))}秒を除く）` : 'ふつうの区間すべて')
}

// 選んだ秒から基準を作る（from は何から作ったかの説明。時刻で区間を決めた採点〔atSegments.ts〕からも使う）
export function labBaseOf(xs: LabSecond[], from: string): LabBase | null {
  if (!xs.length) return null
  const duty = median(xs.map((x) => x.duty))
  const peakG = median(xs.map((x) => x.peakG))
  const P = WAIST_SIT
  const both = xs.filter((x) => x.duty !== null && x.peakG !== null)
  const enough = duty !== null && peakG !== null && both.length >= P.sdMinN
  let sdD = P.sdDuty
  let sdP = P.sdPeak
  let sdC = P.sdComb
  if (enough) {
    const dr = both.map((x) => x.duty! / duty! - 1)
    const pr = both.map((x) => x.peakG! / peakG! - 1)
    sdD = Math.max(sdOf(dr), P.sdDuty / 2)
    sdP = Math.max(sdOf(pr), P.sdPeak / 2)
    sdC = Math.max(sdOf(dr.map((d, i) => d / sdD - pr[i] / sdP)), 0.5)
  }
  return {
    from,
    n: xs.length,
    cadence: median(xs.map((x) => x.cadence)),
    contactMs: median(xs.map((x) => x.contactMs)),
    bounceCm: median(xs.map((x) => x.bounceCm)),
    brakingMs: median(xs.map((x) => x.brakingMs)),
    sinkCm: median(xs.map((x) => x.sinkCm)),
    kmh: median(xs.map((x) => x.kmh)),
    duty,
    peakG,
    sdD,
    sdP,
    sdC,
    fixedSd: !enough,
  }
}

// その秒の見分けの値と、決まり（WAIST_SIT の line、または接地の割合 dutyPct 以上かつ山 peakPct 以下）を満たしたか
const indexOf = (x: LabSecond, b: LabBase) =>
  x.duty === null || x.peakG === null || b.duty === null || b.peakG === null ? null : ((x.duty / b.duty - 1) / b.sdD - (x.peakG / b.peakG - 1) / b.sdP) / b.sdC
const ruleOf = (x: LabSecond, b: LabBase) => {
  const i = indexOf(x, b)
  if (i === null) return null
  const d = (x.duty! / b.duty! - 1) * 100
  const p = (x.peakG! / b.peakG! - 1) * 100
  return i >= WAIST_SIT.line || (d >= WAIST_SIT.dutyPct && p <= WAIST_SIT.peakPct)
}

export interface LabRow {
  label: string
  kind: string
  sec: number // 区間の長さ
  n: number // 値を見た秒
  v: Omit<LabBase, 'from' | 'n' | 'sdD' | 'sdP' | 'sdC' | 'fixedSd'> & { sinkCt: number | null }
  index: number | null // 見分けの値の真ん中
  rule: number | null // 決まりを満たした秒の割合
  near: { duty: number | null; peakG: number | null; sinkCm: number | null } | null // 前後のふつう（戻し）の真ん中
}

const valuesOf = (xs: LabSecond[]) => ({
  cadence: median(xs.map((x) => x.cadence)),
  contactMs: median(xs.map((x) => x.contactMs)),
  bounceCm: median(xs.map((x) => x.bounceCm)),
  brakingMs: median(xs.map((x) => x.brakingMs)),
  sinkCm: median(xs.map((x) => x.sinkCm)),
  sinkCt: median(xs.map((x) => x.sinkCt)),
  kmh: median(xs.map((x) => x.kmh)),
  duty: median(xs.map((x) => x.duty)),
  peakG: median(xs.map((x) => x.peakG)),
})
export const labRow = (label: string, kind: string, sec: number, xs: LabSecond[], b: LabBase | null, nearXs: LabSecond[] | null): LabRow => {
  const idx = b ? xs.map((x) => indexOf(x, b)) : []
  const rules = b ? xs.map((x) => ruleOf(x, b)).filter((r): r is boolean => r !== null) : []
  const nv = nearXs && nearXs.length ? valuesOf(nearXs) : null
  return {
    label,
    kind,
    sec,
    n: xs.length,
    v: valuesOf(xs),
    index: median(idx),
    rule: rules.length ? rules.filter(Boolean).length / rules.length : null,
    near: nv ? { duty: nv.duty, peakG: nv.peakG, sinkCm: nv.sinkCm } : null,
  }
}

const SHOWN = ['normal', 'drill', 'gap', 'speed', 'moved', 'free', 'mnormal']

// 区間ごとの行と、同じ崩し（key）をまとめた行
export function labRows(secs: LabSecond[], sections: LabSection[], settle = LAB_SETTLE): { base: LabBase | null; rows: LabRow[]; groups: LabRow[] } {
  const base = labBase(secs, sections)
  const shown = sections.filter((s) => SHOWN.includes(s.kind))
  const rows = shown.map((s, i) => {
    const xs = inside(secs, s, Math.min(settle, (s.end - s.start) / 2000))
    // 崩しの前後のふつう（戻し・ふつう）。外では道や速さが少しずつ変わるので、近くのふつうとも比べる
    let near: LabSecond[] | null = null
    if (s.key === MOUNT_SIT.key) {
      // 付け方の区間の腰を落とす：同じ付け方のすぐ前のふつう（付け直したあと）だけと比べる（次のふつうは別の付け方）
      const prev = shown.slice(0, i).reverse().find((x) => x.key === MOUNT_NORMAL.key)
      near = prev ? inside(secs, prev, Math.min(settle, (prev.end - prev.start) / 2000)) : null
    } else if (s.kind === 'drill') {
      const prev = shown.slice(0, i).reverse().find((x) => x.kind === 'gap' || x.kind === 'normal')
      const next = shown.slice(i + 1).find((x) => x.kind === 'gap' || x.kind === 'normal')
      near = [prev, next].filter((x): x is LabSection => !!x).flatMap((x) => (x.key === 'normal1' ? inside(secs, { ...x, start: Math.max(x.start, x.end - 60_000) }, 0) : inside(secs, x, Math.min(settle, (x.end - x.start) / 2000))))
    }
    const label = s.kind === 'gap' ? `${s.name}（${s.after ? nameOf(s.after) : ''}のあと）` : s.after && (s.kind === 'mnormal' || s.key === MOUNT_SIT.key) ? `${s.name}：${nameOf(s.after)}` : s.name
    return labRow(label, s.kind, (s.end - s.start) / 1000, xs, base, near)
  })
  // 同じ崩しをまとめる（繰り返した区間の秒を合わせる）。ふつう・戻しは1つにまとめる。自由走は別の行。
  // 付け方の区間（付け直したあとのふつう・腰を落とす）は、付け方が区間ごとに違うのでまとめない
  const keys: string[] = []
  for (const s of shown.filter((x) => x.kind !== 'mnormal' && x.key !== MOUNT_SIT.key)) {
    const k = s.kind === 'drill' || s.kind === 'free' ? s.key : 'ふつう'
    if (!keys.includes(k)) keys.push(k)
  }
  const groups = keys.map((k) => {
    const ss = shown.filter((s) => s.kind !== 'mnormal' && s.key !== MOUNT_SIT.key).filter((s) => (k === 'ふつう' ? s.kind !== 'drill' && s.kind !== 'free' : s.key === k))
    const xs = ss.flatMap((s) => (s.key === 'normal1' && base ? inside(secs, s, Math.min(BASE_SKIP, (s.end - s.start) / 2000)) : inside(secs, s, Math.min(settle, (s.end - s.start) / 2000))))
    const label = k === 'ふつう' ? 'ふつう（ふつう・戻しすべて）' : k === 'free' ? nameOf(k) : `${nameOf(k)}（${ss.length}回）`
    return labRow(label, k === 'ふつう' ? 'normal' : k === 'free' ? 'free' : 'drill', ss.reduce((a, s) => a + (s.end - s.start) / 1000, 0), xs, base, null)
  })
  return { base, rows, groups }
}

// ---- 表（Markdown） ----

const f = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d))
const pc = (x: number | null, b: number | null | undefined) => (x === null || b === null || b === undefined || !b ? '—' : `${x / b - 1 >= 0 ? '+' : '−'}${Math.abs((x / b - 1) * 100).toFixed(1)}%`)
const sg = (x: number | null, d = 2) => (x === null || !Number.isFinite(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`)
const df = (x: number | null, b: number | null | undefined, d = 2) => (x === null || b === null || b === undefined ? '—' : `${x - b >= 0 ? '+' : '−'}${Math.abs(x - b).toFixed(d)}`)
const KIND_NAME: Record<string, string> = { normal: 'ふつう', drill: '崩し', gap: '戻し', speed: '速さを変える', moved: '動かしたあと', free: '自由走', mnormal: '付け直したあと' }

// 表の説明・基準の1行・値の表・基準からの変わりの表（時刻で区間を決めた採点〔atSegments.ts〕からも使う）
export const labValueNote = (outdoor: boolean, hasSink: boolean) =>
  `ピッチ・有効接地時間・上下動・ブレーキ・腰の沈み込みは、アプリが記録した1秒ごとの値（直近4秒の窓）。` +
  `接地の割合（有効接地時間 ÷ 1歩の時間）と上下の加速度の山（重力を含む、1歩ごとのいちばん大きい値の真ん中、g）は、生の値から ${WAIST_SIT.window} 秒の窓で出し直した値（センサーランの腰の iPhone の腰落ち〔WAIST_SIT〕と同じ見方）。` +
  `${outdoor ? '外の記録なので、GPS の速さ（km/h）も出す。速さが基準から大きく違う区間は、ほかの値も速さで変わっている。' : 'トレッドミル（速さは一定とみなす）の記録。'}` +
  `${hasSink ? '' : '腰の沈み込みは、2026-11-17 より前の記録にはない。'}`

export const labBaseLine = (base: LabBase, outdoor: boolean) =>
  `比べる相手（基準）：${base.from}の ${base.n} 秒。ピッチ ${f(base.cadence)} 歩/分・有効接地時間 ${f(base.contactMs, 0)} ms・接地の割合 ${f(base.duty, 3)}・山 ${f(base.peakG, 2)} g・腰の沈み込み ${f(base.sinkCm)} cm・上下動 ${f(base.bounceCm)} cm・ブレーキ ${f(base.brakingMs, 2)} m/s${outdoor ? `・速さ ${f(base.kmh)} km/h` : ''}。` +
  `見分けの値のばらつき ${base.fixedSd ? `は決めた値（基準の秒が ${WAIST_SIT.sdMinN} より少ない）` : 'はこの走りの基準から'}：接地の割合 ${f(base.sdD * 100)}%・山 ${f(base.sdP * 100)}%・合わせて ${f(base.sdC, 2)}。` +
  `決まり：見分けの値 ≥ ${WAIST_SIT.line}、または接地の割合 +${WAIST_SIT.dutyPct}% 以上かつ山 ${WAIST_SIT.peakPct}% 以下（WAIST_SIT。記録だけで、声にはしていない）`

export const labValueTable = (rows: LabRow[], outdoor: boolean): string[] => [
  `| 区間 | 種類 | 長さ | 秒 | ${outdoor ? '速さ km/h | ' : ''}ピッチ 歩/分 | 有効接地時間 ms | 接地の割合 | 山 g | 腰の沈み込み cm | 沈み込みの接地 ms | 上下動 cm | ブレーキ m/s |`,
  `|---|---|---|---|${outdoor ? '---|' : ''}---|---|---|---|---|---|---|---|`,
  ...rows.map((r) => `| ${r.label} | ${KIND_NAME[r.kind] ?? r.kind} | ${f(r.sec, 0)}秒 | ${r.n} | ${outdoor ? `${f(r.v.kmh)} | ` : ''}${f(r.v.cadence)} | ${f(r.v.contactMs, 0)} | ${f(r.v.duty, 3)} | ${f(r.v.peakG, 2)} | ${f(r.v.sinkCm)} | ${f(r.v.sinkCt, 0)} | ${f(r.v.bounceCm)} | ${f(r.v.brakingMs, 2)} |`),
]

// baseOf：行ごとの比べる相手（ふつうは全部の行で同じ基準）。near：r.near と比べる列の見出し（なければ列を出さない）
export function labChangeTable(title: string, list: LabRow[], baseOf: (i: number) => LabBase | null, outdoor: boolean, near?: string): string[] {
  const out = [title, '', `| 区間 | 秒 | ${outdoor ? '速さ | ' : ''}接地の割合 | 山 | 見分けの値 | 決まりを満たした秒 | 腰の沈み込み | 有効接地時間 | 上下動 | ブレーキ m/s | ピッチ |${near ? ` ${near}：接地の割合・山・沈み込み |` : ''}`]
  out.push(`|---|---|${outdoor ? '---|' : ''}---|---|---|---|---|---|---|---|---|${near ? '---|' : ''}`)
  list.forEach((r, i) => {
    const base = baseOf(i)
    const nb = r.near
    const nc = near ? ` ${nb ? `${pc(r.v.duty, nb.duty)}・${pc(r.v.peakG, nb.peakG)}・${pc(r.v.sinkCm, nb.sinkCm)}` : ''} |` : ''
    out.push(`| ${r.label} | ${r.n} | ${outdoor ? `${pc(r.v.kmh, base?.kmh)} | ` : ''}${pc(r.v.duty, base?.duty)} | ${pc(r.v.peakG, base?.peakG)} | ${sg(r.index)} | ${r.rule === null ? '—' : `${Math.round(r.rule * 100)}%`} | ${pc(r.v.sinkCm, base?.sinkCm)} | ${pc(r.v.contactMs, base?.contactMs)} | ${pc(r.v.bounceCm, base?.bounceCm)} | ${df(r.v.brakingMs, base?.brakingMs)} | ${pc(r.v.cadence, base?.cadence)} |${nc}`)
  })
  out.push('')
  return out
}

export function labReport(file: unknown, sections: LabSection[], opts: { settle?: number; title?: string } = {}): string {
  const settle = opts.settle ?? LAB_SETTLE
  const log = unwrap(file)
  const secs = labSeconds(file)
  const { base, rows, groups } = labRows(secs, sections, settle)
  const out: string[] = []
  const p = (s = '') => out.push(s)
  const outdoor = log.where === 'outdoor'
  const hasSink = secs.some((x) => x.sinkCm !== null)
  p(`## ${opts.title ?? '区間ごとの値（スマホ版。腰の沈み込み・接地・上下の加速度の山・ブレーキ・上下動・ピッチ）'}`)
  p()
  p(`値は区間の中の1秒の値の真ん中。区間の始めの ${settle} 秒は除いた（\`--settle\`）。${labValueNote(outdoor, hasSink)}`)
  p()
  if (!base) {
    p('比べる相手（ふつうの区間）の値がない。')
    p()
  } else {
    p(labBaseLine(base, outdoor))
    p()
  }
  p('### 値（真ん中）')
  p()
  out.push(...labValueTable(rows, outdoor))
  p()
  if (base) {
    out.push(...labChangeTable('### 基準からの変わり（区間ごと）', rows, () => base, outdoor, '前後のふつうから'))
    out.push(...labChangeTable('### 基準からの変わり（同じ崩しをまとめて）', groups, () => base, outdoor))
    p('見分けの値：腰落ちで正（接地の割合が増え、山が下がる）、弾むで負。ブレーキは基準との差（m/s）。「前後のふつうから」は、その崩しのすぐ前と後のふつう（戻し）の真ん中からの変わり（外で道や速さが少しずつ変わっても比べられるように）' +
      (sections.some((s) => s.kind === 'mount') ? '。付け方の区間の腰を落とすは、同じ付け方のすぐ前のふつう（付け直したあと）からの変わり' : ''))
    p()
  }
  const mt = labMount(file, sections)
  if (mt.length) {
    p('### 付け方の区間（止まって付け直すごと）')
    p()
    p('向きの変わり：付け直したあとの「じっと立つ」10秒（始めの3秒を除く）の重力の向きが、前の立つ間・最初の立つ間（走る前）から何度変わったか。' +
      'ばね：「引き下げて放す」で放した直後の上下の揺れの、周波数（Hz、1秒の窓の大きさの山）と減衰の割合（揺れの山の減り方）。3回の真ん中。' +
      `記録は1秒に約60回なので、作った揺れで確かめたのは 4〜17Hz（減衰の割合 0.1〜0.25）。それより高い・減衰の大きい揺れは出せない（試しの見方。実機で確かめていない）。細かい回転は、付け直したあとのふつうの記録の gyroHf の真ん中（rad/s）。`)
    p()
    p('| 付け方 | 向きの変わり（前の立つ間から） | 向きの変わり（最初の立つ間から） | ばねの周波数 Hz | 減衰の割合 | 引き下げを見つけた回数 | 細かい回転 gyroHf |')
    p('|---|---|---|---|---|---|---|')
    for (const r of mt) p(`| ${r.name} | ${f(r.degPrev)}° | ${f(r.degFirst)}° | ${f(r.hz)} | ${f(r.zeta, 2)} | ${r.drops} | ${f(r.gyroHf, 2)} |`)
    p()
  }
  // 気圧計の高さ（iPhone アプリの記録だけ。baro.ts）
  out.push(...baroTable(log, sections))
  return out.join('\n')
}

// ---- 自由走の試しの声を、記録に通し直す（free.ts） ----
// 答えつきの区間で線を作り、自由走（区間の key 'free'。なければ最後の崩しのあとの、いちばん長いふつう）の秒で、声が出たはずかを数える。
// アプリの中と同じ FreeCoach に、記録の1秒ごとの値（ピッチ・上下動・ブレーキ）と、生の値から出し直した接地の割合・山を渡す。
// 判定してよい秒：アプリが値を出した秒（走っている）・付け方の問題（腰以外・ずれた）がない・スマホの上向きが最初のふつうの向きから PHONE.upShiftDeg 以内（free.ts）。
// 外の記録は GPS の速さも渡す（treadmill を付けると渡さない。2026-11-09 のように、トレッドミルで外を選んで走った記録のため）。
// alias：古い記録の区間の key を、答えつきの記録の key に読み替える（2026-11-09 の腰を落とす sit → sitmid、ふつうに戻す gap → back）

export interface FreeReplay {
  lines: FreeLine[]
  base: FreeCoach['base']
  free: LabSection | null
  freeSec: number // 自由走の秒
  judgedSec: number // そのうち判定した秒（走っていて、止まったあと・速さが外れたあとの待ちも過ぎた秒）
  cues: { T: number; item: FreeItem; value: number; line: number }[]
  logged: { lines: string[]; cues: string[] } // 記録に残っている free:line・free:cue（アプリで走ったとき）
}

export function freeReplay(file: unknown, sections: LabSection[], o: { treadmill?: boolean; alias?: Record<string, string>; p?: typeof FREE } = {}): FreeReplay {
  const log = unwrap(file)
  const secs = labSeconds(file)
  const sc = log.secondColumns
  const k = (n: string) => sc.indexOf(n)
  const [iMount, iUx, iUy, iUz, iSpeed] = ['mount', 'upX', 'upY', 'upZ', 'speed'].map(k)
  const ups = log.seconds.map((r) => (iUx < 0 || r[iUx] === null ? null : ([r[iUx], r[iUy], r[iUz]] as [number, number, number])))
  const mounts = log.seconds.map((r) => (iMount < 0 ? 0 : (r[iMount] ?? 0)))
  const speeds = log.seconds.map((r) => (iSpeed < 0 ? null : (r[iSpeed] ?? null)))
  const outdoor = log.where === 'outdoor' && !o.treadmill
  const alias = (key: string, kind: string) => o.alias?.[key] ?? (kind === 'gap' ? 'back' : key)
  const drills = sections.filter((s) => s.kind === 'drill')
  const lastDrill = drills.length ? Math.max(...drills.map((s) => s.end)) : -Infinity
  const free = sections.find((s) => s.key === 'free') ?? [...sections].filter((s) => s.kind === 'normal' && s.start >= lastDrill).sort((a, b) => b.end - b.start - (a.end - a.start))[0] ?? null
  const coach = new FreeCoach(o.p)
  const cues: FreeReplay['cues'] = []
  let freeSec = 0
  let built = false
  secs.forEach((x, i) => {
    const judged = mounts[i] !== 1 && mounts[i] !== 3
    const s: FreeSec = { t: x.T / 1000, judged, stopped: x.cadence === null, up: ups[i], cadence: x.cadence, bounceCm: x.bounceCm, brakingMs: x.brakingMs, duty: x.duty, peakG: x.peakG, speed: outdoor ? speeds[i] : null }
    if (free && x.T >= free.start) {
      if (x.T >= free.end) return
      if (!built) {
        coach.build()
        built = true
      }
      freeSec++
      const c = coach.judge(s)
      if (c) cues.push({ T: x.T, item: c.item, value: c.value, line: c.line })
      return
    }
    const sec = sections.find((z) => z !== free && ['normal', 'drill', 'gap'].includes(z.kind) && x.T >= z.start && x.T < z.end)
    if (sec) coach.learn(alias(sec.key, sec.kind), (x.T - sec.start) / 1000, s)
  })
  if (!built) coach.build()
  const ev = (re: RegExp) => log.events.filter(([, t]) => re.test(t)).map(([, t]) => t)
  return { lines: coach.lines, base: coach.base, free, freeSec, judgedSec: coach.checked, cues, logged: { lines: ev(/^free:line /), cues: ev(/^free:cue /) } }
}

const ITEM_NAME: Record<FreeItem, string> = { cadence: 'ピッチの下がり %', sit: '腰落ちの見分けの値', over: 'ブレーキの増え m/s', bounce: '上下動の増え %' }
const WHY: Record<FreeLine['why'], string> = { ok: '', noBase: '基準（最初のふつう）の秒が足りない', few: '崩しの区間の秒が足りない（FREE.minCrit より少ない・走っていない）', overlap: '崩しがふつうと分かれなかった', normalOver: 'ふつうでも線を越えていた' }

export function freeReport(r: FreeReplay): string {
  const out: string[] = []
  const p = (s = '') => out.push(s)
  const f2 = (x: number | null) => (x === null ? '—' : x.toFixed(2))
  p('## 自由走の試しの声（腰のスマホだけ。free.ts に通し直した）')
  p()
  p(`線は、答えつきの区間で作った（ふつうの上の端〔${Math.round(FREE.normalQ * 100)}% の分位〕と、わざとの崩しの真ん中の間の真ん中）。${r.free ? `自由走（${r.free.name}）の記録のある ${r.freeSec} 秒のうち、判定した秒 ${r.judgedSec}（止まったあと・速さが外れたあとの待ちを除く）` : '自由走の区間がない'}`)
  p()
  p('| 項目 | 線 | ふつうの上の端 | 崩しの真ん中 | 秒（ふつう / 崩し） | 声 | 線を作れなかったわけ |')
  p('|---|---|---|---|---|---|---|')
  for (const l of r.lines) p(`| ${ITEM_NAME[l.item]} | ${f2(l.line)} | ${f2(l.normalHi)} | ${f2(l.crit)} | ${l.nNormal} / ${l.nCrit} | ${l.line === null ? '—' : `${r.cues.filter((c) => c.item === l.item).length}回`} | ${WHY[l.why]} |`)
  p()
  if (r.cues.length) {
    const t0 = r.free?.start ?? 0
    p(`自由走で出たはずの声：${r.cues.map((c) => `${Math.floor((c.T - t0) / 60000)}分${String(Math.round(((c.T - t0) % 60000) / 1000)).padStart(2, '0')}秒 ${c.item}（${c.value.toFixed(2)}）`).join('、')}`)
    p()
  }
  if (r.logged.lines.length || r.logged.cues.length) {
    p(`記録にある線と声（アプリで走ったとき）：${[...r.logged.lines, ...r.logged.cues].map((x) => `\`${x}\``).join('、')}`)
    p()
  }
  return out.join('\n')
}

// ---- 付け方の区間（drill.ts の MOUNT_STOPS。計画は sim/plan-blender-mount.md の 6） ----
// 止まって付け直すごとに：じっと立つ間の重力の向きの変わり（度）、引き下げて放した揺れの周波数と減衰、付け直したあとのふつうの細かい回転（gyroHf）
export interface LabMountRow {
  key: string
  name: string
  degPrev: number | null // 前の立つ間からの向きの変わり（度）
  degFirst: number | null // 最初の立つ間（走る前の still）からの向きの変わり（度）
  hz: number | null // 引き下げて放した揺れの周波数（Hz、見つけた回の真ん中）
  zeta: number | null // 減衰の割合（同じ）
  drops: number // 引き下げを見つけた回数
  gyroHf: number | null // 付け直したあとのふつうの gyroHf の真ん中（rad/s）
}
type V3 = [number, number, number]
const STILL_SKIP = 3 // 立つ間の始めに除く秒（言葉と、立ち止まるまで）
const angleDeg = (a: V3, b: V3) => {
  const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI
}
const median0 = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null
}

// 放した揺れの周波数と減衰（試しの見方）：上向きの加速度（重力を引く）を 60Hz に並べ直し、0.25秒の移動平均を引いてから、
// 大きく振れた時刻を3つまで（1.5秒以上あけて）選び、その後 1秒の窓で、窓をかけた大きさの山（3〜28Hz）を周波数に、
// 山の高さ（正の向き）の減り方（対数の直線の傾き）を減衰の割合にする
export function dropOscillation(ms: { t: number; a: V3 }[], up: V3, fs = 60): { hz: number | null; zeta: number | null; drops: number } {
  if (ms.length < fs) return { hz: null, zeta: null, drops: 0 }
  const n = Math.hypot(...up)
  const u: V3 = [up[0] / n, up[1] / n, up[2] / n]
  const t0 = ms[0].t
  const t1 = ms[ms.length - 1].t
  const N = Math.floor((t1 - t0) * fs)
  const x = new Float64Array(N)
  let j = 0
  for (let i = 0; i < N; i++) {
    const t = t0 + i / fs
    while (j + 1 < ms.length - 1 && ms[j + 1].t <= t) j++
    const a = ms[j]
    const b = ms[Math.min(j + 1, ms.length - 1)]
    const w = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0
    const v = [0, 1, 2].map((k) => a.a[k] + (b.a[k] - a.a[k]) * w)
    x[i] = v[0] * u[0] + v[1] * u[1] + v[2] * u[2]
  }
  const h = Math.round(0.125 * fs)
  const y = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - h); k <= Math.min(N - 1, i + h); k++) {
      s += x[k]
      c++
    }
    y[i] = x[i] - s / c
  }
  const absY = Array.from(y, Math.abs)
  const noise = median0(absY) ?? 0
  const order = absY.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0])
  const picks: number[] = []
  for (const [v, i] of order) {
    if (v < Math.max(4 * noise, 1)) break
    if (picks.every((p) => Math.abs(p - i) >= 1.5 * fs)) picks.push(i)
    if (picks.length === 3) break
  }
  const hzs: number[] = []
  const zs: number[] = []
  const L = Math.round(1.0 * fs)
  for (const i0 of picks) {
    if (i0 + L > N) continue
    const seg = Array.from(y.slice(i0, i0 + L))
    // 周波数：窓（ハン）をかけた大きさの山
    let best = 0
    let bestF = NaN
    for (let fq = 3; fq <= Math.min(28, fs / 2 - 1); fq += 0.1) {
      let re = 0
      let im = 0
      for (let k = 0; k < L; k++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (L - 1))
        re += seg[k] * w * Math.cos((2 * Math.PI * fq * k) / fs)
        im -= seg[k] * w * Math.sin((2 * Math.PI * fq * k) / fs)
      }
      const m = re * re + im * im
      if (m > best) {
        best = m
        bestF = fq
      }
    }
    if (Number.isFinite(bestF)) hzs.push(bestF)
    // 減衰：正の向きの山（前後より大きい点）の高さの対数を、山の番号で直線に合わせた傾き δ から ζ ＝ δ ÷ √(4π² ＋ δ²)
    const peaks: number[] = []
    for (let k = 1; k + 1 < L; k++) if (seg[k] > seg[k - 1] && seg[k] >= seg[k + 1] && seg[k] > 2 * noise) peaks.push(seg[k])
    if (peaks.length >= 3) {
      const ln = peaks.slice(0, 5).map(Math.log)
      const nP = ln.length
      const mx = (nP - 1) / 2
      const my = ln.reduce((p, q) => p + q, 0) / nP
      let sxy = 0
      let sxx = 0
      ln.forEach((v, k) => {
        sxy += (k - mx) * (v - my)
        sxx += (k - mx) ** 2
      })
      const delta = -sxy / sxx
      if (delta > 0) zs.push(delta / Math.sqrt(4 * Math.PI * Math.PI + delta * delta))
    }
  }
  return { hz: median0(hzs), zeta: median0(zs), drops: picks.length }
}

export function labMount(file: unknown, sections: LabSection[]): LabMountRow[] {
  const stops = sections.filter((s) => s.kind === 'mount')
  if (!stops.length) return []
  const log = unwrap(file)
  const c = log.columns
  const [it, ix, iy, iz] = ['t', 'ax', 'ay', 'az'].map((n) => c.indexOf(n))
  const T = (t: number) => log.clock.epochMs + t * 1000 - log.clock.perfMs
  const raw = log.rows.map((r) => ({ T: T(r[it] as number), t: r[it] as number, a: [r[ix] as number, r[iy] as number, r[iz] as number] as V3 }))
  const between = (s: number, e: number) => raw.filter((x) => x.T >= s && x.T < e && x.a.every(Number.isFinite))
  const meanOf = (xs: { a: V3 }[]): V3 | null => (xs.length ? ([0, 1, 2].map((k) => xs.reduce((p, q) => p + q.a[k], 0) / xs.length) as V3) : null)
  const stillUp = (s: LabSection) => meanOf(between(s.start + STILL_SKIP * 1000, s.end))
  const first = sections.find((s) => s.key === 'still')
  const firstUp = first ? stillUp(first) : null
  let prevUp = firstUp
  const sc = log.secondColumns
  const [st, sg2] = ['wallMs', 'gyroHf'].map((n) => sc.indexOf(n))
  const out: LabMountRow[] = []
  for (const m of stops) {
    const still = sections.find((s) => s.key === MOUNT_STILL.key && s.start >= m.start)
    const drop = sections.find((s) => s.key === MOUNT_DROP.key && s.start >= m.start)
    const normal = sections.find((s) => s.key === MOUNT_NORMAL.key && s.start >= m.start)
    const up = still ? stillUp(still) : null
    const osc = drop && up ? dropOscillation(between(drop.start, drop.end).map((x) => ({ t: x.t, a: x.a })), up) : { hz: null, zeta: null, drops: 0 }
    const hf = normal && st >= 0 && sg2 >= 0 ? median0(log.seconds.filter((r) => (r[st] as number) >= normal.start + LAB_SETTLE * 1000 && (r[st] as number) < normal.end).map((r) => r[sg2] ?? NaN)) : null
    out.push({ key: m.key, name: m.name, degPrev: up && prevUp ? angleDeg(up, prevUp) : null, degFirst: up && firstUp ? angleDeg(up, firstUp) : null, hz: osc.hz, zeta: osc.zeta, drops: osc.drops, gyroHf: hf })
    if (up) prevUp = up
  }
  return out
}

// 時刻で区間を決めた採点（atSegments.ts）から使う：区間の名前（drill.ts の key から）と、記録の読み方と、真ん中
export { nameOf as labStepName, unwrap as labLog, median as labMedian }
