import type { Category, FormGroup, FormResult, GaitResult, ItemKey, Session, Stride } from '../../core/types'
import { ALL, STEPS, startPhrase, type Progress } from '../../core/level'
import { LEVEL } from '../../core/params'
import { FOCUS } from '../../core/phrases'
import { FORM, GAIT, GOOD, GOOD_SPEED, goodAt, kmh1, SETUP, typicalHipAt, withStrictness, type GoodRanges } from './params'
import { formOver } from './form'

// 今日の意識・次の一歩：1つだけ選ぶ。
//   1. 正しいフォームの線（params.ts の FORM。画面では「声をかける線」）の外にいた項目があれば、そのうち一番外れていたもの
//   2. なければ、よい例の範囲（params.ts の GOOD）から一番離れていた項目。差が GOOD の near より小さいもの（よい例とほぼ同じ）は選ばない。
//      頭は、スマホが前側から撮っていたように見えた走り（headMaybeLarge）では選ばない（実際より大きく出ているかもしれないため）。
//      着地は、試しの測り方のうち（FORM.landing.say が false の間）は選ばない（線を越えたときだけ、1で選ぶ）
// 離れ方は、外れた量を、その項目の0点までの幅（FORM.span）で割って比べる（項目ごとにぶれの大きさが違うため）
// 見出し（title）は、走り出す前に言う言葉（phrases.ts の FOCUS）と同じことを言う
// よい例の範囲は、その走りの速さ（Session.speedKmh：ベルトの速さか、足首のセンサー・カメラの見積もり）のもの（params.ts の goodAt）。
// 速さが分からない走り（前の版の記録）は、講師の速さの範囲（GOOD）。この中の関数は good を省くと GOOD で比べる
export const NEXT_TEXT: Record<ItemKey, { title: string; reason: string }> = {
  hunch: { title: '胸を開いて、背を高く', reason: '一番外れていたのは、背中の丸まり（猫背）です' },
  head: { title: '耳を肩の真上に', reason: '声をかける線から一番外れていたのは、頭の位置です' },
  trunk: { title: '胸のライトで前を照らす', reason: '声をかける線から一番外れていたのは、上体の前かがみです' },
  trunkBack: { title: '上体を少しだけ前に', reason: '声をかける線から一番外れていたのは、上体の後ろへの傾きです' },
  body: { title: '倒れすぎず、上から吊られるように', reason: '声をかける線から一番外れていたのは、体全体の倒れすぎです' },
  bodyBack: { title: '足首から、少しだけ前に体を預ける', reason: '声をかける線から一番外れていたのは、体全体の起きすぎです' },
  hip: { title: '上から吊られるように、腰を高く', reason: '腰の高さを保ちます' },
  landing: { title: '体の真下に足を下ろす', reason: '線から一番外れていたのは、着地の位置です（足が体より前に着いていました）' },
  // ピッチ・上下動は、次の一歩には出ない（正しいフォームの線とよい例のない項目）。型をそろえるため
  pitch: { title: '小さな歩幅で、軽く刻む', reason: '走り始めより、ピッチが落ちていました' },
  bounce: { title: '低い天井の下を走るように', reason: '走り始めより、上下動が増えていました' },
}

// 項目の名前（結果の画面・次の一歩）
export const GROUP_LABEL: Record<FormGroup, string> = { body: '体全体の前傾', trunk: '上体の前傾', head: '頭の位置', landing: '着地の位置' }

// その走りで使った線（レベルと、走る前に入れたベルトの速さ）で計算する（params.ts の withStrictness）
export const withRunLines = <T>(s: Pick<Session, 'focus' | 'speedKmh' | 'speedSource'>, fn: () => T): T =>
  withStrictness(s.focus?.level, s.speedSource === 'belt' ? s.speedKmh : undefined, fn)

// よい例より離れていた向きの言い方（前回の走りのことを言うときは、past で「〜いました」に）
const GAP_WORD: Record<ItemKey, string> = { hunch: '丸まっています', head: '前に出ています', trunk: '前に傾いています', trunkBack: '起きています', body: '前に倒れています', bodyBack: '起きています', hip: '下がっています', landing: '前に着いています', pitch: '落ちています', bounce: '増えています' }
const past = (w: string) => w.replace(/います$/, 'いました')

// 着地の線：声にしない間（FORM.landing.say が false）は「試しの線」と呼ぶ（まだ声はかけない）
const voicedLine = (g: FormGroup) => g !== 'landing' || FORM.landing.say
const lineName = (g: FormGroup) => (voicedLine(g) ? '声をかける線' : '試しの線')

// 角度の見せ方：小数1桁まで（線の 5.5° や、よい例との 0.8° の差のように、整数に丸めると誤解を招く値があるため。
// 整数になる値は整数で書く）。後ろへの傾きは「後ろ」を付ける
export const deg1 = (x: number) => {
  const r = Math.round(x * 10) / 10
  return r < 0 ? `後ろ${-r}°` : `${r}°`
}

// 着地の値の見せ方：脚の長さに対する割合を、整数の % で（速さから見込む位置より前が +。ぶれが 1〜2% あるので、小数は付けない）
export const pct0 = (x: number) => {
  const r = Math.round(x * 100)
  return r > 0 ? `+${r}%` : r < 0 ? `−${-r}%` : '0%'
}
// 項目ごとの、値と差の見せ方（着地は %、ほかは度）
export const valueOf = (g: FormGroup, x: number) => (g === 'landing' ? pct0(x) : deg1(x))
export const gapOf = (g: FormGroup, x: number) => (g === 'landing' ? `${Math.round(x * 100)}%` : deg1(x))

// 正しいフォームの線（声をかける線）の見せ方。頭は、両方を越えたら声をかける。着地は前に着いた側だけ
export function rangeText(g: FormGroup): string {
  if (g === 'head') return `首${deg1(FORM.head.neck)}と頭の位置${deg1(FORM.head.headLean)}`
  if (g === 'landing') return `${pct0(FORM.landing.max)}まで`
  const r = FORM[g]
  return `${deg1(r.min)}〜${deg1(r.max)}`
}

// よい例の範囲の見せ方。頭と着地は前に出た側だけを見るので、上の端
export function goodText(g: FormGroup, good: GoodRanges = GOOD_AT_ANCHOR): string {
  if (g === 'head') return `首${deg1(good.head.neck.max)}・頭の位置${deg1(good.head.headLean.max)}まで`
  if (g === 'landing') return `${pct0(good.landing.max)}まで`
  const r = good[g]
  return `${deg1(r.min)}〜${deg1(r.max)}`
}

// 講師の速さの範囲（GOOD）を、goodAt と同じ形で
const GOOD_AT_ANCHOR: GoodRanges = goodAt()

// その走りの速さのよい例の範囲（速さが分からなければ講師の速さの範囲）
export const goodFor = (s: Pick<Session, 'speedKmh'> | undefined) => goodAt(s?.speedKmh)

// 結果の画面に添える、よい例の範囲の速さの説明。source：その速さの出どころ（Session.speedSource）
export function speedNote(s: Pick<Session, 'speedKmh' | 'speedSource'> | undefined): string {
  const g = goodFor(s)
  if (g.kmh === undefined) return `よい例の範囲は、講師の速さ（時速${GOOD.kmh.min}〜${GOOD.kmh.max}km）のものです。走る前にベルトの速さを入れると、その速さの範囲と比べます`
  const from = s?.speedSource === 'belt' ? '走る前に入れたベルトの速さ' : s?.speedSource === 'sensor' ? '足首のセンサーで見積もった速さ（ベルトの速さを入れた走りで、人ごとに合わせたもの）' : 'カメラの速さの目安から見積もった速さ（置き方で±10%ほどずれます）'
  const note = g.provisional ? `。時速${GOOD_SPEED.trusted.min}〜${GOOD_SPEED.trusted.max}kmの外は講師の例がなく、研究データの変わり方でずらした仮の範囲です` : ''
  return `よい例の範囲は時速${kmh1(g.kmh)}kmのもの（${from}）${note}`
}

// その走りの値の見せ方（頭は、首の角度と頭の位置そのもの）。画面では数字だけを数字の字体にするので、名前と数字に分けて返す
export function valueParts(r: Pick<FormResult, 'group' | 'value' | 'value2'>): { label: string; value: string }[] {
  if (r.group !== 'head') return [{ label: '', value: valueOf(r.group, r.value) }]
  return [{ label: '首', value: deg1(r.value) }, ...(r.value2 === undefined ? [] : [{ label: '頭の位置', value: deg1(r.value2) }])]
}
export const valueText = (r: Pick<FormResult, 'group' | 'value' | 'value2'>) => valueParts(r).map((p) => p.label + p.value).join('・')

// よい例の範囲からの差。gap は範囲の外にいた量（度。着地は脚の長さに対する割合。内側なら 0）、key は離れていた側（内側なら、近いほうの端の側）。
// 頭は前に出た側だけを見て、首の角度と頭の位置そのものが越えた量の、小さいほう（正しいフォームの線と同じ考え方。
// 頭の位置がない記録は、首の角度だけ）。着地も前に着いた側だけ
export function goodGap(r: Pick<FormResult, 'group' | 'value' | 'value2'>, good: GoodRanges = GOOD_AT_ANCHOR): { key: ItemKey; gap: number } {
  if (r.group === 'head') {
    const neck = r.value - good.head.neck.max
    const lean = r.value2 === undefined ? neck : r.value2 - good.head.headLean.max
    return { key: 'head', gap: Math.max(0, Math.min(neck, lean)) }
  }
  if (r.group === 'landing') return { key: 'landing', gap: Math.max(0, r.value - good.landing.max) }
  const g = good[r.group]
  const fwd = r.value - g.max
  const back = g.min - r.value
  const key: ItemKey = r.group === 'body' ? (fwd >= back ? 'body' : 'bodyBack') : fwd >= back ? 'trunk' : 'trunkBack'
  return { key, gap: Math.max(0, fwd, back) }
}

// よい例との差の分け方：in は範囲の内側、near は外だが差が GOOD の near より小さい（よい例とほぼ同じ）、off は離れている。
// 画面に出す数字（角度は小数1桁、着地は整数の %）で分ける（「0°」の差を「起きています」と言わない。画面の数字と次の一歩の選び方を食い違わせない）。
// near はどの速さでも同じ（GOOD の near）
export function gapState(g: FormGroup, gap: number): 'in' | 'near' | 'off' {
  const shown = g === 'landing' ? Math.round(gap * 100) / 100 : Math.round(gap * 10) / 10
  return shown <= 0 ? 'in' : shown < GOOD[g].near ? 'near' : 'off'
}

// 着地を、よい例との差で次の一歩に選べるか（試しの測り方のうちは選ばない。線を越えたときは選ぶ）
const goodPickable = (r: Pick<FormResult, 'group'>) => r.group !== 'landing' || FORM.landing.say

// 頭が実際より大きく出ているかもしれない：走っていた秒の前側・後ろ側の値の平均が、真横の置き方の線（SETUP.frontMax）を越えていた
export const headMaybeLarge = (r: Pick<FormResult, 'group' | 'yaw'>) => r.group === 'head' && r.yaw !== undefined && r.yaw > SETUP.frontMax

export interface Next {
  item: ItemKey
  group: FormGroup
  // line：声をかける線（正しいフォームの線）の外だった。good：線の内側だが、よい例の範囲から離れていた
  kind: 'line' | 'good'
  from: number // いまの値（度。頭は首の角度）
  to: number // 目指す値：line は声をかける線（いちばん近い線）、good はよい例の範囲の近いほうの端（頭は、首の角度を差だけ戻した値）
  gap: number // 離れていた量（度。line は線から、good はよい例の範囲から。頭は首の角度と頭の位置の小さいほう）
}

// その走りでいちばん多かった姿勢の1周（ホームの「今日のフォーム」と、比べのない前の版の記録の次の一歩に使う）。
// 良い・ふつう・悪いは、その日の自分の基準からの崩れで分けたもので、正しいフォームとの比べではない。
// そのため「良い」の1周や、良い姿勢の割合がいちばん大きい走りを「よいフォーム」として見せない（基準が猫背の日は、良いも猫背のまま）
export function mainStride(s: Pick<Session, 'strides' | 'share'>): Stride | undefined {
  const cats = (['good', 'mid', 'bad'] as Category[]).filter((c) => s.strides[c])
  if (!cats.length) return undefined
  return s.strides[cats.reduce((a, b) => (s.share[b] > s.share[a] ? b : a))]
}

const norm = (g: FormGroup, x: number) => x / FORM[g].span
// 線の値は、その走りの速さの線ではなく、いま入っている線（結果の画面を見るときの線。速さで動く線は走っている間だけ速さに合わせ、
// 結果の値（FormResult.over）は走ったときの線との差で残っている）
const lineTo = (r: FormResult) =>
  r.key === 'body' ? FORM.body.max : r.key === 'bodyBack' ? FORM.body.min : r.key === 'trunk' ? FORM.trunk.max : r.key === 'trunkBack' ? FORM.trunk.min : r.key === 'landing' ? FORM.landing.max : r.value - r.over
const goodTo = (r: FormResult, key: ItemKey, gap: number, good: GoodRanges) =>
  key === 'body' ? good.body.max : key === 'bodyBack' ? good.body.min : key === 'trunk' ? good.trunk.max : key === 'trunkBack' ? good.trunk.min : key === 'landing' ? good.landing.max : r.value - gap

// 線の外にいた項目のうち一番外れていたもの。なければ、よい例から一番離れていたもの（ほぼ同じのもの・大きく出ているかもしれない頭・
// 試しの測り方のうちの着地は除く）
function pick(rs: FormResult[], good: GoodRanges): Next | undefined {
  const out = rs.filter((r) => r.judged && r.over > 0)
  if (out.length) {
    const top = out.reduce((a, b) => (norm(b.group, b.over) > norm(a.group, a.over) ? b : a))
    return { item: top.key, group: top.group, kind: 'line', from: top.value, to: lineTo(top), gap: top.over }
  }
  const far = rs.filter((r) => r.judged && !headMaybeLarge(r) && goodPickable(r)).map((r) => ({ r, ...goodGap(r, good) })).filter((x) => gapState(x.r.group, x.gap) === 'off')
  if (!far.length) return undefined
  const top = far.reduce((a, b) => (norm(b.r.group, b.gap) > norm(a.r.group, a.gap) ? b : a))
  return { item: top.key, group: top.r.group, kind: 'good', from: top.r.value, to: goodTo(top.r, top.key, top.gap, good), gap: top.gap }
}

// 次の一歩。その走りの比べ（Session.form）があればそれで、なければ（前の版の記録）いちばん多かった姿勢の1周（mainStride）の平均の上体・体全体で見る。
// よい例の範囲は、その走りの速さのもの（speedKmh。無ければ講師の速さ）。線の外の項目も、よい例から離れた項目もなければ undefined
export function nextItem(s: Session): Next | undefined {
  const good = goodFor(s)
  if (s.form?.length) return pick(s.form, good)
  const avg = mainStride(s)?.avg
  if (!avg) return undefined
  const v = { trunk: avg.trunk, body: avg.body, neck: 0, headLean: 0 }
  const rs: FormResult[] = (['body', 'trunk'] as FormGroup[]).map((g) => {
    const o = formOver(g, v)
    return { group: g, key: o.key, value: g === 'body' ? avg.body : avg.trunk, over: o.over, inside: 0, cues: 0, fixed: false, judged: true }
  })
  return pick(rs, good)
}

// 結果の画面の「よい例との差」の1行（Result.tsx の FormCard が出す。言葉はここで決める）
export interface FormRow {
  group: FormGroup
  label: string // 項目の名前
  // in：よい例の範囲の内側、near：外だが差がわずか（GOOD の near より小さい。よい例とほぼ同じ）、off：よい例から離れている
  state: 'in' | 'near' | 'off'
  gap: string // よい例の範囲からの差（「0.8°」。着地は「3%」。内側なら空）
  word: string // 差の向き（「起きています」など。内側なら空）
  you: string // その走りの値（「6.2°」。頭は「首36°・頭の位置39.7°」、着地は「+5%」）
  youParts: { label: string; value: string }[] // 同じものを、名前と数字に分けたもの（画面で数字だけ大きく出す）
  good: string // よい例の範囲（「7°〜9.6°」）
  line: string // 声をかける線との比べ（「声をかける線 5.5°〜15°：内側でした」）
  lineOut: boolean // 声をかける線の外だった
  lineName: string // 「声をかける線」（着地を声にしない間は「試しの線」）
  note?: string // 頭：実際より大きく出ているかもしれない。着地：試しの測り方であること
}

export const HEAD_NOTE = 'スマホが少し前側から撮っていたようです。頭は実際より大きく出ているかもしれません'
export const LANDING_NOTE =
  '試しの測り方です：足が一番前に出た瞬間の、かかとが腰より前に出た量（脚の長さに対する割合）を、走る速さから見込む量と比べた差。まだ声はかけず、線を越えた走りでは「整いました」と言いません'

// 頭が声をかける線の外なのに、よい例の範囲（首の角度と頭の位置の両方が上の端を越えたら外）の内側になる走り。
// 上級の頭の線（首 STRICT.advanced.form.neck）は、頭の位置ではよい例の上の端より内側にあるので、上体がよい例より起きていて、
// 首の角度だけがよい例より前に出ている走り（自分のいつもの頭）がこうなる。「よい例の範囲です」とは書かず、首の角度のよい例からの差を出す
export const HEAD_NECK_NOTE = '頭の位置そのものはよい例の範囲ですが、上体がよい例より起きていて、首の角度（上体に対する頭の前への出）がよい例より前に出ています'
// 同じく線の外だが、その速さのよい例の首の範囲には入っている走り（遅く走るほど上体が起きて首の角度は大きく出るので、時速7〜9km では
// よい例の首の上の端が上級の首の線より上になる。params.ts の GOOD_SPEED）。頭の線は速さで動かさない（本人の決め）ので、線の外のまま、そう書く
export const HEAD_LINE_NOTE = '首の角度は声をかける線の外でしたが、この速さのよい例の首の範囲には入っています（頭の線は速さで変えていません。遅く走るほど上体が起きて、首の角度は大きく出ます）'

// kmh：その走りの速さ（Session.speedKmh）。よい例の範囲をその速さにする。無ければ講師の速さの範囲
export function formRows(form: FormResult[], kmh?: number): FormRow[] {
  const good = goodAt(kmh)
  return form.map((r) => {
    const g0 = goodGap(r, good)
    // 頭が線の外なら、首の角度のよい例の上の端からの差（講師の速さでは、線の首はよい例の上の端より上なので正。遅い速さではよい例の首のほうが上になり 0 もある）
    const neckOut = r.group === 'head' && r.judged && r.over > 0 && gapState('head', g0.gap) === 'in'
    const { key, gap } = neckOut ? { key: g0.key, gap: Math.max(0, r.value - good.head.neck.max) } : g0
    const neckIn = neckOut && gapState('head', gap) === 'in'
    const state = neckOut && !neckIn ? 'off' : gapState(r.group, gap)
    const line = !r.judged
      ? r.group === 'landing'
        ? '比べていません（足の山が足りませんでした）'
        : '比べていません（斜めから撮っているように見えました）'
      : r.over > 0
        ? r.cues && !r.fixed
          ? '外でした（声をかけても、内側に入りませんでした）'
          : r.group === 'landing'
            ? '外でした（足が体より前に着いていました）'
            : '外でした'
        : r.fixed
          ? '声をかけて、内側に入りました'
          : '内側でした'
    const note = [neckIn ? HEAD_LINE_NOTE : neckOut ? HEAD_NECK_NOTE : undefined, headMaybeLarge(r) ? HEAD_NOTE : r.group === 'landing' && !FORM.landing.say ? LANDING_NOTE : undefined].filter(Boolean).join('。') || undefined
    return {
      group: r.group,
      label: GROUP_LABEL[r.group],
      state,
      gap: state === 'in' ? '' : neckOut ? `首${gapOf(r.group, gap)}` : gapOf(r.group, gap),
      word: state === 'in' ? '' : GAP_WORD[key],
      you: valueText(r),
      youParts: valueParts(r),
      good: goodText(r.group, good),
      line: `${lineName(r.group)} ${rangeText(r.group)}：${line}`,
      lineOut: r.judged && r.over > 0,
      lineName: lineName(r.group),
      ...(note ? { note } : {}),
    }
  })
}

// 次に意識することがないときの説明（結果の画面）。よい例から離れていても選ばなかった項目（大きく出ているかもしれない頭、
// 試しの測り方の着地）があれば、そう書く
export function noNextNote(rows: FormRow[]): string {
  const head = rows.some((r) => r.state === 'off' && r.group === 'head' && r.note?.includes(HEAD_NOTE))
  const landing = rows.some((r) => r.state === 'off' && r.group === 'landing' && r.note)
  if (head && landing) return '頭と着地のほかは、よい例の範囲か、差はわずかでした（頭は大きく出ているかもしれず、着地は試しの測り方なので、次に意識することには選びません）'
  if (head) return '頭のほかは、よい例の範囲か、差はわずかでした（頭は大きく出ているかもしれないので、次に意識することには選びません）'
  if (landing) return '着地のほかは、よい例の範囲か、差はわずかでした（着地は試しの測り方なので、よい例との差では次に意識することに選びません）'
  return 'どの項目も、よい例の範囲か、差はわずかでした'
}

// 行の言葉を1文に（記録の書き出しや、確かめの道具で使う）。例「よい例より 0.8° 起きています」
export const gapSentence = (row: FormRow) => (row.state === 'in' ? 'よい例の範囲です' : `よい例より ${row.gap} ${row.word}${row.state === 'near' ? '（ほぼ同じ）' : ''}`)

// 次の一歩の説明（結果の画面）。声にしない着地の線を越えたときは、走り出しに整えるのではなく、走り出す前に伝える
export function nextNote(n: Next): string {
  if (n.kind === 'line' && !voicedLine(n.group)) return '試しの線から一番外れていた項目です（まだ声はかけません）。次の走り出しに、この1つを伝えます'
  return n.kind === 'line'
    ? '声をかける線から一番外れていた項目です。次の走り出しで、まずここを整えます'
    : `どの項目も声をかける線の内側でした。よい例から一番離れていた項目です（よい例より ${gapOf(n.group, n.gap)} ${GAP_WORD[n.item]}）。次の走り出しに、この1つを伝えます`
}

// 今日の意識：ホームに出す1つと、走り出す前に言う1つ（say）を、ここで決める（同じものにする。一度に意識できるのは1つ）
//   1. 段階が上がった次の走りは、新しく見る項目を伝える（level.ts。1回だけ）
//   2. 前回の走りに正しいフォームとの比べがあれば、その次の一歩（線の外の項目、なければよい例から一番離れていた項目）
//   3. なければ、注意する項目を広げている途中なら、その段階のこと
//   4. すべて見る段階なら、比べのない前の版の記録（前回の走り）の、いちばん多かった姿勢での次の一歩。それもなければ「すべての項目を見ます」
export interface Focus {
  item?: ItemKey // 選んだ項目（段階のことを言うときは無い）
  next?: Next // 項目を選んだときの次の一歩（ホームの走り姿の右に、前回の値 → 目指す値で出す）
  title: string // ホームの見出し
  reason: string // ホームの説明
  say: string // 走り出す前に言う言葉（「今日意識するのは…」）
}

export function todayFocus(sessions: Session[], p: Progress): Focus {
  const stage = (): Focus => {
    const say = startPhrase(p)
    if (p.step >= ALL) return { title: 'すべての項目を見ます', reason: p.justUp ? say : '崩れたときだけ声をかけます。走り出しに、正しいフォームの線へ整えます', say }
    const s = STEPS[p.step]
    const reason = p.justUp && s.up ? s.up : `${Math.round(LEVEL.minRunSec / 60)}分以上の走りで、これについて声がかからない走りが${LEVEL.advanceAfter}回続いたら、次へ進みます（いま ${p.clean}/${LEVEL.advanceAfter}回）`
    return { title: s.title, reason, say }
  }
  if (p.justUp) return stage()
  const last = sessions[0]
  return last ? withRunLines(last, () => focusOf(sessions, p, stage)) : focusOf(sessions, p, stage)
}

function focusOf(sessions: Session[], p: Progress, stage: () => Focus): Focus {
  const last = sessions[0]
  const compared = !!last?.form?.length
  if (compared) {
    const n = nextItem(last)
    if (n) {
      const r = last.form!.find((x) => x.group === n.group)!
      const good = goodFor(last)
      const was = `前回は${n.group === 'head' ? '頭' : GROUP_LABEL[n.group]}が ${valueText(r)}`
      const reason =
        n.kind === 'line'
          ? voicedLine(n.group)
            ? `${was}（${lineName(n.group)} ${rangeText(n.group)}）。走り出しに、まずここを整えます`
            : `${was}（${lineName(n.group)} ${rangeText(n.group)}）。足が体より前に着いていました。この1つだけを意識します`
          : `${was}（よい例 ${goodText(n.group, good)}${good.kmh !== undefined ? `、時速${kmh1(good.kmh)}km` : ''}）。声をかける線の内側ですが、よい例より ${gapOf(n.group, n.gap)} ${past(GAP_WORD[n.item])}。この1つだけを意識します`
      return { item: n.item, next: n, title: NEXT_TEXT[n.item].title, reason, say: FOCUS[n.item] }
    }
  }
  if (p.step < ALL) return stage()
  const n = last && !compared ? nextItem(last) : undefined
  if (n) {
    const reason = n.kind === 'line' ? NEXT_TEXT[n.item].reason : `前回の走りで、よい例より ${gapOf(n.group, n.gap)} ${past(GAP_WORD[n.item])}`
    return { item: n.item, next: n, title: NEXT_TEXT[n.item].title, reason, say: FOCUS[n.item] }
  }
  return stage()
}

// 結果の画面の「走りの数字」の1行（Result.tsx の GaitCard が出す。声はかけず、測った値を出すだけ。数字と根拠は params.ts の GAIT）
//   上下動と腰の高さは、研究データのふつうの走り（GAIT.typical。よい例ではない）と並べる。腰の高さは、走る前に立って測った値で割る
//   （立った姿勢がない走りでは出さない）。ピッチと腕振りは、比べる範囲を決めていないので値だけ
export interface GaitRow {
  key: 'cadence' | 'vo' | 'hip' | 'arm'
  label: string
  parts: { label: string; value: string; unit: string }[] // 値（画面で数字だけ大きく出す）
  range?: string // 比べる範囲
  state?: 'in' | 'low' | 'high' // 範囲の内側か、下か上か
  word?: string // 範囲の外のときの言い方
  note: string
}

const pct1 = (x: number) => `${Math.round(x * 1000) / 10}`

export const GAIT_NO_CONTACT = '接地時間は、カメラ（毎秒13コマ前後）では測れないので出していません。'

// kmh：その走りの速さ（Session.speedKmh）。腰の高さの範囲は、速いほど低いので、その速さにずらして比べる（params.ts の typicalHipAt）
export function gaitRows(g: GaitResult, standingHip?: number, kmh?: number): GaitRow[] {
  const rows: GaitRow[] = []
  const T = GAIT.typical
  const stateOf = (x: number, r: { min: number; max: number }) => (x < r.min ? 'low' : x > r.max ? 'high' : 'in')
  const typical = `研究データのふつうの走り（時速${T.kmh.min}〜${T.kmh.max}km、${T.runs}本の下から1割〜上から1割）`
  const hipT = typicalHipAt(kmh)
  const hipTypical = kmh === undefined ? typical : `研究データのふつうの走り（${T.runs}本の下から1割〜上から1割を、時速${kmh1(kmh)}kmにずらしたもの。速いほど腰は低い）`
  if (g.cadence !== undefined) {
    rows.push({ key: 'cadence', label: 'ピッチ', parts: [{ label: '', value: `${Math.round(g.cadence)}`, unit: '歩／分' }], note: 'トレッドミルの速さで変わります。同じ速さの走りどうしで比べてください' })
  }
  if (g.vo !== undefined) {
    const state = stateOf(g.vo, T.vo)
    rows.push({
      key: 'vo',
      label: '上下動（脚の長さに対して）',
      parts: [{ label: '', value: pct1(g.vo), unit: '%' }],
      range: `${typical} ${pct1(T.vo.min)}〜${pct1(T.vo.max)}%`,
      state,
      ...(state === 'in' ? {} : { word: state === 'low' ? '範囲より小さめです' : '範囲より大きめです' }),
      note: '毎秒12〜13コマでは山と谷のコマを取り逃がすので、本当の上下動より小さく出ます。範囲も同じ測り方で出しています',
    })
  }
  if (g.hip !== undefined && standingHip) {
    const h = g.hip / standingHip
    const state = stateOf(h, hipT)
    rows.push({
      key: 'hip',
      label: '腰の高さ（立った姿勢に対して）',
      parts: [{ label: '', value: pct1(h), unit: '%' }],
      range: `${hipTypical} ${pct1(hipT.min)}〜${pct1(hipT.max)}%`,
      state,
      ...(state === 'in' ? {} : { word: state === 'low' ? '範囲より低めです' : '範囲より高めです' }),
      note: '人どうしの比べは誤差が大きく（±2%ほど）、ふつうの範囲の幅と同じくらいあるので、目安です。走っている間に腰が落ちたときは、声でお知らせしています',
    })
  }
  if (g.arm !== undefined && g.elbow !== undefined) {
    rows.push({
      key: 'arm',
      label: '腕振り（手前の腕）',
      parts: [
        { label: '振れ幅', value: `${Math.round(g.arm)}`, unit: '°' },
        { label: '肘の角度', value: `${Math.round(g.elbow)}`, unit: '°' },
      ],
      note: '振れ幅は、肩から肘の線が前後に振れた角度。肘はまっすぐで180°。比べるよい例の範囲は、まだ確かめていません',
    })
  }
  return rows
}
