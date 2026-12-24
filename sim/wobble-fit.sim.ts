// 仮想実験：本物に合わせた揺れ（sim/plan-blender-mount.md の直し④）と、日を分けた確かめ
//   H（ばね・ダンパー）を、合わせる日の本物の周波数ごとの強さ・大きさ・gyroHf に、いちばん近いものを候補から選ぶ（残り r を足した形で）。
//   試す日の本物と、5つの形（合わせた H ＋ r〔ストライド〕・合わせた H ＋ r〔周波数の雑音〕・雑音だけ・いまの SNUG・揺れなし）を、計画書の線で比べる。
//   合わせる日・試す日（計画書の直し④で、結果を見る前に決めた）：
//     T1：トレッドミル 11-09（iPhone）で合わせて 10-19（Huawei）で試す／T2：その逆／O1：外の 11-14・11-26 で合わせて 12-03 1809 で試す
//     トレッドミルの 2 つは、日と端末が同時に変わる（分けられない）
//   仮想：研究データ（RBDS）の、ピッチが CAD_MATCH 歩/分以上の人・秒速 2.5m・お腹の前の皮膚の点（ずれなしの付け方）
//   合わせた H と残りは、④ のやり直し（sim/blender-phone-form-wobble.sim.ts）が使うため、リポジトリの外（FIT_DIR）に書き出す（本人の記録から作るので入れない）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/wobble-fit.sim.ts（結果は sim/result-wobble-fit.md）
import { expect, it } from 'vitest'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BIN, NOMINAL, listIds, loadPerson, orientOf, sourcesOf, tileFrom } from './mount-lib'
import { CUT } from './form-phone'
import { smoothRun } from './phone-data'
import { REAL, addSeg, loadReal, newFeat, realSegments, type Feat } from './wobble-lib'
import { FIT_DIR, H_GRID, H_SNUG, addResid, addWidths, emptyW, misfit, phoneOfH, residLib, sigItems, widthItems, widthOf, WKEYS, type HSpec, type Item, type ResidLib, type RKind, type WCh } from './wobble-fit'
import { estimate, type PhoneMeasure } from '../src/modes/phone/signal'

const RBDS = process.env.RBDS_DIR
const CAD_MATCH = 163
const TILE = 150 // 1秒ごとの値の幅をとる、仮想のつないだ走りの長さ（秒）
const lines: string[] = []
const say = (s = '') => lines.push(s)
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')

const FOLDS = [
  { key: 'T1', name: 'トレッドミル：11-09（iPhone）で合わせて 10-19（Huawei）で試す', fit: ['11-09 iPhone'], test: '10-19 Huawei' },
  { key: 'T2', name: 'トレッドミル：10-19（Huawei）で合わせて 11-09（iPhone）で試す', fit: ['10-19 Huawei'], test: '11-09 iPhone' },
  { key: 'O1', name: '外：11-14・11-26 で合わせて 12-03 1809 で試す', fit: ['11-14 iPhone（センサーラン）', '11-26 iPhone'], test: '12-03 1809 iPhone（アプリが「ゆるい」）' },
  { key: 'TA', name: 'トレッドミルの 2 日（11-09・10-19）で合わせる（試す日なし。④ のやり直しで使う）', fit: ['11-09 iPhone', '10-19 Huawei'], test: null },
] as const
type Model = { key: string; name: string; h: 'fit' | 'snug' | null; r: RKind | null }
const MODELS: Model[] = [
  { key: 'A', name: '合わせた H ＋ 残り（ストライド）', h: 'fit', r: 'stride' },
  { key: 'B', name: '合わせた H ＋ 残り（周波数の雑音）', h: 'fit', r: 'spec' },
  { key: 'C', name: '雑音だけ（揺れなし ＋ 残りと同じ大きさの白い雑音）', h: null, r: 'white' },
  { key: 'D', name: 'いまの SNUG（残りなし）', h: 'snug', r: null },
  { key: 'E', name: '揺れなし（残りなし）', h: null, r: null },
]
const verdict = (wi: Item[], si: Item[]) => {
  const okW = wi.every((x) => x.ok)
  const nS = si.filter((x) => x.ok).length
  return { okW, nS, okS: nS >= 0.8 * si.length, pass: okW && nS >= 0.8 * si.length }
}

it('本物に合わせた揺れと、日を分けた確かめ', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const t0 = Date.now()
  // ---- 本物 ----
  const real = new Map<string, { segs: PhoneMeasure[][]; sec: number; f: Feat; w: WCh }>()
  for (const x of REAL) {
    if (!FOLDS.some((f) => f.test === x.label || (f.fit as readonly string[]).includes(x.label))) continue
    const r = loadReal(x)
    if (!r) continue
    const { segs, sec } = realSegments(r)
    const f = newFeat()
    const w = emptyW()
    for (const s of segs) {
      addSeg(f, s)
      addWidths(w, s)
    }
    real.set(x.label, { segs, sec, f, w })
  }
  // ---- 仮想の人（ピッチをそろえる） ----
  const M = orientOf(NOMINAL)
  const people: { id: string; sm: ReturnType<typeof smoothRun>; on: number[]; to: number }[] = []
  for (const id of listIds(RBDS)) {
    const p = loadPerson(RBDS, id, '25', ['normal'])
    const src = sourcesOf(p, NOMINAL).normal.s
    const sm = smoothRun(src.run, CUT)
    const to = src.run.frames / p.forms.normal.job.fps - 1
    const ms = phoneOfH(sm, (t) => t, null, M, 1, to)
    const e = estimate(ms.slice(0, 8 * 60))
    if (e && e.cadence >= CAD_MATCH) people.push({ id, sm, on: src.on, to })
  }
  const trim = (ms: PhoneMeasure[]) => ms.filter((m) => m.t > 1 && m.t < ms[ms.length - 1].t - 1)
  const seedOf = (id: string, k: number) => Number(id.slice(4)) * 100 + k
  // 候補の H の仮想（残りなし）：日によらないので1回だけ作る
  const cand = new Map<string, PhoneMeasure[][]>()
  for (const h of [H_SNUG, ...H_GRID]) cand.set(h.name, people.map((pp) => trim(phoneOfH(pp.sm, (t) => t, h, M, seedOf(pp.id, 1), pp.to))))
  const rigid = people.map((pp) => trim(phoneOfH(pp.sm, (t) => t, null, M, seedOf(pp.id, 1), pp.to)))
  const featOf = (mss: PhoneMeasure[][], lib: ResidLib | null, r: RKind | null, k: number) => {
    const f = newFeat()
    mss.forEach((ms, i) => addSeg(f, lib && r ? addResid(ms, M, lib, r, seedOf(people[i].id, k)) : ms))
    return f
  }
  const widthsOf = (h: HSpec | null, lib: ResidLib | null, r: RKind | null, k: number) => {
    const w = emptyW()
    for (const pp of people) {
      let ms = trim(phoneOfH(pp.sm, (t) => tileFrom(t, pp.on, 0, TILE + 2), h, M, seedOf(pp.id, k), TILE))
      if (lib && r) ms = addResid(ms, M, lib, r, seedOf(pp.id, k + 50))
      addWidths(w, ms)
    }
    return w
  }

  say('# 本物に合わせた揺れと、日を分けた確かめ（sim/wobble-fit.sim.ts。計画書 sim/plan-blender-mount.md の直し④）')
  say()
  say(`**統計で合わせた・基準なし。** 本物の残りには、ポーチの揺れ・お腹のやわらかさ・歩ごとの自然なばらつき・スマホの雑音・本人と研究データの人の違い（体・速さ・走り方）が全部入っていて、分けられない。本物は本人 1 人。`)
  say()
  say(`仮想：研究データの ${people.length} 人（ピッチ ${CAD_MATCH} 歩/分以上、28 人から）・秒速 2.5m・お腹の前の皮膚の点・持ち方は本人の決め。信号の比べは 1 本 約 26 秒ずつ、1秒ごとの値の幅は ${TILE} 秒につないだ走り（つないだ走りの歩ごとのばらつきは、足した残りだけ）。`)
  say(`本物：ふつうの区間・走った秒の 180 秒目より後・12 秒以上続いたところ（sim/wobble-real.sim.ts と同じ）。外の記録の速さは測っていない（12-03 の GPS の真ん中 約 2.1 m/s）が、仮想は秒速 2.5m のまま。`)
  say()
  say('合格（計画書の直し④、結果の前に決めた）：①1秒ごとのアプリの値の幅（7秒の真ん中の 5% の幅。腰スマホのモードの接地の割合・上下動・ピッチ、センサーランの接地の割合と山）の比（仮想 ÷ 本物）が 5 つとも 0.67〜1.5、' +
    'かつ ②信号の項目（6 つの大きさの比 0.75〜1.33、本物で 5% 以上の帯の割合の差が 5 点か本物の 30% 以内、gyroHf の真ん中の比 0.85〜1.18、上下・前後の加速度と左右の軸まわりの回転の 1ストライドごとのばらつきの比 0.67〜1.5）の 80% 以上。' +
    '合わせた揺れ（A）は、いちばん安い比べ（C：雑音だけ）に勝ったときだけ使う。「勝つ」は、試す日で合格の数が多い（同じなら ①②の満たした項目の数が多い）と読んだ。①は計画書の「④ と同じ決め方」なので、④ の比と同じ 7秒の真ん中の幅で見る（1秒の値の幅は参考に並べる）。')
  say()
  say('## 使った本物')
  say()
  say('| 記録 | 使えたふつうの走りの秒 | 続いたかたまり | 1秒ごとの値の幅をとれた数（7秒の真ん中、接地の割合） |')
  say('|---|---|---|---|')
  for (const [k, v] of real) say(`| ${k} | ${v.sec} | ${v.segs.length} | ${v.w.m7.duty4.length} |`)
  say()

  const summary: string[] = []
  for (const fold of FOLDS) {
    const fitSegs = fold.fit.flatMap((l) => real.get(l)?.segs ?? [])
    if (!fitSegs.length) continue
    const lib = residLib(fitSegs)
    const fitF = newFeat()
    for (const s of fitSegs) addSeg(fitF, s)
    // H を選ぶ（残り〔ストライド〕を足した形で、合わせる日に近いもの）
    const scored = [...H_GRID].map((h) => ({ h, m: misfit(featOf(cand.get(h.name)!, lib, 'stride', 7), fitF) })).sort((a, b) => a.m - b.m)
    const rigidM = misfit(featOf(rigid, lib, 'stride', 7), fitF)
    const best = scored[0].h
    say(`## ${fold.key}：${fold.name}`)
    say()
    say(`残り：${lib.n} ストライド（${lib.blocks.length} かたまり）。チャンネルごとの二乗平均：${lib.rms.map((x) => fx(x, 3)).join('・')}（上下・前後・左右の加速度 m/s²、同じ向きの軸まわりの回転 rad/s）`)
    say()
    say(`H の選び（合わない度合い。小さいほど合う。残り〔ストライド〕を足した形）：いちばん合う ${scored.slice(0, 3).map((x) => `${x.h.name}（${fx(x.m)}）`).join('・')}、揺れなし（${fx(rigidM)}）、いちばん合わない ${scored[scored.length - 1].h.name}（${fx(scored[scored.length - 1].m)}）`)
    say()
    const chosen: HSpec | null = rigidM < scored[0].m ? null : best
    say(`選んだ H：${chosen ? chosen.name : '揺れなし'}`)
    say()
    if (fold.key === 'TA') {
      mkdirSync(FIT_DIR, { recursive: true })
      writeFileSync(join(FIT_DIR, 'fit-treadmill.json'), JSON.stringify({ h: chosen, lib }))
      say(`（${FIT_DIR}/fit-treadmill.json に書き出した。リポジトリの外）`)
      say()
      continue
    }
    const test = real.get(fold.test!)
    if (!test) continue
    say('| 形 | ① 幅（5 つ） | ② 信号（満たした数） | 合格 | ① の比（接地の割合〔腰〕・上下動・ピッチ・接地の割合〔センサーラン〕・山） | 1秒の値の幅の比（参考、同じ並び） |')
    say('|---|---|---|---|---|---|')
    const res = new Map<string, { wi: Item[]; si: Item[]; v: ReturnType<typeof verdict> }>()
    for (const md of MODELS) {
      const h = md.h === 'fit' ? chosen : md.h === 'snug' ? H_SNUG : null
      const mss = h ? (h === H_SNUG ? cand.get(H_SNUG.name)! : cand.get(h.name)!) : rigid
      const fv = featOf(mss, md.r ? lib : null, md.r, 11)
      const wv = widthsOf(h, md.r ? lib : null, md.r, 21)
      const si = sigItems(fv, test.f)
      const wi = widthItems(wv, test.w)
      const v = verdict(wi, si)
      res.set(md.key, { wi, si, v })
      const one = WKEYS.map((k) => fx(widthOf(wv.one[k.k]) / widthOf(test.w.one[k.k])))
      say(`| ${md.key}：${md.name} | ${v.okW ? '満たす' : '満たさない'} | ${v.nS}/${si.length} | ${v.pass ? '**合格**' : '不合格'} | ${wi.map((x) => fx(x.v / x.r)).join('・')} | ${one.join('・')} |`)
    }
    say()
    const a = res.get('A')!
    const c = res.get('C')!
    const nOk = (x: typeof a) => x.wi.filter((i) => i.ok).length + x.v.nS
    const beats = (Number(a.v.pass) > Number(c.v.pass)) || (a.v.pass === c.v.pass && nOk(a) > nOk(c))
    const line = `${fold.key}：A（合わせた揺れ）は${a.v.pass ? '合格' : '不合格'}、C（雑音だけ）は${c.v.pass ? '合格' : '不合格'}。A は C に${beats ? '勝った' : '勝っていない'}（満たした項目 A ${nOk(a)}・C ${nOk(c)}）`
    summary.push(line)
    say(`- ${line}`)
    say()
    // 結果を見たあとの見立て（合格の決まりには使わない）：5 つの形のどれでも満たさない項目＝揺れ H と残り r では直らないところ
    const all = [...res.values()]
    const never = [...a.wi, ...a.si].map((x) => x.name).filter((n) => all.every((r) => ![...r.wi, ...r.si].find((x) => x.name === n)?.ok))
    say(`- 見立て（結果を見たあと。合格の決まりには使わない）：5 つの形のどれでも満たさない項目 ${never.length} 個：${never.join('・') || 'なし'}`)
    say()
    say('<details><summary>A の項目ごと（仮想・本物）</summary>')
    say()
    say('| 項目 | 仮想 | 本物 | 満たす |')
    say('|---|---|---|---|')
    for (const x of [...a.wi, ...a.si]) say(`| ${x.name} | ${fx(x.v, 3)} | ${fx(x.r, 3)} | ${x.ok ? '○' : '×'} |`)
    say()
    say('</details>')
    say()
  }
  say('## まとめ')
  say()
  for (const l of summary) say(`- ${l}`)
  say('- トレッドミルの 2 つ（T1・T2）は、日と端末（iPhone・Huawei）が同時に変わるので、どちらで合わなかったかは分けられない')
  say('- 見立て（結果を見たあと）：残り r は、本物の歩の形のずれ（大きさ）を、仮想の歩の長さに引き伸ばして足すので、本物の歩の長さのばらつき（ピッチのゆれ）は仮想に入らない。どの形でもピッチの幅が足りないのは、このためと見られる（確かめていない）。5 つの形のどれでも満たさない信号の項目は、揺れではなく、仮想の体の動き（研究データの人・Blender のお腹の皮膚）と本人の体の動きの違いの見込み')
  const anyPass = summary.some((l) => l.includes('A（合わせた揺れ）は合格'))
  say(anyPass
    ? '- 合格した日があった。合格した日の組と、雑音だけに勝ったかを見て、⑤ で使うかを決める（計画書の直し④）'
    : '- **本物の揺れには合わせられなかった**（計画書の直し④の決まり：3 つの日の組のどれでも、合わせた揺れ〔A〕は合格の線に届かなかった）。⑤ はいまの段（仮）のまま流し、5 の「本人の幅に合わせた形」（1秒ごとのゆれを足す）で (c) を出す')
  say(`- かかった時間 ${fx((Date.now() - t0) / 60000, 1)} 分`)
  say()
  writeFileSync('sim/result-wobble-fit.md', lines.join('\n') + '\n')
  expect(people.length).toBeGreaterThan(0)
}, 6 * 3600_000)
