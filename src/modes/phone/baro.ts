import type { PhoneLog } from './log'

// 気圧計の高さ（iPhone アプリの記録の baro。log.ts の PHONE_BARO_COLUMNS）を、Mac の採点（npm run grade）の区間ごとに見る。
// 記録だけで、判定には使わない（2026-12-18 から記録。坂で接地・上下動の値が変わるかを、あとで確かめるため）。
// 区間の高さの変わり：区間の終わりの BARO_EDGE_SEC 秒の高さの真ん中 − 始めの BARO_EDGE_SEC 秒の高さの真ん中（m。上りがプラス）

export const BARO_EDGE_SEC = 5 // 区間の始め・終わりの高さを出す秒（気圧計の細かいゆれをならす）

export interface BaroPoint {
  T: number // ふつうの時刻 ms
  m: number // 気圧計を動かし始めたところからの高さ m
}

// 記録の気圧計の値。ない記録（ウェブ・2026-12-18 より前・気圧計のない端末）は空
export function baroPoints(log: Pick<PhoneLog, 'baro' | 'baroColumns'>): BaroPoint[] {
  const cols = log.baroColumns ?? []
  const [iw, ia] = [cols.indexOf('wallMs'), cols.indexOf('relAltM')]
  if (!log.baro || iw < 0 || ia < 0) return []
  return log.baro.filter((r) => r[iw] !== null && r[ia] !== null).map((r) => ({ T: r[iw] as number, m: r[ia] as number }))
}

const middle = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((p, q) => p - q)
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

// start〜end（ms）の高さの変わり（m）。始めか終わりに値がなければ null
export function baroRise(ps: BaroPoint[], start: number, end: number, edgeSec = BARO_EDGE_SEC): number | null {
  const e = Math.min(edgeSec * 1000, (end - start) / 2)
  const a = middle(ps.filter((p) => p.T >= start && p.T < start + e).map((p) => p.m))
  const b = middle(ps.filter((p) => p.T >= end - e && p.T < end).map((p) => p.m))
  return a === null || b === null ? null : b - a
}

// 区間ごとの高さの変わりの表（Markdown の行）。気圧計の値がない記録は空
export function baroTable(log: Pick<PhoneLog, 'baro' | 'baroColumns'>, segs: { name: string; start: number; end: number }[]): string[] {
  const ps = baroPoints(log)
  if (!ps.length) return []
  const fmt = (x: number | null) => (x === null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`)
  const lo = ps.reduce((x, p) => Math.min(x, p.m), Infinity)
  const hi = ps.reduce((x, p) => Math.max(x, p.m), -Infinity)
  const out = [
    '### 気圧計の高さの変わり（記録だけ。判定には使っていない）',
    '',
    `区間の終わりの ${BARO_EDGE_SEC} 秒の高さの真ん中 − 始めの ${BARO_EDGE_SEC} 秒の真ん中（m。上りがプラス）。走り全体の高さの幅は ${(hi - lo).toFixed(1)} m（値 ${ps.length} 個）`,
    '',
    '| 区間 | 高さの変わり m | 値の数 |',
    '|---|---|---|',
  ]
  for (const s of segs) {
    const n = ps.filter((p) => p.T >= s.start && p.T < s.end).length
    out.push(`| ${s.name} | ${fmt(baroRise(ps, s.start, s.end))} | ${n} |`)
  }
  out.push('')
  return out
}
