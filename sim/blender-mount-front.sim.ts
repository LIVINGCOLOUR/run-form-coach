// 仮想実験（腰スマホを前に付けたとき：へその下のウエストポーチ。2026-12-01 本人「スマホはウエストポーチに入れて、へその下あたり」）
//   これまでの仮想実験はほぼ全部、腰の後ろ（左右の PSIS の真ん中、BACK）に付けた前提だった。本人の実機は前なので、
//   ④（sim/blender-phone-form.sim.ts）と同じ決め方の「ふつうの走りどうしのゆれの幅」を、付ける場所を変えて並べ、
//   本人の実機の幅（④ の3節の決め方。sim/sway-band.ts の real1109）との比が縮むかを見る。縮んでも縮まなくても、そのまま書く
//   付ける場所（どれも雑音の種は ④ と同じ決まり。基準と比べる走りで別）：
//     後ろ・印：研究データの左右の PSIS の印の真ん中（④ の主）
//     前・ASIS の印：研究データの左右の ASIS の印の真ん中（sim/phone.sim.ts の「前」と同じ場所。皮膚ではなく、左右の印の間の点）
//     前・皮膚：Blender の体のお腹の皮膚の格子の真ん中（左右の ASIS の真ん中の真上 FRONT_UP〔仮〕の高さ、体の真ん中。sim/blender/body_grid.py の front）
//     前・固い：同じ点を、骨盤の骨に固く付けて運んだ点
//   雑音の段：L0 スマホの雑音だけ、L2 ふつうのベルト（④ と同じ SNUG。支点の置き方も同じ）
//   MOUNT_FRONT_VIDEO=1 のときは、土台の目視の動画（計画書 7.1 (a)）を前で作り直す（~/Developer/research-data/blender/video/mount-a-front.mp4）。
//   箱はお腹の面に沿って傾ける（sim/blender/render_mount.py の tilt）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-mount-front.sim.ts（結果は sim/result-blender-mount-front.md）
//   MOUNT_FRONT_RUNS：人（既定は ③ と同じ 28人、秒速 2.5m だけ）。RFC_RUNS_DIR：本人の記録
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { FRONT_UP, bodyJob, gridOut, runFromPoint, type GridOut } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { CUT, appSecs, q } from './form-phone'
import { loadForces, smoothRun, type PelvisRun } from './phone-data'
import { KEYS, SNUG, addChanges, band, baseOf, emptySub, phoneOf, real1109, testOf, type Sub } from './sway-band'
import type { Mount } from './wobble'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-mount-front.md'
const RUNS = process.env.MOUNT_FRONT_RUNS ?? 'all'
const RUNS_DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const VIDEO = process.env.MOUNT_FRONT_VIDEO === '1'
const VIDEO_IDS = ['RBDS002', 'RBDS010', 'RBDS020']
const SP = '25'

const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

function listIds(): string[] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim())
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  return all.filter((id) => ['25', '35', '45'].every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
}

type PointKey = 'back' | 'asis' | 'skin' | 'rigid'
const POINTS: { key: PointKey; name: string }[] = [
  { key: 'back', name: '後ろ・印（PSIS の真ん中。④ の主）' },
  { key: 'asis', name: '前・ASIS の印の真ん中' },
  { key: 'skin', name: '前・お腹の皮膚（Blender）' },
  { key: 'rigid', name: '前・骨盤に固い点（同じ場所）' },
]
type LevelKey = 'L0' | 'L2'
const LEVELS: { key: LevelKey; name: string; mount?: Mount }[] = [
  { key: 'L0', name: 'L0 スマホの雑音だけ' },
  { key: 'L2', name: 'L2 ふつうのベルト', mount: SNUG },
]

it('前（へその下）に付けたときの、ふつうの走りどうしのゆれの幅', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const ids = listIds()
  const subs = new Map<string, Sub>() // 点/段 → 全員の変わり
  const subOf = (k: string) => {
    let s = subs.get(k)
    if (!s) subs.set(k, (s = emptySub()))
    return s
  }
  const failed: string[] = []
  const grids: { id: string; g: GridOut; floorZ: number }[] = []
  const geo: { outMm: number; asisR: number; asisL: number; skinRigid: number }[] = []
  for (const id of ids) {
    let body
    let F0
    try {
      body = bodyJob(RBDS, id, SP)
      F0 = loadForces(RBDS, id, SP)
    } catch (err) {
      failed.push(`${id}：${(err as Error).message}`)
      continue
    }
    const normal = makeForm(body, F0, FORMS[0], Number(SP) / 10)
    const g = gridOut({
      bin: BIN, dir: join(DIR, 'grid'), work: DIR, job: normal.job, tag: `${id}T${SP}-normal-front`, side: 'front', asisRest: body.asisRest, asisRestRL: body.asisRestRL,
      blend: VIDEO && VIDEO_IDS.includes(id) ? join(DIR, 'blend-grid', `${id}T${SP}-normal-front.blend`) : null,
    })
    grids.push({ id, g, floorZ: normal.job.floorZ })
    const fps = normal.job.fps
    const [a0, b0] = normal.checks.span
    const mid = (a0 + b0) / 2
    const s1 = Number(id.slice(4)) * 10 + 1 // ④ と同じ種（秒速 2.5m）
    const s2 = s1 + 500
    const asisMid: V3[] = body.run.pos['R.ASIS'].map((p, f) => [0, 1, 2].map((k) => (p[k] + body.run.pos['L.ASIS'][f][k]) / 2) as V3)
    const runs: Record<PointKey, PelvisRun> = {
      back: body.run,
      asis: runFromPoint(asisMid, body.run.R, fps),
      skin: runFromPoint(g.skin(0, 0), g.pelvisW, fps),
      rigid: runFromPoint(g.rigid(0, 0), g.pelvisW, fps),
    }
    for (const pt of POINTS) {
      const sm = smoothRun(runs[pt.key], CUT)
      for (const lv of LEVELS) {
        const how = lv.mount ? { mount: lv.mount } : {}
        const base = baseOf(appSecs(phoneOf(sm, how, s1), a0, b0), mid)
        addChanges(subOf(`${pt.key}/${lv.key}`), base, testOf(appSecs(phoneOf(sm, how, s2), a0, b0), mid))
      }
    }
    const c = g.meta.points.find((p) => p.dy === 0 && p.dz === 0)!
    const sk = g.skin(0, 0)
    const rg = g.rigid(0, 0)
    geo.push({
      outMm: c.outMm, asisR: g.meta.asisToSkinMm?.R ?? NaN, asisL: g.meta.asisToSkinMm?.L ?? NaN,
      skinRigid: Math.sqrt(sk.reduce((s, p, f) => s + (p[0] - rg[f][0]) ** 2 + (p[1] - rg[f][1]) ** 2 + (p[2] - rg[f][2]) ** 2, 0) / sk.length) * 1000,
    })
  }
  expect(subs.size).toBeGreaterThan(0)
  const real = real1109(RUNS_DIR)
  const width = (xs: number[]) => {
    const [lo, hi] = band(xs, 0.05)
    return hi - lo
  }
  const cell = (xs: number[]) => {
    const [lo, hi] = band(xs, 0.05)
    return `${pct(lo)}〜${pct(hi)}`
  }
  const med = (xs: number[]) => q(xs, 0.5)

  say('# 腰スマホを前（へその下）に付けたときの、ふつうの走りどうしのゆれの幅（sim/blender-mount-front.sim.ts）')
  say()
  say(`研究データ（RBDS：Fukuchi 2017）の ${grids.length} 人、秒速 2.5m のふつうの走り。決め方は ④（sim/result-blender-phone-form.md）と同じ：前半の1秒の値の真ん中を基準に、後半の1秒の値と、続けて7秒の真ん中の変わり。` +
    `5% の幅（窓ごとに、外に出る割合が向きごとに 5% 以下）。${failed.length ? `使えなかった：${failed.join('、')}` : ''}`)
  say()
  say('## 前の点の決め方')
  say()
  say(`- 前・お腹の皮膚：立った形で、左右の ASIS の印の真ん中の真上 ${FRONT_UP * 100}cm の高さ・体の真ん中から、前から後ろへ線を飛ばし、最初に当たったお腹の面の点（へその下のウエストポーチの真ん中とみなした。高さは仮）`)
  say(`- その点は、ASIS の印の真ん中より 前へ 真ん中 ${fx(med(geo.map((x) => x.outMm)), 0)}mm（${fx(Math.min(...geo.map((x) => x.outMm)), 0)}〜${fx(Math.max(...geo.map((x) => x.outMm)), 0)}mm）。` +
    `左右の ASIS の印は、体の皮膚から 真ん中 ${fx(med(geo.flatMap((x) => [x.asisR, x.asisL])), 0)}mm（負は体の中）。体のお腹の厚みは人に合わせていない（RBDS にはお腹の印がない）ので、お腹がどれだけ前に出るかは MakeHuman の体のまま【確かめていない】`)
  say(`- お腹の皮膚の点と、骨盤に固い点の動きの差（二乗平均）：真ん中 ${fx(med(geo.map((x) => x.skinRigid)), 1)}mm（${fx(Math.min(...geo.map((x) => x.skinRigid)), 1)}〜${fx(Math.max(...geo.map((x) => x.skinRigid)), 1)}mm）。` +
    'お腹の皮膚の動きは、MakeHuman の体の骨の重みで決まるもので、本物のお腹のやわらかい揺れは入っていない')
  say()
  for (const lv of LEVELS) {
    say(`## ゆれの幅：${lv.name}`)
    say()
    say('各欄は「1秒の値｜7秒の真ん中」の 5% の幅。')
    say()
    say(`| 値 | ${POINTS.map((p) => p.name).join(' | ')} | 本人（11-09、④ の決め方、全部のふつう） |`)
    say(`|---|${POINTS.map(() => '---').join('|')}|---|`)
    for (const k of KEYS) {
      const r = typeof real === 'string' ? null : real.simAll
      say(`| ${k.name} | ${POINTS.map((p) => { const s = subs.get(`${p.key}/${lv.key}`)!; return `${cell(s.one[k.k])}｜${cell(s.m7[k.k])}` }).join(' | ')} | ${r ? `${cell(r.one[k.k])}｜${cell(r.m7[k.k])}` : '-'} |`)
    }
    say()
    if (typeof real !== 'string') {
      say(`本人の幅 ÷ 仮想の幅（7秒の真ん中の幅〔上の端 − 下の端〕の比。1 に近いほど、仮想が本人に近い）：`)
      say()
      say(`| 値 | ${POINTS.map((p) => p.name).join(' | ')} |`)
      say(`|---|${POINTS.map(() => '---').join('|')}|`)
      for (const k of KEYS) say(`| ${k.name} | ${POINTS.map((p) => fx(width(real.simAll.m7[k.k]) / width(subs.get(`${p.key}/${lv.key}`)!.m7[k.k]), 2)).join(' | ')} |`)
      say()
    }
  }
  if (typeof real === 'string') say(`- 本人の記録が読めなかった：${real}`)
  // ④ の比（本人の幅 ÷ 仮想の幅。後ろ・印、L2）の幅。数を書き写さず、ここで出す（2026-12-09、記録の軸をそろえ直してブレーキの比が動いたため）
  const backRatios = typeof real === 'string' ? [] : KEYS.map((k) => width(real.simAll.m7[k.k]) / width(subs.get('back/L2')!.m7[k.k])).filter(Number.isFinite)
  say(`- 本人の 11-09 の記録は、ウエストポーチを前（へその下）に付けていた（2026-12-01 本人）。④ の比（${backRatios.length ? `${fx(Math.min(...backRatios), 1)}〜${fx(Math.max(...backRatios), 1)} 倍` : '—'}）は、仮想を後ろに付けて比べていた`)
  say('- 本人は1人。トレッドミル 時速 約9km（秒速 2.5m 付近）。記録の生の値は、いまの決まり（`src/modes/phone/axes.ts`）にそろえてから通した（印のない前の記録なので、角速度の並びと加速度の符号を直した。sim/sway-band.ts の real1109）')
  say()

  // ---- 動画 ----
  if (VIDEO) {
    const vdir = join(DIR, 'video')
    mkdirSync(vdir, { recursive: true })
    const parts: string[] = []
    for (const id of VIDEO_IDS) {
      const x = grids.find((y) => y.id === id)
      const blend = join(DIR, 'blend-grid', `${id}T${SP}-normal-front.blend`)
      if (!x || !existsSync(blend)) continue
      const S = Math.round(10 * 150)
      const frames: number[] = []
      const labels: string[] = []
      const variant: number[] = []
      for (let i = 0; i < 240; i++) {
        frames.push(S + Math.round(i * 1.25) + 1)
        labels.push(`${id}　秒速2.5m　0.25倍のスロー`)
        variant.push(Math.floor(i / 48))
      }
      for (let i = 0; i < 180; i++) {
        frames.push(S + i * 5 + 1)
        labels.push(`${id}　秒速2.5m　実時間`)
        variant.push(Math.floor(i / 36))
      }
      const tmp = join(vdir, `tmp-front-${id}`)
      rmSync(tmp, { recursive: true, force: true })
      mkdirSync(tmp, { recursive: true })
      const planFile = join(tmp, 'plan.json')
      writeFileSync(planFile, JSON.stringify({ frames, labels, variant, size: [600, 750], prefix: id, tilt: true }))
      execFileSync(BIN, ['-b', blend, '--python', 'sim/blender/render_mount.py', '--', tmp, String(x.floorZ), x.g.base + '.grid.json', planFile], { encoding: 'utf8', maxBuffer: 256 << 20 })
      const part = join(vdir, `mount-a-front-${id}.mp4`)
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', join(tmp, `${id}_side_%05d.png`), '-framerate', '30', '-i', join(tmp, `${id}_front_%05d.png`),
        '-filter_complex', '[0][1]hstack=inputs=2,format=yuv420p', '-c:v', 'libx264', '-crf', '20', part])
      parts.push(part)
      for (const f of readdirSync(tmp)) if (!/_(00000|00050|00100|00150|00200|00250|00290|00330|00370|00410)\.png$/.test(f)) rmSync(join(tmp, f))
    }
    if (parts.length) {
      const list = join(vdir, 'mount-a-front-list.txt')
      writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'))
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', join(vdir, 'mount-a-front.mp4')])
      rmSync(list)
      say('## 土台の目視の動画（前。計画書 7.1 (a)）')
      say()
      say(`${join(vdir, 'mount-a-front.mp4').replace(homedir(), '~')}（${parts.length}人。1人 14秒：0.25倍のスロー 2秒ぶん ＋ 実時間 6秒。左は真横、右は前（少し右・少し上から）。リポジトリには置かない）。` +
        '箱：赤 ずれなし・青 上へ 3cm・緑 横へ 3cm（右）・橙 ひねり 20°・紫 横向き。1コマに1つずつ。白い点はお腹の皮膚の格子、赤い点はもとの場所。' +
        '箱は、その場所のお腹の面に沿って傾け（となりの格子の点から面の向きを出す）、面の外へ厚さの半分（0.6cm）出して描いた')
      say()
    }
  }
  say('## 限界')
  say()
  say(`- 前の点の高さ（ASIS の真ん中の真上 ${FRONT_UP * 100}cm）は仮。へそは左右の ASIS を結ぶ線より約 9cm 上という数を、検索結果の要約で見ただけ（本文は確かめていない）`)
  say('- お腹の厚みとやわらかさは、人に合わせていない。本物のお腹の揺れ（皮膚の下の脂肪・内臓）は入っていない。ベルトでお腹を押さえる効きも入っていない')
  say('- ゆれの幅は、約28秒の走りの前半と後半から（④ と同じ）')
  say()
  writeFileSync(OUT, lines.join('\n'))
  for (const x of grids) expect(x.g.meta.points).toHaveLength(63)
}, 8 * 3600_000)
