import { WAIST_SIT } from '../sensor/params'
import { labBaseLine, labBaseOf, labChangeTable, labLog, labMedian, labRow, labSeconds, labStepName, labValueNote, labValueTable, type LabBase, type LabRow, type LabSecond } from './labValues'
import { SPEED_GATES } from './speed'
import { phoneWearNote } from './log'
import { baroTable } from './baro'

// ふつうのアプリ（/ 。/lab/ ではない）で外を走り、腕時計（スマートバンド）の時刻で「18:06 から1分 腰を落とす」のように
// 自分で区間を決めて崩した記録を、あとから言った時刻で切って、区間ごとの値の表を出す（npm run grade -- <rfc-phone-….json> --at "…"）。
// 値の出し方と表は、答えつきの記録（/lab/）の採点と同じ labValues.ts を使う。
//
// 時刻の書き方：「時:分=名前」をカンマで並べる。例 "18:06=sitmid,18:09=bouncy"
//   ・秒も書ける（18:06:30）。終わりも書ける（18:06-18:07=sitmid）。終わりがなければ AT_DEFAULT_SEC 秒
//   ・時刻は Mac の時刻の決まり（日本の時刻）で読む。日付は記録から決める（夜中の 0 時をまたいだ走りも、記録の中に入る日を選ぶ）
//   ・名前は答えつきの記録の key（sitlight・sitmid・sitdeep・bouncy・over・hunch・open など。drill.ts の LAB_STEPS）なら同じ名前で出す。
//     ほかの言葉はそのまま名前にする
//
// 秒の選び方：
//   区間：区間の両端の AT_TRIM_SEC 秒を除いた秒のうち、アプリが判定した秒（記録の vCadence がある秒）
//   ふつう（全体）：どの区間にも（両端の AT_TRIM_SEC 秒も含めて）入らない秒のうち、アプリが判定した秒。
//     判定した秒は、アプリの基準（走り始めの HIP_REF の間）ができたあとで、走っていて、付け方の問題がなく、
//     外では GPS の速さで止めていない秒なので、走り始め・止まった秒・速さが外れた秒は入らない
//   直前のふつう：区間の始まりの AT_TRIM_SEC 秒前から、さかのぼって AT_LOCAL_SEC 秒の間の、ふつう（全体）の秒。
//     外では道や速さが少しずつ変わるので、すぐ前の走りとも比べる
//   --speed-all（speedAll）：アプリが GPS の速さだけを理由に判定しなかった秒（AT_SPEED_ALL_GATES）も、区間・ふつうの両方で使う。
//     腰を落とす・弾む区間は遅くなりやすく、速さが基準から外れて秒の多くが抜けるため。
//     アプリは、基準ができたあと・走っている・付け方の問題がない秒にだけ速さの理由を付ける（analyzer.ts）ので、
//     止まった秒・基準の前・付け方の問題のある秒は、これでも入らない。速さの理由が付いた秒にも、ピッチ・有効接地時間・上下動・
//     ブレーキ・腰の沈み込みの値と生の値は記録に残っている（2026-12-03・11-26 の外の記録で確かめた）

export const AT_DEFAULT_SEC = 60 // 終わりを書かなかった区間の長さ（秒）
// 区間の両端で除く秒。腕時計とスマホの時計のずれ（数秒）、合図を見てから崩す・戻すまでの移り変わり、
// 1秒ごとの値の窓（アプリの値は直近4秒、接地の割合と山は WAIST_SIT.window の6秒）が区間の値に入れ替わる時間を合わせて見込む
export const AT_TRIM_SEC = 10
export const AT_LOCAL_SEC = 120 // 直前のふつうの長さ（秒）
// 判定した秒がこれより少ない区間・直前のふつうは注意を出す（1分の区間から両端を除いた 40 秒の半分）
export const AT_MIN_SEC = 20
// --speed-all で足す、速さで判定を止めた理由（log.ts の gate の列。SPEED_GATES）：GPS が取れない・遅い・速い。
// noBase（速さの基準を作れなかった）は、区間の速さを比べる相手がないので足さない
export const AT_SPEED_ALL_GATES = ['noGps', 'slow', 'fast'] as const

export interface AtSegment {
  key: string
  name: string
  text: string // 書いたままの区間（表に出す）
  start: number // ふつうの時刻 ms
  end: number
  known: boolean // 答えつきの記録の key か
}

// "18:06" "18:06:30" を、その日の 0 時からの [時, 分, 秒] に。読めなければ null
export function parseClock(s: string): [number, number, number] | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim())
  if (!m) return null
  const [h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
  return h < 24 && mi < 60 && se < 60 ? [h, mi, se] : null
}

// 記録の日付を基準に、day 日ずらした日のその時刻（Mac の時刻の決まりで）
const atDay = (ref: number, day: number, [h, m, s]: [number, number, number]) => {
  const d = new Date(ref)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, m, s).getTime()
}

// 記録の始まりの日・前の日・次の日のうち、記録の中にいちばん近い時刻を選ぶ（中にあれば、それ）
function nearestDay(c: [number, number, number], startedAt: number, endedAt: number): number {
  const dist = (T: number) => (T < startedAt ? startedAt - T : T > endedAt ? T - endedAt : 0)
  return [0, 1, -1].map((k) => atDay(startedAt, k, c)).reduce((a, b) => (dist(b) < dist(a) ? b : a))
}

// "18:06=sitmid,18:09-18:10:30=bouncy" を区間に。書き方が違えば Error を投げる
export function parseAt(spec: string, startedAt: number, endedAt: number): AtSegment[] {
  const parts = spec.split(/[,、]/).map((x) => x.trim()).filter(Boolean)
  if (!parts.length) throw new Error('--at に区間がありません。例 --at "18:06=sitmid,18:09=bouncy"')
  const segs = parts.map((text) => {
    const m = /^([^=]+)=(.+)$/.exec(text)
    const [from, to] = m ? m[1].split('-') : []
    const a = from ? parseClock(from) : null
    const b = to === undefined ? null : parseClock(to)
    if (!m || !a || (to !== undefined && !b)) throw new Error(`--at の「${text}」が読めません。「時:分=名前」「時:分:秒=名前」「時:分-時:分=名前」で書いてください`)
    const start = nearestDay(a, startedAt, endedAt)
    let end = start + AT_DEFAULT_SEC * 1000
    if (b) {
      end = atDay(start, 0, b)
      if (end <= start) end = atDay(start, 1, b) // 0 時をまたぐ（23:59-00:01）
    }
    const key = m[2].trim()
    const name = labStepName(key)
    return { key, name, text, start, end, known: name !== key }
  })
  return segs.sort((p, q) => p.start - q.start)
}

// 1秒ごとの値に、判定したか・走っていたか・GPS で止めたかを足す（記録の seconds と同じ並び）
export interface AtSecond extends LabSecond {
  judged: boolean // アプリが判定した秒（vCadence がある）
  running: boolean // 走っていた（ピッチが出た）
  gated: boolean // 外で、GPS の速さで判定を止めた
  speedOnly: boolean // 判定しなかった理由が、GPS の速さ（AT_SPEED_ALL_GATES）だけ
}

export function atSeconds(file: unknown): AtSecond[] {
  const log = labLog(file)
  const sc = log.secondColumns
  const [iv, ic, ig, im] = ['vCadence', 'cadence', 'gate', 'mount'].map((n) => sc.indexOf(n))
  const at = (r: (number | null)[], i: number) => (i < 0 ? null : (r[i] ?? null))
  return labSeconds(file).map((x, i) => {
    const r = log.seconds[i]
    const running = at(r, ic) !== null
    const gated = (at(r, ig) ?? 0) > 0
    const mount = at(r, im) ?? 0
    // vCadence の列がない前の記録は、走っていて・付け方の問題がなく・GPS で止めていない秒を判定した秒とみなす
    const judged = iv >= 0 ? at(r, iv) !== null : running && !gated && mount !== 1 && mount !== 3
    const gate = SPEED_GATES[at(r, ig) ?? 0] ?? null
    const speedOnly = !judged && running && mount === 0 && (AT_SPEED_ALL_GATES as readonly (string | null)[]).includes(gate)
    return { ...x, judged, running, gated, speedOnly }
  })
}

// 区間・ふつう（全体）・直前のふつうの秒に切る
export interface AtCut {
  seg: AtSegment
  all: AtSecond[] // 両端を除いた間の、記録のある秒すべて
  xs: AtSecond[] // そのうち値に使う秒（判定した秒。speedAll なら、速さだけで判定しなかった秒も）
  local: AtSecond[] // 直前のふつう
}

export function cutAt(secs: AtSecond[], segs: AtSegment[], speedAll = false, trimSec = AT_TRIM_SEC): { normal: AtSecond[]; cuts: AtCut[] } {
  const trim = trimSec * 1000
  const use = (x: AtSecond) => x.judged || (speedAll && x.speedOnly)
  const normal = secs.filter((x) => use(x) && !segs.some((s) => x.T >= s.start - trim && x.T < s.end + trim))
  const cuts = segs.map((seg) => {
    const all = secs.filter((x) => x.T >= seg.start + trim && x.T < seg.end - trim)
    const local = normal.filter((x) => x.T >= seg.start - trim - AT_LOCAL_SEC * 1000 && x.T < seg.start - trim)
    return { seg, all, xs: all.filter(use), local }
  })
  return { normal, cuts }
}

// 区間ごとの注意（記録の外・重なり・判定した秒が少ない）
export function atWarnings(cuts: AtCut[], startedAt: number, endedAt: number, trimSec = AT_TRIM_SEC): string[] {
  const w: string[] = []
  cuts.forEach((c, i) => {
    const s = c.seg
    const lenSec = (s.end - s.start) / 1000 - 2 * trimSec
    if (s.end <= startedAt || s.start >= endedAt) {
      w.push(`「${s.text}」は記録の外です（記録は ${clockOf(startedAt)}〜${clockOf(endedAt)}）。時刻か記録のファイルを確かめてください`)
      return
    }
    if (s.start < startedAt || s.end > endedAt) w.push(`「${s.text}」は一部が記録の外です（記録は ${clockOf(startedAt)}〜${clockOf(endedAt)}）`)
    if (lenSec <= 0) w.push(`「${s.text}」は短すぎて、両端の ${trimSec} 秒を除くと秒が残りません`)
    const next = cuts[i + 1]?.seg
    if (next && next.start < s.end) w.push(`「${s.text}」と「${next.text}」が重なっています`)
    const gated = c.all.filter((x) => x.gated).length
    const stopped = c.all.filter((x) => !x.running).length
    const missing = Math.max(0, Math.round(lenSec) - c.all.length)
    if (lenSec > 0 && c.xs.length < AT_MIN_SEC) w.push(`「${s.text}」は値に使った秒が ${c.xs.length} 秒だけです（${AT_MIN_SEC} 秒より少ない。GPS で止めた秒 ${gated}・走っていないと見た秒 ${stopped}・記録のない秒 ${missing}）。値はあてになりません`)
    if (c.local.length < AT_MIN_SEC) w.push(`「${s.text}」の直前のふつうは ${c.local.length} 秒だけです（${AT_MIN_SEC} 秒より少ない）。直前のふつうとの比べはあてになりません`)
  })
  return w
}

const pad = (n: number) => String(n).padStart(2, '0')
export const clockOf = (T: number) => {
  const d = new Date(T)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// 表（Markdown）。path は記録のファイル（表に出すだけ）
export function atReport(file: unknown, spec: string, path = '', o: { speedAll?: boolean } = {}): string {
  const speedAll = !!o.speedAll
  const log = labLog(file)
  const secs = atSeconds(file)
  const iw = log.secondColumns.indexOf('wallMs')
  const endedAt = log.seconds.length && iw >= 0 ? (log.seconds[log.seconds.length - 1][iw] as number) : log.startedAt
  const segs = parseAt(spec, log.startedAt, endedAt)
  const { normal, cuts } = cutAt(secs, segs, speedAll)
  const outdoor = log.where === 'outdoor'
  const out: string[] = []
  const p = (s = '') => out.push(s)
  const day = new Date(log.startedAt)
  p(`# 時刻で区間を決めた記録の採点（${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())} ${clockOf(log.startedAt)} に始めた記録）`)
  p()
  if (path) p(`- 記録: \`${path}\`（${outdoor ? '外' : 'トレッドミル'}、${clockOf(log.startedAt)}〜${clockOf(endedAt)}${phoneWearNote(log) ? `、${phoneWearNote(log)}` : ''}）`)
  p(`- 区間: \`--at "${spec}"\`。時刻は Mac の時刻の決まりで読み、日付は記録から決めた。終わりを書かなかった区間は ${AT_DEFAULT_SEC} 秒`)
  p(`- 区間の両端の ${AT_TRIM_SEC} 秒は除いた（腕時計とスマホの時計のずれ・崩し始めと戻すまで・値の窓の入れ替わり。AT_TRIM_SEC）`)
  p(speedAll
    ? `- **使った秒：--speed-all**。アプリが判定した秒と、GPS の速さ（${AT_SPEED_ALL_GATES.join('・')}）だけを理由に判定しなかった秒（区間・ふつうの両方）。止まった秒・アプリの基準ができる前・付け方の問題のある秒は使わない。速さが変わると、ほかの値も速さで変わる（下の速さの列を見る）`
    : `- **使った秒：アプリが判定した秒だけ**（アプリの基準ができたあと・走っている・付け方の問題がない・${outdoor ? 'GPS の速さで止めていない' : 'トレッドミル'}）。GPS の速さで止めた秒も使うときは \`--speed-all\``)
  p()
  const warn = atWarnings(cuts, log.startedAt, endedAt)
  if (unknownKeys(segs).length) warn.push(`答えつきの記録の key ではない名前（そのまま名前にした）：${unknownKeys(segs).join('・')}`)
  for (const w of warn) p(`- 注意: ${w}`)
  if (warn.length) p()
  p('## 区間と秒')
  p()
  // GPS の速さ（使った秒の真ん中）：区間と直前のふつう。崩して遅くなったかを見る
  const kmh = (xs: AtSecond[]) => labMedian(xs.map((x) => x.kmh))
  const f1 = (x: number | null) => (x === null ? '—' : x.toFixed(1))
  const kmhDiff = (a: number | null, b: number | null) => (a === null || b === null || !b ? '—' : `${a >= b ? '+' : '−'}${Math.abs((a / b - 1) * 100).toFixed(1)}%`)
  p(`| 区間 | 名前 | 時刻 | 見た秒（両端を除く） | 使った秒 | うち速さだけで判定しなかった秒 | 走っていないと見た秒 | GPS で止めた秒 | 直前のふつうの秒（${AT_LOCAL_SEC} 秒の間） |${outdoor ? ' 速さ km/h（区間・直前のふつう・変わり） |' : ''}`)
  p(`|---|---|---|---|---|---|---|---|---|${outdoor ? '---|' : ''}`)
  for (const c of cuts) {
    const s = c.seg
    const len = Math.max(0, Math.round((s.end - s.start) / 1000 - 2 * AT_TRIM_SEC))
    const [a, b] = [kmh(c.xs), kmh(c.local)]
    p(`| ${s.text} | ${s.name} | ${clockOf(s.start)}〜${clockOf(s.end)} | ${len} | ${c.xs.length} | ${c.xs.filter((x) => !x.judged).length} | ${c.all.filter((x) => !x.running).length} | ${c.all.filter((x) => x.gated).length} | ${c.local.length} |${outdoor ? ` ${f1(a)}・${f1(b)}・${kmhDiff(a, b)} |` : ''}`)
  }
  p(`| ふつう（全体） | — | 区間とその両端 ${AT_TRIM_SEC} 秒の外 | — | ${normal.length} | ${normal.filter((x) => !x.judged).length} | — | — | — |${outdoor ? ` ${f1(kmh(normal))} |` : ''}`)
  p()
  p(`値は1秒の値の真ん中。${labValueNote(outdoor, secs.some((x) => x.sinkCm !== null))}`)
  p()
  const base = labBaseOf(normal, `区間の外のふつう（${speedAll ? '--speed-all の秒' : 'アプリが判定した秒'}）`)
  if (!base) {
    p('比べる相手（ふつう）の秒がない。')
    p()
  } else {
    p(labBaseLine(base, outdoor))
    p()
  }
  const locals = cuts.map((c) => labBaseOf(c.local, '直前のふつう'))
  const segSec = (c: AtCut) => (c.seg.end - c.seg.start) / 1000
  const label = (c: AtCut) => `${c.seg.name}（${clockOf(c.seg.start).slice(0, 5)}）`
  // 区間の行（ふつう〔全体〕を基準に。near は直前のふつう）と、直前のふつうの行
  const rows: LabRow[] = cuts.map((c) => labRow(label(c), 'drill', segSec(c), c.xs, base, c.local))
  const localRows: LabRow[] = cuts.map((c) => labRow(`直前のふつう（${label(c)}の前）`, 'normal', AT_LOCAL_SEC, c.local, base, null))
  const normalRow = labRow('ふつう（全体）', 'normal', normal.length, normal, base, null)
  p('### 値（真ん中）')
  p()
  out.push(...labValueTable([normalRow, ...cuts.flatMap((_, i) => [localRows[i], rows[i]])], outdoor))
  p()
  if (base) out.push(...labChangeTable('### ふつう（全体）からの変わり', rows, () => base, outdoor, '直前のふつうから'))
  // 直前のふつうを基準にした変わり（見分けの値・決まりも、直前のふつうの値とばらつきで出し直す）
  const vsLocal = cuts.map((c, i) => labRow(label(c), 'drill', segSec(c), c.xs, locals[i], null))
  out.push(...labChangeTable(`### 直前のふつう（${AT_LOCAL_SEC} 秒）からの変わり`, vsLocal, (i) => locals[i] as LabBase | null, outdoor))
  p('見分けの値：腰落ちで正（接地の割合が増え、山が下がる）、弾むで負。ブレーキは基準との差（m/s）。' +
    `直前のふつうからの変わりの見分けの値・決まりは、直前のふつうの値で出した（ばらつきは、直前のふつうの秒が ${WAIST_SIT.sdMinN} より少ないので決めた値）`)
  p()
  // 気圧計の高さ（iPhone アプリの記録だけ。baro.ts）。区間は書いた時刻のまま（両端は除かない）
  out.push(...baroTable(log, cuts.map((c) => ({ name: label(c), start: c.seg.start, end: c.seg.end }))))
  return out.join('\n')
}

const unknownKeys = (segs: AtSegment[]) => [...new Set(segs.filter((s) => !s.known).map((s) => s.key))]
