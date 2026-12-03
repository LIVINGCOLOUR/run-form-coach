// 仮想実験：よい走りの体（Blender）。2026-12-03 本人が Blender の走る体を見て「腕がほとんど振れていない、走りが不気味」と言ったので、
//   脚と骨盤は研究データ（RBDS）のよいフォームの人のまま、上体（腕・胸の回り・前傾・首・頭）を、本物の動きの記録と決まりで作り直す。
//   腰のスマホの仮想実験（sim/plan-blender-mount.md）は、この体の上でやる。
//
// 何をするか：
//   1. 人を選ぶ：RBDS の秒速 2.5m で、アプリの見本と同じ決まり（scripts/build-reference.mjs：着地のすねが鉛直に近い上位4分の1）の中から、
//      着地のかかとが腰に一番近い人（sim/landing-data.ts の truthOfContacts。印の点が直立と走りで合わない人は数えない）
//   2. もとの体（body.py：胸から上は骨盤の平均の向きで止め、腕は「太ももの角度 × −0.8」の式）と、
//      よい上体の体（sim/blender/body_ideal.py）を、同じ人・同じ脚（③ の「ふつう」の job）で作り、お腹（へその下）の格子の点も書き出す（body_grid.py の front）
//      よい上体：腕と胸の揺れは CMU の動きの記録（IDEAL_CMU の走り。mocap.cs.cmu.edu、FAQ「写し・作り変え・配布に許しは要らない」）、肘の曲がりの平均は Yegian 2019（下の ELBOW_MEAN）、
//      上体の前傾はアプリの速さごとのよい例（camera/params.ts の goodAt(9).trunk.mid）、頭は揺らさない
//   3. 腰の点が変わるか：骨盤に固い点・お腹の皮膚の点（格子の 63点）・腰の後ろの皮膚の点の、もととの差（mm）と、
//      お腹の皮膚の点から出したアプリの値（腰スマホ、同じ雑音の種）の、もととの差
//   4. IDEAL_RENDER=1 のとき：真横と正面の全身の動画と、1周を並べた静止画（もと・よい上体）を ~/Developer/research-data/blender/ideal/ に描き、
//      描いたのと同じ姿勢で上体の動きを測る（sim/blender/render_ideal.py）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-ideal.sim.ts（結果は sim/result-blender-ideal.md）
//   CMU_DIR：CMU の ASF/AMC の置き場所（既定 ~/Developer/research-data/cmu-mocap/amc）。IDEAL_ID：人を決めて動かす（既定は 1 の決まりで選ぶ）
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { bodyJob, gridOut, runFromPoint, type BodyJob, type GridOut } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { CUT, appSecs, q } from './form-phone'
import { loadRbdsLanding, truthOfContacts } from './landing-data'
import { loadForces, smoothRun } from './phone-data'
import { KEYS, phoneOf, valOf } from './sway-band'
import { goodAt } from '../src/modes/camera/params'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const CMU = process.env.CMU_DIR ?? join(homedir(), 'Developer/research-data/cmu-mocap/amc')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-ideal.md'
const RENDER = process.env.IDEAL_RENDER === '1'
const SP = '25'
const KMH = 9 // 秒速 2.5m
// CMU の走り：秒速 2.5m に一番近い速さの記録（subject 16 の 35・36。印から 2.67・2.79m/s）。ほかの人（9・35）は秒速 3.2〜3.6m
const IDEAL_CMU = { trials: ['16_35', '16_36'], harmonics: 4 }
// 肘の曲がりの1周の平均（度、0 でまっすぐ）：Yegian ら 2019（J Exp Biol 222:jeb197228）の、ふつうに走ったとき（BR、8人、2.90〜3.22m/s）の
// 「1.61±0.10 rad」（≒92°。本文の Results。人による違いの標準偏差は Discussion で 0.274 rad ≒ 16°）。CMU の subject 16 の記録は 115° で、それより 1.4 標準偏差ほど深い
const ELBOW_MEAN = (1.61 * 180) / Math.PI
// 手：軽く握った形（グー。2026-12-03 本人「手をグーにしてください」）。指の骨ごとの立った形からの回り（度、骨の座標の X・Y・Z。右手は body_ideal.py で鏡にする）。
//   根拠のある値ではなく、見た目のため。手の近くから描いて選び、指が手のひら・ほかの指にめりこまないこと（sim/blender/render_ideal.py の面の交わり）で上限を決めた：
//   4本の指は、MP・PIP・DIP（根元から）を 49〜60°・63°・42° まで曲げると、手のひらの面との交わりが 0。同じ形で 1.03 倍（0.72÷0.7）にすると 12 組、
//   はじめに目で選んだ 70〜85°・90°・60° では 188 組交わった（MakeHuman の体は骨の重みで皮膚を動かすだけなので、強く握ると指先が手のひらにめりこむ）。
//   そのため、指先が手のひらに届かない、少し開いた握りになっている。親指は、人さし指の先の前に添える形（親指を手のひらの側へ入れると、0.7 の握りでも手のひら・指と 12〜132 組交わった）
const FIST = {
  thumb: [[15, 10, 0], [20, 0, 0], [15, 0, 0]],
  index: [[49, 0, 0], [63, 0, 0], [42, 0, 0]],
  middle: [[52, 0, 0], [63, 0, 0], [42, 0, 0]],
  ring: [[56, 0, 0], [63, 0, 0], [42, 0, 0]],
  pinky: [[60, 0, 0], [63, 0, 0], [42, 0, 0]],
}
const LEAN = goodAt(KMH).trunk.mid // アプリの「上体」（股関節の真ん中 → 肩の真ん中の線、鉛直から前へ）の、時速 9km のよい例の真ん中

const lines: string[] = []
const say = (s = '') => lines.push(s)
const f1 = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const med = (a: number[]) => q(a.filter(Number.isFinite), 0.5)

function listIds(): string[] {
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  return all.filter((id) => ['25', '35', '45'].every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
}

interface Pick { id: string; shank: number; shankR: number; shankL: number; heel: number; cad: number; stance: number; brake: number; n: number }
function pickRunner(ids: string[]): { rows: Pick[]; skipped: string[]; chosen: string; top: string[] } {
  const rows: Pick[] = []
  const skipped: string[] = []
  for (const id of ids) {
    try {
      const tr = loadRbdsLanding(RBDS!, id, SP)
      const c = truthOfContacts(tr)
      const T = tr.contacts[tr.contacts.length - 1].on - tr.contacts[0].on
      rows.push({
        id, n: c.length, cad: ((tr.contacts.length - 1) / T) * 60, shank: med(c.map((x) => x.shank)), shankR: med(c.filter((x) => x.side === 'R').map((x) => x.shank)),
        shankL: med(c.filter((x) => x.side === 'L').map((x) => x.shank)), heel: med(c.map((x) => x.heel)), stance: med(c.map((x) => x.stance)), brake: med(c.map((x) => x.brakePeak)),
      })
    } catch (e) {
      skipped.push(`${id}（${(e as Error).message.replace(/^RBDS\d+: /, '')}）`)
    }
  }
  rows.sort((a, b) => a.shank - b.shank)
  const top = rows.slice(0, Math.round(rows.length / 4))
  const chosen = process.env.IDEAL_ID ?? top.slice().sort((a, b) => a.heel - b.heel)[0].id
  return { rows, skipped, chosen, top: top.map((r) => r.id) }
}

// 2つの点の動きの差（mm）：二乗平均と最大。dyn は、差の平均（いつも同じだけずれている分）を引いた残りの二乗平均（揺れ方の違い）、
// mean は差の平均（x 前・y 左・z 上）
function diffMm(a: V3[], b: V3[]) {
  let s = 0
  let m = 0
  const mean: V3 = [0, 0, 0]
  for (let f = 0; f < a.length; f++) {
    const d = Math.hypot(a[f][0] - b[f][0], a[f][1] - b[f][1], a[f][2] - b[f][2]) * 1000
    s += d * d
    m = Math.max(m, d)
    for (let k = 0; k < 3; k++) mean[k] += ((b[f][k] - a[f][k]) * 1000) / a.length
  }
  let sd = 0
  for (let f = 0; f < a.length; f++) sd += [0, 1, 2].reduce((acc, k) => acc + ((b[f][k] - a[f][k]) * 1000 - mean[k]) ** 2, 0)
  return { rms: Math.sqrt(s / a.length), max: m, dyn: Math.sqrt(sd / a.length), mean }
}

it('よい走りの体（上体を本物の動きの記録で作り直す）と、腰の点が変わらないかの確かめ', () => {
  if (!RBDS || !existsSync(BIN) || !existsSync(CMU)) {
    console.log('RBDS_DIR・Blender・CMU_DIR のどれかがないので飛ばした')
    return
  }
  const P = pickRunner(listIds())
  const id = P.chosen
  const body = bodyJob(RBDS, id, SP)
  const normal = makeForm(body, loadForces(RBDS, id, SP), FORMS[0], Number(SP) / 10)
  const idir = join(DIR, 'ideal')
  const blendDir = join(idir, 'blend')
  // もと：sim/blender-mount-front.sim.ts と同じ job（指紋が同じなので、grid/ の書き出しをそのまま使う。.blend がなければ作り直して保存する）
  const old = gridOut({ bin: BIN, dir: join(DIR, 'grid'), work: DIR, job: normal.job, tag: `${id}T${SP}-normal-front`, side: 'front', asisRest: body.asisRest, asisRestRL: body.asisRestRL, blend: RENDER ? join(blendDir, `${id}T${SP}-normal-front.blend`) : null })
  const upper = { cmuDir: CMU, trials: IDEAL_CMU.trials, harmonics: IDEAL_CMU.harmonics, leanDeg: LEAN, elbowMeanDeg: ELBOW_MEAN, fist: FIST }
  const idealJob = { ...normal.job, upper } as unknown as BodyJob
  const ideal = gridOut({
    bin: BIN, dir: join(idir, 'grid'), work: DIR, job: idealJob, tag: `${id}T${SP}-ideal-front`, side: 'front', asisRest: body.asisRest, asisRestRL: body.asisRestRL,
    script: 'sim/blender/body_ideal.py', blend: RENDER ? join(blendDir, `${id}T${SP}-ideal-front.blend`) : null,
  })
  const U = ideal.body.meta.upper as {
    cmu: { trial: string; speedMs: number; halfCycles: number }[]; elbowShiftDeg: number; leanDeg: number; chestTiltDeg: number; chestSwayRangeDeg: { roll: number; pitch: number; yaw: number }
    arms: Record<'l' | 'r', { flexMinDeg: number; flexMaxDeg: number; elbowFlexMinDeg: number; elbowFlexMaxDeg: number; elbowFlexMeanDeg: number }>; phase: { halfCycles: number; halfMedianS: number }
  }

  say('# よい走りの体：上体を本物の動きの記録で作り直す（sim/blender-ideal.sim.ts）')
  say()
  say('Blender の走る体の上体（腕・胸・首・頭）を作り直し、腰のスマホの点が変わらないかを確かめた。脚と骨盤は研究データ（RBDS：Fukuchi 2017）の印のまま。')
  say()
  say('## 1. 人の選び方')
  say()
  say(`秒速 2.5m。アプリの見本と同じ決まり（scripts/build-reference.mjs：着地のすねが鉛直に近い上位4分の1）の ${P.top.length} 人の中から、着地のかかとが腰に一番近い人（**${id}**）。` +
    `数えたのは、印の点が直立と走りで合う ${P.rows.length} 人（sim/landing-data.ts の loadRbdsLanding。合わずに数えなかった人：${P.skipped.join('、') || 'なし'}）。`)
  say()
  say('| 人 | 着地のすね（度、前へ +。右・左） | 着地のかかと − 腰（脚の長さ比） | ピッチ（歩/分） | 接地時間（秒） | ブレーキの山（体重比） |')
  say('|---|---|---|---|---|---|')
  for (const r of P.rows) say(`| ${r.id === id ? `**${r.id}**` : r.id}${P.top.includes(r.id) ? '（上位4分の1）' : ''} | ${f1(r.shank)}（${f1(r.shankR)}・${f1(r.shankL)}） | ${f1(r.heel, 3)} | ${f1(r.cad, 0)} | ${f1(r.stance, 3)} | ${f1(r.brake, 2)} |`)
  say()
  say(`- 真ん中：すね ${f1(med(P.rows.map((r) => r.shank)))}°・かかと ${f1(med(P.rows.map((r) => r.heel)), 3)}・ピッチ ${f1(med(P.rows.map((r) => r.cad)), 0)}。値は接地ごとの真ん中`)
  say()
  say('## 2. 上体の作り方')
  say()
  say(`- 腕・胸の揺れ：CMU の動きの記録（${U.cmu.map((c) => `${c.trial}：${f1(c.speedMs, 2)}m/s・半周 ${c.halfCycles}`).join('、')}）。胸の座標の上腕・前腕の向きと、胸の向きの揺れを、` +
    `右の太ももが一番前の瞬間を 0・左を 0.5 とする1周の割合でそろえ、左右対称にして ${IDEAL_CMU.harmonics} 本の高調波でならした。RBDS の走りにも同じ割合を付けた（半周 ${U.phase.halfCycles}、真ん中 ${f1(U.phase.halfMedianS, 3)} 秒）`)
  say(`- 上体の前傾：股関節の真ん中 → 肩の真ん中の線の平均を ${f1(LEAN)}°（アプリの時速 ${KMH}km のよい例の上体の真ん中、goodAt）。できた値 ${f1(U.leanDeg, 2)}°（胸を ${f1(U.chestTiltDeg)}° 前へ）`)
  say(`- 肘：記録の肘の曲がり（1周の平均）を ${f1(U.elbowShiftDeg)}° ずらし、平均 ${f1(ELBOW_MEAN)}°（Yegian ら 2019、ふつうに走ったとき 8人・2.90〜3.22m/s の 1.61 rad。人による違い ±16°）にした。1周の中の変わり方は記録のまま`)
  say(`- 胸の揺れの幅（置いた値、度）：上から見た回り ${f1(U.chestSwayRangeDeg.yaw)}・前後 ${f1(U.chestSwayRangeDeg.pitch)}・左右 ${f1(U.chestSwayRangeDeg.roll)}`)
  for (const b of ['l', 'r'] as const) {
    const a = U.arms[b]
    say(`- ${b === 'l' ? '左' : '右'}腕（置いた値、胸の座標）：上腕 ${f1(a.flexMinDeg)}〜${f1(a.flexMaxDeg)}°（鉛直下から前へ +）、肘の曲がり ${f1(a.elbowFlexMinDeg)}〜${f1(a.elbowFlexMaxDeg)}°（0 でまっすぐ。肘の内側の角は 180 から引いた値）`)
  }
  say('- 頭：走る向きと立った形の向きのまま（揺らさない）。首は胸と頭の真ん中')
  say('- 手：指を曲げて軽く握った形（グー）。どのコマも同じ形。角度は手の近くから描いて目で選び、指が手のひら・ほかの指にめりこまないところで止めた（sim/blender-ideal.sim.ts の FIST）。指先は手のひらに届かない、少し開いた握り')
  say()

  // ---- 3. 腰の点 ----
  say('## 3. 腰の点は変わるか（もと − よい上体、同じ人・同じ脚）')
  say()
  const N = old.body.meta.frames
  expect(ideal.body.meta.frames).toBe(N)
  const pelvisDiff = (() => {
    let m = 0
    const a = old.pelvisW
    const b = ideal.pelvisW
    for (let f = 0; f < N; f++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m = Math.max(m, Math.abs(a[f][i][j] - b[f][i][j]))
    return m
  })()
  const rigid = diffMm(old.rigid(0, 0), ideal.rigid(0, 0))
  const skin = diffMm(old.skin(0, 0), ideal.skin(0, 0))
  const grid = old.meta.points.map((p) => ({ p, d: diffMm(old.skin(p.dy, p.dz), ideal.skin(p.dy, p.dz)) }))
  grid.sort((a, b) => b.d.rms - a.d.rms)
  const back = { rigid: diffMm(old.body.v3('rigid'), ideal.body.v3('rigid')), skin: diffMm(old.body.v3('skin'), ideal.body.v3('skin')), patch: diffMm(old.body.v3('patch'), ideal.body.v3('patch')) }
  const sr = (g: GridOut) => diffMm(g.skin(0, 0), g.rigid(0, 0)).rms
  say(`- 骨盤の骨の向き：成分の差の最大 ${pelvisDiff.toExponential(1)}`)
  say(`- お腹の真ん中（格子 0,0）：骨盤に固い点 二乗平均 ${f1(rigid.rms, 3)}mm・最大 ${f1(rigid.max, 3)}mm、皮膚の点 二乗平均 ${f1(skin.rms, 2)}mm・最大 ${f1(skin.max, 2)}mm。` +
    `そのうち、いつも同じだけずれている分（差の平均、前 ${f1(skin.mean[0], 1)}・左 ${f1(skin.mean[1], 1)}・上 ${f1(skin.mean[2], 1)}mm）を引いた揺れ方の違いは ${f1(skin.dyn, 2)}mm`)
  say(`- お腹の格子 63点の皮膚：差の二乗平均が一番大きい点 (${grid[0].p.dy}, ${grid[0].p.dz})cm で ${f1(grid[0].d.rms, 2)}mm（最大 ${f1(grid[0].d.max, 2)}mm、揺れ方の違い ${f1(grid[0].d.dyn, 2)}mm）、` +
    `63点の真ん中 ${f1(med(grid.map((g) => g.d.rms)), 2)}mm（揺れ方の違いの真ん中 ${f1(med(grid.map((g) => g.d.dyn)), 2)}mm、一番大きい ${f1(Math.max(...grid.map((g) => g.d.dyn)), 2)}mm）`)
  say(`- 皮膚と固い点の差（お腹の真ん中、二乗平均。sim/result-blender-mount-front.md の「お腹の皮膚の点と、骨盤に固い点の動きの差」と同じ数え方）：もと ${f1(sr(old), 2)}mm → よい上体 ${f1(sr(ideal), 2)}mm`)
  say(`- 腰の後ろ（PSIS の真ん中）：固い点 ${f1(back.rigid.rms, 3)}mm、皮膚の点 ${f1(back.skin.rms, 2)}mm（最大 ${f1(back.skin.max, 2)}mm）、半径 3cm の面 ${f1(back.patch.rms, 2)}mm`)
  say()
  // アプリの値（お腹の皮膚の点、雑音の種は同じ）
  const fps = normal.job.fps
  const [a0, b0] = normal.checks.span
  const seed = Number(id.slice(4)) * 10 + 1
  const valsOf = (g: GridOut) => {
    const ms = phoneOf(smoothRun(runFromPoint(g.skin(0, 0), g.pelvisW, fps), CUT), {}, seed)
    const secs = appSecs(ms, a0, b0)
    return Object.fromEntries(KEYS.map((k) => [k.k, med(secs.map((s) => valOf(s, k.k) ?? NaN))]))
  }
  const vo = valsOf(old)
  const vi = valsOf(ideal)
  say(`お腹の皮膚の点（格子 0,0）から出したアプリの値（1秒ごとの値の真ん中、${f1(a0, 0)}〜${f1(b0, 0)} 秒。雑音の種は同じ）：`)
  say()
  say('| 値 | もと | よい上体 | 差 |')
  say('|---|---|---|---|')
  for (const k of KEYS) {
    const d = vi[k.k] - vo[k.k]
    say(`| ${k.name} | ${f1(vo[k.k], 2)} | ${f1(vi[k.k], 2)} | ${d >= 0 ? '+' : '−'}${f1(Math.abs(d), 2)}（${f1((100 * d) / Math.abs(vo[k.k]), 1)}%） |`)
  }
  say()

  // ---- 4. 描く・測る ----
  if (RENDER) {
    const vdir = join(idir, 'video')
    mkdirSync(vdir, { recursive: true })
    const S = 10 * 150 + 1
    const stride = Math.round(2 * U.phase.halfMedianS * fps)
    const frames: number[] = []
    const kind: string[] = []
    for (let i = 0; i * 1.25 < 1.2 * stride; i++) frames.push(S + Math.round(i * 1.25)), kind.push('0.25倍のスロー')
    for (let i = 0; i * 5 < 3 * stride; i++) frames.push(S + i * 5), kind.push('実時間')
    const measure = Array.from({ length: Math.round((4 * stride) / 2) }, (_, i) => S + 2 * i)
    const versions = [
      { key: 'old', g: old, blend: join(blendDir, `${id}T${SP}-normal-front.blend`), label: `もとの体（胸から上は骨盤の平均の向き・腕は式）　${id}　秒速2.5m` },
      { key: 'ideal', g: ideal, blend: join(blendDir, `${id}T${SP}-ideal-front.blend`), label: `よい上体（腕・胸の回り：CMU の記録、肘の平均 ${f1(ELBOW_MEAN, 0)}°、前傾 ${f1(LEAN)}°、\n頭は揺らさない、手はグー）　${id}　秒速2.5m` },
    ]
    const meas: Record<string, { rows: Record<string, number>[] }> = {}
    for (const v of versions) {
      const tmp = join(vdir, `frames-${v.key}`)
      rmSync(tmp, { recursive: true, force: true })
      mkdirSync(tmp, { recursive: true })
      const plan = { out: tmp, prefix: v.key, floor: normal.job.floorZ, grid: v.g.base + '.grid.json', frames, labels: kind.map((k) => `${v.label}\n${k}`), measure, measureOut: join(vdir, `measure-${v.key}.json`), size: [480, 600] }
      writeFileSync(join(tmp, 'plan.json'), JSON.stringify(plan))
      const log = execFileSync(BIN, ['-b', v.blend, '--python', 'sim/blender/render_ideal.py', '--', join(tmp, 'plan.json')], { encoding: 'utf8', maxBuffer: 256 << 20 })
      if (!log.includes('RENDER_IDEAL_OK')) throw new Error(`${v.key}：描けませんでした\n${log.slice(-2000)}`)
      meas[v.key] = JSON.parse(readFileSync(plan.measureOut, 'utf8'))
    }
    const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args])
    const seq = (k: string, view: string) => ['-framerate', '30', '-i', join(vdir, `frames-${k}`, `${k}_${view}_%05d.png`)]
    ff([...seq('old', 'side'), ...seq('ideal', 'side'), ...seq('old', 'front'), ...seq('ideal', 'front'), '-filter_complex', '[0][1][2][3]hstack=inputs=4,format=yuv420p', '-c:v', 'libx264', '-crf', '20', join(vdir, 'ideal-vs-old.mp4')])
    ff([...seq('ideal', 'side'), ...seq('ideal', 'front'), '-filter_complex', '[0][1]hstack=inputs=2,format=yuv420p', '-c:v', 'libx264', '-crf', '20', join(vdir, 'ideal.mp4')])
    // 1周を6コマ（スローの部分から）：上から もと真横・よい真横・もと正面・よい正面
    const pick = Array.from({ length: 6 }, (_, i) => Math.round((i * stride) / 6 / 1.25))
    const inputs: string[] = []
    for (const [k, view] of [['old', 'side'], ['ideal', 'side'], ['old', 'front'], ['ideal', 'front']]) for (const i of pick) inputs.push('-i', join(vdir, `frames-${k}`, `${k}_${view}_${String(i).padStart(5, '0')}.png`))
    const layout = Array.from({ length: 24 }, (_, n) => `${(n % 6) * 480}_${Math.floor(n / 6) * 600}`).join('|')
    ff([...inputs, '-filter_complex', `${Array.from({ length: 24 }, (_, n) => `[${n}]`).join('')}xstack=inputs=24:layout=${layout},scale=1440:-1`, join(vdir, 'ideal-vs-old-sheet.png')])
    // 測った値
    const sum = (k: string) => {
      const rows = meas[k].rows
      const col = (c: string) => rows.map((r) => r[c])
      const rng = (a: number[]) => Math.max(...a) - Math.min(...a)
      const out: Record<string, string> = {}
      for (const b of ['l', 'r']) {
        out[`flex_${b}`] = `${f1(Math.min(...col(`flex_${b}`)))}〜${f1(Math.max(...col(`flex_${b}`)))}（幅 ${f1(rng(col(`flex_${b}`)))}）`
        out[`flexV_${b}`] = `${f1(Math.min(...col(`flexV_${b}`)))}〜${f1(Math.max(...col(`flexV_${b}`)))}`
        out[`elbow_${b}`] = `${f1(Math.min(...col(`elbow_${b}`)))}〜${f1(Math.max(...col(`elbow_${b}`)))}`
        out[`wrist_${b}`] = `${f1(100 * Math.min(...col(`wristLat_${b}`).map(Math.abs)))}〜${f1(100 * Math.max(...col(`wristLat_${b}`).map(Math.abs)))}`
        out[`inside_${b}`] = f1(1000 * Math.min(...col(`armInside_${b}`)))
        out[`box_${b}`] = f1(100 * Math.min(...col(`handBox_${b}`)))
        {
          const c = col(`thumbFinger_${b}`)
          out[`thumb_${b}`] = `${Math.max(...c)}（交わったコマ ${c.filter((x) => x > 0).length}/${c.length}）`
        }
        for (const w of ['Palm', 'Thigh']) {
          const c = col(`finger${w}_${b}`)
          out[`f${w}_${b}`] = `${Math.max(...c)}（交わったコマ ${c.filter((x) => x > 0).length}/${c.length}）`
        }
      }
      out.twist = f1(rng(rows.map((r) => r.yawChest - r.yawPelvis)))
      out.yawChest = f1(rng(col('yawChest')))
      out.yawPelvis = f1(rng(col('yawPelvis')))
      out.yawHead = f1(rng(col('yawHead')))
      out.pitchHead = f1(rng(col('pitchHead')))
      out.lean = `${f1(col('lean').reduce((a, b) => a + b, 0) / rows.length)}（${f1(Math.min(...col('lean')))}〜${f1(Math.max(...col('lean')))}）`
      out.headZ = f1(100 * rng(col('headZ')))
      return out
    }
    const sw = (meas.ideal as unknown as { skinWeights: Record<string, number> }).skinWeights
    say(`お腹の真ん中の皮膚の点に効いている骨の重み（点の面の頂点の重みを、面の中の場所で平均）：${Object.entries(sw).sort((a, b) => b[1] - a[1]).map(([k, w]) => `${k} ${f1(w, 2)}`).join('・')}`)
    say()
    const so = sum('old')
    const si = sum('ideal')
    say('## 4. 描いた体で測った上体の動き（もと と よい上体）')
    say()
    say(`描いたのと同じ姿勢（Blender の骨と体の頂点）で、${measure.length} コマ（約4周）を測った。角度は度。上腕は胸の座標で鉛直下から前へ +（かっこの外は世界の鉛直から）。肘の曲がりは 0 でまっすぐ。`)
    say()
    say('| 値 | もと | よい上体 |')
    say('|---|---|---|')
    const row = (name: string, k: string) => say(`| ${name} | ${so[k]} | ${si[k]} |`)
    row('左の上腕（胸から）', 'flex_l')
    row('右の上腕（胸から）', 'flex_r')
    row('左の上腕（鉛直から）', 'flexV_l')
    row('左の肘の曲がり', 'elbow_l')
    row('右の肘の曲がり', 'elbow_r')
    row('左の手首と体の真ん中の左右の距離（cm）', 'wrist_l')
    row('右の手首と体の真ん中の左右の距離（cm）', 'wrist_r')
    row('左の前腕・手が胴にめりこむ深さの最大（mm、0 はめりこまない）', 'inside_l')
    row('右の前腕・手が胴にめりこむ深さの最大（mm）', 'inside_r')
    row('左手の指先の側（指の2・3本目の骨）の面が手のひらの面と交わる三角形の組の数（コマごとの最大）', 'fPalm_l')
    row('右手の指先の側の面が手のひらの面と交わる組の数', 'fPalm_r')
    row('左手の親指（2・3本目）の面がほかの指の面と交わる組の数', 'thumb_l')
    row('右手の親指の面がほかの指の面と交わる組の数', 'thumb_r')
    row('左手の指先の側の面が太ももの面と交わる組の数', 'fThigh_l')
    row('右手の指先の側の面が太ももの面と交わる組の数', 'fThigh_r')
    row('左手とスマホの箱の真ん中の近さの最小（cm）', 'box_l')
    row('右手とスマホの箱の真ん中の近さの最小（cm）', 'box_r')
    row('胸と骨盤のねじれの幅（上から見た回り）', 'twist')
    row('胸の上から見た回りの幅', 'yawChest')
    row('骨盤の上から見た回りの幅（RBDS の印）', 'yawPelvis')
    row('頭の上から見た回りの幅', 'yawHead')
    row('頭の前後の傾きの幅', 'pitchHead')
    row('上体の前傾の平均（範囲）', 'lean')
    row('頭の上下の幅（cm）', 'headZ')
    say()
    // 文献の値と並べる（読み方：本文＝論文の本文を読んだ、要旨＝要旨だけ、孫引き＝ほかの論文が書いた値）
    const mean = (k: string, c: string) => meas[k].rows.reduce((a, r) => a + r[c], 0) / meas[k].rows.length
    const rngOf = (k: string, c: string) => Math.max(...meas[k].rows.map((r) => r[c])) - Math.min(...meas[k].rows.map((r) => r[c]))
    say('## 5. 文献の値と並べる')
    say()
    say('| 値 | 文献 | 速さ・人 | 出どころ（読み方） | もと | よい上体 |')
    say('|---|---|---|---|---|---|')
    say(`| 肘の曲がりの平均（0 でまっすぐ） | 92°（1.61 rad、人による違い ±16°） | 2.90〜3.22m/s・8人 | Yegian 2019 J Exp Biol 222:jeb197228（本文） | ${f1(mean('old', 'elbow_l'))} | ${f1(mean('ideal', 'elbow_l'))} |`)
    say(`| 肘の曲がりの幅（1周） | 38.8 ± 12.6° | 4.4m/s・16人 | Tartaruga 2012（Wilk 2025 の孫引き。Tartaruga の要旨に数はない） | ${f1(rngOf('old', 'elbow_l'))} | ${f1(rngOf('ideal', 'elbow_l'))} |`)
    say(`| 肩の線の上から見た回りの幅 | 23.75° | 3.0m/s・10人 | Pontzer 2009 J Exp Biol 212:523（本文。幅の決め方は本文に書いていない） | ${so.yawChest} | ${si.yawChest} |`)
    say(`| 頭の上から見た回りの幅 | 6.1 ± 1.6° | 3.0m/s・10人 | Pontzer 2009（本文） | ${so.yawHead} | ${si.yawHead}（揺らさない形にした） |`)
    say(`| 骨盤の上から見た回りの幅 | 13.7 ± 4.4° | 時速10〜12km・約96人 | Folland 2017 Med Sci Sports Exerc 49:1412 の表2（本文。確かめ係が読んだ値で、こちらでは読み直していない） | ${so.yawPelvis} | ${si.yawPelvis}（RBDS の印のまま） |`)
    say(`| 上腕の前後の振れ幅 | 文献の数は見つからなかった | | 本人の記録（カメラ版、ふつうの区間 21〜38°。camera/params.ts の GAIT の説明）は別の人・別の測り方 | ${f1(rngOf('old', 'flexV_l'))} | ${f1(rngOf('ideal', 'flexV_l'))} |`)
    say(`| 上体の前傾 | ${f1(LEAN)}° | 時速${KMH}km | アプリのよい例（camera/params.ts の goodAt） | ${so.lean} | ${si.lean} |`)
    say()
    say(`動画：${join(vdir, 'ideal-vs-old.mp4').replace(homedir(), '~')}（左から もと真横・よい上体真横・もと正面・よい上体正面。0.25倍のスロー 約1.2周 ＋ 実時間 3周）、` +
      `${join(vdir, 'ideal.mp4').replace(homedir(), '~')}（よい上体だけ）、1周を6コマに並べた静止画 ${join(vdir, 'ideal-vs-old-sheet.png').replace(homedir(), '~')}。` +
      '赤い箱はお腹（へその下）のスマホ（格子の真ん中、お腹の面に沿って傾けた）。リポジトリには置かない')
    say()
  }
  say('## 限界')
  say()
  say('- 腕・胸の揺れは CMU の1人（subject 16）の2本の走り（半周 5 回ぶん）から。床の上を走った記録（トレッドミルではない）で、速さは 2.7〜2.8m/s と RBDS の 2.5m/s より少し速い。よいフォームの人として選ばれた人ではない')
  say('- CMU の記録は、印から Vicon の骨格に合わせた関節の角度（ASF/AMC）。CMU は「データの質は保証しない」と書いている')
  say('- 頭は揺らさない形にした（本物はふつう、上から見た回りで数度揺れる）。鎖骨（肩をすくめる・前に出す）は動かしていない。手の握り方は目で選んだ形で、走っている間は変えない。強く握った形は、皮膚が骨の重みで動くだけの体では指先が手のひらにめりこむので作れない')
  say('- 上体の前傾は、アプリの骨格の点で決めたよい例の値を、Blender の体の関節の点（股関節・上腕の根元）に当てた。点の場所の違いで、同じ姿勢でも数度ずれうる')
  say()
  writeFileSync(OUT, lines.join('\n'))
  expect(Math.abs(U.leanDeg - LEAN)).toBeLessThan(0.05)
  expect(pelvisDiff).toBeLessThan(1e-9)
}, 4 * 3600_000)
