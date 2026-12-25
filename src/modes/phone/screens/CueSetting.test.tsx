import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { NOTE_MAX, notes } from '../../../ui/firstView'
import { CueSetting } from './CueSetting'

// ホームの「設定」の中の、腰の沈みの基準値の説明

afterEach(() => vi.unstubAllGlobals())
const html = (steps: Record<string, string> = {}) => {
  vi.stubGlobal('localStorage', { getItem: (k: string) => steps[k] ?? null, setItem: () => {} })
  return renderToStaticMarkup(<CueSetting />)
}

// 腰のスマホでは、腰の沈みを何が起こしたかは分からない。どの段でも、そう書く（2026-12-25 本人の決め）
it.each([
  ['適正', undefined, '12%'],
  ['下げる 4', '-4', '10%'],
  ['上げる 4', '4', '15%'],
])('%s：足が着いている割合から「沈んでいるとみて」知らせることと、原因は見分けられないことを書く', (_, step, line) => {
  const s = html(step ? { 'rfc.phoneSinkStep': step } : {})
  expect(s).toContain(`${line} 増えたままになったら、腰が沈んでいるとみて声で知らせます。`)
  expect(s).toContain('何が原因かまでは見分けられません。')
  // 1つの説明は80字まで（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）
  for (const x of notes(s)) expect(x.length, x).toBeLessThanOrEqual(NOTE_MAX)
  // 声が増える側にしたときだけ、いつもどおりでも声が出るかもしれないことを足す
  expect(s.includes('いつもどおり走っていても声が出ることがあります。')).toBe(Number(step ?? 0) < 0)
})
