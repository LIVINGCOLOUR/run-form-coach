import { useState } from 'react'
import type { PhoneWear } from '../log'
import { loadPhoneWear, savePhoneWear } from '../storage'

// 腰スマホの設定：スマホの位置（腰の前・おへその下か、後ろの真ん中か）。ホームと /lab/ の両方に出す。
// 選んだ位置は端末に覚え（storage.ts の loadPhoneWear）、走るたびに記録に残す（log.ts の wear）。いまは記録だけで、測り方・線は前も後ろも同じ

// この画面の言葉
const TEXT = {
  label: 'スマホの位置',
  wear: { front: '前（おへその下）', back: '後ろ（腰の真ん中）' } satisfies Record<PhoneWear, string>,
  note: 'ポーチを腰のどこに付けるか。記録に残します（声のかけ方は前も後ろも同じです）。',
}

export function WearSetting() {
  const [wear, setWear] = useState<PhoneWear>(loadPhoneWear)
  const choose = (w: PhoneWear) => {
    setWear(w)
    savePhoneWear(w)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 13 }} className="muted">
        {TEXT.label}
      </div>
      <div className="seg" role="group" aria-label={TEXT.label} style={{ gridTemplateColumns: '1fr 1fr' }}>
        {(['front', 'back'] as PhoneWear[]).map((w) => (
          <button key={w} aria-pressed={wear === w} onClick={() => choose(w)}>
            {TEXT.wear[w]}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5 }} className="muted">
        {TEXT.note}
      </div>
    </div>
  )
}
