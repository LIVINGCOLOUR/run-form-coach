import { useState } from 'react'
import type { SinkLevel } from '../params'
import { loadSinkLevel, saveSinkLevel } from '../storage'

// 腰スマホの設定：腰の沈みの声を、どのくらい沈んだらかけるか（2026-12-21 本人の決め）。線の数字は出さず、3つから選ぶ（params.ts の SINK_LINES）。
// 選んだ強さは端末に覚え、走るたびに記録に残す（log.ts の sink）

// この画面の言葉
const TEXT = {
  label: '腰の沈みの声',
  level: { less: '大きく沈んだら', normal: 'ふつう', more: '少し沈んだら' } satisfies Record<SinkLevel, string>,
  note: {
    less: '声を減らします。大きく沈んだときだけ知らせます。',
    normal: '走り始めより、はっきり沈んだときに知らせます。',
    more: '早めに知らせます。そのぶん、ふつうに走っていても声が出ることがあります。',
  } satisfies Record<SinkLevel, string>,
}

export function SinkSetting() {
  const [level, setLevel] = useState<SinkLevel>(loadSinkLevel)
  const choose = (v: SinkLevel) => {
    setLevel(v)
    saveSinkLevel(v)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 13 }} className="muted">
        {TEXT.label}
      </div>
      <div className="seg" role="group" aria-label={TEXT.label} style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {(['less', 'normal', 'more'] as SinkLevel[]).map((v) => (
          <button key={v} aria-pressed={level === v} onClick={() => choose(v)}>
            {TEXT.level[v]}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5 }} className="muted">
        {TEXT.note[level]}
      </div>
    </div>
  )
}
