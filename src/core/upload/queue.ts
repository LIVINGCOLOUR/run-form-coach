// 記録を送る順番待ち（中身は持たず、どの記録かだけを持つ）。ここは画面や保存先から切り離した計算だけ。
// 走り終わったら入れ、ホームを開いたとき・電波がつながったときなどに、古いものから1件ずつ送る。
// 送れなかったものは待つ間を倍々にのばして（30秒→…→30分）送り直す。鍵が違うと言われたら、鍵を入れ直すまで送らない
import type { Packed } from './pack'

export type UploadState = 'waiting' | 'sent' | 'gone'

export interface UploadEntry {
  id: string // `${kind}:${logId}`
  kind: string // 'phone'（スマホ版）・'camera'（カメラ版）・'sensor'（センサー）・'effort'（腰スマホの走ったあとに答えたきつさ）
  logId: string
  startedAt: number
  state: UploadState // waiting：まだ送れていない。sent：送れた。gone：端末から記録が消えていて送れない
  tries: number // 送ろうとして失敗した回数
  lastTryAt?: number
  sentAt?: number
  pathname?: string // 送った先の名前
  error?: string // 最後に送れなかった理由（画面に出す）
  badKey?: boolean // 送る鍵が違うと言われた
}

export const UPLOAD = {
  firstWaitMs: 30_000, // 1回目の失敗のあと、次に送るまで
  maxWaitMs: 30 * 60_000, // 待つ間の上限
  // 順番待ちに残す数（送れたもの・消えたものから捨てる）。端末に残す記録の数（uploads.ts の KEEP_RUNS）より十分多くする：
  // 送れた印が先に捨てられると、その記録が送れたか分からなくなり、端末から消せなくなる（消さない側に倒れるので、たまり続ける）
  keep: 100,
  backfillDays: 14, // 開いたときに順番待ちに入れる、端末に残っている記録の古さの上限（日）
}

// tries 回失敗したあと、次に送るまでの待ち
export const backoffMs = (tries: number) => (tries <= 0 ? 0 : Math.min(UPLOAD.firstWaitMs * 2 ** (tries - 1), UPLOAD.maxWaitMs))

export const entryId = (kind: string, logId: string) => `${kind}:${logId}`

// 入れる。同じ記録がすでにあれば何もしない（送れたものをもう一度送らない）。多すぎたら、送れた・消えたものの古いものから捨てる
export function addEntry(list: UploadEntry[], kind: string, logId: string, startedAt: number): UploadEntry[] {
  const id = entryId(kind, logId)
  if (list.some((e) => e.id === id)) return list
  return trim([...list, { id, kind, logId, startedAt, state: 'waiting', tries: 0 }])
}

// 端末に残っている記録（入り口ごとの一覧から）
export interface LocalLog {
  kind: string
  logId: string
  startedAt: number
}

// 端末に残っている記録のうち、まだ順番待ちにない新しめのもの（backfillDays 日まで）を入れる。何も入れなければ同じものを返す。
// 順番待ちがいっぱいのとき、送れた・消えたものの一番古いものより古い記録は入れない
// （送ったあと捨てられた記録を、開くたびに入れ直して送り直さないように）
export function backfillEntries(list: UploadEntry[], logs: LocalLog[], now: number): UploadEntry[] {
  const since = now - UPLOAD.backfillDays * 86_400_000
  const done = list.filter((e) => e.state !== 'waiting').map((e) => e.startedAt)
  const floor = list.length >= UPLOAD.keep && done.length ? Math.min(...done) : -Infinity
  let out = list
  for (const l of [...logs].sort((a, b) => a.startedAt - b.startedAt)) {
    if (l.startedAt < since || l.startedAt < floor) continue
    out = addEntry(out, l.kind, l.logId, l.startedAt)
  }
  return out
}

// 端末から消してよい記録：新しいものから keep 本より古く、Mac へ送れた（sent）もの。送れていない記録（待っている・順番待ちにない）は消さない
export function logsToPrune(logs: LocalLog[], list: UploadEntry[], keep: number): LocalLog[] {
  const sent = new Set(list.filter((e) => e.state === 'sent').map((e) => e.id))
  return [...logs]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(Math.max(0, keep))
    .filter((l) => sent.has(entryId(l.kind, l.logId)))
}

function trim(list: UploadEntry[]): UploadEntry[] {
  if (list.length <= UPLOAD.keep) return list
  const done = list.filter((e) => e.state !== 'waiting').sort((a, b) => a.startedAt - b.startedAt)
  const drop = new Set(done.slice(0, list.length - UPLOAD.keep).map((e) => e.id))
  return list.filter((e) => !drop.has(e.id))
}

// いま送るもの（古い順）。force：待つ間を無視する（「今すぐ送る」）。鍵が違うと言われたものは、鍵を入れ直すまで送らない
export function dueEntries(list: UploadEntry[], now: number, force = false): UploadEntry[] {
  return list
    .filter((e) => e.state === 'waiting' && !e.badKey && (force || e.lastTryAt === undefined || now - e.lastTryAt >= backoffMs(e.tries)))
    .sort((a, b) => a.startedAt - b.startedAt)
}

export type SendResult = { ok: true; pathname: string } | { ok: false; error: string; badKey?: boolean }

export function markResult(list: UploadEntry[], id: string, r: SendResult | 'gone', now: number): UploadEntry[] {
  return list.map((e) => {
    if (e.id !== id) return e
    if (r === 'gone') return { ...e, state: 'gone', error: undefined, lastTryAt: now }
    if (r.ok) return { ...e, state: 'sent', sentAt: now, lastTryAt: now, pathname: r.pathname, error: undefined, badKey: undefined }
    return { ...e, tries: e.tries + 1, lastTryAt: now, error: r.error, badKey: r.badKey || undefined }
  })
}

// 鍵を入れ直したら、鍵が違うと言われたもの・待っているものをすぐ送れるようにする
export const resetWaits = (list: UploadEntry[]): UploadEntry[] => list.map((e) => (e.state === 'waiting' ? { ...e, tries: 0, lastTryAt: undefined, badKey: undefined } : e))

// 送り先の名前。runs/<kind>/<書き出しと同じ名前>_<記録の id>.json(.gz)
// Mac の npm run logs は、この名前から .gz と記録の id を外して、書き出しと同じ名前で保存する
// 長い記録を分けて送るときは、記録の id のうしろに -p<何番目>of<いくつ> を付ける（part は 1 から）。npm run logs が全部そろってからつなぐ
// 置き場所は kind の名前のフォルダ。'effort' だけは 'phone' に置く（公開中の api/upload.ts は phone・camera・sensor の3つしか受けない）
export function uploadPathname(kind: string, name: string, logId: string, gzip: boolean, part?: [number, number]): string {
  const base = name.replace(/\.json$/, '')
  const id = logId.replace(/[^A-Za-z0-9-]/g, '-') + (part && part[1] > 1 ? `-p${part[0]}of${part[1]}` : '')
  return `runs/${kind === 'effort' ? 'phone' : kind}/${base}_${id}.json${gzip ? '.gz' : ''}`
}

// 送る記録の中身。name は書き出しのファイル名（rfc-phone-年月日-時分.json など）。
// data：中身そのもの。pieces：長い記録（core/logChunks.ts）。1つの大きな文字列を作らずに、parts 個のファイルの JSON の切れはしを流す
export type DataPayload = { name: string; data: unknown }
export type UploadPayload = DataPayload | { name: string; parts: number; pieces: (part: number) => AsyncIterable<string> }

export interface FlushDeps {
  getList: () => UploadEntry[]
  setList: (list: UploadEntry[]) => void
  load: (e: UploadEntry) => Promise<UploadPayload | undefined>
  pack: (data: unknown) => Promise<Packed>
  packPieces?: (pieces: () => AsyncIterable<string>) => Promise<Packed>
  send: (pathname: string, p: Packed, onProgress?: (pct: number) => void) => Promise<SendResult>
  now: () => number
  onSending?: (id: string | null, pct?: number) => void
}

// 送れるものを古い順に1件ずつ送る。鍵が違うと言われたら、そこでやめる（ほかのものも同じ鍵で送るので）
export async function flushQueue(deps: FlushDeps, force = false): Promise<void> {
  const ids = dueEntries(deps.getList(), deps.now(), force).map((e) => e.id)
  try {
    for (const id of ids) {
      // 送っている間に順番待ちが変わることがあるので、毎回読み直す
      const e = deps.getList().find((x) => x.id === id)
      if (!e || e.state !== 'waiting' || e.badKey) continue
      deps.onSending?.(id, 0)
      let r: SendResult | 'gone'
      try {
        const p = await deps.load(e)
        if (!p) r = 'gone'
        else if ('pieces' in p) {
          // 分けたファイルを順に送る。前に送れたファイルは「もうある」で送れたことになる
          r = { ok: false, error: '送るものがありません' }
          for (let k = 0; k < p.parts; k++) {
            const packed = deps.packPieces ? await deps.packPieces(() => p.pieces(k)) : await deps.pack(JSON.parse(await joinPieces(p.pieces(k))))
            r = await deps.send(uploadPathname(e.kind, p.name, e.logId, packed.gzip, [k + 1, p.parts]), packed, (pct) => deps.onSending?.(id, Math.round((k * 100 + pct) / p.parts)))
            if (!r.ok) break
          }
        } else {
          const packed = await deps.pack(p.data)
          r = await deps.send(uploadPathname(e.kind, p.name, e.logId, packed.gzip), packed, (pct) => deps.onSending?.(id, pct))
        }
      } catch (err) {
        r = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      deps.setList(markResult(deps.getList(), id, r, deps.now()))
      if (r !== 'gone' && !r.ok && r.badKey) break
    }
  } finally {
    deps.onSending?.(null)
  }
}

// 切れはしをつないだ文字列（短い記録とテスト用）
export async function joinPieces(src: AsyncIterable<string>): Promise<string> {
  const xs: string[] = []
  for await (const s of src) xs.push(s)
  return xs.join('')
}
