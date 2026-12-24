// 仮想実験 ⑤ の本番：腰スマホの付け方のずれ（計画 sim/plan-blender-mount.md。数え方は「読み方（その2）」、結果を見る前に決めた）
//   秒速 2.5m は 256 通り × 28 人、3.5・4.5m は 64 通り × 28 人。揺れは、本物に合わせられなかったので（直し④）、いまの段（仮）のまま
// 段（SHIFT_STAGE）：
//   run：人 × 速さを1つずつ取って流し、まとめを SHIFT_DIR（リポジトリの外）に書く。いくつも並べて動かせる（取った印のフォルダで重ならない。終わったものは飛ばす）
//   report：まとめを読んで (a)(b)(c) を出す（sim/result-blender-mount-shift.md）
// 動かし方：RBDS_DIR=… SHIFT_STAGE=run npx vitest run --config sim/vitest.config.ts sim/blender-mount-shift.sim.ts（並べるときは同じものを別に動かす）
import { expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BIN, NO_SHIFT, TREATS, combos, listIds, loadPerson, type Combo } from './mount-lib'
import { runCombo } from './mount-app'
import { summarize, type ComboRec } from './mount-shift'
import { shiftReport } from './mount-shift-report'

const RBDS = process.env.RBDS_DIR
const STAGE = process.env.SHIFT_STAGE ?? 'run'
export const SHIFT_DIR = process.env.SHIFT_DIR ?? join(homedir(), 'Developer/research-data/blender/mount-shift')
// SHIFT_N：試しに流すときだけ、組み合わせの数を減らす（同じ並びの先頭の n 通り。結果の文書には使わない）
const TRY_N = process.env.SHIFT_N ? Number(process.env.SHIFT_N) : null
export const SIZE: Record<string, { n: number; seed: number }> = { '25': { n: 256, seed: 20261209 }, '35': { n: 64, seed: 20261210 }, '45': { n: 64, seed: 20261210 } }
const combosAt = (sp: string) => combos(SIZE[sp].n, SIZE[sp].seed).slice(0, TRY_N ?? undefined)

it(`付け方のずれの本番（${STAGE}）`, () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const ids = process.env.MOUNT_IDS ? process.env.MOUNT_IDS.split(',') : listIds(RBDS)
  const speeds = (process.env.MOUNT_SPEEDS ?? '25,35,45').split(',')
  if (STAGE === 'run') {
    mkdirSync(join(SHIFT_DIR, 'claims'), { recursive: true })
    // 重いもの（秒速 2.5m）から取る
    const jobs = speeds.flatMap((sp) => ids.map((id) => ({ id, sp }))).sort((a, b) => SIZE[b.sp].n - SIZE[a.sp].n)
    let done = 0
    for (const { id, sp } of jobs) {
      const out = join(SHIFT_DIR, `${id}T${sp}.json`)
      if (existsSync(out)) continue
      try {
        mkdirSync(join(SHIFT_DIR, 'claims', `${id}T${sp}`))
      } catch {
        continue // ほかの流れが取った
      }
      const p = loadPerson(RBDS, id, sp)
      const n = Number(id.slice(4))
      const t0 = Date.now()
      const ns = summarize('none', runCombo(p, NO_SHIFT, n * 10 + Number(sp[0])), n * 10 + 7)
      const cs: Combo[] = combosAt(sp)
      const recs: ComboRec[] = cs.map((c, i) => summarize(c.key, runCombo(p, c, n * 10_000_000 + Number(sp) * 100_000 + i * 10_000), n * 1000 + i))
      writeFileSync(out, JSON.stringify({ id, sp, sec: (Date.now() - t0) / 1000, none: ns, combos: recs }))
      done++
    }
    expect(done).toBeGreaterThanOrEqual(0)
    return
  }
  if (STAGE === 'report') {
    const files = readdirSync(SHIFT_DIR).filter((f) => /^RBDS\d{3}T\d\d\.json$/.test(f))
    const data = files.map((f) => JSON.parse(readFileSync(join(SHIFT_DIR, f), 'utf8')) as { id: string; sp: string; sec: number; none: ComboRec; combos: ComboRec[] })
    const md = shiftReport(data, combosAt, TREATS.map((t) => t.k))
    writeFileSync(process.env.SHIFT_OUT ?? 'sim/result-blender-mount-shift.md', md)
    expect(data.length).toBeGreaterThan(0)
  }
}, 48 * 3600_000)
