import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NOTE_MAX, notes } from '../../../ui/firstView'
import { LocationNotice, MotionNotice } from './LiveNotices'

// 走っている画面の、値が取れないときの知らせ：1行目に、いま止まっていること、2行目に、どうするか

const all: [string, string][] = [
  ['位置情報（アプリ）', renderToStaticMarkup(<LocationNotice native />)],
  ['位置情報（ウェブ）', renderToStaticMarkup(<LocationNotice native={false} />)],
  ['位置情報（練習）', renderToStaticMarkup(<LocationNotice native kind="practice" />)],
  ['位置情報（テスト）', renderToStaticMarkup(<LocationNotice native kind="test" />)],
  ['位置情報（崩しの撮影）', renderToStaticMarkup(<LocationNotice native kind="drill" />)],
  ['動き（アプリ）', renderToStaticMarkup(<MotionNotice native />)],
  ['動き（ウェブ）', renderToStaticMarkup(<MotionNotice native={false} />)],
]
const html = Object.fromEntries(all)

describe('走っている画面の、値が取れないときの知らせ', () => {
  it.each(all)('%s：先に、いま止まっていることを言い、どの文も80字まで', (_, s) => {
    expect(s).toMatch(/^<div class="alert"><b>(位置情報の許可がなく、|動きのセンサーの値が届いていません)/)
    for (const x of notes(s)) expect(x.length, x).toBeLessThanOrEqual(NOTE_MAX)
  })

  it('ふつうの走りでは、崩れを知らせられないことと、許可する場所を言う（アプリと Safari で行き先が違う）', () => {
    for (const k of ['位置情報（アプリ）', '位置情報（ウェブ）']) {
      expect(html[k]).toContain('崩れを知らせられません')
      expect(html[k]).toContain('「位置情報サービス」→')
    }
    expect(html['位置情報（アプリ）']).toContain('「ランフォームコーチ」で許可')
    expect(html['位置情報（ウェブ）']).toContain('「Safari の Web サイト」で許可')
  })

  // 練習のメトロノームは鳴るが、崩しの撮影・フォームのテストでは鳴らさない
  it('メトロノームが鳴ると言うのは、練習だけ', () => {
    expect(all.filter(([, s]) => s.includes('メトロノーム')).map(([k]) => k)).toEqual(['位置情報（練習）'])
  })
})
