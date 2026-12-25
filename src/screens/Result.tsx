import type { Screen } from '../App'
import { ITEM_KEYS, type ItemKey, type Session } from '../core/types'
import { ShareBar } from '../ui/ShareBar'
import { Delta, More, RecentCues, Stat } from '../ui/parts'
import { fmtDate } from './Home'
import { exportLog } from '../core/exportLog'
import { IN_LAB } from '../core/lab'
import { UploadState } from '../ui/Upload'
import { fmtMinSec, quietDelta, QUIET_NONE, splitMinSec } from '../core/quiet'
import { formRows, gapSentence, gaitRows, GAIT_HOW, GAIT_NO_CONTACT, HEAD_NOTE, nextItem, nextNote, noNextNote, NEXT_TEXT, speedNote, withRunLines, type FormRow, type GaitRow, type Next } from '../modes/camera/nextStep'
import { GOOD, kmh1 } from '../modes/camera/params'
import { badCause, CAUSE_LABEL, runSummary } from '../modes/camera/summary'
import { SlipNote } from '../modes/sensor/SlipNote'
import type { GaitResult } from '../core/types'

const ITEMS: ItemKey[] = ITEM_KEYS

// 開発用（記録の書き出し）は、テスト用のページ /lab/ で開いたときだけ出す（core/lab.ts）
const dev = IN_LAB

export function Result({ session: s, sessions, go }: { session: Session; sessions: Session[]; go: (x: Screen) => void }) {
  const idx = sessions.findIndex((x) => x.id === s.id)
  const prev = sessions[idx + 1]
  const good = Math.round(s.share.good * 100)
  const delta = prev ? Math.round((s.share.good - prev.share.good) * 100) : null
  const goodMin = Math.round((s.share.good * s.durationSec) / 60)
  // 主役：声なしで保てた時間
  const held = splitMinSec(s.quietHeldSec)
  const heldAny = held.min > 0 || held.sec > 0
  const heldDelta = quietDelta(s.quietHeldSec, prev?.quietHeldSec)
  const cues = s.cues.filter((c) => ITEMS.includes(c.item as ItemKey))
  const half = s.durationSec / 2
  const firstHalf = cues.filter((c) => c.t < half).length
  // 走りのひとこと：崩れ始めだけでなく、良い・悪いの割合と声の回数も見て選ぶ（camera/summary.ts）
  const summary = runSummary(s)
  // 悪い姿勢の秒の、いちばん多かった理由（見出しの割合と、下の「よい例との差」をつなぐ。2026-11-19）
  const cause = badCause(s)

  return (
    <main className="page">
      <div className="row">
        <button className="icon-btn" aria-label="ホームへ" onClick={() => go({ name: 'home' })}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <div style={{ fontSize: 15, textAlign: 'center' }}>
          {fmtDate(s.startedAt)}・{Math.round(s.durationSec / 60)}分{s.speedKmh ? `・時速${kmh1(s.speedKmh)}km${s.speedSource === 'belt' ? '' : '（見積もり）'}` : ''}
        </div>
        <div style={{ width: 44 }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="h">声なしで保てた時間</div>
        {heldAny ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '6px 12px' }}>
            <div className="num" style={{ fontSize: 88, lineHeight: 0.82, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
              {held.min > 0 && (
                <>
                  {held.min}
                  <span style={{ fontSize: 36 }}>分</span>
                </>
              )}
              {(held.sec > 0 || held.min === 0) && (
                <>
                  {held.sec}
                  <span style={{ fontSize: 36 }}>秒</span>
                </>
              )}
            </div>
            <Delta value={heldDelta} unit={fmtMinSec} />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1.4 }}>{QUIET_NONE.title}</div>
            <div className="s">{QUIET_NONE.how}</div>
          </div>
        )}
        {heldAny && <div className="s">声なしの間に、良い姿勢で走れた時間（{Math.round(s.durationSec / 60)}分のうち）</div>}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="h">良い姿勢で走れた時間</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <div className="num" style={{ fontSize: 72, lineHeight: 0.85 }}>
            {good}
            <span style={{ fontSize: 36 }}>%</span>
          </div>
          <Delta value={delta} unit={(x) => `${x}%`} />
        </div>
        <ShareBar share={s.share} height={12} />
        <div className="s">良い姿勢 {goodMin}分 / {Math.round(s.durationSec / 60)}分</div>
        <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.5, paddingTop: 4 }}>{summary}</div>
        {cause && (
          <div style={{ fontSize: 14, lineHeight: 1.6 }}>
            悪い姿勢の時間の<span style={{ fontWeight: 700 }}>{cause.part >= 0.85 ? 'ほとんど' : '多く'}</span>は、
            <span style={{ fontWeight: 700, color: 'var(--warn)' }}>{CAUSE_LABEL[cause.group]}</span>でした
          </div>
        )}
        {s.standing && (
          <More hint="走る前の立ち姿勢">
            <div>
              走る前の立ち姿勢{s.standing.habit ? '（胸を開いた形）' : ''}：{s.standing.issue === 'head' ? '頭が前に出ていました' : s.standing.issue === 'back' ? '背中が丸まっていました' : 'カメラの線の内側'}（頭 {Math.round(s.standing.head)}° / 上体 {Math.round(s.standing.trunk)}°
              {s.standing.habit && `、いつもの立ち方 頭 ${Math.round(s.standing.habit.head)}° / 上体 ${Math.round(s.standing.habit.trunk)}°`}）
            </div>
          </More>
        )}
        {s.provisionalBaseline && <div style={{ fontSize: 13, color: 'var(--warn)' }}>動画で試したため、直立の基準は仮のものです</div>}
      </div>

      {s.form && s.form.length > 0 && <FormCard session={s} next={withRunLines(s, () => nextItem(s))} />}
      {s.gait && <GaitCard gait={s.gait} standingHip={s.standing?.hip} kmh={s.speedKmh} />}

      <div className="part">
        <div className="row">
          <div className="h">姿勢スコアの推移</div>
          <div className="s">0〜100</div>
        </div>
        <Timeline s={s} />
        <div className="s" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 10, background: QUIET_BAND }} />
            声なしで確認した時間
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 2, height: 10, background: 'var(--warn)' }} />
            声をかけた
          </span>
        </div>
      </div>

      <button className="card" onClick={() => go({ name: 'posture', id: s.id })} style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="row">
          <span className="h">あなたの走り姿</span>
          <span className="s">詳しく見る　›</span>
        </div>
        <div className="s">良い・ふつう・悪いの1歩を、正しいフォームと重ねて見られます。</div>
      </button>

      <div className="rows">
        <Stat label="崩れ始め" value={s.breakdownMin !== undefined ? `${s.breakdownMin}分` : 'なし'} words={s.breakdownMin === undefined} note={prev?.breakdownMin !== undefined && s.breakdownMin !== undefined ? `前回 ${prev.breakdownMin}分` : undefined} />
        <Stat label="声をかけた回数" value={`${cues.length}`} note={`前半 ${firstHalf}・後半 ${cues.length - firstHalf}`} />
      </div>

      <RecentCues title="最近の声" cues={s.cues} />

      <SlipNote logId={s.logId} />
      <div style={{ flexGrow: 1 }} />
      {s.logId && <UploadState kind="camera" logId={s.logId} startedAt={s.startedAt} />}
      {dev && s.logId && (
        <button onClick={() => exportLog(s.logId)} className="link" style={{ textAlign: 'center' }}>
          調整用の記録を書き出す（骨格の数字だけ・映像なし）
        </button>
      )}
      <button className="primary quiet" onClick={() => go({ name: 'home' })}>
        ホームへ
      </button>
    </main>
  )
}

// よい例との差：項目ごとに、走っていた秒の平均と、よい例の範囲と、その差（主役）。声をかける線（正しいフォームの線）との
// 比べは、控えめに添える（線は外れた声にならないよう広く取っているので、ふつうはどれも内側に入る）。次に意識する1つも。
// ただし、平均が声をかける線の外だった項目は、線の外を主役にし、よい例との差を添える（上級の頭の線はよい例より厳しく、
// 「よい例の範囲です」と大きく出しながら、見出しでは悪い姿勢が多い、という食い違いになっていた。2026-11-19）。
// 線は、その走りのレベルと速さのもの（withRunLines）
// 線の内側だった項目の、線との比べと注意書き（着地が試しの測り方であることなど）は「くわしく」に置き、線の外だった項目だけ、行の中で言う
// （どの行にも「内側でした」と並んで、読むところが多かった。2026-12-25）。頭が大きく出ているかもしれないことだけは、数字のすぐ下で言う。
// 言葉は nextStep.ts の formRows で決める。よい例の範囲は、その走りの速さ（Session.speedKmh）のもの（params.ts の goodAt）
function FormCard({ session: s, next }: { session: Session; next: Next | undefined }) {
  const rows = withRunLines(s, () => formRows(s.form!, s.speedKmh))
  // 線の外は warn、よい例から離れていたら mid、ほぼ同じ・よい例の範囲は文字の色
  const color = (r: FormRow) => (r.lineOut ? 'var(--warn)' : r.state === 'off' ? 'var(--mid)' : 'var(--text)')
  return (
    <div className="part">
      <div>
        <div className="h">よい例との差</div>
        <div className="s">走っていた間の平均です</div>
      </div>
      <div className="rows">
        {rows.map((r) => (
          <div key={r.group} className="item">
            <div className="s">{r.label}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '2px 6px', color: color(r) }}>
              {r.lineOut ? (
                <span style={{ fontSize: 22, fontWeight: 900 }}>{r.lineName}の外でした</span>
              ) : r.state === 'in' ? (
                <span style={{ fontSize: 22, fontWeight: 900 }}>よい例の範囲です</span>
              ) : (
                <>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>よい例より</span>
                  <span className="num" style={{ fontSize: 40, fontWeight: 600 }}>{r.gap}</span>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>{r.word}</span>
                  {r.state === 'near' && <span className="s">差はわずかで、ほぼ同じ</span>}
                </>
              )}
            </div>
            {/* 入りきらないときは、「よい例」のまとまりごと次の行へ送る（言葉の途中で折れて読みにくかった） */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 14px', fontSize: 14, lineHeight: 1.6 }}>
              <span>
                あなた{' '}
                {r.youParts.map((p, i) => (
                  <span key={p.label}>
                    {i > 0 && '・'}
                    {p.label}
                    <span className="num" style={{ fontSize: 17, fontWeight: 600 }}>{p.value}</span>
                  </span>
                ))}
              </span>
              <span className="muted">よい例 {r.good}</span>
            </div>
            {r.lineOut && <div className="s">{gapSentence(r)}</div>}
            {r.lineOut && <div className="s" style={{ color: 'var(--warn)' }}>{r.line}</div>}
            {r.note?.includes(HEAD_NOTE) && <div className="s">{HEAD_NOTE}</div>}
          </div>
        ))}
        <More hint="声をかける線・よい例">
          {rows.map((r) => {
            const rest = [r.lineOut ? '' : r.line, r.note?.replace(HEAD_NOTE, '').replace(/。$/, '')].filter(Boolean).join('。')
            return rest && <div key={r.group}>{r.label}：{rest}</div>
          })}
          <div>声をかける線の内側なら、走っている間は声をかけません。</div>
          <div>
            よい例は、ランニングの講師1人の手本{GOOD.examples}本を、アプリと同じ骨格の推定で測った値です（時速{GOOD.kmh.min}〜{GOOD.kmh.max}km）。速く走るほど体全体と上体は前に傾くので、範囲は速さごとに持っています。{speedNote(s)}。
          </div>
        </More>
      </div>
      <div style={{ fontSize: 15, lineHeight: 1.6 }}>
        {next ? (
          <>
            次に意識すること：<span style={{ fontWeight: 700 }}>{NEXT_TEXT[next.item].title}</span>
            <div className="s">{nextNote(next)}</div>
          </>
        ) : (
          <div className="s">{noNextNote(rows)}</div>
        )}
      </div>
    </div>
  )
}

// 走りの数字：ピッチ・上下動・腰の高さ・腕振り。声はかけず、測った値を出すだけ（言葉は nextStep.ts の gaitRows）。
// 比べる範囲は研究データのふつうの走り（よい例ではない）なので、範囲の外でも警告の色にはしない
function GaitCard({ gait, standingHip, kmh }: { gait: GaitResult; standingHip?: number; kmh?: number }) {
  const rows = gaitRows(gait, standingHip, kmh)
  if (!rows.length) return null
  const color = (r: GaitRow) => (r.state === undefined || r.state === 'in' ? 'var(--text)' : 'var(--mid)')
  return (
    <div className="part">
      <div>
        <div className="h">走りの数字</div>
        <div className="s">測るだけで、声はかけません</div>
      </div>
      <div className="rows">
        {rows.map((r) => (
          <div key={r.key} className="item">
            <div className="s">{r.label}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '2px 10px', color: color(r) }}>
              {r.parts.map((p) => (
                <span key={p.label}>
                  {p.label && <span style={{ fontSize: 13 }}>{p.label} </span>}
                  <span className="num" style={{ fontSize: 30, fontWeight: 600 }}>{p.value}</span>
                  <span style={{ fontSize: 13 }}>{p.unit}</span>
                </span>
              ))}
              {r.word && <span style={{ fontSize: 13, fontWeight: 700 }}>{r.word}</span>}
            </div>
            {r.range && <div className="s">{r.range}</div>}
          </div>
        ))}
        {/* 測り方の注意（値の出し方・比べ方の限り）は、数字の下に並べると長いので「くわしく」にたたむ */}
        <More hint="測り方">
          <div>{GAIT_HOW}</div>
          {rows.filter((r) => r.note).map((r) => (
            <div key={r.key}>
              {r.label}：{r.note}
            </div>
          ))}
          <div>{GAIT_NO_CONTACT}</div>
        </More>
      </div>
    </div>
  )
}

// 1分ごとの平均の姿勢スコア、声なしで確認した時間の帯、声をかけた時刻
const QUIET_BAND = 'rgba(200, 240, 60, 0.16)'
function Timeline({ s }: { s: Session }) {
  const W = 324
  const H = 140
  const X0 = 24
  const total = Math.max(60, s.durationSec)
  const x = (t: number) => X0 + (t / total) * (W - X0)
  const y = (v: number) => H - (v / 100) * (H - 8)
  const perMin: { t: number; v: number }[] = []
  for (let m = 0; m * 60 < s.durationSec; m++) {
    // 姿勢を比べなかった秒（速さを変えている途中など）は、点数の推移に入れない
    const xs = s.samples.filter((p) => p.t >= m * 60 && p.t < (m + 1) * 60 && !p.paused)
    if (xs.length) perMin.push({ t: m * 60 + 30, v: xs.reduce((a, b) => a + b.score, 0) / xs.length })
  }
  const bands: { a: number; b: number }[] = []
  for (const p of s.samples) {
    const last = bands[bands.length - 1]
    if (p.quiet) {
      if (last && p.t - last.b <= 2) last.b = p.t
      else bands.push({ a: p.t, b: p.t })
    }
  }
  const cueTimes = s.cues.filter((c) => ITEMS.includes(c.item as ItemKey)).map((c) => c.t)
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H + 36}`} aria-label="姿勢スコアの推移">
      {bands.map((b, i) => (
        <rect key={i} x={x(b.a)} y={0} width={Math.max(1, x(b.b) - x(b.a))} height={H} fill={QUIET_BAND} />
      ))}
      <path d={`M${X0} ${H}H${W}`} stroke="var(--rule)" />
      <path d={`M${X0} ${y(50)}H${W}`} stroke="var(--line)" />
      <text x="0" y="14" className="axis">100</text>
      <text x="4" y={y(50) + 4} className="axis">50</text>
      {s.breakdownMin !== undefined && (
        <>
          <path d={`M${x(s.breakdownMin * 60)} 0V${H}`} stroke="var(--warn)" strokeWidth="1.2" strokeDasharray="4 4" />
          <text x={x(s.breakdownMin * 60) + 6} y="13" fontSize="13" fill="var(--warn)">崩れ始め {s.breakdownMin}分</text>
        </>
      )}
      {perMin.length > 1 && <polyline fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" points={perMin.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')} />}
      {cueTimes.map((t, i) => (
        <rect key={i} x={x(t) - 1} y={H + 6} width={2} height={8} fill="var(--warn)" />
      ))}
      <text x={X0} y={H + 30} className="axis">0分</text>
      <text x={W} y={H + 30} textAnchor="end" className="axis">{Math.round(s.durationSec / 60)}分</text>
    </svg>
  )
}
