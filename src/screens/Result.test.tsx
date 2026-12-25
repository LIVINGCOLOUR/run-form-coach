import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { FormResult, Session } from '../core/types'
import { HEAD_NOTE } from '../modes/camera/nextStep'
import { FORM, GOOD, SETUP } from '../modes/camera/params'
import { firstView, NOTE_MAX, notes } from '../ui/firstView'
import { Result } from './Result'

// 結果の画面（トレッドミル）：先に見せるのは結論と数字だけで、線との比べ・測り方はたたんで残してあるか（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）

const row = (group: FormResult['group'], key: FormResult['key'], value: number, over: number, extra: Partial<FormResult> = {}): FormResult => ({ group, key, value, over, inside: 1, cues: 0, fixed: false, judged: true, ...extra })
const session = (trunk: FormResult): Session => ({
  id: 'r',
  startedAt: 0,
  durationSec: 1800,
  speedKmh: 9,
  speedSource: 'belt',
  samples: [],
  cues: [],
  strides: {},
  share: { good: 0.89, mid: 0.07, bad: 0.04 },
  quietHeldSec: 790,
  standing: { head: 25, trunk: -7, issue: null, hip: 1 },
  form: [
    row('body', 'body', GOOD.body.mid, -3),
    row('landing', 'landing', 0, -0.1),
    trunk,
    row('head', 'head', GOOD.head.neck.mid, -5, { value2: GOOD.head.headLean.mid, yaw: SETUP.frontMax + 0.02, cues: 1, fixed: true }),
  ],
  gait: { steps: 300, cadence: 170, vo: 0.077, hip: 0.926, arm: 31, elbow: 76 },
})
const html = (s: Session) => renderToStaticMarkup(<Result session={s} sessions={[s]} go={() => {}} />)
const inside = html(session(row('trunk', 'trunk', GOOD.trunk.mid, -3)))
const outside = html(session(row('trunk', 'trunk', FORM.trunk.max + 2, 2, { cues: 3 })))

describe('結果の画面の、先に見せる所とたたむ所', () => {
  it.each([
    ['どれも線の内側の走り', inside],
    ['上体が線の外の走り', outside],
  ])('%s：先に見せる文は、1つ80字まで・全部で300字まで', (_, page) => {
    for (const s of notes(page)) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
    expect(notes(page).join('').length, notes(page).join('／')).toBeLessThanOrEqual(300)
    expect(page).not.toMatch(/<details[^>]* open/)
  })

  it('線の内側だった項目の、線との比べは「くわしく」に置く（声をかけて直ったかも残す）', () => {
    expect(firstView(inside)).not.toContain('声をかける線 ')
    expect(inside.match(/：内側でした/g)).toHaveLength(3)
    expect(inside).toContain('声をかけて、内側に入りました')
  })

  it('線の外だった項目は、外だったことと、どう外だったかを、たたまずに言う', () => {
    const first = firstView(outside)
    expect(first).toContain('声をかける線の外でした')
    expect(first).toContain('：外でした（声をかけても、内側に入りませんでした）')
    expect(first).toContain('次に意識すること：')
    expect(outside.match(/：外でした/g)).toHaveLength(1) // 「くわしく」で同じことを2回言わない
  })

  it('頭が大きく出ているかもしれないことは、数字のすぐ下で言う', () => {
    expect(inside.split(HEAD_NOTE)).toHaveLength(2)
    expect(firstView(inside)).toContain(HEAD_NOTE)
  })

  it('走りの数字は、比べる範囲だけを先に見せ、何の範囲か・測り方の限りはたたむ', () => {
    const first = firstView(inside)
    expect(first).toMatch(/ふつうの走り [0-9.]+〜[0-9.]+%/)
    expect(first).not.toContain('研究データ')
    expect(inside).toContain('下から1割〜上から1割')
    expect(inside).toContain('本当の上下動より小さく出ます')
    expect(inside).toContain('接地時間は、カメラ')
  })
})
