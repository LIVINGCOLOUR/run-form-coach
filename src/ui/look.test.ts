import { describe, expect, it } from 'vitest'

// 見た目の決まり（src/index.css の先頭）のうち、機械で見分けられるものだけを確かめる
const files = import.meta.glob<string>(['../**/*.tsx', '../**/*.css', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true })
const found = (re: RegExp) =>
  Object.entries(files).flatMap(([file, text]) => text.split('\n').flatMap((line, i) => (re.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])))

describe('見た目の決まり', () => {
  it('画面とスタイルのファイルを読めている', () => {
    expect(found(/^ {2}--faint:/)).toHaveLength(1)
    expect(found(/fontSize: 13\b/).length).toBeGreaterThan(5)
  })
  it('アプリの名前は日本語の字で書く', () => {
    expect(found(/RUN FORM COACH/)).toEqual([])
  })
  it('字の大きさは 13px から', () => {
    expect(found(/font-?size\s*[:=]\s*["'{]?(\d|1[0-2])(\.\d+)?(px)?(?![\d.]|r?em)/i)).toEqual([])
  })
  it('--faint は線と印だけで、字の色に使わない', () => {
    expect(found(/(?<![-\w])color:[^,;}]*--faint/)).toEqual([])
  })
})
