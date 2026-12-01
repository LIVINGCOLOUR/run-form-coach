// 試しのアプリの本体：画面を消したあとも、動きのセンサー・JS・音が続くかを1秒ごとに記録する。
//
// 確かめること（docs/ios-spike.md）
//   ・Core Motion（100Hz）が、アプリが後ろに回っても届き続けるか（cm）
//   ・アプリの中のウェブの画面（WKWebView）の JS が動き続けるか（web：1秒ごとの setInterval が届けた報告の数）
//     Capacitor で今のウェブのアプリを包むと、計算と声はここで動くことになる
//   ・ウェブの画面の外の JS（JavaScriptCore）で、腰スマホのモードの計算（PhoneRun）が動き続けるか（jsc）
//   ・ネイティブの音（AVAudioPlayer）とウェブの画面の音（Web Audio）を、後ろに回ったまま鳴らせるか（beep）
//   位置情報（バックグラウンドの位置情報）は、アプリを起こしておくために使う。緯度・経度は記録に書かない
//
// シミュレータには動きのセンサーがないので、そのときだけ作り物の値（3Hz の上下＝ピッチ180）を流す。記録の src が "fake" になる
import AVFoundation
import CoreLocation
import CoreMotion
import Foundation
import JavaScriptCore
import UIKit
import WebKit

private struct Sec {
  let wall: Double // Date の秒
  let app: String
  let locked: Bool
  let cm: Int
  let jscFed: Int?
  let webMsgs: Int
  let webTicks: Int?
}

final class Probe: NSObject, ObservableObject, CLLocationManagerDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  @Published var running = false
  @Published var line = "まだ始めていません"
  @Published var summary = ""
  @Published var logURL: URL?
  @Published var useLocation = true

  let webView: WKWebView
  private let motion = CMMotionManager()
  private let loc = CLLocationManager()
  private let motionQ = DispatchQueue(label: "rfc.spike.motion")
  private let tickQ = DispatchQueue(label: "rfc.spike.tick")
  private let jscQ = DispatchQueue(label: "rfc.spike.jsc")
  private var jsc: JSContext?
  private var rfc: JSValue?
  private var flushTimer: DispatchSourceTimer?
  private var secTimer: DispatchSourceTimer?
  private var fakeTimer: DispatchSourceTimer?
  private var log: SpikeLog?
  private var beep: AVAudioPlayer?

  // いくつものキューから触る数。lock で守る
  private let lock = NSLock()
  private var buf: [Double] = [] // [t, ax, ay, az, gx, gy, gz] を並べたもの
  private var cmCount = 0
  private var locCount = 0
  private var lastSpeed: Double?
  private var lastAcc: Double?
  private var webMsgs = 0
  private var lastWeb: [String: Any]?
  private var webPending = 0
  private var webDropped = 0
  private var appState = "active"
  private var locked = false
  private var bgLeft: Double = -1
  private var events: [[String: Any]] = []
  private var jscStatus: [String: Any]?
  private var jscAt: Double = 0
  private var jscErrors = 0
  private var secs: [Sec] = []
  private var fake = false
  private var nativeBeepWindow = -1
  private var startedAt = Date()

  private func withLock<T>(_ f: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return f()
  }

  override init() {
    let cfg = WKWebViewConfiguration()
    cfg.allowsInlineMediaPlayback = true
    cfg.mediaTypesRequiringUserActionForPlayback = []
    webView = WKWebView(frame: .zero, configuration: cfg)
    super.init()
    cfg.userContentController.add(self, name: "probe")
    webView.navigationDelegate = self
    if let html = Bundle.main.url(forResource: "probe", withExtension: "html") {
      webView.loadFileURL(html, allowingReadAccessTo: html.deletingLastPathComponent())
    }
    loc.delegate = self
    let nc = NotificationCenter.default
    let watch: [(Notification.Name, String)] = [
      (UIApplication.didEnterBackgroundNotification, "background"),
      (UIApplication.willEnterForegroundNotification, "foreground"),
      (UIApplication.didBecomeActiveNotification, "active"),
      (UIApplication.willResignActiveNotification, "inactive"),
      (UIApplication.protectedDataWillBecomeUnavailableNotification, "locked"),
      (UIApplication.protectedDataDidBecomeAvailableNotification, "unlocked"),
      (AVAudioSession.interruptionNotification, "audioInterrupted"),
    ]
    for (name, label) in watch {
      nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] n in self?.lifecycle(label, n) }
    }
    beep = Self.makeBeep(hz: 880)
  }

  // アプリの状態の変わり目（画面を消した・点けた）
  private func lifecycle(_ label: String, _ n: Notification) {
    var ev: [String: Any] = ["ev": label]
    if label == "audioInterrupted", let v = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt {
      ev["type"] = v == AVAudioSession.InterruptionType.began.rawValue ? "began" : "ended"
    }
    withLock {
      switch label {
      case "background": appState = "background"
      case "foreground", "inactive": appState = "inactive"
      case "active": appState = "active"
      case "locked": locked = true
      case "unlocked": locked = false
      default: break
      }
      events.append(stamp(ev))
    }
  }

  private func stamp(_ e: [String: Any]) -> [String: Any] {
    var e = e
    e["wall"] = SpikeLog.iso(Date())
    e["up"] = round3(ProcessInfo.processInfo.systemUptime)
    return e
  }

  // MARK: 始める・終える

  func start() {
    guard !running else { return }
    running = true
    summary = ""
    startedAt = Date()
    let up0 = ProcessInfo.processInfo.systemUptime
    let where_ = useLocation ? "outdoor" : "treadmill"
    withLock {
      buf = []; cmCount = 0; locCount = 0; webMsgs = 0; lastWeb = nil; webDropped = 0
      events = []; secs = []; jscStatus = nil; jscErrors = 0; nativeBeepWindow = -1
      appState = UIApplication.shared.applicationState == .active ? "active" : "inactive"
      locked = !UIApplication.shared.isProtectedDataAvailable
    }
    do {
      log = try SpikeLog()
      logURL = log?.url
    } catch {
      line = "記録のファイルを作れませんでした：\(error.localizedDescription)"
    }
    let dev = UIDevice.current
    log?.write(stamp([
      "ev": "start", "useLocation": useLocation, "where": where_,
      "device": Self.model(), "system": "\(dev.systemName) \(dev.systemVersion)",
      "motionAvailable": motion.isDeviceMotionAvailable,
    ]))

    // 音：後ろに回っても鳴らせるよう playback にする。ほかのアプリの音楽とは混ぜる
    do {
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try AVAudioSession.sharedInstance().setActive(true)
    } catch {
      withLock { events.append(stamp(["ev": "audioSessionError", "msg": error.localizedDescription])) }
    }

    // JavaScriptCore（ウェブの画面の外の JS）で PhoneRun を動かす
    jscQ.sync {
      let ctx = JSContext()!
      ctx.exceptionHandler = { [weak self] _, ex in
        self?.withLock {
          self?.jscErrors += 1
          self?.events.append(self?.stamp(["ev": "jscError", "msg": ex?.toString() ?? "?"]) ?? [:])
        }
      }
      if let u = Bundle.main.url(forResource: "phone-core", withExtension: "js"), let src = try? String(contentsOf: u, encoding: .utf8) {
        ctx.evaluateScript(src, withSourceURL: u)
      }
      let r = ctx.objectForKeyedSubscript("RFC")
      if r?.isUndefined == false {
        r?.invokeMethod("start", withArguments: [up0 * 1000, Date().timeIntervalSince1970 * 1000, "ios-spike-jsc", where_])
        rfc = r
      } else {
        rfc = nil
        withLock { events.append(stamp(["ev": "jscError", "msg": "phone-core.js を読み込めませんでした"])) }
      }
      jsc = ctx
    }
    // ウェブの画面の側も同じ時計で始める
    webView.evaluateJavaScript("probe.begin(\(up0 * 1000), \(Date().timeIntervalSince1970 * 1000), '\(where_)')") { [weak self] _, err in
      if let err { self?.withLock { self?.events.append(self?.stamp(["ev": "webError", "msg": err.localizedDescription]) ?? [:]) } }
    }

    // 位置情報：アプリを後ろで起こしておくため（と、外の走りの速さ）
    if useLocation {
      loc.desiredAccuracy = kCLLocationAccuracyBest
      loc.activityType = .fitness
      loc.pausesLocationUpdatesAutomatically = false
      loc.requestWhenInUseAuthorization()
      loc.allowsBackgroundLocationUpdates = true
      loc.showsBackgroundLocationIndicator = true
      loc.startUpdatingLocation()
    }

    // 動きのセンサー（100Hz を頼む）
    fake = !motion.isDeviceMotionAvailable
    if fake {
      let t = DispatchSource.makeTimerSource(queue: motionQ)
      t.schedule(deadline: .now(), repeating: .milliseconds(10))
      t.setEventHandler { [weak self] in self?.fakeSample() }
      t.resume()
      fakeTimer = t
    } else {
      motion.deviceMotionUpdateInterval = 1.0 / 100.0
      let q = OperationQueue()
      q.maxConcurrentOperationCount = 1
      q.underlyingQueue = motionQ
      motion.startDeviceMotionUpdates(to: q) { [weak self] m, _ in
        guard let self, let m else { return }
        self.add(t: m.timestamp, ux: m.userAcceleration.x + m.gravity.x, uy: m.userAcceleration.y + m.gravity.y, uz: m.userAcceleration.z + m.gravity.z,
                 gx: m.rotationRate.x, gy: m.rotationRate.y, gz: m.rotationRate.z)
      }
    }

    // 0.1秒ごとに、たまった値を2つの JS に渡す
    let f = DispatchSource.makeTimerSource(queue: motionQ)
    f.schedule(deadline: .now() + 0.1, repeating: .milliseconds(100))
    f.setEventHandler { [weak self] in self?.flush() }
    f.resume()
    flushTimer = f

    // 1秒ごとに記録する
    let s = DispatchSource.makeTimerSource(queue: tickQ)
    s.schedule(deadline: .now() + 1, repeating: .seconds(1))
    s.setEventHandler { [weak self] in self?.perSecond() }
    s.resume()
    secTimer = s
  }

  func stop() {
    guard running else { return }
    running = false
    secTimer?.cancel(); secTimer = nil
    flushTimer?.cancel(); flushTimer = nil
    fakeTimer?.cancel(); fakeTimer = nil
    motion.stopDeviceMotionUpdates()
    loc.stopUpdatingLocation()
    loc.allowsBackgroundLocationUpdates = false
    webView.evaluateJavaScript("probe.stop()", completionHandler: nil)
    let (text, json) = makeSummary()
    summary = text
    log?.write(stamp(["ev": "summary", "summary": json]))
    log?.close()
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
  }

  // MARK: 値の流れ

  // Core Motion は g 単位。ウェブ（Safari）の accelerationIncludingGravity に合わせて m/s² にし、向きを逆にする
  // （止まって画面を上にすると z が約 +9.8。腰スマホの見る役は3軸がそろって逆でも同じ値になる＝src/modes/phone/sensor.ts の説明）。
  // 角速度は rad/s のまま（PhoneMeasure の決まり）
  private func add(t: Double, ux: Double, uy: Double, uz: Double, gx: Double, gy: Double, gz: Double) {
    let g = -9.80665
    withLock {
      buf.append(contentsOf: [t, ux * g, uy * g, uz * g, gx, gy, gz])
      cmCount += 1
    }
  }

  private var fakeI = 0
  private func fakeSample() {
    fakeI += 1
    let t = ProcessInfo.processInfo.systemUptime
    let w = 2 * Double.pi * 3.0 * t
    add(t: t, ux: 0.03 * sin(w / 2), uy: 0.02, uz: -1.0 - 0.6 * sin(w), gx: 0.1 * sin(w / 2), gy: 0.05, gz: 0.02)
  }

  private func flush() {
    let chunk: [Double] = withLock {
      let c = buf
      buf = []
      return c
    }
    if chunk.isEmpty { return }
    jscQ.async { [weak self] in
      _ = self?.rfc?.invokeMethod("feed", withArguments: [chunk])
    }
    let js = "probe.feed([" + chunk.map { String(format: "%.5f", $0) }.joined(separator: ",") + "])"
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      // ウェブの画面が止まっていると、返事が戻らずに溜まる。溜まりすぎたら送らずに数だけ数える
      let tooMany = self.withLock { () -> Bool in
        if self.webPending > 600 {
          self.webDropped += chunk.count / 7
          return true
        }
        self.webPending += 1
        return false
      }
      if tooMany { return }
      self.webView.evaluateJavaScript(js) { [weak self] _, _ in
        guard let self else { return }
        self.withLock { self.webPending -= 1 }
      }
    }
  }

  // 1秒ごとの記録
  private func perSecond() {
    let now = Date()
    let up = ProcessInfo.processInfo.systemUptime
    // JavaScriptCore：時間を進めて、いまの値をもらう（返事は次の秒の記録に載る）
    jscQ.async { [weak self] in
      guard let self, let r = self.rfc else { return }
      r.invokeMethod("tick", withArguments: [up])
      if let s = r.invokeMethod("status", withArguments: [])?.toString(),
         let d = s.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
        self.withLock {
          self.jscStatus = o
          self.jscAt = ProcessInfo.processInfo.systemUptime
        }
      }
    }
    // ネイティブの音：30秒ごと（毎分 0秒・30秒）
    let window = Int(now.timeIntervalSince1970) / 30
    let doBeep: Bool = withLock {
      if window != nativeBeepWindow {
        let first = nativeBeepWindow == -1
        nativeBeepWindow = window
        return !first
      }
      return false
    }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let left = UIApplication.shared.backgroundTimeRemaining
      self.withLock { self.bgLeft = left > 1e8 ? -1 : left }
      if doBeep {
        let ok = self.playBeep()
        self.withLock { self.events.append(self.stamp(["ev": "nativeBeep", "ok": ok])) }
      }
    }

    var rec: [String: Any] = [:]
    var sec: Sec!
    withLock {
      let js = jscStatus
      rec = [
        "wall": SpikeLog.iso(now), "up": round3(up), "src": fake ? "fake" : "cm",
        "app": appState, "locked": locked, "bgLeft": round3(bgLeft),
        "cm": cmCount, "loc": locCount,
        "web": webMsgs, "webPending": webPending, "webDropped": webDropped,
      ]
      if let lastSpeed { rec["speed"] = round3(lastSpeed) }
      if let lastAcc { rec["acc"] = round3(lastAcc) }
      if let js { rec["jsc"] = js; rec["jscAge"] = round3(up - jscAt) }
      if jscErrors > 0 { rec["jscErrors"] = jscErrors }
      if let lastWeb { rec["webLast"] = lastWeb }
      if !events.isEmpty { rec["events"] = events }
      sec = Sec(wall: now.timeIntervalSince1970, app: appState, locked: locked, cm: cmCount, jscFed: js?["fed"] as? Int,
                webMsgs: webMsgs, webTicks: lastWeb?["ticks"] as? Int)
      secs.append(sec)
      cmCount = 0; locCount = 0; webMsgs = 0; events = []
      // 声の言葉は一度だけ載せる
      if var j = jscStatus { j["newSpeaks"] = []; jscStatus = j }
    }
    log?.write(rec)
    let cadence = (rec["jsc"] as? [String: Any])?["cadence"]
    let text = String(format: "%@  %@%@  cm %d/秒  web %d/秒  jsc ピッチ %@  位置 %d", SpikeLog.clock(now), sec.app, sec.locked ? "・ロック" : "",
                      sec.cm, sec.webMsgs, cadence.map { "\($0)" } ?? "-", (rec["loc"] as? Int) ?? 0)
    DispatchQueue.main.async { [weak self] in self?.line = text }
  }

  // MARK: 音

  private func playBeep() -> Bool {
    guard let b = beep else { return false }
    b.currentTime = 0
    return b.play()
  }

  // 0.25秒の正弦波（WAV）を作る
  private static func makeBeep(hz: Double) -> AVAudioPlayer? {
    let rate = 44100, n = rate / 4
    var pcm = Data(capacity: n * 2)
    for i in 0..<n {
      let env = min(1, Double(min(i, n - i)) / 400)
      let v = Int16(max(-1, min(1, 0.5 * env * sin(2 * Double.pi * hz * Double(i) / Double(rate)))) * 32767)
      withUnsafeBytes(of: v.littleEndian) { pcm.append(contentsOf: $0) }
    }
    var h = Data()
    func u32(_ x: UInt32) { withUnsafeBytes(of: x.littleEndian) { h.append(contentsOf: $0) } }
    func u16(_ x: UInt16) { withUnsafeBytes(of: x.littleEndian) { h.append(contentsOf: $0) } }
    h.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + pcm.count)); h.append(contentsOf: Array("WAVE".utf8))
    h.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
    h.append(contentsOf: Array("data".utf8)); u32(UInt32(pcm.count))
    let p = try? AVAudioPlayer(data: h + pcm)
    p?.prepareToPlay()
    return p
  }

  // MARK: 位置情報

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let l = locations.last else { return }
    let up = ProcessInfo.processInfo.systemUptime
    withLock {
      locCount += locations.count
      lastSpeed = l.speed >= 0 ? l.speed : nil
      lastAcc = l.horizontalAccuracy
    }
    // 計算には渡すが、記録には緯度・経度を書かない
    let args: [Any] = [up, l.coordinate.latitude, l.coordinate.longitude, l.horizontalAccuracy,
                       l.speed >= 0 ? l.speed : NSNull(), l.verticalAccuracy >= 0 ? l.altitude : NSNull(),
                       l.verticalAccuracy >= 0 ? l.verticalAccuracy : NSNull()]
    jscQ.async { [weak self] in _ = self?.rfc?.invokeMethod("gps", withArguments: args) }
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
    withLock { events.append(stamp(["ev": "locationAuth", "status": s])) }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    withLock { events.append(stamp(["ev": "locationError", "msg": error.localizedDescription])) }
  }

  // MARK: ウェブの画面からの知らせ

  func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any] else { return }
    if body["cmd"] as? String == "start" {
      start()
      return
    }
    withLock {
      webMsgs += 1
      var b = body
      b["at"] = round3(ProcessInfo.processInfo.systemUptime)
      lastWeb = b
      if let beep = body["beep"], !(beep is NSNull) { events.append(stamp(["ev": "webBeep", "state": beep])) }
    }
  }

  // 自動の確かめ（シミュレータ）用：起動の引数 -autostart YES でページを読んだら始め、-autostopSec N で N 秒後に終える
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let d = UserDefaults.standard
    guard d.bool(forKey: "autostart"), !running else { return }
    start()
    let n = d.integer(forKey: "autostopSec")
    if n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(n)) { [weak self] in self?.stop() } }
  }

  // ウェブの画面の中身のプロセスが落ちたとき（後ろで止められた・メモリ）
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    withLock { events.append(stamp(["ev": "webProcessTerminated"])) }
  }

  // MARK: まとめ

  private func makeSummary() -> (String, [String: Any]) {
    let all = withLock { secs }
    let bg = all.filter { $0.app == "background" }
    var gaps = 0, maxGap = 0.0
    for (a, b) in zip(all, all.dropFirst()) {
      let d = b.wall - a.wall
      if d > 2.0 { gaps += 1; maxGap = max(maxGap, d) }
    }
    func median(_ xs: [Int]) -> Int? {
      if xs.isEmpty { return nil }
      let s = xs.sorted()
      return s[s.count / 2]
    }
    var jscRates: [Int] = []
    for (a, b) in zip(bg, bg.dropFirst()) {
      if let x = a.jscFed, let y = b.jscFed { jscRates.append(y - x) }
    }
    let webSecs = bg.filter { $0.webMsgs > 0 }.count
    let ticks = bg.compactMap { $0.webTicks }
    let webTickGain = (ticks.last ?? 0) - (ticks.first ?? 0)
    let bgDur = bg.count >= 2 ? bg.last!.wall - bg.first!.wall + 1 : Double(bg.count)
    let json: [String: Any] = [
      "seconds": all.count, "bgSeconds": bg.count, "bgSpan": round3(bgDur), "lockedSeconds": all.filter { $0.locked }.count,
      "gaps": gaps, "maxGap": round3(maxGap),
      "cmMedianBg": median(bg.map { $0.cm }) as Any, "jscFedPerSecMedianBg": median(jscRates) as Any,
      "webSecondsWithMsgBg": webSecs, "webTickGainBg": webTickGain,
    ]
    let text = """
    記録した秒：\(all.count)（後ろに回っていた秒 \(bg.count)、ロック中 \(json["lockedSeconds"]!)）
    記録の切れ目（2秒より長い）：\(gaps) 回、最長 \(String(format: "%.1f", maxGap)) 秒
    後ろでの Core Motion：真ん中 \(median(bg.map { $0.cm }).map(String.init) ?? "-") 回/秒
    後ろでの JavaScriptCore：真ん中 \(median(jscRates).map(String.init) ?? "-") 個/秒
    後ろでのウェブの画面の JS：報告が来た秒 \(webSecs) / \(bg.count)、タイマーの進み \(webTickGain)
    """
    return (text, json)
  }

  private static func model() -> String {
    var s = utsname()
    uname(&s)
    return withUnsafeBytes(of: &s.machine) { p in String(cString: p.bindMemory(to: CChar.self).baseAddress!) }
  }
}

func round3(_ x: Double) -> Double { (x * 1000).rounded() / 1000 }

// 1秒ごとの記録を、アプリの書類のフォルダに JSON Lines で書く（ファイル App と共有で取り出せる）
final class SpikeLog {
  let url: URL
  private let fh: FileHandle
  private let q = DispatchQueue(label: "rfc.spike.log")

  init() throws {
    let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyyMMdd-HHmmss"
    url = dir.appendingPathComponent("spike-\(f.string(from: Date())).jsonl")
    FileManager.default.createFile(atPath: url.path, contents: nil)
    fh = try FileHandle(forWritingTo: url)
  }

  func write(_ obj: [String: Any]) {
    q.async { [fh] in
      guard let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
      fh.write(d)
      fh.write(Data([0x0A]))
    }
  }

  func close() {
    q.sync { [fh] in try? fh.close() }
  }

  private static let isoF: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    f.timeZone = .current
    return f
  }()
  static func iso(_ d: Date) -> String { isoF.string(from: d) }
  private static let clockF: DateFormatter = {
    let f = DateFormatter()
    f.dateFormat = "HH:mm:ss"
    return f
  }()
  static func clock(_ d: Date) -> String { clockF.string(from: d) }
}
