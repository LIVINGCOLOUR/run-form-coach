import { describe, expect, it } from 'vitest'
import { shapeOf } from '../core/appShape'
import { privacyHref } from '../core/site'
import { homeParts, STORE_WAIST_NOTE } from './homeParts'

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
    expect(homeParts('web', false)).toEqual({ modes: ['waist', 'treadmill', 'sensor'], picker: true, sensors: true, labLink: false, theoryLink: true, storeNote: false })
  })

  it('開発用のアプリ：センサーにつなぐ口があれば3つ、なければセンサーランと枠を出さない。テスト用のページの入り口を出す', () => {
    expect(homeParts('devApp', true)).toEqual({ modes: ['waist', 'treadmill', 'sensor'], picker: true, sensors: true, labLink: true, theoryLink: true, storeNote: false })
    expect(homeParts('devApp', false)).toEqual({ modes: ['waist', 'treadmill'], picker: true, sensors: false, labLink: true, theoryLink: true, storeNote: false })
  })

  it('App Store に出すアプリ：腰スマホだけ。選ぶボタン・センサーの枠・テスト用のページとフォームの見方（カメラ版の説明）の入り口は出さない（センサーにつなぐ口があっても）', () => {
    for (const bt of [true, false]) {
      expect(homeParts('storeApp', bt)).toEqual({ modes: ['waist'], picker: false, sensors: false, labLink: false, theoryLink: false, storeNote: true })
    }
  })

  it('出すアプリの腰スマホの説明は、ピッチの声だけを言い、センサー・腰の沈みを約束しない', () => {
    expect(STORE_WAIST_NOTE).toContain('ピッチ')
    expect(STORE_WAIST_NOTE).toContain('腰が沈')
    expect(STORE_WAIST_NOTE).not.toMatch(/センサー|接地/)
  })
})

describe('プライバシーポリシーへの入り口', () => {
  it('ウェブは同じ場所の /privacy/、アプリの中は公開先の https のページ（Safari で開く）', () => {
    expect(privacyHref('web')).toBe('/privacy/')
    expect(privacyHref('storeApp')).toBe('https://run-form-coach.vercel.app/privacy/')
    expect(privacyHref('devApp')).toBe('https://run-form-coach.vercel.app/privacy/')
  })
})
