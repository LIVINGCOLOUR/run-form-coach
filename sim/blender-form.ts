// 仮想実験の材料（崩れた走り）：研究データ（RBDS）のふつうの走りから、同じ人・同じ速さのまま、接地・力の山・ピッチを論文などの比で変えた走りと、着地を前に出した走りを作る。
// 走り方の名前は入れた変化そのもの（例：接地 +7%・力の山 −16%）で、本物の崩れた走りではない
// 作ったものは sim/blender/body.py（ik のかたち）に渡して Blender の体を動かす。使うのは sim/blender-form.sim.ts
//
// 考え方（骨盤を一定の量だけ下げるのではなく、接地と空中の時間と、床反力〔＝重心の動き〕の形そのものを変える）：
//   1. 1歩ずつ、床反力の接地（50N を超える間）を、左右どちらの足かに分ける（接地の真ん中で、足裏の点が低いほうの足）
//   2. 1歩の時間 T（着地から次の着地）は、ピッチの比 fp で T ÷ fp にする（論文でピッチが変わらない崩れは fp = 1）。
//      接地の時間を、論文の比 rc で tc × rc にする（足を前には、着地だけ前へ出したぶん長くする）。空中は残り（T ÷ fp − tc × rc）で、接地とピッチから算数で決まる（独立の値ではない）。
//      ピッチを下げる（fp < 1）と時刻が延びるので、記録の外に出る終わりのほうの接地は使わない
//   3. 新しい床反力：元の床反力（上下・前後）を、時間の伸び縮み w(t) で読み直す（力積の累計で読むので、1歩の力積は元とちょうど同じ）。
//      論文で力の山の比 rp が分かっている崩れは、接地ごとに 力 ＝ c ×（伸び縮みした力）^γ で山を平らにし（c は接地ごとの力積を保つ数）、
//      γ を、力の山の比（1歩ごとの真ん中）が rp になるよう決める。接地を伸ばすだけだと、山は 1 ÷ rc しか下がらず、論文の下がりに足りない
//   4. 骨盤の動き：元の骨盤の動きを、1歩の時間の伸び縮み G(t)（新しい着地 → 元の着地）で読み直し、重心の動きの変わりぶん
//      （新しい床反力から2回積分した重心 − 元の床反力から2回積分した重心を G で読み直したもの）を足す（骨盤と重心の相対の動きは元のまま、とみなす。仮定）
//   5. 足：左右ごとに時間を伸び縮みさせる（新しい接地 → 元の接地、新しい振り → 元の振り）。接地の間は、足がベルトといっしょに動くよう前後をずらす
//      （接地の真ん中〔足を前には離地〕で元の場所にそろえる）。振りの間は、離地と次の着地のずれをなめらかにつなぐ
//   6. 足が前後にずれたぶん、床反力が脚に沿う向きになる：前後の力に BRAKE_GAIN ×（−上下の力 × ずれ ÷ 股関節の高さ）を足し、1歩の前後の力積を元に戻す（前向きのぶんで）。
//      BRAKE_GAIN（0.25）は、Van Hooren のピッチを変えた走りで、作った床反力のブレーキの比が本物にいちばん近かった数（sim/blender-form.sim.ts が 0〜1 で確かめる）。
//      0 と 0.25 の差は小さく、「0〜0.25 の間で、0.5 より小さい」としか言えない。着地の変わりが小さい走りで合わせた数で、着地を 15% 前にへは外挿
//   7. 腰の平均の高さ：足が床に届き、脚がいちばん伸びたコマ（股関節〜足首 ÷ 脚の長さ）が、元の走りの 99.5% を越えない高さまで下げる（上げはしない）
// 崩れの大きさの根拠（数は docs/research/groucho-sources.md。論文の比を、人ごとの元の値に掛ける）：
//   接地 +7%・力の山 −16% と 接地 +15%・力の山 −23%（Groucho 型の腰落ちの比。膝の曲がりは目標に入れていない）：Khassetarash & Edwards 2026（bioRxiv、査読前、9人、秒速 2.8m）の平均。ふつう→Groucho→Ex Groucho で
//     接地 297→319→342ms（×1.074・×1.152）、上下の床反力の山 1757→1479→1354N（×0.842・×0.771）、ピッチは変わらない。
//     深さは膝の角度ではなく、力の山を 85%・75% の目標に収めて決めた（本文）。膝の角度・重心の動きは書かれていない
//   接地 +16%・力の山 −17%・ピッチ +4%（「空中をなくして」の指示の比。RBDS の速さでは空中が残り、空中をなくす走りは作れていない）：Bonnaerens 2022（査読ずみ、本文、10人、秒速 2.1m）の表1。接地 0.32→0.37s（×1.156）、
//     力の山 2.32→1.92 体重（×0.828）、ストライドの頻度 1.28→1.33/s（×1.039）。接地の割合 40.6→49.2%、いちばん深い膝の曲がりは変わらない（本文）
//   前の作り方の「深い腰落ち（uω0/g の 0.1 倍）」は、根拠になる数がないので外した
//   ピッチ −6%（前の「弾む」）：Van Hooren & Meijer 2024 のピッチを下げた走り（lowfreq）と、同じ人の同じ速さのふつうの走りの比（17人の真ん中、VH_LOW）。
//     本人の「弾む」の記録（2026-11-09、ピッチ −6%・上下動 +42%）に合わせて作ると、その記録を確かめに使えなくなる（循環）ので、作り方の根拠は記録以外から取った。
//     前の作り方（Lussiana 2019 の人と人の比べで、接地 ×0.872・ピッチそのまま）は、本人の記録（接地は縮まず、ピッチが下がる）と合わなかったので外した。大きく弾む（1.35 倍）も外した
//   着地を脚の長さの 15% 前に（参考・根拠なし。④ に持ち込まない）：本人の記録（2026-11-02、わざと前に着いた区間。sim/overstride.sim.ts の先頭）のかかとの前 +0.15 × 脚の長さ。離地の位置は元のまま、着地だけ前。
//     前の作り方の「足を前に 少し（0.075）」は仮の値だったので外した
//   論文の速さ（秒速 2.1〜2.8m）から離れる RBDS の速さ（3.5・4.5m）に同じ比を掛けるのは外挿
import type { V3 } from './rbds'
import type { BodyJob, BodyData, Side } from './blender-data'
import { butter, forcesFrom, type Forces } from './phone-data'
import { G as GRAV } from '../src/modes/phone/simulate'

export type FormKind = 'normal' | 'stance' | 'over'
export interface FormSpec {
  key: string
  name: string
  kind: FormKind
  rc: number // 接地の時間の比（stance）。over では使わない
  rp: number | null // 上下の床反力の山の比（null なら合わせない）
  fp: number // ピッチ（1歩の頻度）の比
  over: number // 足を前に：着地を何 × 脚の長さ 前に
  paperSpeed: number | null // 論文の速さ（m/s）
  paper: { contact?: number; flight?: number; peak?: number; pitch?: number; duty?: [number, number]; com?: number } // 論文の比（独立に出た値と並べる）
  source: string
}
const KH = { tc: [297, 319, 342], tf: [64, 33, 22], peak: [1757, 1479, 1354], cad: [166, 171, 165] }
// 走り方の名前は、入れた変化そのもので付ける（論文の名前ではない）。どの論文の比かは source に書く
// ピッチ −6% の比（Van Hooren 2024 のピッチを下げた走り〔lowfreq〕と、同じ人の同じ速さのふつうの走り、17人の比の真ん中。床反力の 50N の接地で測った）は、
// sim/blender-form.sim.ts の「作り方を本物で試す」節が、同じデータから測り直して、ここの値と合うかを確かめる
export const VH_LOW = { rc: 1.012, rp: 1.043, fp: 0.944 }
export const FORMS: FormSpec[] = [
  { key: 'normal', name: 'ふつう', kind: 'normal', rc: 1, rp: null, fp: 1, over: 0, paperSpeed: null, paper: {}, source: '研究データの骨盤の動きと足の印そのまま（膝は体の脚の長さで IK。体の膝はデータより深く曲がる）' },
  {
    key: 'groucho1', name: '接地 +7%・力の山 −16%', kind: 'stance', rc: KH.tc[1] / KH.tc[0], rp: KH.peak[1] / KH.peak[0], fp: 1, over: 0, paperSpeed: 2.8,
    paper: { contact: KH.tc[1] / KH.tc[0], flight: KH.tf[1] / KH.tf[0], peak: KH.peak[1] / KH.peak[0], pitch: KH.cad[1] / KH.cad[0], duty: [0.41, 0.45] },
    source: 'Khassetarash & Edwards 2026（査読前）の Groucho の比',
  },
  {
    key: 'groucho2', name: '接地 +15%・力の山 −23%', kind: 'stance', rc: KH.tc[2] / KH.tc[0], rp: KH.peak[2] / KH.peak[0], fp: 1, over: 0, paperSpeed: 2.8,
    paper: { contact: KH.tc[2] / KH.tc[0], flight: KH.tf[2] / KH.tf[0], peak: KH.peak[2] / KH.peak[0], pitch: KH.cad[2] / KH.cad[0], duty: [0.41, 0.47] },
    source: 'Khassetarash & Edwards 2026（査読前）の Ex Groucho の比',
  },
  {
    key: 'grounded', name: '接地 +16%・力の山 −17%・ピッチ +4%', kind: 'stance', rc: 0.37 / 0.32, rp: 1.92 / 2.32, fp: 1.33 / 1.28, over: 0, paperSpeed: 2.1,
    paper: { contact: 0.37 / 0.32, peak: 1.92 / 2.32, pitch: 1.33 / 1.28, duty: [0.406, 0.492] },
    source: 'Bonnaerens 2022（査読ずみ）の「空中なしで」の指示の比。RBDS の速さでは空中が残るので「空中をなくす走り」は作れていない',
  },
  {
    key: 'bounce', name: 'ピッチ −6%', kind: 'stance', rc: VH_LOW.rc, rp: VH_LOW.rp, fp: VH_LOW.fp, over: 0, paperSpeed: 3.2,
    paper: { contact: VH_LOW.rc, peak: VH_LOW.rp, pitch: VH_LOW.fp },
    source: 'Van Hooren 2024 のピッチを下げた走り（同じ人・同じ速さ、17人の比の真ん中）。本人の「弾む」の記録（ピッチ −6%）とは別の材料',
  },
  { key: 'over', name: '着地を脚の長さの 15% 前に', kind: 'over', rc: 1, rp: null, fp: 1, over: 0.15, paperSpeed: null, paper: {}, source: '参考・根拠なし：大きさだけ本人の記録（2026-11-02 のわざと前に着いた区間）のかかとの前 +0.15 × 脚の長さ。離地・ピッチそのまま・着地だけ前、は作り方の決めごと' },
]

const lerp = (x: ArrayLike<number>, u: number) => {
  const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
  const w = Math.min(1, Math.max(0, u - i))
  return x[i] + (x[i + 1] - x[i]) * w
}
const smooth = (u: number) => u * u * (3 - 2 * u)
const num = (x: number) => x.toFixed(3).replace(/\.?0+$/, '')
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

export interface Step {
  k: number
  side: Side
  on: number
  off: number
  next: number // 次の着地（元）
  start2: number // 新しい1歩の始まり（元の着地 on に当たる新しい時刻）
  on2: number // 新しい着地
  off2: number // 新しい離地
}

// 接地を左右の足に分ける。足の動きから見た接地（足裏の点が低いところから 1.5cm 以内）との差も出す
export function footContacts(job: BodyJob, F: Forces): { side: Side[]; nonAlt: number; dOn: number[]; dOff: number[] } {
  const fps = job.fps
  const sole = (s: Side, f: number) => Math.min(job.joints[`heel${s}`][3 * f + 2], job.joints[`toe${s}`][3 * f + 2])
  const side: Side[] = F.contacts.map((c) => {
    const m = Math.min(job.frames - 1, Math.round(((c.on + c.off) / 2) * fps))
    return sole('R', m) < sole('L', m) ? 'R' : 'L'
  })
  const nonAlt = side.slice(1).filter((s, i) => s === side[i]).length
  const dOn: number[] = []
  const dOff: number[] = []
  for (const s of ['R', 'L'] as Side[]) {
    const h = Array.from({ length: job.frames }, (_, f) => sole(s, f))
    const lo = [...h].sort((a, b) => a - b)[Math.floor(h.length * 0.05)]
    const th = lo + 0.015
    F.contacts.forEach((c, k) => {
      if (side[k] !== s) return
      const m = Math.round(((c.on + c.off) / 2) * fps)
      if (h[m] > th) return
      let a = m
      while (a > 0 && h[a - 1] <= th) a--
      let b = m
      while (b < job.frames - 1 && h[b + 1] <= th) b++
      dOn.push((a / fps - c.on) * 1000)
      dOff.push((b / fps - c.off) * 1000)
    })
  }
  return { side, nonAlt, dOn, dOff }
}

// 区切り（[新しい時刻, 元の時刻] の組）の間を直線でつなぐ写し。区切りの外は端のずれのまま
function mapOf(anchors: [number, number][]) {
  return (t: number) => {
    let i = 1
    while (i < anchors.length - 1 && anchors[i][0] < t) i++
    const [t0, w0] = anchors[i - 1]
    const [t1, w1] = anchors[i]
    return w0 + ((w1 - w0) * (t - t0)) / (t1 - t0)
  }
}

// 2回積分（m/s² の列 → m）。速さの平均を引き、位置から直線・2次の曲線・ゆっくりした流れ（0.3Hz より遅い）を引く
function integ(d: ArrayLike<number>, rate: number, info: { drift: number[]; wander: number[] }): Float64Array {
  const n = d.length
  const vv = new Float64Array(n)
  for (let i = 1; i < n; i++) vv[i] = vv[i - 1] + (d[i - 1] + d[i]) / 2 / rate
  let vm = 0
  for (let i = 0; i < n; i++) vm += vv[i] / n
  const zz = new Float64Array(n)
  for (let i = 1; i < n; i++) zz[i] = zz[i - 1] + (vv[i - 1] + vv[i] - 2 * vm) / 2 / rate
  const mid = (n - 1) / 2
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sx += i
    sy += zz[i]
    sxx += i * i
    sxy += i * zz[i]
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  const a0 = (sy - b * sx) / n
  for (let i = 0; i < n; i++) zz[i] -= a0 + b * i
  let su = 0
  for (let i = 0; i < n; i++) su += ((i - mid) / rate) ** 2
  const ubar = su / n
  let cov = 0
  let varu = 0
  for (let i = 0; i < n; i++) {
    const u = ((i - mid) / rate) ** 2 - ubar
    cov += u * zz[i]
    varu += u * u
  }
  const c = cov / varu
  info.drift.push(Math.abs(2 * c))
  for (let i = 0; i < n; i++) zz[i] -= c * (((i - mid) / rate) ** 2 - ubar)
  return zz
}
function removeSlow(z: Float64Array, rate: number, info: { wander: number[] }) {
  const slow = butter(Array.from(z), rate, 0.3)
  let w2 = 0
  for (let i = 1; i + 1 < z.length; i++) w2 = Math.max(w2, Math.abs((slow[i + 1] - 2 * slow[i] + slow[i - 1]) * rate * rate))
  info.wander.push(w2)
  for (let i = 0; i < z.length; i++) z[i] -= slow[i]
}

export interface FormOut {
  spec: FormSpec
  job: BodyJob // body.py に渡す（ik のかたち）
  F: Forces // 新しい床反力（④ の正解に使う）
  steps: Step[]
  hDrop: number // 腰の平均の高さを下げた量（m、負が下げ）
  gamma: number // 力の山を平らにした γ（1 なら平らにしていない）
  rcEff: number // 測り直した接地の比が rc になるよう探した、接地を伸ばす比
  checks: {
    meanFzBw: number // 新しい床反力の上下の平均 ÷ 体重（1 になるはず）
    driftMs2: number
    wanderMs2: number
    // 作った走りの床反力から測り直した値（作り変えた歩の真ん中）。元 → 新
    tc: [number, number] // 接地（50N の線、ms）
    tf: [number, number] // 空中（ms）
    T: [number, number] // 1歩の時間（ms）
    peak: [number, number] // 上下の床反力の山（体重比）
    duty: [number, number] // 接地の割合（接地 ÷ 1ストライド〔2歩〕の時間。論文と同じ決め方）
    comRangeCm: [number, number] // 重心の上下の振れ幅（1歩、cm）
    comDropCm: [number, number] // 接地中の重心の下がり（着地から接地中のいちばん低いところ、cm）
    brake: [number, number] // ブレーキ（着地で落ちた速さ、m/s）
    slipCm: [number, number]
    reach: [number, number]
    sideNonAlt: number
    footDOn: number
    footDOff: number
    span: [number, number] // 作り変えた範囲（秒、新しい時刻）。④ ではこの中の窓だけ使う
  }
}

// opts.legMargin：体の脚の長さの基準（元の走りの 股関節〜足首 の 99.5%）に掛ける余り。既定 1.01（③ で 1.0 と比べる）
// 床反力・1歩の時間・足の時間の伸び縮み・重心の変わりぶんを作る（体によらない部分。makeForm と、作り方を本物で試す sim/blender-form.sim.ts の節が使う）。
//   side：接地ごとの足、fps・N：骨盤や関節のコマ、legLen：脚の長さ（足を前にの量に使う）、hipH：股関節の高さ（床から、前後の力の式に使う）、
//   brakeGain：足が前後にずれたぶんの前後の力（決まり6）に掛ける数（ふだんは BRAKE_GAIN。sim が確かめるときだけ変える）
export interface RetimeOpts {
  fps: number
  N: number
  speed: number
  legLen: number
  hipH: number
  brakeGain: number
}
export const BRAKE_GAIN = 0.25
export function retime(F0: Forces, side: Side[], spec: FormSpec, o: RetimeOpts) {
  const { fps, N } = o
  const rate = F0.rate
  const L = F0.fz.length
  const mass = F0.bw / GRAV
  const v = o.speed
  const legLen = o.legLen
  // ピッチを下げる（fp < 1）と、新しい時刻が延びて、終わりのほうの接地が記録の外に出る。外に出る接地は使わない（記録の終わりの 50ms 手前までに離地する接地まで）
  const C = (() => {
    const all = F0.contacts
    if (spec.kind === 'normal' || spec.fp >= 1) return all
    const end = Math.min((L - 1) / rate, (N - 1) / fps) - 0.05
    let t = all[0].on
    let n = 1
    for (let k = 0; k + 1 < all.length; k++) {
      t += (all[k + 1].on - all[k].on) / (k >= 1 && k <= all.length - 2 ? spec.fp : 1)
      if (t + (all[k + 1].off - all[k + 1].on) * 1.5 > end) break
      n = k + 2
    }
    return all.slice(0, n)
  })()
  const K = C.length
  const mod = (k: number) => spec.kind !== 'normal' && k >= 1 && k <= K - 2
  // すそ込みの接地（上下の力が 5N を超えている間）。伸び縮みの区切りはこれで決める（50N より下のすそを空中の側に入れると、空中を縮めたときに力積がつぶれた）
  const ext: [number, number][] = C.map((c, k) => {
    let i = Math.floor(c.on * rate)
    const lo = k > 0 ? Math.ceil(C[k - 1].off * rate) : 0
    while (i > lo && F0.fz[i - 1] > 5) i--
    let j = Math.ceil(c.off * rate)
    const hi = k + 1 < K ? Math.floor(C[k + 1].on * rate) : L - 1
    while (j < hi && F0.fz[j + 1] > 5) j++
    return [i / rate, j / rate]
  })

  const cum = (x: ArrayLike<number>) => {
    const g = new Float64Array(L)
    for (let i = 1; i < L; i++) g[i] = g[i - 1] + (x[i - 1] + x[i]) / 2 / rate
    return g
  }
  const Gz = cum(F0.fz)
  const Gx = cum(F0.fap)
  const Gat = (g: Float64Array, t: number) => lerp(g, Math.min(L - 1, Math.max(0, t * rate)))
  const peakOf = (fzA: ArrayLike<number>, a: number, b: number) => {
    let m = 0
    for (let i = Math.ceil(a * rate); i <= Math.floor(b * rate); i++) m = Math.max(m, fzA[i])
    return m
  }
  const endNew = (N - 1) / fps

  // 新しい時刻と床反力を作る。rcEff：接地を伸ばす比（作った床反力の 50N の接地が、論文の比 rc になるよう外で探す）
  const build = (rcEff: number) => {
    const start2: number[] = [C[0].on]
    for (let k = 0; k + 1 < K; k++) start2.push(start2[k] + (C[k + 1].on - C[k].on) / (mod(k) ? spec.fp : 1))
    const steps: Step[] = C.map((c, k) => {
      const f = mod(k) ? spec.fp : 1
      const tc = c.off - c.on
      const base = { k, side: side[k], on: c.on, off: c.off, next: k + 1 < K ? C[k + 1].on : NaN, start2: start2[k] }
      if (!mod(k)) return { ...base, on2: start2[k], off2: start2[k] + tc }
      const Tn = (C[k + 1].on - c.on) / f
      if (spec.kind === 'over') {
        const off2 = start2[k] + tc / f
        const tc2 = Math.min(Tn - 0.005, tc / f + (spec.over * legLen) / v)
        return { ...base, on2: off2 - tc2, off2 }
      }
      const m2 = start2[k] + tc / 2 / f
      const tc2 = Math.min(Tn - 0.005, tc * rcEff)
      return { ...base, on2: m2 - tc2 / 2, off2: m2 + tc2 / 2 }
    })
    // 空中が短いとき、となりの接地と重ならないよう、すそ込みの接地の間を 4ms 以上残す（両側の接地を同じだけ縮める）
    const eOn = (st: Step) => st.on2 - (st.on - ext[st.k][0]) * ((st.off2 - st.on2) / (st.off - st.on))
    const eOff = (st: Step) => st.off2 + (ext[st.k][1] - st.off) * ((st.off2 - st.on2) / (st.off - st.on))
    for (let k = 1; k + 1 < K - 1; k++) {
      const gap = eOn(steps[k + 1]) - eOff(steps[k])
      if (gap < 0.004) {
        const d = (0.004 - gap) / 2
        steps[k].off2 -= d
        steps[k + 1].on2 += d
      }
    }
    // 1歩の時間の伸び縮み G（新しい1歩の始まり → 元の着地）。骨盤・股関節・膝の向きなど、足以外の動きに使う
    const gAnch: [number, number][] = [[0, 0]]
    for (const st of steps) if (st.start2 > 0) gAnch.push([st.start2, st.on])
    gAnch.push([endNew + 1, Math.min((L - 1) / rate, endNew + 1 + (steps[K - 1].on - steps[K - 1].start2))])
    const Gmap = mapOf(gAnch)
    // 新しい床反力：力積の累計の差から（そのコマの幅の平均）。どれだけ縮めても、区切りごとの力積はちょうど元と同じ
    const fAnch: [number, number][] = [[0, 0]]
    for (const st of steps) if (mod(st.k)) fAnch.push([eOn(st), ext[st.k][0]], [eOff(st), ext[st.k][1]])
    fAnch.push([(L - 1) / rate, Math.min((L - 1) / rate, (L - 1) / rate + (steps[K - 1].on - steps[K - 1].start2))])
    for (let i = 1; i < fAnch.length; i++) if (!(fAnch[i][0] > fAnch[i - 1][0])) throw new Error(`${spec.key}：床反力の伸び縮みが逆向きになりました`)
    const wF = mapOf(fAnch)
    const fzW = new Float64Array(L)
    const fxW = new Float64Array(L)
    const modSteps = steps.filter((st) => mod(st.k))
    if (spec.kind === 'normal') {
      fzW.set(F0.fz)
      fxW.set(F0.fap)
    } else {
      const hw = 0.5 / rate
      for (let i = 0; i < L; i++) {
        const wa = wF(i / rate - hw)
        const wb = wF(i / rate + hw)
        fzW[i] = (Gat(Gz, wb) - Gat(Gz, wa)) * rate
        fxW[i] = (Gat(Gx, wb) - Gat(Gx, wa)) * rate
      }
      // ピッチを変える崩れ（fp ≠ 1）：1歩の時間が 1 ÷ fp になるので、1歩の力積も 1 ÷ fp にする（上下の力の平均が体重のまま）。
      // 力積だけ元のままにすると、上下の力の平均が体重の fp 倍になり、重心が流れた（空中をなくす型で 1.039 倍）
      if (spec.fp !== 1 && modSteps.length) {
        const i0 = Math.ceil(eOn(modSteps[0]) * rate)
        const i1 = Math.floor(eOff(modSteps[modSteps.length - 1]) * rate)
        for (let i = i0; i <= i1; i++) {
          fzW[i] /= spec.fp
          fxW[i] /= spec.fp
        }
      }
    }
    // 力の山を平らにする：接地ごとに c × F^γ（F > 0 のところ）。c は接地ごとの正の力積を保つ（c ＝ Σ F ÷ Σ F^γ）
    const flatten = (gamma: number) => {
      const out = Float64Array.from(fzW)
      if (gamma === 1) return out
      for (const st of modSteps) {
        const i0 = Math.ceil(eOn(st) * rate)
        const i1 = Math.floor(eOff(st) * rate)
        let sp = 0
        let sg = 0
        for (let i = i0; i <= i1; i++)
          if (fzW[i] > 0) {
            sp += fzW[i]
            sg += fzW[i] ** gamma
          }
        const c = sg > 0 ? sp / sg : 1
        for (let i = i0; i <= i1; i++) if (fzW[i] > 0) out[i] = c * fzW[i] ** gamma
      }
      return out
    }
    const peakRatio = (fzA: ArrayLike<number>) => med(modSteps.map((st) => peakOf(fzA, st.on2, st.off2) / peakOf(F0.fz, st.on, st.off)))
    let gamma = 1
    if (spec.rp !== null && spec.kind !== 'normal' && peakRatio(fzW) > spec.rp) {
      let lo = 0.2
      let hi = 1
      for (let it = 0; it < 30; it++) {
        const mid = (lo + hi) / 2
        if (peakRatio(flatten(mid)) > spec.rp) hi = mid
        else lo = mid
      }
      gamma = (lo + hi) / 2
    }
    return { steps, eOn, eOff, Gmap, modSteps, fzW, fxW, fz: flatten(gamma), gamma }
  }
  // 作った床反力の接地（50N の線）の、作り変えた歩の真ん中 ÷ 元の真ん中
  const tcMed = (fzA: ArrayLike<number>, a: number, b: number) => {
    const cs = forcesFrom(Array.from(fzA), Array.from(F0.fap), Array.from(F0.fml), rate).contacts.filter((c) => c.on >= a && c.off <= b)
    return med(cs.map((c) => c.off - c.on))
  }
  let rcEff = spec.rc
  let B = build(rcEff)
  if (spec.kind === 'stance') {
    // 平らにすると、接地のすそが 50N の線を越えて、測った接地が伸びる。測り直した接地の比が rc になるよう、伸ばす比を探す
    const tc0 = tcMed(F0.fz, C[2].on, C[K - 3].off)
    const ratio = (r: number) => {
      const b = build(r)
      return { b, x: tcMed(b.fz, b.steps[2].on2, b.steps[K - 3].off2) / tc0 }
    }
    let lo = Math.min(1, spec.rc) * 0.7
    let hi = Math.max(1, spec.rc) * 1.1
    for (let it = 0; it < 20; it++) {
      const mid = (lo + hi) / 2
      if (ratio(mid).x > spec.rc) hi = mid
      else lo = mid
    }
    rcEff = (lo + hi) / 2
    B = build(rcEff)
  }
  const { steps, eOn, eOff, Gmap, modSteps, fxW, fz, gamma } = B
  void eOn

  // 足の時間の伸び縮み w(t)（左右ごと）と、接地のずれ c(t)
  const warpOf = (s: Side) => {
    const anchors: [number, number][] = [[0, 0]]
    for (const st of steps) if (st.side === s && mod(st.k)) anchors.push([st.on2, st.on], [st.off2, st.off])
    anchors.push([endNew + 1, Math.min((L - 1) / rate, endNew + 1 + (steps[K - 1].on - steps[K - 1].start2))])
    for (let i = 1; i < anchors.length; i++) if (!(anchors[i][0] > anchors[i - 1][0])) throw new Error(`${spec.key}：足の時間の伸び縮みが逆向きになりました`)
    const w = mapOf(anchors)
    const mine = steps.filter((st) => st.side === s && mod(st.k))
    // 接地の間：足がベルトといっしょに動く（dx/dt ＝ −v）。そろえる時刻（接地の真ん中、足を前には離地）で、元の足の場所と同じにする
    const pin = (st: Step) => (spec.kind === 'over' ? st.off2 : (st.on2 + st.off2) / 2)
    const cSt = (st: Step, t: number) => v * (w(t) - t - (w(pin(st)) - pin(st)))
    const cOf = (t: number) => {
      for (const st of mine) if (t >= st.on2 && t <= st.off2) return cSt(st, t)
      const prev = [...mine].reverse().find((st) => st.off2 < t)
      const next = mine.find((st) => st.on2 > t)
      if (!prev && !next) return 0
      const cp = prev ? cSt(prev, prev.off2) : 0
      const cn = next ? cSt(next, next.on2) : 0
      const t0 = prev ? prev.off2 : next!.on2 - 0.3
      const t1 = next ? next.on2 : prev!.off2 + 0.3
      const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))
      return (prev ? cp : 0) + ((next ? cn : 0) - (prev ? cp : 0)) * smooth(u)
    }
    return { w, c: cOf }
  }
  const W = { R: warpOf('R'), L: warpOf('L') }

  // 足が前後にずれたぶんの、前後の力（脚に沿った力の向き）。1歩の前後の力積は元に戻す
  const H = o.hipH
  const fx = Float64Array.from(fxW)
  for (const st of modSteps) {
    const i0 = Math.ceil(st.on2 * rate)
    const i1 = Math.floor(st.off2 * rate)
    let net0 = 0
    for (let i = Math.ceil(st.on * rate); i <= Math.floor(st.off * rate); i++) net0 += F0.fap[i] / rate
    for (let i = i0; i <= i1; i++) fx[i] += (o.brakeGain * -fz[i] * W[st.side].c(i / rate)) / H
    let net = 0
    let pos = 0
    for (let i = i0; i <= i1; i++) {
      net += fx[i] / rate
      if (fx[i] > 0) pos += fx[i] / rate
    }
    const kk = pos > 0 ? (net0 - (net - pos)) / pos : 1
    for (let i = i0; i <= i1; i++) if (fx[i] > 0) fx[i] *= kk
  }

  // 重心の動きの変わりぶん：新しい床反力から積分した重心 − 元の床反力から積分した重心を G で読み直したもの。
  // 積分は、新しい時刻で最後の作り変えた歩の終わりまで（iEnd）。ピッチを上げる型は、新しい時刻のほうが早く終わり、その先は元のデータがなく
  // 力が 0 に読めて重心が落ちつづけ、ゆっくりした流れとして 6 m/s² も引くことになった。iEnd より後は、変わりぶんをそのままにする（④ の窓の外）
  const info = { drift: [] as number[], wander: [] as number[] }
  const iEnd = spec.kind === 'normal' ? L - 1 : Math.min(L - 1, Math.floor(eOff(modSteps[modSteps.length - 1]) * rate))
  const comZ0 = integ(Float64Array.from(F0.fz, (x) => x / mass - GRAV), rate, info)
  const comX0 = integ(Float64Array.from(F0.fap, (x) => x / mass), rate, info)
  const dz = new Float64Array(L)
  const dx = new Float64Array(L)
  if (spec.kind !== 'normal') {
    const comZ1 = integ(Float64Array.from(fz.subarray(0, iEnd + 1), (x) => x / mass - GRAV), rate, info)
    const comX1 = integ(Float64Array.from(fx.subarray(0, iEnd + 1), (x) => x / mass), rate, info)
    const pz = new Float64Array(iEnd + 1)
    const px = new Float64Array(iEnd + 1)
    for (let i = 0; i <= iEnd; i++) {
      const g = Gmap(i / rate) * rate
      pz[i] = comZ1[i] - lerp(comZ0, g)
      px[i] = comX1[i] - lerp(comX0, g)
    }
    removeSlow(pz, rate, info)
    removeSlow(px, rate, info)
    for (let i = 0; i < L; i++) {
      dz[i] = pz[Math.min(i, iEnd)]
      dx[i] = px[Math.min(i, iEnd)]
    }
  }

  // 接地の伸び縮み Wmap（新しい接地 → 元の接地、左右まとめて）。骨盤と重心の相対の動きを、1歩の時間（G）ではなく接地に合わせて読み直す形（sim が比べる）に使う
  const wAnch: [number, number][] = [[0, 0]]
  for (const st of steps) if (mod(st.k)) wAnch.push([st.on2, st.on], [st.off2, st.off])
  wAnch.push([endNew + 1, Math.min((L - 1) / rate, endNew + 1 + (steps[K - 1].on - steps[K - 1].start2))])
  for (let i = 1; i < wAnch.length; i++) if (!(wAnch[i][0] > wAnch[i - 1][0])) throw new Error(`${spec.key}：接地の伸び縮みが逆向きになりました`)
  const Wmap = spec.kind === 'normal' ? (t: number) => t : mapOf(wAnch)
  return { C, K, mod, steps, eOn, Gmap, Wmap, modSteps, fz, fx, gamma, rcEff, W, dz, dx, comZ0, comX0, info, peakOf, mass, rate, L }
}

export function makeForm(body: BodyData, F0: Forces, spec: FormSpec, speed: number, opts: { legMargin?: number; brakeGain?: number } = {}): FormOut & { R0: ReturnType<typeof retime> } {
  const job0 = body.job
  const fps = job0.fps
  const N = job0.frames
  const rate = F0.rate
  const mass = F0.bw / GRAV
  const v = speed
  const legLen = (() => {
    let s = 0
    for (let f = 0; f < N; f++)
      for (const sd of ['R', 'L'] as Side[]) {
        const h = job0.joints[`hip${sd}`]
        const k = job0.joints[`knee${sd}`]
        const a = job0.joints[`ankle${sd}`]
        s += Math.hypot(k[3 * f] - h[3 * f], k[3 * f + 1] - h[3 * f + 1], k[3 * f + 2] - h[3 * f + 2]) + Math.hypot(a[3 * f] - k[3 * f], a[3 * f + 1] - k[3 * f + 1], a[3 * f + 2] - k[3 * f + 2])
      }
    return s / (2 * N)
  })()
  const fc = footContacts(job0, F0)
  const H = (() => {
    let s0 = 0
    for (let f = 0; f < N; f++) s0 += job0.hjcMid[3 * f + 2]
    return s0 / N - job0.floorZ
  })()
  const R0 = retime(F0, fc.side, spec, { fps, N, speed, legLen, hipH: H, brakeGain: opts.brakeGain ?? BRAKE_GAIN })
  const { K, steps, Gmap, modSteps, fz, fx, gamma, rcEff, W, dz, dx, info, peakOf } = R0

  // ---- 新しい関節・骨盤 ----
  const split = (arr: number[]) => [0, 1, 2].map((k) => Float64Array.from({ length: N }, (_, f) => arr[3 * f + k]))
  const atS = (cols: Float64Array[], t: number): V3 => {
    const u = Math.min(N - 1.000001, Math.max(0, t * fps))
    return [lerp(cols[0], u), lerp(cols[1], u), lerp(cols[2], u)]
  }
  const job: BodyJob = JSON.parse(JSON.stringify(job0))
  const joints = job.joints
  const left = job.left
  const bend: Record<Side, number[]> = { R: [], L: [] }
  // 骨盤の向き・股関節・膝（G で読み直す）
  const pr9 = Array.from({ length: 9 }, (_, k) => Float64Array.from({ length: N }, (_, f) => job0.pelvisRot[9 * f + k]))
  const hm = split(job0.hjcMid)
  const hipCols = { R: split(job0.joints.hipR), L: split(job0.joints.hipL) }
  const kneeCols = { R: split(job0.joints.kneeR), L: split(job0.joints.kneeL) }
  const gT = Array.from({ length: N }, (_, f) => Gmap(f / fps))
  for (let f = 0; f < N; f++) {
    const u = Math.min(N - 1.000001, Math.max(0, gT[f] * fps))
    for (let k = 0; k < 9; k++) job.pelvisRot[9 * f + k] = lerp(pr9[k], u)
    const h = atS(hm, gT[f])
    for (let k = 0; k < 3; k++) job.hjcMid[3 * f + k] = h[k]
    for (const s of ['R', 'L'] as Side[]) {
      const p = atS(hipCols[s], gT[f])
      const q = atS(kneeCols[s], gT[f])
      for (let k = 0; k < 3; k++) {
        joints[`hip${s}`][3 * f + k] = p[k]
        joints[`knee${s}`][3 * f + k] = q[k]
      }
    }
  }
  // 骨盤の向きは、伸び縮みで読み直すと回転の行列が少し崩れるので、いちばん近い回転に直す（body.py は正規直交の軸を使う）
  for (let f = 0; f < N; f++) {
    const m = [0, 1, 2].map((r) => [0, 1, 2].map((c) => job.pelvisRot[9 * f + 3 * r + c]))
    // グラム・シュミット（列）
    const c0 = [m[0][0], m[1][0], m[2][0]]
    const n0 = Math.hypot(c0[0], c0[1], c0[2])
    const e0 = c0.map((x) => x / n0)
    const c1 = [m[0][1], m[1][1], m[2][1]]
    const d01 = c1[0] * e0[0] + c1[1] * e0[1] + c1[2] * e0[2]
    const u1 = c1.map((x, i) => x - d01 * e0[i])
    const n1 = Math.hypot(u1[0], u1[1], u1[2])
    const e1 = u1.map((x) => x / n1)
    const e2 = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]]
    for (let r = 0; r < 3; r++) {
      job.pelvisRot[9 * f + 3 * r] = e0[r]
      job.pelvisRot[9 * f + 3 * r + 1] = e1[r]
      job.pelvisRot[9 * f + 3 * r + 2] = e2[r]
    }
  }
  for (const s of ['R', 'L'] as Side[]) {
    const cols = {
      heel: split(job0.joints[`heel${s}`]), toe: split(job0.joints[`toe${s}`]), ankle: split(job0.joints[`ankle${s}`]),
      knee: kneeCols[s], hip: hipCols[s],
      foot: split(job0.left[`foot${s}`]), shank: split(job0.left[`shank${s}`]), thigh: split(job0.left[`thigh${s}`]),
    }
    const out = { heel: [] as number[], toe: [] as number[], ankle: [] as number[], foot: [] as number[], shank: [] as number[], thigh: [] as number[] }
    for (let f = 0; f < N; f++) {
      const t = f / fps
      const w = spec.kind === 'normal' ? t : W[s].w(t)
      const c = spec.kind === 'normal' ? 0 : W[s].c(t)
      for (const k of ['heel', 'toe', 'ankle'] as const) {
        const p = atS(cols[k], w)
        out[k].push(p[0] + c, p[1], p[2])
      }
      for (const k of ['foot', 'shank', 'thigh'] as const) out[k].push(...atS(cols[k], w))
      // 膝の曲がる向き：前は骨盤の前の向き、横は元の膝の、股関節〜足首の線からの横のずれ。
      // はじめは元の膝の向きをそのまま使ったが、データの脚がほぼまっすぐのコマでは向きが定まらず後ろを向き、体の膝が逆に曲がった（84本で数千コマ、いちばんひどいと 180°）
      const hp = atS(cols.hip, w)
      const kn = atS(cols.knee, w)
      const an = atS(cols.ankle, w)
      const u = [an[0] - hp[0], an[1] - hp[1], an[2] - hp[2]]
      const un = Math.hypot(u[0], u[1], u[2])
      const R = job.pelvisRot
      const fw = [R[9 * f], R[9 * f + 3], R[9 * f + 6]]
      const lf = [R[9 * f + 1], R[9 * f + 4], R[9 * f + 7]]
      const kv = [kn[0] - hp[0], kn[1] - hp[1], kn[2] - hp[2]]
      const sideOff = kv[0] * lf[0] + kv[1] * lf[1] + kv[2] * lf[2]
      const lat = sideOff - ((an[0] - hp[0]) * lf[0] + (an[1] - hp[1]) * lf[1] + (an[2] - hp[2]) * lf[2]) / 2
      const raw = [fw[0] * 0.1 + lf[0] * lat, fw[1] * 0.1 + lf[1] * lat, fw[2] * 0.1 + lf[2] * lat]
      const al = (raw[0] * u[0] + raw[1] * u[1] + raw[2] * u[2]) / (un * un)
      const b = [raw[0] - al * u[0], raw[1] - al * u[1], raw[2] - al * u[2]]
      const bn = Math.hypot(b[0], b[1], b[2]) || 1
      bend[s].push(b[0] / bn, b[1] / bn, b[2] / bn)
    }
    joints[`heel${s}`] = out.heel
    joints[`toe${s}`] = out.toe
    joints[`ankle${s}`] = out.ankle
    left[`foot${s}`] = out.foot
    left[`shank${s}`] = out.shank
    left[`thigh${s}`] = out.thigh
  }
  const dzAt = (f: number) => lerp(dz, (f / fps) * rate)
  const dxAt = (f: number) => lerp(dx, (f / fps) * rate)
  // 腰の平均の高さ：股関節〜足首 ÷ 脚の長さ の 99.5%（元、全部のコマ）を、新しい走りのいちばん伸びたコマが越えないところまで下げる
  const P995 = 0.995
  const frsOf = (st: Step[], newT: boolean) => {
    const o: { f: number; s: Side }[] = []
    const f0 = Math.ceil((newT ? st[1].on2 : st[1].on) * fps)
    const f1 = Math.floor((newT ? st[K - 2].off2 : st[K - 2].off) * fps)
    for (let f = f0; f <= f1 && f < N; f++) o.push({ f, s: 'R' }, { f, s: 'L' })
    return o
  }
  const reachVals = (hipArr: Record<Side, number[]>, ank: Record<Side, number[]>, fr: { f: number; s: Side }[], h: number, shift: (f: number) => V3) =>
    fr.map(({ f, s }) => {
      const d = shift(f)
      return Math.hypot(hipArr[s][3 * f] + d[0] - ank[s][3 * f], hipArr[s][3 * f + 1] + d[1] - ank[s][3 * f + 1], hipArr[s][3 * f + 2] + d[2] + h - ank[s][3 * f + 2]) / legLen
    })
  const reach0 = (() => {
    const r = reachVals({ R: job0.joints.hipR, L: job0.joints.hipL }, { R: job0.joints.ankleR, L: job0.joints.ankleL }, frsOf(steps, false), 0, () => [0, 0, 0]).sort((a, b) => a - b)
    return r[Math.floor(r.length * P995)]
  })()
  const hipN = { R: joints.hipR, L: joints.hipL }
  const ankN = { R: joints.ankleR, L: joints.ankleL }
  const frN = frsOf(steps, true)
  const shiftN = (f: number): V3 => [dxAt(f), 0, dzAt(f)]
  const reachMax = (h: number) => Math.max(...reachVals(hipN, ankN, frN, h, shiftN))
  let h = 0
  if (spec.kind !== 'normal' && reachMax(0) > reach0) {
    let lo = -0.4
    let hi = 0
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2
      if (reachMax(mid) > reach0) hi = mid
      else lo = mid
    }
    h = lo
  }
  const reach1 = reachMax(h)
  if (spec.kind !== 'normal' && reach1 > reach0 + 0.005) throw new Error(`体の脚では届かない（腰を ${num(-h * 100)}cm 下げても、脚がいちばん伸びたコマが 股関節〜足首 ÷ 脚の長さ ${num(reach1)}、元の 99.5% は ${num(reach0)}）`)
  if (spec.kind !== 'normal') {
    const mn = Math.min(...reachVals(hipN, ankN, frN, h, shiftN))
    if (mn < 0.15) throw new Error(`振りの足が股関節に近づきすぎる（股関節〜足首 ÷ 脚の長さ ${num(mn)}）`)
  }
  if (spec.kind !== 'normal')
    for (let f = 0; f < N; f++) {
      const d = [dxAt(f), 0, dzAt(f) + h]
      for (const arr of [job.hjcMid, joints.hipR, joints.hipL, joints.kneeR, joints.kneeL])
        for (let k = 0; k < 3; k++) arr[3 * f + k] += d[k]
    }
  ;(job as BodyJob & { ik?: boolean; bend?: Record<Side, number[]> }).ik = true
  ;(job as BodyJob & { bend?: Record<Side, number[]> }).bend = bend
  // Blender の体の脚の長さ（太もも＋すね）の基準：元の走りの 股関節〜足首 の 99.5% の 1.01 倍。どの走り方でも同じ値（同じ体）。
  // body.py は、足首の高さ合わせで下げたぶん（calf_extra）をこれに足す
  ;(job as BodyJob & { legRef?: number }).legRef = reach0 * legLen * (opts.legMargin ?? 1.01)

  // ---- 確かめ（作った走りの床反力から測り直す） ----
  // 左右の力：forcesFrom は3つめの列の向きを逆にして fml に入れるので、F0.fml（もう逆にしたもの）は逆にして渡す。左右の力は元の時刻のまま（伸び縮みしていない）
  const Fn = forcesFrom(Array.from(fz), Array.from(fx), Array.from(F0.fml, (x) => -x), rate)
  Fn.bw = F0.bw
  const span: [number, number] = [steps[2].on2, steps[K - 3].off2]
  let sFz = 0
  let n = 0
  for (let i = Math.round(steps[1].on2 * rate); i < Math.round(steps[K - 2].on2 * rate); i++) {
    sFz += fz[i]
    n++
  }
  // 測り直し：新しい床反力の接地（50N）を、作り変えた範囲で1歩ずつ
  const measure = (Fx: Forces, a: number, b: number) => {
    const cs = Fx.contacts.filter((c) => c.on >= a && c.off <= b)
    const tcs: number[] = []
    const tfs: number[] = []
    const Ts: number[] = []
    const pk: number[] = []
    const du: number[] = []
    const drop: number[] = []
    const rng: number[] = []
    for (let k = 0; k + 1 < cs.length; k++) {
      const c = cs[k]
      const T = cs[k + 1].on - c.on
      tcs.push((c.off - c.on) * 1000)
      tfs.push((cs[k + 1].on - c.off) * 1000)
      Ts.push(T * 1000)
      du.push((c.off - c.on) / (2 * T)) // 論文と同じ、1ストライド（2歩）あたりの接地の割合
      pk.push(peakOf(Fx.fz, c.on, c.off) / Fx.bw)
      // 重心：この1歩（着地から次の着地）の上下の加速度を2回積分（速さの平均を引く）。接地中の下がり＝着地から接地中のいちばん低いところ
      const i0 = Math.round(c.on * rate)
      const i1 = Math.round(cs[k + 1].on * rate)
      const iOff = Math.round(c.off * rate)
      const vv: number[] = [0]
      for (let i = i0 + 1; i <= i1; i++) vv.push(vv[vv.length - 1] + ((Fx.fz[i - 1] + Fx.fz[i]) / 2 / mass - GRAV) / rate)
      const vm = vv.reduce((x, y) => x + y, 0) / vv.length
      let z = 0
      let lo = 0
      let hi = 0
      let loSt = 0
      for (let i = 1; i < vv.length; i++) {
        z += (vv[i - 1] + vv[i] - 2 * vm) / 2 / rate
        lo = Math.min(lo, z)
        hi = Math.max(hi, z)
        if (i0 + i <= iOff) loSt = Math.min(loSt, z)
      }
      rng.push((hi - lo) * 100)
      drop.push(-loSt * 100)
    }
    return { tc: med(tcs), tf: med(tfs), T: med(Ts), peak: med(pk), duty: med(du), com: med(rng), drop: med(drop) }
  }
  const m0 = measure(F0, steps[2].on, steps[K - 3].off)
  const m1 = measure(Fn, span[0], span[1])
  // 足の滑り：接地中、かかと・つま先の付け根の下の点のうち床から 1.5cm 以内のコマで、(x ＋ v t) の幅
  const slip = (jj: Record<string, number[]>, which: 'old' | 'new') => {
    const r: number[] = []
    for (const st of modSteps.length ? modSteps : steps.slice(1, -1)) {
      const [a0, b0] = which === 'old' ? [st.on, st.off] : [st.on2, st.off2]
      let worst = 0
      for (const p of ['heel', 'toe']) {
        const arr = jj[`${p}${st.side}`]
        let lo = Infinity
        let hi = -Infinity
        for (let f = Math.ceil(a0 * fps); f <= Math.floor(b0 * fps) && f < N; f++) {
          if (arr[3 * f + 2] > job0.floorZ + 0.015) continue
          const x = arr[3 * f] + (v * f) / fps
          lo = Math.min(lo, x)
          hi = Math.max(hi, x)
        }
        if (hi > lo) worst = Math.max(worst, hi - lo)
      }
      r.push(worst * 100)
    }
    return med(r)
  }
  const brakeOf = (Fx: Forces, a: number, b: number) =>
    med(Fx.contacts.filter((c) => c.on >= a && c.off <= b).map((c) => {
      let J = 0
      let low = 0
      for (let i = Math.round(c.on * rate); i < Math.round(c.off * rate); i++) {
        J += Fx.fap[i] / rate
        low = Math.min(low, J)
      }
      return -low / mass
    }))
  return {
    spec, job, F: Fn, R0, steps, hDrop: h, gamma, rcEff,
    checks: {
      meanFzBw: sFz / n / F0.bw,
      driftMs2: Math.max(...info.drift),
      wanderMs2: info.wander.length ? Math.max(...info.wander) : 0,
      tc: [m0.tc, m1.tc], tf: [m0.tf, m1.tf], T: [m0.T, m1.T], peak: [m0.peak, m1.peak], duty: [m0.duty, m1.duty],
      comRangeCm: [m0.com, m1.com], comDropCm: [m0.drop, m1.drop],
      brake: [brakeOf(F0, steps[2].on, steps[K - 3].off), brakeOf(Fn, span[0], span[1])],
      slipCm: [slip(job0.joints, 'old'), slip(joints, 'new')],
      reach: [reach0, reach1],
      sideNonAlt: fc.nonAlt, footDOn: med(fc.dOn), footDOff: med(fc.dOff),
      span,
    },
  }
}
