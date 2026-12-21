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
  wear: boolean // 腰スマホの設定に「スマホの位置」を出すか。いまは記録に残すだけで、声も測り方も変わらない。出すアプリは記録を端末の外に出さないので、聞かない
}

// sensorSupported：アプリの中で、センサーにつなぐ口（ネイティブの Bluetooth）があるか（ble.ts の sensors.supported）
export function homeParts(shape: AppShape, sensorSupported: boolean): HomeParts {
  if (shape === 'storeApp') return { modes: ['waist'], picker: false, sensors: false, labLink: false, theoryLink: false, storeNote: true, wear: false }
  // アプリの中では、センサーにつなぐ口があるときだけ、センサーランとセンサーの枠を出す
  const sensorOk = shape === 'web' || sensorSupported
  const modes: RunMode[] = sensorOk ? ['waist', 'treadmill', 'sensor'] : ['waist', 'treadmill']
  return { modes, picker: true, sensors: sensorOk, labLink: shape === 'devApp', theoryLink: true, storeNote: false, wear: true }
}

// 出すアプリの腰スマホの説明（声にするのはピッチと腰の沈み。センサー・センサーランはないので書かない）。
// ホームのいちばん上に、1文だけ出す（読ませる説明を減らす。画面を消してよいことは、走る画面で言う）
export const STORE_WAIST_NOTE = 'スマホを腰に付けて外を走ると、ピッチが落ちたとき・腰が沈んだときに、声で知らせます。'
