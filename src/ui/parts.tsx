import type { ReactNode } from 'react'

// 画面の部品（どの入り口でも同じ形で使うもの）。見た目の決まりは src/index.css の先頭にまとめてある

const TEXT = {
  app: 'ランフォームコーチ',
  same: '前回と同じ',
  than: '前回より',
  more: 'くわしく',
}

// アプリの名前（ホームと、テスト用のホームの、いちばん上）
export function AppTitle() {
  return <h1 className="app-title">{TEXT.app}</h1>
}

// たたんでおく説明や細かい値（index.css の details.more）。画面には短い一言だけを出し、くわしい話はこの中に置く。
// title：見出しを入れるときは <h3> のまま渡す。hint：開く前に、中に何があるか分かる一言。plain：中の字を小さい灰色にしない（読みものの多いページ）
export function More({ title = TEXT.more, hint, plain, children }: { title?: ReactNode; hint?: string; plain?: boolean; children: ReactNode }) {
  return (
    <details className="more">
      <summary>
        {typeof title === 'string' ? <span>{title}</span> : title}
        {hint && <span className="hint">{hint}</span>}
      </summary>
      <div className={plain ? 'more-body' : 'more-body s'}>{children}</div>
    </details>
  )
}

// 前回からの増減。増えた・減ったは ▲▼ で伝え、色は付けない（黄緑は、その画面の主役だけに使う）
export function Delta({ value, unit }: { value: number | null; unit: (abs: number) => string }) {
  if (value === null) return null
  return <div style={{ fontSize: 14, paddingBottom: 6 }}>{value === 0 ? TEXT.same : `${value > 0 ? '▲' : '▼'} ${unit(Math.abs(value))}　${TEXT.than}`}</div>
}

// 名前と値の1行。.rows の中に並べる。words：値が数字ではなく言葉のとき（数字の字体・大きさにしない）
export function Stat({ label, value, note, words }: { label: string; value: string; note?: string; words?: boolean }) {
  return (
    <div className="stat">
      <div>{label}</div>
      <div>
        <span className={words ? 'h' : 'num'}>{value}</span>
        {note && <span className="s">{note}</span>}
      </div>
    </div>
  )
}

// 走ったあとの、声の一覧（最後の4つ。時刻と、言ったこと）
export function RecentCues({ title, cues }: { title: string; cues: { t: number; text: string }[] }) {
  if (!cues.length) return null
  const two = (x: number) => String(x).padStart(2, '0')
  return (
    <div className="part">
      <div className="h">{title}</div>
      {cues.slice(-4).map((c, i) => (
        <div key={i} style={{ display: 'flex', gap: 12, fontSize: 15, lineHeight: 1.6 }}>
          <span className="num muted" style={{ flex: 'none', width: 44, fontWeight: 500, lineHeight: 1.6 }}>
            {two(Math.floor(c.t / 60))}:{two(c.t % 60)}
          </span>
          <span>{c.text}</span>
        </div>
      ))}
    </div>
  )
}

// 声で言ったこと。走りながら、ちらっと見て読めるように、1つ目の文のあとで改行する
export function Caption({ text }: { text: string }) {
  const end = text.indexOf('。') + 1 || text.length
  return (
    <div className="cue">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M4 9v6h4l5 4V5L8 9H4z" />
        <path d="M16.5 8.5a5 5 0 0 1 0 7" />
      </svg>
      <div>
        {text.slice(0, end)}
        {end < text.length && <br />}
        {text.slice(end)}
      </div>
    </div>
  )
}

// 測れているかの短い一言（小さい字の行に並べる）。よくないときだけ、色と「！」で目立たせる
export function Status({ ok, label }: { ok: boolean; label: string }) {
  return ok ? <span>{label}</span> : <span style={{ color: 'var(--warn)', fontWeight: 700 }}>！{label}</span>
}
