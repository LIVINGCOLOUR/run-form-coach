// ランフォームコーチの iPhone アプリ（腰スマホ・トレッドミル・センサーラン）。作り方と確かめ方は docs/ios-app.md
//   画面：今のウェブのアプリをアプリの中で開く（WebHost）
//   計算：腰スマホの PhoneRun を JavaScriptCore で動かす（RunEngine）
//   声・メトロノーム：ネイティブの音（Sound）
//   画面を消しても：バックグラウンドの位置情報と音で、アプリを起こしておく（試しのアプリ ios/BackgroundSpike で確かめたやり方）
import SwiftUI
import WebKit

@main
struct RunFormCoachApp: App {
  @StateObject private var host = WebHost()

  init() {
    _ = AppClock.base // 記録の時計の 0 を、アプリを開いたときにする（AppClock.swift）
  }

  var body: some Scene {
    WindowGroup {
      WebView(webView: host.webView)
        .background(Color(red: 10 / 255, green: 12 / 255, blue: 14 / 255).ignoresSafeArea())
    }
  }
}

struct WebView: UIViewRepresentable {
  let webView: WKWebView
  func makeUIView(context: Context) -> WKWebView { webView }
  func updateUIView(_ uiView: WKWebView, context: Context) {}
}
