// 付け方のずれの本番の (a)(b)(c) と、いちばん効いたずれ（sim/blender-mount-shift.sim.ts の report）。
// 数え方・合格の線は計画書 sim/plan-blender-mount.md の 4・5 と「読み方（その2）」（結果を見る前に決めた）
import type { Combo, Look, Treat } from './mount-lib'
import { A_KEYS, B_KEYS, C_KEYS, type ComboRec, type NoiseKind } from './mount-shift'

type Data = { id: string; sp: string; sec: number; none: ComboRec; combos: ComboRec[] }
const FORMS = [
  { k: 'groucho1', name: '接地 +7%・力の山 −16%（groucho1）' },
  { k: 'groucho2', name: '接地 +15%・力の山 −23%（groucho2）' },
] as const
const B_NAMES = ['接地 +15%（較正あり）', '接地 +15%（較正なし）', '上下動 +30%（較正あり）', '上下動 +30%（較正なし）', 'WAIST_SIT（較正あり）', 'WAIST_SIT（基準の作り直しなし）']
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const qt = (xs: number[], p: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const PROV = '**仮：ずれの幅の一部（位置・ひねり・ゆるさ・急なずれ）は仮の値で、揺れは本物に合わせられていない（計画書の直し②・④）。**'

export function shiftReport(data: Data[], combosOf: (sp: string) => Combo[], treats: Treat[]): string {
  const L: string[] = []
  const say = (s = '') => L.push(s)
  const speeds = [...new Set(data.map((d) => d.sp))].sort()
  say('# 腰スマホの付け方のずれ：本番の (a)(b)(c)（sim/blender-mount-shift.sim.ts）')
  say()
  say(PROV)
  say()
  say(`数え方は計画書の 4・5 と「読み方（その2）」。研究データの人 × 速さ：${speeds.map((sp) => `秒速 ${Number(sp) / 10}m ${data.filter((d) => d.sp === sp).length} 人 × ${combosOf(sp).length} 通り`).join('・')}。` +
    `1 本あたり ${fx(mean(data.map((d) => d.sec / (d.combos.length + 1))), 1)} 秒。`)
  const chk = data.flatMap((d) => [d.none, ...d.combos].map((c) => c.chk))
  say(`数え直しの確かめ（ゆれなし。アプリの値・waist:sit と、数え直しが違った秒・回数の合計）：腰スマホのモード ${chk.reduce((s, c) => s + c[0], 0)}・センサーラン ${chk.reduce((s, c) => s + c[1], 0)}（${chk.length} 本）`)
  say()
  const verdicts: string[] = []

  for (const sp of speeds) {
    const ds = data.filter((d) => d.sp === sp)
    const cs = combosOf(sp)
    const nP = ds.length
    const spName = `秒速 ${Number(sp) / 10}m`
    say(`## ${spName}（${nP} 人 × ${cs.length} 通り）`)
    say()
    // ---- (a) ----
    say('### (a) 向きの残り方')
    say()
    say('各欄：組み合わせごとに「5 つの扱いのうち、いちばん少ない、崩れの向きに動いた人の割合」をとり、それが 75% 以上の組み合わせの割合（合格は 90% 以上）／組み合わせの真ん中の人数／ずれなしの人数。較正ありで区間を全部止められた人は「動かなかった」と数えた')
    say()
    say(`| 値 | ${FORMS.map((f) => f.name).join(' | ')} |`)
    say(`|---|${FORMS.map(() => '---').join('|')}|`)
    const aScore = new Map<number, number[]>() // 組み合わせ → groucho2 の値ごとの、いちばん悪い扱いの割合
    for (let j = 0; j < A_KEYS.length; j++) {
      const cells = FORMS.map((f) => {
        const worst = cs.map((_, i) => Math.min(...treats.map((t) => mean(ds.map((d) => d.combos[i].f[f.k][t].mv[j])))))
        if (f.k === 'groucho2') worst.forEach((w, i) => aScore.set(i, [...(aScore.get(i) ?? []), w]))
        const none = Math.min(...treats.map((t) => mean(ds.map((d) => d.none.f[f.k][t].mv[j]))))
        const pass = mean(worst.map((w) => (w >= 0.75 ? 1 : 0)))
        const ok = pass >= 0.9
        if (f.k === 'groucho2' || !ok)
          verdicts.push(`${spName}・(a)・${A_KEYS[j]}・${f.k}：${ok ? '合格（仮想）' : `落ちた。この幅の付け方のずれでは、決まった崩れ（${f.name.replace(/（.*/, '')}）に対して、${A_KEYS[j]}の値は向きが残らなかった（崩れの向きに動いた人：組み合わせの真ん中で ${Math.round(qt(worst, 0.5) * nP)}/${nP}、悪い 1 割の端で ${Math.round(qt(worst, 0.1) * nP)}/${nP}）`}`)
        return `${fx(pass * 100, 0)}%${ok ? '' : '（×）'}／${Math.round(qt(worst, 0.5) * nP)}/${nP}／${Math.round(none * nP)}/${nP}`
      })
      say(`| ${A_KEYS[j]} | ${cells.join(' | ')} |`)
    }
    const st = mean(ds.flatMap((d) => d.combos.flatMap((c) => FORMS.flatMap((f) => treats.map((t) => c.f[f.k][t].st)))))
    say()
    say(`較正ありの腰スマホのモードで、崩れの区間を全部止めた割合（人 × 組み合わせ × 崩れ × 扱い）：${fx(st * 100, 1)}%`)
    say()
    // ---- (b) ----
    say('### (b) 拾える割合の残り方（保持率）')
    say()
    say('ずれなしで線を越えた人のうち、ずれありでも越えた人の割合（人 × 組み合わせ、扱いごと）。(b) を出すのは、ずれなしで越えた人が半分以上の扱いだけ。各欄：出せる扱いのいちばん悪い保持率（その扱い）／組み合わせごとの保持率の 10% の点。合格は groucho2 で 0.8 以上')
    say()
    say(`| 線 | ${FORMS.map((f) => f.name).join(' | ')} |`)
    say(`|---|${FORMS.map(() => '---').join('|')}|`)
    const bWorst = new Map<string, number>()
    B_KEYS.forEach((_, b) => {
      const cells = FORMS.map((f) => {
        const elig = treats.filter((t) => ds.filter((d) => d.none.f[f.k][t].x[b]).length >= nP / 2)
        if (!elig.length) return '出さない（ずれなしで半分に届かない）'
        const ret = elig.map((t) => {
          let num = 0
          let den = 0
          const per: number[] = []
          cs.forEach((_, i) => {
            let n1 = 0
            let d1 = 0
            for (const d of ds) if (d.none.f[f.k][t].x[b]) {
              d1++
              if (d.combos[i].f[f.k][t].x[b]) n1++
            }
            num += n1
            den += d1
            if (d1) per.push(n1 / d1)
          })
          return { t, r: num / den, p10: qt(per, 0.1) }
        }).sort((a, b2) => a.r - b2.r)
        const w = ret[0]
        bWorst.set(`${f.k}/${b}`, w.r)
        if (f.k === 'groucho2')
          verdicts.push(`${spName}・(b)・${B_NAMES[b]}・groucho2：${w.r >= 0.8 ? '合格（仮想）' : `落ちた。保持率 ${fx(w.r)}（扱い ${w.t}）。ずれなしで拾えた人のうち、ずれありでも拾えたのは ${fx(w.r * 100, 0)}%`}`)
        return `${fx(w.r)}（${w.t}、出せる扱い ${elig.length}/5）／${fx(w.p10)}`
      })
      say(`| ${B_NAMES[b]} | ${cells.join(' | ')} |`)
    })
    say()
    // ---- (c) ----
    say('### (c) ふつうの走りでの外れた声（10 分あたり）')
    say()
    say('印の点のふつうの走りの 3〜15 分。各欄：全部の平均／組み合わせの 90% の点（合格は 0.1 以下 かつ 0.5 以下）。「本人の幅」は 5 の形（白い雑音・ゆっくりした変わり）。ずれなしの平均も並べる')
    say()
    say('| 値 | ずれなし | 仮想のまま | 本人の幅（白い雑音） | 本人の幅（ゆっくり） | 判定 |')
    say('|---|---|---|---|---|---|')
    const rate = (c: ComboRec, v: NoiseKind, j: number) => (c.c[v][j] * 10) / 12
    const cMean = new Map<number, number[]>()
    const cRes = new Map<string, { m: number; p90: number }>()
    C_KEYS.forEach((name, j) => {
      const cell = (v: NoiseKind) => {
        const per = cs.map((_, i) => mean(ds.map((d) => rate(d.combos[i], v, j))))
        if (v === 'base') per.forEach((x, i) => cMean.set(i, [...(cMean.get(i) ?? []), x]))
        const r = { m: mean(per), p90: qt(per, 0.9) }
        cRes.set(`${v}/${j}`, r)
        return r
      }
      const none = mean(ds.map((d) => rate(d.none, 'base', j)))
      const [b, w, s] = (['base', 'white', 'slow'] as const).map(cell)
      const ok = (r: { m: number; p90: number }) => r.m <= 0.1 && r.p90 <= 0.5
      const verdict = ok(b) && ok(w) && ok(s) ? '合格' : ok(b) ? '仮想では合格、本人の幅では未確定' : '落ちた'
      verdicts.push(`${spName}・(c)・${name}：${verdict}（平均 ${fx(b.m)}・90% の点 ${fx(b.p90)}。本人の幅 白 ${fx(w.m)}・${fx(w.p90)}／ゆっくり ${fx(s.m)}・${fx(s.p90)}）`)
      const f = (r: { m: number; p90: number }) => `${fx(r.m)}／${fx(r.p90)}${ok(r) ? '' : '（×）'}`
      say(`| ${name} | ${fx(none)} | ${f(b)} | ${f(w)} | ${f(s)} | ${verdict} |`)
    })
    const stop = mean(ds.flatMap((d) => d.combos.map((c) => c.stop[0])))
    const stopS = mean(ds.flatMap((d) => d.combos.map((c) => c.stop[1])))
    say()
    say(`止めた秒の割合（ふつう 3〜15 分の走った秒のうち、判定しなかった秒）：腰スマホのモード（較正あり）${fx(stop * 100, 1)}%・センサーランの腰 ${fx(stopS * 100, 1)}%（ずれなし ${fx(mean(ds.map((d) => d.none.stop[0])) * 100, 1)}%・${fx(mean(ds.map((d) => d.none.stop[1])) * 100, 1)}%）`)
    say()
    // ---- 4.3 較正 ----
    say('### 較正のあり・なし（4.3：ありのほうが (c) を減らし、(b) を 0.1 より下げない）')
    say()
    for (const [on, off, name] of [[0, 1, '接地 +15%'], [2, 3, '上下動 +30%'], [4, 5, 'WAIST_SIT']] as const) {
      const cOn = cRes.get(`base/${on}`)!.m
      const cOff = cRes.get(`base/${off}`)!.m
      const bOn = bWorst.get(`groucho2/${on}`)
      const bOff = bWorst.get(`groucho2/${off}`)
      const bOk = bOn === undefined || bOff === undefined ? null : bOn >= bOff - 0.1
      const ok = cOn < cOff && bOk !== false
      say(`- ${name}：(c) あり ${fx(cOn)}・なし ${fx(cOff)}、(b)（groucho2）あり ${bOn === undefined ? '-' : fx(bOn)}・なし ${bOff === undefined ? '-' : fx(bOff)} → ${ok ? '較正ありで合格' : '較正ありの合格に届かない'}${bOk === null ? '（(b) は出せない）' : ''}`)
    }
    say()
    // ---- いちばん効いたずれ ----
    say('### いちばん効いたずれ')
    say()
    say('組み合わせごとの 2 つの見方：(a) groucho2 の 10 の値の「いちばん悪い扱いの動いた割合」の平均（小さいほど悪い）、(c) 6 つの値の 10 分あたりの回数の平均（仮想のまま。大きいほど悪い）。' +
      '続いた値は、ずれの大きさ（位置・傾き・ひねりは絶対値）の上の 1/4 と下の 1/4 の組み合わせの平均の差（上 − 下）。種類は、種類ごとの平均のいちばん大きい差。差の大きい順')
    say()
    const outA = cs.map((_, i) => mean(aScore.get(i) ?? []))
    const outC = cs.map((_, i) => mean(cMean.get(i) ?? []))
    for (const [label, out, worse] of [['(a) 向き', outA, -1], ['(c) 外れた声', outC, 1]] as const) {
      const rows = effects(cs, out)
      say(`#### ${label}`)
      say()
      say('| 順 | ずれ | 差（悪くなる向きを ＋） | 中身 |')
      say('|---|---|---|---|')
      rows.map((r) => ({ ...r, bad: r.d * worse })).sort((a, b) => Math.abs(b.bad) - Math.abs(a.bad)).slice(0, 10).forEach((r, i) => say(`| ${i + 1} | ${r.name} | ${fx(r.bad, 3)} | ${r.note} |`))
      say()
    }
  }
  say('## 判定（4.2 の言い方）')
  say()
  say(PROV)
  say()
  for (const v of verdicts) say(`- ${v}`)
  say()
  say('## 限界')
  say()
  say('- 揺れ（ばね・ダンパーの段）は、本物の記録に合わせられなかった（sim/result-wobble-fit.md）。仮想の値の幅は本物と同じではない。(c) の「本人の幅」の形はその穴を埋める仮の足し方')
  say('- 研究データの走りは約 28 秒を 15 分につないだもの。ゆっくりした変わりと歩ごとのばらつきは小さい')
  say('- 崩れは作り方（③）で決めたもので、本物の腰落ちを拾えるかは言わない（5）')
  say()
  return L.join('\n') + '\n'
}

// ずれの大きさごとの差
function effects(cs: Combo[], out: number[]): { name: string; d: number; note: string }[] {
  const res: { name: string; d: number; note: string }[] = []
  const cont = (name: string, f: (c: Combo) => number | null) => {
    const xs = cs.map((c, i) => ({ x: f(c), y: out[i] })).filter((p): p is { x: number; y: number } => p.x !== null && Number.isFinite(p.y))
    if (xs.length < 8) return
    const s = [...xs].sort((a, b) => a.x - b.x)
    const k = Math.floor(s.length / 4)
    const lo = mean(s.slice(0, k).map((p) => p.y))
    const hi = mean(s.slice(-k).map((p) => p.y))
    res.push({ name, d: hi - lo, note: `下 1/4（〜${fx(s[k - 1].x, 2)}）${fx(lo, 3)} → 上 1/4（${fx(s[s.length - k].x, 2)}〜）${fx(hi, 3)}` })
  }
  const cat = (name: string, f: (c: Combo) => string) => {
    const g = new Map<string, number[]>()
    cs.forEach((c, i) => g.set(f(c), [...(g.get(f(c)) ?? []), out[i]]))
    const ms = [...g].map(([k, v]) => ({ k, m: mean(v) })).sort((a, b) => a.m - b.m)
    res.push({ name, d: ms[ms.length - 1].m - ms[0].m, note: ms.map((x) => `${x.k} ${fx(x.m, 3)}`).join('・') })
  }
  const dims: { k: keyof Look; name: string; abs: boolean }[] = [
    { k: 'dy', name: '左右の位置', abs: true }, { k: 'dz', name: '上下の位置', abs: true }, { k: 'out', name: 'お腹から離れる', abs: false },
    { k: 'pitch', name: '前後の傾き', abs: true }, { k: 'roll', name: '左右の傾き', abs: true }, { k: 'yaw', name: 'ひねり', abs: true },
    { k: 'fScale', name: 'ばねの固さ（倍）', abs: false }, { k: 'zeta', name: '減衰', abs: false }, { k: 'gapMm', name: 'あそび', abs: false },
  ]
  for (const d of dims) {
    cont(`付け方 A の${d.name}`, (c) => (d.abs ? Math.abs(c.A[d.k] as number) : (c.A[d.k] as number)))
    cont(`付け直したあと B の${d.name}（付け直しありだけ）`, (c) => (c.remount ? (d.abs ? Math.abs(c.B[d.k] as number) : (c.B[d.k] as number)) : null))
  }
  cont('ゆっくり傾く大きさ（ゆっくり傾くだけ）', (c) => (c.drift === 'tilt' ? c.driftDeg : null))
  cont('急なずれの大きさ（急にずれるだけ）', (c) => (c.drift === 'jump' ? c.driftDeg : null))
  cat('持ち方の形（A）', (c) => ['横・上の端を左', '横・上の端を右', '縦・上の端を上', '縦・上の端を下'][c.A.cls])
  cat('付け直し', (c) => (c.remount ? 'あり' : 'なし'))
  cat('走っている間のずれの種類', (c) => ({ none: 'なし', tilt: 'ゆっくり傾く', jump: '急にずれる' })[c.drift])
  return res
}
