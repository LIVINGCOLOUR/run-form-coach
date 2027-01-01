import type { AppShape } from '../core/appShape'

// ホームに出すもの（入り口の選び方・センサーの枠・テスト用のページへの入り口）を、アプリの形（core/appShape.ts）で決める。
// ウェブと開発用のアプリは今までどおり。App Store に出すアプリは腰スマホだけ（2026-12-19 本人の決め：最初に出すのは腰スマホ・日本語だけ。声はピッチと腰の沈み。2026-12-21 本人の決め）

export type RunMode = 'treadmill' | 'waist' | 'sensor'

export interface HomeParts {
  modes: RunMode[] // 出す走り方（並びはホームの並び）
  picker: boolean // 走り方を選ぶボタンを出すか（1つしかなければ出さない）
  sensors: boolean // センサーの枠
  labLink: boolean // テスト用のページ /lab/ への入り口
  theoryLink: boolean // フォームの見方（/theory/）への入り口。ページはカメラ版の説明がほとんどなので、出すアプリでは出さない（腰スマホの節ができるまで）
  wear: boolean // 腰スマホの設定に「スマホの位置」を出すか。いまは記録に残すだけで、声も測り方も変わらない。出すアプリは記録を端末の外に出さないので、聞かない
}

// sensorSupported：アプリの中で、センサーにつなぐ口（ネイティブの Bluetooth）があるか（ble.ts の sensors.supported）
export function homeParts(shape: AppShape, sensorSupported: boolean): HomeParts {
  if (shape === 'storeApp') return { modes: ['waist'], picker: false, sensors: false, labLink: false, theoryLink: false, wear: false }
  // アプリの中では、センサーにつなぐ口があるときだけ、センサーランとセンサーの枠を出す
  const sensorOk = shape === 'web' || sensorSupported
  const modes: RunMode[] = sensorOk ? ['waist', 'treadmill', 'sensor'] : ['waist', 'treadmill']
  return { modes, picker: true, sensors: sensorOk, labLink: shape === 'devApp', theoryLink: true, wear: true }
}

// 走り方の説明。何をしてくれるかを、1文・50字までで言う。どの形（ウェブ・開発用・App Store）でも同じ文にする。
// 画面を消してよいか・スマホの入れ方・2つの立ち方は、走る画面が言うので、ここには書かない（読ませる説明を減らす。2026-12-21・25 本人の指摘）。
// 腰スマホで声にするのはピッチと腰の沈み（2026-12-21 本人の決め）。説明のすぐ下に「なぜ、この2つ？」（src/why/）を1行だけ出す
export const MODE_NOTE: Record<RunMode, string> = {
  waist: 'スマホを腰に付けて外を走ると、ピッチが落ちたとき・腰が沈んだときに、声で知らせます。',
  treadmill: '横のカメラで全身を見て、崩れたら声で知らせます。',
  sensor: 'センサーだけで外を走り、崩れた場所が震えます。',
}

// センサーの枠を開いたときに出す一言：選んだ走り方で、つないだセンサーをどう使うか（センサーランは、上の説明で言っている）。
// native：iPhone アプリの中か（アプリの腰スマホは、計算をアプリの側で動かしていて、センサーはまだ使わない）
export function sensorUse(mode: RunMode, native: boolean): string | undefined {
  if (mode === 'treadmill') return 'つなぐと、カメラといっしょに使います。'
  if (mode === 'waist') return native ? '腰スマホの走りでは、まだ使いません（センサーランで使います）。' : 'つなぐと、腰スマホといっしょに使います（知らせは振動だけ）。'
  return undefined
}
