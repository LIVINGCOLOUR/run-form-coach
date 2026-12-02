// 走りの記録を、アプリの中のファイルに残す（Application Support/native-runs/<記録の id>/。腰スマホ RunEngine とセンサーラン SensorEngine）。
//   meta.json：記録の頭（60秒ごとに書き直す。走り終わりに recording が false になる）
//   chunk-<n>.json：60秒ごとのかたまり（src/core/logChunks.ts の LogChunk）
//   session.json：結果（腰スマホの走り終わったときだけ。短すぎた走りは null。センサーランにはない）
// ウェブの画面（src/modes/phone/native/bridge.ts）が読み、ウェブの入れ物（IndexedDB）に入れて Mac へ送ったら消す。
// アプリが落ちても、書いたところまでは残り、次に開いたときにウェブの画面が入れる
import Foundation

enum RunFiles {
  static let root: URL = {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let u = base.appendingPathComponent("native-runs", isDirectory: true)
    try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
    return u
  }()

  // 記録の id は phone-log-<数字>（腰スマホ）と sensor-log-<数字>（センサーラン）だけを受け付ける（ウェブの画面から来た名前でほかの場所を読まないように）
  static func safe(_ id: String) -> Bool {
    id.range(of: "^(phone|sensor)-log-[0-9]{1,20}$", options: .regularExpression) != nil
  }

  static func safeFile(_ name: String) -> Bool {
    name.range(of: "^(meta|session|chunk-[0-9]{1,7})$", options: .regularExpression) != nil
  }

  static func dir(_ id: String) -> URL { root.appendingPathComponent(id, isDirectory: true) }

  static func write(_ id: String, _ name: String, _ text: String) throws {
    let d = dir(id)
    try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
    try Data(text.utf8).write(to: d.appendingPathComponent("\(name).json"), options: .atomic)
  }

  static func read(_ id: String, _ name: String) -> String? {
    guard safe(id), safeFile(name) else { return nil }
    return try? String(contentsOf: dir(id).appendingPathComponent("\(name).json"), encoding: .utf8)
  }

  static func list() -> [String] {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
    return names.filter(safe).sorted()
  }

  static func remove(_ id: String) {
    guard safe(id) else { return }
    try? FileManager.default.removeItem(at: dir(id))
  }
}
