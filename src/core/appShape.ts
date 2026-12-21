// どこで開いているか（アプリの形）。入り口に共通のもの。
//   web：ウェブ（Safari・Bluefy など）
//   devApp：開発用の iPhone アプリ（build.sh で作り、/lab/ を入れたもの。本人の iPhone にだけ入れる）
//   storeApp：App Store に出す iPhone アプリ（/lab/ なし。腰スマホだけ・声はピッチと腰の沈み・記録を端末の外に出さない。2026-12-19・12-21 本人の決め）
// iPhone アプリは、ページを開く前に window.__rfcApp = { lab } を入れる（ios/RunFormCoach/RunFormCoach/WebHost.swift。lab は Info.plist の RFCShowLab）
export type AppShape = 'web' | 'devApp' | 'storeApp'

export const shapeOf = (info: { lab?: boolean } | null | undefined): AppShape => (!info ? 'web' : info.lab === true ? 'devApp' : 'storeApp')

export const appShape = (): AppShape => shapeOf(typeof window === 'undefined' ? null : (window as unknown as { __rfcApp?: { lab?: boolean } }).__rfcApp)

export const isStoreApp = () => appShape() === 'storeApp'
