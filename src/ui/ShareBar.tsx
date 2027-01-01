import type { Category } from '../core/types'

const PARTS: [Category, string][] = [
  ['good', 'var(--accent)'],
  ['mid', 'var(--muted)'],
  ['bad', 'var(--warn)'],
]

export function ShareBar({ share, height = 10, labels = true }: { share: Record<Category, number>; height?: number; labels?: boolean }) {
  const pct = (v: number) => Math.round(v * 100)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="share-bar" style={{ height, borderRadius: height / 2 }}>
        {/* 0% の色は置かない（すき間だけが残って、右の端が丸くならない） */}
        {PARTS.map(([k, background]) => pct(share[k]) > 0 && <div key={k} style={{ flex: pct(share[k]), background }} />)}
      </div>
      {labels && (
        <div style={{ display: 'flex', gap: 14 }} className="s">
          <span>良い {pct(share.good)}%</span>
          <span>ふつう {pct(share.mid)}%</span>
          <span>悪い {pct(share.bad)}%</span>
        </div>
      )}
    </div>
  )
}
