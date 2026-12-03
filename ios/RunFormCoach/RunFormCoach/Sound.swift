// 声とメトロノームを、ネイティブの音で鳴らす（画面を消しても鳴る。ウェブの画面の Web Audio は後ろに回ると鳴らなかった＝docs/ios-spike.md）。
// アプリの中では、3つの入り口（腰スマホ・センサーラン・トレッドミル〔カメラ版〕）とホームの声の試しの、どの音もここで鳴らす。
// ウェブの画面（WKWebView）では音を鳴らさない（src/core/voice.ts・metronome.ts がアプリの中ではここへ頼む）。
//
// 声：計算（JavaScriptCore の native/core.ts）か、ウェブの画面（cmd 'say'）が、言葉と音声ファイルの id（src/core/phrases.ts の phraseId）を渡す。
//   ファイルはアプリに入れたウェブの束の voices/<声>/<id>.m4a（public/voices と同じもの）。ファイルがない言葉は端末の読み上げで言う。
//   決まりは src/core/voice.ts と同じ：重ねない・言い終えて1秒あける・話している間に来た言葉は3つまで順に待たせる・同じ言葉は重ねない
// メトロノーム：src/core/metronome.ts と同じ音（数は src/core/params.ts の METRONOME を計算の側から受け取る）。
//   1拍目（4拍に1回）を高い音に。声を話している・待っている間（言い終えて1秒まで）は止め、数え残しは声が終わってから続ける
//
// 音の種類（AVAudioSession）は playback（消音スイッチがオンでも鳴る）。ほかのアプリの音（Brave の YouTube・音楽）は止めない：
//   ・ふだん（メトロノームも）：mixWithOthers（混ぜるだけ。ほかのアプリの音量はそのまま）
//   ・声を言っている間だけ：mixWithOthers ＋ duckOthers（ほかのアプリの音を下げる）。待たせた声が続くときは、間で戻さない
//   ・声が終わって1秒あけたら（Sound.gap。待たせた声がないとき）：止める（notifyOthersOnDeactivation）→ mixWithOthers に戻す → また動かす。
//     下げる（duck）は「動かしたときに始まり、止めるまで続く」（AVFAudio の AVAudioSessionTypes.h の DuckOthers の説明）ので、戻すには一度止める。
//     下げる側にするときも、一度止めてから動かし直す（動いている途中で種類だけ変えて下がるかは確かめていないため）
//   ・メトロノームは、声の間は止めてあるので、戻してから鳴らし直す（watchTick）
//   ・切り替えにしくじっても走りは止めない（声はそのまま鳴らす）。走りの記録の events に audio:duck・audio:unduck・…:error を残す（onEvent）
// 罠：アプリの中のウェブの画面が音を鳴らすと、ウェブの画面の側の音の種類（navigator.audioSession の 'playback' は、混ぜない playback）で
//   ほかのアプリの音を止める（WebKit は WKWebView の音を別の入れ物で鳴らし、アプリのこの設定は効かない）。だからウェブの画面では鳴らさない
import AVFoundation
import Foundation

struct MetronomeParams {
  var gain = 0.9
  var hz = 1600.0
  var hzBeat = 1100.0
  var clickSec = 0.05
  var startDelay = 0.1

  init() {}
  init(_ d: [String: Any]) {
    gain = d["gain"] as? Double ?? gain
    hz = d["hz"] as? Double ?? hz
    hzBeat = d["hzBeat"] as? Double ?? hzBeat
    clickSec = d["clickSec"] as? Double ?? clickSec
    startDelay = d["startDelay"] as? Double ?? startDelay
  }
}

// 鳴らした記録（確かめ用。-selfcheck のときだけファイルに書く）
typealias SoundNote = ([String: Any]) -> Void

final class Sound: NSObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
  static let gap = 1.0 // 言い終えてから次の声までの秒（core/voice.ts の GAP_MS）。ほかのアプリの音を戻すのも、ここまで待ってから
  static let maxQueue = 3
  static let synthMaxSec = 30.0 // 端末の読み上げが終わりを知らせてこないときに、話している扱いをやめるまでの秒

  var voice = "female"
  var note: SoundNote?
  // 走りの記録の events に残す（audio:duck など。WebHost がいま走っている走りへ渡す）
  var onEvent: ((String) -> Void)?
  // 話している・待っている・メトロノームの様子が変わった（WebHost がウェブの画面へ知らせる。src/core/nativeSound.ts）
  var onState: (() -> Void)?
  // ウェブの画面からの頼みの番号（最後に受けたもの）。知らせに入れて、古い知らせで上書きしないようにする
  var webSeq = 0
  var metronomeParams = MetronomeParams()
  private let webRoot: URL
  private var player: AVAudioPlayer?
  private let synth = AVSpeechSynthesizer()
  private var utterance: AVSpeechUtterance? // いま読み上げている言葉（読み上げの終わりの知らせを、これと比べる）
  private var synthSince: TimeInterval? // 読み上げを始めた時刻（終わりの知らせが来るまで話している扱い）
  private var queue: [(text: String, id: String?, voice: String?)] = []
  private var busyUntil: TimeInterval = 0
  private var endWork: DispatchWorkItem?

  // 音の種類の様子：off（動かしていない）・mix（混ぜる）・duck（ほかのアプリの音を下げる）
  private enum Mode: String { case off, mix, duck }
  private var mode: Mode = .off

  // メトロノーム
  private var click: AVAudioPlayer?
  private var clickPausedByVoice = false
  private var clickResumeAt: TimeInterval = 0
  private var watch: Timer?
  private(set) var bpm: Double = 0

  init(webRoot: URL) {
    self.webRoot = webRoot
    super.init()
    synth.delegate = self
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  // 声を話している間か（言い終えて1秒まで。読み上げは終わりの知らせが来るまで）
  var busy: Bool {
    if let s = synthSince, now - s < Self.synthMaxSec { return true }
    return now < busyUntil
  }
  // 話している・待たせている言葉がある（core/voice.ts の voicePending と同じ。センサーランの立ち方は、言い終えてから測る）
  var pending: Bool { busy || !queue.isEmpty }

  // ウェブの画面へ渡す様子（src/core/nativeSound.ts の SoundState）
  var state: [String: Any] {
    ["ack": webSeq, "busy": busy, "pending": pending, "metronome": metronomePlaying, "bpm": bpm]
  }

  // 走りを始めるとき・電話などで止められたあと：音の種類を動かす（声の途中なら下げる側のまま）。しくじったら、その文を返す
  func activate() -> String? {
    setSession(mode == .duck ? .duck : .mix)
  }

  // 音の種類を切り替える。動いていれば一度止めてから（下げる・戻すは、動かしたとき・止めたときに効くため）
  @discardableResult
  private func setSession(_ target: Mode) -> String? {
    let s = AVAudioSession.sharedInstance()
    let other = s.isOtherAudioPlaying
    var errs: [String] = []
    if mode != .off {
      do {
        // 下げていたのを戻すときは、ほかのアプリに「もう鳴らしてよい」と知らせる
        try s.setActive(false, options: mode == .duck ? [.notifyOthersOnDeactivation] : [])
      } catch {
        errs.append("deactivate \(error.localizedDescription)")
      }
    }
    do {
      try s.setCategory(.playback, mode: .default, options: target == .duck ? [.mixWithOthers, .duckOthers] : [.mixWithOthers])
      try s.setActive(true)
      mode = target
    } catch {
      errs.append("activate \(error.localizedDescription)")
      mode = .off
    }
    let err = errs.isEmpty ? nil : errs.joined(separator: "; ")
    // 記録には、切り替える前にほかのアプリの音が鳴っていたか（other）を入れる。声の前後で 1→0 になっていたら、ほかのアプリが止まった見込み
    let label = target == .duck ? "audio:duck" : "audio:mix"
    onEvent?(err.map { "\(label):error \($0)" } ?? "\(label) other:\(other ? 1 : 0)")
    note?(["ev": "audioSession", "to": target.rawValue, "other": other, "error": err ?? NSNull()])
    return err
  }

  private func duck() {
    if mode != .duck { setSession(.duck) }
  }

  // ほかのアプリの音を戻す（声も待たせた声もないときだけ）
  private func unduck() {
    guard mode == .duck, !pending else { return }
    let s = AVAudioSession.sharedInstance()
    let other = s.isOtherAudioPlaying
    var err: String?
    do {
      try s.setActive(false, options: [.notifyOthersOnDeactivation])
      mode = .off
    } catch {
      err = "deactivate \(error.localizedDescription)"
    }
    onEvent?(err.map { "audio:unduck:error \($0)" } ?? "audio:unduck other:\(other ? 1 : 0)")
    note?(["ev": "audioSession", "to": "unduck", "other": other, "error": err ?? NSNull()])
    // 止めたあとは、混ぜる側で動かし直す（メトロノームと次の声のため。後ろに回っていても、混ぜる種類なら動かせる）
    if mode == .off || err != nil { setSession(.mix) }
  }

  // MARK: 声（main で呼ぶ）

  // voice：声の種類（ホームの試しの声。なければ走りを始めたときの声）
  func say(_ text: String, id: String?, voice v: String? = nil) {
    if pending {
      if !queue.contains(where: { $0.text == text }) {
        queue.append((text, id, v))
        if queue.count > Self.maxQueue { queue.removeFirst(queue.count - Self.maxQueue) }
      }
      scheduleEnd()
      onState?()
      return
    }
    speakNow(text, id: id, voice: v)
  }

  private func speakNow(_ text: String, id: String?, voice v: String?) {
    // メトロノームを止めてから、ほかのアプリの音を下げ、声を鳴らす
    holdClickForVoice()
    duck()
    let sec = play(text, id: id, voice: v ?? voice)
    busyUntil = now + sec + Self.gap
    scheduleEnd()
    onState?()
  }

  // 言い終えて1秒たったら：待たせた声があれば続けて言い（下げたまま）、なければほかのアプリの音を戻す
  private func scheduleEnd() {
    endWork?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.endTick() }
    endWork = w
    // 読み上げは終わりの知らせ（speechSynthesizer didFinish）で決め直すので、それまでは少しずつ見に来る
    let wait = synthSince != nil ? 0.25 : max(0, busyUntil - now)
    DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: w)
  }

  private func endTick() {
    endWork = nil
    if busy { return scheduleEnd() }
    if !queue.isEmpty {
      let q = queue.removeFirst()
      speakNow(q.text, id: q.id, voice: q.voice)
      return
    }
    unduck()
    onState?()
  }

  func stopVoice() {
    queue = []
    endWork?.cancel()
    endWork = nil
    busyUntil = 0
    synthSince = nil
    utterance = nil
    player?.stop()
    synth.stopSpeaking(at: .immediate)
    unduck()
    onState?()
  }

  // 話し始めて、話し終わるまでのおよその秒（読み上げは終わりの知らせで決め直す）
  private func play(_ text: String, id: String?, voice v: String) -> Double {
    let guess = Double(text.count) * 0.15
    synthSince = nil
    utterance = nil
    if let id {
      let url = webRoot.appendingPathComponent("voices/\(v)/\(id).m4a")
      if FileManager.default.fileExists(atPath: url.path), let p = try? AVAudioPlayer(contentsOf: url) {
        player?.stop()
        p.delegate = self
        p.prepareToPlay()
        let ok = p.play()
        player = p
        note?(["ev": "voice", "text": text, "id": id, "file": true, "ok": ok, "sec": round3(p.duration)])
        if ok { return p.duration }
      } else {
        note?(["ev": "voice", "text": text, "id": id, "file": false])
      }
    }
    // ファイルがない言葉は、端末の読み上げ（アプリの音の種類のまま鳴る。usesApplicationAudioSession の既定）
    let u = AVSpeechUtterance(string: text)
    u.voice = AVSpeechSynthesisVoice(language: "ja-JP")
    u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.05
    synth.stopSpeaking(at: .immediate)
    utterance = u
    synthSince = now
    synth.speak(u)
    note?(["ev": "voice", "text": text, "id": id ?? NSNull(), "synth": true])
    return guess
  }

  // 読み上げが終わった・止めた（どの列で呼ばれてもよいように main へ）
  func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { synthEnded(u) }
  func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { synthEnded(u) }

  private func synthEnded(_ u: AVSpeechUtterance) {
    DispatchQueue.main.async { [weak self] in
      guard let self, u === self.utterance else { return }
      self.utterance = nil
      self.synthSince = nil
      self.busyUntil = self.now + Self.gap
      self.note?(["ev": "voice:synthEnd"])
      self.scheduleEnd()
    }
  }

  // MARK: メトロノーム（main で呼ぶ）

  var metronomePlaying: Bool { click != nil }

  // bpm のテンポで bars 小節（1小節＝4拍）。bars が負なら止めるまで（練習）
  func startMetronome(bpm: Double, bars: Double) {
    stopMetronome(notify: false) // 鳴らし直す途中の「止まった」は知らせない
    let beats = bars < 0 ? 4 : max(1, Int((bars * 4).rounded()))
    guard bpm > 0, bars != 0, let p = Self.makeClicks(bpm: bpm, beats: beats, m: metronomeParams) else {
      onState?()
      return
    }
    p.delegate = self
    p.numberOfLoops = bars < 0 ? -1 : 0
    p.prepareToPlay()
    self.bpm = bpm
    click = p
    note?(["ev": "metronome", "on": true, "bpm": round3(bpm), "bars": bars])
    if pending {
      clickPausedByVoice = true
    } else {
      // メトロノームはほかのアプリの音を下げない（混ぜるだけ）
      if mode == .off { setSession(.mix) }
      p.play()
    }
    startWatch()
    onState?()
  }

  func stopMetronome(notify: Bool = true) {
    let had = click != nil
    if had { note?(["ev": "metronome", "on": false]) }
    click?.stop()
    click = nil
    clickPausedByVoice = false
    bpm = 0
    watch?.invalidate()
    watch = nil
    if had, notify { onState?() }
  }

  // 声を話している間は止める
  private func holdClickForVoice() {
    guard let c = click else { return }
    if c.isPlaying {
      c.pause()
    }
    clickPausedByVoice = true
    startWatch()
  }

  private func startWatch() {
    if watch != nil { return }
    let t = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in self?.watchTick() }
    RunLoop.main.add(t, forMode: .common)
    watch = t
  }

  private func watchTick() {
    guard let c = click else {
      watch?.invalidate()
      watch = nil
      return
    }
    // 待たせた声があるときも止めたまま（すぐ次の声を言うので、間で鳴らさない）
    if pending {
      if c.isPlaying { c.pause() }
      clickPausedByVoice = true
      clickResumeAt = now + metronomeParams.startDelay
      return
    }
    if clickPausedByVoice, now >= clickResumeAt {
      clickPausedByVoice = false
      // 鳴らし直す前に、ほかのアプリの音を戻しておく（声の終わり endTick より先にここへ来たとき）
      unduck()
      if mode == .off { setSession(.mix) }
      c.play()
    }
  }

  func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully flag: Bool) {
    if p === click {
      click = nil
      bpm = 0
      onState?()
    }
  }

  // 拍を並べた音（WAV）を作る。はじめに startDelay の無音
  private static func makeClicks(bpm: Double, beats: Int, m: MetronomeParams) -> AVAudioPlayer? {
    let rate = 44100.0
    let spb = 60.0 / bpm
    let lead = Int(m.startDelay * rate)
    let n = lead + Int(spb * Double(beats) * rate)
    var pcm = [Int16](repeating: 0, count: n)
    let len = Int(m.clickSec * rate)
    for b in 0..<beats {
      let hz = b % 4 == 0 ? m.hz : m.hzBeat
      let s0 = lead + Int(Double(b) * spb * rate)
      for i in 0..<len where s0 + i < n {
        let t = Double(i) / rate
        // 立ち上がり 3ms・消え方は 0.001 まで（core/metronome.ts と同じ形）
        let env = t < 0.003 ? t / 0.003 : pow(0.001, (t - 0.003) / max(0.001, m.clickSec - 0.003))
        let v = m.gain * env * sin(2 * Double.pi * hz * t)
        pcm[s0 + i] = Int16(max(-1, min(1, v)) * 32767)
      }
    }
    var data = Data(capacity: 44 + n * 2)
    func u32(_ x: UInt32) { withUnsafeBytes(of: x.littleEndian) { data.append(contentsOf: $0) } }
    func u16(_ x: UInt16) { withUnsafeBytes(of: x.littleEndian) { data.append(contentsOf: $0) } }
    data.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + n * 2)); data.append(contentsOf: Array("WAVE".utf8))
    data.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
    data.append(contentsOf: Array("data".utf8)); u32(UInt32(n * 2))
    // iPhone はリトルエンディアンなので、そのまま並べる
    pcm.withUnsafeBytes { data.append(contentsOf: $0) }
    return try? AVAudioPlayer(data: data)
  }
}

func round3(_ x: Double) -> Double { (x * 1000).rounded() / 1000 }
