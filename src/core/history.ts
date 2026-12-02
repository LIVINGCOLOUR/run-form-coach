// Mac から取り込む、前の走りの記録（履歴）。iPhone アプリの中のウェブの画面は、Safari や Bluefy と入れ物（IndexedDB）が別なので、
// 本人がそれまでに走った結果が出ない。Mac に届いている記録（npm run logs の runs/）から npm run history:export で1つのファイルを作り、
// テスト用のページ（/lab/）の「Mac から前の記録を取り込む」で、その端末の入れ物に入れる。アプリの束には入れない（ほかの人に配らない）。
//   入れるもの：カメラ版の結果（Session）・腰スマホの結果（PhoneSession）・センサーの記録の頭（RunLog。値の配列は空。結果の画面と
//   腰スマホの結果の「センサーのずれ」が読む）。調整用の記録の中身（骨格の点・生の値）は入れない（画面は読まない。重い）
//   同じ id のものが端末にあれば入れない（上書きしない）。
//   取り込んだ記録は Mac へ送り直さない：core/upload/uploads.ts の markImported で印を付ける。端末にもとの記録があるもの
//   （この端末で走った記録）には印を付けない（送るべき記録を送らなくなるため）
// ファイルの形は scripts/history-export.mjs が作る。ここは形の確かめと、入れる順番（入れ物から切り離して、テストで確かめられるように）

export const HISTORY_FORMAT = 'rfc-history'
export const HISTORY_VERSION = 1

type Rec = { id: string; startedAt: number } & Record<string, unknown>

export interface HistoryFile {
  format: typeof HISTORY_FORMAT
  version: number
  exportedAt: number
  camera: Rec[] // カメラ版の結果（core/types.ts の Session）
  phone: Rec[] // 腰スマホの結果（modes/phone/session.ts の PhoneSession）
  sensor: Rec[] // センサーの記録の頭（core/types.ts の RunLog。mode: 'sensor'）
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isRec = (v: unknown): v is Rec => isObj(v) && typeof v.id === 'string' && v.id.length > 0 && typeof v.startedAt === 'number' && Number.isFinite(v.startedAt)
const hasShare = (v: Record<string, unknown>) => isObj(v.share) && typeof v.share.good === 'number'
// 画面が読むところがそろっているか（足りないものは入れない）
const OK: Record<'camera' | 'phone' | 'sensor', (v: Rec) => boolean> = {
  camera: (v) => hasShare(v) && Array.isArray(v.samples) && Array.isArray(v.cues) && isObj(v.strides) && typeof v.durationSec === 'number',
  phone: (v) => v.mode === 'phone' && hasShare(v) && Array.isArray(v.samples) && Array.isArray(v.cues) && typeof v.durationSec === 'number',
  sensor: (v) => v.mode === 'sensor' && Array.isArray(v.events),
}

export interface ParsedHistory {
  file: HistoryFile
  bad: number // 形が合わず入れないもの
}

// ファイルの中身（JSON の文字列）を読む。ファイルそのものが違えば、わけを書いた Error を投げる
export function parseHistory(text: string): ParsedHistory {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new Error('ファイルを読めません（JSON ではありません）')
  }
  if (!isObj(v) || v.format !== HISTORY_FORMAT) throw new Error('前の記録のファイルではありません（npm run history:export で作ったものを選んでください）')
  if (v.version !== HISTORY_VERSION) throw new Error(`ファイルの版が違います（${String(v.version)}。このアプリは ${HISTORY_VERSION}）`)
  let bad = 0
  const pick = (k: 'camera' | 'phone' | 'sensor') => {
    const xs = Array.isArray(v[k]) ? v[k] : []
    const out: Rec[] = []
    for (const x of xs) {
      if (isRec(x) && OK[k](x)) out.push(x)
      else bad++
    }
    return out
  }
  const file: HistoryFile = { format: HISTORY_FORMAT, version: HISTORY_VERSION, exportedAt: Number(v.exportedAt) || 0, camera: pick('camera'), phone: pick('phone'), sensor: pick('sensor') }
  return { file, bad }
}

// 選んだファイル（gzip でも、ふつうの JSON でもよい）の中身の文字列
export async function readHistoryText(file: Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは gzip のファイルをほどけません（.json のファイルを選んでください）')
    return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text()
  }
  return file.text()
}

// 入れ物（storage.ts の IndexedDB。テストでは作り物）と、送らない印（uploads.ts）
export interface HistoryDeps {
  stores: { cameraSessions: string; cameraLogs: string; phoneSessions: string; phoneLogs: string; sensorLogs: string }
  keys: (store: string) => Promise<string[]>
  addMissing: (store: string, records: Rec[]) => Promise<number>
  markImported: (ids: string[]) => void
}

export interface ImportResult {
  added: { camera: number; phone: number; sensor: number }
  skipped: number // 同じ id がもうあって入れなかったもの
  bad: number // 形が合わず入れなかったもの
  marked: string[] // 送らない印を付けたもの（`${kind}:${logId}`）
}

// 取り込む。印を先に付けてから入れる（入れたあと・印の前に、開いたときの送るしくみが記録を見つけて送らないように）
export async function importHistory(parsed: ParsedHistory, deps: HistoryDeps, importedAt = Date.now()): Promise<ImportResult> {
  const { file } = parsed
  const S = deps.stores
  const [camS, camL, phS, phL, senL] = await Promise.all([S.cameraSessions, S.cameraLogs, S.phoneSessions, S.phoneLogs, S.sensorLogs].map(async (s) => new Set(await deps.keys(s))))
  const fresh = (xs: Rec[], have: Set<string>) => {
    const seen = new Set<string>()
    return xs.filter((x) => !have.has(x.id) && !seen.has(x.id) && seen.add(x.id))
  }
  const camera = fresh(file.camera, camS)
  const phone = fresh(file.phone, phS)
  const sensor = fresh(file.sensor, senL)
  const skipped = file.camera.length + file.phone.length + file.sensor.length - camera.length - phone.length - sensor.length

  // 送らない印：端末にもとの記録（調整用の記録）がないものだけ
  const marked = new Set<string>()
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  for (const s of camera) {
    const id = str(s.logId)
    if (id && !camL.has(id)) marked.add(`camera:${id}`)
  }
  for (const s of phone) {
    const id = str(s.logId)
    if (id && !phL.has(id)) marked.add(`phone:${id}`)
    const sid = str(s.sensorLogId)
    if (sid && !senL.has(sid)) marked.add(`sensor:${sid}`)
  }
  for (const l of sensor) marked.add(`sensor:${l.id}`)
  deps.markImported([...marked])

  // 取り込んだ印を中身にも残す（あとで見分けられるように）。センサーの記録の頭は、かたまりを読みに行かないようにする
  const tag = <T extends Rec>(x: T): T => ({ ...x, importedAt })
  const added = {
    camera: await deps.addMissing(S.cameraSessions, camera.map(tag)),
    phone: await deps.addMissing(S.phoneSessions, phone.map(tag)),
    sensor: await deps.addMissing(S.sensorLogs, sensor.map((l) => tag({ ...l, chunks: undefined }))),
  }
  return { added, skipped, bad: parsed.bad, marked: [...marked] }
}
