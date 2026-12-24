import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Home } from './Home'

// ホームの「なぜ、この2つ？」の入り口：腰スマホのときだけ、どの形（ウェブ・開発用・App Store）にも出す
// ブラウザなしで描くので、センサーの状態は今の値をそのまま読む（React は、サーバーで描くときの値がないと止まる）
vi.mock('react', async (load) => {
  const react = await load<typeof import('react')>()
  return { ...react, useSyncExternalStore: (_: unknown, get: () => unknown) => get() }
})

const LABEL = 'なぜ、この2つ？ ›'
function home(app: { lab: boolean } | undefined, mode?: string) {
  vi.stubGlobal('window', { __rfcApp: app })
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'rfc.runMode' ? (mode ?? null) : null), setItem: () => {} })
  return renderToStaticMarkup(<Home sessions={[]} go={() => {}} />)
}
afterEach(() => vi.unstubAllGlobals())

describe('ホームの「なぜ、この2つ？」', () => {
  it.each([
    ['ウェブ', undefined],
    ['開発用のアプリ', { lab: true }],
    ['App Store に出すアプリ', { lab: false }],
  ])('%s：腰スマホの説明のすぐ下に、1つだけ出す', (_, app) => {
    const s = home(app, 'waist')
    expect(s.split(LABEL)).toHaveLength(2)
    expect(s.indexOf('腰が沈んだとき')).toBeGreaterThan(0)
    expect(s.indexOf('腰が沈んだとき')).toBeLessThan(s.indexOf(LABEL))
  })

  it('トレッドミル・センサーランのときは出さない', () => {
    for (const mode of ['treadmill', 'sensor']) expect(home(undefined, mode)).not.toContain(LABEL)
  })
})
