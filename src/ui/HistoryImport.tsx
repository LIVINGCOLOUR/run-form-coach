import { useRef, useState } from 'react'
import { importHistory, parseHistory, readHistoryText, type ImportResult } from '../core/history'
import { addMissing, CAMERA_LOGS, CAMERA_SESSIONS, PHONE_LOGS, PHONE_SESSIONS, SENSOR_LOGS, storeKeys } from '../core/storage'
import { markImported } from '../core/upload/uploads'

// テスト用のページ（/lab/）の「Mac から前の記録を取り込む」。npm run history:export で作ったファイル（rfc-history-….json.gz）を選ぶ。
// iPhone では「ファイル」から選べる（アプリの書類のフォルダ「このiPhone内 → アプリ」に置いたもの、AirDrop で受け取ったもの）。
// 結果は画面に出す（アプリの中のウェブの画面では alert が出ないため）
const linkStyle = { background: 'none', border: 0, padding: 0, color: 'var(--muted)', textDecoration: 'underline', fontSize: 12, textAlign: 'left' } as const

async function importHistoryFile(file: Blob): Promise<ImportResult> {
  const parsed = parseHistory(await readHistoryText(file))
  return importHistory(parsed, {
    stores: { cameraSessions: CAMERA_SESSIONS, cameraLogs: CAMERA_LOGS, phoneSessions: PHONE_SESSIONS, phoneLogs: PHONE_LOGS, sensorLogs: SENSOR_LOGS },
    keys: storeKeys,
    addMissing,
    markImported,
  })
}

const resultText = (r: ImportResult) => {
  const { camera, phone, sensor } = r.added
  const total = camera + phone + sensor
  const parts = [`カメラ版 ${camera}`, `腰スマホ ${phone}`, `センサー ${sensor}`].join('・')
  return `${total ? `取り込みました（${parts}）` : '新しく取り込むものはありませんでした'}${r.skipped ? `。もうあった ${r.skipped} 件は入れていません` : ''}${r.bad ? `。形が合わない ${r.bad} 件は入れていません` : ''}`
}

export function HistoryImport({ onDone }: { onDone?: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <button onClick={() => ref.current?.click()} disabled={busy} style={linkStyle}>
        {busy ? '取り込んでいます…' : 'Mac から前の記録を取り込む（npm run history:export のファイル）'}
      </button>
      {msg && <div style={{ fontSize: 12, lineHeight: 1.6, color: msg.error ? 'var(--warn)' : undefined }}>{msg.text}</div>}
      <input
        ref={ref}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = '' // 同じファイルをもう一度選んでも動くように
          if (!f) return
          setBusy(true)
          setMsg(null)
          importHistoryFile(f)
            .then((r) => {
              setMsg({ text: resultText(r) })
              onDone?.()
            })
            .catch((err) => setMsg({ text: `取り込めませんでした：${err instanceof Error ? err.message : String(err)}`, error: true }))
            .finally(() => setBusy(false))
        }}
      />
    </>
  )
}
