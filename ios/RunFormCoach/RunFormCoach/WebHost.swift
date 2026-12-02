// アプリの画面：今のウェブのアプリ（npm run build の束から、カメラ版の重いものを除いたもの。web/）を、アプリの中のウェブの画面で開く。
//   ・読み込みは rfcapp://localhost/…（AppScheme）。電波のない外でも開ける。localStorage・IndexedDB はこの場所ごとに残る
//   ・/api/… だけは公開先（Info.plist の RFCApiOrigin）へ中継する（記録を送るための書き込み用 URL をもらう。src/core/upload/send.ts）
//   ・ウェブの画面からの頼み（window.webkit.messageHandlers.rfc。src/modes/phone/native/bridge.ts）：
//       start・stop・active（走っている走り）・runs・read・imported（走りの記録のファイル）
//   ・ウェブの画面への知らせ：window.__rfcNative.on('hud' | 'finished', 中身)
import SwiftUI
import UIKit
import WebKit

final class WebHost: NSObject, ObservableObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
  let webView: WKWebView
  let engine: RunEngine
  private let scheme: AppScheme
  private let selfcheck: SelfCheck?

  static let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)

  override init() {
    let d = UserDefaults.standard
    selfcheck = d.bool(forKey: "selfcheck") ? SelfCheck() : nil
    let origin = (Bundle.main.object(forInfoDictionaryKey: "RFCApiOrigin") as? String) ?? "https://run-form-coach.vercel.app"
    scheme = AppScheme(webRoot: Self.webRoot, apiOrigin: origin)
    engine = RunEngine(webRoot: Self.webRoot)
    let cfg = WKWebViewConfiguration()
    cfg.setURLSchemeHandler(scheme, forURLScheme: AppScheme.name)
    cfg.applicationNameForUserAgent = "RunFormCoachApp/\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0")"
    cfg.allowsInlineMediaPlayback = true
    cfg.websiteDataStore = .default()
    webView = WKWebView(frame: .zero, configuration: cfg)
    super.init()
    cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "rfc")
    webView.navigationDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = UIColor(red: 10 / 255, green: 12 / 255, blue: 14 / 255, alpha: 1)
    webView.scrollView.backgroundColor = webView.backgroundColor
    if #available(iOS 16.4, *) { webView.isInspectable = true }
    engine.check = selfcheck.map { c in { e in c.write(e) } }
    engine.push = { [weak self] type, json in self?.push(type, json) }

    // 確かめ用（シミュレータ）：-replay <ファイル>（書類のフォルダの中の名前でもよい）、-autostart <種類> -autoWhere <場所> -autoSim <倍>、-autostopSec <秒>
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
      // 起動の引数で JSON を渡すと設定の値として読まれてしまうので、短い名前で受ける：run（ふつう）・lab（答えつきの記録）・labonly（付け方だけ）・test・practice
      let kinds: [String: Any] = [
        "lab": ["kind": "drill", "drill": ["version": "lab", "extra": false]],
        "labonly": ["kind": "drill", "drill": ["version": "lab", "extra": false, "mount": "only"]],
        "test": ["kind": "test"],
        "practice": ["kind": "practice", "plan": ["n": 1, "base": NSNull()]],
      ]
      var o: [String: Any] = ["where": d.string(forKey: "autoWhere") ?? "treadmill", "userAgent": "RunFormCoachApp-autostart"]
      if let k = kinds[a] { o["kind"] = k }
      let sim = d.double(forKey: "autoSim")
      if sim > 0 { o["sim"] = sim }
      let r = engine.start(o)
      selfcheck?.write(["ev": "autostart", "kind": a, "result": r])
      let n = d.integer(forKey: "autostopSec")
      if n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(n)) { [weak self] in self?.engine.stop() } }
    }

    // 開くページ：前に開いていたページ（ふつうのアプリ / か、テスト用のページ /lab/）。起動の引数 -page で決めてもよい
    let page = d.string(forKey: "page") ?? d.string(forKey: "lastPage") ?? "/"
    webView.load(URLRequest(url: URL(string: "\(AppScheme.name)://localhost\(page == "/lab/" ? "/lab/" : "/")")!))
  }

  private func push(_ type: String, _ json: String) {
    let js = "window.__rfcNative && window.__rfcNative.on(\"\(type)\", \(json))"
    webView.evaluateJavaScript(js, completionHandler: nil)
    if type == "finished" { selfcheck?.write(["ev": "push", "type": type, "payload": json]) }
  }

  // MARK: ウェブの画面からの頼み

  func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard let b = message.body as? [String: Any], let cmd = b["cmd"] as? String else { return replyHandler(nil, "bad message") }
    selfcheck?.write(["ev": "web", "cmd": cmd, "args": b.filter { $0.key != "cmd" && $0.key != "userAgent" }])
    switch cmd {
    case "start":
      replyHandler(engine.start(b), nil)
    case "stop":
      engine.stop()
      replyHandler(true, nil)
    case "active":
      replyHandler(engine.activeInfo ?? NSNull(), nil)
    case "runs":
      replyHandler(engine.runs(), nil)
    case "read":
      let id = b["logId"] as? String ?? ""
      let file = b["file"] as? String ?? ""
      replyHandler(RunFiles.read(id, file) ?? NSNull(), nil)
    case "imported":
      let id = b["logId"] as? String ?? ""
      engine.imported(id)
      replyHandler(true, nil)
      if let c = selfcheck { c.afterImport(id, webView: webView) }
    default:
      replyHandler(nil, "unknown cmd \(cmd)")
    }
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

  init(webRoot: URL, apiOrigin: String) {
    self.webRoot = webRoot.standardizedFileURL
    self.apiOrigin = apiOrigin
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return fail(task, 400) }
    if url.path.hasPrefix("/api/") { return proxy(task, url) }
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
