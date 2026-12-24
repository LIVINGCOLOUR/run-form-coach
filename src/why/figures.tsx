import type { Frame, Pt } from '../core/types'
import { L } from '../modes/camera/landmarks'
import { Mannequin } from '../modes/camera/ui/Mannequin'
import { demoStride } from '../modes/camera/ui/figure'

// 「なぜ、この2つ？」の絵。1つ目は足あと（足の回転）、2つ目はいつもの人形（腰の沈み）

const W = 300
const EDGE = 16
const ROWS = [
  { label: 'いつもの回転', prints: 8, color: 'var(--accent)' },
  { label: '回転が落ちたとき', prints: 6, color: 'var(--warn)' },
]
// 右向きの靴の裏（中心が 0,0、長さ 26）
const SOLE = 'M-12 0C-12 -4 -7 -4.6 -3 -3.2C1 -2.4 4 -5.8 8.5 -5.4C12.8 -5 14 -1.6 13.6 1.2C13 4.8 7.5 5.4 3 4.2C-1 3.2 -4 4.4 -7.5 4.2C-10.6 4 -12 2.4 -12 0Z'

// 同じ距離の足あと。違いは、見て分かるように大きく描く（声をかけるのは5%の違いから）
export function Footprints() {
  return (
    <figure className="why-fig">
      <div className="stage why-prints" role="img" aria-label="同じ距離を走ったときの足あと。回転が落ちたときは、いつもより歩数が少なく、1歩が大きい">
        {ROWS.map((r) => (
          <PrintRow key={r.label} {...r} />
        ))}
      </div>
      <figcaption>同じ距離の足あと。回転が落ちると、1歩が大きくなる（違いは大きめに描いています）</figcaption>
    </figure>
  )
}

function PrintRow({ label, prints, color }: { label: string; prints: number; color: string }) {
  const gap = (W - EDGE * 2) / (prints - 1)
  const end = EDGE + gap
  return (
    <div>
      <div style={{ color }}>{label}</div>
      <svg viewBox={`0 0 ${W} 54`} aria-hidden="true">
        {Array.from({ length: prints }, (_, i) => (
          <path key={i} d={SOLE} fill={color} transform={`translate(${EDGE + gap * i} ${i % 2 ? 24 : 9}) scale(1 ${i % 2 ? -1 : 1})`} />
        ))}
        <path d={`M${EDGE} 36V44M${EDGE} 40H${end}M${end} 36V44`} stroke={color} strokeWidth={1.5} fill="none" />
        <text x={end + 8} y={45} fill={color} fontSize={14}>
          1歩
        </text>
      </svg>
    </div>
  )
}

// 腰が落ちた形：足は地面に着けたまま、腰から上を下げて、そのぶん膝を深く曲げる
// （demoStride の drop は体ごと下げるので、足が地面の線より下に出る。ここでは「膝が曲がって、腰が低い」を見せたい）
const DROP = 18 // 脚の長さ164 の約1割。見て分かるように大きめ
const BONE = 82 // 太もも・すねの長さ（demoStride と同じ）
const lower = (p: Pt): Pt => ({ ...p, y: p.y + DROP })

// 腰と足首の場所から、前に曲がる膝の場所を出す
function knee(hip: Pt, ankle: Pt, v: number): Pt {
  const dx = ankle.x - hip.x
  const dy = ankle.y - hip.y
  const d = Math.hypot(dx, dy) || 1
  const out = Math.sqrt(Math.max(0, BONE ** 2 - (d / 2) ** 2))
  return { x: hip.x + dx / 2 + (dy / d) * out, y: hip.y + dy / 2 - (dx / d) * out, v }
}

function sink(f: Frame): Frame {
  const out = f.map((p, i) => (i <= L.rightHip ? lower(p) : p))
  out[L.leftKnee] = knee(out[L.leftHip], f[L.leftAnkle], f[L.leftKnee].v)
  out[L.rightKnee] = knee(out[L.rightHip], f[L.rightAnkle], f[L.rightKnee].v)
  return out
}

const IDEAL = demoStride({ lean: 7, head: 0, drop: 0 })
const SUNK = IDEAL.map(sink)

export function SunkRunner() {
  return (
    <figure className="why-fig">
      <div className="stage why-runner" role="img" aria-label="腰が落ちた走りの人形に、見本を点線で重ねたもの。腰が見本より低く、膝が深く曲がっている">
        <Mannequin frames={SUNK} ghost={IDEAL} upperColor="var(--warn)" width={300} height={210} viewBox="0 0 300 210" transform="translate(76,-17) scale(0.5)" />
        <div className="why-legend">
          <span style={{ color: 'var(--warn)' }}>■</span> 腰が落ちた形
          <br />
          <span style={{ color: 'var(--accent)' }}>┄</span> 見本
        </div>
      </div>
      <figcaption>腰が落ちると、膝が深く曲がる（違いは大きめに描いています）</figcaption>
    </figure>
  )
}
