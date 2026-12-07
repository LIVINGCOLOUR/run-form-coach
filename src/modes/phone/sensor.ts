import type { PhoneMeasure } from './signal'
import type { GpsFix } from './speed'
import type { AccSign } from './axes'

// ウェブ（Safari）の動きのセンサー（DeviceMotion）と、画面が消えないようにする仕組み（Wake Lock）
//
// 値の決まり（signal.ts の PhoneMeasure と、記録の印 MOTION_AXES。くわしくは axes.ts）：
//   加速度：accelerationIncludingGravity（m/s²、重力を含む）を、W3C の向き（止まっていると上向きに約 +9.8）にそろえて渡す。
//     iOS のウェブ（WebKit）は3つの軸の符号がそろって逆なので、呼ぶ側が accSign（axes.ts の browserAccSign。iOS・iPadOS は −1）を渡す。
//     見る役のピッチ・上下動・ブレーキなどは符号がそろって逆でも同じ値になる（phone.test.ts）が、左右の名前（side.ts）は上向きの符号で決まるので、そろえる
//   角速度：rotationRate は deg/s なので rad/s に直す。alpha が x 軸、beta が y 軸、gamma が z 軸まわり（W3C の仕様の 6.3.2、WebKit・Chromium の実装。
//     sim/result-phone-axes.md の ①）。2026-12-07 より前は alpha を z 軸と読んでいて（MDN の説明と同じ）、記録の gx・gy・gz は本当は y・z・x 軸まわりだった

const DEG = Math.PI / 180

// 動きのセンサーの値の形（DeviceMotionEvent のうち使うところだけ。テストで作りやすいように）
export interface MotionLike {
  accelerationIncludingGravity: { x: number | null; y: number | null; z: number | null } | null
  rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null
}

// 1回分のセンサーの値を、見る役に渡す形に直す。加速度が取れないときは null。
// accSign：加速度にかける数（ブラウザの値を W3C の向きにする。axes.ts の browserAccSign）。模擬データ（W3C の向きで作ってある）は 1
export function toMeasure(e: MotionLike, t: number, accSign: AccSign = 1): PhoneMeasure | null {
  const a = e.accelerationIncludingGravity
  if (!a || a.x === null || a.y === null || a.z === null) return null
  const m: PhoneMeasure = { t, ax: a.x * accSign, ay: a.y * accSign, az: a.z * accSign }
  const r = e.rotationRate
  if (r && r.alpha !== null && r.beta !== null && r.gamma !== null) {
    m.gx = r.alpha * DEG
    m.gy = r.beta * DEG
    m.gz = r.gamma * DEG
  }
  return m
}

// 見る役の形の値（W3C の向き・rad/s）を、ブラウザが出す形（DeviceMotionEvent。角速度は deg/s）にする。模擬データを同じ道に通すため（toMeasure の逆）
export function toMotionLike(m: PhoneMeasure): MotionLike {
  return {
    accelerationIncludingGravity: { x: m.ax, y: m.ay, z: m.az },
    rotationRate: m.gx === undefined ? null : { alpha: m.gx / DEG, beta: m.gy! / DEG, gamma: m.gz! / DEG },
  }
}

export type MotionPermission = 'granted' | 'denied' | 'unsupported'

// iPhone では、押したとき（タップの流れの中）に許可を求める。許可の仕組みがない端末はそのまま使える。
// 最後に求めた結果は motionPermission に残す（センサーランの腰のスマホが、記録に残す。waist.ts）
export let motionPermission: MotionPermission | null = null
export async function requestMotionPermission(): Promise<MotionPermission> {
  motionPermission = await askMotion()
  return motionPermission
}
async function askMotion(): Promise<MotionPermission> {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return 'unsupported'
  const DME = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent
  try {
    if (DME?.requestPermission) return (await DME.requestPermission()) === 'granted' ? 'granted' : 'denied'
  } catch {
    return 'denied'
  }
  return 'granted'
}

// センサーの値を受け取り始める。止めるための関数を返す
export function listenMotion(cb: (e: MotionLike, interval: number | null) => void): () => void {
  const h = (e: DeviceMotionEvent) => cb(e, typeof e.interval === 'number' ? e.interval : null)
  window.addEventListener('devicemotion', h)
  return () => window.removeEventListener('devicemotion', h)
}

// 画面が消えないようにする仕組みは、センサーランと共通なので core/wake.ts に置いた
export { keepAwake, requestWakeLock, wakeLockHeld } from '../../core/wake'

// 位置情報（外で走るとき、GPS の速さで判定を止めるため。speed.ts）
//   許可は、ホームで外を選んでスマホ版のボタンを押したときに、動きのセンサーの許可とまとめて求める（requestLocation）。
//   許可されたら、走る画面で位置を受け取り続ける（watchLocation）
export type LocationPermission = 'granted' | 'denied' | 'unsupported'

// 許可を求める。許可の画面が出て、答えが決まるまで待つ。許可されたあと位置がすぐ取れなくても（屋内など）granted
export function requestLocation(): Promise<LocationPermission> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve('unsupported')
  return new Promise((done) => {
    navigator.geolocation.getCurrentPosition(
      () => done('granted'),
      (e) => done(e.code === e.PERMISSION_DENIED ? 'denied' : 'granted'),
      { enableHighAccuracy: true, timeout: 3000, maximumAge: 60000 },
    )
  })
}

// 位置を受け取り始める。t は受け取った時刻（performance.now() の秒。センサーの値と同じ時計）。止めるための関数を返す
// 許可されていない・取れないときは onError に code（1=許可されていない、2=取れない、3=時間切れ）
export function watchLocation(cb: (f: GpsFix) => void, onError?: (code: number) => void): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError?.(2)
    return () => {}
  }
  const id = navigator.geolocation.watchPosition(
    (p) => {
      const c = p.coords
      cb({ t: performance.now() / 1000, lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, speed: c.speed, altitude: c.altitude, altitudeAccuracy: c.altitudeAccuracy })
    },
    (e) => onError?.(e.code),
    { enableHighAccuracy: true, maximumAge: 0 },
  )
  return () => navigator.geolocation.clearWatch(id)
}
