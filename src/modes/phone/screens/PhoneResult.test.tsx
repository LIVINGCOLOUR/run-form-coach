import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { firstView, NOTE_MAX, notes } from '../../../ui/firstView'
import type { FatigueResult } from '../fatigue'
import type { PhoneSession } from '../session'
import { PhoneResult } from './PhoneResult'

// 腰スマホの結果の画面：先に見せるのは声の2つに関わることだけで、確かめている途中の値はたたみ、どの説明も短いか（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）

const fatigue = (onsetSec: number | null) =>
  ({
    base: 'later',
    baseTo: 720,
    blocks: [780, 840, 900].map((t) => ({ t, score: 1, dBounceCm: 0.2, dBrakingPct: 3, dContactMs: 1 })),
    onsetSec,
  }) as unknown as FatigueResult
const session = (o: Partial<PhoneSession> = {}): PhoneSession => ({
  id: 'phone-1',
  mode: 'phone',
  startedAt: 0,
  durationSec: 960,
  samples: [],
  cues: [],
  share: { good: 0.9, mid: 0.08, bad: 0.02 },
  quietHeldSec: 0,
  ref: { cadence: 174, bounceCm: 7.6, brakingMs: 0.58 },
  where: 'outdoor',
  refSpeed: 2.2,
  mount: null,
  side: { side: 'L' } as PhoneSession['side'],
  fatigue: fatigue(null),
  ...o,
})
const html = (o?: Partial<PhoneSession>) => {
  const s = session(o)
  return renderToStaticMarkup(<PhoneResult session={s} sessions={[s]} onHome={() => {}} onSaved={() => {}} />)
}

describe('腰スマホの結果の画面', () => {
  it.each([
    ['ふつうの走り', {}],
    ['ゆるかった走り', { mount: 'loose' }],
    ['崩れ始めた走り', { fatigue: fatigue(840) }],
  ] as [string, Partial<PhoneSession>][])('%s：先に見せる文は、1つ80字まで・全部で200字まで。たたんだ中の文も80字まで', (_, o) => {
    const page = html(o)
    expect(notes(page).join('').length, notes(page).join('／')).toBeLessThanOrEqual(200)
    for (const s of notes(page.replace(/<details/g, '<div').replace(/<\/details>/g, '</div>'))) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
  })

  it('上下動・ブレーキ・左右差・崩れ始めは、確かめている途中だと分かる断り書きといっしょに、たたんで残す', () => {
    const page = html()
    const first = firstView(page)
    for (const s of ['着地のブレーキ</div>', '左の接地が長め', 'まだ確かめている途中の目安です', '左右差は目安です', '点線（2）は、まだ確かめていない仮の目安です', '良し悪しは決めていません', '本当の接地時間より短く出ます']) {
      expect(page, s).toContain(s)
      expect(first, s).not.toContain(s)
    }
  })

  it('いつもと違う走りが続いたかを、何の値かの説明より先に言う', () => {
    const at = (page: string, s: string) => {
      expect(page).toContain(s)
      return page.indexOf(s)
    }
    const none = html()
    expect(at(none, 'いつもと違う走りは、続きませんでした。')).toBeLessThan(at(none, '走り始めの自分と比べた値です'))
    const found = html({ fatigue: fatigue(840) })
    expect(at(found, '14分ごろから、いつもと違う走りが続きました。')).toBeLessThan(at(found, '走り始めの自分と比べた値です'))
  })
})
