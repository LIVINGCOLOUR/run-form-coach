import { useState } from 'react'
import { CUE_STEPS, cueLine, type CueKnob } from '../params'
import { loadCueSteps, saveCueStep } from '../storage'

// 腰スマホの設定：ピッチ・腰の沈みの基準値＝走り始めからどのくらい崩れたら声をかけるか（2026-12-21 本人の決め。名前と「下げる・適正・上げる」も本人）。
// 音量のように横にすべらせる。真ん中が適正、右（上げる）ほど大きく崩れてから（声が減る）、左（下げる）ほど少しの崩れで（声が増える）。線は params.ts の cueLine。
// 「ピッチを下げる」と取り違えないように、基準値を % で出し、下の説明でいつ知らせるかを言う。
// ピッチの適正（5%）は研究をもとにした値なので、動かしている間は、そうと分かる枠をつまみの下に出し続ける
// （ポップアップにしないのは、すべらせるたびに手が止まるのと、閉じると忘れるため）。
// 選んだ段は端末に覚え、走るたびに、使った線を記録に残す（log.ts の cueLines）

// この画面の言葉
const TEXT = {
  normal: '適正',
  low: '下げる',
  high: '上げる',
  back: '適正に戻す',
  when: '基準値を下げると早めに、上げると遅めに知らせます。',
  knob: {
    cadence: {
      label: 'ピッチの基準値',
      note: (line: number) => `ピッチが走り始めより ${line}% 落ちたままになったら、声で知らせます。`,
      off: `適正の ${cueLine('cadence', 0)}% は、ランニングの研究をもとに決めた値です。いまの値には研究の裏づけがないので、おすすめは「適正」です。`,
    },
    contact: {
      label: '腰の沈みの基準値',
      note: (line: number, step: number) =>
        `腰が沈むと、足が地面に着いている割合が増えます。走り始めより ${line}% 増えたままになったら、声で知らせます。${step < 0 ? 'いまの値では、いつもどおり走っていても声が出ることがあります。' : ''}`,
      off: null,
    },
  } satisfies Record<CueKnob, { label: string; note: (line: number, step: number) => string; off: string | null }>,
}

function CueSlider({ knob, step, onChange }: { knob: CueKnob; step: number; onChange: (step: number) => void }) {
  const x = TEXT.knob[knob]
  const line = cueLine(knob, step)
  const now = `${line}%（${step === 0 ? TEXT.normal : `${step < 0 ? TEXT.low : TEXT.high} ${Math.abs(step)}`}）`
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="row" style={{ fontSize: 13 }}>
        <span className="muted">{x.label}</span>
        <span style={{ fontWeight: 700 }}>{now}</span>
      </div>
      <input className="cue-slider" type="range" min={-CUE_STEPS} max={CUE_STEPS} step={1} value={step} aria-label={x.label} aria-valuetext={now} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="cue-ends muted">
        <span>{TEXT.low}</span>
        <span>{TEXT.normal}</span>
        <span>{TEXT.high}</span>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5 }} className="muted">
        {x.note(line, step)}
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
      <div style={{ fontSize: 12, lineHeight: 1.5 }} className="muted">
        {TEXT.when}
      </div>
      <CueSlider knob="cadence" step={steps.cadence} onChange={(v) => change('cadence', v)} />
      <CueSlider knob="contact" step={steps.contact} onChange={(v) => change('contact', v)} />
    </>
  )
}
