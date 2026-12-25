import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { firstView, NOTE_MAX, notes } from '../ui/firstView'
import { LabHome } from './LabHome'

// テスト用のページ（/lab/）のホーム：開発用のアプリで最初に開く画面。選ぶのに要る一言だけを先に見せ、走り方・付け方はたたんで残してあるか（2026-12-25 本人の頼み）
// ブラウザなしで描くので、センサーの状態は今の値をそのまま読む（Home.test.tsx と同じ）
vi.mock('react', async (load) => {
  const react = await load<typeof import('react')>()
  return { ...react, useSyncExternalStore: (_: unknown, get: () => unknown) => get() }
})
afterEach(() => vi.unstubAllGlobals())
const lab = () => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  return renderToStaticMarkup(<LabHome sessions={[]} go={() => {}} />)
}

describe('テスト用のホームの、先に見せる所とたたむ所', () => {
  it('先に見せる文は、1つ80字まで・全部で400字まで', () => {
    const xs = notes(lab())
    for (const s of xs) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
    expect(xs.join('').length, xs.join('／')).toBeLessThanOrEqual(400)
    expect(lab()).not.toMatch(/<details[^>]* open/)
  })

  it('ふつうのアプリへの行き方と、スマホの向き・走る場所の注意は、たたまない', () => {
    const first = firstView(lab())
    expect(first).toContain('ふつうに走るときは <a href="/">アプリ</a> へ。')
    expect(first).toContain('上の端を体の左に向けて付けます')
    expect(first).toContain('平らで見通しのよい、人や車の少ない道で')
  })

  it('順番・終え方・付け方・センサーの扱い・スロー動画の撮り方は、たたんで残す', () => {
    const page = lab()
    const first = firstView(page)
    for (const s of ['はっきり大きく', '→ 指示なしで走る', '長押しで終える', 'しっかり付けます', '立ち方の案内もしません', '真横から1〜1.5m離れて']) {
      expect(page, s).toContain(s)
      expect(first, s).not.toContain(s)
    }
  })
})
