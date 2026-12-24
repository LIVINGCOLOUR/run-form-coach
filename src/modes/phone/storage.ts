import { shareFile } from '../../core/exportLog'
import { allRecords, deleteLog, loadLog, loadLogStamps, logChunkReader, PHONE_LOGS, PHONE_SESSIONS, putRecord, writeLogChunk } from '../../core/storage'
import { LogSaver, logPieces, partCount } from '../../core/logChunks'
import type { UploadPayload } from '../../core/upload/queue'
import { PHONE_LOG_PATHS, type PhoneLog, type PhoneWear } from './log'
import { cueStepOf, type CueKnob } from './params'
import { heightOk } from './bodyCadence'
import { effortPayload } from './effort'
import type { PhoneSession, PhoneWhere } from './session'

// スマホ版の結果と調整用の記録。端末の中だけ（IndexedDB）。
// 調整用の記録は、走っている間 60秒ごとに端末へ少しずつ書き出す（core/logChunks.ts。カメラ版と同じしくみ。生の値に上限を置かず、7時間でも残す）。
// 何本残すかは core/upload/uploads.ts の KEEP_RUNS（Mac へ送れたものだけ消す）

// 少しずつ書き出す配列（生の値・1秒ごとの値・GPS）。iPhone アプリの中の計算（native/core.ts）も使うので log.ts に置いた
export { PHONE_LOG_PATHS }

export const savePhoneSession = (s: PhoneSession) => putRecord(PHONE_SESSIONS, s)
export const loadPhoneSessions = () => allRecords<PhoneSession>(PHONE_SESSIONS)
// 走っている間の記録を、少しずつ端末へ書き出すもの（flush を LOG_CHUNK.every 秒ごとに、走り終わりに flush(true)）
export const phoneLogSaver = (log: PhoneLog) => new LogSaver(log, { write: (meta, chunk) => writeLogChunk(meta, chunk, PHONE_LOGS) }, PHONE_LOG_PATHS)
export const deletePhoneLog = (id: string) => deleteLog(PHONE_LOGS, id)

// id がなければ一番新しい記録（かたまりをつないで返す）
export const loadPhoneLog = (id?: string) => loadLog<PhoneLog>(id, PHONE_LOGS)

// 端末に残っている調整用の記録の id と始めた時刻（Mac へ送るしくみが、まだ送っていないものを探すのに使う。走っている途中の記録は入れない）
export const loadPhoneLogStamps = () => loadLogStamps(Date.now(), PHONE_LOGS)

// 調整用の記録をファイルにして渡す（カメラ版と同じ形：{ log, session }）。ファイル名は rfc-phone-年月日-時分.json
export async function exportPhoneLog(logId?: string): Promise<boolean> {
  const r = await logChunkReader<PhoneLog>(logId, PHONE_LOGS)
  if (!r) return false
  const session = (await loadPhoneSessions()).find((s) => s.logId === r.meta.id)
  const parts: string[] = []
  for await (const x of logPieces(r.meta, session, r.get)) parts.push(x)
  return shareFile(new File(parts, phoneLogName(r.meta.startedAt), { type: 'application/json' }))
}

// 書き出しと、Mac へ送る記録（core/upload）の中身。npm run compare にそのまま渡せる形。
// 2時間より長い記録は、2時間ごとのファイルに分けて送る（npm run logs がつなぐ）
export async function phoneLogPayload(logId?: string): Promise<UploadPayload | undefined> {
  const r = await logChunkReader<PhoneLog>(logId, PHONE_LOGS)
  if (!r) return undefined
  const session = (await loadPhoneSessions()).find((s) => s.logId === r.meta.id)
  const parts = partCount(r.meta)
  return { name: phoneLogName(r.meta.startedAt), parts, pieces: (k) => logPieces(r.meta, session, r.get, parts > 1 ? k : undefined) }
}

// 走ったあとに答えたきつさ（effort.ts）の、Mac へ送る中身
export const phoneEffortPayload = async (uploadId: string) => effortPayload(uploadId, await loadPhoneSessions(), phoneLogName)

export function phoneLogName(startedAt: number): string {
  const d = new Date(startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  return `rfc-phone-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`
}

// ホームの「どこで走る？」で選んだ場所。端末に覚えておく（localStorage。使えない環境では外のまま）
const WHERE_KEY = 'rfc.phoneWhere'
export function loadPhoneWhere(): PhoneWhere {
  try {
    return localStorage.getItem(WHERE_KEY) === 'treadmill' ? 'treadmill' : 'outdoor'
  } catch {
    return 'outdoor'
  }
}
export function savePhoneWhere(where: PhoneWhere) {
  try {
    localStorage.setItem(WHERE_KEY, where)
  } catch {
    /* 保存できない環境では何もしない */
  }
}

// ホームと /lab/ の「スマホの位置」で選んだ、腰のどこに付けるか（前・おへその下か、後ろの真ん中か）。端末に覚えておく（localStorage。使えない環境では前のまま）。
// 走るたびに記録に入れる（log.ts の wear）。いまは記録だけで、測り方・線は変えない
const WEAR_KEY = 'rfc.phoneWear'
export function loadPhoneWear(): PhoneWear {
  try {
    return localStorage.getItem(WEAR_KEY) === 'back' ? 'back' : 'front'
  } catch {
    return 'front'
  }
}
export function savePhoneWear(wear: PhoneWear) {
  try {
    localStorage.setItem(WEAR_KEY, wear)
  } catch {
    /* 保存できない環境では何もしない */
  }
}

// ホームの「ピッチの基準値」「腰の沈みの基準値」のつまみの段（−4〜＋4。params.ts の cueLine）。端末に覚えておく（使えない環境ではふつう）
const CUE_KEY: Record<CueKnob, string> = { cadence: 'rfc.phonePitchStep', contact: 'rfc.phoneSinkStep' }
export function loadCueStep(k: CueKnob): number {
  try {
    return cueStepOf(Number(localStorage.getItem(CUE_KEY[k])))
  } catch {
    return 0
  }
}
export function saveCueStep(k: CueKnob, step: number) {
  try {
    localStorage.setItem(CUE_KEY[k], String(step))
  } catch {
    /* 保存できない環境では何もしない */
  }
}
export const loadCueSteps = (): Record<CueKnob, number> => ({ cadence: loadCueStep('cadence'), contact: loadCueStep('contact') })

// 身長（cm。体格と速さの目安との比べ bodyCadence.ts に使う）。端末の中だけ（localStorage）。記録・送る中身には入れない。
// 入れていない・範囲の外なら null（比べない）
const HEIGHT_KEY = 'rfc.phoneHeight'
export function loadPhoneHeight(): number | null {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY))
    return heightOk(v) ? v : null
  } catch {
    return null
  }
}
export function savePhoneHeight(cm: number | null) {
  try {
    if (heightOk(cm)) localStorage.setItem(HEIGHT_KEY, String(cm))
    else localStorage.removeItem(HEIGHT_KEY)
  } catch {
    /* 保存できない環境では何もしない */
  }
}
