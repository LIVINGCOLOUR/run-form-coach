import { useState } from 'react'
import { CADENCE_BODY } from '../params'
import { heightOk } from '../bodyCadence'
import { loadPhoneHeight, savePhoneHeight } from '../storage'

// ホームの腰スマホの設定：身長（任意）。入れた人だけ、走り始めの3分で、足の回転を体格と速さの目安と1回だけ比べる（bodyCadence.ts）。
// 空欄なら比べない。身長は端末の中だけ（storage.ts の loadPhoneHeight）

// この画面の言葉
const TEXT = {
  label: '身長（任意）',
  aria: '身長（cm）',
  placeholder: '空欄可',
  unit: 'cm',
  note: '入れると、外の走り始めに1回だけ、足の回転を体格と速さの目安と比べます。身長はこのスマホの中だけに残し、送りません。',
  invalid: `${CADENCE_BODY.minCm}〜${CADENCE_BODY.maxCm}cmの数字を入れてください（このままだと使いません）`,
}

export function HeightSetting() {
  const [text, setText] = useState(() => {
    const h = loadPhoneHeight()
    return h === null ? '' : String(h)
  })
  const n = text.trim() === '' ? null : Number(text)
  const invalid = n !== null && !heightOk(n)
  const change = (v: string) => {
    setText(v)
    const x = v.trim() === '' ? null : Number(v)
    savePhoneHeight(heightOk(x) ? x : null)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
        <span className="muted" style={{ flexGrow: 1 }}>
          {TEXT.label}
        </span>
        <input
          type="number"
          inputMode="numeric"
          step={1}
          min={CADENCE_BODY.minCm}
          max={CADENCE_BODY.maxCm}
          placeholder={TEXT.placeholder}
          aria-label={TEXT.aria}
          value={text}
          onChange={(e) => change(e.target.value)}
          style={{ width: 96, padding: '6px 8px', borderRadius: 10, border: `1px solid ${invalid ? 'var(--warn)' : 'var(--line)'}`, background: 'rgba(255,255,255,0.06)', color: 'var(--text)', fontSize: 16, fontFamily: 'var(--num)' }}
        />
        <span className="muted">{TEXT.unit}</span>
      </label>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: invalid ? 'var(--warn)' : undefined }} className={invalid ? undefined : 'muted'}>
        {invalid ? TEXT.invalid : TEXT.note}
      </div>
    </div>
  )
}
