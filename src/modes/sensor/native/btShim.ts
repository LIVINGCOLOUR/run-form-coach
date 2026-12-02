// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）の中で、navigator.bluetooth の代わりをする。
// アプリの中のウェブの画面（WKWebView）と、画面の外の JS（JavaScriptCore）には Web Bluetooth がないので、
// ネイティブの CoreBluetooth（RunFormCoach/BLEHub.swift）につなぎ、ble.ts・heart.ts が使う分だけを同じ形で出す。
// ble.ts・heart.ts は変えずにそのまま動く（Safari・Bluefy では、これは入らない）。
//
// 使う分：requestDevice（選ぶ画面はネイティブ）・getDevices、device の id・name・gatt・'gattserverdisconnected'、
//   gatt の connected・connect・disconnect・getPrimaryService、service の getCharacteristic、
//   characteristic の value・readValue・startNotifications・writeValue・writeValueWithoutResponse・'characteristicvaluechanged'。
//   watchAdvertisements は出さない（ble.ts は、なければ聞かずに進む）。
//
// ネイティブとのやりとり：こちらから send({ op, callId, … })。ネイティブからは recv([…]) にまとめて届く：
//   { ev: 'reply', callId, ok, value?, error?: { name, message } }・{ ev: 'value', id, svc, chr, data: number[] }・{ ev: 'disconnected', id }
// 値のバイト列は数の配列で渡す（JavaScriptCore には atob も TextDecoder もないため）。番号（UUID）は 128 ビットの小文字にそろえる

export interface BtTransport {
  send(msg: Record<string, unknown>): void
}

export interface BtShimOptions {
  // getDevices で、いまネイティブでつながっている機器だけを返す（画面の外の JS の走り。つながっていない機器につなぎにいって待たないため）
  connectedOnly?: boolean
  // 返事を待つ長さ（ms）。ネイティブはつなぐのに 10 秒で見切るので、それより長く
  timeoutMs?: number
}

type Msg =
  | { ev: 'reply'; callId: number; ok: boolean; value?: unknown; error?: { name: string; message: string } }
  | { ev: 'value'; id: string; svc: string; chr: string; data: number[] }
  | { ev: 'disconnected'; id: string }

type Listener = (e: { type: string; target: unknown; currentTarget: unknown }) => void

// 小さな EventTarget（JavaScriptCore には EventTarget がないので、どちらでも同じものを使う）
class Emitter {
  private ls = new Map<string, Set<Listener>>()
  addEventListener(type: string, f: Listener | null) {
    if (!f) return
    let s = this.ls.get(type)
    if (!s) this.ls.set(type, (s = new Set()))
    s.add(f)
  }
  removeEventListener(type: string, f: Listener | null) {
    if (f) this.ls.get(type)?.delete(f)
  }
  protected emit(type: string) {
    const e = { type, target: this, currentTarget: this }
    for (const f of [...(this.ls.get(type) ?? [])]) {
      try {
        f(e)
      } catch (err) {
        // 受け手のエラーで、ほかの受け手を止めない（ブラウザの EventTarget と同じ）
        console.error(err)
      }
    }
  }
}

const BASE = '-0000-1000-8000-00805f9b34fb'
// 番号を 128 ビットの小文字に（数・4けた・8けたの文字も受ける）
export function normUuid(u: string | number): string {
  if (typeof u === 'number') return `${u.toString(16).padStart(8, '0')}${BASE}`
  const s = u.toLowerCase()
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}${BASE}`
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}${BASE}`
  return s
}

const err = (name: string, message: string) => Object.assign(new Error(message), { name })
const toView = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer)
const toBytes = (d: ArrayBuffer | ArrayBufferView): number[] =>
  Array.from(ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d))

export class ShimCharacteristic extends Emitter {
  value?: DataView
  readonly service: ShimService
  readonly uuid: string
  constructor(service: ShimService, uuid: string) {
    super()
    this.service = service
    this.uuid = uuid
  }
  private get args() {
    return { id: this.service.device.id, svc: this.service.uuid, chr: this.uuid }
  }
  async readValue(): Promise<DataView> {
    const bytes = (await this.service.device.bt.call('read', this.args)) as number[]
    this.value = toView(bytes)
    this.emit('characteristicvaluechanged') // Web Bluetooth も、読んだときに知らせる
    return this.value
  }
  async startNotifications(): Promise<ShimCharacteristic> {
    await this.service.device.bt.call('notify', { ...this.args, on: true })
    return this
  }
  async stopNotifications(): Promise<ShimCharacteristic> {
    await this.service.device.bt.call('notify', { ...this.args, on: false })
    return this
  }
  async writeValue(d: ArrayBuffer | ArrayBufferView): Promise<void> {
    await this.service.device.bt.call('write', { ...this.args, data: toBytes(d), response: true })
  }
  writeValueWithResponse(d: ArrayBuffer | ArrayBufferView) {
    return this.writeValue(d)
  }
  async writeValueWithoutResponse(d: ArrayBuffer | ArrayBufferView): Promise<void> {
    await this.service.device.bt.call('write', { ...this.args, data: toBytes(d), response: false })
  }
  // ネイティブから値が届いた
  changed(bytes: number[]) {
    this.value = toView(bytes)
    this.emit('characteristicvaluechanged')
  }
}

export class ShimService {
  readonly isPrimary = true
  private chars = new Map<string, ShimCharacteristic>()
  readonly device: ShimDevice
  readonly uuid: string
  readonly has: string[]
  constructor(device: ShimDevice, uuid: string, has: string[]) {
    this.device = device
    this.uuid = uuid
    this.has = has
  }
  async getCharacteristic(u: string | number): Promise<ShimCharacteristic> {
    const k = normUuid(u)
    if (!this.has.includes(k)) throw err('NotFoundError', `キャラクタリスティック ${k} がありません`)
    let c = this.chars.get(k)
    if (!c) this.chars.set(k, (c = new ShimCharacteristic(this, k)))
    return c
  }
  char(k: string) {
    return this.chars.get(k)
  }
}

export class ShimServer {
  connected = false
  private map: Record<string, string[]> = {}
  private services = new Map<string, ShimService>()
  readonly device: ShimDevice
  constructor(device: ShimDevice) {
    this.device = device
  }
  async connect(): Promise<ShimServer> {
    const map = (await this.device.bt.call('connect', { id: this.device.id })) as Record<string, string[]>
    this.map = map ?? {}
    this.connected = true
    return this
  }
  disconnect() {
    if (!this.connected) return
    this.device.bt.post('disconnect', { id: this.device.id })
    this.device.lost() // Web Bluetooth と同じく、自分で切っても切れた知らせを出す
  }
  async getPrimaryService(u: string | number): Promise<ShimService> {
    if (!this.connected) throw err('NetworkError', 'つながっていません')
    const k = normUuid(u)
    const chars = this.map[k]
    if (!chars) throw err('NotFoundError', `サービス ${k} がありません`)
    let s = this.services.get(k)
    // つなぎ直したあとは、同じ番号のサービスでも中身（キャラクタリスティック）を作り直す
    if (!s || s.has !== chars) this.services.set(k, (s = new ShimService(this.device, k, chars)))
    return s
  }
  service(k: string) {
    return this.services.get(k)
  }
  dropped() {
    this.connected = false
  }
}

export class ShimDevice extends Emitter {
  readonly gatt: ShimServer
  readonly bt: ShimBluetooth
  readonly id: string
  name: string | undefined
  constructor(bt: ShimBluetooth, id: string, name: string | undefined) {
    super()
    this.bt = bt
    this.id = id
    this.name = name
    this.gatt = new ShimServer(this)
  }
  lost() {
    if (!this.gatt.connected) return
    this.gatt.dropped()
    this.emit('gattserverdisconnected')
  }
}

export class ShimBluetooth {
  readonly __rfcApp = true // アプリの代わりのものだという印（確かめ用）
  private seq = 0
  private waiting = new Map<number, { ok: (v: unknown) => void; ng: (e: Error) => void; timer: ReturnType<typeof setTimeout> | undefined }>()
  private devices = new Map<string, ShimDevice>()
  private readonly transport: BtTransport
  private readonly o: BtShimOptions
  constructor(transport: BtTransport, o: BtShimOptions = {}) {
    this.transport = transport
    this.o = o
  }

  // 返事のある頼み
  call(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const callId = ++this.seq
    return new Promise((ok, ng) => {
      const ms = this.o.timeoutMs ?? 30000
      const timer = typeof setTimeout === 'function' ? setTimeout(() => {
        if (this.waiting.delete(callId)) ng(err('NetworkError', `返事がありません（${op}）`))
      }, ms) : undefined
      this.waiting.set(callId, { ok, ng, timer })
      try {
        this.transport.send({ op, callId, ...args })
      } catch (e) {
        this.waiting.delete(callId)
        if (timer !== undefined) clearTimeout(timer)
        ng(e instanceof Error ? e : err('NetworkError', String(e)))
      }
    })
  }

  // 返事のない頼み
  post(op: string, args: Record<string, unknown> = {}) {
    try {
      this.transport.send({ op, ...args })
    } catch {
      /* 送れなくても、こちらは切れたことにする */
    }
  }

  private device(id: string, name?: string) {
    let d = this.devices.get(id)
    if (!d) this.devices.set(id, (d = new ShimDevice(this, id, name)))
    else if (name) d.name = name
    return d
  }

  async requestDevice(o: { filters?: Record<string, unknown>[]; optionalServices?: (string | number)[]; acceptAllDevices?: boolean }): Promise<ShimDevice> {
    const filters = (o.filters ?? []).map((f) => ({ ...f, ...(Array.isArray(f.services) ? { services: (f.services as (string | number)[]).map(normUuid) } : {}) }))
    const r = (await this.call('request', { filters, acceptAll: !!o.acceptAllDevices })) as { id: string; name?: string }
    return this.device(r.id, r.name)
  }

  async getDevices(): Promise<ShimDevice[]> {
    const list = (await this.call('getDevices', { connectedOnly: !!this.o.connectedOnly })) as { id: string; name?: string }[]
    return list.map((x) => this.device(x.id, x.name))
  }

  async getAvailability(): Promise<boolean> {
    return true
  }

  // ネイティブから届いたもの
  recv(msgs: Msg[]) {
    for (const m of msgs) {
      if (m.ev === 'reply') {
        const w = this.waiting.get(m.callId)
        if (!w) continue
        this.waiting.delete(m.callId)
        if (w.timer !== undefined) clearTimeout(w.timer)
        if (m.ok) w.ok(m.value)
        else w.ng(err(m.error?.name ?? 'NetworkError', m.error?.message ?? 'エラー'))
      } else if (m.ev === 'value') {
        this.devices.get(m.id)?.gatt.service(m.svc)?.char(m.chr)?.changed(m.data)
      } else if (m.ev === 'disconnected') {
        this.devices.get(m.id)?.lost()
      }
    }
  }
}

// navigator.bluetooth に入れ、ネイティブからの受け口（__rfcBt.recv）を作る。scope はウェブの画面なら window、JavaScriptCore なら globalThis
export function installBtShim(scope: Record<string, unknown>, transport: BtTransport, o: BtShimOptions = {}): ShimBluetooth {
  const bt = new ShimBluetooth(transport, o)
  let nav = scope.navigator as Record<string, unknown> | undefined
  if (!nav) scope.navigator = nav = {}
  try {
    Object.defineProperty(nav, 'bluetooth', { value: bt, configurable: true })
  } catch {
    nav.bluetooth = bt
  }
  scope.__rfcBt = { recv: (msgs: Msg[]) => bt.recv(msgs) }
  return bt
}
