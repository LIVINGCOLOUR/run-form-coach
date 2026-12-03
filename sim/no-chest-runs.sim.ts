// 胸のセンサーなしでいけるか：本人の記録で確かめる（計画は sim/plan-no-chest.md。線は結果を見る前に決めた）
//   答えつきの記録（Mac の声で区間を指示した走り）を、アプリの道そのまま（ble.ts の受け口 → session.ts の SensorSession）に流し直す。
//   「胸あり」は記録にある場所を全部つなぎ、「胸なし」は胸の枠をつながず、胸の値を流さない。ほかは同じ。
//   ① 区間ごとに、知らせ（胸・頭の振動）が出たか  ② 区間の値（直前のふつうからの向きの変わり）が、ふつうの揺れを越えるか（頭・腰のスマホ・頭 − 腰。手首・接地は試し）
//   ③ わざとでない猫背（カメラが「背中が丸まっています」と言った場面）での頭の動き  ④ 頭だけの2つの立ち方・走っているかの見分け・体を曲げた・腰落ち（記録だけ）
//   ⑤ この結果を受けて入れた「足首の歩が止まったら頭を止める」決まり（src/modes/sensor/params.ts の NO_CHEST）の、入れる前と入れたあと
//     （④ までは決まりを外して流し、最後の節で入れて流し直す。胸ありの知らせが変わらないことも、ここで見る）
// 「試し」と書いた値（手首・頭の揺れの強さ）と「あとから足した見方」は、結果を見てから足したもので、線には使っていない（sim/plan-no-chest.md の 7.）
// 答え（どの時刻に何を崩したか）は Mac の声の指示だけ。胸のセンサーの値から作った答えは使わない
// 記録の値は、頭・胸・手首が 25Hz（4件の平均）、足首が 50Hz。25Hz の値は同じ値を4回くり返して、アプリが見る 100Hz の形にする
//   （ならした向きは scripts/replay-sensor.mjs の直し方と同じになる。走っているかの見分けだけは、揺れが小さく出る）
// 限り：本人1人・トレッドミル・時速 7.5〜9km・頭は額のヘッドバンド・わざとの崩し（16〜60秒）。震えを感じて直してはいない（記録のまま）
// 動かし方：RFC_RUNS_DIR=<記録の置き場所（既定 ~/Developer/research-data/runs）> npx vitest run --config sim/vitest.config.ts sim/no-chest-runs.sim.ts
//   Mac のテストの記録は RFC_MAC_DIR（既定 hardware/sensor/records。リポジトリには入れていない）。結果は sim/result-no-chest-runs.md（記録そのものは書かない。回数と角度だけ）
import { it as itAll } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunLog } from '../src/core/types'
import { HEAD, HUNCH_BY_LEVEL, NO_CHEST } from '../src/modes/sensor/params'
import { DIR, MAC_DIR, angle, fin, quant, med, f1, pc, auc, readLog, drillSections, eventTimes, loadSensorRun, loadCameraRun, csvSections, loadMacRecord, TICK, replay, meanDir, accStd, REF, SEG, LEAD, winOf, runSpans, normalSpans, nullWins, valsOf, ctxOf, gateCheck } from './no-chest-lib'
import type { V3, Kind, Section, Call, Run, Replayed, Win, Vals } from './no-chest-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-no-chest-runs.md'

// ---- まとめて書き出す ----

const A2 = 'rfc-20261103-1508_log-1793686084534.json'
const need = [A2, 'rfc-20261106-1227_log-1793935643489.json', 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json', 'rfc-sensor-20261109-2046_sensor-log-1794224760667.json']
const it = itAll.skipIf(!need.every((f) => existsSync(join(DIR, f))))

it('胸のセンサーなしでいけるか（本人の記録）', async () => {
  const md: string[] = []
  const p = (s = '') => md.push(s)
  // 足首の歩で頭を止める決まり（params.ts の NO_CHEST）は、この確かめの結果を受けて入れた。
  // 確かめそのもの（下の「線に当てる」まで）は、決まりを外して流す。入れたあとの流し直しは、最後の節
  const stepStop = NO_CHEST.stepStop
  NO_CHEST.stepStop = Infinity

  // 記録
  const runs: Run[] = []
  if (existsSync(join(MAC_DIR, '20261102-163112', 'imu.csv'))) runs.push(loadMacRecord('A1', '11-02 16:31 Mac のテスト（100Hz）', '20261102-163112'))
  runs.push(loadCameraRun('A2', '11-03 15:08 カメラ版', A2, (log, _n, end) => csvSections(log, end), 'advanced'))
  runs.push(
    loadCameraRun('A3', '11-06 12:27 カメラ版（全コマ・2つの立ち方）', 'rfc-20261106-1227_log-1793935643489.json', (log, nodes, end, notes) => drillSections('drill-20261106-1228.json', log, nodes, end, notes).sections, 'advanced'),
  )
  runs.push(loadSensorRun('A4', '11-06 19:37 センサーラン', 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json', 'drill-20261106-1938.json'))
  const a5 = loadSensorRun('A5', '11-07 17:58 センサーラン', 'rfc-sensor-20261107-1758_sensor-log-1794041927618.json', 'drill-20261107-1800.json')
  // 胸のセンサーが 543秒ごろから外れ始めた（胸ありの流し直しで、胸の傾きが 23° → 50° → 160° と増え続ける。区間の記録の注「18:04:49 に胸のセンサーが落ちて止めた」）
  a5.validUntil = 540
  a5.notes.push('胸のセンサーが 543秒ごろから外れ始めたので、ふつうの区間として数えるのは 540秒まで')
  runs.push(a5)
  // A6 の区間の記録にはジャンプがない。同じ晩・同じスマホの A5 の時計のずれを使う
  const a6 = loadSensorRun('A6', '11-07 18:07 センサーラン', 'rfc-sensor-20261107-1807_sensor-log-1794042438750.json', 'drill-20261107-1809.json', { offMs: a5.offMs })
  // 胸のセンサーが 400秒ごろからまた外れた（胸の傾きが 33° → 37° → 120°）
  a6.validUntil = 396
  a6.notes.push('胸のセンサーが 400秒ごろから外れたので、ふつうの区間として数えるのは 396秒まで')
  runs.push(a6)
  runs.push(
    loadSensorRun('A7', '11-09 20:46 腰スマホ＋センサー（立ち方は1つ。胸と左手首の付け違えを直して流す）', 'rfc-sensor-20261109-2046_sensor-log-1794224760667.json', 'drill-20261109-2046.json', {
      swap: { 胸: '左手首', 左手首: '胸' },
      phone: 'rfc-phone-20261109-2046_phone-log-1794224760667.json',
    }),
  )
  // ふつうだけの記録（区間なし）
  const N1 = 'rfc-20261104-2005_log-1793790318421.json'
  const normals: Run[] = []
  for (const [id, label, file] of [
    ['N1', '11-04 20:05 カメラ版（ふつうの走り 54分。物を拾った3回。センサーの値は約35分まで）', N1],
    ['N2', '11-05 19:07 カメラ版（ふつうの走り 30分。わざとの大また約15秒と、胸のバンドが回った2回を含む）', 'rfc-20261105-1907_log-1793873270939.json'],
  ] as const) if (existsSync(join(DIR, file))) normals.push(loadCameraRun(id, label, file, () => [], 'advanced'))
  const n3file = 'rfc-sensor-20261111-1741_sensor-log-1794386473159.json'
  if (existsSync(join(DIR, n3file))) normals.push(loadSensorRun('N3', '11-11 17:41 センサーラン（答えなし。頭の値は約10分まで）', n3file, null))
  const all = [...runs, ...normals]

  // 流し直し。same：胸なしで、胸ありと同じ回の測りで2つの立ち方を決めたもの（あとから足した見方。胸ありと決まった回が違う記録だけ）
  const rep = new Map<string, { on: Replayed; off: Replayed; same: Replayed | null }>()
  for (const r of all) {
    const on = await replay(r, true)
    const off = await replay(r, false)
    let same: Replayed | null = null
    if (on.calAt !== null && off.calAt !== on.calAt) {
      const upto = r.calls.slice(0, on.calAt + 1)
      const last = (d: Call['do']) => upto.filter((c) => c.do === d).pop()!
      same = await replay(r, false, [last('a'), last('b'), last('cal')])
    }
    rep.set(r.id, { on, off, same })
  }
  const chestMargin = (r: Run, e: Replayed) => e.log?.pose?.margin ?? HUNCH_BY_LEVEL[r.level ?? 'intermediate'].margin
  const headMargin = (e: Replayed) => (e.log?.head?.pose?.mode === 'pose' ? (e.log.head.pose.margin ?? HEAD.margin) : HEAD.margin)

  p('# 胸のセンサーなしでいけるか：本人の記録（sim/no-chest-runs.sim.ts が書き出す。手で直さない）')
  p()
  p('計画と線は `sim/plan-no-chest.md`（結果を見る前に決めた）。答えは Mac の声の指示だけ（胸のセンサーの値から作った答えは使っていない）。')
  p('流し直しは、記録の値を `ble.ts` の受け口に流して `session.ts` の `SensorSession` を動かしたもの。「胸あり」は記録の場所を全部、「胸なし」は胸の枠をつながず胸の値を流さない。')
  p('本人1人・トレッドミル・時速 7.5〜9km・頭は額のヘッドバンド・わざとの崩し。震えを感じて直してはいない（記録のまま）。')
  p('「線に当てる」までの「胸なし」は、足首の歩で頭を止める決まり（`params.ts` の `NO_CHEST`。この確かめの結果を受けて入れた）を外して流したもの。入れたあとの流し直しは最後の節。')
  p()

  // ---- 記録の一覧・流し直しの確かめ ----
  p('## 記録と、流し直しの確かめ')
  p()
  p('| 名前 | 記録 | 場所 | 2つの立ち方（胸あり） | 2つの立ち方（胸なし） | 胸ありの知らせ 胸 / 頭 | 走ったときの知らせ 胸 / 頭 | 胸なしの知らせ 頭 |')
  p('|---|---|---|---|---|---|---|---|')
  for (const r of all) {
    const x = rep.get(r.id)!
    p(`| ${r.id} | ${r.label} | ${Object.keys(r.nodes).join('・')}${r.waistDir.length ? '・腰のスマホ' : ''} | ${x.on.modes} | ${x.off.modes} | ${x.on.chest.length} / ${x.on.head.length} | ${r.recorded.chest.length} / ${r.recorded.head.length} | ${x.off.head.length} |`)
  }
  p()
  for (const r of all) if (r.notes.length) p(`- ${r.id}：${r.notes.join('。')}`)
  p()
  p('流し直しの確かめ（2つの別の材料と合うか）：')
  p('- 前に文書に書いた胸の知らせの回数（`docs/sensor-mode.md`。胸の `LeanDetector` だけを流したもの）は A3 上級 8回、A4・A5・A6 中級 10・7・6回。上の「胸ありの知らせ」の胸と比べる')
  p('- 「走ったときの知らせ」は、その日のコードでアプリが出したもの。今と同じ世代のコードで走った A6・N3 は、胸ありの流し直しと比べられる（A3・A4 は線や基準の決まりが今と違う。A7 は走ったとき胸の枠に左手首のセンサーが入っていた）')
  p()

  // ---- 区間ごとの知らせ ----
  const DRILLS: Kind[] = ['hunch', 'head', 'open', 'sit', 'bouncy', 'over']
  const NAME: Record<Kind, string> = { hunch: '猫背', head: '頭を前に', open: '胸を開く', sit: '腰を落とす', bouncy: '弾む', over: '足を前に', lean: '体ごと前に', down: '下を向く', normal: 'ふつう', gap: '戻し', other: 'ほか' }
  const inSec = (ts: number[], s: Section, tail = 3) => ts.filter((t) => t >= s.start && t <= s.end + tail)
  const secMed = (e: Replayed, s: Section, f: (q: Replayed['sec'][number]) => number | null) => med(e.sec.filter((q) => fin(q.t) && q.t >= s.start + 3 && q.t <= s.end).map(f).filter(fin))
  const rise = (a: string, b: string) => (q: Replayed['sec'][number]) => (fin(q[a]) && fin(q[b]) ? (q[a] as number) - (q[b] as number) : null)
  type Row = { run: Run; s: Section; n: number; onC: number; onH: number; offH: number; sameH: number | null; offShadow: number; chestUp: number; headUpOn: number; headUpOff: number; flags: string[] }
  const rows: Row[] = []
  for (const r of runs) {
    const x = rep.get(r.id)!
    const count: Partial<Record<Kind, number>> = {}
    for (const s of r.sections) {
      if (!DRILLS.includes(s.kind)) continue
      const n = (count[s.kind] = (count[s.kind] ?? 0) + 1)
      const chestUp = secMed(x.on, s, rise('chest', 'chestRef'))
      const flags: string[] = []
      if (x.on.learned.chest !== null && s.start < x.on.learned.chest) flags.push('胸：走る前傾を覚える前')
      if (x.off.learned.head !== null && s.start < x.off.learned.head && headMargin(x.off) === HEAD.margin) flags.push('頭：走る前傾を覚える前')
      if (fin(chestUp) && Math.abs(chestUp) >= 45) flags.push('胸のセンサーが外れている')
      rows.push({ run: r, s, n, onC: inSec(x.on.chest, s).length, onH: inSec(x.on.head, s).length, offH: inSec(x.off.head, s).length, sameH: x.same ? inSec(x.same.head, s).length : null, offShadow: inSec(x.off.shadows, s).length, chestUp, headUpOn: secMed(x.on, s, rise('head', 'headRef')), headUpOff: secMed(x.off, s, rise('head', 'headRef')), flags })
    }
  }
  p('## 区間ごとの知らせ（始まり〜終わり + 3秒）')
  p()
  p('「基準から」は、区間の中（始まり + 3秒〜）の1秒ごとの「傾き − 基準」の真ん中。かっこは線の幅（これを3秒続けて越えると知らせる）。')
  p()
  p('| 記録 | 区間 | 長さ 秒 | 胸あり：胸 | 胸あり：頭 | 胸なし：頭 | 胸なし：頭の b からの見張り（記録だけ） | 胸あり：胸の基準から（線） | 頭の基準から（線）胸あり / 胸なし | 注 |')
  p('|---|---|---|---|---|---|---|---|---|---|')
  for (const x of rows) {
    const e = rep.get(x.run.id)!
    p(`| ${x.run.id} | ${NAME[x.s.kind]} ${x.n} | ${f1(x.s.end - x.s.start, 0)} | ${x.onC} | ${x.onH} | ${x.offH}${x.sameH !== null ? `（同じ回なら ${x.sameH}）` : ''} | ${x.offShadow} | ${f1(x.chestUp)}（${f1(chestMargin(x.run, e.on))}） | ${f1(x.headUpOn)}（${f1(headMargin(e.on))}） / ${f1(x.headUpOff)}（${f1(headMargin(e.off))}） | ${x.flags.join('・')} |`)
  }
  p()
  p('「同じ回なら」：胸なしでは2つの立ち方が胸ありと違う回の測りで決まった記録（A4）を、胸ありと同じ回の測りで決め直して流したもの（あとから足した見方。線には使わない）。')
  p()
  p('読むときの注（流し直しの中身から）：')
  const rowOfSec = (id: string, kind: Kind, n: number) => rows.find((x) => x.run.id === id && x.s.kind === kind && x.n === n)
  const evNum = (e: Replayed, re: RegExp) => {
    const m = e.events.map((x) => re.exec(x[1])).find(Boolean)
    return m ? Number(m[1]) : NaN
  }
  {
    const x = rep.get('A4')
    const r1 = rowOfSec('A4', 'hunch', 1)
    const r2 = rowOfSec('A4', 'hunch', 2)
    if (x && r1 && r2)
      p(`- A4：胸なしでは、2つの立ち方が ${x.off.modes} で決まった（胸ありは ${x.on.modes}）。胸なしで決まった回は、胸ありでは胸の差が小さくて「測り直し」になった回で、スマホをポーチに入れている間に a を測っていた（2026-11-06 の作り。いまは始めて10秒待つ。\`docs/sensor-mode.md\`）。頭の線の幅が ${f1(headMargin(x.off))}° になり、猫背の区間の頭（基準 +${f1(r1.headUpOff)}°・+${f1(r2.headUpOff)}°）は届かない。胸ありと同じ回で決めれば線の幅は ${f1(headMargin(x.on))}° で、2区間とも知らせる`)
  }
  {
    const r = rowOfSec('A5', 'hunch', 1)
    if (r) p(`- A5：猫背の区間では、胸のセンサーが外れていた（胸の基準から ${f1(r.chestUp)}°。区間の記録の注にも「18:04:49 に胸のセンサーが落ちて止めた」とある）。胸ありは「体を曲げた」扱いになり、胸も頭も知らせない`)
  }
  {
    const run = runs.find((q) => q.id === 'A6')
    const x = rep.get('A6')
    const r = rowOfSec('A6', 'hunch', 1)
    if (run && x && r) {
      const start = runSpans(run).find(([a2, b2]) => b2 - a2 > 10)?.[0] ?? NaN
      p(`- A6：猫背の区間は走り出して ${f1(r.s.start - start, 0)}〜${f1(r.s.end - start, 0)}秒で、走る前傾を覚える前（覚えたのは走り出して ${f1((x.on.learned.chest ?? NaN) - start, 0)}秒。胸も、今までの見方の頭も、覚えるまで知らせない）。覚える間に猫背の区間が入っている。そのあと胸のセンサーが外れた（胸を開く2回目の胸の知らせは、外れたため）`)
    }
  }
  {
    const run = runs.find((q) => q.id === 'A7')
    const x = rep.get('A7')
    const r1 = rowOfSec('A7', 'head', 1)
    const r2 = rowOfSec('A7', 'head', 2)
    if (run && x && r1 && r2)
      p(`- A7：腰スマホの形（声の案内なし）で、立った姿勢を、始めて ${f1(run.calls[0].t - run.t0, 0)}秒（スマホを持っている間）に黙って覚えた。頭の走る前傾が ${f1(evNum(x.off, /^sensor:headLean ([\d.-]+)/))}° になり、「頭を前に」で頭の傾きは基準より下がる向き（${f1(r1.headUpOff)}°・${f1(r2.headUpOff)}°）に出た。胸ありも胸なしも、どの区間も知らせない（走ったときのアプリも、頭の知らせは 0回）`)
  }
  p()
  p('まとめ（見つけた＝区間に1回でも知らせ）：')
  p()
  p('| 区間 | 数 | 胸あり（胸か頭） | 胸あり：胸 | 胸あり：頭 | 胸なし：頭 | 胸ありで見つけたうち、胸なしでも | 胸なし（同じ回なら）：頭 |')
  p('|---|---|---|---|---|---|---|---|')
  const sum: Partial<Record<Kind, { n: number; on: number; onC: number; onH: number; off: number; both: number; same: number }>> = {}
  for (const k of DRILLS) {
    const xs = rows.filter((x) => x.s.kind === k)
    if (!xs.length) continue
    const on = xs.filter((x) => x.onC + x.onH > 0)
    sum[k] = { n: xs.length, on: on.length, onC: xs.filter((x) => x.onC > 0).length, onH: xs.filter((x) => x.onH > 0).length, off: xs.filter((x) => x.offH > 0).length, both: on.filter((x) => x.offH > 0).length, same: xs.filter((x) => (x.sameH ?? x.offH) > 0).length }
    const v = sum[k]!
    p(`| ${NAME[k]} | ${v.n} | ${pc(v.on, v.n)} | ${pc(v.onC, v.n)} | ${pc(v.onH, v.n)} | ${pc(v.off, v.n)} | ${pc(v.both, v.on)} | ${pc(v.same, v.n)} |`)
  }
  p()

  // ---- ふつうの区間の知らせ（10分あたり）----
  p('## ふつうの区間の知らせ（10分あたり。ふつう＝走り出して60秒より後、戻し＝始まり +15秒より後）')
  p()
  p('| 記録 | ふつうの分 | 胸あり：胸 | 胸あり：頭 | 胸あり：合わせて | 胸なし：頭 | 差（胸なし − 胸あり） |')
  p('|---|---|---|---|---|---|---|')
  let tot = { min: 0, onC: 0, onH: 0, off: 0 }
  const rate = (n: number, min: number) => (min > 0 ? (n / min) * 10 : NaN)
  for (const r of all) {
    const x = rep.get(r.id)!
    const spans = normalSpans(r)
    // 値のあった間だけ数える（頭の値が途中までの記録がある）
    const headEnd = r.nodes['頭']?.length ? r.nodes['頭'][r.nodes['頭'].length - 1].tt : r.t0
    const sp = spans.map(([a, b]) => [a, Math.min(b, headEnd)] as [number, number]).filter(([a, b]) => b > a)
    const min = sp.reduce((s, [a, b]) => s + (b - a), 0) / 60
    const cnt = (ts: number[]) => ts.filter((t) => sp.some(([a, b]) => t >= a && t <= b)).length
    const [onC, onH, off] = [cnt(x.on.chest), cnt(x.on.head), cnt(x.off.head)]
    tot = { min: tot.min + min, onC: tot.onC + onC, onH: tot.onH + onH, off: tot.off + off }
    p(`| ${r.id} | ${f1(min)} | ${onC}（${f1(rate(onC, min))}） | ${onH}（${f1(rate(onH, min))}） | ${f1(rate(onC + onH, min))} | ${off}（${f1(rate(off, min))}） | ${f1(rate(off, min) - rate(onC + onH, min))} |`)
  }
  p(`| 合わせて | ${f1(tot.min)} | ${tot.onC}（${f1(rate(tot.onC, tot.min))}） | ${tot.onH}（${f1(rate(tot.onH, tot.min))}） | ${f1(rate(tot.onC + tot.onH, tot.min))} | ${tot.off}（${f1(rate(tot.off, tot.min))}） | ${f1(rate(tot.off, tot.min) - rate(tot.onC + tot.onH, tot.min))} |`)
  p()
  p('- A5・A6 は、胸のセンサーが外れ始める前までを数えた（上の記録の注）。N2 の胸の知らせには、胸のバンドが回った2回の間の知らせが入っている（`docs/sensor-mode.md`）')
  p('- 2つの立ち方で見る頭（A3・A4・A5・N3）は、いつもの前に出た頭にも知らせる作り（`docs/sensor-mode.md` の「頭：最初から前に出たまま走り出す」）なので、ふつうの区間の頭の知らせは外れとは限らない')
  // 足首の項目（接地が長い・左右差・大また）は胸を使わない。流し直しでも同じか（知らせの時刻）
  {
    const ct = (e: Replayed) => e.events.filter((x) => /^sensor:contact /.test(x[1])).map((x) => `${x[0].toFixed(1)} ${x[1].split(' ')[1]}`)
    let n = 0
    let diff = 0
    for (const r of all) {
      const a = ct(rep.get(r.id)!.on)
      const b = ct(rep.get(r.id)!.off)
      n += a.length
      if (a.join('|') !== b.join('|')) diff++
    }
    p(`- 足首の項目（接地が長い・左右差・大また。胸は使わない）の知らせは、胸あり ${n} 回で、胸なしと${diff ? `違う記録が ${diff} 本` : 'どの記録も同じ時刻・同じ項目'}`)
  }
  p()

  // ---- 区間の値と、ふつうの揺れ ----
  const KEYS: (keyof Vals)[] = ['head', 'headF', 'waist', 'waistZ', 'headWaist', 'chest', 'wrist', 'wristGyro', 'headShake']
  const RATIO = new Set<keyof Vals>(['wristGyro', 'headShake']) // 比で見る値（1 からの離れ方を、対数の絶対値で比べる）
  const KNAME: Record<keyof Vals, string> = { head: '頭の向きの変わり °', headF: '頭の b→a の増え °', waist: '腰の向きの変わり °', waistZ: '腰の前後の成分 °', headWaist: '頭 − 腰 °', chest: '（比べる相手）胸の向きの変わり °', wrist: '（試し）手首の向きの変わり °', wristGyro: '（試し）手首の振りの比', headShake: '（試し）頭の揺れの強さの比' }
  const empty = (): Record<keyof Vals, number[]> => ({ head: [], headF: [], waist: [], waistZ: [], headWaist: [], chest: [], wrist: [], wristGyro: [], headShake: [] })
  // nulls：計画どおり、ふつうだけの記録（N1〜N3）も入れたもの。nullsA：答えつきの記録（A1〜A7）のふつうの区間だけ（比べるために出す）
  const nulls = empty()
  const nullsA = empty()
  const mag = (k: keyof Vals, v: number) => (RATIO.has(k) ? Math.abs(Math.log(v)) : Math.abs(v))
  const ctx = new Map<string, ReturnType<typeof ctxOf>>()
  for (const r of all) {
    const c = ctxOf(r, rep.get(r.id)!.on.log)
    ctx.set(r.id, c)
    for (const w of nullWins(r)) {
      const v = valsOf(r, w, c)
      for (const k of KEYS) if (fin(v[k])) {
        nulls[k].push(mag(k, v[k]))
        if (runs.includes(r)) nullsA[k].push(mag(k, v[k]))
      }
    }
  }
  const top = Object.fromEntries(KEYS.map((k) => [k, quant(nulls[k], 0.95)])) as Record<keyof Vals, number>
  const topA = Object.fromEntries(KEYS.map((k) => [k, quant(nullsA[k], 0.95)])) as Record<keyof Vals, number>
  const over = (k: keyof Vals, v: number) => fin(v) && mag(k, v) > top[k]
  const overA = (k: keyof Vals, v: number) => fin(v) && mag(k, v) > topA[k]
  p('## 区間の値（直前のふつうからの変わり）と、ふつうの揺れ')
  p()
  p('切り方：相手＝案内の 20秒前〜1秒前、区間＝始まり +3秒〜+15秒。ふつうの揺れ＝ふつうの区間に5秒おきに置いた作りものの区間の、同じ値の 95% の分位（絶対値）。')
  p('ふつうの揺れは2通り出す：計画どおり、ふつうだけの記録（N1〜N3。30分ずつの走りで、物を拾う・胸のバンドが回る・見回すなども入る）も入れたものと、答えつきの記録（A1〜A7）のふつうの区間だけのもの。')
  p()
  p(`| 値 | ふつうの揺れの上の端（計画どおり） | 作りものの区間の数 | 真ん中 | 上の端（答えつきの記録だけ） | 数 |`)
  p('|---|---|---|---|---|---|')
  const tv = (k: keyof Vals, x: number) => (RATIO.has(k) ? `×${f1(Math.exp(x), 2)}` : f1(x))
  for (const k of KEYS) p(`| ${KNAME[k]} | ${tv(k, top[k])} | ${nulls[k].length} | ${tv(k, med(nulls[k]))} | ${tv(k, topA[k])} | ${nullsA[k].length} |`)
  p()
  p('- 頭の b→a の増え：2つの立ち方の記録がある走りだけ（b → a の向きに沿った符号つき。＋が前・下）')
  p('- 腰の前後の成分：スマホの画面に直角な向きの重力の成分の変わり（スマホがお腹に平らに当たっているとして【仮】）。符号は 立つ → 走り出し の変わりを正にそろえ、2° より小さい記録は決めない。この決め方では、どの記録も符号が決まらなかった')
  p('- 頭 − 腰：この表では出していない。走りの揺れから前後の軸を決めて出したものは `sim/result-no-chest-headwaist.md`（腰の生の値がある A7 だけ）')
  p('- **直したこと（2026-12-03）**：1回目に書き出したとき、A7 の腰の値だけ、加速度を1件ずつ長さ1にしてから平均していた（空中の件の向きが同じ重さで入り、弾み方が変わるだけで向きが動いて見える）。猫背で 8.3°・4.8°、腰の前後の成分で −7.6°・−4.7° と出ていたのは、そのため。加速度をそのまま足してから向きを出すと、A7 の崩しの区間の腰の向きの変わりは 0.2〜2.2°（`sim/no-chest-lib.ts` の `loadSensorRun`）')
  p()
  p(`| 記録 | 区間 | ${KEYS.map((k) => KNAME[k]).join(' | ')} |`)
  p(`|---|---|${KEYS.map(() => '---').join('|')}|`)
  const segVals: { run: Run; s: Section; n: number; v: Vals }[] = []
  for (const x of rows) {
    const v = valsOf(x.run, winOf(x.s), ctx.get(x.run.id)!)
    segVals.push({ run: x.run, s: x.s, n: x.n, v })
    p(`| ${x.run.id} | ${NAME[x.s.kind]} ${x.n} | ${KEYS.map((k) => `${RATIO.has(k) ? (fin(v[k]) ? `×${f1(v[k], 2)}` : '—') : f1(v[k])}${over(k, v[k]) ? ' ★' : overA(k, v[k]) ? ' ☆' : ''}`).join(' | ')} |`)
  }
  p()
  p('★＝ふつうの揺れの上の端（計画どおり）を越えた。☆＝答えつきの記録だけで作った上の端は越えた。')
  p()
  p('ふつうの揺れを越えた区間の数（計画どおりの上の端。かっこは、答えつきの記録だけで作った上の端）：')
  p()
  p(`| 区間 | ${KEYS.map((k) => KNAME[k]).join(' | ')} |`)
  p(`|---|${KEYS.map(() => '---').join('|')}|`)
  const overN: Partial<Record<Kind, Partial<Record<keyof Vals, [number, number]>>>> = {}
  for (const kind of DRILLS) {
    const xs = segVals.filter((x) => x.s.kind === kind)
    if (!xs.length) continue
    overN[kind] = {}
    p(`| ${NAME[kind]} | ${KEYS.map((k) => {
      const have = xs.filter((x) => fin(x.v[k]))
      const n = have.filter((x) => over(k, x.v[k])).length
      overN[kind]![k] = [n, have.length]
      return `${pc(n, have.length)}${have.length ? `（${have.filter((x) => overA(k, x.v[k])).length}）` : ''}`
    }).join(' | ')} |`)
  }
  p()
  p('猫背と「頭を前に」が分かれるか（AUC。猫背のほうが大きい割合。0.5 は分からない。小さい向きに分かれるなら 0 に近い）：')
  p()
  p('| 値 | 猫背の区間 | 頭を前にの区間 | AUC |')
  p('|---|---|---|---|')
  const aucOf = (k: keyof Vals) => auc(segVals.filter((x) => x.s.kind === 'hunch').map((x) => x.v[k]), segVals.filter((x) => x.s.kind === 'head').map((x) => x.v[k]))
  for (const k of ['head', 'headF', 'waist', 'waistZ', 'headWaist', 'wrist', 'headShake', 'chest'] as (keyof Vals)[]) {
    const a = segVals.filter((x) => x.s.kind === 'hunch').map((x) => x.v[k]).filter(fin)
    const b = segVals.filter((x) => x.s.kind === 'head').map((x) => x.v[k]).filter(fin)
    p(`| ${KNAME[k]} | ${a.length}（真ん中 ${f1(med(a))}、${f1(quant(a, 0))}〜${f1(quant(a, 1))}） | ${b.length}（真ん中 ${f1(med(b))}、${f1(quant(b, 0))}〜${f1(quant(b, 1))}） | ${f1(aucOf(k), 2)} |`)
  }
  p()

  // ---- 腰のスマホだけの記録（10-19。センサーなし）----
  const W1 = 'rfc-phone-20261019-1525_phone-log-1792391117821.json'
  if (existsSync(join(DIR, W1)) && existsSync(join(DIR, 'drill-20261019-1514.json'))) {
    const ph = (JSON.parse(readFileSync(join(DIR, W1), 'utf8')) as { log: RunLog & { columns: string[]; rows: number[][] } }).log
    const ci = (n: string) => ph.columns.indexOf(n)
    const [it_, ix, iy, iz] = ['t', 'ax', 'ay', 'az'].map(ci)
    const xs = ph.rows.filter((r) => [r[it_], r[ix], r[iy], r[iz]].every(fin)).map((r) => ({ tt: r[it_], a: [r[ix], r[iy], r[iz]] as V3 }))
    const notes: string[] = []
    const secs = drillSections('drill-20261019-1514.json', ph, {}, xs[xs.length - 1].tt, notes, 0).sections.filter((q) => q.announce + REF[0] >= xs[0].tt)
    const val = (w: Win) => {
      const r = meanDir(xs, w.ref[0], w.ref[1])
      const g = meanDir(xs, w.seg[0], w.seg[1])
      return r && g ? angle(r, g) : NaN
    }
    const nul: number[] = []
    for (const q of secs) if (q.kind === 'normal') for (let tau = q.start + 60 - REF[0]; tau + LEAD + SEG[1] <= q.end; tau += 5) nul.push(val({ ref: [tau + REF[0], tau + REF[1]], seg: [tau + LEAD + SEG[0], tau + LEAD + SEG[1]] }))
    const topW = quant(nul, 0.95)
    p('## 腰のスマホだけの記録（10-19 のトレッドミル。腰の Huawei。センサーなし）')
    p()
    p(`同じ切り方の、腰のスマホの向きの変わり（度）。ふつうの揺れの上の端 ${f1(topW)}°（この記録の最後のふつうの区間に置いた作りものの区間 ${nul.length}。真ん中 ${f1(med(nul))}°）。${notes.join('。')}。付けた場所（腰の前か後ろか）は記録にない。値は 0.1 m/s² きざみ（Android の Chrome）。`)
    p()
    // 向きが落ち着いていたか：最後のふつうの区間の向きから、その区間の向きがどれだけ離れているか
    const last = secs.filter((q) => q.kind === 'normal').pop()
    const home = last ? meanDir(xs, last.start + 60, last.end) : null
    const away = (q: Section) => {
      const g = meanDir(xs, q.start + 3, q.end)
      return home && g ? angle(home, g) : NaN
    }
    p('| 区間 | 始まり 秒（記録の時計） | 腰の向きの変わり °（直前の20秒から） | 最後のふつうの区間の向きから ° |')
    p('|---|---|---|---|')
    const gapAway: number[] = []
    const awayOf: Partial<Record<Kind, number>> = {}
    for (const q of secs) {
      if (q.kind === 'normal') continue
      const v = val(winOf(q))
      if (q.kind === 'gap') gapAway.push(away(q))
      else awayOf[q.kind] = away(q)
      p(`| ${q.kind === 'other' ? q.name : NAME[q.kind]} | ${f1(q.start, 0)} | ${f1(v)}${v > topW ? ' ★' : ''} | ${f1(away(q))} |`)
    }
    p()
    p(`**この記録では、腰のスマホの向きで崩れを見分けられない。** ふつうに戻して走っているはずの「戻し」の区間の向きも、最後のふつうの区間の向きから ${f1(quant(gapAway, 0))}〜${f1(quant(gapAway, 1))}° 離れている。猫背（${f1(awayOf.hunch)}°）・体ごと前に（${f1(awayOf.lean)}°）・腰を落とす（${f1(awayOf.sit)}°）の区間の向きは、その幅の内。「直前の20秒から」の値が大きいのは、直前の戻しの区間がずれていた分を含むためで、ふつうの揺れの上の端（最後の長いふつうの区間で作った）は、区間を替えながら走っている間のずれを表していない。`)
    p('「下を向く」の大きな値は、記録を始め直したとき（スマホを触っていた）と同じ向きで、スマホを触ったためとみられる（推測。アプリは 274〜700秒の間に「一時停止」と「再開」を5回くり返した）。')
    p()
  }

  // ---- 長い猫背の中の移り変わり ----
  p('## 長い猫背（40秒・60秒）の中の移り変わり')
  p()
  p('直前のふつうからの向きの変わり（度）を、区間の始まりから12秒ごとに。頭を上げ直しても、胸は丸まったままか。')
  p()
  p('| 記録 | 区間 | 場所 | 0〜12秒 | 12〜24 | 24〜36 | 36〜48 | 48〜60 |')
  p('|---|---|---|---|---|---|---|---|')
  for (const x of rows) {
    if (x.s.end - x.s.start < 30 || (x.s.kind !== 'hunch' && x.s.kind !== 'head')) continue
    for (const place of ['頭', '胸']) {
      const xs = x.run.nodes[place]
      const ref = xs ? meanDir(xs, x.s.announce + REF[0], x.s.announce + REF[1]) : null
      const cells: string[] = []
      for (let k = 0; k < 5; k++) {
        const a = x.s.start + k * 12
        const d = xs && a + 12 <= x.s.end + 0.5 ? meanDir(xs, a, a + 12) : null
        cells.push(ref && d ? f1(angle(ref, d)) : '—')
      }
      p(`| ${x.run.id} | ${NAME[x.s.kind]} ${x.n} | ${place} | ${cells.join(' | ')} |`)
    }
    // （試し）頭の揺れの強さの比（直前のふつうに対して）
    const hx = x.run.nodes['頭']
    const base = accStd(hx, x.s.announce + REF[0], x.s.announce + REF[1])
    const cells: string[] = []
    for (let k = 0; k < 5; k++) {
      const a = x.s.start + k * 12
      const v = a + 12 <= x.s.end + 0.5 ? accStd(hx, a, a + 12) / base : NaN
      cells.push(fin(v) ? `×${f1(v, 2)}` : '—')
    }
    p(`| ${x.run.id} | ${NAME[x.s.kind]} ${x.n} | （試し）頭の揺れの強さの比 | ${cells.join(' | ')} |`)
  }
  p()

  // ---- わざとでない猫背（カメラの声）----
  p('## わざとでない猫背：カメラが「背中が丸まっています」と言った場面（記録の声。わざとの猫背の区間の外）')
  p()
  p('値：声の前6秒の向きの平均と、その前20秒の平均との間の角度。ふつうの揺れは、同じ切り方をふつうの区間に5秒おきに置いたものの 95% の分位。')
  p()
  const camNull: { head: number[]; chest: number[]; shake: number[] } = { head: [], chest: [], shake: [] }
  const camWin = (t: number): Win => ({ ref: [t - 26, t - 6], seg: [t - 6, t] })
  for (const r of all) for (const [a, b] of normalSpans(r)) for (let t = a + 26; t <= b; t += 5) {
    const v = valsOf(r, camWin(t), ctx.get(r.id)!)
    if (fin(v.head)) camNull.head.push(v.head)
    if (fin(v.chest)) camNull.chest.push(v.chest)
    if (fin(v.headShake)) camNull.shake.push(Math.abs(Math.log(v.headShake)))
  }
  const camTop = { head: quant(camNull.head, 0.95), chest: quant(camNull.chest, 0.95), shake: quant(camNull.shake, 0.95) }
  p(`ふつうの揺れの上の端：頭 ${f1(camTop.head)}°・胸 ${f1(camTop.chest)}°・（試し）頭の揺れの強さの比 ×${f1(Math.exp(camTop.shake), 2)}（÷ も。作りものの場面 ${camNull.head.length}）`)
  p()
  p('| 記録 | 声の t 秒 | 頭の向きの変わり ° | 胸の向きの変わり ° | （試し）頭の揺れの強さの比 | 胸あり：胸の知らせ（−10〜+5秒） | 胸あり：頭 | 胸なし：頭 |')
  p('|---|---|---|---|---|---|---|---|')
  let camN = 0
  let camHeadOver = 0
  let camChestOver = 0
  for (const r of all) {
    const x = rep.get(r.id)!
    for (const t of r.camHunch) {
      if (r.sections.some((s) => s.kind === 'hunch' && t >= s.start - 2 && t <= s.end + 10)) continue
      const v = valsOf(r, camWin(t), ctx.get(r.id)!)
      if (!fin(v.head)) continue
      camN++
      if (v.head > camTop.head) camHeadOver++
      if (fin(v.chest) && v.chest > camTop.chest) camChestOver++
      const near = (ts: number[]) => ts.filter((u) => u >= t - 10 && u <= t + 5).length
      p(`| ${r.id} | ${f1(t, 0)} | ${f1(v.head)}${v.head > camTop.head ? ' ★' : ''} | ${f1(v.chest)}${fin(v.chest) && v.chest > camTop.chest ? ' ★' : ''} | ×${f1(v.headShake, 2)}${fin(v.headShake) && Math.abs(Math.log(v.headShake)) > camTop.shake ? ' ★' : ''} | ${near(x.on.chest)} | ${near(x.on.head)} | ${near(x.off.head)} |`)
    }
  }
  p()
  p(`場面 ${camN}（頭の値がある分）：頭がふつうの揺れを越えた ${pc(camHeadOver, camN)}、胸が越えた ${pc(camChestOver, camN)}。カメラの猫背の判定そのものは確かめ切れていない（参考）。`)
  p()

  // ---- 2つの立ち方（頭だけ）----
  p('## 2つの立ち方：頭の a と b の差（記録にある、測った回ごと）')
  p()
  p('| 記録 | 胸の差 °（回ごと） | 頭の差 °（回ごと） | 腰のスマホの差 ° |')
  p('|---|---|---|---|')
  const headDegs: number[] = []
  const poseFiles: [string, string][] = [
    ['11-06 12:27（カメラ版）', 'rfc-20261106-1227_log-1793935643489.json'],
    ['11-06 19:12', 'rfc-sensor-20261106-1912_sensor-log-1793959961482.json'],
    ['11-06 19:37', 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json'],
    ['11-07 17:58', 'rfc-sensor-20261107-1758_sensor-log-1794041927618.json'],
    ['11-07 18:07', 'rfc-sensor-20261107-1807_sensor-log-1794042438750.json'],
    ['11-11 17:41', 'rfc-sensor-20261111-1741_sensor-log-1794386473159.json'],
  ]
  for (const [label, file] of poseFiles) {
    if (!existsSync(join(DIR, file))) continue
    const s = readLog(file).sensors
    const hd = (s?.head?.pose?.degs ?? []).filter(fin)
    headDegs.push(...hd)
    p(`| ${label} | ${(s?.pose?.degs ?? []).map((x) => f1(x)).join('・') || '—'} | ${hd.map((x) => f1(x)).join('・') || '—'} | ${f1(s?.waist?.deg)} |`)
  }
  p()
  const headOk = headDegs.filter((x) => x >= HEAD.poseMin).length
  p(`頭の差が \`HEAD.poseMin\`（${HEAD.poseMin}°）以上だった回：${pc(headOk, headDegs.length)}。`)
  p('ただし 11-06 夜の 59.7°（腰のスマホも 73.8° 動いていた）・38.2°（胸の差は 2.3° で、測り直しになった回）は、スマホをポーチに入れている間に a を測った回とみられ（その日の作りは、始めてすぐ測っていた。いまは10秒待つ。`docs/sensor-mode.md`）、姿勢の差ではない。この2回を除くと、14.7・12.4・11.9・5.3・19.7° の5回のうち4回。')
  p()

  // ---- 走っているかの見分け ----
  p('## 走っているかの見分け（胸の値を抜いた `MotionGate`）')
  p()
  p('記録の「走っている」（センサーランは走ったときにアプリが決めたもの、カメラ版はカメラの1コマごと）と1秒ごとに比べる。記録の値は 25Hz の平均なので、揺れはアプリが見る 100Hz より小さく出る。')
  p('走り出し：10秒より長く続いた最初の「走っている」の始まり。走っていないのに走っていると見た：記録の「走っている」と重ならない、見分けの「走っている」の間（センサーランだけ）。')
  p()
  p('| 記録 | 比べた秒 | 胸も使う：一致 | 胸なし：一致 | 胸なし：見た場所 | 走り出しの遅れ 秒（胸も / 胸なし） | 走っていないのに走っていると見た（胸も / 胸なし） |')
  p('|---|---|---|---|---|---|---|')
  const gateRows: { id: string; agree: number; agreeOn: number; delay: number; delayOn: number; falseOff: number; sensorRun: boolean }[] = []
  for (const r of all) {
    if (r.id === 'A1') continue
    const truth = (t: number) => (r.recRun.length ? (r.recRun.findLast((x) => x.t <= t + 0.5)?.run ?? false) : r.running(t))
    const spansOf = (f: (t: number) => boolean) => {
      const out: [number, number][] = []
      let a: number | null = null
      for (let t = r.t0; t <= r.t1 + 0.2; t += 0.1) {
        const on = t <= r.t1 && f(t)
        if (on && a === null) a = t
        if (!on && a !== null) {
          out.push([a, t])
          a = null
        }
      }
      return out
    }
    const tsp = spansOf(truth)
    const firstLong = (sp: [number, number][]) => sp.find(([a, b]) => b - a > 10)?.[0] ?? NaN
    const res = [true, false].map((withChest) => {
      const g = gateCheck(r, withChest)
      let n = 0
      let ok = 0
      const places = new Map<string, number>()
      for (let i = 0; i < g.length; i += 10) {
        n++
        if (g[i].run === truth(g[i].t)) ok++
        if (g[i].place) places.set(g[i].place!, (places.get(g[i].place!) ?? 0) + 1)
      }
      const gs = spansOf((t) => g[Math.min(g.length - 1, Math.max(0, Math.round((t - r.t0) / TICK)))].run)
      const lone = gs.filter(([a, b]) => !tsp.some(([c, d]) => a < d + 5 && b > c - 5))
      return { n, ok, places: [...places].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round((v / n) * 100)}%`).join('・'), delay: firstLong(gs) - firstLong(tsp), lone: r.recRun.length ? lone.map(([a, b]) => `${f1(b - a)}秒`).join('・') || 'なし' : '—' }
    })
    gateRows.push({ id: r.id, agree: res[1].ok / res[1].n, agreeOn: res[0].ok / res[0].n, delay: res[1].delay, delayOn: res[0].delay, falseOff: res[1].lone === 'なし' || res[1].lone === '—' ? 0 : res[1].lone.split('・').length, sensorRun: r.recRun.length > 0 })
    p(`| ${r.id} | ${res[0].n} | ${f1((res[0].ok / res[0].n) * 100, 0)}% | ${f1((res[1].ok / res[1].n) * 100, 0)}% | ${res[1].places} | ${f1(res[0].delay)} / ${f1(res[1].delay)} | ${res[0].lone} / ${res[1].lone} |`)
  }
  p()
  p('A4・A5 で胸なしが「走っていないのに走っている」と見た約4.5秒は、どちらも走る前のジャンプ1回（Mac の区間の指示の「ジャンプ」）。胸（線 0.4 g）は越えず、頭（線 0.3 g）は越えた。')
  p()

  // ---- 体を曲げた ----
  p('## 体を曲げた（物を拾う。N1＝11-04 の3回）')
  p()
  p('走ったときのアプリは、立ち止まって拾う数秒も「走っている」のままだった。それに合わせ、最後に歩数で走っていたコマから 8秒までは走っているとみて流し直した（`scripts/replay-sensor.mjs` の `--gate stop` と同じ見方）。')
  p('代わりの止め方の試し：頭が震えた時刻に、足首の1歩がどれだけ前に決まっていたか（歩が止まっていれば長くなる）。')
  p()
  const bendRows: { t: number; offH: number; gaps: number[] }[] = []
  let otherGaps: number[] = []
  let n1s: Run | null = null
  let n1sBefore: { on: Replayed; off: Replayed; groups: number[] } | null = null
  if (existsSync(join(DIR, N1))) {
    n1s = loadCameraRun('N1s', '11-04（立ち止まった数秒も走っているとみる）', N1, () => [], 'advanced', true)
    const on = await replay(n1s, true)
    const off = await replay(n1s, false)
    const sinceStep = (steps: number[], t: number) => {
      let last = -Infinity
      for (const s of steps) if (s <= t) last = s
      return t - last
    }
    const groups: number[] = []
    for (const t of on.bends) if (!groups.length || t - groups[groups.length - 1] > 15) groups.push(t)
    n1sBefore = { on, off, groups }
    p('| 曲げた t 秒（胸ありの `sensor:bend`） | 胸あり：胸 / 頭の知らせ（−3〜+8秒） | 胸なし：頭の知らせ | そのとき、最後の1歩から 秒 |')
    p('|---|---|---|---|')
    for (const t of groups) {
      const near = (ts: number[]) => ts.filter((u) => u >= t - 3 && u <= t + 8)
      const offH = near(off.head)
      const gaps = offH.map((u) => sinceStep(off.steps, u))
      bendRows.push({ t, offH: offH.length, gaps })
      p(`| ${f1(t, 0)} | ${near(on.chest).length} / ${near(on.head).length} | ${offH.length} | ${gaps.map((g) => f1(g)).join('・') || '—'} |`)
    }
    p()
    otherGaps = off.head.filter((u) => !groups.some((t) => u >= t - 3 && u <= t + 8)).map((u) => sinceStep(off.steps, u)).filter(fin)
    p(`この流し直しの知らせ：胸あり 胸 ${on.chest.length}・頭 ${on.head.length}、胸なし 頭 ${off.head.length}。曲げた場面のほかの頭の知らせ ${otherGaps.length} 回のとき、最後の1歩からの秒は ${otherGaps.map((g) => f1(g)).join('・') || '—'}。`)
  }
  // ほかの記録の、胸なしの頭の知らせのとき（足首の値がある記録）。走っていた間（記録の「走っている」が、その後 5秒より続いた）かも見る
  const allGaps: { id: string; t: number; gap: number; stopping: boolean }[] = []
  for (const r of all) {
    const x = rep.get(r.id)!
    if (!x.off.steps.length) continue
    for (const u of x.off.head) {
      let last = -Infinity
      for (const st of x.off.steps) if (st <= u) last = st
      if (!Number.isFinite(u - last)) continue
      // 知らせのあと 5秒のうちに「走っていない」になったか、足首の1歩がそのあと 3秒のうちに1つも決まらなかった
      const noStepAfter = !x.off.steps.some((st) => st > u && st <= u + 3)
      const stops = !runSpans(r).some(([a, b]) => u >= a && u + 5 <= b)
      allGaps.push({ id: r.id, t: u, gap: u - last, stopping: stops || noStepAfter })
    }
  }
  const going = allGaps.filter((g) => !g.stopping).map((g) => g.gap)
  const stopped = allGaps.filter((g) => g.stopping)
  p(`ほかの記録（A1〜A7・N1〜N3 のふつうの流し直し）の胸なしの頭の知らせ ${allGaps.length} 回：走り続けていたとき（${going.length} 回）の、最後の1歩からの秒は 真ん中 ${f1(med(going), 2)}・いちばん長くて ${f1(quant(going, 1), 2)}。立ち止まるところ（知らせのあと5秒のうちに走り終えた・3秒のうちに1歩も決まらなかった。${stopped.length} 回：${stopped.map((g) => `${g.id} ${f1(g.t, 0)}秒 ${f1(g.gap)}秒`).join('、') || 'なし'}）。`)
  p()

  // ---- 腰落ち（記録だけ）----
  const a7 = runs.find((r) => r.id === 'A7')
  if (a7) {
    const x = rep.get('A7')!
    p('## 腰落ち（記録だけ。A7 の腰のスマホの生の値を `waistSit.ts` に通した）')
    p()
    p('| 区間 | 見分けの値（真ん中） | 胸あり：決まりを満たした秒 / 胸で止めた秒 | 胸あり：`waist:sit` | 胸なし：決まりを満たした秒 | 胸なし：`waist:sit` |')
    p('|---|---|---|---|---|---|')
    const count: Partial<Record<Kind, number>> = {}
    for (const s of a7.sections) {
      if (!DRILLS.includes(s.kind)) continue
      const n = (count[s.kind] = (count[s.kind] ?? 0) + 1)
      const inS = (sec: Replayed['sec']) => sec.filter((q) => fin(q.t) && q.t >= s.start && q.t <= s.end + 3)
      const on = inS(x.on.sec)
      const off = inS(x.off.sec)
      p(`| ${NAME[s.kind]} ${n} | ${f1(med(off.map((q) => q.wSitIdx as number).filter(fin)), 2)} | ${on.filter((q) => q.wSit === 1).length} / ${on.filter((q) => q.wSkip === 5).length} | ${inSec(x.on.sits, s, 6).length} | ${off.filter((q) => q.wSit === 1).length} | ${inSec(x.off.sits, s, 6).length} |`)
    }
    const span = normalSpans(a7)
    const inN = (ts: number[]) => ts.filter((t) => span.some(([a, b]) => t >= a && t <= b)).length
    p()
    p(`ふつうの区間の \`waist:sit\`：胸あり ${inN(x.on.sits)}・胸なし ${inN(x.off.sits)}。この記録では胸が線を越えた秒がなく（立った姿勢の覚え方のため。上の注の A7）、胸の止めは一度も働いていない。胸あり・胸なしで同じ結果になり、胸の止めの効きはこの記録では確かめられない。`)
    p()
  }

  // ---- 線に当てる ----
  p('## 線に当てる（`sim/plan-no-chest.md` の 4.）')
  p()
  const h = sum.hunch
  const hd = sum.head
  const diff = rate(tot.off, tot.min) - rate(tot.onC + tot.onH, tot.min)
  const aucs = (['head', 'headF', 'waist', 'waistZ'] as (keyof Vals)[]).map((k) => ({ k, a: aucOf(k), n: segVals.filter((x) => x.s.kind === 'head' && fin(x.v[k])).length }))
  const sep = aucs.filter((x) => x.n >= 4 && (x.a >= 0.9 || x.a <= 0.1))
  p('| 項目 | 線 | 結果 | 満たす |')
  p('|---|---|---|---|')
  if (h) {
    p(`| 1 ① 猫背の区間に、胸なしで知らせ | 8割以上（6区間以上）。胸ありで見つけたうちの 8割以上も | ${pc(h.off, h.n)}（${f1((h.off / h.n) * 100, 0)}%）。胸ありで見つけた ${h.on} のうち ${h.both} | ${h.n >= 6 && h.off / h.n >= 0.8 && (h.on === 0 || h.both / h.on >= 0.8) ? '○' : '×'} |`)
    p(`| 1 ② 猫背と「頭を前に」が分かれる | AUC 0.9 以上（「頭を前に」が 4区間以上ある値で） | ${aucs.map((x) => `${KNAME[x.k].replace(' °', '')} ${f1(x.a, 2)}（頭を前に ${x.n}）`).join('、')} | ${sep.length ? '○' : '×'} |`)
    p(`| 1 ③ ふつうの区間の知らせが増えない | 胸ありより +1.0 回/10分 以内 | ${f1(diff)} 回/10分 | ${diff <= 1 ? '○' : '×'} |`)
    p(`| 1 ④ カメラが猫背と言った場面で頭が動く | 8割以上（5場面以上） | ${pc(camHeadOver, camN)} | ${camN < 5 ? '数が足りない（線は当てない）' : camHeadOver / camN >= 0.8 ? '○' : '×'} |`)
    const hv = overN.hunch ?? {}
    p(`| （作るかの決まり）猫背の区間の半分以上が、ふつうの揺れを越える値 | 決めた候補のどれか | ${(['head', 'waist', 'waistZ'] as (keyof Vals)[]).map((k) => `${KNAME[k].replace(' °', '')} ${hv[k] ? pc(hv[k]![0], hv[k]![1]) : '—'}`).join('、')} | ${(['head', 'waist', 'waistZ'] as (keyof Vals)[]).some((k) => hv[k] && hv[k]![1] >= 4 && hv[k]![0] / hv[k]![1] >= 0.5) ? '○' : '×'} |`)
  }
  if (hd) p(`| 2 ① 「頭を前に」の区間の知らせが減らない | 胸あり以上 | 胸あり ${pc(hd.on, hd.n)}・胸なし ${pc(hd.off, hd.n)} | ${hd.off >= hd.on ? '○' : '×'} |`)
  p(`| 2 ② ふつう・胸を開く区間の頭の知らせが増えない | 胸ありの合計以下 | ふつう：胸あり ${tot.onC + tot.onH}・胸なし ${tot.off}。胸を開く：胸あり ${sum.open ? sum.open.on : '—'}・胸なし ${sum.open ? sum.open.off : '—'}（区間 ${sum.open?.n ?? 0}） | ${tot.off <= tot.onC + tot.onH && (!sum.open || sum.open.off <= sum.open.on) ? '○' : '×'} |`)
  const bendHit = bendRows.filter((b) => b.offH > 0)
  const STOP = 1.5 // 代わりの止め方の線（秒）：足首の1歩が、これより長く決まっていなければ知らせない
  const guard = bendHit.length > 0 && bendHit.every((b) => b.gaps.every((g) => g > STOP)) && otherGaps.filter((g) => g > STOP).length + going.filter((g) => g > STOP).length <= 1
  p(`| 2 ③ 体を曲げた | 胸なしで頭が震える回数。代わりの止め方で全部止まり、ほかの知らせを 1回より多く変えない | 曲げた ${bendRows.length} 場面のうち、胸なしで頭が震えた ${bendHit.length} 場面。そのとき最後の1歩から ${bendHit.flatMap((b) => b.gaps).map((g) => f1(g)).join('・') || '—'} 秒。走り続けていたときの頭の知らせ ${going.length} 回では、いちばん長くて ${f1(quant(going, 1), 2)} 秒 | ${bendHit.length === 0 ? '震えなかった' : guard ? `代わりがある（足首の1歩が ${STOP}秒より決まらなければ知らせない。走り続けていたときの知らせで、これに当たるのは ${going.filter((g) => g > STOP).length} 回）` : '代わりは見つからない'} |`)
  p(`| 4 頭だけで2つの立ち方 | 8割以上の回で 8° 以上 | ${pc(headOk, headDegs.length)}（ポーチに入れている間とみられる2回を除くと 4/5） | ${headDegs.length && headOk / headDegs.length >= 0.8 ? '○' : '×'} |`)
  const gOk = gateRows.every((g) => g.agree >= 0.9 && !(g.delay > 3))
  const mx = (xs: number[]) => quant(xs.filter(fin), 1)
  const late = gateRows.filter((g) => g.delay > 3)
  p(`| 5 走っているかの見分け | 記録の「走っている」と1秒ごとに 90% 以上・走り出しの遅れ 3秒以内 | 一致 ${f1(Math.min(...gateRows.map((g) => g.agree)) * 100, 0)}〜${f1(Math.max(...gateRows.map((g) => g.agree)) * 100, 0)}%（胸も使う見分け ${f1(Math.min(...gateRows.map((g) => g.agreeOn)) * 100, 0)}〜${f1(Math.max(...gateRows.map((g) => g.agreeOn)) * 100, 0)}%）。遅れ いちばん大きくて ${f1(mx(gateRows.map((g) => g.delay)))}秒（胸も使う見分け ${f1(mx(gateRows.map((g) => g.delayOn)))}秒）。ジャンプ1回を走り出しと見た ${gateRows.reduce((a, g) => a + g.falseOff, 0)} 回 | ${gOk ? '○' : '×（下の注）'} |`)
  p()
  if (!gOk)
    p(`項目5 の注：遅れが 3秒を越えたのは ${late.map((g) => `${g.id}（${f1(g.delay)}秒。胸も使う見分けは ${f1(g.delayOn)}秒）`).join('・')}。どれもカメラ版の記録で、比べる相手のカメラの「走っている」（1コマごと）が、走る前の歩き・足踏みにも付くため。胸も使う見分けも同じだけ遅い。センサーランの記録（相手は、走ったときにアプリが決めた「走っている」）では、胸なしの遅れは ${f1(mx(gateRows.filter((g) => g.sensorRun).map((g) => g.delay)))}秒まで。決めた線の書き方では ×だが、胸を抜いたために悪くなった分は見つからない（ジャンプを走り出しと見ることを除く）。線は直さず、読み方をここに書く`)
  p()
  p('項目1 ⑤（公開データ）と項目3 は `sim/result-no-chest-public.md`。')
  p()

  // ---- 足首の歩で頭を止める決まりを入れたあと（いまのコード）----
  NO_CHEST.stepStop = stepStop
  p(`## 足首の歩で頭を止める決まりを入れたあと（いまのコード。\`NO_CHEST.stepStop\` ${stepStop}秒・\`stepRecent\` ${NO_CHEST.stepRecent}秒）`)
  p()
  p('胸の値が来ていない間、足首の値は届いているのに1歩が決まらなくなったら、体を曲げたときと同じく頭を止める。同じ記録を流し直して、前と比べる。')
  p()
  const after = new Map<string, { on: Replayed; off: Replayed }>()
  for (const r of all) after.set(r.id, { on: await replay(r, true), off: await replay(r, false) })
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6)
  const onSame = all.every((r) => same(rep.get(r.id)!.on.chest, after.get(r.id)!.on.chest) && same(rep.get(r.id)!.on.head, after.get(r.id)!.on.head))
  p(`- 胸ありの知らせ（胸・頭の時刻）は、入れる前と${onSame ? 'すべて同じ' : '違うところがある'}（${all.length} 本）`)
  p()
  p('| 区間 | 数 | 胸なし：頭（入れる前） | 胸なし：頭（入れたあと） |')
  p('|---|---|---|---|')
  for (const k of DRILLS) {
    const xs = rows.filter((x) => x.s.kind === k)
    if (!xs.length) continue
    const now = xs.filter((x) => inSec(after.get(x.run.id)!.off.head, x.s).length > 0).length
    p(`| ${NAME[k]} | ${xs.length} | ${pc(xs.filter((x) => x.offH > 0).length, xs.length)} | ${pc(now, xs.length)} |`)
  }
  let nb = 0
  let na = 0
  for (const r of all) {
    const spans = normalSpans(r)
    const cnt = (ts: number[]) => ts.filter((t) => spans.some(([a, b]) => t >= a && t <= b)).length
    nb += cnt(rep.get(r.id)!.off.head)
    na += cnt(after.get(r.id)!.off.head)
  }
  p(`| ふつうの区間の頭の知らせ（${f1(tot.min)}分） | — | ${nb} | ${na} |`)
  p()
  const lost: string[] = []
  for (const r of all) for (const t of rep.get(r.id)!.off.head) if (!after.get(r.id)!.off.head.some((u) => Math.abs(u - t) < 0.05)) lost.push(`${r.id} ${f1(t, 0)}秒`)
  const noStepN = all.reduce((a, r) => a + eventTimes(after.get(r.id)!.off.events, /^sensor:noStep /).length, 0)
  p(`入れたあとに出なくなった頭の知らせ：${lost.join('、') || 'なし'}（どれも、上の「立ち止まるところ」の知らせ）。\`sensor:noStep\`（歩が止まったので頭を止めた）は ${noStepN} 回。`)
  p()
  if (n1s && n1sBefore) {
    const on = await replay(n1s, true)
    const off = await replay(n1s, false)
    const near = (ts: number[], t: number) => ts.filter((u) => u >= t - 3 && u <= t + 8).length
    p('物を拾った3回（11-04。立ち止まった数秒も走っているとみる流し直し）：')
    p()
    p('| 曲げた t 秒 | 胸なし：頭の知らせ（入れる前） | 胸なし：頭の知らせ（入れたあと） | 胸あり：胸 / 頭（入れたあと） |')
    p('|---|---|---|---|')
    for (const t of n1sBefore.groups) p(`| ${f1(t, 0)} | ${near(n1sBefore.off.head, t)} | ${near(off.head, t)} | ${near(on.chest, t)} / ${near(on.head, t)} |`)
    p()
    p(`この流し直しの頭の知らせ（胸なし）：入れる前 ${n1sBefore.off.head.length}・入れたあと ${off.head.length}。胸ありの知らせは 胸 ${on.chest.length}・頭 ${on.head.length}（入れる前 胸 ${n1sBefore.on.chest.length}・頭 ${n1sBefore.on.head.length}）。`)
    p()
  }
  writeFileSync(OUT, md.join('\n'))
})
