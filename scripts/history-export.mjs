// Mac に届いている走りの記録（npm run logs の runs/）から、iPhone アプリなどに取り込む「前の記録」のファイルを1つ作る（src/core/history.ts）。
// 使い方: npm run history:export [-- --runs フォルダ] [--out ファイル]
//   --runs：記録の置き場所（既定は環境変数 RFC_RUNS_DIR、なければ ~/Developer/research-data/runs/）
//   --out：作るファイル（既定は ~/Developer/research-data/history/rfc-history-年月日-時分.json.gz）。リポジトリの中には作らない
// 本人の記録なので、アプリの束やリポジトリには入れない。本人の iPhone に置いて、/lab/ の「Mac から前の記録を取り込む」で入れる（手順は docs/ios-app.md）
// 入れるもの：
//   - カメラ版の結果（rfc-….json の session）。前の作り方の走り姿（Stride.sec がない）は、アプリと同じ計算（src/modes/camera/rebuild.ts の replayStrides）で
//     記録の骨格の点から作り直す（端末では、もとの記録がないと作り直せないため）
//   - 腰スマホの結果（rfc-phone-….json の session）。シミュレータの模擬の走り（log.device.sim）は入れない
//   - センサーの記録の頭（rfc-sensor-….json の log。センサーの値の配列は空にする。結果の画面は頭だけを読む）
// 入れないもの：結果のない記録（走りが始まらなかった）、動画で試した結果、Mac の声の区間（drill-…）、調整用の記録の中身（骨格の点・生の値）
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'rolldown'

const root = resolve(new URL('..', import.meta.url).pathname)
const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const p2 = (n) => String(n).padStart(2, '0')
const stamp = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`
}
const day = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}
const runsDir = resolve(opt('--runs') ?? process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs'))
const out = resolve(opt('--out') ?? join(homedir(), 'Developer/research-data/history', `rfc-history-${stamp(Date.now())}.json.gz`))
if ((out + sep).startsWith(root + sep)) {
  console.error(`作るファイルがリポジトリの中です（${out}）。本人の記録はリポジトリの外に置きます`)
  process.exit(1)
}
if (!existsSync(runsDir)) {
  console.error(`記録の置き場所がありません（${runsDir}）。先に npm run logs で取ってきてください`)
  process.exit(1)
}

// アプリと同じ計算（走り姿の作り直し）と、ファイルの形の名前を、TypeScript から束ねて読む
const tmp = join(root, 'node_modules/.tmp')
mkdirSync(tmp, { recursive: true })
const entry = join(tmp, 'history-export-entry.ts')
writeFileSync(
  entry,
  [`export { replayStrides } from '${join(root, 'src/modes/camera/rebuild.ts')}'`, `export { HISTORY_FORMAT, HISTORY_VERSION, parseHistory } from '${join(root, 'src/core/history.ts')}'`].join('\n'),
)
const bundle = join(tmp, 'history-export.mjs')
await build({ input: entry, platform: 'node', logLevel: 'warn', output: { file: bundle, format: 'esm' } })
const R = await import(pathToFileURL(bundle).href)

const camera = []
const phone = []
const sensor = []
const skipped = [] // [ファイル, わけ]
const seen = new Set()
let rebuilt = 0
let keptOld = 0

const files = readdirSync(runsDir)
  .filter((f) => /^rfc-.*\.json$/.test(f))
  .sort()
for (const f of files) {
  let d
  try {
    d = JSON.parse(readFileSync(join(runsDir, f), 'utf8'))
  } catch (e) {
    skipped.push([f, `読めない（${e instanceof Error ? e.message : e}）`])
    continue
  }
  const log = d?.log
  if (!log || typeof log.id !== 'string') {
    skipped.push([f, '書き出しの形（{ log, session }）ではない'])
    continue
  }
  if (log.device?.sim) {
    skipped.push([f, `シミュレータの模擬の走り（device.sim ${log.device.sim}）`])
    continue
  }
  if (log.mode === 'effort') continue // 走ったあとに答えたきつさ（src/modes/phone/effort.ts）だけのファイル
  const s = d.session
  if (log.mode === 'sensor') {
    if (seen.has(`sensor:${log.id}`)) continue
    seen.add(`sensor:${log.id}`)
    // センサーの値の配列（chunks.paths）を空にして、頭だけにする
    const head = structuredClone(log)
    for (const p of head.chunks?.paths ?? []) {
      const keys = p.split('.')
      let cur = head
      for (const k of keys.slice(0, -1)) cur = cur?.[k]
      if (cur && Array.isArray(cur[keys.at(-1)])) cur[keys.at(-1)] = []
    }
    delete head.chunks
    sensor.push(head)
    continue
  }
  if (!s) {
    skipped.push([f, '結果がない（走りが始まらなかった・短かった）'])
    continue
  }
  if (log.mode === 'phone') {
    if (s.mode !== 'phone') {
      skipped.push([f, '腰スマホの結果の形ではない'])
      continue
    }
    if (seen.has(`phone:${s.id}`)) continue
    seen.add(`phone:${s.id}`)
    phone.push(s)
    continue
  }
  // カメラ版
  if (s.provisionalBaseline) {
    skipped.push([f, '動画で試した結果'])
    continue
  }
  if (seen.has(`camera:${s.id}`)) continue
  seen.add(`camera:${s.id}`)
  const old = Object.values(s.strides ?? {}).some((x) => x && x.sec === undefined)
  if (old) {
    let next = {}
    try {
      next = R.replayStrides(log, s)
    } catch (e) {
      console.warn(`走り姿を作り直せなかった: ${f}（${e instanceof Error ? e.message : e}）`)
    }
    if (Object.keys(next).length) {
      s.strides = next
      rebuilt++
    } else keptOld++
  }
  camera.push(s)
}

const byNew = (a, b) => b.startedAt - a.startedAt
camera.sort(byNew)
phone.sort(byNew)
sensor.sort(byNew)
const file = { format: R.HISTORY_FORMAT, version: R.HISTORY_VERSION, exportedAt: Date.now(), camera, phone, sensor }
const text = JSON.stringify(file)
// アプリと同じ確かめ（形の合わないものがないか）
const check = R.parseHistory(text)
if (check.bad) console.warn(`アプリの確かめで形が合わないものが ${check.bad} 件（取り込むときに飛ばされます）`)
const gz = gzipSync(Buffer.from(text, 'utf8'))
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, gz)

const range = (xs) => (xs.length ? `${day(xs.at(-1).startedAt)} 〜 ${day(xs[0].startedAt)}` : '-')
console.log(`前の記録のファイルを作りました: ${out}（${(gz.length / 1024).toFixed(0)}KB、ほどくと ${(text.length / 1024).toFixed(0)}KB）`)
console.log(`  カメラ版の結果   ${String(camera.length).padStart(3)} 件  ${range(camera)}${rebuilt || keptOld ? `（前の作り方の走り姿を作り直した ${rebuilt} 件${keptOld ? `・作り直せず前のまま ${keptOld} 件` : ''}）` : ''}`)
console.log(`  腰スマホの結果   ${String(phone.length).padStart(3)} 件  ${range(phone)}`)
console.log(`  センサーの記録   ${String(sensor.length).padStart(3)} 件  ${range(sensor)}（頭だけ）`)
console.log(`入れなかったもの ${skipped.length} 件:`)
for (const [f, why] of skipped) console.log(`  ${f}  ${why}`)
console.log(`iPhone アプリの書類のフォルダへ置く（ケーブルでつないで）:`)
console.log(`  xcrun devicectl device copy to --device <iPhone の id> --domain-type appDataContainer --domain-identifier dev.runformcoach.app --source ${out} --destination Documents/${basename(out)}`)
