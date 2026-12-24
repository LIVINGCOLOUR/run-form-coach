// 仮想実験 ⑤：腰スマホの付け方のずれ（計画は sim/plan-blender-mount.md。線・測る値・合格の線は、結果を見る前にそちらで決めた）
// 道具は sim/mount-lib.ts。体は人ごとの Blender の体のお腹の前（へその下）の皮膚の格子。アプリは PhoneAnalyzer（腰スマホのモード）と WaistSit（センサーランの腰）をそのまま通す
// 段（MOUNT_STAGE）：
//   export：Blender の書き出しだけ（人 × 速さ × ふつう・groucho1・groucho2。あるものは作らない）。MOUNT_IDS（, 区切り）・MOUNT_SPEEDS で分けて並べて動かせる
//   sanity：計画書 3.2 の確かめ。仮想のゆるさの段の細かい回転（gyroHf）が、実機の範囲に入るか（sim/result-blender-mount-sanity.md）
//   noshift：ずれなしの段だけ（計画書 4.2：(b) を出せる値と線の組を、ずれありの結果の前に決める）（sim/result-blender-mount-noshift.md）
//   timing：8人 × 64 通りで時間を測る（計画書 3.3）。(a)(b)(c) は出さない（sim/result-blender-mount-timing.md）
// 動かし方：RBDS_DIR=… MOUNT_STAGE=… npx vitest run --config sim/vitest.config.ts sim/blender-mount.sim.ts
import { expect, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { BIN, FORM_KEYS, NOMINAL, NO_SHIFT, TREATS, T_NORMAL, combos, listIds, loadPerson, mountOf, orientOf, sourcesOf, tileFrom, type Look } from './mount-lib'
import { crossed, fixedRefValues, runCombo } from './mount-app'
import { CUT, NOISE, BACK } from './form-phone'
import { smoothRun } from './phone-data'
import { trackOf, wobblePhone } from './wobble'
import { HIP_REF } from '../src/core/params'
import { mountFeatures } from '../src/modes/phone/mount'
import { PHONE_LIMITS, PHONE_REF } from '../src/modes/phone/params'
import { WAIST_SIT } from '../src/modes/sensor/params'

const RBDS = process.env.RBDS_DIR
const STAGE = process.env.MOUNT_STAGE ?? 'export'
const SPEEDS = (process.env.MOUNT_SPEEDS ?? '25,35,45').split(',')
const lines: string[] = []
const say = (s = '') => lines.push(s)
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const q = (xs: number[], p: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const PROVISIONAL = '**ずれの幅の一部（位置・ひねり・ゆるさ・急なずれ）は仮の値です（計画書の直し②）。ゆるさ（ばね・ダンパー）は、本物に合わせた揺れ（直し④）に置き換えたら流し直します。**'

it(`付け方のずれ（${STAGE}）`, () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const ids = process.env.MOUNT_IDS ? process.env.MOUNT_IDS.split(',') : listIds(RBDS)

  if (STAGE === 'export') {
    for (const sp of SPEEDS)
      for (const id of ids) {
        try {
          loadPerson(RBDS, id, sp)
        } catch (err) {
          console.log(`${id} T${sp}：作れない ${(err as Error).message.slice(0, 300)}`)
        }
      }
    expect(ids.length).toBeGreaterThan(0)
    return
  }

  if (STAGE === 'sanity') {
    // ゆるさの幅の角（ばね 0.5・1・1.5 倍 × 減衰 0.15・0.30 × あそび 0・3mm）と、揺れなし。秒速 2.5m・お腹の前の皮膚の点・ずれなし
    const levels: { name: string; l: Look | null }[] = [{ name: '揺れなし（かたく付けた）', l: null }]
    for (const f of [0.5, 1, 1.5]) for (const z of [0.15, 0.3]) for (const g of [0, 3]) levels.push({ name: `ばね ${f} 倍・減衰 ${z}・あそび ${g}mm`, l: { ...NOMINAL, fScale: f, zeta: z, gapMm: g } })
    const hf = new Map<string, number[]>(levels.map((x) => [x.name, []]))
    for (const id of ids) {
      const p = loadPerson(RBDS, id, '25', ['normal'])
      const src = sourcesOf(p, NOMINAL).normal.s
      const sm = smoothRun(src.run, CUT)
      for (const lv of levels) {
        const m = mountOf(lv.l ?? NOMINAL)
        const lev = lv.l ? m.lever : ([0, 0, 0] as const)
        const tr = tileFrom(trackOf(sm, { ...BACK, off: [-lev[0], -lev[1], -lev[2]] }), src.on, 0, 62)
        const ms = wobblePhone(tr, { mount: lv.l ? m : { ...m, lever: [0, 0, 0] } }, orientOf(NOMINAL), { ...NOISE, seed: Number(id.slice(4)) * 10 + 1, to: 60, rigid: !lv.l }).ms
        for (let s = 4; s <= 60; s += 4) {
          const x = mountFeatures(ms.filter((m2) => m2.t > s - 4 && m2.t <= s))
          if (x?.gyroHf !== undefined) hf.get(lv.name)!.push(x.gyroHf)
        }
      }
    }
    say('# 付け方のずれ：ゆるさの段の確かめ（計画書 3.2。sim/blender-mount.sim.ts の sanity）')
    say()
    say(`研究データの ${ids.length} 人・秒速 2.5m・お腹の前の皮膚の点（ずれなし、持ち方は本人の決め）。30 秒弱の歩を 60 秒につなぎ、4 秒ごとの細かい回転（mount.ts の gyroHf、rad/s）。` +
      '実機（しっかり付けた）：計画書 3.2 の値は iPhone（11-09、ウエストポーチ）0.61・0.66・0.72・0.82（10%・50%・90%・最大）、Huawei（10-19）0.62・0.68・0.79・1.05。' +
      'sim/result-wobble-real.md で同じ見方で出し直すと、トレッドミル 0.63〜0.79（10-19・11-09）、外 1.02〜1.51（11-14・11-26）。')
    say()
    say('「実機より強い」：真ん中が、実機のトレッドミルのいちばん大きい値（Huawei の最大 1.05）より大きい段。「実機より弱い」：真ん中が実機の 10% の点（0.61）より小さい段。')
    say()
    say('| 段 | 10% | 50% | 90% | 最大 | 実機と比べて |')
    say('|---|---|---|---|---|---|')
    for (const lv of levels) {
      const xs = hf.get(lv.name)!
      const m = q(xs, 0.5)
      say(`| ${lv.name} | ${fx(q(xs, 0.1))} | ${fx(m)} | ${fx(q(xs, 0.9))} | ${fx(Math.max(...xs))} | ${m > 1.05 ? '**実機より強い**' : m < 0.61 ? '実機より弱い' : '実機の範囲'} |`)
    }
    say()
    writeFileSync('sim/result-blender-mount-sanity.md', lines.join('\n') + '\n')
    expect(hf.size).toBeGreaterThan(0)
    return
  }

  if (STAGE === 'noshift') {
    // ずれなしの段：(b) を出せる値と線の組を決める（ずれなしで線を越えた人が 28 人中半分以上）。ずれありの結果は見ない
    type Key = 'contactOn' | 'contactOff' | 'bounceOn' | 'bounceOff' | 'sitOn' | 'sitOff'
    const KEYS: { k: Key; name: string }[] = [
      { k: 'contactOn', name: `腰スマホのモード 接地 +${PHONE_LIMITS.contact.cue}%（較正あり）` },
      { k: 'contactOff', name: `腰スマホのモード 接地 +${PHONE_LIMITS.contact.cue}%（較正なし）` },
      { k: 'bounceOn', name: `腰スマホのモード 上下動 +${PHONE_LIMITS.bounce.cue}%（較正あり）` },
      { k: 'bounceOff', name: `腰スマホのモード 上下動 +${PHONE_LIMITS.bounce.cue}%（較正なし）` },
      { k: 'sitOn', name: 'センサーランの WAIST_SIT（較正あり）' },
      { k: 'sitOff', name: 'センサーランの WAIST_SIT（基準の作り直しなし）' },
    ]
    const hits = new Map<string, number>() // 速さ/崩れ/扱い/かぎ → 人数
    const n = new Map<string, number>()
    const check: { same: number; diff: number } = { same: 0, diff: 0 }
    const t0 = Date.now()
    for (const sp of SPEEDS)
      for (const id of ids) {
        let p
        try {
          p = loadPerson(RBDS, id, sp)
        } catch {
          continue
        }
        const out = runCombo(p, NO_SHIFT, Number(id.slice(4)) * 10 + Number(sp[0]))
        // 較正なしの道（fixedRefValues）の確かめ：基準を置き換える前（PHONE_REF.laterTo まで）で、止めなかった秒は、アプリの値と同じになるはず
        const fixed = fixedRefValues(out.normal.m.recs)
        for (const r of out.normal.m.recs) {
          if (r.t > PHONE_REF.laterTo || r.t <= HIP_REF.to || !r.judged) continue
          const f = fixed.find((x) => x.t === r.t)
          if (r.contact === undefined && f?.contact === undefined) continue
          if (r.contact !== undefined && f?.contact !== undefined && Math.abs(r.contact - f.contact) < 1e-9) check.same++
          else check.diff++
        }
        for (const k of ['groucho1', 'groucho2'] as const)
          for (const tr of TREATS) {
            const c = crossed(out.forms[k][tr.k])
            const key = `${sp}/${k}/${tr.k}`
            n.set(key, (n.get(key) ?? 0) + 1)
            for (const x of KEYS) if (c[x.k]) hits.set(`${key}/${x.k}`, (hits.get(`${key}/${x.k}`) ?? 0) + 1)
          }
      }
    say('# 付け方のずれ：ずれなしの段（(b) を出せる値と線の組を決める。sim/blender-mount.sim.ts の noshift）')
    say()
    say(PROVISIONAL)
    say()
    say(`ずれなし＝もとの点（お腹の前の真ん中）・持ち方は本人の決め（横・上の端を左・画面は前）・ふつうのベルト（SNUG：ばね 1 倍・減衰 0.25・あそびなし）・付け直しなし・走っている間のずれなし。` +
      `つないだ ${T_NORMAL / 60}分のふつうの走りの続きに、崩れの区間（60秒）。崩れの区間で、線を越えた人の数（腰スマホのモード：values の接地・上下動が線以上の秒がある。` +
      `センサーラン：決まりを満たした秒が ${WAIST_SIT.hold - WAIST_SIT.window + 1} 秒続いた）。**(b) を出すのは、越えた人が半分以上の組だけ**（計画書 4.2）。かかった時間 ${fx((Date.now() - t0) / 60000, 1)} 分`)
    say()
    say(`較正なしの道の確かめ：基準を置き換える前（${HIP_REF.to}〜${PHONE_REF.laterTo} 秒）の判定した秒で、アプリの接地の値と同じ ${check.same} 秒・違う ${check.diff} 秒`)
    say()
    for (const sp of SPEEDS)
      for (const k of FORM_KEYS.filter((x) => x !== 'normal')) {
        say(`## 秒速 ${Number(sp) / 10}m・${k === 'groucho1' ? '接地 +7%・力の山 −16%（groucho1）' : '接地 +15%・力の山 −23%（groucho2）'}`)
        say()
        say(`| 値と線 | ${TREATS.map((t) => t.name).join(' | ')} | (b) を出せるか |`)
        say(`|---|${TREATS.map(() => '---').join('|')}|---|`)
        for (const x of KEYS) {
          const cells = TREATS.map((t) => {
            const key = `${sp}/${k}/${t.k}`
            return { h: hits.get(`${key}/${x.k}`) ?? 0, n: n.get(key) ?? 0 }
          })
          const ok = cells.filter((c) => c.n && c.h >= c.n / 2).length
          say(`| ${x.name} | ${cells.map((c) => `${c.h}/${c.n}`).join(' | ')} | ${ok === TREATS.length ? '出す（5つとも半分以上）' : ok ? `扱い ${ok}/5 だけ半分以上（その扱いだけで出す）` : '出さない（向きだけ）'} |`)
        }
        say()
      }
    writeFileSync('sim/result-blender-mount-noshift.md', lines.join('\n') + '\n')
    expect(n.size).toBeGreaterThan(0)
    return
  }

  if (STAGE === 'timing') {
    // 8人 × 64 通り（秒速 2.5m）。結果の値は出さない（時間だけ）
    const N = Number(process.env.MOUNT_TIMING_N ?? 64)
    const P = Number(process.env.MOUNT_TIMING_P ?? 8)
    const cs = combos(N)
    const t0 = Date.now()
    let runs = 0
    const per: number[] = []
    for (const id of ids.slice(0, P)) {
      const p = loadPerson(RBDS, id, '25')
      for (const c of cs) {
        const a = Date.now()
        runCombo(p, c, Number(id.slice(4)) * 10 + 2)
        per.push((Date.now() - a) / 1000)
        runs++
      }
    }
    const sec = (Date.now() - t0) / 1000
    const one = sec / runs
    say('# 付け方のずれ：時間の見積もり（計画書 3.3。sim/blender-mount.sim.ts の timing）')
    say()
    say(`${P} 人 × ${N} 通り（秒速 2.5m）＝ ${runs} 本を、1つの流れで ${fx(sec / 60, 1)} 分（1本 ${fx(one, 1)} 秒。真ん中 ${fx(q(per, 0.5), 1)} 秒・90% ${fx(q(per, 0.9), 1)} 秒）。` +
      `1本＝扱いの元3つ（印・皮膚・重心）× ${T_NORMAL / 60}分のふつうの走り ＋ 崩れの区間 60秒 × 2つの崩れ × 5つの扱い。(a)(b)(c) は出していない`)
    say()
    for (const [name, n] of [['主（秒速 2.5m）512 通り × 28 人', 512 * 28], ['速さの確かめ（3.5・4.5m）128 通り × 28 人 × 2', 128 * 28 * 2]] as const)
      say(`- ${name}：${n} 本 → 1つの流れで ${fx((n * one) / 3600, 1)} 時間`)
    say()
    writeFileSync(process.env.MOUNT_OUT ?? 'sim/result-blender-mount-timing.md', lines.join('\n') + '\n')
    expect(runs).toBeGreaterThan(0)
  }
}, 24 * 3600_000)
