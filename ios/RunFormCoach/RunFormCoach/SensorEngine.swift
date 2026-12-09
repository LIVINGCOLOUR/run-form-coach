// センサーランの1回の走りを、アプリの側で動かす（画面を消してウエストポーチに入れても続くように。docs/ios-app.md）。
//   ・計算：センサーランの SensorRunner（と SensorRunLog・ble.ts・heart.ts）を JavaScriptCore で動かす（web/sensor-core.js。src/modes/sensor/native/core.ts）。
//     走りごとに新しい JSContext を作る（ble.ts の SensorHub を走りごとに作り直し、ウェブの画面がつないでいる機器を引き継ぐため）。
//     ブラウザにある時計・localStorage などは、前置き（web/jsc-prelude.js）で入れる
//   ・センサー・心拍計：BLEHub の頼む側 "run"。知らせはすぐ（まとめずに）この列で計算へ渡す。震わせるのも同じ口
//   ・腰のスマホ：Core Motion を 100Hz で頼み、0.1秒ごとにまとめて渡す（RunEngine と同じ形。加速度は g × −9.80665、角速度は rad/s）
//   ・位置情報：速さ・高さ・誤差だけを渡す（緯度・経度は渡さない）。画面を消しても続けるためにも使う（外の走り）
//   ・1/4秒ごと：言う言葉をネイティブの声で鳴らし（Sound）、画面の値をウェブの画面へ渡す（画面が見えているときだけ）
//   ・記録：計算が 60秒ごとに、アプリの中のファイルへ書く（RunFiles。__write）。終わったら、ウェブの画面が読んで IndexedDB に入れて送る
// 時計はアプリを開いてからの秒（AppClock）。端末の起動からの秒は記録に入れない
//
// 腰スマホといっしょ（startAlong。テスト用のページ /lab/ の腰スマホの走り）：RunEngine の走りと並べて、つながっているセンサー（と心拍計）を
// 別の記録に残すだけ。時計は腰スマホの走りのものを受け取り、区間の印は RunEngine から mark で受け取る。声・位置・腰のスマホの値は使わない
// （どれも RunEngine が受け持つ。画面を消しても続くのも RunEngine の位置情報と、Bluetooth で起きているため）
import AVFoundation
import CoreLocation
import CoreMotion
import Foundation
import JavaScriptCore
import UIKit

final class SensorEngine: NSObject, CLLocationManagerDelegate {
  var push: ((String, String) -> Void)?
  var check: (([String: Any]) -> Void)?
  let sound: Sound
  private let webRoot: URL

  private let motion = CMMotionManager()
  private let loc = CLLocationManager()
  private let q = DispatchQueue(label: "rfc.sensor")
  private let motionQ = DispatchQueue(label: "rfc.sensor.motion")
  private var ctx: JSContext?
  private var core: JSValue?
  private var timers: [Int: DispatchSourceTimer] = [:] // 計算の setTimeout・setInterval（q の上）
  private var stepTimer: DispatchSourceTimer?
  private var flushTimer: DispatchSourceTimer?
  private var fakeTimer: DispatchSourceTimer?
  private let lock = NSLock()
  private var buf: [Double] = []
  private var logId: String?
  private var finishing = false
  private var onFinished: (() -> Void)? // 書き終えたあと（main で呼ぶ。腰スマホといっしょのとき、RunEngine が終わりを知らせる）

  // main で触る
  private(set) var activeInfo: [String: Any]?
  private(set) var along = false // 腰スマホといっしょに記録しているだけ（ウェブの画面は腰スマホの走る画面に戻す）
  private var appActive = true
  private var speaking = false // 声を話している・待たせている（main で直し、q で読む。1/4秒ずれてよい）
  private let speakLock = NSLock()
  private var gpsDenied = false

  #if DEBUG
  private static let fakeMotion = UserDefaults.standard.bool(forKey: "fakeMotion")
  #else
  private static let fakeMotion = false
  #endif

  init(webRoot: URL, sound: Sound) {
    self.webRoot = webRoot
    self.sound = sound
    super.init()
    loc.delegate = self
    let nc = NotificationCenter.default
    let watch: [(Notification.Name, String)] = [
      (UIApplication.didEnterBackgroundNotification, "app:background"),
      (UIApplication.didBecomeActiveNotification, "app:active"),
      (UIApplication.protectedDataWillBecomeUnavailableNotification, "app:locked"),
      (UIApplication.protectedDataDidBecomeAvailableNotification, "app:unlocked"),
    ]
    for (name, label) in watch {
      nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        if label == "app:background" { self.appActive = false }
        if label == "app:active" { self.appActive = true }
        self.note(label)
      }
    }
    nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
      guard let self, self.activeInfo != nil else { return }
      let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
      self.note(began ? "audio:interrupted:began" : "audio:interrupted:ended")
      if !began { _ = self.sound.activate() }
    }
  }

  private var now: Double { AppClock.now }

  func note(_ text: String) {
    q.async { [weak self] in
      guard let self, self.logId != nil else { return }
      _ = self.core?.invokeMethod("note", withArguments: [text])
    }
    check?(["ev": "sensor:note", "text": text])
  }

  // MARK: 計算の JS を用意する（走りごとに新しく。q の上）

  private func makeContext(storage: String) -> Bool {
    guard let ctx = JSContext() else { return false }
    ctx.exceptionHandler = { [weak self] _, ex in
      let msg = ex?.toString() ?? "?"
      NSLog("RFC sensor jsc error: %@", msg)
      self?.check?(["ev": "jscError", "where": "sensor", "msg": msg])
    }
    let log: @convention(block) (String) -> Void = { NSLog("RFC sensor js: %@", $0) }
    let nowMs: @convention(block) () -> Double = { AppClock.now * 1000 }
    let setTimer: @convention(block) (Int, Double, Bool) -> Void = { [weak self] id, ms, rep in self?.setTimer(id, ms, rep) }
    let clearTimer: @convention(block) (Int) -> Void = { [weak self] id in
      self?.timers[id]?.cancel()
      self?.timers[id] = nil
    }
    let bt: @convention(block) (String) -> Void = { json in
      guard let d = json.data(using: .utf8), let m = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return }
      BLEHub.shared.handle("run", m)
    }
    let write: @convention(block) (String, String, String) -> Bool = { id, name, text in
      guard RunFiles.safe(id), RunFiles.safeFile(name) else { return false }
      do { try RunFiles.write(id, name, text); return true } catch { return false }
    }
    let done: @convention(block) (String) -> Void = { [weak self] json in self?.done(json) }
    ctx.setObject(log, forKeyedSubscript: "__log" as NSString)
    ctx.setObject(nowMs, forKeyedSubscript: "__now" as NSString)
    ctx.setObject(setTimer, forKeyedSubscript: "__setTimer" as NSString)
    ctx.setObject(clearTimer, forKeyedSubscript: "__clearTimer" as NSString)
    ctx.setObject(bt, forKeyedSubscript: "__bt" as NSString)
    ctx.setObject(write, forKeyedSubscript: "__write" as NSString)
    ctx.setObject(done, forKeyedSubscript: "__done" as NSString)
    for f in ["jsc-prelude.js", "sensor-core.js"] {
      let u = webRoot.appendingPathComponent(f)
      guard let src = try? String(contentsOf: u, encoding: .utf8) else { return false }
      ctx.evaluateScript(src, withSourceURL: u)
    }
    ctx.objectForKeyedSubscript("__initStorage")?.call(withArguments: [storage])
    guard let c = ctx.objectForKeyedSubscript("RFCS"), !c.isUndefined else { return false }
    self.ctx = ctx
    core = c
    return true
  }

  private func setTimer(_ id: Int, _ ms: Double, _ rep: Bool) {
    let t = DispatchSource.makeTimerSource(queue: q)
    let sec = max(0.001, ms / 1000)
    if rep { t.schedule(deadline: .now() + sec, repeating: sec, leeway: .milliseconds(5)) } else { t.schedule(deadline: .now() + sec, leeway: .milliseconds(5)) }
    t.setEventHandler { [weak self] in
      guard let self, let ctx = self.ctx else { return }
      if !rep {
        self.timers[id]?.cancel()
        self.timers[id] = nil
      }
      ctx.objectForKeyedSubscript("__fire")?.call(withArguments: [id])
    }
    timers[id]?.cancel()
    timers[id] = t
    t.resume()
  }

  // MARK: 始める・終える（main で呼ぶ）

  // o：{ level, belt, storage（localStorage の写しの JSON）, userAgent }。走っていれば、それにつなぐだけ
  func start(_ o: [String: Any]) -> [String: Any] {
    if let a = activeInfo { return ["attached": true, "logId": a["logId"] ?? NSNull()] }
    let storage = (o["storage"] as? String) ?? "{}"
    var args: [String: Any] = ["up": now, "epochMs": (Date().timeIntervalSince1970 * 1000).rounded(), "userAgent": (o["userAgent"] as? String) ?? "RunFormCoachApp"]
    if let l = o["level"] as? String { args["level"] = l }
    if let b = o["belt"] as? Double { args["belt"] = b }
    guard let json = try? JSONSerialization.data(withJSONObject: args), let jsonText = String(data: json, encoding: .utf8) else { return ["error": "始める値を作れませんでした"] }
    if let v = o["voice"] as? String, v.range(of: "^[a-z]{1,12}$", options: .regularExpression) != nil { sound.voice = v }
    if let err = sound.activate() { check?(["ev": "audioSessionError", "msg": err]) }
    sound.note = check.map { c in { e in c(e) } }

    let (id, failed) = begin(storage: storage, json: jsonText)
    if let failed { return ["error": failed] }
    guard let id else { return ["error": "走りを始められませんでした"] }
    activeInfo = ["logId": id, "mode": "sensor"]
    along = false
    check?(["ev": "sensor:start", "logId": id])

    // 位置情報：センサーランは外を走る（速さと高さを記録する）。画面を消しても続けるためにも使う（「使用中のみ許可」で続く）
    gpsDenied = false
    loc.desiredAccuracy = kCLLocationAccuracyBest
    loc.activityType = .fitness
    loc.pausesLocationUpdatesAutomatically = false
    if loc.authorizationStatus == .notDetermined { loc.requestWhenInUseAuthorization() }
    if loc.authorizationStatus == .denied || loc.authorizationStatus == .restricted { gpsStatus("denied", 1) }
    loc.allowsBackgroundLocationUpdates = true
    loc.showsBackgroundLocationIndicator = true
    loc.startUpdatingLocation()

    // 腰のスマホの動きのセンサー
    if motion.isDeviceMotionAvailable {
      motion.deviceMotionUpdateInterval = 1.0 / 100.0
      let oq = OperationQueue()
      oq.maxConcurrentOperationCount = 1
      oq.underlyingQueue = motionQ
      motion.startDeviceMotionUpdates(to: oq) { [weak self] m, _ in
        guard let self, let m else { return }
        self.add(t: AppClock.since(m.timestamp), x: m.userAcceleration.x + m.gravity.x, y: m.userAcceleration.y + m.gravity.y, z: m.userAcceleration.z + m.gravity.z,
                 gx: m.rotationRate.x, gy: m.rotationRate.y, gz: m.rotationRate.z)
      }
    } else if Self.fakeMotion {
      // シミュレータの確かめ用：作り物の値（3Hz の上下＝ピッチ180。RunEngine と同じ）
      let t = DispatchSource.makeTimerSource(queue: motionQ)
      t.schedule(deadline: .now(), repeating: .milliseconds(10))
      t.setEventHandler { [weak self] in
        guard let self else { return }
        let tt = self.now
        let w = 2 * Double.pi * 3.0 * tt
        self.add(t: tt, x: 0.03 * sin(w / 2), y: 0.02, z: -1.0 - 0.6 * sin(w), gx: 0.1 * sin(w / 2), gy: 0.05, gz: 0.02)
      }
      t.resume()
      fakeTimer = t
    }

    flushTimer = timer(every: 0.1) { [weak self] in self?.flush() }
    stepTimer = timer(every: 0.25) { [weak self] in self?.step() }
    return ["logId": id]
  }

  // 計算の JS の場所を作り、BLEHub の頼む側 "run" を足して、計算を始める（main で呼ぶ）
  private func begin(storage: String, json: String) -> (String?, String?) {
    // BLE の知らせは、まとめずにこの列で計算へ（届いた時刻をそのまま使うため）
    BLEHub.shared.add(BLEClient(name: "run", batch: 0) { [weak self] text in
      self?.q.async {
        guard let self, let ctx = self.ctx else { return }
        ctx.objectForKeyedSubscript("__btRecv")?.call(withArguments: [text])
      }
    })
    var id: String?
    var failed: String?
    q.sync {
      guard makeContext(storage: storage) else { failed = "計算（sensor-core.js）を読み込めませんでした"; return }
      let r = core?.invokeMethod("start", withArguments: [json])?.toDictionary()
      id = r?["logId"] as? String
      logId = id
      finishing = false
    }
    if failed == nil, id == nil { failed = "走りを始められませんでした" }
    if failed != nil { BLEHub.shared.release("run") }
    return (id, failed)
  }

  // 腰スマホといっしょに記録する（RunEngine.start から。main で呼ぶ）。up・epochMs は腰スマホの走りの時計（同じ時計の記録にする）。
  // o：{ haptic, heart, storage（localStorage の写しの JSON）, level }。始めた記録の id を返す（始められなければ nil）
  func startAlong(up: Double, epochMs: Double, userAgent: String, _ o: [String: Any]) -> String? {
    if activeInfo != nil { return nil }
    var args: [String: Any] = ["up": up, "epochMs": epochMs, "userAgent": userAgent,
                               "alongPhone": ["haptic": (o["haptic"] as? Bool) ?? true, "heart": (o["heart"] as? Bool) ?? false]]
    if let l = o["level"] as? String { args["level"] = l }
    guard let json = try? JSONSerialization.data(withJSONObject: args), let jsonText = String(data: json, encoding: .utf8) else { return nil }
    let (id, failed) = begin(storage: (o["storage"] as? String) ?? "{}", json: jsonText)
    guard let id, failed == nil else {
      check?(["ev": "sensor:along:error", "msg": failed ?? "?"])
      return nil
    }
    activeInfo = ["logId": id, "mode": "sensor", "along": true]
    along = true
    check?(["ev": "sensor:along:start", "logId": id])
    stepTimer = timer(every: 0.25) { [weak self] in self?.step() }
    return id
  }

  // 腰スマホの区間の印（t は腰スマホの走りの時計＝アプリを開いてからの秒）。RunEngine の列から呼ぶ
  func mark(_ t: Double, _ text: String) {
    q.async { [weak self] in
      guard let self, self.logId != nil else { return }
      _ = self.core?.invokeMethod("mark", withArguments: [t, text])
    }
  }

  // then：書き終えたあと（main で）。走っていなければすぐ呼ぶ
  func stop(then: (() -> Void)? = nil) {
    q.async { [weak self] in
      guard let self, self.logId != nil else {
        if let then { DispatchQueue.main.async(execute: then) }
        return
      }
      if let then {
        let prev = self.onFinished
        self.onFinished = { prev?(); then() }
      }
      guard !self.finishing else { return }
      self.finishing = true
      self.flush()
      _ = self.core?.invokeMethod("finish", withArguments: [])
      // 計算が書き終えたと言ってこなければ（JS のエラーなど）、20秒で片付ける（書けたところまでは、60秒ごとのファイルに残っている）
      let id = self.logId
      self.q.asyncAfter(deadline: .now() + 20) { [weak self] in
        guard let self, self.logId != nil, self.logId == id else { return }
        self.check?(["ev": "sensor:finishTimeout"])
        self.finishUp("{\"error\":\"timeout\"}")
      }
    }
  }

  func setBelt(_ kmh: Double?) {
    q.async { [weak self] in _ = self?.core?.invokeMethod("setBelt", withArguments: [kmh.map { $0 as Any } ?? NSNull()]) }
  }

  private func timer(every: Double, _ f: @escaping () -> Void) -> DispatchSourceTimer {
    let t = DispatchSource.makeTimerSource(queue: q)
    t.schedule(deadline: .now() + every, repeating: every, leeway: .milliseconds(10))
    t.setEventHandler(handler: f)
    t.resume()
    return t
  }

  // MARK: 値の流れ（q の上）

  private func add(t: Double, x: Double, y: Double, z: Double, gx: Double, gy: Double, gz: Double) {
    let g = -9.80665
    lock.lock()
    buf.append(contentsOf: [t, x * g, y * g, z * g, gx, gy, gz])
    lock.unlock()
  }

  private func flush() {
    lock.lock()
    let chunk = buf
    buf = []
    lock.unlock()
    if chunk.isEmpty || logId == nil { return }
    _ = core?.invokeMethod("feed", withArguments: [chunk])
  }

  private func step() {
    guard logId != nil, let c = core else { return }
    speakLock.lock()
    let sp = speaking
    speakLock.unlock()
    guard let v = c.invokeMethod("step", withArguments: [sp]), !v.isNull, !v.isUndefined else { return }
    let speak = (v.objectForKeyedSubscript("speak")?.toArray() as? [[String: Any]]) ?? []
    let hud = v.objectForKeyedSubscript("hud")?.toString() ?? "null"
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.say(speak)
      if self.appActive { self.push?("sensorHud", hud) }
    }
  }

  // main で
  private func say(_ speak: [[String: Any]]) {
    for s in speak {
      guard let text = s["text"] as? String else { continue }
      sound.say(text, id: s["id"] as? String)
    }
    speakLock.lock()
    speaking = sound.pending
    speakLock.unlock()
  }

  // 計算が書き終えた（q の上で、計算の JS の中から呼ばれる。__done）。JS を抜けてから片付ける
  private func done(_ json: String) {
    q.async { [weak self] in self?.finishUp(json) }
  }

  private func finishUp(_ json: String) {
    guard let id = logId else { return }
    let bg = UIApplication.shared.beginBackgroundTask(withName: "rfc.sensor.finish")
    stepTimer?.cancel(); stepTimer = nil
    flushTimer?.cancel(); flushTimer = nil
    fakeTimer?.cancel(); fakeTimer = nil
    for t in timers.values { t.cancel() }
    timers = [:]
    motion.stopDeviceMotionUpdates()
    logId = nil
    ctx = nil
    core = nil
    // 計算がつないでいた機器を手放す（ウェブの画面もつないでいるものは切れない。BLEHub が数える）
    BLEHub.shared.release("run")
    let o = (json.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
    check?(["ev": "sensor:finished", "logId": id, "error": o["error"] ?? NSNull()])
    let then = onFinished
    onFinished = nil
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if self.along {
        // 腰スマホといっしょ：声・位置は RunEngine のもの。ウェブの画面へは RunEngine が終わりを知らせる（その前にこの記録を書き終えておく）
        self.activeInfo = nil
        self.along = false
        then?()
        UIApplication.shared.endBackgroundTask(bg)
        return
      }
      self.say((o["speak"] as? [[String: Any]]) ?? [])
      self.loc.stopUpdatingLocation()
      self.loc.allowsBackgroundLocationUpdates = false
      self.activeInfo = nil
      then?()
      var payload: [String: Any] = ["logId": id]
      if let st = o["storage"] { payload["storage"] = st }
      if let d = try? JSONSerialization.data(withJSONObject: payload), let s = String(data: d, encoding: .utf8) { self.push?("sensorFinished", s) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 8) { UIApplication.shared.endBackgroundTask(bg) }
    }
  }

  // MARK: 位置情報

  private func gpsStatus(_ s: String, _ code: Int) {
    q.async { [weak self] in _ = self?.core?.invokeMethod("gpsStatus", withArguments: [s, code]) }
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let up = now
    for l in locations {
      let args: [Any] = [up, l.speed >= 0 ? l.speed : NSNull(), l.horizontalAccuracy, l.verticalAccuracy >= 0 ? l.altitude : NSNull(), l.verticalAccuracy >= 0 ? l.verticalAccuracy : NSNull()]
      q.async { [weak self] in
        guard let self, self.logId != nil else { return }
        _ = self.core?.invokeMethod("gps", withArguments: args)
      }
    }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard activeInfo != nil else { return }
    let s = manager.authorizationStatus
    if (s == .denied || s == .restricted) && !gpsDenied {
      gpsDenied = true
      gpsStatus("denied", 1)
    }
    note("location:auth:\(s.rawValue)")
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    if let e = error as? CLError, e.code == .denied {
      if !gpsDenied { gpsDenied = true; gpsStatus("denied", 1) }
    } else {
      gpsStatus("error", 2)
    }
  }
}
