// 試しのアプリの画面。上がウェブの画面（WKWebView）、下がネイティブの状態と記録の取り出し
import SwiftUI
import WebKit

@main
struct SpikeApp: App {
  @StateObject private var probe = Probe()
  var body: some Scene {
    WindowGroup { ContentView().environmentObject(probe) }
  }
}

struct WebBox: UIViewRepresentable {
  let web: WKWebView
  func makeUIView(context: Context) -> WKWebView { web }
  func updateUIView(_ v: WKWebView, context: Context) {}
}

struct ContentView: View {
  @EnvironmentObject var probe: Probe
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        Text("画面を消しても動くかの試し").font(.title3).bold()
        WebBox(web: probe.webView)
          .frame(height: 170)
          .clipShape(RoundedRectangle(cornerRadius: 10))
        Toggle("位置情報で起こしておく", isOn: $probe.useLocation).disabled(probe.running)
        HStack {
          Button("はじめる（ネイティブから）") { probe.start() }
            .buttonStyle(.bordered).disabled(probe.running)
          Button("終える") { probe.stop() }
            .buttonStyle(.borderedProminent).tint(.red).disabled(!probe.running)
        }
        Text(probe.line).font(.system(.footnote, design: .monospaced))
        if !probe.summary.isEmpty {
          Text(probe.summary).font(.system(.footnote, design: .monospaced))
        }
        if let u = probe.logURL, !probe.running {
          ShareLink(item: u) { Label("記録を送る（AirDrop など）", systemImage: "square.and.arrow.up") }
          Text(u.lastPathComponent).font(.caption).foregroundStyle(.secondary)
        }
      }
      .padding()
    }
  }
}
