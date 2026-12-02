import { vi } from 'vitest'
import { normUuid, type ShimBluetooth } from './btShim'

// テスト用：ネイティブ（BLEHub.swift）と同じやりとりをする作り物の相手と、作り物のセンサー（btShim.test.ts・core.test.ts で使う）。
// BLEHub.swift の決まりを写したもの（つなぐと、サービスごとのキャラクタリスティックの一覧を返す・番号は 128 ビットの小文字・
// getDevices の connectedOnly はつながっている機器だけ）。ネイティブの側そのものは、ここでは確かめられない

export const u = (n: number) => normUuid(n)
export const SERVICE = u(0xffe0)
export const DATA = u(0xffe1)
export const BATTERY = u(0xffe2)
export const BUZZ = u(0xffe3)
export const INFO = u(0x180a)
export const HR = u(0x180d)
export const HRM = u(0x2a37)

export interface FakePeripheral {
  id: string
  name: string
  model?: string // 0x2A24（センサーの型番）
  services: Record<string, string[]>
  values: Record<string, number[]> // `${svc}|${chr}` → 読んだときの値
}

const ascii = (s: string) => Array.from(new TextEncoder().encode(s))

export function sensor(n: number, name = 'AdaDFU'): FakePeripheral {
  return {
    id: `uuid-${n}`,
    name,
    model: `RFC-IMU-${n}`,
    services: { [INFO]: [u(0x2a26), u(0x2a24)], [SERVICE]: [DATA, BATTERY, BUZZ] },
    values: { [`${INFO}|${u(0x2a26)}`]: ascii('2026-11-05.2'), [`${INFO}|${u(0x2a24)}`]: ascii(`RFC-IMU-${n}`), [`${SERVICE}|${BATTERY}`]: [0x10, 0x0f] },
  }
}

// ネイティブの代わり：頼みを受けて、返事と知らせを recv に返す（返事は次の小さな待ちのあと。ネイティブも別の列から返すため）
export function fakeNative(all: FakePeripheral[], o: { known?: string[]; pick?: () => string | null } = {}) {
  let bt: ShimBluetooth | null = null
  const connected = new Set<string>()
  const subs = new Set<string>()
  const writes: { id: string; chr: string; data: number[]; response: boolean }[] = []
  const known = new Set(o.known ?? [])
  const reply = (callId: number, value: unknown) => queueMicrotask(() => bt!.recv([{ ev: 'reply', callId, ok: true, value }]))
  const fail = (callId: number, name: string, message: string) => queueMicrotask(() => bt!.recv([{ ev: 'reply', callId, ok: false, error: { name, message } }]))
  const find = (id: string) => all.find((p) => p.id === id)
  const send = vi.fn((m: Record<string, unknown>) => {
    const callId = m.callId as number
    const id = m.id as string
    switch (m.op) {
      case 'request': {
        const pick = o.pick?.() ?? null
        if (!pick) return fail(callId, 'NotFoundError', '選ばずに閉じました')
        known.add(pick)
        return reply(callId, { id: pick, name: find(pick)!.name })
      }
      case 'getDevices':
        return reply(
          callId,
          [...known].filter((k) => !m.connectedOnly || connected.has(k)).map((k) => ({ id: k, name: find(k)!.name })),
        )
      case 'connect': {
        const p = find(id)
        if (!p) return fail(callId, 'NotFoundError', 'ない機器')
        connected.add(id)
        return reply(callId, p.services)
      }
      case 'disconnect':
        connected.delete(id)
        return
      case 'read': {
        const v = find(id)!.values[`${m.svc}|${m.chr}`]
        return v ? reply(callId, v) : fail(callId, 'NotSupportedError', '読めません')
      }
      case 'notify':
        subs.add(`${id}|${m.svc}|${m.chr}`)
        return reply(callId, true)
      case 'write':
        writes.push({ id, chr: m.chr as string, data: m.data as number[], response: m.response as boolean })
        return reply(callId, true)
    }
  })
  return {
    transport: { send },
    attach: (b: ShimBluetooth) => (bt = b),
    connected,
    subs,
    writes,
    // センサーから通知が届いた
    notify: (id: string, svc: string, chr: string, data: number[]) => bt!.recv([{ ev: 'value', id, svc, chr, data }]),
    // 機器が切れた（電池が落ちた・離れた）
    drop: (id: string) => {
      connected.delete(id)
      subs.forEach((k) => k.startsWith(`${id}|`) && subs.delete(k))
      bt!.recv([{ ev: 'disconnected', id }])
    },
  }
}

// 03_ble_imu の1回の通知（parse.ts の形）：通し番号・時刻・範囲 8g・1件
// a：加速度（g。既定は x だけ 4096 × 0.000244 ≒ 1g）
export function packet(seq: number, t: number, a: [number, number, number] = [4096 * 0.000244, 0, 0]): number[] {
  const b = new DataView(new ArrayBuffer(7 + 13))
  b.setUint16(0, seq, true)
  b.setUint32(2, t, true)
  b.setUint8(6, 8)
  b.setUint8(7, 0)
  for (let k = 0; k < 3; k++) b.setInt16(14 + 2 * k, Math.round(a[k] / 0.000244), true) // 加速度 xyz
  return Array.from(new Uint8Array(b.buffer))
}

