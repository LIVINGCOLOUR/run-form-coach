// 1回の走りをアプリの側で動かす（画面を消しても続くように。docs/ios-app.md）。
//   ・動きのセンサー：Core Motion を 100Hz で頼み、0.1秒ごとにまとめて計算に渡す
//   ・計算：腰スマホの PhoneRun を JavaScriptCore で動かす（web/phone-core.js。src/modes/phone/native/core.ts を束ねたもの）
//   ・1/4秒ごとに見回り（ウェブの走る画面のタイマーと同じ）：声とメトロノームを鳴らし、画面の値をウェブの画面に渡し、終えるかを決める
//   ・60秒ごとに記録のかたまりをファイルに書く（RunFiles。アプリが落ちても、そこまでは残る）
//   ・位置情報：外では GPS の速さを計算に渡す。トレッドミルでも、アプリを後ろで起こしておくために受け取る（緯度・経度はファイルに書かない）
//   ・気圧計：腰スマホの走り（模擬データでないとき）で CMAltimeter の相対の高さと気圧を計算に渡し、記録に残すだけ（坂で接地・上下動が変わるかを、あとで確かめるため。2026-12-18 本人）
//   ・テスト用のページ /lab/ では、つながっているセンサー（と心拍計）を SensorEngine の startAlong で別の記録に残す（同じ時計。区間の印も写す）
// 試しのアプリ（ios/BackgroundSpike）で、画面を消して53分、Core Motion 100回/秒・JavaScriptCore・ネイティブの音が続いたやり方をそのまま使う
//
// 加速度は Core Motion の値（g、重力を含む）に −9.80665 をかけて、Safari の accelerationIncludingGravity に近い形にする。
// Safari と同じ符号かは確かめていない（腰スマホの見る役は、3つの軸がそろって逆でも同じ値になる。src/modes/phone/sensor.ts）。角速度は rad/s のまま
import AVFoundation
import CoreLocation
import CoreMotion
import Foundation
import JavaScriptCore
import UIKit

final class RunEngine: NSObject, CLLocationManagerDelegate {
  // ウェブの画面へ知らせる（種類と JSON の文字列）。main で呼ぶ
  var push: ((String, String) -> Void)?
  // 確かめ用の記録（-selfcheck のときだけ）
  var check: (([String: Any]) -> Void)?
  let sound: Sound
  // いっしょに記録するセンサー（WebHost が入れる。/lab/ の走りで、ウェブの画面が sensors を付けて頼んだときだけ使う）
  weak var sensors: SensorEngine?
  private var alongId: String? // いっしょに記録しているセンサーの記録の id（main で決め、q で読む。走りの間は変えない）

  private let motion = CMMotionManager()
  // 気圧計。走りの間だけ使うが、入れ物はずっと持っておく（その場で作って手放すと、値が届かないことがある）
  private let altimeter = CMAltimeter()
  private let loc = CLLocationManager()
  private let q = DispatchQueue(label: "rfc.run") // 計算（JavaScriptCore）と見回りはこの1本の列で
  private let motionQ = DispatchQueue(label: "rfc.motion")
  private var ctx: JSContext?
  private var rfc: JSValue?
  private var chunkEvery = 60.0

  private var flushTimer: DispatchSourceTimer?
  private var stepTimer: DispatchSourceTimer?
  private var chunkTimer: DispatchSourceTimer?
  private var fakeTimer: DispatchSourceTimer?

  private let lock = NSLock()
  private var buf: [Double] = []

  // いまの走り（q の上で触る）
  private var logId: String?
  private var active: [String: Any]?
  // main で触る（ウェブの画面との受け答えと、音の様子）
  private(set) var activeInfo: [String: Any]?
  private var gpsError: Int?
  private var appActive = true

  init(webRoot: URL) {
    sound = Sound(webRoot: webRoot)
    super.init()
    loc.delegate = self
    q.sync { self.loadCore(webRoot: webRoot) }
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
      guard let self else { return }
      let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
      self.note(began ? "audio:interrupted:began" : "audio:interrupted:ended")
      // 電話などで止められた音を、終わったら戻す
      if !began, self.activeInfo != nil { _ = self.sound.activate() }
    }
  }

  private func loadCore(webRoot: URL) {
    let ctx = JSContext()!
    ctx.exceptionHandler = { [weak self] _, ex in
      let msg = ex?.toString() ?? "?"
      NSLog("RFC jsc error: %@", msg)
      self?.check?(["ev": "jscError", "msg": msg])
    }
    // JavaScriptCore には console がないので、ログに出す
    let log: @convention(block) (String) -> Void = { NSLog("RFC js: %@", $0) }
    ctx.evaluateScript("var console = { log: function(){ __log(Array.prototype.join.call(arguments, ' ')) } }; console.warn = console.error = console.info = console.log;")
    ctx.setObject(log, forKeyedSubscript: "__log" as NSString)
    let u = webRoot.appendingPathComponent("phone-core.js")
    if let src = try? String(contentsOf: u, encoding: .utf8) {
      ctx.evaluateScript(src, withSourceURL: u)
    }
    let r = ctx.objectForKeyedSubscript("RFC")
    if let r, !r.isUndefined {
      rfc = r
      if let c = r.invokeMethod("config", withArguments: [])?.toDictionary() {
        chunkEvery = (c["chunkEverySec"] as? Double) ?? 60
        if let m = c["metronome"] as? [String: Any] { sound.metronomeParams = MetronomeParams(m) }
      }
    } else {
      NSLog("RFC: phone-core.js を読み込めませんでした")
    }
    self.ctx = ctx
  }

  // シミュレータの確かめ用の作り物の値（Debug で作ったアプリで、起動の引数 -fakeMotion YES のときだけ）
  #if DEBUG
  private static let fakeMotion = UserDefaults.standard.bool(forKey: "fakeMotion")
  #else
  private static let fakeMotion = false
  #endif

  private var now: Double { AppClock.now } // アプリを開いてからの秒（AppClock.swift。端末の起動からの秒は記録に入れない）

  // アプリの様子の変わり目を、走りの記録の events に残す
  func note(_ text: String) {
    let up = now
    q.async { [weak self] in
      guard let self, self.logId != nil else { return }
      _ = self.rfc?.invokeMethod("note", withArguments: [up, text])
    }
    check?(["ev": "note", "text": text])
  }

  // 確かめ用：記録した値を、次の模擬データの走りで流す
  func loadReplay(_ text: String) -> Int {
    q.sync { Int(rfc?.invokeMethod("loadReplay", withArguments: [text])?.toInt32() ?? 0) }
  }

  // MARK: 始める・終える（main で呼ぶ）

  // o：{ where, kind, sim, heightCm, wear, voice, userAgent }。走っていれば、それにつなぐだけ（ウェブの画面が開き直されたとき）
  func start(_ o: [String: Any]) -> [String: Any] {
    if let a = activeInfo { return ["attached": true, "logId": a["logId"] ?? NSNull()] }
    guard rfc != nil else { return ["error": "計算（phone-core.js）を読み込めませんでした"] }
    let where_ = (o["where"] as? String) == "treadmill" ? "treadmill" : "outdoor"
    let sim = (o["sim"] as? Double).flatMap { $0 > 0 ? $0 : nil }
    var kind: Any = NSNull()
    if let k = o["kind"], !(k is NSNull) { kind = k }
    if let v = o["voice"] as? String, v.range(of: "^[a-z]{1,12}$", options: .regularExpression) != nil { sound.voice = v }
    let ua = (o["userAgent"] as? String) ?? "RunFormCoachApp"
    let up0 = now
    let epochMs = (Date().timeIntervalSince1970 * 1000).rounded()
    var startArgs: [String: Any] = ["where": where_, "kind": kind, "up": up0, "epochMs": epochMs, "userAgent": ua, "intervalMs": 10]
    if let sim { startArgs["sim"] = sim }
    // 身長（cm。入れた人だけ。体格と速さの目安との比べ。JS の計算に渡すだけで、記録には入れない）
    if let h = o["heightCm"] as? Double, h.isFinite { startArgs["heightCm"] = h }
    // スマホの位置（腰の前か後ろか。ホーム・/lab/ の設定）。JS の計算が記録に残すだけ。ないときは前
    if (o["wear"] as? String) == "back" { startArgs["wear"] = "back" }
    // App Store に出すアプリ（RFCShowLab が NO）か。出すアプリでは、JS の計算が声にするのはピッチだけ（core.ts の store。2026-12-19 本人の決め）。
    // ウェブの画面の頼みからは決めない（アプリの作り方だけで決める）
    startArgs["store"] = !WebHost.showLab
    // いっしょに記録するセンサー（/lab/ を入れたアプリだけ。模擬データのときは使わない。ウェブの走る画面と同じ決め）
    alongId = nil
    if let so = o["sensors"] as? [String: Any], WebHost.showLab, sim == nil, let s = sensors {
      alongId = s.startAlong(up: up0, epochMs: epochMs, userAgent: ua, so)
      if let a = alongId { startArgs["sensorLogId"] = a }
    }
    guard let json = try? JSONSerialization.data(withJSONObject: startArgs), let jsonText = String(data: json, encoding: .utf8) else {
      return ["error": "始める値を作れませんでした"]
    }

    if let err = sound.activate() { check?(["ev": "audioSessionError", "msg": err]) }
    sound.note = check.map { c in { e in c(e) } }

    var started: [String: Any]?
    q.sync {
      started = rfc?.invokeMethod("start", withArguments: [jsonText])?.toDictionary() as? [String: Any]
      logId = started?["logId"] as? String
    }
    guard let id = logId else {
      if alongId != nil { sensors?.stop() }
      alongId = nil
      return ["error": "走りを始められませんでした"]
    }
    var info: [String: Any] = ["logId": id, "where": where_, "kind": kind]
    if let sim { info["sim"] = sim }
    activeInfo = info
    gpsError = nil
    check?(["ev": "start", "logId": id, "where": where_, "sim": sim ?? NSNull()])

    // 位置情報：外の走りの速さと、画面を消しても続けるため。「使用中のみ許可」で、画面を消しても続く（試しのアプリで確かめた）。
    // トレッドミル（/lab/ の腰スマホ）では速さに使わず、画面を消しても続けるためだけに使うので、テスト用に作ったアプリ（RFCShowLab）だけ。
    // 出すアプリでは外の走りだけ（後ろで動く機能を本来の目的＝運動の記録だけに使う。App Store の 2.5.4。docs/ios-appstore.md）
    if where_ == "outdoor" || WebHost.showLab {
      loc.desiredAccuracy = kCLLocationAccuracyBest
      loc.activityType = .fitness
      loc.pausesLocationUpdatesAutomatically = false
      if loc.authorizationStatus == .notDetermined { loc.requestWhenInUseAuthorization() }
      if loc.authorizationStatus == .denied || loc.authorizationStatus == .restricted { gpsError = 1 }
      loc.allowsBackgroundLocationUpdates = true
      loc.showsBackgroundLocationIndicator = true
      loc.startUpdatingLocation()
    }

    // 動きのセンサー（模擬データのときは使わない。計算の側が流し込む）
    if sim == nil {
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
      }
      startBaro()
      if !motion.isDeviceMotionAvailable, Self.fakeMotion {
        // シミュレータの確かめ用：作り物の値（3Hz の上下＝ピッチ180。試しのアプリと同じ）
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
    }

    // 最初に記録の頭を書く（1分たたずに落ちても、走りがあったことは残る）
    q.async { [weak self] in self?.writeChunk() }
    flushTimer = timer(every: 0.1) { [weak self] in self?.flush() }
    stepTimer = timer(every: 0.25) { [weak self] in self?.step() }
    chunkTimer = timer(every: chunkEvery, first: chunkEvery) { [weak self] in self?.writeChunk() }
    return ["logId": id]
  }

  // 気圧計（記録だけ）：値が届くたびに計算に渡す。時刻は動きのセンサーと同じく、アプリを開いてからの秒に直す。
  // 使えないとき（シミュレータ・気圧計のない端末・「モーションとフィットネス」の許可がない）は、そのことを記録の events に残す
  private func startBaro() {
    guard CMAltimeter.isRelativeAltitudeAvailable() else { note("baro:none"); return }
    let st = CMAltimeter.authorizationStatus()
    if st == .denied || st == .restricted { note("baro:denied"); return }
    let oq = OperationQueue()
    oq.maxConcurrentOperationCount = 1
    oq.underlyingQueue = motionQ
    altimeter.startRelativeAltitudeUpdates(to: oq) { [weak self] d, err in
      guard let self else { return }
      if let err { self.note("baro:error \(err.localizedDescription)"); self.altimeter.stopRelativeAltitudeUpdates(); return }
      guard let d else { return }
      let args: [Any] = [AppClock.since(d.timestamp), d.relativeAltitude.doubleValue, d.pressure.doubleValue]
      self.q.async { [weak self] in
        guard let self, self.logId != nil else { return }
        _ = self.rfc?.invokeMethod("baro", withArguments: args)
      }
    }
    note("baro:on")
  }

  // 長押しで終える（ウェブの画面から）
  func stop() {
    q.async { [weak self] in self?.finish() }
  }

  private func timer(every: Double, first: Double? = nil, _ f: @escaping () -> Void) -> DispatchSourceTimer {
    let t = DispatchSource.makeTimerSource(queue: q)
    t.schedule(deadline: .now() + (first ?? every), repeating: every, leeway: .milliseconds(10))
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
    _ = rfc?.invokeMethod("feed", withArguments: [chunk])
  }

  private struct Host { var tone: Bool; var tempo: Double?; var gpsError: Int? }
  private var host = Host(tone: false, tempo: nil, gpsError: nil)
  private let hostLock = NSLock()

  private func step() {
    guard logId != nil, let r = rfc else { return }
    hostLock.lock()
    let h = host
    hostLock.unlock()
    let hostJson = "{\"tone\":\(h.tone),\"tempo\":\(h.tempo.map { String($0) } ?? "null"),\"gpsError\":\(h.gpsError.map { String($0) } ?? "null")}"
    guard let v = r.invokeMethod("step", withArguments: [now, hostJson]), !v.isNull, !v.isUndefined else { return }
    let speak = (v.objectForKeyedSubscript("speak")?.toArray() as? [[String: Any]]) ?? []
    let tone = (v.objectForKeyedSubscript("tone")?.toArray() as? [[String: Any]]) ?? []
    let finish = v.objectForKeyedSubscript("finish")?.toBool() ?? false
    passMarks(v)
    let hud = v.objectForKeyedSubscript("hud")?.toString() ?? "null"
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      for s in speak {
        guard let text = s["text"] as? String else { continue }
        self.sound.say(text, id: s["id"] as? String)
      }
      for t in tone {
        if (t["on"] as? Bool) == true, let bpm = t["bpm"] as? Double {
          self.sound.startMetronome(bpm: bpm, bars: (t["bars"] as? Double) ?? 0)
        } else {
          self.sound.stopMetronome()
        }
      }
      self.hostLock.lock()
      self.host = Host(tone: self.sound.metronomePlaying, tempo: self.sound.metronomePlaying ? self.sound.bpm : nil, gpsError: self.gpsError)
      self.hostLock.unlock()
      // 画面が見えているときだけ渡す（画面を消している間、ウェブの画面の JS は2秒に1回しか動かない）
      if self.appActive { self.push?("hud", hud) }
    }
    if finish { self.finish() }
  }

  // 区間の印を、いっしょに記録しているセンサーの記録へ写す（[時刻, 文] の並び）
  private func passMarks(_ v: JSValue) {
    guard alongId != nil, let marks = v.objectForKeyedSubscript("marks")?.toArray() as? [[Any]] else { return }
    for m in marks {
      guard m.count == 2, let t = m[0] as? Double, let text = m[1] as? String else { continue }
      sensors?.mark(t, text)
    }
  }

  // 60秒ごと：記録のかたまりと記録の頭を書く。書けなかったら、中身を計算の側へ戻して次にもう一度
  private func writeChunk() {
    guard let id = logId, let r = rfc, let v = r.invokeMethod("chunk", withArguments: []), !v.isNull, !v.isUndefined else { return }
    let meta = v.objectForKeyedSubscript("meta")?.toString() ?? ""
    let n = Int(v.objectForKeyedSubscript("n")?.toInt32() ?? -1)
    let chunkV = v.objectForKeyedSubscript("chunk")
    do {
      if let c = chunkV, !c.isNull, n >= 0 { try RunFiles.write(id, "chunk-\(n)", c.toString()) }
      try RunFiles.write(id, "meta", meta)
    } catch {
      _ = r.invokeMethod("chunkFailed", withArguments: [])
      check?(["ev": "chunkWriteError", "msg": error.localizedDescription])
    }
  }

  // 終える：計算を終えて結果と最後のかたまりを書き、センサーと位置を止め、ウェブの画面に知らせる（q の上）
  private func finish() {
    guard let id = logId, let r = rfc else { return }
    let bg = UIApplication.shared.beginBackgroundTask(withName: "rfc.finish")
    flushTimer?.cancel(); flushTimer = nil
    stepTimer?.cancel(); stepTimer = nil
    chunkTimer?.cancel(); chunkTimer = nil
    fakeTimer?.cancel(); fakeTimer = nil
    motion.stopDeviceMotionUpdates()
    altimeter.stopRelativeAltitudeUpdates()
    flush()
    if let v = r.invokeMethod("finish", withArguments: [now]), !v.isNull, !v.isUndefined {
      passMarks(v)
      let n = Int(v.objectForKeyedSubscript("n")?.toInt32() ?? -1)
      do {
        if let c = v.objectForKeyedSubscript("chunk"), !c.isNull, n >= 0 { try RunFiles.write(id, "chunk-\(n)", c.toString()) }
        try RunFiles.write(id, "session", v.objectForKeyedSubscript("session")?.toString() ?? "null")
        try RunFiles.write(id, "meta", v.objectForKeyedSubscript("meta")?.toString() ?? "")
      } catch {
        check?(["ev": "finishWriteError", "msg": error.localizedDescription])
      }
    }
    logId = nil
    check?(["ev": "finished", "logId": id])
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.sound.stopMetronome()
      // いっしょに記録しているセンサーがあれば、その記録を書き終えてから、ウェブの画面に終わりを知らせる（入れ物に入れて送るのが、両方そろうように）。
      // 位置情報も、書き終えるまで止めない（画面を消していても、後ろで動き続けるため）
      let done = { [weak self] in
        guard let self else { return }
        self.loc.stopUpdatingLocation()
        self.loc.allowsBackgroundLocationUpdates = false
        self.activeInfo = nil
        self.alongId = nil
        self.push?("finished", "{\"logId\":\"\(id)\"}")
        // 終わりの言葉を言い終えるまで待ってから、後ろで動き続ける頼みを返す
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { UIApplication.shared.endBackgroundTask(bg) }
      }
      if self.alongId != nil, let s = self.sensors { s.stop(then: done) } else { done() }
    }
  }

  // ウェブの画面が「入れた」と言った記録のファイルを消す（走っている記録は消さない）
  func imported(_ id: String) {
    if (activeInfo?["logId"] as? String) == id { return }
    RunFiles.remove(id)
  }

  func runs() -> [[String: Any]] {
    let cur = activeInfo?["logId"] as? String
    return RunFiles.list().map { ["logId": $0, "active": $0 == cur] }
  }

  // MARK: 位置情報

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let up = now
    for l in locations {
      // 計算には渡すが、ファイルには緯度・経度を書かない（計算の記録も速さと誤差だけ。src/modes/phone/log.ts）
      let args: [Any] = [up, l.coordinate.latitude, l.coordinate.longitude, l.horizontalAccuracy,
                         l.speed >= 0 ? l.speed : NSNull(), l.verticalAccuracy >= 0 ? l.altitude : NSNull(),
                         l.verticalAccuracy >= 0 ? l.verticalAccuracy : NSNull()]
      q.async { [weak self] in
        guard let self, self.logId != nil else { return }
        _ = self.rfc?.invokeMethod("gps", withArguments: args)
      }
    }
    if gpsError == 2 { gpsError = nil }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let s: String
    switch manager.authorizationStatus {
    case .authorizedAlways: s = "always"
    case .authorizedWhenInUse: s = "whenInUse"
    case .denied: s = "denied"
    case .restricted: s = "restricted"
    case .notDetermined: s = "notDetermined"
    @unknown default: s = "unknown"
    }
    if activeInfo != nil {
      gpsError = (s == "denied" || s == "restricted") ? 1 : nil
      note("location:auth:\(s)")
    }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    if let e = error as? CLError, e.code == .denied { gpsError = 1 } else if gpsError == nil { gpsError = 2 }
  }
}
