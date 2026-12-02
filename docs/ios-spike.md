# iPhone アプリの試し：画面を消しても動くか

腰スマホのモードを iPhone アプリにして、画面を消しても測る・声をかけるを続けたい。
本格的に作る前に、いちばん危ないところを試しのアプリ（`ios/BackgroundSpike/`）で確かめる。
この結果で作った本番のアプリは `docs/ios-app.md`（`ios/RunFormCoach/`）。

## 確かめること

アプリを後ろに回し、画面を消した間に、次の4つが続くか。

| 記録の名前 | 中身 | 続かないと |
|---|---|---|
| `cm` | ネイティブの Core Motion の加速度・ジャイロ（100Hz を頼む）が、1秒に何回届いたか | どの作り方でも測れない |
| `web` | アプリの中のウェブの画面（WKWebView）の JS で、1秒ごとのタイマーが動いて報告した回数 | 今のウェブのアプリを包むだけ（Capacitor）では、計算と声が止まる |
| `jsc` | ウェブの画面の外の JS（JavaScriptCore）で、腰スマホのモードの計算（`PhoneRun`）が受け取った値の数とピッチ | 計算をネイティブで書き直すことになる |
| `nativeBeep`・`webBeep` | ネイティブの音（毎分0秒・30秒に高い音）と、ウェブの画面の音（毎分15秒・45秒に低い音）を鳴らした記録 | 声をかけられない |

アプリを起こしておくのには、バックグラウンドの位置情報を使う（外の走りでは GPS の速さを使うので、もともと要る）。
緯度・経度は記録に書かない（速さと誤差だけ）。

計算は、今の TS（`src/modes/phone/session.ts` の `PhoneRun`）をそのまま1つの JS に束ねて（`ios/BackgroundSpike/js/`）、
JavaScriptCore とウェブの画面の両方で動かす。

## iPhone に入れる

### 本人がすること

1. iPhone をケーブルで Mac につなぐ。iPhone のロックを外し、「このコンピュータを信頼しますか」で「信頼」を押す（パスコードを入れる）。
2. iPhone の「設定 → プライバシーとセキュリティ → デベロッパモード」をオンにする。再起動のあと、もう一度オンにするか聞かれるので「オン」。
   （この項目は、一度 Mac とつないで Xcode から見えたあとに出る）
3. 司令塔に「つないだ」と伝える。
4. 入れ終わったら、iPhone の「設定 → 一般 → VPNとデバイス管理」で、自分の Apple ID の開発元を「信頼」する（初めてのときだけ）。

無料の個人チームなので、入れたアプリは7日で開けなくなる。そのときはまたつないで入れ直す。

### Mac で流すコマンド

```
xcrun devicectl list devices          # My AP が connected / available になっているか
./ios/BackgroundSpike/build.sh device # JS を束ね、作って、iPhone に入れる
```

- つながっていなければ、ここで止まって知らせる。
- `-allowProvisioningUpdates` で、Xcode が無料のチームにこの iPhone とアプリの ID（`dev.runformcoach.bgspike`）を登録し、署名の設定を作る。
  ID がほかの人に使われていて断られたら `BUNDLE_ID=dev.runformcoach.bgspike2 ./ios/BackgroundSpike/build.sh device`。
- シミュレータは `./ios/BackgroundSpike/build.sh sim`。シミュレータには動きのセンサーがないので作り物の値（記録の `src` が `fake`）で流れ、
  後ろに回ったときのふるまいも本物と違う。シミュレータの結果で「画面を消しても動いた」とは言わない。

## 本人が iPhone で確かめる（1回・約12分）

1. 「RFC試し」を開く。「位置情報で起こしておく」がオンのまま、上の青い「はじめる」（ウェブの画面の中のボタン）を押す。
   位置情報を聞かれたら「Appの使用中は許可」。（下の「はじめる（ネイティブから）」は、青いボタンが出ないときだけ。ウェブの画面の音が鳴らなくなる）
2. 下の行の `cm` が 100/秒前後、`jsc ピッチ` が出始めるのを見る（その場で足踏みすると出る）。
3. 横のボタンで画面を消し、ウエストポーチに入れて、10分走る（歩くのでもよい）。
   音楽は流さない。30秒ごとに高い音（ネイティブ）、その15秒後に低い音（ウェブの画面）が聞こえたかを覚えておく。
4. 取り出してロックを外し、アプリに戻って「終える」を押す。まとめが出る。
5. まとめの画面のスクショを撮り、「記録を送る」で `spike-….jsonl` を AirDrop で Mac に送る（ファイル App の「このiPhone内 → RFC試し」にもある）。
   聞こえた音（高い・低い・両方・なし）を司令塔に伝える。

## 「画面を消しても動いた」と言える条件

まとめの「後ろに回っていた秒」が 480 以上（8分以上）あるうえで、

| 言えること | 条件（まとめの行） |
|---|---|
| アプリが後ろで生きていた | 記録の切れ目（2秒より長い）が 0 回 |
| 動きのセンサーが続いた | 後ろでの Core Motion の真ん中が 90 回/秒以上 |
| ウェブの画面の外の JS で計算が続いた | 後ろでの JavaScriptCore の真ん中が 90 個/秒以上、かつ記録の `jsc.cadence` が走っている間に出ている |
| ウェブの画面の JS が続いた（Capacitor で包むだけで済む） | 後ろでのウェブの画面の JS の「報告が来た秒」が後ろの秒の 95% 以上、かつ「タイマーの進み」が後ろの秒とほぼ同じ |
| 後ろで音を鳴らせた | 高い音・低い音が、ポーチの中でそれぞれ聞こえた（記録の `nativeBeep` の `ok` は、鳴らす命令が通ったことしか言えない） |

- ロック中の秒（`locked`）は、パスコードを設定している iPhone でだけ、ロックの約10秒後から true になる。
  パスコードがなければ 0 のままでよい（画面を消すとアプリは `background` になる）。
- ウェブの画面の中身のプロセスが止められたら、記録の `events` に `webProcessTerminated` が出る。

## 結果からの決め方

| 結果 | 作り方 |
|---|---|
| 全部通る | Capacitor で今のウェブのアプリを包み、動きのセンサー（Core Motion）と位置情報だけネイティブから渡す。計算・声・画面は今の TS のまま |
| ウェブの画面の JS だけ止まる・遅くなる | 画面は Capacitor（ウェブ）のまま、計算（`PhoneRun`）は JavaScriptCore で動かし、声はネイティブ（AVAudioPlayer で今の声のファイル）で鳴らす。画面は前に出ているときだけ計算の値を表示する |
| Core Motion か記録が止まる | 位置情報では起こしておけない。iOS 26 からの iPhone の HKWorkoutSession（SDK の見出しで `initWithHealthStore:configuration:error:` が `ios(26.0)`）を次の試しにする。iPhone の iOS の版を先に確かめる |

## 結果（2026-12-02、本人の iPhone 12 mini・iOS 27.2.1）

画面を消して、机の上に約53分置いた（歩いていない）。記録 `spike-20261202-132140.jsonl` はリポジトリに入れず `~/Developer/research-data/ios-spike/` に置いた。試しのアプリは 2026-12-02 に本人の iPhone から消した（iPhone から Mac へは、ケーブルで `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier dev.runformcoach.bgspike --source Documents/<名前>` で取れる。AirDrop は要らない）。

| 見たところ | 結果 | 判定 |
|---|---|---|
| 後ろに回っていた秒・ロック中の秒 | 3199・3198 | 通る |
| 記録の切れ目（2秒より長い） | 0回 | 通る |
| 後ろでの Core Motion の真ん中 | 100回/秒 | 通る |
| 後ろでの JavaScriptCore の真ん中 | 100個/秒（`jsc.cadence` は止まっていたので「走っている間」は未確認） | 通る（走りは未確認） |
| ウェブの画面の JS の「報告が来た秒」 | 1601／3199（約50%）、タイマーの進み 1611。2秒に1回まとめて動く。値は落とさず届いた（受けた数がJSC とほぼ同じ） | 通らない |
| ウェブの画面の音（Web Audio） | 後ろに回った6秒後から `interrupted` のまま、前に戻しても戻らず。107回とも鳴らず | 通らない |
| ネイティブの音（30秒ごとの高い音） | 107回、本人が聞こえた | 通る |

- 決め方の表の2つ目に当たる：画面は Capacitor（ウェブ）、計算（`PhoneRun`）は JavaScriptCore、声はネイティブ。
- 止まっている間も `jsc.cadence` に 73〜333 のゆれた値が出るが、`moving` が false なので声にはならない。
- 53分ためても計算は落ちなかった（メモリは測っていない）。
- まだ確かめていないこと：歩く・走る間にピッチが正しく出るか。ポーチの中で声が聞こえるか（今回は机の上）。

## 試しのアプリの中身

| ファイル | 中身 |
|---|---|
| `ios/BackgroundSpike/BackgroundSpike/Probe.swift` | Core Motion・位置情報・音・2つの JS・1秒ごとの記録とまとめ |
| `ios/BackgroundSpike/BackgroundSpike/probe.html` | ウェブの画面の側（タイマー、計算、Web Audio の音、ネイティブへの報告） |
| `ios/BackgroundSpike/BackgroundSpike/SpikeApp.swift` | 画面 |
| `ios/BackgroundSpike/js/entry.ts`・`vite.config.mjs` | `PhoneRun` を1つの JS（`phone-core.js`、作ったものなのでリポジトリに入れない）に束ねる |
| `ios/BackgroundSpike/Info.plist` | バックグラウンドの位置情報・音、許可の説明、ファイル App に出す |
| `ios/BackgroundSpike/build.sh` | 束ねる・作る・入れる |

- 加速度は、Core Motion の値（g、重力を含む）に −9.80665 をかけて、Safari の `accelerationIncludingGravity` に近い形にしている。
  Safari と同じ符号かは確かめていない。腰スマホの見る役は3つの軸がそろって逆でも同じ値になる（`src/modes/phone/sensor.ts`）。
- 計算は値を全部ためるので、長く流すとメモリが増える。試しは10〜30分で。
