import type { AppShape } from '../core/appShape'

// ホームに出すもの（入り口の選び方・センサーの枠・テスト用のページへの入り口）を、アプリの形（core/appShape.ts）で決める。
// ウェブと開発用のアプリは今までどおり。App Store に出すアプリは腰スマホだけ（2026-12-19 本人の決め：最初に出すのは腰スマホ・日本語だけ。声はピッチと腰の沈み。2026-12-21 本人の決め）

export type RunMode = 'treadmill' | 'waist' | 'sensor'

export interface HomeParts {
  modes: RunMode[] // 出す走り方（並びはホームの並び）
  picker: boolean // 走り方を選ぶボタンを出すか（1つしかなければ出さない）
  sensors: boolean // センサー・心拍計の枠
  labLink: boolean // テスト用のページ /lab/ への入り口
  theoryLink: boolean // フォームの見方（/theory/）への入り口。ページはカメラ版の説明がほとんどなので、出すアプリでは出さない（腰スマホの節ができるまで）
  storeNote: boolean // 出すアプリだけの、腰スマホの説明
}

// sensorSupported：アプリの中で、センサーにつなぐ口（ネイティブの Bluetooth）があるか（ble.ts の sensors.supported）
export function homeParts(shape: AppShape, sensorSupported: boolean): HomeParts {
  if (shape === 'storeApp') return { modes: ['waist'], picker: false, sensors: false, labLink: false, theoryLink: false, storeNote: true }
  // アプリの中では、センサーにつなぐ口があるときだけ、センサーランとセンサーの枠を出す
  const sensorOk = shape === 'web' || sensorSupported
  const modes: RunMode[] = sensorOk ? ['waist', 'treadmill', 'sensor'] : ['waist', 'treadmill']
  return { modes, picker: true, sensors: sensorOk, labLink: shape === 'devApp', theoryLink: true, storeNote: false }
}

// 出すアプリの腰スマホの説明（声にするのはピッチと腰の沈み。センサー・センサーランはないので書かない）
export const STORE_WAIST_NOTE = 'スマホを腰のベルトかウエストポーチに付けて外を走り、ピッチが落ちたり腰が沈んだりしたら、声で知らせます。走り始めたら画面を消して、ポーチに入れてかまいません'
