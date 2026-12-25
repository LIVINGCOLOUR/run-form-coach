import { useMemo, useState } from 'react'
import type { Screen } from '../../../App'
import type { Category, ItemKey, Session } from '../../../core/types'
import { goodFor, nextItem, NEXT_TEXT, valueOf } from '../nextStep'
import { FORM, kmh1 } from '../params'
import { Mannequin } from '../ui/Mannequin'
import { correctFrames, nextStepFrame, normalizeStride } from '../ui/figure'
import { alignStride } from '../ui/align'
import { ShareBar } from '../../../ui/ShareBar'

const CAT_LABEL: Record<Category, string> = { good: '良い', mid: 'ふつう', bad: '悪い' }
const CAT_COLOR: Record<Category, string> = { good: '#7C8A4A', mid: '#C98A5A', bad: '#FF8A3D' }
const ITEM_LABEL: Record<ItemKey, string> = { hunch: '背中', head: '頭', trunk: '体幹', trunkBack: '体幹', body: '体全体', bodyBack: '体全体', hip: '腰', landing: '着地', pitch: 'ピッチ', bounce: '上下動' }
// 重ねるもの：正しいフォーム（その走りの速さのよい例の真ん中に、上体と頭を直した形）と、次の一歩（この走りの、次に意識する1つだけを直した形）。
// どちらも、いま見ている1周から作るので、同じタイミングで重なる。過去でいちばん良い走りは重ねない（良い姿勢の割合は、その日の自分の基準との比べで、
// 正しいフォームに近いとは限らないため。2026-11-07 本人の決め）
type Overlay = 'correct' | 'next' | 'none'

export function Posture({ session: s, go }: { session: Session; go: (x: Screen) => void }) {
  const cats = (['good', 'mid', 'bad'] as Category[]).filter((c) => s.strides[c])
  const [cat, setCat] = useState<Category>(cats.includes('bad') ? 'bad' : cats[0])
  const [ov, setOv] = useState<Overlay>('correct')
  const next = nextItem(s)
  const good = goodFor(s)

  const frames = useMemo(() => {
    const st = s.strides[cat]
    return st ? alignStride(normalizeStride(st, s.gait?.cadence)) : []
  }, [s, cat])

  const ghost = useMemo(() => {
    if (!frames.length || ov === 'none') return undefined
    if (ov === 'correct') return correctFrames(frames, good)
    return next ? frames.map((x) => nextStepFrame(x, next.item, next.from, next.to)) : undefined
  }, [frames, good, next, ov])

  const avg = s.strides[cat]?.avg
  const pct = Math.round(s.share[cat] * 100)
  const titles: Record<Category, string> = {
    good: `${pct}%は、走り出しから崩れていない姿勢です。`,
    mid: `${pct}%は、崩れ始めた姿勢です。`,
    bad: `${pct}%は、崩れが大きい姿勢です。${s.breakdownMin !== undefined ? `多くは${s.breakdownMin}分以降です。` : ''}`,
  }

  return (
    <main className="page" style={{ gap: 12 }}>
      <div className="row">
        <button className="icon-btn" aria-label="結果へ戻る" onClick={() => go({ name: 'result', id: s.id })}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <div style={{ fontSize: 15 }}>あなたの走り姿・{Math.round(s.durationSec / 60)}分</div>
        <div style={{ width: 44 }} />
      </div>

      <ShareBar share={s.share} labels={false} />
      <div className="seg" style={{ gridTemplateColumns: `repeat(${cats.length}, 1fr)` }}>
        {cats.map((c) => (
          <button key={c} aria-pressed={c === cat} onClick={() => setCat(c)}>
            {CAT_LABEL[c]} <span className="num" style={{ fontSize: 18, fontWeight: 600 }}>{Math.round(s.share[c] * 100)}%</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ width: 52 }} className="s">重ねる</div>
        <button className="chip" aria-pressed={ov === 'correct'} onClick={() => setOv('correct')}>正しいフォーム</button>
        <button className="chip" aria-pressed={ov === 'next'} onClick={() => setOv('next')} disabled={!next}>次の一歩</button>
        <button className="chip" aria-pressed={ov === 'none'} onClick={() => setOv('none')}>なし</button>
      </div>

      <div className="stage" style={{ height: 352 }}>
        {/* せまい画面では左へ寄せ、右の数字と重ねない */}
        <div style={{ marginLeft: 'min(0px, calc((100% - 343px) / 2))' }}>
          <Mannequin
            frames={frames}
            ghost={ghost}
            upperColor={CAT_COLOR[cat]}
            width={358}
            height={352}
            viewBox="0 0 358 352"
            transform="translate(40,-6) scale(0.8)"
          />
        </div>
        <div className="s" style={{ position: 'absolute', left: 0, top: 8, display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 150 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 'none', width: 18, height: 8, borderRadius: 4, background: CAT_COLOR[cat] }} />
            今回の{CAT_LABEL[cat]}姿勢
          </div>
          {ghost && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 'none', width: 18, borderTop: '2px dashed var(--accent)' }} />
              {ov === 'correct' ? '正しいフォーム' : '次の一歩'}
            </div>
          )}
          {ghost && <div>{ov === 'correct' ? `${good.kmh !== undefined ? `時速${kmh1(good.kmh)}km` : '講師の速さ'}のよい例` : `${next ? ITEM_LABEL[next.item] : ''}だけ直す`}</div>}
        </div>
        {avg && (
          <div style={{ position: 'absolute', right: 0, top: 8, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10 }}>
            <Val v={`+${avg.head.toFixed(0)}°`} label="頭の前への出" warn={avg.head > 5} />
            <Val v={`${avg.trunk.toFixed(0)}°`} label="体幹の前傾" warn={avg.trunk > FORM.trunk.max || avg.trunk < FORM.trunk.min} />
            <Val v={`${avg.body.toFixed(0)}°`} label="体全体の前傾" warn={avg.body > FORM.body.max || avg.body < FORM.body.min} />
          </div>
        )}
      </div>
      <div className="s">1歩をスロー再生・同じタイミングで重ねています</div>

      <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.5 }}>{titles[cat]}</div>

      {next && (
        <div className="part" style={{ gap: 4 }}>
          <div>
            <div className="h">次に意識すること</div>
            <div className="s">{next.kind === 'line' ? `${next.group === 'landing' && !FORM.landing.say ? '試しの線' : '声をかける線'}から一番外れていた1つだけ` : 'よい例から一番離れていた1つだけ'}</div>
          </div>
          <div style={{ fontSize: 22, fontWeight: 900 }}>{NEXT_TEXT[next.item].title}</div>
          <div className="s">
            重ねる「次の一歩」は、{ITEM_LABEL[next.item]}だけを {valueOf(next.group, next.from)} → {valueOf(next.group, next.to)} に直した形です。
          </div>
        </div>
      )}
    </main>
  )
}

function Val({ v, label, warn }: { v: string; label: string; warn: boolean }) {
  return (
    <div style={{ textAlign: 'right' }}>
      <div className="num" style={{ fontSize: 26, color: warn ? 'var(--warn)' : 'var(--text)' }}>{v}</div>
      <div className="s">{label}</div>
    </div>
  )
}
