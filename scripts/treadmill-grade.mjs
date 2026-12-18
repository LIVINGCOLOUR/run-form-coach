// トレッドミルの検証の採点。Mac の声で区間を指示した記録（npm run drill の drill-….json）と、
// 同じ時間に撮ったカメラ版・スマホ版の記録（npm run logs で取ってきた rfc-….json / rfc-phone-….json）を時計で合わせ、
// 区間ごとに「その崩しを見つけたか・区間の始まりから最初の声までの秒数・ふつうの区間で出た誤った声・戻しの区間で声が止まったか」を表にする。
// カメラ版は、走り出しの声（整える間）と、区間ごとの着地の値（いまのコードに通し直した、窓の値と今日の基準からの増え）・前側後ろ側の値も出す。
//
// 使い方: npm run grade -- <drill-….json> <カメラ版.json> [<スマホ版.json>] [オプション]
//   （カメラ版・スマホ版はどちらか1つでもよく、順番も問わない。中身で見分ける）
//        npm run grade -- <スマホ版.json> [<カメラ版.json>] [オプション]
//   （Mac の drill の記録がないとき：答えつきの記録〔/lab/〕・崩しの撮影〔腰スマホのモード〕のスマホの記録の区間の印 protocol:… から区間を作る。
//    カメラ版を足すときは、2台の時計が自動で合っている前提。ずれていたら --camera-offset で直す）
//   スマホ版があれば、区間ごとの値の表（腰の沈み込み・接地の割合・上下の加速度の山・見分けの値・有効接地時間・上下動・ブレーキ・ピッチ。
//   src/modes/phone/labValues.ts）と、自由走の試しの声（答えつきの区間で作った線と、自由走で声が出たはずの回数。src/modes/phone/free.ts）も出す。
//   いっしょに記録したセンサー（rfc-sensor-….json）は npm run merge で並べる
//        npm run grade -- <スマホ版.json> --at "18:06=sitmid,18:09=bouncy"
//   （ふつうのアプリで走り、腕時計の時刻で自分で崩した記録：言った時刻で区間を切って、区間ごとの値の表を出す。
//    「時:分:秒」「時:分-時:分=名前」も書ける。src/modes/phone/atSegments.ts。ほかのオプションは --out だけ効く）
//   --speed-all            --at のとき、GPS の速さだけで判定しなかった秒（遅い・速い・GPS なし）も使う（崩すと遅くなりやすいので）
//   --set 名前=値          線を上書きして、記録をもう一度判定に通す（何回でも）。例 --set head=7 --set trunkRel=4
//                          短い名前：head・hip（LIMITS の cue）、trunkRel・bodyRel（REL_LIMITS の cue）、bodyMin・bodyMax・trunkMin・trunkMax・headNeck・headLean（正しいフォームの線 FORM）、window、
//                          landing（着地の基準からの増えの線）・landingMax（着地の決まった線）・landingSay（1 で着地の決まった線を声にする）・speedGuard、
//                          cadence・contact・bounce・braking（スマホ）。ほかは LIMITS.head.full のように場所で
//   --grace 秒             崩しの区間が終わってから、この秒数までに出た声は、その崩しを見つけたと数える（既定 10）
//   --camera-offset 秒     カメラ版の時計 − Mac の時計（既定 0。ジャンプの表で大きくずれていたら入れる）
//   --phone-offset 秒      スマホ版の時計 − Mac の時計（既定 0）
//   --items all            カメラ版で、撮ったときの「注意した項目」（ランナーのレベル）ではなく、すべての項目で声をかけるとして通す。
//                          スマホ版では、測って記録するだけの接地・上下動（いまは声にしない仮の線）も声にしたとして通す
//   --no-replay            判定に通し直さず、記録にある声だけで採点する
//   --thin                 カメラ版の全コマ記録（?full=1 で撮ったもの）を、ふだんの間引き（安定して走っている間は10秒のうち3秒）に
//                          通し直す。同じ走りで、間引いたときに声が遅れる・抜けるかを比べるため
//   --replay-from jog|start  通し直すのを、ジョグの前の「速さを上げる」からにする（既定 jog）か、記録の始めからにするか。
//                          歩きを「走っている」と見ていたら、今日の基準が歩きでできてしまうので、既定ではジョグから作り直す
//   --running steps        カメラ版で、1コマずつの「走っている」を歩数（ピッチ）だけで決め直す。その場で走るフリの見分け
//                          （RUNNING.inPlaceForTesting、いまは切っている）を入れて撮った記録を、いまの判定で通すときに付ける。
//                          走り始め・止まりは、どちらでも今のコードと同じく直近のコマの割合で決める。--replay-from start と合わせて、歩きで始まらないかを確かめる
//   --level 初心者|中級|上級   カメラ版を、そのレベルの線（beginner・intermediate・advanced）と、記録のベルトの速さ・胸を開いた立ち方（b）で通し直す
//                          （撮ったときと同じ条件。無ければ今までどおり、読み込んだときの線＝中級で、速さも b も入れない）。--set はそのあとに効く
//   --settle 秒            区間ごとの値の表で、区間の始めに除く秒（既定 8。窓6秒 ＋ 合図から崩すまで）
//   --out ファイル         Markdown をファイルにも書く
//
// 判定に通し直すところ（scripts/treadmill/replay.ts）は src/ の判定のコードをそのまま使う（rolldown で1つにまとめて読む）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'
import { clock, STEPS } from './treadmill/plan.mjs'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  if (i < 0) return false
  args.splice(i, 1)
  return true
}
const opt = (name) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const sets = []
for (let v; (v = opt('--set')) !== undefined; ) sets.push(v)
const grace = Number(opt('--grace') ?? 10)
const camOff = Number(opt('--camera-offset') ?? 0) * 1000
let phoneOff = Number(opt('--phone-offset') ?? 0) * 1000
const itemsAll = opt('--items') === 'all'
const noReplay = flag('--no-replay')
const thin = flag('--thin')
const replayFrom = opt('--replay-from') ?? 'jog'
const running = opt('--running') ?? 'logged'
const LEVEL_NAME = { 初心者: 'beginner', 中級: 'intermediate', 上級: 'advanced' }
const levelOpt = opt('--level')
const level = levelOpt ? LEVEL_NAME[levelOpt] ?? levelOpt : undefined
const outFile = opt('--out')
const settleOpt = opt('--settle')
const atOpt = opt('--at')
const speedAll = flag('--speed-all')
const USAGE = '使い方: npm run grade -- <drill-….json> <カメラ版.json> [<スマホ版.json>] [オプション]\n　　　または npm run grade -- <スマホ版.json（区間の印のある記録）> [<カメラ版.json>] [オプション]\n　　　または npm run grade -- <スマホ版.json> --at "18:06=sitmid,18:09=bouncy" [--speed-all] [--out ファイル]\nオプション: [--set 名前=値] [--grace 秒] [--camera-offset 秒] [--phone-offset 秒] [--items all] [--no-replay] [--thin] [--replay-from jog|start] [--running steps] [--settle 秒] [--out ファイル]'
if (!args.length) {
  console.error(USAGE)
  process.exit(1)
}

const root = new URL('..', import.meta.url).pathname
const bundle = join(root, 'node_modules/.tmp/treadmill-replay.mjs')
mkdirSync(dirname(bundle), { recursive: true })
await build({ input: join(root, 'scripts/treadmill/replay.ts'), platform: 'node', logLevel: 'warn', output: { file: bundle, format: 'esm' } })
const R = await import(pathToFileURL(bundle).href)

const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
// 1つ目が Mac の drill の記録か。そうでなければ、全部が走りの記録で、区間はスマホの記録の印から作る
const first = read(args[0])
// 腕時計の時刻で区間を決めた記録（--at）：区間の印は使わず、言った時刻で切る
if (atOpt !== undefined) {
  if (!R.isPhone(first) || args.length !== 1) {
    console.error('--at は、スマホ版の記録（rfc-phone-….json）1つだけに付けてください')
    process.exit(1)
  }
  let md
  try {
    md = R.atReport(first, atOpt, args[0], { speedAll })
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
  console.log(md)
  if (outFile) writeFileSync(outFile, md + '\n')
  process.exit(0)
}
const fromMac = first?.kind === 'treadmill-drill'
const drillPath = fromMac ? args[0] : null
const logPaths = fromMac ? args.slice(1) : args
if (!logPaths.length || logPaths.length > 2) {
  console.error(USAGE)
  process.exit(1)
}
const files = logPaths.map((p, i) => ({ path: p, data: !fromMac && i === 0 ? first : read(p) }))
if (files.some((f) => (f.data.log ?? f.data).mode === 'sensor')) {
  console.error('センサーの記録（rfc-sensor-….json）は npm run merge で並べてください（答えつきの記録なら npm run merge -- <rfc-phone-….json> <rfc-sensor-….json>）')
  process.exit(1)
}
const cam = files.find((f) => !R.isPhone(f.data))
const phone = files.find((f) => R.isPhone(f.data))
if (files.length === 2 && (!cam || !phone)) {
  console.error('カメラ版とスマホ版を1つずつ渡してください（同じ種類が2つあります）')
  process.exit(1)
}
let drill
if (fromMac) drill = first
else {
  if (!phone) {
    console.error(`${args[0]} は npm run drill の記録ではありません。Mac の drill の記録がないときは、区間の印のあるスマホ版の記録（/lab/ の答えつきの記録か、崩しの撮影）を渡してください`)
    process.exit(1)
  }
  // スマホの記録の時計を「Mac の時計」の代わりにする（--phone-offset は使わない）
  const m = R.sectionsFromMarks(phone.data)
  if (!m.sections.some((x) => ['normal', 'drill', 'gap'].includes(x.kind))) {
    console.error(`${phone.path} に区間の印（protocol:…）がありません。/lab/ の答えつきの記録か、崩しの撮影の記録を渡してください`)
    process.exit(1)
  }
  drill = { kind: 'treadmill-drill', fromPhone: true, phoneKind: m.kind, startedAt: m.startedAt, sections: m.sections, jumpAt: m.jumpAt, done: m.done, stoppedAt: m.stoppedAt, endedAt: m.endedAt }
}

if (drill.fromPhone) phoneOff = 0
// 区間（Mac の時計。スマホの記録の印から作ったときは、スマホの時計）。閉じていない区間（途中で止めた）は止めた時刻で閉じる
const sections = drill.sections
  .filter((s) => s.start !== null)
  .map((s) => ({ ...s, end: s.end ?? drill.stoppedAt ?? drill.endedAt ?? s.start + s.plannedSec * 1000 }))
// 通し直しの始め（Mac の時計）：ジョグの前の「速さを上げる」を言い始めた時刻
const speedup = sections.find((s) => s.kind === 'speedup')
const jogFrom = speedup ? speedup.announceAt : null
if (!['jog', 'start'].includes(replayFrom)) {
  console.error('--replay-from は jog か start です')
  process.exit(1)
}
if (level && !['beginner', 'intermediate', 'advanced'].includes(level)) {
  console.error('--level は 初心者・中級・上級（beginner・intermediate・advanced）です')
  process.exit(1)
}
// レベルの線とベルトの速さの線を、通し直す前に入れる（--set はこのあとに効く）
const setupKmh = level && cam ? R.loggedSetup(cam.data.log ?? cam.data, cam.data.session).kmh : undefined
if (level) R.applyStrictness(level, setupKmh)
if (!['logged', 'steps'].includes(running)) {
  console.error('--running は steps だけです（付けなければ、撮ったときの「走っている」のまま）')
  process.exit(1)
}


const fmt = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d))
const out = []
const p = (s = '') => out.push(s)

p(`# ${drill.fromPhone ? '答えつきの記録の採点' : 'トレッドミルの検証の採点'}（${clock(drill.startedAt)} に始めた記録）`)
p()
if (drill.fromPhone) p(`- 区間: スマホ版の記録の区間の印（protocol:…）から作った（${drill.phoneKind?.startsWith('kind:drill:lab') ? '答えつきの記録' : drill.phoneKind?.startsWith('kind:drill:') ? '崩しの撮影' : drill.phoneKind ?? '種類の印なし'}）${drill.done ? '' : '。途中で止めた記録'}。時刻はスマホの時計`)
else p(`- 区間の記録: \`${drillPath}\`${drill.done ? '' : '（途中で止めた記録）'}${drill.note ? `。メモ: ${drill.note}` : ''}`)
if (cam) p(`- カメラ版: \`${cam.path}\``)
if (phone) p(`- スマホ版: \`${phone.path}\`${R.wearNote(phone.data) ? `（${R.wearNote(phone.data)}）` : ''}`)
p(`- 崩しの区間が終わってから ${grace} 秒までに出た声は、その崩しを見つけたと数える（\`--grace\`）`)
if (level) p(`- カメラ版は ${levelOpt} の線${setupKmh !== undefined ? `・ベルトの速さ 時速${setupKmh}km` : ''}・記録の胸を開いた立ち方（b）で通し直した（\`--level\`）`)
if (sets.length) p(`- 線の上書き: ${sets.map((s) => `\`${s}\``).join('、')}`)
if (!noReplay && running === 'steps') p('- カメラ版の1コマずつの「走っている」は、歩数（ピッチ）だけで決め直した（`--running steps`。その場で走るフリの見分けを入れて撮った記録を、いまの判定で通すとき）')
if (!noReplay) p(replayFrom === 'jog' && jogFrom !== null ? `- 通し直しは、ジョグの前の「速さを上げる」（${clock(jogFrom)}）から（歩いている間の値は通さず、整える・今日の基準をジョグで作る）。記録の始めから通すときは \`--replay-from start\`` : '- 通し直しは、記録の始めから')
p()

// ---- 声の集め方 ----
// 話した言葉を項目に直す。声かけ（cue）・メトロノーム（tone）・付け方の確認（mount）は「声」。直った（recover）・ほめる（praise）は別に数える。
// カメラ版の、正しいフォームの線で言った声（lead）は、項目の前に「整」を付けて分ける（記録にある声には印がないので、通し直したものだけ）
function cuesOf(events, offMs) {
  return events
    .map((e) => ({ T: e.T - offMs, text: e.text, said: R.classify(e.text), lead: !!e.lead }))
    .filter((e) => e.said)
    .map((e) => ({ T: e.T, item: e.said.item, kind: e.said.kind, text: e.text, lead: e.lead }))
    .sort((a, b) => a.T - b.T)
}

// 1台分：記録の中身・ジャンプ・声の出どころ（そのとき／いまの線／上書き）
const devices = []
function prepare(f, kind) {
  if (!f) return
  const inv = R.inventory(f.data)
  const off = kind === 'camera' ? camOff : phoneOff
  const sources = [{ name: 'そのとき', cues: cuesOf(R.loggedEvents(f.data).events, off) }]
  const warnings = []
  const fromMs = replayFrom === 'jog' && jogFrom !== null ? jogFrom + off : undefined
  const replay = kind === 'camera' ? (d) => R.replayCamera(d, { items: itemsAll ? 'all' : 'logged', fromMs, thin, running, ...(level ? { setup: 'logged' } : {}) }) : (d) => R.replayPhone(d, { fromMs, items: itemsAll ? 'all' : 'app' })
  const canReplay = kind === 'camera' ? inv.measures > 0 : inv.frames > 0
  let faithful = null
  let now = null
  if (!noReplay && canReplay) {
    now = replay(f.data)
    warnings.push(...now.warnings)
    sources.push({ name: 'いまの線', cues: cuesOf(now.events, off), items: now.items })
    // 通し直しの確かめは、撮ったときと同じ条件（記録の始めから・撮ったときの項目・間引きも走っているかもそのまま）で通したものと比べる。
    // ジョグから通し直すと、撮ったときと基準が違うので、声が合わなくて当たり前になる
    const same = fromMs === undefined && !itemsAll && !thin && running === 'logged'
    faithful = same ? now : kind === 'camera' ? R.replayCamera(f.data, { items: 'logged' }) : R.replayPhone(f.data)
  }
  devices.push({ kind, f, inv, off, sources, warnings, faithful, now, replay: !noReplay && canReplay ? replay : null })
}
prepare(cam, 'camera')
prepare(phone, 'phone')
// 上書きは、いまの線で通したあとに入れ物を書き換えて、もう一度通す
if (sets.length && devices.some((d) => d.replay)) {
  let changed
  try {
    changed = sets.map((s) => R.setParam(s))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
  p(`線を書き換えた: ${changed.map((c) => `${c.path} ${c.before} → ${c.after}`).join('、')}`)
  p()
  for (const d of devices) {
    if (!d.replay) continue
    d.over = d.replay(d.f.data)
    d.sources.push({ name: '上書き', cues: cuesOf(d.over.events, d.off) })
  }
}

// ---- 記録の中身 ----
p('## 記録に、判定をやり直せるだけの値があるか')
p()
p('| 記録 | 1コマごとの行 | 判定に使う値のある行 | 骨格の点のある行 | 時計の対応 | 長さ | やり直し |')
p('|---|---|---|---|---|---|---|')
for (const d of devices) {
  const i = d.inv
  const what = d.kind === 'camera' ? 'カメラ版（首・上体・体全体・腰の高さ・向き、19点の x/y/確からしさ）' : 'スマホ版（生の加速度・角速度、届いたコマすべて）'
  p(`| ${what} | ${i.frames} | ${d.kind === 'camera' ? i.measures : `${i.measures}（1秒ごと）`} | ${d.kind === 'camera' ? i.points : '—'} | ${i.clock ? 'あり' : 'なし'} | ${fmt(i.spanSec / 60)}分 | ${d.replay ? 'できる' : noReplay ? 'しない（--no-replay）' : 'できない'} |`)
}
p()
for (const d of devices) for (const w of d.warnings) p(`- 注意（${d.kind === 'camera' ? 'カメラ版' : 'スマホ版'}）: ${w}`)
for (const d of devices.filter((x) => x.kind === 'camera' && x.replay)) {
  if (!d.inv.full) p('- カメラ版は、撮ったときに骨格を取ったコマ（安定して走っている間は10秒のうち3秒）だけが記録にある。線を変えて「もっと細かく見たはず」になった秒の値は足せない')
  else if (thin) p('- カメラ版は全コマ記録。--thin で、ふだんの間引き（安定して走っている間は10秒のうち3秒だけ見る）に通し直した')
  else p('- カメラ版は全コマ記録（走っている間の毎コマがある）。いまの線・上書きは毎コマで通した。ふだんの間引きでの結果は --thin で見られる')
}
p()

// ---- 時計 ----
p('## 時計（ジャンプの「はい」と、記録で大きく動き始めた時刻）')
p()
if (drill.fromPhone && drill.jumpAt) p('区間はスマホの記録の印から作ったので、「はい」の代わりに、ジャンプの言葉を言い始めた時刻（protocol:jump1:start）と比べる。言葉に約3秒かかるので、スマホ版は 3〜5 秒ほどになるのがふつう。カメラ版がスマホ版と1秒より大きくずれていたら、その差を `--camera-offset` に入れる')
if (drill.fromPhone && drill.jumpAt) p()
if (!drill.jumpAt) p('ジャンプの合図がない記録です（--no-jump か、その前に止めた）。')
else {
  p('| 記録 | 動いた時刻 − 「はい」 | 目立ち（ばらつきの何倍） |')
  p('|---|---|---|')
  for (const d of devices) {
    const j = R.findJump(d.f.data, drill.jumpAt + d.off)
    p(`| ${d.kind === 'camera' ? 'カメラ版' : 'スマホ版'} | ${j ? `${fmt((j.T - d.off - drill.jumpAt) / 1000, 2)}秒` : '見つからない'} | ${j ? fmt(j.strength) : '—'} |`)
  }
  p()
  p('「はい」を聞いてから跳ぶまで 0.3〜0.8 秒ほどかかる。それより大きくずれていて目立ちが大きい（10倍以上）なら、時計がずれている。`--camera-offset` / `--phone-offset` に（ずれ − 0.5）秒を入れて採点し直す')
}
p()

// ---- 区間ごとの採点 ----
const inSec = (cues, a, b) => cues.filter((c) => c.T >= a && c.T < b)
const voiced = (c) => c.kind === 'cue' || c.kind === 'tone' || c.kind === 'mount'
const sec = (ms) => ms / 1000
const label = (c, s) => `${c.lead ? '整' : ''}${c.item} ${fmt(sec(c.T - s.start))}秒`

function grade(cues, kind) {
  const rows = []
  const sum = { judged: 0, hit: 0, lat: [], falseNormal: [], normalSec: 0, falseSpeed: [], speedSec: 0, gapVoices: 0, gapCount: 0, gapStopped: 0, mount: 0 }
  for (const s of sections) {
    const expect = s.kind === 'drill' ? (STEPS[s.key]?.[kind] ?? []) : []
    const all = inSec(cues, s.start, s.end)
    const v = all.filter(voiced)
    const rec = all.some((c) => c.kind === 'recover')
    sum.mount += v.filter((c) => c.kind === 'mount').length
    let cell
    if (s.kind === 'drill') {
      const window = inSec(cues, s.start, s.end + grace * 1000).filter(voiced)
      if (expect.length) {
        sum.judged++
        const hit = window.find((c) => expect.includes(c.item))
        const other = v.filter((c) => !expect.includes(c.item))
        if (hit) {
          sum.hit++
          sum.lat.push(sec(hit.T - s.start))
        }
        cell = `${hit ? `○ ${label(hit, s)}${hit.T >= s.end ? '（終わってから）' : ''}` : '×'}${other.length ? `／ほか ${other.map((c) => label(c, s)).join('、')}` : ''}`
      } else cell = `（判定しない崩し）${v.length ? `声 ${v.map((c) => label(c, s)).join('、')}` : '声なし'}`
    } else if (s.kind === 'normal') {
      const runSec = sec(s.end - s.start)
      sum.normalSec += runSec
      sum.falseNormal.push(...v)
      cell = v.length ? `誤り ${v.length}：${v.map((c) => label(c, s)).join('、')}` : '誤り 0'
    } else if (s.kind === 'speed') {
      // 速さを変えて、ふつうの形で走る区間：出た声は誤り（着地は、速さの目安が大きく変わったら比べずに基準を作り直す）
      sum.speedSec += sec(s.end - s.start)
      sum.falseSpeed.push(...v)
      cell = v.length ? `誤り ${v.length}：${v.map((c) => label(c, s)).join('、')}` : '誤り 0'
    } else if (s.kind === 'gap') {
      sum.gapCount++
      sum.gapVoices += v.length
      if (!v.length) sum.gapStopped++
      cell = `${v.length ? `続いた声 ${v.map((c) => label(c, s)).join('、')}` : '声が止まった'}${rec ? '・直ったとほめた' : ''}`
    } else cell = v.length ? `声 ${v.map((c) => label(c, s)).join('、')}` : ''
    if (rec && s.kind !== 'gap') cell += '・直ったとほめた'
    rows.push({ s, expect, cell })
  }
  return { rows, sum }
}

const KIND_NAME = { prep: '立つ', walk: '歩く', stop: '止める', jump: 'ジャンプ', speedup: '速さを上げる', normal: 'ふつう', drill: '崩し', gap: '戻し', speed: '速さを変える', move: 'スマホを動かす', moved: '動かしたあと', cool: '歩く', free: '自由走' }
const L = R.PARAMS.LANDING
const pct = (x) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 1000) / 10)}%`)
const median = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return v.length ? v[v.length >> 1] : NaN
}
const mmss = (ms) => `${ms < 0 ? '−' : ''}${Math.floor(Math.abs(ms) / 60000)}:${String(Math.floor((Math.abs(ms) % 60000) / 1000)).padStart(2, '0')}`

// 走り出しの声：ジョグの最初の区間（起きた形の走り出しか、最初のふつう）の始まりから、今日の基準ができるまで（なければ6分）に、
// アプリが話した言葉。整える声に従って直せたかを見るため。「整」は正しいフォームの線で言った声（通し直したものだけ印がある）
function startVoices(d) {
  const first = sections.find((x) => x.key === 'upright' || x.key === 'normal1')
  if (!first) return
  const until = d.now?.ref ? d.now.ref.to - d.off + 60_000 : first.start + 6 * 60_000
  p(`### 走り出しの声（「${first.name}」の始まりから${d.now?.ref ? '、今日の基準ができた1分あとまで' : '6分'}。時刻は区間の始まりから）`)
  p()
  for (const src of d.sources.filter((x) => x.name !== '上書き')) {
    const evs = (src.name === 'そのとき' ? R.loggedEvents(d.f.data).events : (src.name === 'いまの線' ? d.now : d.over).events)
      .map((e) => ({ ...e, T: e.T - d.off }))
      .filter((e) => e.T >= first.start - 15_000 && e.T <= until && R.isPhrase(e.text))
    p(`- ${src.name}：${evs.length ? evs.map((e) => `${mmss(e.T - first.start)} ${e.lead ? '整 ' : ''}「${e.text}」`).join('／') : '声なし'}`)
  }
  p()
}

// 着地（カメラ版）：区間ごとの、窓の値（手前の脚のかかとの前・速さの目安・速さで補正した値）と、今日の基準からの増え。
// 窓（${L.window}秒、間引いて見ている間は${L.thinWindow}秒）が区間の値に入れ替わるよう、区間のはじめ（${L.window}秒か、区間の半分の短いほう）は除く
function landingTable(d, r, name) {
  if (!r?.secs?.length) return
  const ref = r.landRef
  p(`### 着地と前側・後ろ側の値（${name}）`)
  p()
  p(`今日の着地の基準：${ref ? `かかとの前 ${pct(ref.heel)}（手前の脚 ${ref.near}、山 ${ref.n}）・速さの目安 ${fmt(ref.speed, 2)}` : 'できなかった'}。速さの目安が ±${Math.round(L.speedGuard * 100)}% を越えて変わって作り直した回数：${r.landRebuilds ?? 0}。` +
    `値は脚の長さに対する割合。速さで補正した値は、かかとの前 −（${L.fit.a} ＋ ${L.fit.b} × 速さの目安）で、試しの線 ${pct(R.PARAMS.FORM.landing.max)}・よい例 ${pct(R.PARAMS.GOOD.landing.max)}まで。基準からの増えの線は ${pct(R.PARAMS.LIMITS.landing.cue)}`)
  p()
  p('| 区間 | 種類 | 長さ | かかとの前（中央） | 速さの目安（中央） | 速さで補正（中央・最大） | 基準からの増え（中央・最大） | 前側・後ろ側の値（中央） | 着地の声 |')
  p('|---|---|---|---|---|---|---|---|---|')
  const landCues = cuesOf(r.events, d.off).filter((c) => c.item === 'landing')
  for (const s of sections.filter((x) => ['normal', 'drill', 'gap', 'speed', 'moved', 'speedup'].includes(x.kind))) {
    const skip = Math.min(L.window, sec(s.end - s.start) / 2) * 1000
    const xs = r.secs.filter((x) => x.T - d.off >= s.start + skip && x.T - d.off < s.end)
    const ls = xs.filter((x) => x.land).map((x) => x.land)
    const dr = ls.map((x) => x.drift).filter((x) => x !== undefined)
    const said = landCues.filter((c) => c.T >= s.start && c.T < s.end + grace * 1000)
    const nm = s.kind === 'gap' ? `戻し（${STEPS[s.after]?.name ?? s.after ?? ''}のあと）` : s.name
    p(`| ${nm} | ${KIND_NAME[s.kind] ?? s.kind} | ${fmt(sec(s.end - s.start), 0)}秒 | ${pct(median(ls.map((x) => x.heel)))} | ${fmt(median(ls.map((x) => x.speed)), 2)} | ${pct(median(ls.map((x) => x.res)))}・${pct(ls.length ? Math.max(...ls.map((x) => x.res)) : NaN)} | ${dr.length ? `${pct(median(dr))}・${pct(Math.max(...dr))}` : '—'} | ${fmt(median(xs.map((x) => x.yaw)), 3)} | ${said.length ? said.map((c) => `${c.lead ? '整' : ''}${fmt(sec(c.T - s.start))}秒`).join('、') : ''} |`)
  }
  p()
  const lr = r.form?.find((x) => x.group === 'landing')
  if (lr) p(`結果の画面の着地：速さで補正 ${pct(lr.value)}（かかとの前 ${pct(lr.heel)}・速さの目安 ${fmt(lr.speed, 2)}）、試しの線の内側だった窓 ${Math.round(lr.inside * 100)}%`)
  p()
}
// 立った姿勢 a を基準にした値（カメラ版。記録だけ。params.ts の STAND_REF）：区間ごとの、1秒の値（直近 STAND_REF.window 秒の平均）の真ん中。
// 窓が区間の値に入れ替わるよう、区間のはじめ（窓の長さか、区間の半分の短いほう）は除く
function standTable(d, r, name) {
  if (!r?.secs?.some((x) => x.stand)) return
  const S = R.STAND_REF
  const a = r.standA
  p(`### 立った姿勢 a からの差と、猫背の決まった線の候補（${name}。記録だけ）`)
  p()
  p(`立った姿勢 a（いつもの楽な立ち方）：${a ? `頭の位置 ${fmt(a.headLean)}°・首 ${fmt(a.neck)}°・腰の高さ ${a.hip !== undefined ? `${fmt(a.hip, 3)}${a.hipFrom === 'rows' ? '（イベントに無いので、a を測った3秒の記録の行から出した）' : ''}` : 'なし'}` : '記録になし（a を引く値は出ない）'}。` +
    `頭 − a・首 − a は度。腰 − a は a の腰の高さからの下がり（%、下がると正。立脚中期のコマと、全部のコマ）。腰→耳は腰の中心 → 両耳の真ん中の線の傾き（度、a を引かない）。` +
    `猫背の候補は、上体 ≥ ${S.hunchTrunk}° かつ 頭の位置 ≥ ${S.hunchHead}°（どちらも a を引かない6秒平均）を越えた秒の割合。値は区間の中の1秒の値の真ん中`)
  p()
  p('| 区間 | 種類 | 長さ | 秒 | 頭 − a | 首 − a | 腰 − a（立脚中期） | 腰 − a（全部のコマ） | 腰→耳 | 上体 | 頭の位置 | 猫背の候補 |')
  p('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const s of sections.filter((x) => ['normal', 'drill', 'gap', 'speed', 'moved', 'speedup'].includes(x.kind))) {
    const skip = Math.min(S.window, sec(s.end - s.start) / 2) * 1000
    const st = R.standStats(r.secs, s.start + skip + d.off, s.end + d.off)
    const nm = s.kind === 'gap' ? `戻し（${STEPS[s.after]?.name ?? s.after ?? ''}のあと）` : s.name
    const sg = (x, k = 1) => (x === undefined || x === null || !Number.isFinite(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(k)}`)
    p(`| ${nm} | ${KIND_NAME[s.kind] ?? s.kind} | ${fmt(sec(s.end - s.start), 0)}秒 | ${st.n} | ${sg(st.headVsA)} | ${sg(st.neckVsA)} | ${sg(st.hipVsA)}% | ${sg(st.hipVsAAll)}% | ${fmt(st.hipEar)} | ${fmt(st.trunk)} | ${fmt(st.headLean)} | ${st.hunch === undefined ? '—' : `${Math.round(st.hunch * 100)}%`} |`)
  }
  p()
}
for (const d of devices) {
  const name = d.kind === 'camera' ? 'カメラ版' : 'スマホ版'
  const graded = d.sources.map((src) => ({ src, ...grade(src.cues, d.kind) }))
  p(`## 区間ごと（${name}）`)
  p()
  if (d.kind === 'camera') {
    p('出てほしい項目：head＝頭が前、trunk＝上体の前傾、body＝体全体の前傾、bodyBack・trunkBack＝体全体・上体の起きすぎ、hip＝腰が落ちた、landing＝足が体より前に着く（今日の基準からの増え。ピッチを1割落とす崩しは、仮想実験で声が出たのが半分あまり）。「整」は正しいフォームの線で言った声（走り出しに整える間と、そのあとも線を外れたとき）。今日の基準（整えたあとの形）ができるまでは、基準からの崩れは判定しない')
    const items = d.sources.find((s) => s.items)?.items
    if (items) p(`声をかける項目（${itemsAll ? '--items all：すべて' : '撮ったときのランナーのレベル'}）：${items.join('・')}。ほかの項目は、大きく崩れたとき（点数が 50 未満）だけ声が出る（この声は cue の線ではなく、full・zero で決まる点数で出る）`)
  }
  else {
    p('出てほしい項目：cadence＝ピッチ（言葉は初めの1回だけで、あとはメトロノーム）・contact＝接地の割合・bounce＝上下動・braking＝ブレーキ。アプリが声にするのはピッチだけ（接地・上下動は仮の線で測って記録するだけ、ブレーキは声にしない）')
    p(itemsAll ? '通し直し（いまの線・上書き）は --items all：接地・上下動も声にしたとして通した（声が出たはずか）' : '通し直し（いまの線・上書き）はアプリと同じくピッチだけ声にする。接地・上下動が声を出したはずかは --items all で見られる')
  }
  p()
  p(`| 区間 | 種類 | 長さ | 出てほしい | ${graded.map((g) => g.src.name).join(' | ')} |`)
  p(`|---|---|---|---|${graded.map(() => '---').join('|')}|`)
  graded[0].rows.forEach((r, i) => {
    const s = r.s
    const nm = s.kind === 'gap' ? `戻し（${STEPS[s.after]?.name ?? s.after ?? ''}のあと）` : s.name
    p(`| ${nm} | ${KIND_NAME[s.kind] ?? s.kind} | ${fmt(sec(s.end - s.start), 0)}秒 | ${r.expect.join('・') || '—'} | ${graded.map((g) => g.rows[i].cell).join(' | ')} |`)
  })
  p()
  p('| まとめ | ' + graded.map((g) => g.src.name).join(' | ') + ' |')
  p('|---|' + graded.map(() => '---').join('|') + '|')
  const row = (label, f) => p(`| ${label} | ${graded.map((g) => f(g.sum)).join(' | ')} |`)
  row('判定する崩しで見つけた', (s) => `${s.hit} / ${s.judged}`)
  row('見つけるまでの秒数（平均・最大）', (s) => (s.lat.length ? `${fmt(s.lat.reduce((a, b) => a + b, 0) / s.lat.length)}・${fmt(Math.max(...s.lat))}` : '—'))
  row('ふつうの区間の誤った声', (s) => `${s.falseNormal.length}（${fmt(s.normalSec / 60)}分。10分あたり ${fmt(s.normalSec ? (s.falseNormal.length / s.normalSec) * 600 : null)}）`)
  row('　うち正しいフォームの線（整）／今日の基準からの崩れ', (s) => `${s.falseNormal.filter((c) => c.lead).length}／${s.falseNormal.filter((c) => !c.lead).length}`)
  if (sections.some((x) => x.kind === 'speed')) row('速さを変えた区間の誤った声', (s) => `${s.falseSpeed.length}（${fmt(s.speedSec / 60)}分）${s.falseSpeed.length ? `：${s.falseSpeed.map((c) => `${c.lead ? '整' : ''}${c.item}`).join('、')}` : ''}`)
  row('戻しの区間で声が止まった', (s) => `${s.gapStopped} / ${s.gapCount}（続いた声 ${s.gapVoices}）`)
  if (d.kind === 'phone') row('付け方の確認の声（ずっと腰に付けているので、出たら誤り）', (s) => `${s.mount}`)
  p()
  // そのときの声と、いまの線で通し直した声が合っているか（コードが変わっていなければ、ほぼ同じになるはず）
  if (d.faithful) {
    const logged = d.sources[0].cues.filter(voiced)
    const re = cuesOf(d.faithful.events, d.off).filter(voiced)
    const match = logged.filter((c) => re.some((x) => x.item === c.item && Math.abs(x.T - c.T) <= 2000)).length
    const how = d.faithful === d.now ? 'いまの線で通し直しても' : '撮ったときと同じ条件（記録の始めから、撮ったときの項目で）で通し直すと'
    p(`通し直しの確かめ：そのときの声 ${logged.length} 回のうち、${how} ±2秒以内に同じ項目で出たもの ${match} 回（通し直しの声は ${re.length} 回）。大きく違うときは、撮ったあとに判定のコードが変わったか、通し直しが撮ったときと違う`)
    p()
  }
  if (d.kind === 'camera' && d.now) {
    startVoices(d)
    landingTable(d, d.now, 'いまの線')
    if (d.over) landingTable(d, d.over, '上書き')
    standTable(d, d.now, 'いまの線')
  }
  // 今日の基準（整えたあとの形）を、どの区間で作ったか（カメラ版）。歩きや崩しの区間が混ざっていると、ふつうに走っても声が出る・崩しを見逃す
  if (d.kind === 'camera') {
    const where = (T) => {
      const s = sections.find((x) => T >= x.start && T < x.end)
      return s ? (s.kind === 'gap' ? '戻し' : s.name) : '区間の間'
    }
    const span = (a, b) => [...new Set(sections.filter((x) => x.end > a && x.start <= b).map((x) => (x.kind === 'gap' ? '戻し' : x.name)))].join('・') || '区間の外'
    const rows = [['そのとき（記録の始めから通し直した値）', d.faithful], ...(d.now && d.now !== d.faithful ? [['いまの線', d.now]] : []), ...(d.over ? [['上書き', d.over]] : [])]
    if (rows.some(([, r]) => r)) {
      p('| 基準 | 走り始めた | 基準を作った間 | 首 | 上体 | 体全体 | 腰の高さ |')
      p('|---|---|---|---|---|---|---|')
      for (const [nm, r] of rows) {
        if (!r) continue
        const run = r.runStartT === null ? '—' : `${clock(r.runStartT - d.off)}（${where(r.runStartT - d.off)}）`
        const ref = r.ref
        const settled = r.settledT > 0 ? `。${clock(r.settledT - d.off)} に落ち着いてからの基準に作り直した` : ''
        p(`| ${nm} | ${run} | ${ref ? `${clock(ref.from - d.off)}〜${clock(ref.to - d.off)}（${span(ref.from - d.off, ref.to - d.off)}）${settled}` : 'できなかった'} | ${ref ? fmt(ref.neck) : '—'}° | ${ref ? fmt(ref.trunk) : '—'}° | ${ref ? fmt(ref.body) : '—'}° | ${ref && ref.hipRatio !== null ? fmt(ref.hipRatio, 3) : '—'} |`)
      }
      p()
      p('基準を作った間に「歩く」や崩しの区間が入っていたら、その基準はジョグのふつうの姿勢ではない（歩きは上体も体全体も立っているので、ふつうに走るだけで「倒れすぎ」になる）。首・上体・体全体・腰の高さは走り終わりの基準（落ち着いてからの基準に作り直したり、速さが変わって作り直したりしたあとの値）')
      p()
    }
  }
}

// 区間ごとの値（スマホ版）：腰の沈み込み・接地の割合・上下の加速度の山・見分けの値・有効接地時間・上下動・ブレーキ・ピッチ（labValues.ts）
if (phone) {
  const settle = settleOpt === undefined ? R.LAB_SETTLE : Number(settleOpt)
  const phoneSections = sections.map((x) => ({ ...x, start: x.start + phoneOff, end: x.end + phoneOff }))
  p(R.labReport(phone.data, phoneSections, { settle }))
  // 自由走の試しの声（free.ts）：答えつきの区間で線を作り、自由走（なければ最後の崩しのあとの長いふつう）で声が出たはずかを数える。
  // Mac の drill の記録（トレッドミル）なら、GPS の速さは使わず、古い区間の名前（腰を落とす sit）を「腰を落とす（中）」として読む
  p(R.freeReport(R.freeReplay(phone.data, phoneSections, { treadmill: fromMac, alias: { sit: 'sitmid' } })))
}

const md = out.join('\n')
console.log(md)
if (outFile) {
  writeFileSync(outFile, md + '\n')
  console.log(`\n→ ${outFile}`)
}
