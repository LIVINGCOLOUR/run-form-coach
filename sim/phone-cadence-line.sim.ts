// 仮想実験：腰スマホのピッチの声の線（走り始めの自分からの下がり、%）を、使う人が動かせるようにしたとき、動かしてよい幅はどこまでか
//   ふつうは 5%（Heiderscheit 2011。params.ts の PHONE_LIMITS.cadence）。2026-12-21 本人の決めで、ホームの「ピッチの声」で動かせるようにする
//   ① 外れた声：ふつうの走りを、線を変えてアプリと同じ声のしくみに通し、ピッチの声を数える
//   ② 見つける力：ふつうの走りの1秒ごとのピッチに、作った下がり（90秒）を掛けて、声が出たか
//   通し方と道具は sim/phone-contact-cue.sim.ts と同じ（sim/phone-contact-cue-lib.ts）。src/ は変えない
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-cadence-line.sim.ts（結果は sim/result-phone-cadence-line.md。手で直さない）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。記録はリポジトリに入れない（結果には数のまとめだけ）
import { it } from 'vitest'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PHONE_LIMITS, PHONE_SUSTAIN } from '../src/modes/phone/params'
import { RUNS, listOutdoor, loadRun, mean, quantile } from './phone-cadence-speed-lib'
import { contactSeries, drillSections, labSections, readLog, replayContact, replayCue, type CSec, type Section } from './phone-contact-cue-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-phone-cadence-line.md'
const LINES = [3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10]
const DROPS = [3, 4, 5, 6, 7, 8, 10, 12] // 作ったピッチの下がり（%）
const BLOCK = 90 // 作った下がりの長さ（秒）
const EVERY = 240 // 作った下がりの間隔（秒）
const GUARD = 20 // わざと崩した区間・戻す区間のあと、この秒はふつうと数えない
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—')

interface Run { name: string; outdoor: boolean; secs: CSec[]; contact: (number | undefined)[]; sections: Section[] }

function drillFor(file: string, ms: { t: number }[]): Section[] {
  for (const d of readdirSync(RUNS).filter((x) => /^drill-.*\.json$/.test(x))) {
    const ss = drillSections(d, file)
    if (ss.some((s) => s.kind === 'drill' && s.t0 > ms[0].t && s.t0 < ms[ms.length - 1].t)) return ss
  }
  return []
}
const normalAt = (r: Run, t: number) => {
  if (!r.sections.length) return true
  const s = r.sections.find((x) => t >= x.t0 && t < x.t1)
  if (!s || s.kind !== 'normal') return false
  return !r.sections.some((x) => x.kind !== 'normal' && t >= x.t1 && t < x.t1 + GUARD)
}
// ピッチを判定した、ふつうの走りの秒
const judged = (r: Run) => r.secs.filter((s) => s.values.cadence !== undefined && normalAt(r, s.tRaw))

function collect(): Run[] {
  const out: Run[] = []
  const outdoor = new Set(listOutdoor().filter((x) => !x.why).map((x) => x.file))
  for (const file of readdirSync(RUNS).filter((x) => /^rfc-phone-.*\.json$/.test(x)).sort()) {
    const sim = readLog(file).device?.sim
    if (sim !== undefined && sim !== null) continue // 模擬の走り
    const run = loadRun(file)
    if (run.ms.length < 50 * 120) continue
    const gps = outdoor.has(file)
    const { secs } = replayContact(run.ms, gps ? run.gps : null)
    const lab = labSections(run.events)
    const r: Run = { name: run.name, outdoor: gps, secs, contact: contactSeries(secs), sections: lab.length ? lab : drillFor(file, run.ms) }
    if (judged(r).length >= 30) out.push(r)
  }
  return out
}

// 作った下がりの区間に入る秒か。区間はピッチの基準ができた秒から数える
const blockOf = (t: number, t0: number) => {
  const k = Math.floor((t - t0) / EVERY)
  return t >= t0 && t - t0 - k * EVERY >= EVERY - BLOCK ? k : null
}

it('ピッチの声の線を動かす幅', () => {
  const runs = collect()
  const L: string[] = ['# 腰スマホのピッチの声の線を、どこまで動かしてよいか（仮想実験）', '', 'sim/phone-cadence-line.sim.ts が書き出したもの。手で直さない。', '',
    '## 先に決めたこと（数を出す前に書いた）', '',
    `- 線：${LINES.join('・')}%（ふつうは ${PHONE_LIMITS.cadence.cue}%。Heiderscheit 2011）。声のしくみはアプリのまま（6秒の平均、線の外に ${PHONE_SUSTAIN} 秒続いたら、など）。腰の沈み（接地）を判定するかの 5% と、点数の線は動かさない。`,
    '- **下の端**：ふつうの走りのピッチの声が、合わせて10分あたり 0.1 回以下で、どの走りも10分あたり 0.5 回以下の線のうち、いちばん低いもの（接地の声の仮想実験と同じ合格）。ただし満点の線（full 3%）より上。',
    `- **上の端**：作った下がり −10%（${BLOCK}秒）を、どの走りでも 90% 以上で見つける線のうち、いちばん高いもの。Heiderscheit 2011 が試した下げ幅が −5% と −10% なので、−10% を見逃す線は選ばせない。`, '',
    '## ① ふつうの走りで出たピッチの声（回）', '',
    `| 走り | 判定した分 | ${LINES.map((x) => `${x}%`).join(' | ')} | 1秒の下がり：真ん中・99%・最大（%） |`, `|---|---|${LINES.map(() => '---').join('|')}|---|`]
  const total = LINES.map(() => 0)
  const worst = LINES.map(() => 0)
  let min = 0
  for (const r of runs) {
    const j = judged(r)
    const m = j.length / 60
    min += m
    const byT = new Map(r.secs.map((s) => [s.t, s.tRaw]))
    const n = LINES.map((x) => replayCue(r.secs, r.contact, PHONE_LIMITS.contact.cue, x).cadence.filter((t) => normalAt(r, byT.get(t) ?? NaN)).length)
    n.forEach((v, i) => {
      total[i] += v
      if (m >= 5) worst[i] = Math.max(worst[i], (v / m) * 10)
    })
    const vs = j.map((s) => s.values.cadence!)
    L.push(`| ${r.name}（${r.outdoor ? '外' : 'トレッドミル'}） | ${f1(m)} | ${n.join(' | ')} | ${f1(quantile(vs, 0.5))}・${f1(quantile(vs, 0.99))}・${f1(Math.max(...vs))} |`)
  }
  L.push(`| **合わせて** | ${f1(min)} | ${total.join(' | ')} | |`, `| 10分あたり | | ${total.map((v) => ((v / min) * 10).toFixed(2)).join(' | ')} | |`, `| いちばん多い走り（5分以上）の10分あたり | | ${worst.map((v) => v.toFixed(2)).join(' | ')} | |`, '')

  L.push('## ② 作った下がりで声が出た割合（出た区間／区間）', '', `ふつうの走りだけの記録（わざとの区間がないもの）の1秒ごとのピッチに、作った下がりを ${EVERY} 秒ごとに ${BLOCK} 秒かけた。もとの走りのゆれはそのまま残る。`, '', `| 下がり | ${LINES.map((x) => `${x}%`).join(' | ')} |`, `|---|${LINES.map(() => '---').join('|')}|`)
  const plain = runs.filter((r) => !r.sections.length)
  const worst10 = LINES.map(() => 1)
  for (const d of DROPS) {
    const cells = LINES.map((line, li) => {
      let hit = 0
      let all = 0
      for (const r of plain) {
        const t0 = r.secs.find((s) => s.refDuty !== null)?.t ?? Infinity
        const secs = r.secs.map((s) => (s.values.cadence !== undefined && blockOf(s.t, t0) !== null ? { ...s, values: { ...s.values, cadence: 100 - (100 - s.values.cadence) * (1 - d / 100) } } : s))
        const cues = replayCue(secs, r.contact, PHONE_LIMITS.contact.cue, line).cadence
        const blocks = new Map<number, number>()
        for (const s of secs) {
          const k = blockOf(s.t, t0)
          if (k !== null && s.values.cadence !== undefined) blocks.set(k, (blocks.get(k) ?? 0) + 1)
        }
        const ks = [...blocks].filter(([, n]) => n >= 60).map(([k]) => k)
        const h = ks.filter((k) => cues.some((t) => blockOf(t, t0) === k)).length
        if (d === 10 && ks.length) worst10[li] = Math.min(worst10[li], h / ks.length)
        hit += h
        all += ks.length
      }
      return `${hit}/${all}`
    })
    L.push(`| −${d}% | ${cells.join(' | ')} |`)
  }
  const low = LINES.find((x, i) => x > PHONE_LIMITS.cadence.full && (total[i] / min) * 10 <= 0.1 && worst[i] <= 0.5)
  const high = [...LINES].reverse().find((_, i) => worst10[LINES.length - 1 - i] >= 0.9)
  L.push('', '## まとめ', '', `- 下の端（先に決めた合格のいちばん低い線）：${low ?? 'なし'}%。上の端（−10% を見逃さない、いちばん高い線）：${high ?? 'なし'}%。`,
    `- 限り：本人1人の走り（${runs.length}本・${f1(min)}分）だけ。ふつうの走りで出た声が、外れた声なのか、本当にピッチが落ちていたのかは分けていない。作った下がりは1秒ごとの値に掛けただけで、本物の崩れ（数秒かけて下がる）ではない。`,
    `- ふつうの走りのピッチの下がりの真ん中（走りごとの平均）：${f1(mean(runs.map((r) => quantile(judged(r).map((s) => s.values.cadence!), 0.5))))}%。`, '')
  writeFileSync(join(process.cwd(), OUT), L.join('\n'))
}, 600_000)
