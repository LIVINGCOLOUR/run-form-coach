// アプリの画面：今のウェブのアプリ（npm run build の束から、カメラ版の重いものを除いたもの。web/）を、アプリの中のウェブの画面で開く。
//   ・読み込みは rfcapp://localhost/…（AppScheme）。電波のない外でも開ける。localStorage・IndexedDB はこの場所ごとに残る
//   ・/api/… だけは公開先（Info.plist の RFCApiOrigin）へ中継する（記録を送るための書き込み用 URL をもらう。src/core/upload/send.ts）
//   ・ウェブの画面からの頼み（window.webkit.messageHandlers.rfc。src/modes/phone/native/bridge.ts）：
//       start・stop・active（走っている走り）・runs・read・imported（走りの記録のファイル）
//       say・voiceStop・metronome（声とメトロノーム。アプリの中では、トレッドミル〔カメラ版〕とホームの声の試しもネイティブで鳴らす。src/core/nativeSound.ts）
//   ・ウェブの画面への知らせ：window.__rfcNative.on('hud' | 'finished' | 'sound', 中身)
import SwiftUI
import UIKit
import WebKit

final class WebHost: NSObject, ObservableObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
  let webView: WKWebView
  let engine: RunEngine
  let sensorEngine: SensorEngine // センサーラン（画面を消しても続ける）
  private let scheme: AppScheme
  private let selfcheck: SelfCheck?

  static let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
  // テスト用のページ /lab/ をアプリの中で開けるようにするか（Info.plist の RFCShowLab。build.sh で作ったアプリだけ YES、App Store に出すアプリは NO）
  static let showLab: Bool = {
    let v = Bundle.main.object(forInfoDictionaryKey: "RFCShowLab")
    return (v as? Bool) ?? ((v as? String)?.uppercased() == "YES")
  }()

  override init() {
    let d = UserDefaults.standard
    // 確かめ用の起動の引数（-selfcheck・-replay・-autostart・-page など）は、Debug で作ったアプリ（シミュレータ）だけで読む。出すアプリには入れない
    #if DEBUG
    selfcheck = d.bool(forKey: "selfcheck") ? SelfCheck() : nil
    #else
    selfcheck = nil
    #endif
    let origin = (Bundle.main.object(forInfoDictionaryKey: "RFCApiOrigin") as? String) ?? "https://run-form-coach.vercel.app"
    scheme = AppScheme(webRoot: Self.webRoot, apiOrigin: origin)
    // シミュレータでは、記録を送る口（/api/…）を止めておく（/lab/ を開くと、本物の送り先へ記録を送るため。docs/ios-app.md の罠）。
    // 中継を確かめるとき（-checkProxy YES）か、-allowApi YES のときだけ通す
    #if targetEnvironment(simulator)
    scheme.blockApi = !(d.bool(forKey: "checkProxy") || d.bool(forKey: "allowApi"))
    #endif
    // App Store に出すアプリ（RFCShowLab が NO）は、記録を端末の外に出さない（2026-12-19 本人の決め）。
    // ウェブの画面も送らない（core/upload/uploads.ts の getUploadKey）が、念のためアプリの側でも公開先への中継を止める
    if !Self.showLab { scheme.blockApi = true }
    scheme.checkFiles = selfcheck != nil
    engine = RunEngine(webRoot: Self.webRoot)
    sensorEngine = SensorEngine(webRoot: Self.webRoot, sound: engine.sound)
    engine.sensors = sensorEngine // /lab/ の腰スマホの走りで、つながっているセンサーもいっしょに記録する
    let cfg = WKWebViewConfiguration()
    cfg.setURLSchemeHandler(scheme, forURLScheme: AppScheme.name)
    cfg.applicationNameForUserAgent = "RunFormCoachApp/\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0")"
    cfg.allowsInlineMediaPlayback = true
    cfg.websiteDataStore = .default()
    // ページを開く前に入れておく値（src/modes/phone/native/bridge.ts の appInfo）
    let info = "window.__rfcApp = { lab: \(Self.showLab ? "true" : "false") };"
    cfg.userContentController.addUserScript(WKUserScript(source: info, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    cfg.userContentController.addUserScript(WKUserScript(source: Self.wakeLockShim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    // navigator.bluetooth の代わり（web/bt-shim.js。src/modes/sensor/native/btShim.ts）。ble.ts・heart.ts より先に入れる。
    // App Store に出すアプリ（腰スマホだけ）には入れない：Bluetooth の許可の文を Info.plist から消すので（release-plist.sh）、使うと落ちる
    if Self.showLab, let bt = try? String(contentsOf: Self.webRoot.appendingPathComponent("bt-shim.js"), encoding: .utf8) {
      cfg.userContentController.addUserScript(WKUserScript(source: bt, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    // 動画（カメラ・スロー分析）は、押さなくても音なしで流せるように
    cfg.mediaTypesRequiringUserActionForPlayback = []
    webView = WKWebView(frame: .zero, configuration: cfg)
    super.init()
    cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "rfc")
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = UIColor(red: 10 / 255, green: 12 / 255, blue: 14 / 255, alpha: 1)
    webView.scrollView.backgroundColor = webView.backgroundColor
    #if DEBUG
    if #available(iOS 16.4, *) { webView.isInspectable = true } // Mac の Safari から中を見る（Debug だけ）
    #endif
    engine.check = selfcheck.map { c in { e in c.write(e) } }
    sensorEngine.check = engine.check
    // 音（Sound.swift）：鳴らした記録・音の種類の切り替え（audio:duck など）は、いま走っている走りの記録へ。
    // 腰スマホ・センサーランはアプリの側の記録（note）、トレッドミル（カメラ版）はウェブの画面の記録（知らせ 'sound' の ev）
    let sound = engine.sound
    sound.note = engine.check
    sound.onEvent = { [weak self] text in
      guard let self else { return }
      if self.engine.activeInfo != nil { self.engine.note(text) }
      else if self.sensorEngine.activeInfo != nil { self.sensorEngine.note(text) }
      else { self.selfcheck?.write(["ev": "sound", "text": text]) }
      self.pushSound(ev: text)
    }
    sound.onState = { [weak self] in self?.pushSound(ev: nil) }
    sensorEngine.push = { [weak self] type, json in self?.push(type, json) }
    engine.push = { [weak self] type, json in self?.push(type, json) }

    // センサー・心拍計（BLEHub）：ウェブの画面への知らせは、値を 16ms ずつまとめて渡す。画面を消している間は値を渡さない
    // （ウェブの画面の JS は2秒に1回しか動かず、その間の受け手はいない。画面を消して走るセンサーランは JavaScriptCore の側が受ける）
    let ble = BLEHub.shared
    ble.add(BLEClient(name: "web", batch: 0.016) { [weak self] json in
      DispatchQueue.main.async { self?.webView.evaluateJavaScript("window.__rfcBt && window.__rfcBt.recv(\(json))", completionHandler: nil) }
    })
    ble.presentPicker = { [weak self] picker in self?.present(picker) }
    if let c = selfcheck { ble.note = { c.write(["ev": "ble", "text": $0]) } }
    let nc = NotificationCenter.default
    nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in ble.setPaused("web", true) }
    nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in ble.setPaused("web", false) }

    #if DEBUG
    debugLaunch(d)
    #endif

    // 開くページ：開発用のアプリ（showLab）は、いつもテスト用のページ /lab/ で開く（2026-12-16 本人「開発段階なので、スマホのアプリでは基本的に /lab/ の走りに」。
    // /lab/ の中から / へ移っても、次に開いたときは /lab/ に戻る）。App Store に出すアプリは、前に開いていたページ。Debug では起動の引数 -page で決めてもよい
    let lastOrDefault = Self.showLab ? "/lab/" : (d.string(forKey: "lastPage") ?? "/")
    #if DEBUG
    let page = d.string(forKey: "page") ?? lastOrDefault
    #else
    let page = lastOrDefault
    #endif
    webView.load(URLRequest(url: URL(string: "\(AppScheme.name)://localhost\(page == "/lab/" && Self.showLab ? "/lab/" : "/")")!))
  }

  #if DEBUG
  // 確かめ用（シミュレータ）：-replay <ファイル>（書類のフォルダの中の名前でもよい）、-autostart <種類> -autoWhere <場所> -autoSim <倍>、-autostopSec <秒>
  private func debugLaunch(_ d: UserDefaults) {
    if let path = d.string(forKey: "replay") {
      let u = path.hasPrefix("/") ? URL(fileURLWithPath: path) : FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(path)
      if let text = try? String(contentsOf: u, encoding: .utf8) {
        let n = engine.loadReplay(text)
        selfcheck?.write(["ev": "replay", "file": u.lastPathComponent, "samples": n])
      } else {
        selfcheck?.write(["ev": "replay", "error": "読めません", "file": u.lastPathComponent])
      }
    }
    if let a = d.string(forKey: "autostart") {
      // 起動の引数で JSON を渡すと設定の値として読まれてしまうので、短い名前で受ける：run（ふつう）・lab（答えつきの記録）・labonly（付け方だけ）・test・practice・sensor（センサーラン）
      let kinds: [String: Any] = [
        "lab": ["kind": "drill", "drill": ["version": "lab", "extra": false]],
        "labonly": ["kind": "drill", "drill": ["version": "lab", "extra": false, "mount": "only"]],
        "test": ["kind": "test"],
        "practice": ["kind": "practice", "plan": ["n": 1, "base": NSNull()]],
      ]
      if a == "sensor" {
        // センサーラン（シミュレータには Bluetooth がないので、センサーなし。腰のスマホの値は -fakeMotion YES で作り物）
        let r = sensorEngine.start(["userAgent": "RunFormCoachApp-autostart", "storage": "{}"])
        selfcheck?.write(["ev": "autostart", "kind": a, "result": r])
        let n = d.integer(forKey: "autostopSec")
        if n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(n)) { [weak self] in self?.sensorEngine.stop() } }
        return
      }
      var o: [String: Any] = ["where": d.string(forKey: "autoWhere") ?? "treadmill", "userAgent": "RunFormCoachApp-autostart"]
      if let k = kinds[a] { o["kind"] = k }
      // -autoSensors YES：いっしょに記録するセンサー（/lab/ の答えつきの記録と同じ頼み。シミュレータには Bluetooth がないので、センサーなしの記録になる。
      // 区間の印が写るか・腰スマホの記録とつながるかを見る。模擬データ -autoSim のときは使わないので、-fakeMotion YES と組む）
      if d.bool(forKey: "autoSensors") { o["sensors"] = ["haptic": false, "heart": true, "storage": "{}", "level": "intermediate"] }
      let sim = d.double(forKey: "autoSim")
      if sim > 0 { o["sim"] = sim }
      let r = engine.start(o)
      selfcheck?.write(["ev": "autostart", "kind": a, "result": r])
      let n = d.integer(forKey: "autostopSec")
      if n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(n)) { [weak self] in self?.engine.stop() } }
    }
  }
  #endif

  // 音の様子（話している・待っている・メトロノーム）か、音の種類の切り替え（ev だけ）を、ウェブの画面へ。
  // 切り替えは声を鳴らす前に起きる（まだ話している印が立っていない）ので、様子は付けない（付けると、ウェブの画面が一瞬「話していない」とみなす）
  private func pushSound(ev: String?) {
    let st: [String: Any] = ev.map { ["ev": $0] } ?? engine.sound.state
    guard let d = try? JSONSerialization.data(withJSONObject: st), let json = String(data: d, encoding: .utf8) else { return }
    push("sound", json)
  }

  private func push(_ type: String, _ json: String) {
    let js = "window.__rfcNative && window.__rfcNative.on(\"\(type)\", \(json))"
    webView.evaluateJavaScript(js, completionHandler: nil)
    if type == "finished" || type == "sensorFinished" { selfcheck?.write(["ev": "push", "type": type, "payload": json]) }
  }

  // MARK: ウェブの画面からの頼み

  func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard let b = message.body as? [String: Any], let cmd = b["cmd"] as? String else { return replyHandler(nil, "bad message") }
    if cmd != "bt" { selfcheck?.write(["ev": "web", "cmd": cmd, "args": b.filter { !["cmd", "userAgent", "storage", "heightCm"].contains($0.key) }]) }
    switch cmd {
    case "start":
      replyHandler(engine.start(b), nil)
    case "stop":
      engine.stop()
      replyHandler(true, nil)
    case "sensorStart":
      // センサーラン：App Store に出すアプリにはない（Bluetooth を使わない。上の bt-shim と同じ）
      guard Self.showLab else { return replyHandler(nil, "no sensor run in this app") }
      replyHandler(sensorEngine.start(b), nil)
    case "sensorStop":
      sensorEngine.stop()
      replyHandler(true, nil)
    case "sensorBelt":
      sensorEngine.setBelt(b["kmh"] as? Double)
      replyHandler(true, nil)
    case "active":
      // 走っている走り（腰スマホか、センサーラン mode: 'sensor'）。ウェブの画面が開き直されたとき、走る画面に戻るため
      // 腰スマホといっしょに記録しているだけのセンサー（along）は、センサーランの画面に戻さない
      let sensorActive: [String: Any]? = sensorEngine.along ? nil : sensorEngine.activeInfo
      replyHandler(engine.activeInfo ?? sensorActive ?? NSNull(), nil)
    case "runs":
      let cur = [engine.activeInfo?["logId"], sensorEngine.activeInfo?["logId"]].compactMap { $0 as? String }
      replyHandler(RunFiles.list().map { ["logId": $0, "active": cur.contains($0)] }, nil)
    case "read":
      let id = b["logId"] as? String ?? ""
      let file = b["file"] as? String ?? ""
      replyHandler(RunFiles.read(id, file) ?? NSNull(), nil)
    case "bt":
      guard Self.showLab else { return replyHandler(nil, "no bluetooth in this app") }
      BLEHub.shared.handle("web", b)
      replyHandler(true, nil)
    case "say":
      // ウェブの画面の声（トレッドミル〔カメラ版〕・ホームの声の試し）。決まり（重ねない・1秒あける・3つまで待たせる）は Sound と同じ
      let sound = engine.sound
      if let n = b["seq"] as? Int { sound.webSeq = max(sound.webSeq, n) } // 番号は開いた時刻からなので、開き直しても増える
      if let text = b["text"] as? String, !text.isEmpty {
        let v = (b["voice"] as? String).flatMap { $0.range(of: "^[a-z]{1,12}$", options: .regularExpression) != nil ? $0 : nil }
        // id は音声ファイルの名前に使うので、文字を限る（phrases.ts の id の形）
        let id = (b["id"] as? String).flatMap { $0.range(of: "^[A-Za-z0-9_]{1,60}$", options: .regularExpression) != nil ? $0 : nil }
        sound.say(text, id: id, voice: v)
      }
      replyHandler(sound.state, nil)
    case "voiceStop":
      let sound = engine.sound
      if let n = b["seq"] as? Int { sound.webSeq = max(sound.webSeq, n) }
      sound.stopVoice()
      replyHandler(sound.state, nil)
    case "metronome":
      // トレッドミル（カメラ版）のピッチの知らせ。腰スマホ・センサーランは計算の側から直接鳴らす
      let sound = engine.sound
      if let n = b["seq"] as? Int { sound.webSeq = max(sound.webSeq, n) }
      if (b["on"] as? Bool) == true, let bpm = b["bpm"] as? Double, let bars = b["bars"] as? Double, bpm > 0, bars > 0 {
        sound.startMetronome(bpm: bpm, bars: bars)
      } else {
        sound.stopMetronome()
      }
      replyHandler(sound.state, nil)
    case "awake":
      // 画面が消えないようにする（navigator.wakeLock の代わり。カメラ版・センサーランの走る画面）
      UIApplication.shared.isIdleTimerDisabled = (b["on"] as? Bool) ?? false
      replyHandler(true, nil)
    case "imported":
      let id = b["logId"] as? String ?? ""
      if (sensorEngine.activeInfo?["logId"] as? String) != id { engine.imported(id) }
      replyHandler(true, nil)
      if let c = selfcheck { c.afterImport(id, webView: webView) }
    default:
      replyHandler(nil, "unknown cmd \(cmd)")
    }
  }

  // App Store に出すアプリでは、テスト用のページ /lab/ を開かない（テストの機能をふつうのアプリに出さない決まり）
  // 外のリンク（/theory/ の論文の doi.org・連絡先など）は、アプリの中で開かず Safari などで開く（アプリの画面がブラウザのようにならないように）
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let u = action.request.url else { return decisionHandler(.allow) }
    if u.scheme == AppScheme.name {
      if !Self.showLab, u.path.hasPrefix("/lab") { return decisionHandler(.cancel) }
      return decisionHandler(.allow)
    }
    if ["about", "blob", "data"].contains(u.scheme ?? "") { return decisionHandler(.allow) }
    if action.targetFrame?.isMainFrame != false { UIApplication.shared.open(u) }
    decisionHandler(.cancel)
  }

  // target="_blank"・window.open：同じく外で開く
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let u = action.request.url, u.scheme != AppScheme.name { UIApplication.shared.open(u) }
    return nil
  }

  // MARK: alert・confirm・prompt（アプリの中のウェブの画面は、受け手がないと何も出さずに閉じたことになる）

  private var presenter: UIViewController? {
    let win = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    var vc = win?.rootViewController
    while let p = vc?.presentedViewController { vc = p }
    return vc
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    guard let vc = presenter else { return completionHandler() }
    let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
    vc.present(a, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    guard let vc = presenter else { return completionHandler(false) }
    let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(false) })
    a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
    vc.present(a, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    guard let vc = presenter else { return completionHandler(nil) }
    let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
    a.addTextField { $0.text = defaultText }
    a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(nil) })
    a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text ?? "") })
    vc.present(a, animated: true)
  }

  // MARK: カメラと動きのセンサーの許可（自分のページ rfcapp://localhost だけ。iPhone の許可の画面は、それとは別に初めの1回出る）

  private static func ours(_ o: WKSecurityOrigin) -> Bool { o.protocol == AppScheme.name && o.host == "localhost" }

  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    // カメラだけ（声は録らない。detector.ts の openCamera は audio: false）。
    // App Store に出すアプリ（腰スマホだけ）はカメラも使わない（カメラの許可の文を Info.plist から消すので。release-plist.sh）
    decisionHandler(Self.showLab && Self.ours(origin) && type == .camera ? .grant : .deny)
  }

  func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    // カメラ版の iPhone の傾き（camera/gravity.ts）
    decisionHandler(Self.ours(origin) ? .grant : .deny)
  }

  // navigator.wakeLock の差し替え（ウェブのコード core/wake.ts・camera/screens/Live.tsx をそのまま使うため）。
  // アプリの中のウェブの画面にも navigator.wakeLock はあるが、効くかを確かめていないので、確かな isIdleTimerDisabled（アプリの側）に置き換える
  static let wakeLockShim = """
  (function () {
    if (!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rfc)) return;
    var held = 0;
    var send = function (on) { try { window.webkit.messageHandlers.rfc.postMessage({ cmd: 'awake', on: on }); } catch (e) {} };
    var request = function (type) {
      held++; send(true);
      var s = { type: type || 'screen', released: false, onrelease: null,
        addEventListener: function () {}, removeEventListener: function () {},
        release: function () { if (!s.released) { s.released = true; held = Math.max(0, held - 1); if (!held) send(false); } return Promise.resolve(); } };
      return Promise.resolve(s);
    };
    try { Object.defineProperty(navigator, 'wakeLock', { value: { request: request, __rfcApp: true }, configurable: true }); } catch (e) {}
  })();
  """

  // 選ぶ画面（BLEPicker）を出す。前の選ぶ画面が閉じている途中なら、閉じ終わってから
  private func present(_ picker: BLEPicker, tries: Int = 0) {
    guard let vc = presenter else { return picker.close() }
    if vc.isBeingDismissed || vc.presentingViewController?.isBeingDismissed == true || vc is UINavigationController && (vc as! UINavigationController).topViewController is BLEPicker {
      if tries < 10 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.present(picker, tries: tries + 1) } }
      return
    }
    let nav = UINavigationController(rootViewController: picker)
    nav.modalPresentationStyle = .pageSheet
    vc.present(nav, animated: true)
  }

  // ページを開き直した：前のページがつないでいたセンサーを手放す（ブラウザでページを開き直すと切れるのと同じ。
  // 新しいページの ble.ts が覚えている機器につなぎ直す。画面を消して走っているセンサーランがつないでいるものは切らない）
  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    BLEHub.shared.release("web")
  }

  // 開いたページを覚える（次に開いたとき同じページで開く）
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard let p = webView.url?.path else { return }
    UserDefaults.standard.set(p.hasPrefix("/lab") ? "/lab/" : "/", forKey: "lastPage")
    selfcheck?.pageLoaded(webView)
  }

  // ウェブの画面の中身が止められた（メモリ・後ろで）：開き直す。走りはアプリの側で続いていて、開き直した画面がつなぎ直す
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    engine.note("web:terminated")
    webView.reload()
  }
}

// rfcapp://localhost/… を、アプリに入れたウェブの束から返す。/api/… は公開先へ中継する
final class AppScheme: NSObject, WKURLSchemeHandler {
  static let name = "rfcapp"
  private let webRoot: URL
  private let apiOrigin: String
  private var stopped = Set<ObjectIdentifier>()
  var blockApi = false // シミュレータ：/api/… を通さない（WebHost の init）
  var checkFiles = false // 確かめ用：/__check/<名前> で書類のフォルダのファイルを返す（-selfcheck のときだけ）

  init(webRoot: URL, apiOrigin: String) {
    self.webRoot = webRoot.standardizedFileURL
    self.apiOrigin = apiOrigin
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return fail(task, 400) }
    if url.path.hasPrefix("/api/") { return blockApi ? fail(task, 503) : proxy(task, url) }
    if checkFiles, url.path.hasPrefix("/__check/") { return checkFile(task, url) }
    var rel = url.path
    if rel.hasSuffix("/") { rel += "index.html" }
    var file = webRoot.appendingPathComponent(String(rel.drop(while: { $0 == "/" }))).standardizedFileURL
    guard file.path.hasPrefix(webRoot.path) else { return fail(task, 403) }
    var isDir: ObjCBool = false
    if FileManager.default.fileExists(atPath: file.path, isDirectory: &isDir), isDir.boolValue { file.appendPathComponent("index.html") }
    guard let data = try? Data(contentsOf: file) else { return fail(task, 404) }
    let res = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
      "Content-Type": Self.mime(file.pathExtension), "Content-Length": String(data.count), "Cache-Control": "no-cache",
    ])!
    task.didReceive(res)
    task.didReceive(data)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    stopped.insert(ObjectIdentifier(task))
  }

  // 確かめ用：書類のフォルダのファイル（名前だけ。フォルダの外は読まない）
  private func checkFile(_ task: WKURLSchemeTask, _ url: URL) {
    let name = url.lastPathComponent
    guard name.range(of: "^[A-Za-z0-9._-]{1,80}$", options: .regularExpression) != nil else { return fail(task, 403) }
    let f = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(name)
    guard let data = try? Data(contentsOf: f) else { return fail(task, 404) }
    let res = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": Self.mime(f.pathExtension), "Content-Length": String(data.count)])!
    task.didReceive(res)
    task.didReceive(data)
    task.didFinish()
  }

  private func fail(_ task: WKURLSchemeTask, _ code: Int) {
    let res = HTTPURLResponse(url: task.request.url ?? URL(string: "\(Self.name)://localhost/")!, statusCode: code, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
    task.didReceive(res)
    task.didReceive(Data("\(code)".utf8))
    task.didFinish()
  }

  // 公開先へ中継する（ウェブの画面からは同じ場所への頼みに見えるので、送り先の CORS の設定は要らない）
  private func proxy(_ task: WKURLSchemeTask, _ url: URL) {
    var comps = URLComponents(string: apiOrigin)!
    comps.path = url.path
    comps.query = url.query
    var req = URLRequest(url: comps.url!)
    req.httpMethod = task.request.httpMethod ?? "GET"
    for (k, v) in task.request.allHTTPHeaderFields ?? [:] where !["host", "origin", "referer", "content-length"].contains(k.lowercased()) {
      req.setValue(v, forHTTPHeaderField: k)
    }
    req.httpBody = task.request.httpBody ?? task.request.httpBodyStream.map(Self.readAll)
    let id = ObjectIdentifier(task)
    URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
      DispatchQueue.main.async {
        guard let self, !self.stopped.contains(id) else { return }
        if let error {
          task.didFailWithError(error)
          return
        }
        let http = response as? HTTPURLResponse
        var headers: [String: String] = [:]
        if let ct = http?.value(forHTTPHeaderField: "Content-Type") { headers["Content-Type"] = ct }
        let res = HTTPURLResponse(url: url, statusCode: http?.statusCode ?? 502, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(res)
        task.didReceive(data ?? Data())
        task.didFinish()
      }
    }.resume()
  }

  private static func readAll(_ s: InputStream) -> Data {
    var d = Data()
    s.open()
    defer { s.close() }
    var buf = [UInt8](repeating: 0, count: 64 * 1024)
    while s.hasBytesAvailable {
      let n = s.read(&buf, maxLength: buf.count)
      if n <= 0 { break }
      d.append(buf, count: n)
    }
    return d
  }

  static func mime(_ ext: String) -> String {
    switch ext.lowercased() {
    case "html": return "text/html; charset=utf-8"
    case "js", "mjs": return "text/javascript; charset=utf-8"
    case "css": return "text/css; charset=utf-8"
    case "json": return "application/json"
    case "svg": return "image/svg+xml"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "webp": return "image/webp"
    case "m4a": return "audio/mp4"
    case "mp4": return "video/mp4"
    case "wasm": return "application/wasm"
    case "woff2": return "font/woff2"
    case "ttf": return "font/ttf" // 出すアプリの字の形（fonts/。release-web.sh）
    default: return "application/octet-stream"
    }
  }
}

// 確かめ用（起動の引数 -selfcheck YES。シミュレータで使う）：鳴らした声・音、ウェブの画面とのやりとり、
// ウェブの入れ物に入った記録（Mac へ送るのと同じ中身）を、書類のフォルダに書く（app-check.jsonl・check-<記録の id>.json）
final class SelfCheck {
  private let url: URL
  private let q = DispatchQueue(label: "rfc.selfcheck")
  private var proxyChecked = false
  private let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

  init() {
    url = docs.appendingPathComponent("app-check.jsonl")
    FileManager.default.createFile(atPath: url.path, contents: nil)
  }

  func write(_ e: [String: Any]) {
    var e = e
    e["up"] = round3(ProcessInfo.processInfo.systemUptime)
    q.async { [url] in
      guard JSONSerialization.isValidJSONObject(e), let d = try? JSONSerialization.data(withJSONObject: e, options: [.sortedKeys]),
            let fh = try? FileHandle(forWritingTo: url) else { return }
      fh.seekToEndOfFile()
      fh.write(d)
      fh.write(Data([0x0A]))
      try? fh.close()
    }
  }

  // 記録がウェブの入れ物に入ったあと：Mac へ送るのと同じ中身をもらって書く
  func afterImport(_ id: String, webView: WKWebView) {
    webView.callAsyncJavaScript("return await window.__rfcNative.logText(id)", arguments: ["id": id], in: nil, in: .page) { [weak self] r in
      guard let self else { return }
      switch r {
      case let .success(v):
        if let text = v as? String {
          try? Data(text.utf8).write(to: self.docs.appendingPathComponent("check-\(id).json"))
          self.write(["ev": "logText", "logId": id, "bytes": text.utf8.count])
        } else {
          self.write(["ev": "logText", "logId": id, "error": "null"])
        }
      case let .failure(e):
        self.write(["ev": "logText", "logId": id, "error": e.localizedDescription])
      }
    }
  }

  // -checkProxy YES：記録を送る口（/api/upload）への中継を、何も書き込まない頼みで確かめる。
  // テスト期間の鍵で、中身が空の頼みを送る。中身が届けば 400 bad type、届かなければ 400 bad body
  func pageLoaded(_ webView: WKWebView) {
    let d = UserDefaults.standard
    // -probe YES：アプリの中のウェブの画面で、カメラなどの口があるか（本物のカメラは開かない）
    if d.bool(forKey: "probe") {
      let js = """
      const c = document.createElement('canvas');
      return JSON.stringify({ path: location.pathname, secure: window.isSecureContext, gum: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
        wakeLock: !!navigator.wakeLock, wakeShim: !!(navigator.wakeLock && navigator.wakeLock.__rfcApp), dme: typeof DeviceMotionEvent,
        dmePerm: typeof (window.DeviceMotionEvent && DeviceMotionEvent.requestPermission), bt: !!navigator.bluetooth, btShim: !!(navigator.bluetooth && navigator.bluetooth.__rfcApp),
        wasm: typeof WebAssembly, share: typeof navigator.share, canShareFile: !!(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] })), webgl2: !!c.getContext('webgl2'), rvfc: 'requestVideoFrameCallback' in HTMLVideoElement.prototype, app: window.__rfcApp || null })
      """
      webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] r in
        switch r {
        case let .success(v): self?.write(["ev": "probe", "result": "\(v)"])
        case let .failure(e): self?.write(["ev": "probe", "error": e.localizedDescription])
        }
      }
    }
    // -panelCheck YES：confirm() がネイティブの確かめの画面で出るか（画面を撮って見る）
    if d.bool(forKey: "panelCheck") {
      webView.evaluateJavaScript("setTimeout(function(){ window.__panel = confirm('確かめ：この画面が出れば confirm が動いています') }, 500)", completionHandler: nil)
    }
    // -fileCheck YES：/lab/ の「Mac から前の記録を取り込む」のファイルの入れ口（1つ目の input[type=file]）を押して、iPhone の選ぶ画面が出るか（画面を撮って見る）
    if d.bool(forKey: "fileCheck"), webView.url?.path.hasPrefix("/lab") == true {
      webView.evaluateJavaScript("setTimeout(function(){ var i = document.querySelector('input[type=file]:not([accept])'); if (i) i.click() }, 800)", completionHandler: nil)
    }
    // -sayCheck YES：ウェブの画面からの声の頼み（src/core/nativeSound.ts と同じ形の say を2つ続けて）が、ネイティブの Sound で鳴り、
    // 音の知らせ（'sound'：話している・待っている・audio:duck など）がウェブの画面に届くか。届いた知らせを12秒後に書く
    if d.bool(forKey: "sayCheck") {
      let js = """
      await new Promise((r) => setTimeout(r, 1500)); // アプリの束（__rfcNative を作る）が読み込まれるのを待つ
      window.__soundLog = [];
      const h = window.__rfcNative; const o = h.on;
      h.on = (t, p) => { if (t === 'sound') window.__soundLog.push(p); return o(t, p) };
      const rfc = window.webkit.messageHandlers.rfc;
      const r1 = await rfc.postMessage({ cmd: 'say', text: '始めます。いつもどおり走ってください。', id: 'start', voice: 'female', seq: 1 });
      const r2 = await rfc.postMessage({ cmd: 'say', text: 'ファイルのない言葉です。', id: null, voice: 'female', seq: 2 });
      return JSON.stringify([r1, r2]);
      """
      webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] r in
        switch r {
        case let .success(v): self?.write(["ev": "sayCheck", "replies": "\(v)"])
        case let .failure(e): self?.write(["ev": "sayCheck", "error": e.localizedDescription])
        }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 14) { [weak self, weak webView] in
        webView?.evaluateJavaScript("JSON.stringify(window.__soundLog)") { v, _ in self?.write(["ev": "sayCheck:sound", "pushes": "\(v ?? "")"]) }
      }
    }
    // -btCheck YES：navigator.bluetooth の代わりが、ネイティブ（BLEHub）まで届いて返事が戻るか（シミュレータには Bluetooth がないので、断られ方を見る）
    if d.bool(forKey: "btCheck") {
      let js = """
      const r = { shim: !!(navigator.bluetooth && navigator.bluetooth.__rfcApp) };
      try { r.devices = (await navigator.bluetooth.getDevices()).length } catch (e) { r.devErr = e.name + ': ' + e.message }
      try { await navigator.bluetooth.requestDevice({ filters: [{ services: ['0000ffe0-0000-1000-8000-00805f9b34fb'] }] }); r.req = 'ok' } catch (e) { r.reqErr = e.name + ': ' + e.message }
      return JSON.stringify(r)
      """
      webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] r in
        switch r {
        case let .success(v): self?.write(["ev": "btCheck", "result": "\(v)"])
        case let .failure(e): self?.write(["ev": "btCheck", "error": e.localizedDescription])
        }
      }
    }
    // -slowCheck <書類のフォルダの動画> / -videoCheck <動画>：/lab/ の「スロー動画」「動画で試す」の入れ口（1つ目・2つ目の動画の入れ口）に、その動画を入れる。
    // 骨格の推定（mediapipe とモデル）がアプリの中で動くかを、カメラなしで確かめる。結果は画面の文字を秒ごとに書く
    for (key, nth) in [("slowCheck", 0), ("videoCheck", 1)] {
      guard let name = d.string(forKey: key), webView.url?.path.hasPrefix("/lab") == true else { continue }
      let js = """
      const b = await (await fetch('/__check/' + name)).blob();
      const f = new File([b], name, { type: 'video/mp4' });
      const input = document.querySelectorAll('input[type=file][accept^="video"]')[nth];
      if (!input) return 'no input';
      const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'set ' + b.size;
      """
      webView.callAsyncJavaScript(js, arguments: ["name": name, "nth": nth], in: nil, in: .page) { [weak self] r in
        switch r {
        case let .success(v): self?.write(["ev": key, "result": "\(v)"])
        case let .failure(e): self?.write(["ev": key, "error": e.localizedDescription])
        }
      }
      let secs = d.integer(forKey: "checkSec") > 0 ? d.integer(forKey: "checkSec") : 60
      for k in stride(from: 5, through: secs, by: 5) {
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(k)) { [weak self, weak webView] in
          webView?.evaluateJavaScript("document.body.innerText.slice(0, 600)") { v, _ in self?.write(["ev": "\(key):text", "sec": k, "text": "\(v ?? "")"]) }
        }
      }
    }
    guard UserDefaults.standard.bool(forKey: "checkProxy"), !proxyChecked else { return }
    proxyChecked = true
    let js = "const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'application/json', 'x-upload-key': 'run' }, body: '{}' }); return r.status + ' ' + (await r.text())"
    webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] r in
      switch r {
      case let .success(v): self?.write(["ev": "proxy", "result": "\(v)"])
      case let .failure(e): self?.write(["ev": "proxy", "error": e.localizedDescription])
      }
    }
  }
}
