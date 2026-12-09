// 付け方のずれの仮想実験（sim/plan-blender-mount.md の ②）の道具。使うのは sim/blender-mount.sim.ts
//   体：人ごとの Blender の体の、お腹の前（へその下）の皮膚の格子（sim/blender/body_grid.py の front）。走り1本（人 × 速さ × ふつう・groucho1・groucho2）につき Blender は1回だけ
//   書き出しは ~/Developer/research-data/blender/grid（リポジトリの外）。同じ入力の書き出しがあれば Blender を動かさない（blender-data.ts の gridOut）
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { bodyJob, gridOut, runFromPoint, type BodyData, type GridOut } from './blender-data'
import { FORMS, makeForm, type FormOut, type retime } from './blender-form'
import { loadForces, mul, tr as trM, apply, rotX, rotY, rotZ, smoothRun as smoothRunL, type Forces, type Mat, type PelvisRun } from './phone-data'
import { CUT, NOISE, BACK, warpRun } from './form-phone'
import { SNUG } from './sway-band'
import { trackOf, wobblePhone, type Mount, type Plan, type Track } from './wobble'
import { G as GRAV } from '../src/modes/phone/simulate'
import type { PhoneMeasure } from '../src/modes/phone/signal'

export const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
export const BLENDER_DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
export const FORM_KEYS = ['normal', 'groucho1', 'groucho2'] as const
export type FormKey = (typeof FORM_KEYS)[number]

// ③④ と同じ 28人（3つの速さの記録がそろい、床反力の記録が速さどうしで同じでない人）
export function listIds(RBDS: string): string[] {
  const have = (id: string, sp: string) => existsSync(join(RBDS, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS, `${id}runT${sp}forces.txt`))
  return all.filter((id) => ['25', '35', '45'].every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
}

export interface PersonRun {
  id: string
  sp: string
  body: BodyData
  F0: Forces
  forms: Record<FormKey, FormOut & { R0: ReturnType<typeof retime> }>
  grids: Record<FormKey, GridOut>
}

// 人 × 速さの、ふつう・groucho1・groucho2 の体と、お腹の前の格子（なければ Blender で作る）
// keys で作る形をしぼれる（ふつうだけで足りる段は ['normal']。ほかの形の書き出しを待たない）
export function loadPerson(RBDS: string, id: string, sp: string, keys: readonly FormKey[] = FORM_KEYS): PersonRun {
  const body = bodyJob(RBDS, id, sp)
  const F0 = loadForces(RBDS, id, sp)
  const forms = {} as PersonRun['forms']
  const grids = {} as PersonRun['grids']
  for (const k of keys) {
    const spec = FORMS.find((f) => f.key === k)!
    forms[k] = makeForm(body, F0, spec, Number(sp) / 10)
    grids[k] = gridOut({
      bin: BIN, dir: join(BLENDER_DIR, 'grid'), work: BLENDER_DIR, job: forms[k].job, tag: `${id}T${sp}-${k}-front`, side: 'front',
      asisRest: body.asisRest, asisRestRL: body.asisRestRL, blend: null,
    })
  }
  return { id, sp, body, F0, forms, grids }
}

// 格子の間の点（左右 dy・上下 dz、cm。格子は 2cm おき）：まわりの4点の皮膚の点を、重みつきで平均する（皮膚の動きでなぞる。計画書 3.1）
export function skinAt(g: GridOut, dy: number, dz: number): V3[] {
  const gy = g.meta.gridY
  const gz = g.meta.gridZ
  const cl = (x: number, xs: number[]) => Math.min(xs[xs.length - 1], Math.max(xs[0], x))
  const y = cl(dy, gy)
  const z = cl(dz, gz)
  const iy = Math.min(gy.length - 2, Math.max(0, gy.findIndex((_, i) => i + 1 < gy.length && y <= gy[i + 1])))
  const iz = Math.min(gz.length - 2, Math.max(0, gz.findIndex((_, i) => i + 1 < gz.length && z <= gz[i + 1])))
  const wy = (y - gy[iy]) / (gy[iy + 1] - gy[iy])
  const wz = (z - gz[iz]) / (gz[iz + 1] - gz[iz])
  const corners: [number, number, number][] = [
    [gy[iy], gz[iz], (1 - wy) * (1 - wz)], [gy[iy + 1], gz[iz], wy * (1 - wz)],
    [gy[iy], gz[iz + 1], (1 - wy) * wz], [gy[iy + 1], gz[iz + 1], wy * wz],
  ]
  const ps = corners.filter((c) => c[2] > 1e-9).map((c) => ({ w: c[2], p: g.skin(c[0], c[1]) }))
  const N = ps[0].p.length
  return Array.from({ length: N }, (_, f) => {
    const o: V3 = [0, 0, 0]
    for (const { w, p } of ps) for (let k = 0; k < 3; k++) o[k] += w * p[f][k]
    return o
  })
}
// 格子の間の点の、立った形の面の向き（外向き。まわりの4点の向きの重みつきの平均）
export function normalAt(g: GridOut, dy: number, dz: number): V3 {
  let o: V3 = [0, 0, 0]
  let best = Infinity
  for (const p of g.meta.points) {
    const d = Math.hypot(p.dy - dy, p.dz - dz)
    if (d < best) {
      best = d
      o = p.normal
    }
  }
  return o
}

// ================= 付け方・仮想のスマホ（アプリに通すところは sim/mount-app.ts） =================

// 付け方（1回の付け方）。位置：左右 dy・上下 dz（cm、もとの点から。体の左・上が正）、out（m、お腹の面から外へ）。
// 向き：pitch（前後）・roll（左右）・yaw（ひねり）（度、体の座標の y・x・z 軸まわり）、cls：持ち方の形（0〜3。ORIENT_CLASSES）。
// ゆるさ：fScale（ふつうのベルト SNUG のばねの固有の周波数の何倍か）・zeta（減衰の割合）・gapMm（あそびの片側、並進の3方向）
export interface Look { dy: number; dz: number; out: number; pitch: number; roll: number; yaw: number; cls: number; fScale: number; zeta: number; gapMm: number }
export type DriftKind = 'none' | 'tilt' | 'jump'
// 組み合わせ：A（基準をとった付け方）、B（比べる区間の付け方。付け直しなしなら A と同じ）、走っている間のずれ
export interface Combo { key: string; A: Look; B: Look; remount: boolean; drift: DriftKind; driftDeg: number; driftAt: number; driftPhi: number }

// 持ち方の形（直し③）。もと（cls 0）は本人の決め（2026-12-07）：横向き・上の端を体の左。画面は外（前）向き
//   （画面の向きは決めにないが、記録の 11-09・11-26 の iPhone はどちらも、上の端が左・画面が前だった。sim/result-mount-widths.md の①）
//   スマホの座標（x 画面の右・y 上の端・z 画面から外）→ 体の座標（x 前・y 左・z 上）。cls 0：x→下・y→左・z→前
const M_RULE: Mat = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]]
export const ORIENT_CLASSES: { name: string; M: Mat }[] = [
  { name: '横・上の端を左（本人の決め）', M: M_RULE },
  { name: '横・上の端を右', M: mul(M_RULE, rotZ(180)) },
  { name: '縦・上の端を上', M: mul(M_RULE, rotZ(-90)) },
  { name: '縦・上の端を下', M: mul(M_RULE, rotZ(90)) },
]
export const NOMINAL: Look = { dy: 0, dz: 0, out: 0, pitch: 0, roll: 0, yaw: 0, cls: 0, fScale: 1, zeta: 0.25, gapMm: 0 }
export const NO_SHIFT: Combo = { key: 'none', A: NOMINAL, B: NOMINAL, remount: false, drift: 'none', driftDeg: 0, driftAt: 0, driftPhi: 0 }
export const orientOf = (l: Look): Mat => mul(rotZ(l.yaw), mul(rotY(l.pitch), mul(rotX(l.roll), ORIENT_CLASSES[l.cls].M)))
export const mountOf = (l: Look): Mount => ({
  ...SNUG,
  fT: SNUG.fT.map((x) => x * l.fScale) as V3,
  fR: SNUG.fR.map((x) => x * l.fScale) as V3,
  zT: [l.zeta, l.zeta, l.zeta],
  zR: [l.zeta, l.zeta, l.zeta],
  gapT: [l.gapMm / 1000, l.gapMm / 1000, l.gapMm / 1000],
})

// 時間の決め（計画書の直し④の前の読み方：結果の前に決めた）
export const T_REMOUNT = 780 // 付け直す秒（13分。基準は 30秒〜3分・5〜12分とも付け方 A でとる）
export const T_NORMAL = 900 // ふつうの走りの長さ（15分）。外れた声 (c) はこの中で数える
export const T_SECTION = 60 // 崩れの区間の長さ（ふつうの走りに続ける）

// 1本（30秒弱）の走りの、同じ足の着地からの切り出しを、start 秒の位相から seconds 秒ぶんつなぐ（wobble.ts の tile と同じ切り出し。始めの位相をずらせる）
export function tileFrom(tr: Track, on: number[], start: number, seconds: number): Track {
  const ok = on.filter((t) => t > 0.5 && t < tr.n / tr.fps - 0.5)
  let k1 = ok.length - 1
  if (k1 % 2) k1--
  const f0 = Math.round(ok[0] * tr.fps)
  const len = Math.round(ok[k1] * tr.fps) - f0
  const off = Math.round(start * tr.fps) % len
  const total = Math.ceil(seconds * tr.fps) + 10
  const idx = Array.from({ length: total }, (_, i) => f0 + ((i + off) % len))
  return { fps: tr.fps, n: total, acc: idx.map((i) => tr.acc[i]), R: idx.map((i) => tr.R[i]), omega: idx.map((i) => tr.omega[i]), alpha: idx.map((i) => tr.alpha[i]) }
}

// 重心だけ（骨盤は重心と同じに動き、回らない）の支点の動き。床反力 ÷ 体の重さ
export function comTrack(F: Forces, fps = 150): Track {
  const m = F.bw / GRAV
  const n = Math.floor(((F.fz.length - 1) / F.rate) * fps)
  const lin = (x: number[], u: number) => {
    const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
    return x[i] + (x[i + 1] - x[i]) * (u - i)
  }
  const I: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const acc = Array.from({ length: n }, (_, f) => {
    const u = (f / fps) * F.rate
    return [lin(F.fap, u) / m, lin(F.fml, u) / m, lin(F.fz, u) / m - GRAV] as V3
  })
  return { fps, n, acc, R: acc.map(() => I), omega: acc.map(() => [0, 0, 0] as V3), alpha: acc.map(() => [0, 0, 0] as V3) }
}

// 5つの扱い（③ と同じ名前）。前に付けたので、印の点は「左右の ASIS の印の真ん中 ＋ 骨盤に固い、スマホの場所までのずれ」
export type Treat = 'Gm' | 'Gs' | 'Wm' | 'Ws' | 'com'
export const TREATS: { k: Treat; base: 'm' | 's' | 'com'; name: string }[] = [
  { k: 'Gm', base: 'm', name: 'G・印の点' },
  { k: 'Gs', base: 's', name: 'G・皮膚の点（Blender の崩れの体）' },
  { k: 'Wm', base: 'm', name: 'W・印の点' },
  { k: 'Ws', base: 's', name: 'W・皮膚の点' },
  { k: 'com', base: 'com', name: '重心だけ' },
]

// 付け方の場所の、皮膚の点の動き（格子の間をなぞり、面の外へ out）。世界の座標
function placeOf(g: GridOut, l: Look): V3[] {
  const p = skinAt(g, l.dy, l.dz)
  if (!l.out) return p
  const n = normalAt(g, l.dy, l.dz)
  const R0t = trM(g.meta.pelvisRestRot)
  return p.map((x, f) => {
    const nw = apply(mul(g.pelvisW[f], R0t), n)
    return [x[0] + l.out * nw[0], x[1] + l.out * nw[1], x[2] + l.out * nw[2]] as V3
  })
}

// 人 × 速さ × 付け方の場所 の、扱いごとの骨盤の走り（PelvisRun。スマホの点は BACK の重みでその点）と、tile に使う着地
export interface Source { run: PelvisRun; off?: V3; on: number[]; com?: Track }
export function sourcesOf(p: PersonRun, l: Look): { normal: Record<'m' | 's' | 'com', Source>; forms: Record<'groucho1' | 'groucho2', Record<Treat, Source>> } {
  const fps = p.forms.normal.job.fps
  const g = p.grids.normal
  const asisMid: V3[] = p.body.run.pos['R.ASIS'].map((a, f) => [0, 1, 2].map((k) => (a[k] + p.body.run.pos['L.ASIS'][f][k]) / 2) as V3)
  const runM = runFromPoint(asisMid, p.body.run.R, fps)
  const P = placeOf(g, l)
  // 印の点からスマホの場所までの、骨盤に固いずれ（体の座標。コマごとの真ん中）
  const xs: number[][] = [[], [], []]
  for (let f = 0; f < Math.min(P.length, runM.frames); f++) {
    const d = [0, 1, 2].map((k) => P[f][k] - asisMid[f][k])
    const R = runM.R[f]
    for (let k = 0; k < 3; k++) xs[k].push(R[0][k] * d[0] + R[1][k] * d[1] + R[2][k] * d[2])
  }
  const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]
  const offM: V3 = [mid(xs[0]), mid(xs[1]), mid(xs[2])]
  const runS = runFromPoint(P, g.pelvisW, fps)
  const on0 = p.F0.contacts.map((c) => c.on)
  const normal = { m: { run: runM, off: offM, on: on0 }, s: { run: runS, on: on0 }, com: { run: runM, on: on0, com: comTrack(p.F0) } }
  const forms = {} as Record<'groucho1' | 'groucho2', Record<Treat, Source>>
  for (const k of ['groucho1', 'groucho2'] as const) {
    if (!p.forms[k]) continue // ふつうだけを読んだとき
    const fm = p.forms[k]
    const [a, b] = fm.checks.span
    const on = fm.F.contacts.map((c) => c.on).filter((t) => t >= a && t <= b)
    const gk = p.grids[k]
    forms[k] = {
      Gm: { run: warpRun(runM, fm.R0, 'G'), off: offM, on },
      Wm: { run: warpRun(runM, fm.R0, 'W'), off: offM, on },
      Gs: { run: runFromPoint(placeOf(gk, l), gk.pelvisW, fps), on },
      Ws: { run: warpRun(runS, fm.R0, 'W'), on },
      com: { run: runM, on: fm.F.contacts.map((c) => c.on).filter((t) => t >= a && t <= b), com: comTrack(fm.F) },
    }
  }
  return { normal, forms }
}

// 仮想のスマホの値（t0〜t1 秒）。付け方 l、走っている間のずれ（drift。付けた時刻 since から数える：付け直すと、ずれは 0 に戻る）。
// 重心だけはかたく付けた形（揺れのモデルを通さない。計画書 3.3）
export function phoneSeg(src: Source, l: Look, c: Combo, t0: number, t1: number, seed: number, since = 0): PhoneMeasure[] {
  const M = orientOf(l)
  const o = { ...NOISE, seed, from: 0.05, to: t1 - t0 }
  const shift = (ms: PhoneMeasure[]) => ms.map((m) => ({ ...m, t: m.t + t0 }))
  if (src.com) {
    const tr = tileFrom(src.com, src.on, t0, t1 - t0 + 2)
    return shift(wobblePhone(tr, { mount: { ...SNUG, lever: [0, 0, 0] } }, M, { ...o, rigid: true }).ms)
  }
  const mnt = mountOf(l)
  const sm = smoothRunL(src.run, CUT)
  const lev = mnt.lever
  const base = src.off ?? [0, 0, 0]
  const tr = tileFrom(trackOf(sm, { ...BACK, off: [base[0] - lev[0], base[1] - lev[1], base[2] - lev[2]] }), src.on, t0, t1 - t0 + 2)
  const axis: V3 = [Math.cos((c.driftPhi * Math.PI) / 180), Math.sin((c.driftPhi * Math.PI) / 180), 0]
  const rad = (c.driftDeg * Math.PI) / 180
  const ang = (t: number) =>
    c.drift === 'tilt' ? rad * Math.min(1, (t - since) / T_NORMAL) : c.drift === 'jump' && c.driftAt >= since ? rad * Math.min(1, Math.max(0, (t - c.driftAt) / 0.15)) : 0
  const plan: Plan = { mount: mnt, ...(c.drift !== 'none' ? { eqR: (t: number) => axis.map((x) => x * ang(t + t0)) as V3 } : {}) }
  return shift(wobblePhone(tr, plan, M, o).ms)
}

// ラテン超方格（d 次元・n 点、0〜1）。種で決まる
export function lhs(n: number, d: number, seed: number): number[][] {
  let x = seed >>> 0
  const rnd = () => {
    x = (x * 1664525 + 1013904223) >>> 0
    return x / 4294967296
  }
  const cols = Array.from({ length: d }, () => {
    const perm = Array.from({ length: n }, (_, i) => i)
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[perm[i], perm[j]] = [perm[j], perm[i]]
    }
    return perm.map((k) => (k + rnd()) / n)
  })
  return Array.from({ length: n }, (_, i) => cols.map((c) => c[i]))
}

// ずれの幅（計画書の 3.2 と直し②。出どころは計画書に書いた）。lo〜hi の一様
export const WIDTHS = {
  dy: [-3, 3], dz: [-3, 3], out: [0, 0.02], // 位置：仮（記録では測れない）
  pitch: [-6, 6], roll: [-6, 6], // 前後・左右の傾き：記録（iPhone 7 回の付け方、平均から最大 5.5°）
  yaw: [-20, 20], // ひねり：仮（前向きがある記録は 3 回だけ）
  fScale: [0.5, 1.5], zeta: [0.15, 0.3], gapMm: [0, 3], // ゆるさ：仮（直し④で、本物に合わせた揺れに置き換える）
  tiltDeg: [0, 2], // 走っている間にゆっくり傾く（15分あたり）：記録（15分あたりの増え −0.8〜1.9°）
  jumpDeg: [5, 25], // 急にずれる（1回）：仮（記録には 6〜44° の飛びがあるが、止まった・付け直した・姿勢との区別がつかない）
  jumpAt: [180, 900], // 急にずれる時刻（秒）：仮
} as const
const at = (r: readonly number[], u: number) => r[0] + (r[1] - r[0]) * u
const lookOf = (u: number[], cls: number): Look => ({
  dy: at(WIDTHS.dy, u[0]), dz: at(WIDTHS.dz, u[1]), out: at(WIDTHS.out, u[2]), pitch: at(WIDTHS.pitch, u[3]), roll: at(WIDTHS.roll, u[4]), yaw: at(WIDTHS.yaw, u[5]),
  cls, fScale: at(WIDTHS.fScale, u[6]), zeta: at(WIDTHS.zeta, u[7]), gapMm: at(WIDTHS.gapMm, u[8]),
})
// n 通りの組み合わせ。持ち方の形（A）・付け直しの有無・走っている間のずれの種類は、順に回して同じ数ずつ（計画書 3.3）。付け直しの B の形は一様に引く
export function combos(n: number, seed = 20261209): Combo[] {
  const u = lhs(n, 22, seed)
  const kinds: DriftKind[] = ['none', 'tilt', 'jump']
  return u.map((x, i) => {
    const remount = Math.floor(i / 4) % 2 === 1
    const drift = kinds[Math.floor(i / 8) % 3]
    const A = lookOf(x.slice(0, 9), i % 4)
    const B = remount ? lookOf(x.slice(9, 18), Math.min(3, Math.floor(x[18] * 4))) : A
    return {
      key: `c${i}`, A, B, remount, drift,
      driftDeg: drift === 'tilt' ? at(WIDTHS.tiltDeg, x[19]) : drift === 'jump' ? at(WIDTHS.jumpDeg, x[19]) : 0,
      driftAt: at(WIDTHS.jumpAt, x[20]), driftPhi: x[21] * 360,
    }
  })
}
