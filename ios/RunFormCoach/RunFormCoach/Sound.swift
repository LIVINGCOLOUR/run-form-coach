// 声とメトロノームを、ネイティブの音で鳴らす（画面を消しても鳴る。ウェブの画面の Web Audio は後ろに回ると鳴らなかった＝docs/ios-spike.md）。
//
// 声：計算（JavaScriptCore の native/core.ts）が、言葉と音声ファイルの id（src/core/phrases.ts の phraseId）を渡す。
//   ファイルはアプリに入れたウェブの束の voices/<声>/<id>.m4a（public/voices と同じもの）。ファイルがない言葉は端末の読み上げで言う。
//   決まりは src/core/voice.ts と同じ：重ねない・言い終えて1秒あける・話している間に来た言葉は3つまで順に待たせる・同じ言葉は重ねない
// メトロノーム：src/core/metronome.ts と同じ音（数は src/core/params.ts の METRONOME を計算の側から受け取る）。
//   1拍目（4拍に1回）を高い音に。声を話している間（言い終えて1秒まで）は止め、数え残しは声が終わってから続ける
// 音の種類は playback（消音スイッチがオンでも鳴る）。ほかのアプリの音楽とは混ぜる（mixWithOthers。試しのアプリで画面を消しても鳴ったもの）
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

final class Sound: NSObject, AVAudioPlayerDelegate {
  static let gap = 1.0 // 言い終えてから次の声までの秒（core/voice.ts の GAP_MS）
  static let maxQueue = 3

  var voice = "female"
  var note: SoundNote?
  var metronomeParams = MetronomeParams()
  private let webRoot: URL
  private var player: AVAudioPlayer?
  private let synth = AVSpeechSynthesizer()
  private var queue: [(text: String, id: String?)] = []
  private var busyUntil: TimeInterval = 0
  private var pendingFlush: DispatchWorkItem?

  // メトロノーム
  private var click: AVAudioPlayer?
  private var clickPausedByVoice = false
  private var clickResumeAt: TimeInterval = 0
  private var watch: Timer?
  private(set) var bpm: Double = 0

  init(webRoot: URL) {
    self.webRoot = webRoot
    super.init()
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  // 声を話している間か（言い終えて1秒まで）
  var busy: Bool { now < busyUntil }
  // 話している・待たせている言葉がある（core/voice.ts の voicePending と同じ。センサーランの立ち方は、言い終えてから測る）
  var pending: Bool { busy || !queue.isEmpty }

  func activate() -> String? {
    do {
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try AVAudioSession.sharedInstance().setActive(true)
      return nil
    } catch {
      return error.localizedDescription
    }
  }

  // MARK: 声（main で呼ぶ）

  func say(_ text: String, id: String?) {
    if busy {
      if !queue.contains(where: { $0.text == text }) {
        queue.append((text, id))
        if queue.count > Self.maxQueue { queue.removeFirst(queue.count - Self.maxQueue) }
      }
      scheduleFlush()
      return
    }
    let sec = play(text, id: id)
    busyUntil = now + sec + Self.gap
    holdClickForVoice()
  }

  private func scheduleFlush() {
    if pendingFlush != nil { return }
    let w = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.pendingFlush = nil
      if self.queue.isEmpty { return }
      let q = self.queue.removeFirst()
      self.say(q.text, id: q.id)
      if !self.queue.isEmpty { self.scheduleFlush() }
    }
    pendingFlush = w
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, busyUntil - now), execute: w)
  }

  func stopVoice() {
    queue = []
    pendingFlush?.cancel()
    pendingFlush = nil
    busyUntil = 0
    player?.stop()
    synth.stopSpeaking(at: .immediate)
  }

  // 話し始めて、話し終わるまでのおよその秒
  private func play(_ text: String, id: String?) -> Double {
    let guess = Double(text.count) * 0.15
    if let id {
      let url = webRoot.appendingPathComponent("voices/\(voice)/\(id).m4a")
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
    // ファイルがない言葉は、端末の読み上げ
    let u = AVSpeechUtterance(string: text)
    u.voice = AVSpeechSynthesisVoice(language: "ja-JP")
    u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.05
    synth.stopSpeaking(at: .immediate)
    synth.speak(u)
    note?(["ev": "voice", "text": text, "id": id ?? NSNull(), "synth": true])
    return guess
  }

  // MARK: メトロノーム（main で呼ぶ）

  var metronomePlaying: Bool { click != nil }

  // bpm のテンポで bars 小節（1小節＝4拍）。bars が負なら止めるまで（練習）
  func startMetronome(bpm: Double, bars: Double) {
    stopMetronome()
    guard bpm > 0, bars != 0 else { return }
    let beats = bars < 0 ? 4 : max(1, Int((bars * 4).rounded()))
    guard let p = Self.makeClicks(bpm: bpm, beats: beats, m: metronomeParams) else { return }
    p.delegate = self
    p.numberOfLoops = bars < 0 ? -1 : 0
    p.prepareToPlay()
    self.bpm = bpm
    click = p
    note?(["ev": "metronome", "on": true, "bpm": round3(bpm), "bars": bars])
    if busy {
      clickPausedByVoice = true
    } else {
      p.play()
    }
    startWatch()
  }

  func stopMetronome() {
    if click != nil { note?(["ev": "metronome", "on": false]) }
    click?.stop()
    click = nil
    clickPausedByVoice = false
    bpm = 0
    watch?.invalidate()
    watch = nil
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
    if busy {
      if c.isPlaying { c.pause() }
      clickPausedByVoice = true
      clickResumeAt = now + metronomeParams.startDelay
      return
    }
    if clickPausedByVoice, now >= clickResumeAt {
      clickPausedByVoice = false
      c.play()
    }
  }

  func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully flag: Bool) {
    if p === click {
      click = nil
      bpm = 0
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
