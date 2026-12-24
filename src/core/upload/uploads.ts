// 記録を送るしくみの、端末の側の入れ物（順番待ちと送る鍵は localStorage）と、画面へ知らせる口。
// 送る鍵がある端末でだけ、走り終わった記録を順番待ちに入れる（鍵がなければ何もしない）。
// 記録の中身は入り口ごとに持っているので、入り口が registerUploadSource で取り出し方と、端末に残っている記録の一覧を渡す
import { packJson, packPieces } from './pack'
import { addEntry, backfillEntries, entryId, flushQueue, logsToPrune, resetWaits, type LocalLog, type UploadEntry, type UploadPayload } from './queue'
import { sendRun } from './send'
import { IN_LAB } from '../lab'
import { appShape, isStoreApp } from '../appShape'

const LIST_KEY = 'rfc.uploads'
const KEY_KEY = 'rfc.uploadKey'

// テスト期間だけの、送る鍵の既定（Vercel の UPLOAD_KEY と同じ）。鍵を入れていない端末でも、走り終わったら自動で送る。
// ホーム画面のアプリと Safari のタブは localStorage が別なので、鍵を入れ忘れた側の記録が送られなかったことがある。
// この既定を使うのは、テスト用のページ（/lab/）と、検証用の全コマ記録（?full=1。カメラ版の答えつきの記録で使う）で開いたときだけ
// （本人の決め 2026-11-19：紹介動画のショートで見る人が増え、ふつうのアプリ〔/〕を使ったほかの人の記録が、断りなく届かないように）。
// ふつうのアプリで送るのは、手で鍵を入れた端末だけ。
// 同じブラウザでは / と /lab/ の端末の記録は共通なので、本人が / で走った記録も、/lab/ を開いたときに送る（開いたときに直近14日を入れる）。
// ほかの人に使ってもらう前に、必ず null にする（Vercel の UPLOAD_KEY も変える）。手で入れた鍵があれば、そちらを使う
export const TEST_UPLOAD_KEY: string | null = 'run'

// 端末に残す走りの記録の数（テスト期間の決まり）。どの入り口の記録も合わせて、新しいものからこの数を残し、
// それより古いものは Mac へ送れたものだけ消す（送れていない記録は、いくつあっても消さない）。
// 腰スマホとセンサーを同時に使った走りは、記録が2本（スマホ版とセンサー）になる。
// ほかの人に使ってもらうときの決まり（何本残すか・送らない人の記録をどうするか）は、あとで決める
export const KEEP_RUNS = 20

interface UploadSource {
  load: (logId: string) => Promise<UploadPayload | undefined>
  list?: () => Promise<Omit<LocalLog, 'kind'>[]> // 端末に残っている記録（まだ順番待ちにないものを、開いたときに入れる。残す数を数える）
  remove?: (logId: string) => Promise<void> // 端末から記録を消す（KEEP_RUNS を超えて、送れたものだけ）
}
const sources = new Map<string, UploadSource>()
export const registerUploadSource = (kind: string, load: UploadSource['load'], list?: UploadSource['list'], remove?: UploadSource['remove']) => {
  sources.set(kind, { load, list, remove })
}

// Mac から取り込んだ前の記録（core/history.ts）の印。`${kind}:${logId}` の一覧（localStorage）。
// 取り込んだ記録は、もう Mac にあるものなので送らない：開いたときに順番待ちへ入れない・「この記録を送る」も出さない・
// 端末に残す数（KEEP_RUNS）にも数えず、消しもしない。端末にもとの記録があるもの（ここで走ったもの）には付けない（history.ts）
const IMPORTED_KEY = 'rfc.imported'
const importedSet = () => new Set(read<string[]>(IMPORTED_KEY, []))
export const isImported = (kind: string, logId: string) => importedSet().has(entryId(kind, logId))
export function markImported(ids: string[]) {
  if (!ids.length) return
  write(IMPORTED_KEY, [...new Set([...read<string[]>(IMPORTED_KEY, []), ...ids])])
  changed()
}
// 取り込んだ記録を除く（開いたときに入れる一覧・残す数を数える一覧から）
export const withoutImported = (logs: LocalLog[], imported: Set<string>) => logs.filter((l) => !imported.has(entryId(l.kind, l.logId)))

// 端末に残っている記録（入り口ごとの一覧をまとめたもの）。読めない入り口は飛ばす。Mac から取り込んだ記録は入れない
async function localLogs(): Promise<LocalLog[]> {
  const logs: LocalLog[] = []
  for (const [kind, s] of sources) {
    if (!s.list) continue
    try {
      for (const l of await s.list()) logs.push({ ...l, kind })
    } catch {
      /* 記録を読めない入り口は飛ばす */
    }
  }
  return withoutImported(logs, importedSet())
}

// KEEP_RUNS より古く、Mac へ送れた記録を端末から消す。消し方を持たない入り口の記録は消さない
let pruning: Promise<void> | null = null
export function pruneSentLogs(): Promise<void> {
  pruning ??= (async () => {
    for (const l of logsToPrune(await localLogs(), getList(), KEEP_RUNS)) {
      try {
        await sources.get(l.kind)?.remove?.(l.logId)
      } catch {
        /* 消せなければ、次の機会に */
      }
    }
  })().finally(() => {
    pruning = null
  })
  return pruning
}

const read = <T>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
const write = (key: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* 保存できない環境では何もしない */
  }
}

export interface UploadView {
  list: UploadEntry[]
  hasKey: boolean // 送る鍵がある（手で入れた鍵か、テスト期間の既定）
  manualKey: boolean // 手で入れた鍵がある
  sending: string | null // 送っている記録の id
  pct: number // 送っている記録の進み（%）
}

let sending: string | null = null
let pct = 0
const listeners = new Set<() => void>()
let view: UploadView = { list: [], hasKey: false, manualKey: false, sending: null, pct: 0 }
const changed = () => {
  view = { list: getList(), hasKey: !!getUploadKey(), manualKey: !!getStoredUploadKey(), sending, pct }
  listeners.forEach((f) => f())
}
export const subscribeUploads = (f: () => void) => {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
// useSyncExternalStore 用。変わったときだけ別のものを返す
export const uploadView = () => view

const getList = () => read<UploadEntry[]>(LIST_KEY, [])
const setList = (list: UploadEntry[]) => {
  write(LIST_KEY, list)
  changed()
}

// 手で入れた鍵
const getStoredUploadKey = () => read<string | null>(KEY_KEY, null)
// 送るときに使う鍵：手で入れた鍵、なければテスト期間の既定
// 開発用に作った iPhone アプリ（build.sh で作り、本人の iPhone にだけ入れるもの。WebHost.swift が window.__rfcApp.lab を true にする）も、
// ふつうのページ（/）のまま既定の鍵で送る（2026-12-07 本人：「自動で送られるようにしてほしい」。アプリは / で開くので、鍵を入れていない
// アプリの腰スマホの走りが届かなかった）。
// App Store に出すアプリは、手で入れた鍵があっても送らない（記録を端末の外に出さない。2026-12-19 本人の決め）。
// 鍵がないので、順番待ちにも入れず、送る画面（UploadPanel・UploadState）も出ない
const TEST_PAGE = () => IN_LAB || appShape() === 'devApp' || (typeof location !== 'undefined' && new URLSearchParams(location.search ?? '').get('full') === '1')
export const getUploadKey = () => (isStoreApp() ? null : getStoredUploadKey() || (TEST_PAGE() ? TEST_UPLOAD_KEY : null))
// 空にすると、手で入れた鍵を消す（テスト期間の既定に戻る）
export function setUploadKey(key: string | null) {
  write(KEY_KEY, key?.trim() || null)
  write(LIST_KEY, resetWaits(getList()))
  changed()
  void flushUploads(true)
}

export const findUpload = (kind: string, logId: string) => view.list.find((e) => e.id === entryId(kind, logId))

// 走り終わったら呼ぶ。鍵がなければ何もしない。入れたらすぐ送ってみる
export function queueUpload(kind: string, logId: string, startedAt: number) {
  if (!getUploadKey() || isImported(kind, logId)) return
  setList(addEntry(getList(), kind, logId, startedAt))
  // 送っている途中に入れたもの（走りの記録を送っている間に答えたきつさなど）は、いまの分が終わってから送る
  if (running) void running.then(() => flushUploads(), () => flushUploads())
  else void flushUploads()
}

let running: Promise<void> | null = null
// 送れるものを送る。同時に2つは動かさない。電波がないと分かっているときは何もしない（つながったら online で呼ぶ）
export function flushUploads(force = false): Promise<void> {
  const key = getUploadKey()
  if (!key || running || (typeof navigator !== 'undefined' && navigator.onLine === false)) return running ?? Promise.resolve()
  running = flushQueue(
    {
      getList,
      setList,
      load: async (e) => {
        // Mac から取り込んだ記録は送らない（順番待ちに入らないはずだが、念のため。送れないものとして片付ける）
        if (isImported(e.kind, e.logId)) return undefined
        const load = sources.get(e.kind)?.load
        // 取り出し方が分からないだけのときは「消えた」にしない
        if (!load) throw new Error(`記録の取り出し方がありません（${e.kind}）`)
        return load(e.logId)
      },
      pack: (data) => packJson(data),
      packPieces: (pieces) => packPieces(pieces),
      send: (pathname, p, onProgress) => sendRun(pathname, p, key, onProgress),
      now: () => Date.now(),
      onSending: (id, p) => {
        sending = id
        pct = p ?? 0
        changed()
      },
    },
    force,
  ).finally(() => {
    running = null
    // 送れたら、残す数より古い記録を消す
    void pruneSentLogs()
  })
  return running
}

// 端末に残っている記録のうち、まだ順番待ちにないものを入れる（このしくみの前の記録や、鍵がなかったときの記録も送るため）。
// 送れたもの・消えたものは入れ直さない
export async function backfillUploads(now = Date.now()): Promise<void> {
  if (!getUploadKey()) return
  const logs = await localLogs()
  const before = getList()
  const after = backfillEntries(before, logs, now)
  if (after !== before) setList(after)
}

// アプリを開いたときに1回呼ぶ。端末に残っている記録を入れてから送る。電波がつながったとき・画面に戻ったときに送り直す
let started = false
export function startUploads() {
  changed()
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('online', () => void flushUploads())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushUploads()
  })
  void backfillUploads().then(() => flushUploads())
}
