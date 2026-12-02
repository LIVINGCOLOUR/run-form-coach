// 走りの記録に入れる時計：アプリを開いてからの秒（ウェブの performance.now() がページを開いてからの時間なのと同じ考え）。
// 端末の起動からの秒（systemUptime・Core Motion の timestamp）をそのまま記録に入れない。記録のふつうの時刻（epochMs）と並べると、
// 端末を起動した時刻が分かってしまい、Apple の決まり（PrivacyInfo.xcprivacy の 35F9.1）では端末の外に出せないため。
// アプリの中の出来事どうしの間の時間（ここからの秒）は出してよい
import Foundation

enum AppClock {
  // アプリを開いたときの、端末の起動からの秒
  static let base: TimeInterval = ProcessInfo.processInfo.systemUptime

  // いまの、アプリを開いてからの秒
  static var now: TimeInterval { ProcessInfo.processInfo.systemUptime - base }

  // 端末の起動からの秒（Core Motion の timestamp など）を、アプリを開いてからの秒に直す
  static func since(_ uptime: TimeInterval) -> TimeInterval { uptime - base }
}
