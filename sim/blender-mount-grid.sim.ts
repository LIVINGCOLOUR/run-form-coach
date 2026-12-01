// 仮想実験（腰スマホの付け方のずれの土台。計画は sim/plan-blender-mount.md の 3.1・7.1。段 ② の前半で、ずれの幅には依らない部分）
//   Blender の体（② の人ごとの体、③ の ik のかたち）の腰の後ろ〜横の皮膚に格子の点（左右 ±8cm・上下 ±6cm を 2cm おき、63点。仮）を置いて書き出し
//   （sim/blender/body_grid.py、TS では sim/blender-data.ts の gridOut）、次の2つを数で確かめる：
//   1. 皮膚の点と、骨盤に固く付けた点の差が、格子の場所でどれだけ変わるか（動きの差と、アプリの値の差）
//   2. 格子の点をなぞって作った「上へ 3cm・横へ 3cm」が、sim/phone.sim.ts のずらし方（研究データの印の点を、骨盤に固く付けたまま体の座標でずらす）と
//      同じくらいの値の動きになるか
//   MOUNT_GRID_VIDEO=1 のときは、土台の目視の動画（計画書 7.1 (a)）も作る：RBDS002・010・020、秒速 2.5m。真横と後ろ斜め、
//   ずれなし・上へ 3cm・横へ 3cm・ひねり 20°・横向きの箱と、格子の点。0.25 倍のスロー（2秒）と実時間（6秒）。sim/blender/render_mount.py
// 仮想のスマホは sim/form-phone.ts と同じ（雑音あり。比べる2つは同じ雑音の種：付ける場所の違いだけを見るため）。アプリの値は form-phone.ts の appVals
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-mount-grid.sim.ts（結果は sim/result-blender-mount-grid.md）
//   MOUNT_GRID_RUNS：人（既定は ③ と同じ 28人、秒速 2.5m だけ）。BLENDER_DIR：書き出しの置き場（格子は BLENDER_DIR/grid/、.blend は blend-grid/、動画は video/）
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { bodyJob, gridOut, runFromPoint, type GridOut } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { APP_KEYS, BACK, BASE, CUT, NOISE, appVals, med, q, type App } from './form-phone'
import { loadForces, smoothRun, virtualPhone, type PelvisRun } from './phone-data'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-mount-grid.md'
const RUNS = process.env.MOUNT_GRID_RUNS ?? 'all'
const VIDEO = process.env.MOUNT_GRID_VIDEO === '1'
const VIDEO_IDS = ['RBDS002', 'RBDS010', 'RBDS020']
const SP = '25'

const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)
const avg = (a: V3[], b: V3[]): V3[] => a.map((p, f) => [(p[0] + b[f][0]) / 2, (p[1] + b[f][1]) / 2, (p[2] + b[f][2]) / 2])

function listIds(): string[] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim())
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  // ③ と同じ人（3つの速さがそろい、速さごとの床反力が同じファイルでない人）
  return all.filter((id) => ['25', '35', '45'].every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
}

// 点の動き → 仮想のスマホ → アプリの値（作り変えた範囲 s0〜s1）
const appOf = (run: PelvisRun, s0: number, s1: number, seed: number, off?: V3): App =>
  appVals(virtualPhone(smoothRun(run, CUT), off ? { ...BACK, off } : BACK, BASE, { ...NOISE, seed, from: Math.max(0.05, s0 - 6), to: s1 }).ms, s0, s1)

// 2つの点の動きの差（平均を引いた二乗平均、mm）：3方向と上下だけ
function motionDiff(a: V3[], b: V3[]): { all: number; up: number } {
  const n = a.length
  const d = a.map((p, f) => [p[0] - b[f][0], p[1] - b[f][1], p[2] - b[f][2]])
  const m = [0, 1, 2].map((k) => d.reduce((s, x) => s + x[k], 0) / n)
  let s3 = 0
  let sz = 0
  for (const x of d) {
    s3 += (x[0] - m[0]) ** 2 + (x[1] - m[1]) ** 2 + (x[2] - m[2]) ** 2
    sz += (x[2] - m[2]) ** 2
  }
  return { all: Math.sqrt(s3 / n) * 1000, up: Math.sqrt(sz / n) * 1000 }
}

interface PersonOut {
  id: string
  g: GridOut
  floorZ: number
  diff: Map<string, { mm: number; upMm: number; rel: Partial<Record<keyof App, number>> }> // かぎ dy,dz
  shift: Record<'skin' | 'rigid' | 'marker', Record<'up3' | 'right3', Partial<Record<keyof App, number>>>>
}

it('腰の皮膚の格子の点：皮膚と固い点の差と、なぞったずらし方', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const ids = listIds()
  const persons: PersonOut[] = []
  const failed: string[] = []
  let crumbleCheck = ''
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
    const g = gridOut({ bin: BIN, dir: join(DIR, 'grid'), work: DIR, job: normal.job, tag: `${id}T${SP}-normal`, blend: VIDEO && VIDEO_IDS.includes(id) ? join(DIR, 'blend-grid', `${id}T${SP}-normal.blend`) : null })
    const fps = normal.job.fps
    const [s0, s1] = normal.checks.span
    const seed = Number(id.slice(4)) * 10 + 1
    const run = (p: V3[]) => runFromPoint(p, g.pelvisW, fps)
    const diff: PersonOut['diff'] = new Map()
    for (const p of g.meta.points) {
      const sk = g.skin(p.dy, p.dz)
      const rg = g.rigid(p.dy, p.dz)
      const a = appOf(run(sk), s0, s1, seed)
      const b = appOf(run(rg), s0, s1, seed)
      const rel: Partial<Record<keyof App, number>> = {}
      for (const k of APP_KEYS) rel[k.k] = a[k.k] / b[k.k] - 1
      const md = motionDiff(sk, rg)
      diff.set(`${p.dy},${p.dz}`, { mm: md.all, upMm: md.up, rel })
    }
    // ずらし方の比べ：上へ 3cm ＝ 2cm と 4cm の点の平均、横へ 3cm ＝ 右（−y）の 2cm と 4cm の点の平均（render_mount.py と同じ）
    const shiftOf = (getter: (dy: number, dz: number) => V3[]) => {
      const base = appOf(run(getter(0, 0)), s0, s1, seed)
      const up = appOf(run(avg(getter(0, 2), getter(0, 4))), s0, s1, seed)
      const right = appOf(run(avg(getter(-2, 0), getter(-4, 0))), s0, s1, seed)
      const ch = (x: App) => Object.fromEntries(APP_KEYS.map((k) => [k.k, x[k.k] / base[k.k] - 1])) as Partial<Record<keyof App, number>>
      return { up3: ch(up), right3: ch(right) }
    }
    // phone.sim.ts のずらし方：研究データの印の点（左右の PSIS の真ん中）を、骨盤に固く付けたまま体の座標でずらす
    const mBase = appOf(body.run, s0, s1, seed)
    const mUp = appOf(body.run, s0, s1, seed, [0, 0, 0.03])
    const mRight = appOf(body.run, s0, s1, seed, [0, -0.03, 0])
    const mch = (x: App) => Object.fromEntries(APP_KEYS.map((k) => [k.k, x[k.k] / mBase[k.k] - 1])) as Partial<Record<keyof App, number>>
    persons.push({ id, g, floorZ: normal.job.floorZ, diff, shift: { skin: shiftOf(g.skin), rigid: shiftOf(g.rigid), marker: { up3: mch(mUp), right3: mch(mRight) } } })
    // ③ の崩れの体でも同じ点が出るか（1人だけ）
    if (!crumbleCheck) {
      const spec = FORMS.find((f) => f.key === 'groucho2')!
      const form = makeForm(body, F0, spec, Number(SP) / 10)
      const gc = gridOut({ bin: BIN, dir: join(DIR, 'grid'), work: DIR, job: form.job, tag: `${id}T${SP}-${spec.key}` })
      const same = gc.meta.points.length === g.meta.points.length && gc.meta.points.every((p, i) => p.dy === g.meta.points[i].dy && p.dz === g.meta.points[i].dz && p.verts.join() === g.meta.points[i].verts.join())
      crumbleCheck = `${id} の ${spec.name}：格子の点 ${gc.meta.points.length}、ふつうと同じ面・同じ場所 ${same ? 'はい' : 'いいえ'}、コマ ${gc.pelvisW.length}`
    }
  }
  expect(persons.length).toBeGreaterThan(0)

  // ---- 書き出し ----
  const g0 = persons[0].g
  const Y = g0.meta.gridY
  const Z = [...g0.meta.gridZ].reverse() // 表は上が上
  say('# 腰の皮膚の格子の点（付け方のずれの仮想実験の土台。sim/blender-mount-grid.sim.ts）')
  say()
  say(`研究データ（RBDS：Fukuchi 2017）の ${persons.length} 人、秒速 2.5m のふつうの走り（③ と同じ ik のかたちの体）。計画は sim/plan-blender-mount.md の 3.1。${failed.length ? `使えなかった：${failed.join('、')}` : ''}`)
  say()
  say('## 格子の点の作り方')
  say()
  say('- 腰の後ろの点（直立の左右の PSIS の真ん中。② の BACK）から、左右 ±8cm・上下 ±6cm を 2cm おきに 63点（範囲と数は仮）')
  say('- 立った形で、点ごとに前後の向きの線を体の後ろから前へ飛ばし、最初に当たった目に見える面の上の点にした。1コマずつ、その面の頂点を同じ重みで平均する（皮膚といっしょに動く点）。' +
    '初めは頂点にそろえたが、体の頂点は 2〜3cm おきで、格子が線から最大 15mm ずれたので、面の上の点に変えた')
  say('- 骨盤に固く付けた点：立った形の同じ点を、骨盤の骨の立った形の座標で持ち、1コマずつ骨盤の骨で運んだ点')
  say(`- ③ の崩れの体：${crumbleCheck || '確かめていない'}`)
  say()
  say('立った形で、格子の点が腰の後ろの点より何 mm 後ろにあるか（負は前。人の真ん中）。腰の後ろの点は皮膚の上の印の場所で、② で体の皮膚を約 1cm 内に合わせたので、真ん中の点は印より前に出る：')
  say()
  say(`| 上下＼左右（cm） | ${Y.map((y) => `${y > 0 ? '左' : y < 0 ? '右' : ''}${Math.abs(y)}`).join(' | ')} |`)
  say(`|---|${Y.map(() => '---').join('|')}|`)
  for (const z of Z) say(`| ${z > 0 ? '上' : z < 0 ? '下' : ''}${Math.abs(z)} | ${Y.map((y) => fx(med(persons.map((p) => p.g.meta.points.find((x) => x.dy === y && x.dz === z)!.behindMm)), 0)).join(' | ')} |`)
  say()

  // ---- 1. 皮膚と固い点 ----
  say('## 1. 皮膚の点と骨盤に固く付けた点の差（格子の場所ごと）')
  say()
  say('同じ格子の点の、皮膚の点と固い点の動きの差（平均を引いた二乗平均、mm）と、アプリの値の差（皮膚 ÷ 固い − 1）の大きさ。どれも人の真ん中〔28人の 90%〕。' +
    '仮想のスマホは同じ雑音の種（付ける場所の違いだけ）。')
  say()
  const mapTable = (title: string, get: (p: PersonOut, key: string) => number, fmt: (x: number) => string) => {
    say(`### ${title}`)
    say()
    say(`| 上下＼左右（cm） | ${Y.map((y) => `${y > 0 ? '左' : y < 0 ? '右' : ''}${Math.abs(y)}`).join(' | ')} |`)
    say(`|---|${Y.map(() => '---').join('|')}|`)
    for (const z of Z) say(`| ${z > 0 ? '上' : z < 0 ? '下' : ''}${Math.abs(z)} | ${Y.map((y) => { const xs = persons.map((p) => get(p, `${y},${z}`)); return `${fmt(med(xs))}〔${fmt(q(xs, 0.9))}〕` }).join(' | ')} |`)
    say()
  }
  mapTable('動きの差（3方向、mm）', (p, k) => p.diff.get(k)!.mm, (x) => fx(x, 1))
  mapTable('動きの差（上下、mm）', (p, k) => p.diff.get(k)!.upMm, (x) => fx(x, 1))
  for (const k of APP_KEYS.filter((x) => ['duty', 'peak', 'bounce', 'eff'].includes(x.k))) mapTable(`${k.name}の差の大きさ（%）`, (p, kk) => Math.abs(p.diff.get(kk)!.rel[k.k]!) * 100, (x) => fx(x, 1))
  {
    const all = (k: keyof App) => persons.flatMap((p) => [...p.diff.values()].map((d) => Math.abs(d.rel[k]!)))
    const center = (k: keyof App) => persons.map((p) => Math.abs(p.diff.get('0,0')!.rel[k]!))
    say(`- 全部の点・全部の人での差の大きさ：${APP_KEYS.map((k) => `${k.name} 真ん中 ${fx(med(all(k.k)) * 100, 2)}%・90% ${fx(q(all(k.k), 0.9) * 100, 2)}%`).join('、')}`)
    say(`- 真ん中の点（0,0）：${APP_KEYS.map((k) => `${k.name} ${fx(med(center(k.k)) * 100, 2)}%`).join('、')}`)
    say()
  }

  // ---- 2. ずらし方の比べ ----
  say('## 2. 格子の点をなぞったずらし方と、phone.sim.ts のずらし方')
  say()
  say('上へ 3cm（上 2cm と 4cm の点の平均）・横へ 3cm（右 2cm と 4cm の点の平均）の、もとの点（0,0）からのアプリの値の変わり。3つの作り方を並べた：')
  say('- **皮膚**：格子の皮膚の点（この実験で使う形）')
  say('- **固い**：格子の、骨盤に固く付けた点')
  say('- **phone.sim**：研究データの印の点（左右の PSIS の真ん中）を、骨盤に固く付けたまま体の座標で 3cm ずらす（sim/phone.sim.ts の「上へ 3cm」「右へ 3cm」と同じ。もとの点は印の点で、格子の真ん中の点とは約 2cm 違う）')
  say()
  say('各欄は「変わりの人の真ん中〔5〜95%〕」。最後の列は、皮膚と phone.sim の人ごとの変わりの差の大きさ（真ん中）と、人どうしの相関。')
  say()
  const corr = (a: number[], b: number[]) => {
    const n = a.length
    const ma = a.reduce((s, x) => s + x, 0) / n
    const mb = b.reduce((s, x) => s + x, 0) / n
    let sab = 0
    let saa = 0
    let sbb = 0
    for (let i = 0; i < n; i++) {
      sab += (a[i] - ma) * (b[i] - mb)
      saa += (a[i] - ma) ** 2
      sbb += (b[i] - mb) ** 2
    }
    return sab / Math.sqrt(saa * sbb)
  }
  for (const sh of ['up3', 'right3'] as const) {
    say(`### ${sh === 'up3' ? '上へ 3cm' : '横へ 3cm（右）'}`)
    say()
    say('| 値 | 皮膚 | 固い | phone.sim | 皮膚と phone.sim の差（真ん中）・相関 |')
    say('|---|---|---|---|---|')
    for (const k of APP_KEYS) {
      const cell = (m: 'skin' | 'rigid' | 'marker') => {
        const xs = persons.map((p) => p.shift[m][sh][k.k]!)
        return `${pct(med(xs))}〔${pct(q(xs, 0.05))}〜${pct(q(xs, 0.95))}〕`
      }
      const a = persons.map((p) => p.shift.skin[sh][k.k]!)
      const b = persons.map((p) => p.shift.marker[sh][k.k]!)
      say(`| ${k.name} | ${cell('skin')} | ${cell('rigid')} | ${cell('marker')} | ${fx(med(a.map((x, i) => Math.abs(x - b[i]))) * 100, 2)}%・${fx(corr(a, b), 2)} |`)
    }
    say()
  }
  say('- ブレーキは ③④ で結論に使わないと決めた値（並べるだけ）')
  say()

  // ---- 動画 ----
  if (VIDEO) {
    const vdir = join(DIR, 'video')
    mkdirSync(vdir, { recursive: true })
    const parts: string[] = []
    for (const id of VIDEO_IDS) {
      const p = persons.find((x) => x.id === id)
      const blend = join(DIR, 'blend-grid', `${id}T${SP}-normal.blend`)
      if (!p || !existsSync(blend)) continue
      const fps = 150
      const S = Math.round(10 * fps)
      const frames: number[] = []
      const labels: string[] = []
      const variant: number[] = []
      // 付け方の例は5つ。箱が重なると見えないので、スロー・実時間のそれぞれを5つに分けて、1つずつ描く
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
      const tmp = join(vdir, `tmp-${id}`)
      rmSync(tmp, { recursive: true, force: true })
      mkdirSync(tmp, { recursive: true })
      const planFile = join(tmp, 'plan.json')
      writeFileSync(planFile, JSON.stringify({ frames, labels, variant, size: [600, 750], prefix: id }))
      const floor = p.floorZ
      execFileSync(BIN, ['-b', blend, '--python', 'sim/blender/render_mount.py', '--', tmp, String(floor), p.g.base + '.grid.json', planFile], { encoding: 'utf8', maxBuffer: 256 << 20 })
      const part = join(vdir, `mount-a-${id}.mp4`)
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', join(tmp, `${id}_side_%05d.png`), '-framerate', '30', '-i', join(tmp, `${id}_back_%05d.png`),
        '-filter_complex', '[0][1]hstack=inputs=2,format=yuv420p', '-c:v', 'libx264', '-crf', '20', part])
      parts.push(part)
      // 確かめに見る数コマは残す（tmp の PNG のうち、決めた番号だけ）
      for (const f of readdirSync(tmp)) if (!/_(00000|00050|00100|00150|00200|00250|00290|00330|00370|00410)\.png$/.test(f)) rmSync(join(tmp, f))
    }
    if (parts.length) {
      const list = join(vdir, 'mount-a-list.txt')
      writeFileSync(list, parts.map((x) => `file '${x}'`).join('\n'))
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', join(vdir, 'mount-a.mp4')])
      rmSync(list)
      say('## 土台の目視の動画（計画書 7.1 (a)）')
      say()
      say(`${join(vdir, 'mount-a.mp4').replace(homedir(), '~')}（${parts.length}人。1人 14秒：0.25倍のスロー 2秒ぶん ＋ 実時間 6秒。左は真横、右は後ろ斜め。リポジトリには置かない）。` +
        '箱：赤 ずれなし・青 上へ 3cm・緑 横へ 3cm（右）・橙 ひねり 20°・紫 横向き。1コマに1つずつ（スロー・実時間のそれぞれを5つに分けて順に）。' +
        '白い点は皮膚の格子の点、赤い点はもとの場所。箱（縦 14cm・横 7cm・厚さ 1cm）は、点の場所に、骨盤の立った形でまっすぐ立つ向きで置き、皮膚の外へ厚さの半分（0.6cm）出して描いた')
      say()
    }
  }

  say('## 限界')
  say()
  say('- 格子の範囲と点の数は仮。体の頂点は 2〜3cm おきなので、面の上の点は頂点の間を直線でなぞった動きになる（皮膚の細かい動きは入らない）')
  say('- 皮膚の動きは、MakeHuman の体の骨の重み（スキニング）で決まる。本物の皮膚とポーチの下の動きとは違う')
  say('- 秒速 2.5m だけ。本人の実機の走りの前なので、ずれの幅は計画書の仮の値')
  say()
  writeFileSync(OUT, lines.join('\n'))
  for (const p of persons) expect(p.g.meta.points).toHaveLength(63)
}, 8 * 3600_000)
