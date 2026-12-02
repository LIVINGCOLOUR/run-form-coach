# iPhone アプリ（腰スマホのモード）

腰スマホのモードを iPhone アプリにしたもの（`ios/RunFormCoach/`）。ウエストポーチに入れて画面を消しても、測る・声をかける・記録するが続くように作った。
作り方は、試しのアプリ（`docs/ios-spike.md`。本人の iPhone 12 mini で画面を消して53分、Core Motion・JavaScriptCore・ネイティブの音が続いた）の結果で決めた。

対象は腰スマホのモードだけ（ふつうの走り・ピッチを上げる練習・フォームのテスト、`/lab/` の答えつきの記録〔付け方の区間「続ける」「付け方だけ」も〕・崩しの撮影・模擬データで試す）。
カメラ版とセンサー（Web Bluetooth）は、アプリの中ではまだ使えない（アプリのホームには腰スマホだけを出す）。

## 中身

| 役 | どこで動くか | ファイル |
|---|---|---|
| 画面 | 今のウェブのアプリ（`npm run build` の束から、カメラ版の重いもの mediapipe・models と紹介動画 promo を除いたもの）を、アプリの中のウェブの画面で開く。電波のない外でも開ける。`rfcapp://localhost/…` から読み込む | `RunFormCoach/WebHost.swift`（`AppScheme`） |
| 計算 | 腰スマホの `PhoneRun` と見回り（`src/modes/phone/loop.ts`）を、ウェブの画面の外の JS（JavaScriptCore）で動かす。`src/modes/phone/native/core.ts` を1つの JS（`web/phone-core.js`）に束ねたもの | `RunFormCoach/RunEngine.swift`、`js/vite.config.mjs` |
| 値 | Core Motion を 100Hz で頼み、0.1秒ごとに計算へ渡す（加速度は g × −9.80665、角速度は rad/s。試しのアプリと同じ）。位置情報の速さも渡す（外のとき） | `RunEngine.swift` |
| 声 | 計算が出した言葉を、音声ファイル（`public/voices/female/<id>.m4a`。id は `src/core/phrases.ts` の `phraseId` を計算の側で引く）でネイティブに鳴らす。ファイルがない言葉は端末の読み上げ。重ねない・1秒あける・待たせるのは3つまで（`src/core/voice.ts` と同じ決まり） | `RunFormCoach/Sound.swift` |
| メトロノーム | ネイティブで拍の音を作って鳴らす（音の高さ・長さ・大きさは `src/core/params.ts` の `METRONOME` を計算の側から受け取る）。声の間は止め、数え残しは声のあとに続ける | `Sound.swift` |
| 起こしておく | バックグラウンドの位置情報（自動で止めない・フィットネス・青い印を出す）と音。トレッドミルでも位置情報は使う（起こしておくため。速さには使わない） | `RunEngine.swift`、`Info.plist` |
| 記録 | 60秒ごとに、記録のかたまりと記録の頭をアプリの中のファイルに書く（`Application Support/native-runs/<記録の id>/`）。落ちても、そこまでは残る | `RunFormCoach/RunFiles.swift` |
| 送る | 走り終わったら、ウェブの画面がファイルを読み、ウェブと同じ入れ物（IndexedDB）に入れ、同じしくみ（`src/core/upload/`）で Mac へ送る。`/api/upload` はアプリが公開先（`Info.plist` の `RFCApiOrigin`）へ中継する。落ちた走りは、次に開いたときに入れる | `src/modes/phone/native/bridge.ts` |

- ウェブの画面は、始める・終える（長押し）を頼み、1/4秒ごとに届く画面の値を出すだけ。画面を消している間は値を渡さない（ウェブの画面の JS は2秒に1回しか動かないため）。
- アプリの中かどうかは `window.webkit.messageHandlers.rfc` があるかで見分ける（`nativeHost()`）。Safari では今までどおり、走る画面が自分で測って声を出す。
- ウェブの走る画面の「1/4秒ごとの見回り」と画面の値は `src/modes/phone/loop.ts` に分け、ウェブとアプリの計算の両方で同じものを使う。
- 記録の events には、アプリの印 `host:ios-app` と、アプリの様子の変わり目（`app:background`・`app:active`・`app:locked`・`app:unlocked`・`audio:interrupted:began|ended`・`location:auth:…`・`web:terminated`）が入る。画面を消している間に測れていたかを、記録で確かめられる。
- 記録の `device.userAgent` には `RunFormCoachApp/<版>` が入る。
- 送る鍵の決まりはウェブと同じ：`/lab/` で開いたときはテスト期間の既定の鍵、ふつうのアプリ（`/`）は手で鍵を入れたときだけ。`/lab/` を開くと、端末に残っている直近14日の記録（`/` で走ったものも）を送る。
- アプリは前に開いていたページ（`/` か `/lab/`）で開く。ホームの下の「テスト用のページ」から `/lab/` へ、`/lab/` の「アプリ」から `/` へ。
- 音はほかのアプリの音楽と混ぜる（`mixWithOthers`）。ウェブ（Safari の `playback`）は音楽を止める見込みなので、ここは違う。

## 作る・入れる

```
./ios/RunFormCoach/build.sh sim      # シミュレータ（起動しているもの）に入れる
./ios/RunFormCoach/build.sh device   # ケーブルでつないだ iPhone に入れる
./ios/RunFormCoach/build.sh web      # アプリに入れるウェブの束（ios/RunFormCoach/web/）だけ作り直す
```

- どれも先に `npm run build` を流し、`web/` を作り直す（`web/` は作ったものなのでリポジトリに入れない）。
- iPhone は無料の個人チームで署名する（チームの ID は鍵束から読み、表示しない）。アプリの ID は `dev.runformcoach.app`。入れたアプリは7日で開けなくなるので、またつないで `device` で入れ直す。
- 初めてのときは iPhone の「設定 → 一般 → VPNとデバイス管理」で開発元を信頼する（試しのアプリで信頼していれば、同じ開発元なので要らない見込み。未確認）。
- 開いて最初に走るとき、位置情報を聞かれる。「Appの使用中は許可」を押す（画面を消しても動き続けるのに要る）。動きの許可も聞かれたら許可する（Core Motion の動きの値は許可なしで取れる見込みで、聞かれないかもしれない。未確認）。

### シミュレータで確かめる（動きのセンサーがないので、模擬データか記録の流し直し）

起動の引数で、ウェブの画面を触らずに走りを始め、確かめの記録を書類のフォルダに書く。

```
SIM=<シミュレータの id>
xcrun simctl privacy $SIM grant location dev.runformcoach.app
# 模擬の走り（10倍）。45秒で終える
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -autostart run -autoSim 10 -autostopSec 45
# 答えつきの記録（そのままの速さ）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -autostart lab -autoSim 1 -autostopSec 85
# 記録した腰スマホの書き出しを流し直す（ファイルはアプリの書類のフォルダに replay.json として置く）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -replay replay.json -autostart run -autoSim 20 -autostopSec 108
```

- 書類のフォルダ（`xcrun simctl get_app_container $SIM dev.runformcoach.app data` の `Documents/`）に、`app-check.jsonl`（鳴らした声・メトロノーム・ウェブの画面とのやりとり）と、
  `check-<記録の id>.json`（ウェブの入れ物に入った記録を、Mac へ送るのと同じ形で書き出したもの）ができる。
- `-checkProxy YES`：`/api/upload` への中継を、何も書き込まない頼み（テスト期間の鍵・中身は `{}`）で確かめる。`400 {"error":"bad type"}` なら中身まで届いている。
- `-autostart` の種類：`run`・`lab`・`labonly`（付け方だけ）・`test`・`practice`。`-autoWhere outdoor|treadmill`。
- 罠：`-page /lab/` で確かめると、走り終わりと開いたときに、記録が本物の送り先（Vercel Blob）へ送られる（テスト期間の鍵）。2026-12-02 の確かめで、模擬の記録が2本送られた（`rfc-phone-20261202-1933_phone-log-1796207613226`・`rfc-phone-20261202-1935_phone-log-1796207700166`。`device.sim` が 10・20）。シミュレータでは `-page /` を使う。
- 罠：起動の引数に JSON（`{…}`）を渡すと、設定の値として読まれて文字列にならない。だから短い名前で渡す。
- シミュレータの結果で「画面を消しても動く」とは言わない（後ろに回ったときのふるまいが実機と違う）。

## 本人が最初の走りで確かめること（外・ウエストポーチ・画面を消す）

1. アプリを開き、ふつうのアプリなら「はじめる」、`/lab/` なら走りたいものを押す。位置情報を聞かれたら「Appの使用中は許可」。
2. 画面に「画面を消しても測ります」、センサーの回数（100回/秒前後）、外なら GPS が出るのを見る。
3. 画面を消してポーチに入れ、外を走る。確かめること：
   - 声が聞こえるか（走り出しの「始めます」、`/lab/` なら区間の指示）。音楽をかけながらでも聞こえるか（任意）
   - ピッチが落ちたとき、ピッチの声とメトロノームが鳴るか（ふつうの走り。3分の基準ができてから）
4. 取り出してロックを外すと、走る画面にピッチが出ているか。長押しで終え、結果の画面が出るか。
5. Mac で `npm run logs`。記録が届いているか（ふつうのアプリで走ったときは、送る鍵を手で入れた端末だけ。`/lab/` を開けば直近14日の分を送る）。届いた記録で：
   - events の `app:background` から `app:active` の間に、生の値（rows）が 100回/秒前後で途切れずにあるか
   - `seconds` の cadence が走っている間に出ているか、声（events の言葉）が出た時刻
6. 7日たつと開けなくなる。そのときはケーブルでつないで `./ios/RunFormCoach/build.sh device`。

## 確かめたこと・まだのこと（2026-12-02）

確かめたこと（シミュレータ iPhone 18 Pro・iOS 27.2 と、Mac の上のテスト）：

- 計算の束（`phone-core.js`）は、DOM のない JS の場所で読み込めて動く（`node` の何もない場所で `start`・`step`・`chunk`・`finish`）。
- ウェブの走る画面と同じ順で `PhoneRun` を動かしたものと、アプリの計算の60秒ごとのかたまりをつなぎ直したものが、生の値・1秒ごとの値・events まで同じ（`src/modes/phone/native/core.test.ts`。同じ計算どうしなので、計算の正しさではなく、包み方で値を落としていないことの確かめ）。
- シミュレータで、模擬の走り：声（始めます・ピッチの声）が音声ファイルで鳴らす命令が通り（`AVAudioPlayer.play()` が true。音そのものは聞いていない）、メトロノームの on/off、走り終わりに記録がウェブの入れ物に入り、結果の画面が出た。入った記録の形（キー・列）は、ウェブで取った記録と同じ（GPS はトレッドミル扱いなのでない、など走り方による違いだけ）。
- シミュレータで、答えつきの記録をそのままの速さで85秒：準備・ジャンプ・じっと立つ・走り始めるの指示が、決まった時刻に音声ファイルで流れた。
- 本人の 11-09 の腰の iPhone の記録（121,406 コマ、31分）をアプリの計算に流し直した：生の値は1つも変わらずに記録に入り、基準のピッチは 170.71 歩/分（同じ値を Mac で直接流すと 170.72）。
- `/api/upload` の中継で、頼みの中身まで公開先に届いた（`400 bad type`）。そのうえ、上の罠のとおり模擬の記録が2本、実際に Blob に送れた（`npm run logs -- --list` に出た）。
- 実機（iPhone 12 mini）に入れるところまで（`devicectl` で入った）。

まだ確かめていないこと：

- 実機で開けるか・走れるか（入れただけで、開いていない）。画面を消して外を走って、測る・声・メトロノーム・記録が続くか（本人の走りでしか分からない）。
- 歩く・走る間にピッチが正しく出るか（試しのアプリでも机の上だけだった）。ポーチの中で声とメトロノームが聞こえるか。
- Core Motion の加速度の符号が Safari と同じか（見る役は3つの軸がそろって逆でも同じ値になる）。
- 実機で `/api/upload` の中継と Blob への送りが通るか（シミュレータでは通った）。
- 電話などで音が止められたあと、声が戻るか（戻すようにしてあるが、試していない）。
- 長い走り（1時間より長い）でのメモリと電池。記録の生の値は60秒ごとにファイルへ出すので溜まらないが、1秒ごとのまとめ（`coach.samples`）は走りの間ずっと持つ。
- `/lab/` の「記録を書き出す」（共有の画面）がアプリの中で動くか。`/lab/` のセンサー・心拍計の欄は、アプリの中では使えない（Web Bluetooth がない）。
