import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { firstView, NOTE_MAX, notes } from '../ui/firstView'
import { REFS } from './refs'
import { Theory } from './Theory'

// フォームの見方（/theory/）：先に見せるのは絵と短い一言だけで、くわしい話はたたんで残してあるか（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）

const page = renderToStaticMarkup(<Theory />)
const first = firstView(page)

describe('先に見せる所とたたむ所', () => {
  it('たたむ欄は、どれも閉じて出す', () => {
    expect(page.match(/<details/g)).toHaveLength(27) // 4つの節＋9つの観点＋判定のロジックの14
    expect(page).not.toMatch(/<details[^>]* open/)
  })

  it('先に見せる文は、1つ80字まで・全部で900字まで', () => {
    for (const s of notes(page)) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
    expect(notes(page).join('').length).toBeLessThanOrEqual(900)
  })

  it('9つの観点は、見本の一言をいつも見せ、「ずれると」と「アプリでは」をたたんで残す', () => {
    const points = page.match(/<article[\s\S]*?<\/article>/g) ?? []
    expect(points).toHaveLength(9)
    for (const p of points) {
      expect(firstView(p)).toMatch(/>見本<\/div><div[^>]*>[^<]{10,}/)
      expect(firstView(p)).not.toContain('>ずれると<')
      expect(p).toContain('>ずれると<')
      expect(p).toContain('>アプリでは<')
    }
  })

  it('判定のロジックは、14 の見出しがそのまま目次になる', () => {
    const steps = [...first.matchAll(/<h3[^>]*><span class="num"[^>]*>(\d+)<\/span>([^<]+)<\/h3>/g)].map((m) => m[1])
    expect(steps).toEqual(Array.from({ length: 14 }, (_, i) => String(i + 1)))
  })

  it('医療の断り書きと、検証中の印の意味は、たたまない', () => {
    expect(first).toContain('けがの診断や治療のためのものではありません。痛みがあるときは医療機関に相談してください。')
    expect(first).toContain('の付いた値は、試しやすさのために一時的にそうしているものです。')
  })
})

describe('文献', () => {
  it('文の中の番号は、どれも下の一覧に行き先がある', () => {
    const cited = new Set([...page.matchAll(/href="#(ref-[^"]+)"/g)].map((m) => m[1]))
    expect(cited.size).toBeGreaterThan(20)
    for (const id of cited) expect(page).toContain(`<li id="${id}">`)
    expect(page.match(/<li id="ref-/g)).toHaveLength(Object.keys(REFS).length)
  })
})
