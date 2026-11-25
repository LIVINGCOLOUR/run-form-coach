// 仮想実験（崩れた走りを Blender の体で作る。③）：研究データ（RBDS）のふつうの走りから、同じ人・同じピッチ・同じ速さのまま、
//   腰落ち（浅い・中・深い）・弾む（2段）・足を前に出しすぎる（2段）を作り（sim/blender-form.ts）、Blender の体を動かす（sim/blender/body.py の ik のかたち）。
//   ここでは作った動きが体の動きとしてありえるかを数で確かめ、ふつうと崩れを並べた静止画を描く。腰スマホのアプリに通すのは次の段（④）
// 確かめること：
//   ・1周の上下の加速度の平均が 0（新しい床反力の平均 ÷ 体重 が 1、骨盤の上下の加速度の平均が 0）
//   ・骨盤（腰の後ろの皮膚の面）の上下の加速度の山が、研究データのふつうの走りの幅に入るか
//   ・接地中の足の滑り（ベルトに対して、かかと・つま先の付け根の下の点が動いた幅）が、元の走りより増えないか
//   ・骨の長さが毎コマ変わらないか（太もも・すね。骨を伸ばさず、体の股関節から IK で膝を決める）、足首が届かないコマ、膝の逆曲がり
//   ・接地を左右の足に分けた方法と、足の動きから見た接地とのずれ
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-form.sim.ts（結果は sim/result-blender-form.md）
//   BLENDER_BIN・BLENDER_DIR は sim/blender.sim.ts と同じ。書き出しは BLENDER_DIR/forms/ にためる（同じ入力なら動かし直さない。1本 約10秒、8つの走り方で約80秒）
//   FORM_RUNS：走りの組（例 RBDS002/35,RBDS010/25。all で 28人×3つの速さ。既定 all）
//   FORM_RENDER：ふつうと崩れを並べた静止画を描く走り（例 RBDS002/35,RBDS010/25,RBDS020/45）。置き場所は FORM_PNG（既定 BLENDER_DIR/png-form）
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { blenderOut, bodyJob, readBodyOut, type BodyJob, type Side } from './blender-data'
import { FORMS, makeForm, type FormOut } from './blender-form'
import { butter, loadForces } from './phone-data'
import { G } from '../src/modes/phone/simulate'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const PNG = process.env.FORM_PNG ?? join(DIR, 'png-form')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-form.md'
const RUNS = process.env.FORM_RUNS ?? 'all'
const RENDER = (process.env.FORM_RENDER ?? '').split(',').filter(Boolean)
const SCRIPT = 'sim/blender/body.py'
const SPEEDS = ['25', '35', '45']

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const med = (a: number[]) => q(a, 0.5)
const maxOf = (a: ArrayLike<number>) => {
  let m = -Infinity
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]
  return m
}
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

type Job2 = BodyJob & { ik?: boolean; bend?: Record<Side, number[]> }

// Blender を動かす（同じ入力なら書き出しを使い回す。blender-data.ts の blenderOut）
const runBlender = (job: Job2, tag: string, blend: string | null) => blenderOut({ bin: BIN, dir: join(DIR, 'forms'), work: DIR, job, tag, blend, script: SCRIPT })

interface Check {
  id: string
  speed: string
  key: string
  form: FormOut
  meanAzMs2: number // 作り変えた範囲の、骨盤（皮膚の面）の上下の加速度の平均（m/s²）
  peakG: number // 1歩ごとの上下の加速度の山（重力を含む、g。皮膚の面、15Hz でならした値。真ん中）
  boneMm: number // 太もも・すねの長さの、毎コマのずれのいちばん大きいもの（mm）
  ankleErrMm: number // 足首が IK で届かなかったずれ（mm、いちばん大きい）
  clipped: number // 届かなかったコマ（左右の合計）
  hyper: number // 膝の逆曲がりのコマ（−1° より伸びた、左右の合計）
  kneeMinDeg: number // 膝の曲がりのいちばん小さいもの（度）
  kneeStanceDeg: number // 接地の真ん中の膝の曲がり（度、真ん中）
  kneeDataDeg: number // 同じく、データの関節（股関節の中心・膝・足首）から（ふつうのときだけ意味がある）
  legRatio: number // 体の脚の長さ ÷ 平均の骨の長さに合わせたときの長さ（ふつうのときだけ意味がある）
  sinkCm: number // 着地から接地中のいちばん低いところまでの、皮膚の面の下がり（cm、真ん中）
  footGapCm: number // 接地中の体の足の底 − 床（cm、真ん中。靴の底のぶん浮く）
}

function checkOf(id: string, sp: string, form: FormOut, out: ReturnType<typeof readBodyOut>): Check {
  const fps = form.job.fps
  const N = form.job.frames
  const patch = out.v3('patch')
  const z = butter(patch.map((p) => p[2]), fps, 15)
  const az = z.map((_, i) => (i < 1 || i > N - 2 ? NaN : (z[i + 1] - 2 * z[i] + z[i - 1]) * fps * fps))
  const [s0, s1] = form.checks.span
  const inSpan = az.filter((_, i) => i / fps >= s0 && i / fps <= s1 && Number.isFinite(az[i]))
  const steps = form.steps.filter((s) => s.on2 >= s0 && s.off2 <= s1)
  const peaks = steps.map((s) => {
    let m = -Infinity
    for (let f = Math.ceil(s.on2 * fps); f <= Math.floor(s.off2 * fps); f++) m = Math.max(m, az[f])
    return m / G + 1
  })
  const sinks = steps.map((s) => {
    const f0 = Math.round(s.on2 * fps)
    let lo = z[f0]
    for (let f = f0; f <= Math.floor(s.off2 * fps); f++) lo = Math.min(lo, z[f])
    return (z[f0] - lo) * 100
  })
  const info = out.meta.ikInfo as Record<Side, { L1: number; L2: number; clipped: number; ankleErrMaxM: number }>
  let boneMm = 0
  let hyper = 0
  let kneeMin = Infinity
  const stanceKnee: number[] = []
  const left = (f: number): number[] => {
    const R = form.job.pelvisRot
    return [R[9 * f + 1], R[9 * f + 4], R[9 * f + 7]] // 骨盤の左（回転の2つめの列）
  }
  for (const s of ['R', 'L'] as Side[]) {
    const H = out.v3(`hip${s}`)
    const K = out.v3(`knee${s}`)
    const A = out.v3(`ankle${s}`)
    for (let f = 0; f < N; f++) {
      const v1 = [K[f][0] - H[f][0], K[f][1] - H[f][1], K[f][2] - H[f][2]]
      const v2 = [A[f][0] - K[f][0], A[f][1] - K[f][1], A[f][2] - K[f][2]]
      const l1 = Math.hypot(v1[0], v1[1], v1[2])
      const l2 = Math.hypot(v2[0], v2[1], v2[2])
      boneMm = Math.max(boneMm, Math.abs(l1 - info[s].L1) * 1000, Math.abs(l2 - info[s].L2) * 1000)
      const c = [v1[1] * v2[2] - v1[2] * v2[1], v1[2] * v2[0] - v1[0] * v2[2], v1[0] * v2[1] - v1[1] * v2[0]]
      const lf = left(f)
      const sin = (c[0] * lf[0] + c[1] * lf[1] + c[2] * lf[2]) / (l1 * l2)
      const cos = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (l1 * l2)
      const deg = (Math.atan2(sin, cos) * 180) / Math.PI
      if (deg < -1) hyper++
      kneeMin = Math.min(kneeMin, deg)
    }
    for (const st of steps) if (st.side === s) {
      const f = Math.round(((st.on2 + st.off2) / 2) * fps)
      const v1 = [K[f][0] - H[f][0], K[f][2] - H[f][2]]
      const v2 = [A[f][0] - K[f][0], A[f][2] - K[f][2]]
      stanceKnee.push((Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]))) * 180) / Math.PI)
    }
  }
  const kd: number[] = []
  for (const st of steps) {
    const f = Math.round(((st.on2 + st.off2) / 2) * fps)
    const J = form.job.joints
    const g = (k: string) => [J[k as 'hipR'][3 * f], J[k as 'hipR'][3 * f + 2]]
    const H = g(`hip${st.side}`)
    const Kn = g(`knee${st.side}`)
    const A = g(`ankle${st.side}`)
    const v1 = [Kn[0] - H[0], Kn[1] - H[1]]
    const v2 = [A[0] - Kn[0], A[1] - Kn[1]]
    kd.push((Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]))) * 180) / Math.PI)
  }
  const fr = out.col('footMinR')
  const fl = out.col('footMinL')
  const gaps: number[] = []
  for (const st of steps) for (let f = Math.ceil(st.on2 * fps); f <= Math.floor(st.off2 * fps); f++) gaps.push((Math.min(fr[f], fl[f]) - form.job.floorZ) * 100)
  return {
    id, speed: sp, key: form.spec.key, form,
    meanAzMs2: mean(inSpan), peakG: med(peaks), boneMm,
    ankleErrMm: Math.max(info.R.ankleErrMaxM, info.L.ankleErrMaxM) * 1000, clipped: info.R.clipped + info.L.clipped,
    hyper, kneeMinDeg: kneeMin, kneeStanceDeg: med(stanceKnee), kneeDataDeg: med(kd), legRatio: Number(out.meta.scale) / Number(out.meta.scaleMean), sinkCm: med(sinks), footGapCm: med(gaps),
  }
}

function listRuns(): [string, string][] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim().split('/') as [string, string])
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  return ids.flatMap((id) => SPEEDS.map((sp) => [id, sp] as [string, string]))
}

// ふつうと崩れを並べた静止画：行＝走り方、列＝右足の着地・接地の真ん中・離地（10秒あたりの1歩）。真横から
function montage(id: string, sp: string, forms: FormOut[]) {
  mkdirSync(PNG, { recursive: true })
  const tmp = join(PNG, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const rows: string[] = []
  for (const form of forms) {
    const st = form.steps.find((s) => s.side === 'R' && s.on2 > 10)!
    const fps = form.job.fps
    const frames = [st.on2, (st.on2 + st.off2) / 2, st.off2].map((t) => Math.round(t * fps) + 1)
    const blend = join(DIR, 'blend', `${id}T${sp}-${form.spec.key}.blend`)
    execFileSync(BIN, ['-b', blend, '--python', 'sim/blender/render.py', '--', tmp, String(form.job.floorZ), frames.join(','), 'side', '360x450', form.spec.key], { encoding: 'utf8', maxBuffer: 64 << 20 })
    const imgs = frames.map((f) => join(tmp, `${form.spec.key}_side_f${String(f).padStart(5, '0')}.png`))
    const row = join(tmp, `row-${form.spec.key}.png`)
    // 走り方の名前（英字のかぎ）とコマ番号は、render.py が画像の下に焼き込む（この ffmpeg には文字を書く drawtext がない）
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...imgs.flatMap((p) => ['-i', p]), '-filter_complex', '[0][1][2]hstack=inputs=3', row])
    rows.push(row)
  }
  const out = join(PNG, `${id}T${sp}-forms.png`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...rows.flatMap((p) => ['-i', p]), '-filter_complex', `${rows.map((_, i) => `[${i}]`).join('')}vstack=inputs=${rows.length}`, out])
  rmSync(tmp, { recursive: true })
  return out
}

it('崩れた走りを Blender の体で作り、体の動きとしてありえるかを確かめる', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const checks: Check[] = []
  const failed: string[] = []
  const pngs: string[] = []
  const sides: { id: string; sp: string; nonAlt: number; dOn: number; dOff: number }[] = []
  for (const [id, sp] of listRuns()) {
    let body
    let F0
    try {
      body = bodyJob(RBDS, id, sp)
      F0 = loadForces(RBDS, id, sp)
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m：${(err as Error).message}`)
      continue
    }
    const render = RENDER.includes(`${id}/${sp}`)
    const forms: FormOut[] = []
    for (const spec of FORMS) {
      try {
        const form = makeForm(body, F0, spec, Number(sp) / 10)
        const blend = render ? join(DIR, 'blend', `${id}T${sp}-${spec.key}.blend`) : null
        const out = runBlender(form.job as Job2, `${id}T${sp}-${spec.key}`, blend)
        checks.push(checkOf(id, sp, form, out))
        forms.push(form)
      } catch (err) {
        failed.push(`${id} 秒速${Number(sp) / 10}m ${spec.name}：${(err as Error).message.split('\n')[0]}`)
      }
    }
    const f0 = forms[0]
    if (f0) sides.push({ id, sp, nonAlt: f0.checks.sideNonAlt, dOn: f0.checks.footDOn, dOff: f0.checks.footDOff })
    if (render && forms.length === FORMS.length) montage(id, sp, forms)
    // 静止画は、描いたかどうかに関係なく、フォルダにあれば結果に書く（描かずに流し直しても段落が消えないように）
    const png = join(PNG, `${id}T${sp}-forms.png`)
    if (existsSync(png)) pngs.push(png)
  }
  expect(checks.length).toBeGreaterThan(0)
  const runs = [...new Set(checks.map((c) => `${c.id}/${c.speed}`))]

  say('# 崩れた走りを Blender の体で作る（仮想実験 sim/blender-form.sim.ts）')
  say()
  say('研究データ（RBDS：Fukuchi 2017、トレッドミル）のふつうの走りから、同じ人・同じピッチ・同じ速さのまま、腰落ち・弾む・足を前に出しすぎる走りを作り、' +
    'Blender の体（MakeHuman の体、CC0）を動かした。作り方は sim/blender-form.ts の先頭。腰を一定の量だけ下げるのではなく、接地と空中の時間と、' +
    '床反力（＝重心の動き）の形そのものを変え、骨盤の動きはその変わりぶんを2回積分して元の動きに足した。足は接地の間ベルトといっしょに動かし、膝は体の股関節から IK で決めた（骨は伸ばさない）。')
  say()
  say(`走り ${runs.length} 本（${[...new Set(checks.map((c) => c.id))].length} 人）× 走り方 ${FORMS.length} つ。${failed.length ? `作れなかったもの：${failed.join('、')}` : '全部作れた。'}`)
  say()
  say('**ここで作った崩れは、論文の数（と本人の記録）から作った動きで、本物の崩れた走りではない。** 腰スマホで見分けられても、本物で見分けられるとは限らない。' +
    '本物の答え合わせは、本人の /lab/ の記録（まだない）で行う。')
  say()

  say('## 崩れの大きさと根拠')
  say()
  say('| 走り方 | 決めた数 | 根拠 |')
  say('|---|---|---|')
  for (const s of FORMS) {
    const what = s.kind === 'sit' ? `uω0/g を ${s.level} 倍` : s.kind === 'bounce' ? `重心の上下の振れ幅を ${s.level} 倍` : s.kind === 'over' ? `着地を ${s.level} × 脚の長さ 前に（離地は元のまま）` : '-'
    say(`| ${s.name}（${s.key}） | ${what} | ${s.source} |`)
  }
  say()
  say('根拠の読めた範囲：')
  say('- McMahon, Valiant & Frederick 1987（J Appl Physiol 62:2326）：**本文は読めなかった**（出版社のページが自動の取得をはじく。Chrome の拡張もつながっていなかった）。' +
    'PubMed の要旨だけ：膝を曲げて走ると体の上下のかたさが下がる、酸素の使い方が最大 50% 増える、uω0/g はふつうの走りで 1 近く、深く曲げると空中がほとんどなくなり 0 に近づく。' +
    '接地の時間・かたさ・沈み込みの本文の数は使っていない。uω0/g ≈ π·tf/(2·tc) は、ばねと重さの形（接地 ≈ 半周期）からの見積もりで、論文の式そのものかは確かめていない')
  say('- Khassetarash & Edwards 2026（bioRxiv、**査読前**、9人の男性、秒速2.8m）：ふつう 接地 297ms・空中 64ms・ピッチ 166、Groucho 319・33・171、Ex Groucho 342・22・165（本文の平均）。' +
    'ここから uω0/g の倍（0.48・0.30）を出した。本文の「空中が 7.5%・15.4% 減った」は平均の値と合わない（平均では約 48%・66% 減）。体の上下の動きの数は書かれていない')
  say('- Lussiana 2017（Eur J Sport Sci、54人、時速10〜18km）の表I：aerial は terrestrial より、頭の上下動（直立の頭の高さで割った値）が 1.16〜1.19 倍、着地のかかと〜骨盤の前後の距離が脚の長さの 0.02〜0.03 小さい。' +
    'どちらも人どうしの差で、同じ人が走り方を変えたときの数ではない')
  say('- 足を前に出しすぎる：論文で同じ人が着地の位置だけを変えた絶対の大きさは見つけられなかった（Lieberman 2015 は、股関節より前に着くほどブレーキが大きい〔標準化した係数〕とするが、表は画像で読めなかった）。' +
    '本人の記録（2026-11-02、わざと前に着いた区間：かかとの前 +0.15 × 脚の長さ・すね +9°。sim/overstride.sim.ts の先頭）を使った')
  say()

  // ---- 作った動き ----
  say('## 作った動き（走り方ごと、全部の走りの真ん中）')
  say()
  say('接地・空中は床反力（50N の線）の、作り変えた歩の真ん中。重心の上下の振れ幅は、床反力 ÷ 体の重さを1歩ごとに2回積分した値。腰を下げた量は、長くなった接地でも足が床に届き、' +
    '脚がいちばん伸びたコマ（股関節〜足首 ÷ 脚の長さ）が、元の走りの 99.5%（体の脚の長さの基準）を越えない高さ（平均の高さを一定だけ下げるが、これは加速度には出ない。膝の曲がりを作るため）。皮膚の面の沈み込み＝着地から接地中のいちばん低いところまでの、腰の後ろの皮膚の面の下がり。')
  say()
  say('| 走り方 | 接地（ms） | 空中（ms） | 接地の割合 | 重心の上下の振れ幅（cm） | 皮膚の面の沈み込み（cm） | ブレーキ（m/s） | 腰を下げた量（cm） | 接地の真ん中の膝の曲がり（度） |')
  say('|---|---|---|---|---|---|---|---|---|')
  for (const s of FORMS) {
    const cs = checks.filter((c) => c.key === s.key)
    if (!cs.length) continue
    const ch = cs.map((c) => c.form.checks)
    const duty = (c: Check) => c.form.checks.tc[1] / (c.form.checks.tc[1] + c.form.checks.tf[1])
    say(`| ${s.name} | ${fx(med(ch.map((c) => c.tc[1])), 0)} | ${fx(med(ch.map((c) => c.tf[1])), 0)} | ${fx(med(cs.map(duty)), 3)} | ${fx(med(ch.map((c) => c.comRangeCm[1])), 2)} | ` +
      `${fx(med(cs.map((c) => c.sinkCm)), 2)} | ${fx(med(ch.map((c) => c.brake[1])), 3)} | ${fx(med(cs.map((c) => c.form.hDrop * 100)), 1)} | ${fx(med(cs.map((c) => c.kneeStanceDeg)), 0)} |`)
  }
  {
    const n = checks.filter((c) => c.key === 'normal')
    say(`膝の曲がり：ふつうの体の接地の真ん中は 真ん中 ${fx(med(n.map((c) => c.kneeStanceDeg)), 0)}°、同じ走りのデータの関節（股関節の中心・膝・足首を横から見た角度）は ${fx(med(n.map((c) => c.kneeDataDeg)), 0)}°。` +
      '体の脚（太もも＋すね）は、元の走りの 股関節〜足首 の 99.5% の 1.01 倍にした（脚が伸びるコマでも足首が届くように）ので、平均の骨の長さより少し長く、そのぶん膝が多く曲がる。' +
      `体の脚は、平均の骨の長さに合わせたときの 真ん中 ${fx(med(n.map((c) => c.legRatio)), 3)} 倍（${fx(Math.min(...n.map((c) => c.legRatio)), 3)}〜${fx(Math.max(...n.map((c) => c.legRatio)), 3)} 倍）。`)
  }
  say()

  // ---- ありえるか ----
  say('## 体の動きとしてありえるか（確かめ）')
  say()
  const normalPeaks = checks.filter((c) => c.key === 'normal').map((c) => c.peakG)
  const lo = Math.min(...normalPeaks)
  const hi = Math.max(...normalPeaks)
  say(`上下の加速度の山の「研究の幅」は、この実験の研究データのふつうの走り（${normalPeaks.length} 本、同じ皮膚の面・同じならし方）の 1歩ごとの山の真ん中の、いちばん小さい〜大きい：${fx(lo, 2)}〜${fx(hi, 2)} g。`)
  say()
  say('| 走り方 | 新しい床反力の上下の平均 ÷ 体重（いちばん離れたもの） | 骨盤の上下の加速度の平均（m/s²、絶対値のいちばん大きいもの） | 上下の加速度の山（g、真ん中〔いちばん小さい〜大きい〕） | 研究の幅の外の走り | 足の滑り 元 → 新（cm、真ん中／いちばん大きい） | 骨の長さのずれ（mm、いちばん大きい） | 足首が届かないコマ（走り数）・届かなかったずれのいちばん大きい（mm） | 膝の逆曲がりのコマ（−1° より伸びた） | 膝の曲がりのいちばん小さい（度） | ゆっくりした流れとして引いた加速度（m/s²、いちばん大きい） |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  for (const s of FORMS) {
    const cs = checks.filter((c) => c.key === s.key)
    if (!cs.length) continue
    const fz = cs.map((c) => c.form.checks.meanFzBw)
    const worst = fz.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1)
    const out = cs.filter((c) => c.peakG < lo || c.peakG > hi).length
    const slip0 = cs.map((c) => c.form.checks.slipCm[0])
    const slip1 = cs.map((c) => c.form.checks.slipCm[1])
    say(`| ${s.name} | ${fx(worst, 4)} | ${fx(maxOf(cs.map((c) => Math.abs(c.meanAzMs2))), 3)} | ${fx(med(cs.map((c) => c.peakG)), 2)}〔${fx(Math.min(...cs.map((c) => c.peakG)), 2)}〜${fx(Math.max(...cs.map((c) => c.peakG)), 2)}〕 | ${out} / ${cs.length} | ` +
      `${fx(med(slip0), 1)}／${fx(maxOf(slip0), 1)} → ${fx(med(slip1), 1)}／${fx(maxOf(slip1), 1)} | ${fx(maxOf(cs.map((c) => c.boneMm)), 3)} | ${cs.reduce((a, c) => a + c.clipped, 0)}（${cs.filter((c) => c.clipped > 0).length}）・${fx(maxOf(cs.map((c) => c.ankleErrMm)), 1)} | ` +
      `${cs.reduce((a, c) => a + c.hyper, 0)} | ${fx(Math.min(...cs.map((c) => c.kneeMinDeg)), 1)} | ${fx(maxOf(cs.map((c) => c.form.checks.wanderMs2)), 3)} |`)
  }
  say()
  say('- 足の滑り：接地中、かかと・つま先の付け根の下の点のうち床から 1.5cm 以内のコマで、(前後の位置 ＋ ベルトの速さ × 時刻) の幅。元の走りでも、靴の底が転がるぶん・印のぶれで数 cm ある。新しい走りは、元の足の動きの時間を伸び縮みし、接地中はベルトといっしょに動くようずらしているので、元から増えなければよい')
  say('- 骨の長さのずれ・膝の逆曲がりは、Blender が書き出した骨の根元・先から。足首が届かないコマは、体の股関節から足首までが太もも＋すねより遠いコマ（脚を伸ばしきった形で止める）')
  say('- ゆっくりした流れ：1歩ごとの力積のわずかな読み直しの誤差が積み重なって骨盤がゆっくりさまようので、0.3Hz より遅いぶんを引いた。引いたぶんの加速度は、1歩の加速度（約 10 m/s²）に比べて小さい')
  say()

  // ---- 左右の足 ----
  say('## 接地を左右の足に分ける')
  say()
  say('RBDS の床反力は左右の足が分かれていない（トレッドミル1枚）。床反力の接地（50N を超える間）の真ん中で、足裏の点（直立の足裏の、かかとの下・つま先の付け根の下を足の印で運んだ点）が低いほうの足を、その接地の足にした。' +
    '足の動きから見た接地（その足の足裏の低いほうの点が、その足の低いほう 5% の高さ ＋ 1.5cm より下にある間）と、床反力の接地の差も出す。')
  say()
  const nonAlt = sides.reduce((a, s) => a + s.nonAlt, 0)
  say(`- 左右が交互にならなかった接地：${nonAlt}（${sides.length} 本の走りの合計）`)
  say(`- 足の動きから見た着地 − 床反力の着地：真ん中 ${fx(med(sides.map((s) => s.dOn)), 0)}ms（走りごとの真ん中の、いちばん小さい〜大きい ${fx(Math.min(...sides.map((s) => s.dOn)), 0)}〜${fx(Math.max(...sides.map((s) => s.dOn)), 0)}ms）。` +
    `離地：${fx(med(sides.map((s) => s.dOff)), 0)}ms（${fx(Math.min(...sides.map((s) => s.dOff)), 0)}〜${fx(Math.max(...sides.map((s) => s.dOff)), 0)}ms）。足の動きの線（1.5cm）しだいで動くので、左右を分けるのにだけ使い、接地の時刻は床反力のものを使う`)
  say(`- 靴：研究データの人は靴をはいていて、体は裸足。足はデータの足（靴）の床にそろえて動かすので、体の足の底は接地中に床から 真ん中 ${fx(med(checks.map((c) => c.footGapCm)), 1)}cm 浮く（靴の底のぶん）。カメラで描くとき（⑥）に靴をはかせる`)
  say()

  if (pngs.length) {
    say('## 静止画')
    say()
    say(`ふつうと崩れを並べた静止画（行＝走り方、列＝右足の着地・接地の真ん中・離地、真横から）：${pngs.map((p) => p.replace(homedir(), '~')).join('、')}（リポジトリには置かない）。`)
    say()
  }

  say('## 限界（この実験で分からないこと）')
  say()
  say('- 骨盤と重心の相対の動きは元のまま、とみなした。本物の腰落ちでは、骨盤の前後の傾き・上体の前傾も変わるはずだが、入れていない（骨盤の向きは元のまま）')
  say('- 床反力の形は、元の形を時間の向きに伸び縮みしただけ。本物の腰落ちでは、着地の衝撃の山が小さくなる・形が変わる（Khassetarash & Edwards 2026 で上下の力の山が 16%・23% 下がった。ここでは接地が伸びたぶんだけ下がる）')
  say('- 足を前に出しすぎるときの前後の力は、床反力が脚に沿う（足から股関節の向き）という近似で足した。ブレーキの絶対の大きさは確かめていない')
  say('- 腰の平均の高さは、脚の伸びを元と同じに保つ決まりで決めた（論文の数ではない）。加速度には出ないが、膝の曲がりと見た目を決める')
  say('- 体の形は研究データの人に合わせていない（男女と脚の長さだけ）。体は裸足')
  say()
  writeFileSync(OUT, lines.join('\n'))
  for (const c of checks) {
    expect(Math.abs(c.form.checks.meanFzBw - 1)).toBeLessThan(0.01)
    expect(c.boneMm).toBeLessThan(1)
  }
}, 8 * 3600_000)
