// 腰のスマホの信号を、本物（実機の記録）と仮想（Blender の体のお腹の前の皮膚の点、ばね・ダンパーの揺れあり・なし）で並べる
//   （sim/plan-blender-mount.md の直し④の材料。2026-12-09 本人「本物の揺れを仮想の信号に乗せないと、付け方のずれの実験は意味がない」）
//   本物：ふつうの区間だけ（Mac の drill の記録の崩しの区間を外す）、走り始めの基準（走った秒の 180 秒目まで）より後、生の値のある記録
//     （スマホ版の記録と、センサーランの腰の生の値 waistRaw）。src/modes/phone/axes.ts でいまの軸の決まりにそろえて読む
//   仮想：研究データ（RBDS）の 28人・秒速 2.5m（時速 9km。本人のトレッドミルの速さに近い）のふつうの走り、お腹の前の皮膚の点（sim/blender-mount-front.sim.ts と同じ点）。
//     揺れ：なし（かたく付けた）・ふつうのベルト（SNUG）・ゆるいポーチ（LOOSE）（sim/sway-band.ts の値。支点の置き方は phone-wobble.sim.ts と同じ）
//   並べるもの：体の向き（上下・前後・左右）の加速度と角速度の大きさの、周波数ごとの強さ（ウェルチ法、PHONE.fs に並べ直す）、
//     1歩ごとの形（1歩を 50 点にそろえた平均）からのずれの割合（歩ごとのばらつき）、細かい回転（mount.ts の gyroHf）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/wobble-real.sim.ts（結果は sim/result-wobble-real.md）
import { expect, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bodyJob, gridOut, runFromPoint } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { CUT, NOISE, BASE, BACK } from './form-phone'
import { loadForces, smoothRun } from './phone-data'
import { LOOSE, SNUG } from './sway-band'
import { trackOf, wobblePhone, type Mount } from './wobble'
import { BIN, BLENDER_DIR, listIds } from './mount-lib'
import { estimate } from '../src/modes/phone/signal'
import { FS, BANDS, fx, med, bandShare, AX, type Feat, newFeat, addSeg, REAL, loadReal, realSegments } from './wobble-lib'

const RBDS = process.env.RBDS_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-wobble-real.md'
const lines: string[] = []
const say = (s = '') => lines.push(s)
const CAD_MATCH = 163

it('腰のスマホの信号：本物と仮想', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const rows: { label: string; where: string; device: string; sec: number; cad: number; f: Feat }[] = []
  for (const x of REAL) {
    const r = loadReal(x)
    if (!r) continue
    const { segs, sec, cadence } = realSegments(r)
    const f = newFeat()
    for (const s of segs) addSeg(f, s)
    rows.push({ label: x.label, where: x.where, device: x.device, sec, cad: med(cadence), f })
  }
  // 仮想
  const LV: { key: string; name: string; m: Mount | null }[] = [
    { key: 'rigid', name: '仮想：揺れなし（お腹の皮膚の点にかたく付けた）', m: null },
    { key: 'snug', name: '仮想：ふつうのベルト（SNUG）', m: SNUG },
    { key: 'loose', name: '仮想：ゆるいポーチ（LOOSE）', m: LOOSE },
  ]
  const vf = new Map(LV.map((l) => [l.key, newFeat()]))
  // ピッチを本物にそろえた組（本物のトレッドミルのピッチの真ん中 167〜170 歩/分に近い人：CAD_MATCH 歩/分以上）
  const vfm = new Map(LV.map((l) => [l.key, newFeat()]))
  const vcad: number[] = []
  let nMatch = 0
  const ids = listIds(RBDS)
  for (const id of ids) {
    const body = bodyJob(RBDS, id, '25')
    const normal = makeForm(body, loadForces(RBDS, id, '25'), FORMS[0], 2.5)
    const g = gridOut({ bin: BIN, dir: join(BLENDER_DIR, 'grid'), work: BLENDER_DIR, job: normal.job, tag: `${id}T25-normal-front`, side: 'front', asisRest: body.asisRest, asisRestRL: body.asisRestRL, blend: null })
    const sm = smoothRun(runFromPoint(g.skin(0, 0), g.pelvisW, normal.job.fps), CUT)
    const seed = Number(id.slice(4)) * 10 + 1
    const segs = LV.map((l) => {
      const o = { ...NOISE, seed }
      const ms = l.m
        ? wobblePhone(trackOf(sm, { ...BACK, off: [-l.m.lever[0], -l.m.lever[1], -l.m.lever[2]] }), { mount: l.m }, BASE, o).ms
        : wobblePhone(trackOf(sm, BACK), { mount: { ...SNUG, lever: [0, 0, 0] } }, BASE, { ...o, rigid: true }).ms
      // 両端の 1 秒は使わない（微分の端）
      return ms.filter((m) => m.t > 1 && m.t < ms[ms.length - 1].t - 1)
    })
    const e = estimate(segs[0].slice(0, 8 * 60))
    if (e) vcad.push(e.cadence)
    const match = !!e && e.cadence >= CAD_MATCH
    if (match) nMatch++
    LV.forEach((l, i) => {
      addSeg(vf.get(l.key)!, segs[i])
      if (match) addSeg(vfm.get(l.key)!, segs[i])
    })
  }
  const all = [
    ...rows.map((r) => ({ name: `本物：${r.label}（${r.where}）`, f: r.f })),
    ...LV.map((l) => ({ name: l.name, f: vf.get(l.key)! })),
    ...LV.map((l) => ({ name: `${l.name}・ピッチ ${CAD_MATCH} 以上の ${nMatch} 人`, f: vfm.get(l.key)! })),
  ]
  expect(all.length).toBeGreaterThan(0)

  say('# 腰のスマホの信号：本物（実機の記録）と仮想（Blender の体のお腹の前）（sim/wobble-real.sim.ts）')
  say()
  say('sim/plan-blender-mount.md の直し④の材料。本物はふつうの区間だけ（Mac の drill の記録の崩しの区間を外す）、走った秒の 180 秒目より後、12 秒以上続いたところ。' +
    `仮想は研究データ（RBDS）の ${ids.length} 人・秒速 2.5m（約28秒の1本ずつ。両端 1 秒を除く）、お腹の前の皮膚の点（sim/blender-mount-front.sim.ts と同じ）。スマホの雑音は ④ と同じ（form-phone.ts の NOISE）。` +
    `どれも PHONE.fs（${FS} 回/秒）に並べ直し、体の向き（上：区切りの初め 8 秒の estimate の up、前：forward）に直してから比べた。`)
  say()
  say('## 使った本物の記録')
  say()
  say('| 記録 | 端末 | トレッドミル・外 | 使えたふつうの走りの秒 | ピッチの真ん中（歩/分） | 区切り（約5秒）の数 |')
  say('|---|---|---|---|---|---|')
  for (const r of rows) say(`| ${r.label} | ${r.device} | ${r.where} | ${r.sec} | ${fx(r.cad, 0)} | ${r.f.spec[0].n} |`)
  say(`| 仮想（秒速 2.5m） | - | トレッドミル | 約 26 × ${ids.length} 人 | ${fx(med(vcad), 0)} | ${vf.get('rigid')!.spec[0].n} |`)
  say(`| 仮想（秒速 2.5m・ピッチ ${CAD_MATCH} 以上） | - | トレッドミル | 約 26 × ${nMatch} 人 | ${fx(med(vcad.filter((c) => c >= CAD_MATCH)), 0)} | ${vfm.get('rigid')!.spec[0].n} |`)
  say()
  say('## 1. 揺れの大きさと、周波数ごとの割合')
  say()
  say(`各欄：二乗平均（区切りの真ん中。加速度 m/s²・回転 rad/s）と、0.5Hz より上の強さのうち、各帯（${BANDS.map(([a, b]) => `${a}〜${b}Hz`).join('・')}）の割合（%）。1歩は約 2.8Hz（ピッチ 165 歩/分）、その倍音が 5.5・8.3・11Hz…。` +
    '仮想の体の動きは、骨盤の印を 15Hz より上を落としてから作る（CUT）ので、15Hz より上は、ばね・ダンパーの揺れとスマホの雑音だけ。')
  say()
  for (let i = 0; i < AX.length; i++) {
    say(`### ${AX[i]}`)
    say()
    say(`| もの | 二乗平均 | ${BANDS.map(([a, b]) => `${a}〜${b}Hz`).join(' | ')} |`)
    say(`|---|---|${BANDS.map(() => '---').join('|')}|`)
    for (const a of all) {
      if (!a.f.spec[i].n) continue
      say(`| ${a.name} | ${fx(med(a.f.rms[i]), 3)} | ${bandShare(a.f.spec[i].p).map((x) => fx(x * 100, 1)).join(' | ')} |`)
    }
    say()
  }
  say('## 2. 1ストライドごとのばらつき（2歩の平均の形からのずれの割合）')
  say()
  say('上下の加速度で1歩を切り（アプリの stepCuts）、2歩ずつ（左右の1組）を 100 点にそろえて平均した形からの、ずれの分散 ÷ 全体の分散（区切りの真ん中）。0 なら毎歩まったく同じ形。仮想は 30 秒弱の同じ人の歩で、ゆっくりした変わりが入りにくい。')
  say()
  say(`| もの | ${AX.join(' | ')} |`)
  say(`|---|${AX.map(() => '---').join('|')}|`)
  for (const a of all) say(`| ${a.name} | ${AX.map((_, i) => fx(med(a.f.strideVar[i]), 2)).join(' | ')} |`)
  say()
  say('## 3. 細かい回転（gyroHf、mount.ts。4秒ごと、rad/s）')
  say()
  say('| もの | 10% | 50% | 90% | 最大 | 窓の数 |')
  say('|---|---|---|---|---|---|')
  const qq = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
  for (const a of all) if (a.f.hf.length) say(`| ${a.name} | ${fx(qq(a.f.hf, 0.1))} | ${fx(qq(a.f.hf, 0.5))} | ${fx(qq(a.f.hf, 0.9))} | ${fx(Math.max(...a.f.hf))} | ${a.f.hf.length} |`)
  say()
  say('## 限界')
  say()
  say('- 本物は本人1人。トレッドミルの記録は 2本（10-19 Huawei・11-09 iPhone）、外は 2本。速さは本物の記録では測っていない（トレッドミルは時速 約9km）')
  say('- 本物の揺れには、ポーチの揺れ・お腹のやわらかさ・歩ごとの自然なばらつき・スマホの雑音が全部入っていて、ここでは分けられない')
  say('- 仮想は 30 秒弱の同じ歩なので、歩ごとのばらつきは本物より小さく出やすい（ゆっくりした変わりが入らない）')
  writeFileSync(OUT, lines.join('\n') + '\n')
}, 3 * 3600_000)
