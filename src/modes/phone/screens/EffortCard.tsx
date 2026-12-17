import { useState } from 'react'
import { queueUpload } from '../../../core/upload/uploads'
import { asksEffort, EFFORT_STEPS, EFFORT_UPLOAD, effortLabel, effortUploadId, type Effort } from '../effort'
import type { PhoneSession } from '../session'
import { savePhoneSession } from '../storage'

// 走ったあとに、きつさを1問だけ聞く。押したら端末に残して Mac へ送り、1行にたたむ。答えなくてもよい
const TEXT = {
  ask: 'どのくらい きつかった？',
  note: '走り全体で、いちばん近いものを1つ',
  label: 'きつさ',
  change: '選び直す',
  failed: '残せませんでした。もう一度押してください',
}

export function EffortCard({ session: s, onSaved }: { session: PhoneSession; onSaved: () => void }) {
  const [effort, setEffort] = useState<Effort | undefined>(s.effort)
  const [open, setOpen] = useState(!s.effort)
  const [failed, setFailed] = useState(false)
  if (!effort && !asksEffort(s, Date.now())) return null

  const choose = async (rpe: number) => {
    const next = { rpe, at: Date.now() }
    try {
      await savePhoneSession({ ...s, effort: next })
    } catch {
      setFailed(true)
      return
    }
    setFailed(false)
    setEffort(next)
    setOpen(false)
    if (s.logId) queueUpload(EFFORT_UPLOAD, effortUploadId(s.logId, next), s.startedAt)
    onSaved()
  }

  if (effort && !open) {
    return (
      <div className="card row" style={{ gap: 12 }}>
        <div style={{ fontSize: 14 }}>{TEXT.label}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ fontSize: 15, fontWeight: 700 }}>{effortLabel(effort)}</span>
          <button className="chip" onClick={() => setOpen(true)}>
            {TEXT.change}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderColor: 'var(--accent)' }}>
      <div>
        <div style={{ fontSize: 17, fontWeight: 900 }}>{TEXT.ask}</div>
        <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>{TEXT.note}</div>
      </div>
      <div role="group" aria-label={TEXT.ask} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {EFFORT_STEPS.map((x) => (
          <button key={x.rpe} className="chip" aria-pressed={effort?.rpe === x.rpe} onClick={() => void choose(x.rpe)} style={{ height: 46, borderRadius: 14, fontSize: 15, color: 'var(--text)' }}>
            {x.label}
          </button>
        ))}
      </div>
      {failed && <div style={{ fontSize: 12, color: 'var(--warn)' }}>{TEXT.failed}</div>}
    </div>
  )
}
