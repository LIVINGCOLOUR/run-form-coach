import { CADENCE_BODY } from './params'

// 体格と速さの目安との比べ（params.ts の CADENCE_BODY。docs/phone-spec.md 機能2）。
// 身長を入れた人だけ、外で走り始めの基準ができたとき1回だけ見る。基準のピッチが目安より CADENCE_BODY.line% 以上低ければ言う（session.ts）。
// 身長は端末の中だけ（storage.ts の loadPhoneHeight）。記録には身長を入れず、目安からの差（整数の %）だけを残す

// 見たけれど言わない・見なかった理由
//   noHeight：身長を入れていない、treadmill：トレッドミル（GPS の速さがない）、noSpeed：走り始めの速さが分からなかった、
//   speed：走り始めの速さが目安を当てる範囲の外、kind：練習・テスト・崩しの撮影・答えつきの記録（ふつうの走りだけで見る）
export type BodySkip = 'noHeight' | 'treadmill' | 'noSpeed' | 'speed' | 'kind'
export type BodyCheck = { result: 'low' | 'ok'; base: number; ref: number; pct: number } | { result: 'skip'; reason: BodySkip }

// 入れられる身長か（cm）
export const heightOk = (cm: number | null | undefined): cm is number =>
  typeof cm === 'number' && Number.isFinite(cm) && cm >= CADENCE_BODY.minCm && cm <= CADENCE_BODY.maxCm

// 体格と速さの目安のピッチ（歩/分）。年齢は CADENCE_BODY.age に固定
export function bodyCadenceRef(heightCm: number, kmh: number): number {
  const e = CADENCE_BODY.eq
  return e.c + e.age * CADENCE_BODY.age + (e.heightM * heightCm) / 100 + e.kmh * kmh
}

// base：走り始めの基準のピッチ（歩/分）、speedMs：基準の速さ（m/s。トレッドミルでは undefined、分からなければ null）
export function bodyCadenceCheck(o: { heightCm: number | null; base: number; speedMs: number | null | undefined; special: boolean }): BodyCheck {
  if (o.special) return { result: 'skip', reason: 'kind' }
  if (!heightOk(o.heightCm)) return { result: 'skip', reason: 'noHeight' }
  if (o.speedMs === undefined) return { result: 'skip', reason: 'treadmill' }
  if (o.speedMs === null) return { result: 'skip', reason: 'noSpeed' }
  const kmh = o.speedMs * 3.6
  if (kmh < CADENCE_BODY.minKmh || kmh > CADENCE_BODY.maxKmh) return { result: 'skip', reason: 'speed' }
  const ref = bodyCadenceRef(o.heightCm, kmh)
  const pct = ((o.base - ref) / ref) * 100
  return { result: pct <= -CADENCE_BODY.line ? 'low' : 'ok', base: o.base, ref, pct }
}

// 記録の出来事。目安のピッチは書かない（記録の基準の速さ ref:speed と合わせると、身長がそのまま逆算できるため）。差は整数の % だけ。
// それでも、記録の1秒ごとのピッチと速さと合わせれば、身長は ±2cm ほどの幅で逆算できる（丸めの 0.5% ≒ 0.85 歩/分 ÷ 44.2 歩/分/m。こちらの計算）
//   cadence:low:<差%>（言った）・cadence:lowcheck:ok:<差%>（見たが言わない）・cadence:lowcheck:<理由>（見なかった）
export function bodyCheckEvent(c: BodyCheck): string {
  if (c.result === 'skip') return `cadence:lowcheck:${c.reason}`
  const p = Math.round(c.pct)
  return c.result === 'low' ? `cadence:low:${p}` : `cadence:lowcheck:ok:${p}`
}
