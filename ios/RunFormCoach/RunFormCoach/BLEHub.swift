// センサーと心拍計に、ネイティブの CoreBluetooth でつなぐ（アプリの中のウェブの画面にも JavaScriptCore にも Web Bluetooth がないため）。
// JS の側は navigator.bluetooth の代わり（src/modes/sensor/native/btShim.ts）で、ble.ts・heart.ts はそのまま動く。
//
//   ・頼み（JS → ここ）：{ op, callId, … }。op は request（選ぶ画面）・getDevices・connect・disconnect・read・write・notify
//   ・返す（ここ → JS）：{ ev: 'reply', callId, ok, value | error: { name, message } }、通知 { ev: 'value', id, svc, chr, data }、
//     切れた { ev: 'disconnected', id }。バイト列は数の配列、番号（UUID）は 128 ビットの小文字
//   ・頼む側（client）は2つある：ウェブの画面（"web"）と、画面を消しても続けるセンサーランの計算（JavaScriptCore。"run"）。
//     同じ機器を両方がつなぐことがあるので、つないでいる側を数え、どちらも手放したら本当に切る。通知は、受けると言った側へだけ送る
//   ・選ぶ画面（request）は、ここで探して一覧（BLEPicker）を出す。選んだ機器は覚え（UserDefaults の rfc.bt.known）、getDevices で返す
//   ・つなぐのに BLEHub.connectTimeout 秒より長くかかったら見切る（CoreBluetooth は離れている機器を待ち続けるため。ble.ts はやり直す）
//   ・CoreBluetooth を作るのは、初めて Bluetooth を使うとき（その時に iPhone の許可の画面が出る）
import CoreBluetooth
import Foundation
import UIKit

final class BLEClient {
  let name: String
  // まとめた知らせ（JSON の配列の文字列）を渡す。どの列から呼ぶかは client の側で決める
  let deliver: (String) -> Void
  // 通知（値）をまとめて渡す間（秒）。0 ならすぐ
  let batch: Double
  // 値の通知を止めておく（ウェブの画面：画面を消している間。返事と切れた知らせは送る）
  var pauseValues = false
  fileprivate var pending: [String] = []
  fileprivate var scheduled = false

  init(name: String, batch: Double, deliver: @escaping (String) -> Void) {
    self.name = name
    self.batch = batch
    self.deliver = deliver
  }
}

private struct BTError: Error {
  let name: String
  let message: String
}

final class BLEHub: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = BLEHub()
  static let connectTimeout = 10.0
  private static let knownKey = "rfc.bt.known"

  // 選ぶ画面を出す（main で呼ぶ）。WebHost が入れる
  var presentPicker: ((BLEPicker) -> Void)?
  // 起きたことを残す（確かめ用）
  var note: ((String) -> Void)?

  private let q = DispatchQueue(label: "rfc.ble")
  private var central: CBCentralManager?
  private var clients: [String: BLEClient] = [:]
  private var waitingPower: [() -> Void] = []
  private var failPower: [(BTError) -> Void] = []

  private final class Link {
    let p: CBPeripheral
    var holders = Set<String>()
    var ready = false
    var waiters: [(client: String, callId: Int)] = []
    var discovering = 0
    var timeout: DispatchWorkItem?
    var reads: [String: [(client: String, callId: Int)]] = [:]
    var writes: [String: [(client: String, callId: Int)]] = [:]
    var notifies: [String: [(client: String, callId: Int)]] = [:]
    var subs: [String: Set<String>] = [:] // 番号 svc|chr → 受ける側
    init(_ p: CBPeripheral) { self.p = p }
  }
  private var links: [UUID: Link] = [:]
  private var seen: [UUID: CBPeripheral] = [:] // 選ぶ画面で見つけた機器

  // 選ぶ画面
  private var picking: (client: String, callId: Int, filters: [[String: Any]], acceptAll: Bool, picker: BLEPicker)?

  // MARK: 頼む側

  func add(_ c: BLEClient) {
    q.async { self.clients[c.name] = c }
  }

  func setPaused(_ name: String, _ on: Bool) {
    q.async { self.clients[name]?.pauseValues = on }
  }

  // 頼む側がいなくなった（ウェブの画面を開き直した・走りが終わった）：その側がつないでいたものを手放す
  func release(_ name: String) {
    q.async {
      for (id, l) in self.links where l.holders.contains(name) {
        l.holders.remove(name)
        for k in l.subs.keys { l.subs[k]?.remove(name) }
        if l.holders.isEmpty { self.cancel(id) }
      }
      if let c = self.clients[name] { c.pending = [] }
    }
  }

  func handle(_ client: String, _ m: [String: Any]) {
    q.async { self.handleOnQueue(client, m) }
  }

  // MARK: 知らせる

  private func send(_ client: String, _ obj: [String: Any], isValue: Bool = false) {
    guard let c = clients[client] else { return }
    if isValue && c.pauseValues { return }
    guard let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else { return }
    c.pending.append(s)
    if c.scheduled { return }
    c.scheduled = true
    let flush = { [weak c] in
      guard let c else { return }
      c.scheduled = false
      if c.pending.isEmpty { return }
      let text = "[" + c.pending.joined(separator: ",") + "]"
      c.pending = []
      c.deliver(text)
    }
    if c.batch > 0 && isValue { q.asyncAfter(deadline: .now() + c.batch, execute: flush) } else { q.async(execute: flush) }
  }

  private func ok(_ client: String, _ callId: Int, _ value: Any = true) {
    send(client, ["ev": "reply", "callId": callId, "ok": true, "value": value])
  }

  private func fail(_ client: String, _ callId: Int, _ e: BTError) {
    send(client, ["ev": "reply", "callId": callId, "ok": false, "error": ["name": e.name, "message": e.message]])
  }

  // MARK: 番号

  static func norm(_ u: CBUUID) -> String {
    let s = u.uuidString.lowercased()
    if s.count == 4 { return "0000\(s)-0000-1000-8000-00805f9b34fb" }
    if s.count == 8 { return "\(s)-0000-1000-8000-00805f9b34fb" }
    return s
  }

  private func cbuuid(_ s: String) -> CBUUID { CBUUID(string: s) }

  // MARK: 覚えている機器（選んだことのある機器。id → 名前）

  private var known: [String: String] {
    get { (UserDefaults.standard.dictionary(forKey: Self.knownKey) as? [String: String]) ?? [:] }
    set { UserDefaults.standard.set(newValue, forKey: Self.knownKey) }
  }

  // MARK: 電源が入るのを待つ（初めて使うときに作る）

  private func whenOn(_ client: String, _ callId: Int?, _ f: @escaping () -> Void) {
    if central == nil {
      central = CBCentralManager(delegate: self, queue: q, options: [CBCentralManagerOptionShowPowerAlertKey: true])
    }
    switch central!.state {
    case .poweredOn: f()
    case .unknown, .resetting:
      waitingPower.append(f)
      failPower.append { [weak self] e in if let callId { self?.fail(client, callId, e) } }
    default:
      if let callId { fail(client, callId, powerError(central!.state)) }
    }
  }

  private func powerError(_ s: CBManagerState) -> BTError {
    switch s {
    case .unauthorized: return BTError(name: "NetworkError", message: "Bluetooth を使う許可がありません（設定 → ランフォームコーチ → Bluetooth）")
    case .unsupported: return BTError(name: "NetworkError", message: "この端末は Bluetooth を使えません")
    default: return BTError(name: "NetworkError", message: "Bluetooth がオフです（コントロールセンターでオンに）")
    }
  }

  func centralManagerDidUpdateState(_ c: CBCentralManager) {
    note?("ble:state \(c.state.rawValue)")
    if c.state == .poweredOn {
      let w = waitingPower
      waitingPower = []
      failPower = []
      w.forEach { $0() }
      return
    }
    if c.state == .unknown || c.state == .resetting { return }
    let f = failPower
    waitingPower = []
    failPower = []
    f.forEach { $0(powerError(c.state)) }
    // 電源が切れた：つないでいたものは全部切れたことにする
    for id in Array(links.keys) { dropped(id) }
    if let pk = picking { closePicker(pk.client, pk.callId, BTError(name: "NotFoundError", message: "Bluetooth が使えなくなりました")) }
  }

  // MARK: 頼みを受ける（q の上）

  private func handleOnQueue(_ client: String, _ m: [String: Any]) {
    guard let op = m["op"] as? String else { return }
    let callId = m["callId"] as? Int ?? -1
    let id = (m["id"] as? String).flatMap(UUID.init(uuidString:))
    switch op {
    case "request":
      whenOn(client, callId) { self.request(client, callId, m["filters"] as? [[String: Any]] ?? [], m["acceptAll"] as? Bool ?? false) }
    case "getDevices":
      getDevices(client, callId, connectedOnly: m["connectedOnly"] as? Bool ?? false)
    case "connect":
      guard let id else { return fail(client, callId, BTError(name: "NotFoundError", message: "機器がわかりません")) }
      whenOn(client, callId) { self.connect(client, callId, id) }
    case "disconnect":
      guard let id, let l = links[id] else { return }
      l.holders.remove(client)
      for k in l.subs.keys { l.subs[k]?.remove(client) }
      if l.holders.isEmpty { cancel(id) }
    case "read", "write", "notify":
      guard let id, let l = links[id], l.ready, let ch = characteristic(l.p, m) else {
        return fail(client, callId, BTError(name: "NetworkError", message: "つながっていないか、その値がありません"))
      }
      let key = "\(Self.norm(ch.service!.uuid))|\(Self.norm(ch.uuid))"
      if op == "read" {
        l.reads[key, default: []].append((client, callId))
        l.p.readValue(for: ch)
      } else if op == "write" {
        let bytes = (m["data"] as? [Any] ?? []).compactMap { ($0 as? NSNumber)?.uint8Value }
        let data = Data(bytes)
        let withResponse = (m["response"] as? Bool) ?? true
        if !withResponse && ch.properties.contains(.writeWithoutResponse) {
          l.p.writeValue(data, for: ch, type: .withoutResponse)
          ok(client, callId)
        } else {
          l.writes[key, default: []].append((client, callId))
          l.p.writeValue(data, for: ch, type: .withResponse)
        }
      } else {
        let on = (m["on"] as? Bool) ?? true
        if on { l.subs[key, default: []].insert(client) } else { l.subs[key]?.remove(client) }
        let want = !(l.subs[key]?.isEmpty ?? true)
        if ch.isNotifying == want { return ok(client, callId) }
        l.notifies[key, default: []].append((client, callId))
        l.p.setNotifyValue(want, for: ch)
      }
    default:
      fail(client, callId, BTError(name: "NotSupportedError", message: "知らない頼み \(op)"))
    }
  }

  private func characteristic(_ p: CBPeripheral, _ m: [String: Any]) -> CBCharacteristic? {
    guard let svc = m["svc"] as? String, let chr = m["chr"] as? String else { return nil }
    let s = p.services?.first { Self.norm($0.uuid) == svc }
    return s?.characteristics?.first { Self.norm($0.uuid) == chr }
  }

  // MARK: getDevices

  private func getDevices(_ client: String, _ callId: Int, connectedOnly: Bool) {
    if connectedOnly {
      let list = links.values.filter { $0.ready }.map { ["id": $0.p.identifier.uuidString, "name": $0.p.name ?? known[$0.p.identifier.uuidString] ?? ""] }
      return ok(client, callId, list)
    }
    let k = known
    if k.isEmpty { return ok(client, callId, [Any]()) } // 覚えている機器がなければ、Bluetooth を作らない（許可の画面を出さない）
    whenOn(client, callId) {
      let ids = k.keys.compactMap(UUID.init(uuidString:))
      let ps = self.central!.retrievePeripherals(withIdentifiers: ids)
      for p in ps { self.seen[p.identifier] = p }
      self.ok(client, callId, ps.map { ["id": $0.identifier.uuidString, "name": $0.name ?? k[$0.identifier.uuidString] ?? ""] })
    }
  }

  // MARK: 選ぶ画面

  private func request(_ client: String, _ callId: Int, _ filters: [[String: Any]], _ acceptAll: Bool) {
    if picking != nil { return fail(client, callId, BTError(name: "InvalidStateError", message: "選ぶ画面を出しています")) }
    let picker = BLEPicker()
    picking = (client, callId, filters, acceptAll, picker)
    picker.onDone = { [weak self] id in
      self?.q.async {
        guard let self, let pk = self.picking, pk.picker === picker else { return }
        if let id, let p = self.seen[id] {
          self.central?.stopScan()
          self.picking = nil
          var k = self.known
          k[id.uuidString] = p.name ?? picker.name(of: id) ?? ""
          self.known = k
          self.ok(pk.client, pk.callId, ["id": id.uuidString, "name": p.name ?? picker.name(of: id) ?? ""])
        } else {
          self.closePicker(pk.client, pk.callId, BTError(name: "NotFoundError", message: "選ばずに閉じました"))
        }
      }
    }
    DispatchQueue.main.async { self.presentPicker?(picker) }
    central?.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    // つないである機器は広告を出さないので、一覧に先に入れる（同じ機器をもう一度選べるように）
    for l in links.values where l.ready && matches(filters, acceptAll, name: l.p.name, services: l.p.services?.map { Self.norm($0.uuid) } ?? []) {
      seen[l.p.identifier] = l.p
      let item = BLEPicker.Item(id: l.p.identifier, name: l.p.name ?? "名前なし", rssi: nil, connected: true)
      DispatchQueue.main.async { picker.upsert(item) }
    }
  }

  private func closePicker(_ client: String, _ callId: Int, _ e: BTError) {
    central?.stopScan()
    if let pk = picking { DispatchQueue.main.async { pk.picker.close() } }
    picking = nil
    fail(client, callId, e)
  }

  private func matches(_ filters: [[String: Any]], _ acceptAll: Bool, name: String?, services: [String]) -> Bool {
    if acceptAll || filters.isEmpty { return true }
    return filters.contains { f in
      if let s = f["services"] as? [String], !s.allSatisfy(services.contains) { return false }
      if let n = f["name"] as? String, name != n { return false }
      if let p = f["namePrefix"] as? String, !(name ?? "").hasPrefix(p) { return false }
      return f["services"] != nil || f["name"] != nil || f["namePrefix"] != nil
    }
  }

  func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
    guard let pk = picking else { return }
    let name = p.name ?? (ad[CBAdvertisementDataLocalNameKey] as? String)
    var svcs = (ad[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []).map(Self.norm)
    svcs += (ad[CBAdvertisementDataOverflowServiceUUIDsKey] as? [CBUUID] ?? []).map(Self.norm)
    guard matches(pk.filters, pk.acceptAll, name: name, services: svcs) else { return }
    seen[p.identifier] = p
    let item = BLEPicker.Item(id: p.identifier, name: name ?? "名前なし", rssi: rssi.intValue, connected: false)
    DispatchQueue.main.async { pk.picker.upsert(item) }
  }

  // MARK: つなぐ・切る

  private func connect(_ client: String, _ callId: Int, _ id: UUID) {
    var p = links[id]?.p ?? seen[id]
    if p == nil { p = central?.retrievePeripherals(withIdentifiers: [id]).first }
    guard let p else { return fail(client, callId, BTError(name: "NotFoundError", message: "機器が見つかりません")) }
    let l = links[id] ?? Link(p)
    links[id] = l
    l.holders.insert(client)
    if l.ready { return ok(client, callId, serviceMap(p)) }
    l.waiters.append((client, callId))
    if p.state == .connecting || p.state == .connected { return }
    p.delegate = self
    central?.connect(p, options: nil)
    let t = DispatchWorkItem { [weak self] in
      guard let self, let l = self.links[id], !l.ready else { return }
      self.note?("ble:timeout \(id.uuidString)")
      self.failWaiters(l, BTError(name: "NetworkError", message: "\(Int(Self.connectTimeout))秒でつながりませんでした（電源・距離・ほかの端末につながっていないか）"))
      self.central?.cancelPeripheralConnection(p)
      self.links[id] = nil
    }
    l.timeout?.cancel()
    l.timeout = t
    q.asyncAfter(deadline: .now() + Self.connectTimeout, execute: t)
  }

  private func cancel(_ id: UUID) {
    guard let l = links[id] else { return }
    l.timeout?.cancel()
    links[id] = nil
    central?.cancelPeripheralConnection(l.p)
  }

  private func failWaiters(_ l: Link, _ e: BTError) {
    let w = l.waiters
    l.waiters = []
    l.timeout?.cancel()
    for x in w { fail(x.client, x.callId, e) }
  }

  private func serviceMap(_ p: CBPeripheral) -> [String: [String]] {
    var m: [String: [String]] = [:]
    for s in p.services ?? [] { m[Self.norm(s.uuid)] = (s.characteristics ?? []).map { Self.norm($0.uuid) } }
    return m
  }

  // つながっていた機器が切れた：つないでいた側へ知らせ、待っている頼みを断る
  private func dropped(_ id: UUID) {
    guard let l = links[id] else { return }
    links[id] = nil
    l.timeout?.cancel()
    failWaiters(l, BTError(name: "NetworkError", message: "つないでいる途中で切れました"))
    let e = BTError(name: "NetworkError", message: "切れました")
    for (_, w) in l.reads { for x in w { fail(x.client, x.callId, e) } }
    for (_, w) in l.writes { for x in w { fail(x.client, x.callId, e) } }
    for (_, w) in l.notifies { for x in w { fail(x.client, x.callId, e) } }
    if l.ready { for c in l.holders { send(c, ["ev": "disconnected", "id": id.uuidString]) } }
  }

  func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
    guard let l = links[p.identifier] else { return c.cancelPeripheralConnection(p) }
    p.delegate = self
    p.discoverServices(nil)
    _ = l
  }

  func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    guard let l = links[p.identifier] else { return }
    links[p.identifier] = nil
    failWaiters(l, BTError(name: "NetworkError", message: "つなげませんでした（\(error?.localizedDescription ?? "?")）"))
  }

  func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
    note?("ble:disconnected \(p.identifier.uuidString) \(error?.localizedDescription ?? "")")
    dropped(p.identifier)
  }

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    guard let l = links[p.identifier] else { return }
    let s = p.services ?? []
    if let error {
      failWaiters(l, BTError(name: "NetworkError", message: "サービスを読めませんでした（\(error.localizedDescription)）"))
      return cancel(p.identifier)
    }
    l.discovering = s.count
    if s.isEmpty { return becameReady(l) }
    for x in s { p.discoverCharacteristics(nil, for: x) }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
    guard let l = links[p.identifier], !l.ready else { return }
    l.discovering -= 1
    if l.discovering <= 0 { becameReady(l) }
  }

  private func becameReady(_ l: Link) {
    l.ready = true
    l.timeout?.cancel()
    let map = serviceMap(l.p)
    let w = l.waiters
    l.waiters = []
    for x in w { ok(x.client, x.callId, map) }
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
    guard let l = links[p.identifier], let svc = ch.service else { return }
    let key = "\(Self.norm(svc.uuid))|\(Self.norm(ch.uuid))"
    let bytes = [UInt8](ch.value ?? Data()).map { Int($0) }
    if let readers = l.reads[key], !readers.isEmpty {
      l.reads[key] = nil
      for x in readers {
        if let error { fail(x.client, x.callId, BTError(name: "NotSupportedError", message: error.localizedDescription)) } else { ok(x.client, x.callId, bytes) }
      }
      return
    }
    if error != nil { return }
    let msg: [String: Any] = ["ev": "value", "id": p.identifier.uuidString, "svc": Self.norm(svc.uuid), "chr": Self.norm(ch.uuid), "data": bytes]
    for c in l.subs[key] ?? [] { send(c, msg, isValue: true) }
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor ch: CBCharacteristic, error: Error?) {
    guard let l = links[p.identifier], let svc = ch.service else { return }
    let key = "\(Self.norm(svc.uuid))|\(Self.norm(ch.uuid))"
    let w = l.writes[key] ?? []
    l.writes[key] = nil
    for x in w {
      if let error { fail(x.client, x.callId, BTError(name: "NetworkError", message: error.localizedDescription)) } else { ok(x.client, x.callId) }
    }
  }

  func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor ch: CBCharacteristic, error: Error?) {
    guard let l = links[p.identifier], let svc = ch.service else { return }
    let key = "\(Self.norm(svc.uuid))|\(Self.norm(ch.uuid))"
    let w = l.notifies[key] ?? []
    l.notifies[key] = nil
    for x in w {
      if let error { fail(x.client, x.callId, BTError(name: "NetworkError", message: error.localizedDescription)) } else { ok(x.client, x.callId) }
    }
  }
}

// 選ぶ画面（Web Bluetooth の requestDevice の画面の代わり）。見つかった機器を、見つかった順に出す。押したら onDone(id)、閉じたら onDone(nil)
final class BLEPicker: UITableViewController {
  struct Item {
    let id: UUID
    let name: String
    let rssi: Int?
    let connected: Bool
  }
  var onDone: ((UUID?) -> Void)?
  private var items: [Item] = []
  private var finished = false

  func name(of id: UUID) -> String? { items.first { $0.id == id }?.name }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "機器を選ぶ"
    navigationItem.leftBarButtonItem = UIBarButtonItem(title: "キャンセル", style: .plain, target: self, action: #selector(cancelTap))
    tableView.register(UITableViewCell.self, forCellReuseIdentifier: "c")
    let spin = UIActivityIndicatorView(style: .medium)
    spin.startAnimating()
    navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spin)
  }

  func upsert(_ x: Item) {
    if let i = items.firstIndex(where: { $0.id == x.id }) { items[i] = x } else { items.append(x) }
    if isViewLoaded { tableView.reloadData() }
  }

  override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { items.count }

  override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? {
    items.isEmpty ? "探しています…（センサーは振ると起きます）" : "見つかった機器"
  }

  override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
    let c = t.dequeueReusableCell(withIdentifier: "c", for: ip)
    let x = items[ip.row]
    var conf = UIListContentConfiguration.subtitleCell()
    conf.text = x.name
    conf.secondaryText = x.connected ? "つながっています" : x.rssi.map { "電波 \($0) dBm" }
    c.contentConfiguration = conf
    return c
  }

  override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
    finish(items[ip.row].id)
  }

  @objc private func cancelTap() { finish(nil) }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    finish(nil) // 下に引いて閉じたとき
  }

  private func finish(_ id: UUID?) {
    if finished { return }
    finished = true
    onDone?(id)
    close()
  }

  // 閉じる（onDone は呼ばない。BLEHub が先に断ったとき）
  func close() {
    finished = true
    let host = navigationController ?? self
    if host.presentingViewController != nil { host.dismiss(animated: true) }
  }
}
