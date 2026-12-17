import { describe, expect, it } from 'vitest'
import { checkPathname } from '../../../api/upload'
import { uploadPathname } from '../../core/upload/queue'
import { asksEffort, EFFORT_UPLOAD, effortPayload, effortUploadId } from './effort'
import { phoneLogName } from './storage'
import type { PhoneSession } from './session'

const start = new Date(2026, 11, 18, 7, 12).getTime()
const session = (o: Partial<PhoneSession> = {}) => ({ id: 'phone-1', mode: 'phone', startedAt: start, logId: 'phone-log-1796288999485', ...o }) as PhoneSession

describe('走ったあとのきつさ（effort）', () => {
  it('その日の走りだけ聞く。前の走り・記録のない走りは聞かない', () => {
    expect(asksEffort(session(), start + 3600_000)).toBe(true)
    expect(asksEffort(session(), start + 25 * 3600_000)).toBe(false)
    expect(asksEffort(session({ logId: undefined }), start + 3600_000)).toBe(false)
  })

  it('どの走りの答えか分かる形で、公開中の受け口が受ける名前で送る', () => {
    const effort = { rpe: 4, at: start + 3600_000 }
    const id = effortUploadId('phone-log-1796288999485', effort)
    const p = effortPayload(id, [session({ id: 'other', logId: 'phone-log-1' }), session({ effort })], phoneLogName)
    expect(p).toEqual({ name: 'rfc-effort-20261218-0712.json', data: { log: { id: 'phone-log-1796288999485', mode: 'effort', startedAt: start }, effort: { ...effort, label: 'ややきつい' } } })
    const pathname = uploadPathname(EFFORT_UPLOAD, p!.name, id, true)
    expect(pathname).toBe(`runs/phone/rfc-effort-20261218-0712_phone-log-1796288999485-e${effort.at}.json.gz`)
    expect(checkPathname(pathname)).toBe(true)
  })

  it('答えていない走り・消えた走りは送らない', () => {
    expect(effortPayload('phone-log-1796288999485-e1', [session()], phoneLogName)).toBeUndefined()
    expect(effortPayload('phone-log-1796288999485-e1', [], phoneLogName)).toBeUndefined()
  })
})
