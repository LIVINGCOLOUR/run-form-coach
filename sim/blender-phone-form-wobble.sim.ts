// 仮想実験 ④ のやり直し：本物に合わせた揺れ（sim/wobble-fit.sim.ts の TA：トレッドミルの 2 日で合わせた H と残り r）で、
// 腰スマホのアプリの値の「ふつうの走りどうしの変わりの幅」と、作った崩れ（③）がその幅の外に出るかを、前の揺れ（SNUG）と並べる。
//   前の ④（sim/blender-phone-form.sim.ts → sim/result-blender-phone-form.md）は変えない。ここでは、点をお腹の前の皮膚の点（ずれなしの付け方）にそろえ、
//   揺れの形だけを変える：
//     old：いまのふつうのベルト（SNUG。④ の L2 と同じばね・ダンパー）／new：合わせた H ＋ 残り（ストライド）／noise：揺れなし ＋ 残りと同じ大きさの白い雑音／rigid：揺れなし
//   決め方は ④ と同じ：同じ人・同じ速さで、前半の1秒の値の真ん中を基準に、後半の1秒の値と 7 秒の真ん中の変わり。「5% の幅」＝変わりの 5% 〜 95% の点（3つの速さをまとめる）
//   本物の幅（11-09・10-19 のトレッドミル）は、④ の「sim と同じ決め方」（9 秒の基準・窓が重ならないところからの 7 秒の真ん中）で、ふつうの区間から出す
//   作った崩れ：③ と同じ5つの扱い（前に付けたときの読み方は計画書の「読み方」）。r は 5 つの扱いのどれにも足す（重心だけにも：本物のばらつきは扱いによらないため）
//   限界：r は時速 約9km のトレッドミルの本人の記録から作った。秒速 3.5・4.5m には、ストライドの長さに引き伸ばしただけで、大きさは変えていない
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-phone-form-wobble.sim.ts（先に sim/wobble-fit.sim.ts を流す。結果は sim/result-blender-phone-form-wobble.md）
import { expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { BIN, NOMINAL, listIds, loadPerson, orientOf, sourcesOf, TREATS, type Source } from './mount-lib'
import { BACK, CUT, NOISE, appSecs, q, med, type AppSec } from './form-phone'
import { smoothRun } from './phone-data'
import { SNUG } from './sway-band'
import { trackOf, wobblePhone } from './wobble'
import { REAL, loadReal, realSegments } from './wobble-lib'
import { FIT_DIR, H_SNUG, addResid, addWidths, emptyW, mountOfH, valOf, type HSpec, type ResidLib, type RKind, type WCh } from './wobble-fit'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { WAIST_SIT } from '../src/modes/sensor/params'

const RBDS = process.env.RBDS_DIR
const SPEEDS = (process.env.FORM_SPEEDS ?? '25,35,45').split(',')
const lines: string[] = []
const say = (s = '') => lines.push(s)
const fx = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '-')
const KEYS = [
  { k: 'cad', name: 'ピッチ' },
  { k: 'eff', name: '有効接地時間' },
  { k: 'duty', name: '接地の割合（センサーラン、6秒の窓）' },
  { k: 'peak', name: '上下の加速度の山（センサーラン）' },
  { k: 'bounce', name: '上下動' },
  { k: 'braking', name: 'ブレーキ' },
  { k: 'sink', name: '腰の沈み込み' },
  { k: 'duty4', name: '接地の割合（腰スマホのモード、4秒の窓）' },
] as const
type Level = { key: string; name: string; h: HSpec | null; r: RKind | null }

it('④ のやり直し：本物に合わせた揺れ', () => {
  const fitPath = join(FIT_DIR, 'fit-treadmill.json')
  if (!RBDS || !existsSync(BIN) || !existsSync(fitPath)) {
    console.log('RBDS_DIR・Blender・合わせた揺れ（sim/wobble-fit.sim.ts）のどれかがないので飛ばした')
    return
  }
  const fit = JSON.parse(readFileSync(fitPath, 'utf8')) as { h: HSpec | null; lib: ResidLib }
  const LEVELS: Level[] = [
    { key: 'old', name: '前の揺れ（SNUG）', h: H_SNUG, r: null },
    { key: 'new', name: `合わせた揺れ（${fit.h ? fit.h.name : '揺れなし'} ＋ 残り）`, h: fit.h, r: 'stride' },
    { key: 'noise', name: '雑音だけ（揺れなし ＋ 白い雑音）', h: null, r: 'white' },
    { key: 'rigid', name: '揺れなし', h: null, r: null },
  ]
  const M = orientOf(NOMINAL)
  const phoneOf = (src: Source, lv: Level, seed: number): PhoneMeasure[] => {
    let ms: PhoneMeasure[]
    if (src.com) ms = wobblePhone(src.com, { mount: { ...SNUG, lever: [0, 0, 0] } }, M, { ...NOISE, seed, rigid: true }).ms
    else {
      const sm = smoothRun(src.run, CUT)
      const off = src.off ?? ([0, 0, 0] as V3)
      if (lv.h) {
        const m = mountOfH(lv.h)
        ms = wobblePhone(trackOf(sm, { ...BACK, off: [off[0] - m.lever[0], off[1] - m.lever[1], off[2] - m.lever[2]] }), { mount: m }, M, { ...NOISE, seed }).ms
      } else ms = wobblePhone(trackOf(sm, { ...BACK, off }), { mount: { ...SNUG, lever: [0, 0, 0] } }, M, { ...NOISE, seed, rigid: true }).ms
    }
    ms = ms.filter((m) => m.t > 1 && m.t < ms[ms.length - 1].t - 1)
    return lv.r ? addResid(ms, M, fit.lib, lv.r, seed + 7) : ms
  }
  const medOf = (ss: AppSec[], k: string) => {
    const xs = ss.map((s) => valOf(s, k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
    return xs.length ? med(xs) : NaN
  }
  // 幅（ふつうの走りどうし）と、崩れの変わり（人の真ん中）
  const W = new Map(LEVELS.map((l) => [l.key, new Map(SPEEDS.map((sp) => [sp, { one: Object.fromEntries(KEYS.map((k) => [k.k, [] as number[]])), m7: Object.fromEntries(KEYS.map((k) => [k.k, [] as number[]])) }]))]))
  const CH = new Map<string, number[]>() // 段/速さ/崩れ/扱い/値 → 人ごとの変わり
  const t0 = Date.now()
  const ids = listIds(RBDS)
  for (const sp of SPEEDS)
    for (const id of ids) {
      const p = loadPerson(RBDS, id, sp)
      const src = sourcesOf(p, NOMINAL)
      const seed = Number(id.slice(4)) * 10 + Number(sp[0])
      for (const lv of LEVELS) {
        // 1. ふつうの走りどうし（皮膚の点）
        const ms = phoneOf(src.normal.s, lv, seed)
        const ss = appSecs(ms, ms[0].t, ms[ms.length - 1].t)
        const mid = (ms[0].t + ms[ms.length - 1].t) / 2
        const base = ss.filter((s) => s.end <= mid)
        const test = ss.filter((s) => s.end - WAIST_SIT.window >= mid)
        const w = W.get(lv.key)!.get(sp)!
        for (const k of KEYS) {
          const b = medOf(base, k.k)
          if (!b) continue
          const xs = test.map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
          for (const x of xs) w.one[k.k].push(x / b - 1)
          for (let i = 0; i + 7 <= xs.length; i++) w.m7[k.k].push(med(xs.slice(i, i + 7)) / b - 1)
        }
        // 2. 作った崩れ：区間の1秒の値の真ん中 ÷ 同じ点のふつうの真ん中 − 1（ふつうと崩れで雑音の種は別）
        const norm = { m: phoneOf(src.normal.m, lv, seed + 1), s: ms, com: phoneOf(src.normal.com, lv, seed + 2) }
        const normV = Object.fromEntries((['m', 's', 'com'] as const).map((b) => [b, Object.fromEntries(KEYS.map((k) => [k.k, medOf(appSecs(norm[b], norm[b][0].t, norm[b][norm[b].length - 1].t), k.k)]))]))
        for (const fk of ['groucho1', 'groucho2'] as const) {
          const [a, z] = p.forms[fk].checks.span
          for (const tr of TREATS) {
            const fm = phoneOf(src.forms[fk][tr.k], lv, seed + 3)
            const fs = appSecs(fm, Math.max(a, fm[0].t), Math.min(z, fm[fm.length - 1].t))
            for (const k of KEYS) {
              const key = `${lv.key}/${sp}/${fk}/${tr.k}/${k.k}`
              const v = medOf(fs, k.k) / normV[tr.base][k.k] - 1
              if (Number.isFinite(v)) CH.set(key, [...(CH.get(key) ?? []), v])
            }
          }
        }
      }
    }
  // 本物の幅
  const realW = new Map<string, WCh>()
  for (const label of ['11-09 iPhone', '10-19 Huawei']) {
    const x = REAL.find((r) => r.label === label)!
    const r = loadReal(x)
    if (!r) continue
    const w = emptyW(KEYS)
    for (const s of realSegments(r).segs) addWidths(w, s, KEYS)
    realW.set(label, w)
  }
  const allSp = (lv: string, kind: 'one' | 'm7', k: string) => SPEEDS.flatMap((sp) => W.get(lv)!.get(sp)![kind][k])
  const band = (xs: number[]) => [q(xs, 0.05), q(xs, 0.95)] as const

  say('# ④ のやり直し：本物に合わせた揺れで、ふつうの幅と作った崩れ（sim/blender-phone-form-wobble.sim.ts）')
  say()
  say(`前の ④ は sim/result-blender-phone-form.md（腰の後ろの印の点。変えていない）。ここでは点をお腹の前の皮膚の点（ずれなしの付け方）にそろえ、揺れの形だけを変えた。研究データの ${ids.length} 人 × 速さ（秒速 ${SPEEDS.map((s) => Number(s) / 10).join('・')}m）。` +
    `合わせた揺れは sim/result-wobble-fit.md の TA（トレッドミル 11-09・10-19 で合わせた。**統計で合わせた・基準なし**。日を分けた確かめの結果はそちら）。かかった時間 ${fx((Date.now() - t0) / 60000)} 分`)
  say()
  say('## 1. ふつうの走りどうしの変わりの 5% の幅（3つの速さをまとめた。1秒の値｜7秒の真ん中）')
  say()
  say(`| 値 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
  say(`|---|${LEVELS.map(() => '---').join('|')}|`)
  for (const k of KEYS) say(`| ${k.name} | ${LEVELS.map((l) => { const a = band(allSp(l.key, 'one', k.k)); const b = band(allSp(l.key, 'm7', k.k)); return `${pct(a[0])}〜${pct(a[1])}｜${pct(b[0])}〜${pct(b[1])}` }).join(' | ')} |`)
  say()
  say('## 2. 本物の幅 ÷ 仮想の幅（7秒の真ん中の 5% の幅〔上の端 − 下の端〕の比。④ の「本人の幅は仮想の 1.2〜3 倍」と同じ比べ方）')
  say()
  say(`| 値 | 本物 | 本物の幅 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
  say(`|---|---|---|${LEVELS.map(() => '---').join('|')}|`)
  for (const k of KEYS)
    for (const [label, w] of realW) {
      const [rl, rh] = band(w.m7[k.k])
      say(`| ${k.name} | ${label} | ${pct(rl)}〜${pct(rh)} | ${LEVELS.map((l) => { const [a, b] = band(allSp(l.key, 'm7', k.k)); return fx((rh - rl) / (b - a), 2) }).join(' | ')} |`)
    }
  say()
  say('## 3. 作った崩れの変わり（人の真ん中）が、同じ速さの 7秒の真ん中の 5% の幅の外に出るか')
  say()
  say('各欄：5つの扱いの変わり（いちばん小さい〜大きい）と、「5つとも外」（同じ側）・「5つとも中」・「またぐ」。幅は同じ段・同じ速さのもの。')
  say()
  for (const fk of ['groucho1', 'groucho2'] as const)
    for (const sp of SPEEDS) {
      say(`### ${fk === 'groucho1' ? 'groucho1（接地 +7%・力の山 −16%）' : 'groucho2（接地 +15%・力の山 −23%）'}・秒速 ${Number(sp) / 10}m`)
      say()
      say(`| 値 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
      say(`|---|${LEVELS.map(() => '---').join('|')}|`)
      for (const k of KEYS)
        say(`| ${k.name} | ${LEVELS.map((l) => {
          const [lo, hi] = band(W.get(l.key)!.get(sp)!.m7[k.k])
          const vs = TREATS.map((t) => med(CH.get(`${l.key}/${sp}/${fk}/${t.k}/${k.k}`) ?? [NaN]))
          if (vs.some((v) => !Number.isFinite(v))) return '-'
          const mn = Math.min(...vs)
          const mx = Math.max(...vs)
          const tag = mn > hi || mx < lo ? '5つとも外' : mn >= lo && mx <= hi ? '5つとも中' : 'またぐ'
          return `${pct(mn)}〜${pct(mx)}（${tag}）`
        }).join(' | ')} |`)
      say()
    }
  say('## 限界')
  say()
  say('- 合わせた揺れは本人 1 人・トレッドミル 2 日（端末も違う）から。統計で合わせたもので、ポーチの揺れと自然なばらつきを分けていない')
  say('- 研究データの走りは約 28 秒なので、前半・後半の比べは短い。本物の幅は 9 秒の基準と 7 秒の真ん中（④ と同じ）')
  say('- 残りは時速 約9km の記録から作った。秒速 3.5・4.5m には引き伸ばしただけ')
  say()
  writeFileSync('sim/result-blender-phone-form-wobble.md', lines.join('\n') + '\n')
  expect(W.size).toBe(LEVELS.length)
}, 6 * 3600_000)
