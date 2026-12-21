import { useState } from 'react'
import { CUE_STEPS, cueLine, type CueKnob } from '../params'
import { loadCueSteps, saveCueStep } from '../storage'

// 腰スマホの設定：ピッチの声・腰の沈みの声を、どのくらい崩れたらかけるか（2026-12-21 本人の決め）。
// 音量のように横にすべらせる。真ん中がふつう、右ほど大きく崩れてから（声が減る）、左ほど少しの崩れで（声が増える）。線は params.ts の cueLine。
// ピッチのふつう（5%）は研究をもとにした値なので、動かしている間は、そうと分かる枠をつまみの下に出し続ける
// （ポップアップにしないのは、すべらせるたびに手が止まるのと、閉じると忘れるため）。
// 選んだ段は端末に覚え、走るたびに、使った線を記録に残す（log.ts の cueLines）

// この画面の言葉
const TEXT = {
  normal: 'ふつう',
  step: (n: number) => (n < 0 ? `早めに ${-n}` : `遅めに ${n}`),
  back: 'ふつうに戻す',
  knob: {
    cadence: {
      label: 'ピッチの声',
      low: '少し落ちたら',
      high: '大きく落ちたら',
      note: (line: number) => `走り始めよりピッチが ${line}% 落ちたままになったら、知らせます。`,
      off: `ふつうの ${cueLine('cadence', 0)}% は、ランニングの研究をもとに決めた値です。いまの値には研究の裏づけがないので、おすすめは「ふつう」です。`,
    },
    contact: {
      label: '腰の沈みの声',
      low: '少し沈んだら',
      high: '大きく沈んだら',
      note: (_line: number, step: number) =>
        step === 0 ? '走り始めより、はっきり沈んだままになったら知らせます。' : step < 0 ? '早めに知らせます。ふつうに走っていても、声が出ることがあります。' : '声を減らします。大きく沈んだときだけ知らせます。',
      off: null,
    },
  } satisfies Record<CueKnob, { label: string; low: string; high: string; note: (line: number, step: number) => string; off: string | null }>,
}

function CueSlider({ knob, step, onChange }: { knob: CueKnob; step: number; onChange: (step: number) => void }) {
  const x = TEXT.knob[knob]
  const now = step === 0 ? TEXT.normal : TEXT.step(step)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="row" style={{ fontSize: 13 }}>
        <span className="muted">{x.label}</span>
        <span style={{ fontWeight: 700 }}>{now}</span>
      </div>
      <input className="cue-slider" type="range" min={-CUE_STEPS} max={CUE_STEPS} step={1} value={step} aria-label={x.label} aria-valuetext={now} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="cue-ends muted">
        <span>{x.low}</span>
        <span>{TEXT.normal}</span>
        <span>{x.high}</span>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5 }} className="muted">
        {x.note(cueLine(knob, step), step)}
      </div>
      {x.off && step !== 0 && (
        <div className="cue-off" role="status">
          <span>{x.off}</span>
          <button onClick={() => onChange(0)}>{TEXT.back}</button>
        </div>
      )}
    </div>
  )
}

export function CueSetting() {
  const [steps, setSteps] = useState(loadCueSteps)
  const change = (k: CueKnob, step: number) => {
    setSteps((s) => ({ ...s, [k]: step }))
    saveCueStep(k, step)
  }
  return (
    <>
      <CueSlider knob="cadence" step={steps.cadence} onChange={(v) => change('cadence', v)} />
      <CueSlider knob="contact" step={steps.contact} onChange={(v) => change('contact', v)} />
    </>
  )
}
