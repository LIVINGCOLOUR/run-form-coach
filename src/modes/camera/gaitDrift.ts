// ピッチ・上下動を、今日の基準（その日の自分）からの変化で見る（数字と根拠は params.ts の GAIT_DRIFT、仮想実験は sim/result-gait-coach.md）。
//   1歩ずつの値は gait.ts の GaitWatch（着地と同じ山で区切った1歩の長さと、腰の上下の幅）。
//   窓：直近 GAIT_DRIFT.window 秒に測れた歩の、1歩の長さの平均（ピッチ）と上下動の中央値。歩が GAIT_DRIFT.minSteps に足りなければ出さない
//     （安定して走っている間は10秒のうち3秒しか骨格を取らないので、窓の歩は細かく見ているときの約3割になる）。
//     1歩の長さは平均にする：となりの歩は山を1つ分け合うので、続いた歩の長さを足すと、両端の山の時刻の差になり、山の時刻のぶれ（毎秒約12コマ）が打ち消し合う。
//     中央値ではこの打ち消しがなく、仮想実験のふつうの走りで、窓の揺れが大きかった（sim/result-gait-coach.md）。
//     ただし山を1つ取り逃がすと、2歩ぶんが1歩に数えられて平均を押し上げる（ピッチが高い速い走りで、2歩ぶんでも GAIT.stepMax の 0.6秒に入る）。
//     そこで、窓の1歩の長さの中央値の GAIT_DRIFT.stepLo〜stepHi 倍の外の歩は、平均に入れない
//   基準：今日の基準（姿勢と同じ秒。coach.ts の Pool）にためた歩の平均と、その秒の速さの目安の中央値。速さが変わったとみたら、姿勢といっしょに新しい速さでため直す
//   ピッチの下がり（%）＝（基準のピッチ − 窓のピッチ）÷ 基準のピッチ × 100。上下動の増え（%）＝（窓 − 基準）÷ 基準 × 100
import type { GaitStep } from './gait'
import { median } from './landing'
import { GAIT_DRIFT } from './params'

export interface GaitRef {
  sec: number // 1歩の長さの平均（秒）
  speed: number // 速さの目安（landing.ts の speedOf と同じ、脚の長さ／秒）の中央値。無ければ NaN
  vo: number // 上下動の中央値（脚の長さに対する割合）
  n: number // 基準にした歩の数
}

export interface GaitWin {
  spm: number // ピッチ（歩／分）
  vo: number // 上下動（脚の長さに対する割合）
  n: number // 窓の歩の数
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

// 1歩の長さの平均（中央値から大きく外れた歩は除く。上の説明）
export function stepSecOf(secs: number[]): number {
  const m = median(secs)
  const ok = secs.filter((x) => x >= m * GAIT_DRIFT.stepLo && x <= m * GAIT_DRIFT.stepHi)
  return ok.length ? mean(ok) : m
}

// ためた歩と、ためた秒の速さの目安から基準を作る。歩が GAIT_DRIFT.refSteps に足りなければ null（その間はピッチ・上下動を比べない）
export function gaitRefOf(steps: GaitStep[], sv: number[] = []): GaitRef | null {
  if (steps.length < GAIT_DRIFT.refSteps) return null
  const v = sv.filter((x) => x > 0)
  return { sec: stepSecOf(steps.map((s) => s.sec)), speed: v.length ? median(v) : NaN, vo: median(steps.map((s) => s.vo)), n: steps.length }
}

// now（コマの時刻、秒）までの直近 GAIT_DRIFT.window 秒の窓。歩が足りなければ null
export function gaitWindowOf(steps: GaitStep[], now: number): GaitWin | null {
  const from = now - GAIT_DRIFT.window
  const ws: GaitStep[] = []
  for (let i = steps.length - 1; i >= 0 && steps[i].t > from; i--) ws.push(steps[i])
  if (ws.length < GAIT_DRIFT.minSteps) return null
  return { spm: 60 / stepSecOf(ws.map((s) => s.sec)), vo: median(ws.map((s) => s.vo)), n: ws.length }
}

// 基準からの変化：ピッチの下がり（%、下がると正）と上下動の増え（%、増えると正）
export function gaitDriftOf(ref: GaitRef, w: GaitWin): { drop: number; rise: number } {
  const refSpm = 60 / ref.sec
  return { drop: ((refSpm - w.spm) / refSpm) * 100, rise: ref.vo > 0 ? ((w.vo - ref.vo) / ref.vo) * 100 : 0 }
}
