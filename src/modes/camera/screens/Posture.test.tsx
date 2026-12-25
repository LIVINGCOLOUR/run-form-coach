import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { FormResult, Session, Stride } from '../../../core/types'
import { NOTE_MAX, notes } from '../../../ui/firstView'
import { FORM, GOOD } from '../params'
import { demoStride } from '../ui/figure'
import { Posture } from './Posture'

// 走り姿の画面：説明は短く、「良い」が何と比べて良いのか（走り出しの自分）は残っているか（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）

const stride: Stride = { frames: demoStride(), dir: 1, score: 90, avg: { head: 1, trunk: 5, body: 9, hipDrop: 0 } }
const row = (group: FormResult['group'], key: FormResult['key'], value: number, over: number): FormResult => ({ group, key, value, over, inside: 1, cues: 0, fixed: false, judged: true })
const html = (cat: 'good' | 'mid' | 'bad') =>
  renderToStaticMarkup(
    <Posture
      session={
        {
          id: 'r', startedAt: 0, durationSec: 1800, speedKmh: 9, samples: [], cues: [], quietHeldSec: 0,
          strides: { [cat]: stride },
          share: { good: 0.89, mid: 0.07, bad: 0.04 },
          form: [row('trunk', 'trunk', FORM.trunk.max + 2, 2), row('body', 'body', GOOD.body.mid, -3)],
        } as unknown as Session
      }
      go={() => {}}
    />,
  )

describe('走り姿の画面の説明', () => {
  it.each(['good', 'mid', 'bad'] as const)('%s：どの文も80字まで・全部で150字まで', (cat) => {
    const xs = notes(html(cat))
    for (const s of xs) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
    expect(xs.join('').length, xs.join('／')).toBeLessThanOrEqual(150)
  })

  it('「良い」は、走り出しの自分と比べてのことだと言う', () => {
    expect(html('good')).toContain('89%は、走り出しから崩れていない姿勢です。')
  })

  it('次の一歩は、どこをどれだけ直した形かを言う', () => {
    expect(html('good')).toMatch(/重ねる「次の一歩」は、体幹だけを [0-9.]+° → [0-9.]+° に直した形です。/)
  })
})
