import { describe, expect, it } from 'vitest'
import { shapeOf } from '../core/appShape'
import { privacyHref } from '../core/site'
import { homeParts, MODE_NOTE, sensorUse } from './homeParts'

// アプリの形ごとに、ホームに出すもの（2026-12-19 本人の決め：App Store に出すアプリは腰スマホだけ。ウェブと開発用のアプリは今までどおり）

describe('アプリの形（core/appShape.ts）', () => {
  it('window.__rfcApp がなければウェブ、lab が true なら開発用のアプリ、それ以外は App Store に出すアプリ', () => {
    expect(shapeOf(undefined)).toBe('web')
    expect(shapeOf(null)).toBe('web')
    expect(shapeOf({ lab: true })).toBe('devApp')
    expect(shapeOf({ lab: false })).toBe('storeApp')
    expect(shapeOf({})).toBe('storeApp')
  })
})

describe('ホームに出すもの（homeParts）', () => {
  it('ウェブ：3つの走り方を選べ、センサーの枠を出し、テスト用のページの入り口は出さない（今までどおり）', () => {
    expect(homeParts('web', false)).toEqual({ modes: ['waist', 'treadmill', 'sensor'], picker: true, sensors: true, labLink: false, theoryLink: true, wear: true })
  })

  it('開発用のアプリ：センサーにつなぐ口があれば3つ、なければセンサーランと枠を出さない。テスト用のページの入り口を出す', () => {
    expect(homeParts('devApp', true)).toEqual({ modes: ['waist', 'treadmill', 'sensor'], picker: true, sensors: true, labLink: true, theoryLink: true, wear: true })
    expect(homeParts('devApp', false)).toEqual({ modes: ['waist', 'treadmill'], picker: true, sensors: false, labLink: true, theoryLink: true, wear: true })
  })

  it('App Store に出すアプリ：腰スマホだけ。選ぶボタン・センサーの枠・テスト用のページとフォームの見方（カメラ版の説明）の入り口は出さない（センサーにつなぐ口があっても）', () => {
    for (const bt of [true, false]) {
      expect(homeParts('storeApp', bt)).toEqual({ modes: ['waist'], picker: false, sensors: false, labLink: false, theoryLink: false, wear: false })
    }
  })
})

// 説明の文は、どの形でも同じ1つ（MODE_NOTE）。App Store に出すアプリには腰スマホの文だけが出る
describe('走り方の説明', () => {
  it('腰スマホは、声にするピッチと腰の沈みを言い、出すアプリにないセンサーや、声にしない接地を言わない', () => {
    expect(MODE_NOTE.waist).toContain('ピッチ')
    expect(MODE_NOTE.waist).toContain('腰が沈')
    expect(MODE_NOTE.waist).not.toMatch(/センサー|接地/)
  })

  // 2026-12-21 本人の指摘「説明文が多くて使いづらい」、12-25「画面上での説明とかも見やすくして」：ホームのいちばん上に、読ませる文を並べない
  it.each(Object.entries(MODE_NOTE))('%s は、1文・50字まで', (_, note) => {
    expect(note.match(/。/g)).toHaveLength(1)
    expect([...note].length).toBeLessThanOrEqual(50)
  })

  it('つないだセンサーをどう使うかは、センサーの枠で言う。アプリの腰スマホだけは、まだ使わないと言う', () => {
    expect(sensorUse('treadmill', false)).toMatch(/いっしょに使います/)
    expect(sensorUse('waist', false)).toMatch(/いっしょに使います（知らせは振動だけ）/)
    expect(sensorUse('waist', true)).toMatch(/まだ使いません/)
    expect(sensorUse('treadmill', true)).toBe(sensorUse('treadmill', false))
    expect(sensorUse('sensor', true)).toBeUndefined()
  })
})

describe('プライバシーポリシーへの入り口', () => {
  it('ウェブは同じ場所の /privacy/、アプリの中は公開先の https のページ（Safari で開く）', () => {
    expect(privacyHref('web')).toBe('/privacy/')
    expect(privacyHref('storeApp')).toBe('https://run-form-coach.vercel.app/privacy/')
    expect(privacyHref('devApp')).toBe('https://run-form-coach.vercel.app/privacy/')
  })
})
