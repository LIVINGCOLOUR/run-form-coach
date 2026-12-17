import type { UploadPayload } from '../../core/upload/queue'
import type { PhoneSession } from './session'

// 走ったあとに1問だけ聞く「きつさ」（2026-12-17 本人の OK）。きつさと、後半のフォームの崩れの関係を見る材料にする。
// まだ使い道（結果の見せ方・声の線）は決めていないので、聞くのはテスト用のページ（/lab/）だけ（screens/EffortCard.tsx）。
// 尺度：走り全体のきつさを1つの数で答える session-RPE の CR-10（Foster の直した版。0〜10）。言葉のある段だけを選べるようにする
//   （0＝休みは走ったあとには使わないので出さない。6・8・9 は元の表にも言葉がない）。
//   言葉と数の組は Haddad 2017 の総説の表（https://doi.org/10.3389/fnins.2017.00612）。日本語は、ここで訳したもの（確かめられた日本語版ではない）。
//   研究では終わって30分後に聞くことが多い。ここでは走ったあとに答えやすいときでよいことにし、答えた時刻を残す
export const EFFORT_STEPS = [
  { rpe: 1, label: 'とても楽' },
  { rpe: 2, label: '楽' },
  { rpe: 3, label: 'ふつう' },
  { rpe: 4, label: 'ややきつい' },
  { rpe: 5, label: 'きつい' },
  { rpe: 7, label: 'とてもきつい' },
  { rpe: 10, label: '限界' },
] as const

export interface Effort {
  rpe: number
  at: number // 答えた時刻（epoch ms）
}

export const effortLabel = (e: Effort) => EFFORT_STEPS.find((s) => s.rpe === e.rpe)?.label ?? `${e.rpe}`

// 走り始めからこの時間までの走りだけ聞く（前の走りのきつさは、あとからでは思い出せない）
const ASK_WITHIN_MS = 24 * 3600_000
// 記録（logId）のない走りは、どの走りの答えか Mac 側で分からないので聞かない
export const asksEffort = (s: Pick<PhoneSession, 'startedAt' | 'logId'>, now: number) => !!s.logId && now - s.startedAt < ASK_WITHIN_MS

// Mac へ送る順番待ちの種類と id。走りの記録は、走り終わるとすぐ送り始めて上書きもできないので、答えは別の小さいファイルで送る。
// 選び直したら、答えた時刻のちがう別のファイルになる（Mac では at が新しいほうを使う）
export const EFFORT_UPLOAD = 'effort'
export const effortUploadId = (logId: string, e: Effort) => `${logId}-e${e.at}`
const logIdOf = (uploadId: string) => uploadId.replace(/-e\d+$/, '')

// 送る中身。走りの記録と同じ { log, … } の形（npm run logs が log のあるファイルだけを受け取る）
export function effortPayload(uploadId: string, sessions: PhoneSession[], phoneLogName: (startedAt: number) => string): UploadPayload | undefined {
  const id = logIdOf(uploadId)
  const s = sessions.find((x) => x.logId === id)
  if (!s?.effort) return undefined
  return {
    name: phoneLogName(s.startedAt).replace('rfc-phone-', 'rfc-effort-'),
    data: { log: { id, mode: 'effort', startedAt: s.startedAt }, effort: { ...s.effort, label: effortLabel(s.effort) } },
  }
}
