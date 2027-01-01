# iPhone アプリ

ウェブのアプリ（腰スマホ・トレッドミル〔カメラ版〕・センサーラン・結果・スロー分析・フォームの見方 /theory/・テスト用のページ /lab/）を、そのまま iPhone アプリにしたもの（`ios/RunFormCoach/`）。App Store に出す前提で作っている（出すまでに要ることは `docs/ios-appstore.md`）。
最初に App Store に出すアプリは、腰スマホだけ・日本語だけ・声はピッチと腰の沈み・記録を端末の外に出さない形にする（2026-12-19 本人の決め、腰の沈みの声は 2026-12-21 に足した。下の「App Store に出すアプリの形」）。開発用のアプリ（`/lab/` あり）とウェブは今までどおり。
腰スマホとセンサーランは、画面を消してウエストポーチに入れても、測る・声・振動・記録が続く。
作り方は、試しのアプリ（`docs/ios-spike.md`。本人の iPhone 12 mini で画面を消して53分、Core Motion・JavaScriptCore・ネイティブの音が続き、ウェブの画面の JS は2秒に1回に落ち、Web Audio は鳴らなかった）の結果で決めた。

## 中身

| 役 | どこで動くか | ファイル |
|---|---|---|
| 画面 | 今のウェブのアプリ（`npm run build` の束から、紹介動画 promo・紹介サイトのページ why・プライバシーポリシー privacy を除いたもの。カメラ版の mediapipe・モデルも入れる。App Store に出すアプリでは除く）を、アプリの中のウェブの画面で開く。電波のない外でも開ける。`rfcapp://localhost/…` から読み込む | `RunFormCoach/WebHost.swift`（`AppScheme`） |
| 腰スマホの計算 | `PhoneRun` と見回り（`src/modes/phone/loop.ts`）を、ウェブの画面の外の JS（JavaScriptCore）で動かす（`web/phone-core.js`。`src/modes/phone/native/core.ts`） | `RunFormCoach/RunEngine.swift` |
| センサーランの計算 | `SensorRunner`・`SensorRunLog`・`ble.ts` をそのまま JavaScriptCore で動かす（`web/sensor-core.js`。`src/modes/sensor/native/core.ts`）。走りごとに新しい JS の場所を作り、ブラウザにある時計・localStorage・base64 などは前置き（`js/jsc-prelude.js`）で入れる | `RunFormCoach/SensorEngine.swift` |
| センサー | ネイティブの CoreBluetooth。ウェブの画面と JavaScriptCore には `navigator.bluetooth` の代わり（`src/modes/sensor/native/btShim.ts`。ウェブの画面には `web/bt-shim.js` をページを開く前に入れる）を入れ、`ble.ts` は変えずに動く。くわしくは `docs/sensor-mode.md` の「iPhone アプリの中で」 | `RunFormCoach/BLEHub.swift` |
| カメラ（トレッドミル） | ウェブの画面の中で、ウェブと同じ（`docs/camera-mode.md` の「iPhone アプリの中で」）。カメラ・傾きセンサーの許可は自分のページにだけ出す。画面が消えないようにするのはアプリの側 | `WebHost.swift`（`WKUIDelegate`・`wakeLockShim`） |
| 値 | Core Motion を 100Hz で頼み、0.1秒ごとに計算へ渡す（加速度は g × −9.80665、角速度は rad/s）。位置情報は速さ・高さ・誤差だけ（腰スマホの計算は緯度・経度も受けるが記録に書かない）。腰スマホの走り（模擬データでないとき）は、気圧計（CMAltimeter）の高さの変わりと気圧も計算に渡し、記録の `baro` に残す（記録だけ。2026-12-18 から。気圧計がない・許可がないときは events に `baro:none`・`baro:denied`・`baro:error`） | `RunEngine.swift`・`SensorEngine.swift` |
| 時計 | 記録の時刻はアプリを開いてからの秒（ウェブの performance.now() と同じ考え）。端末の起動からの秒は記録に入れない（ふつうの時刻と並べると端末を起動した時刻が分かり、Apple の決まり 35F9.1 で端末の外に出せないため） | `RunFormCoach/AppClock.swift` |
| 声 | 計算が出した言葉（腰スマホ・センサーラン）と、ウェブの画面が頼んだ言葉（トレッドミル〔カメラ版〕・ホームの声の試し。`src/core/nativeSound.ts` → `say`）を、音声ファイル（`public/voices/female/<id>.m4a`）でネイティブに鳴らす。ファイルがない言葉は端末の読み上げ。重ねない・1秒あける・待たせるのは3つまで（`src/core/voice.ts` と同じ決まり）。アプリの中のウェブの画面では音を鳴らさない（下の「音の種類」） | `RunFormCoach/Sound.swift` |
| メトロノーム | ネイティブで拍の音を作って鳴らす（腰スマホは計算の側から、トレッドミルはウェブの画面から `metronome`。`METRONOME` は計算の側から受け取る） | `Sound.swift` |
| 起こしておく | バックグラウンドの位置情報（外の走り）・音・Bluetooth（センサーラン） | `Info.plist` の `UIBackgroundModes` |
| 記録 | 60秒ごとに、記録のかたまりと記録の頭をアプリの中のファイルに書く（`Application Support/native-runs/<記録の id>/`。腰スマホ `phone-log-…`・センサーラン `sensor-log-…`）。落ちても、そこまでは残る | `RunFormCoach/RunFiles.swift` |
| 送る | 走り終わったら、ウェブの画面がファイルを読み、ウェブと同じ入れ物（IndexedDB の `PHONE_LOGS`・`SENSOR_LOGS`）に入れ、同じしくみ（`src/core/upload/`）で Mac へ送る。`/api/upload` はアプリが公開先（`Info.plist` の `RFCApiOrigin`）へ中継する。落ちた走りは、次に開いたときに入れる。App Store に出すアプリは入れ物に入れるだけで送らず、中継もしない | `src/modes/phone/native/bridge.ts` |

- アプリの中かどうかは `window.webkit.messageHandlers.rfc` があるかで見分ける（`nativeHost()`）。Safari・Bluefy では今までどおりで、走る画面が自分で測って声を出す。
- ホームはウェブと同じ（3つの走り方・センサーの枠。App Store に出すアプリは腰スマホだけ）。走り方の説明もウェブと同じ1文（`homeParts.ts` の `MODE_NOTE`。2026-12-25 から。画面を消してよいことは、走る画面が言う）。違うのは、センサーの枠の一言で、腰スマホの走りではセンサーをまだ使わないと言うことだけ。センサーにつなぐ口（`navigator.bluetooth` の代わり）がないときは、センサーランとセンサーの枠を出さない。
- 腰スマホの説明のすぐ下の「なぜ、この2つ？」は、足の回転と腰の沈みから直す理由の画面（`src/why/`）を開く（2026-12-24 本人の頼み）。紹介サイトのページ `/why/` と同じ中身を、アプリの中の画面として出すので、束に `/why/` は入れない。
- ふつうのアプリ（`/`）の腰スマホのモードでは、センサーをつないでいても使わない（腰スマホの計算だけをアプリの側で動かしているため）。
  テスト用のページ `/lab/` の腰スマホの走りでは、ウェブと同じく、つながっているセンサーを別の記録に残す（下の「テスト用のページ /lab/」）。
- 走る画面（腰スマホの `PhoneLive`、センサーランの `SensorLiveApp`）は、始める・終える（長押し）を頼み、1/4秒ごとに届く画面の値を出すだけ。画面を消している間は値を渡さない（ウェブの画面の JS は2秒に1回しか動かないため）。ウェブの画面が開き直されたら、走っている走りの画面に戻る（`active`）。
- 記録の events には、アプリの印 `host:ios-app` と、アプリの様子の変わり目（`app:background`・`app:active`・`app:locked`・`app:unlocked`・`audio:interrupted:began|ended`・`location:auth:…`・`web:terminated`）が入る。画面を消している間に測れていたかを、記録で確かめられる。
- 記録の `device.userAgent` には `RunFormCoachApp/<版>` が入る。
- 外のリンク（/theory/ の論文など）は、アプリの中で開かず Safari で開く。`alert`・`confirm`・`prompt` はネイティブの確かめの画面で出す。
- 送る鍵：`build.sh` で作った開発用のアプリ（`RFCShowLab` が YES＝`window.__rfcApp.lab` が true）は、ふつうのページ（`/`）でもテスト期間の既定の鍵で送る（2026-12-07 本人「自動で送られるようにしてほしい」。それまでは `/` で走った記録が、`/lab/` を開くまで送られなかった）。開くたびに、端末に残っている直近14日の記録も送る。App Store に出すアプリ（`RFCShowLab` が NO）は、手で入れた鍵があっても送らない（2026-12-19。下の「App Store に出すアプリの形」）。
- 記録の events には、音の種類の切り替え（`audio:duck`・`audio:unduck`・`audio:mix`。それぞれ `other:1|0` は切り替える前にほかのアプリの音が鳴っていたか、しくじったときは `audio:duck:error <文>` など）も入る。腰スマホ・センサーランはアプリの側の記録、トレッドミルはウェブの画面の記録（`camera/screens/Live.tsx`）。

### 音の種類（ほかのアプリの音を止めない）

- ほかのアプリ（Brave の YouTube・音楽）の音は止めない。声を言っている間だけ下げ、言い終えて1秒（`Sound.gap`）で戻す。`Sound.swift` の順番：
  1. ふだん（走りを始めたとき・メトロノーム）：`playback` ＋ `mixWithOthers` で動かす（混ぜるだけ。消音スイッチがオンでも鳴る）。
  2. 声の前：メトロノームを止める → 一度止める → `playback` ＋ `mixWithOthers` ＋ `duckOthers` で動かす → 声を鳴らす。
  3. 待たせた声が続くときは、下げたまま続けて言う（間で戻さない）。端末の読み上げは、終わりの知らせ（`AVSpeechSynthesizerDelegate`）が来るまで話している扱い（30秒まで）。
  4. 言い終えて1秒、待たせた声がなければ：止める（`notifyOthersOnDeactivation`）→ `mixWithOthers` で動かし直す → メトロノームの続き。
  - 下げるのは「動かしたときに始まり、止めるまで続く」（Xcode の SDK の `AVAudioSessionTypes.h` の DuckOthers の説明）ので、戻すには一度止める。
  - 切り替えにしくじっても走りは止めず、声はそのまま鳴らし、記録に残す。後ろ（画面を消している）でも、混ぜる種類なら動かせる見込み（バックグラウンドの `audio`・位置情報・Bluetooth で起きている。実機で未確認）。
- 罠：アプリの中のウェブの画面で音を鳴らすと、ほかのアプリの音を止める見込み（2026-12-03 本人の iPhone 12 mini・iOS 27.2.1：Brave で YouTube を流したまま腰スマホを始めると、声のときに止まった。
  ネイティブの音は前から `mixWithOthers` だった）。原因の見込み（実機では未確認）：ホームの「はじめる」が、ウェブの `unlockVoice()`（`navigator.audioSession.type = 'playback'`・AudioContext・audio 要素・読み上げ）を動かしていた。
  WebKit は `audioSession.type = 'playback'` を混ぜない `AVAudioSessionCategoryPlayback`（`mixWithOthers` なし）にし（WebKit の `MediaSessionManagerCocoa.mm`・`AudioSessionIOS.mm`）、WKWebView の音は別の入れ物で鳴るので、アプリの側の `mixWithOthers` は効かない（WebKit の bug 167788 など）。
  だからアプリの中（`nativeHost()`）では、`unlockVoice`・`preloadVoice` は何もせず、`speak`・`stopVoice`・メトロノームはアプリの側に頼む（`src/core/nativeSound.ts`）。
  話しているか（`voiceBusy`・`voicePending`）は、アプリの側からの知らせ `sound`（話している・待っている・メトロノーム）で決める（カメラ版の直立の基準は、言い終えてから測るため）。
  ウェブの画面に音を足すときは、アプリの中でもネイティブに頼む形にする。

### テスト用のページ /lab/ と、確かめ用のもの

- `/lab/` は、`RFC_SHOW_LAB=YES` で作ったアプリ（`build.sh` の `sim`・`device`。既定で YES）だけに入れる。ホームの下に「テスト用のページ」を出し、`/lab/` の「アプリ」から `/` へ戻る。開発用のアプリ（`/lab/` を入れたもの）は、いつも `/lab/` で開く（2026-12-16 本人「開発段階なので、基本的に /lab/ の走りに」）。App Store に出すアプリは、前に開いていたページで開く。
- App Store に出すアプリ（`RFC_SHOW_LAB=NO`。Xcode のプロジェクトの既定）は、`Info.plist` の `RFCShowLab` が NO になり、ホームに入り口を出さず、`/lab` へ行くのも止め、作るときに `web/lab/` を束から除く（ビルドの段「出すアプリの束を整える」＝`release-web.sh`）。テストの機能をふつうのアプリに出さない決まり（`CLAUDE.md`）と、隠れた機能を禁じる審査の決まりのため。
- 確かめ用の起動の引数（`-selfcheck`・`-replay`・`-autostart`・`-page`・`-fakeMotion` など）と、Mac の Safari から中を見る `isInspectable` は、Debug で作ったアプリ（シミュレータ）だけ。`device` は Release で作るので入らない。
- `/lab/` の腰スマホの走り（答えつきの記録・崩しの撮影・開発中の機能）では、つながっているセンサーを、腰スマホとは別の記録（`sensor-log-…`、`with: 'phone'`）に残す（2026-12-09。それまでアプリの中ではウェブの道にしかなく、センサーの記録が取れなかった）。
  - 決めはウェブの走る画面（`PhoneLive.tsx`）と同じ：センサーが1つでもつながっていれば記録する。答えつきの記録は震わせない、ほかの走りは震わせる。模擬データでは記録しない。声と2つの立ち方の案内はない。
  - 作り：ウェブの画面が `start` に `sensors`（震わせるか・localStorage の写し・レベル）を付けて頼み、`RunEngine.swift` が先に `SensorEngine.startAlong` で記録を始めてから（同じ時計＝腰スマホの始めた時刻と `epochMs`）、腰スマホの計算に `sensorLogId` を渡す。
    腰スマホの計算（`phone/native/core.ts`）は events に `sensor:log <id>` を書き、区間の印（`protocol:…`・`kind:drill:…`）を `markCopier` で拾って1/4秒ごとと終わりに返し、`RunEngine` が `SensorEngine.mark` で写す。結果の `sensorLogId` にも入れる。
    センサーの計算は `sensor/native/core.ts` の「腰スマホといっしょ」（`alongPhone`）。位置・腰のスマホの値・声は使わない（腰スマホの側が受け持つ。画面を消しても起きているのは、腰スマホの位置情報と Bluetooth のため）。
  - 終えると、センサーの記録を書き終えて（20秒で見切る）から、腰スマホの終わり（`finished`）をウェブの画面に知らせる。ウェブの画面は両方を入れ物に入れて送り、結果の画面のセンサーのずれの知らせ（`SlipNote`）もセンサーの記録を読める。
  - 走る画面の「記録するセンサー ◯個」は、アプリの側の記録が引き継いだ数（知らせ `sensorHud`）。アプリの側から届くまでは、ウェブの画面がつないでいる数。
  - 開き直したウェブの画面は、腰スマホの走る画面に戻る（いっしょの記録はセンサーランの画面に戻さない）。
  - `RFCShowLab` が NO のアプリ（出すアプリ）では、ネイティブの側でも受けない。
- トレッドミルの腰スマホ（`/lab/` だけ）で位置情報を「画面を消しても続けるためだけ」に使うのは、`/lab/` のあるアプリだけ。出すアプリでは、外の走り（腰スマホ・センサーラン）だけで位置情報を使う。
- `PrivacyInfo.xcprivacy`：追跡なし、理由を書く決まりのある API は UserDefaults（CA92.1）と systemUptime（35F9.1）。集めるデータの種類はなし（App Store に出すアプリは記録を送らない。2026-12-19）。開発用のアプリを TestFlight などでほかの人に配るなら書き直す。
- アイコンは、二重の丸と上下の線の印（`--accent` の色・`--bg` の地）を 1024 の四角にしたもの（`Assets.xcassets/AppIcon.appiconset`）。前はホームの左上にも同じ印を出していた（2026-12-25 に外した。見た目の決まりは `src/index.css` の先頭）。

### App Store に出すアプリの形（2026-12-19 本人の決め）

最初に出すのは、腰スマホだけ・日本語だけ・声はピッチと腰の沈み・記録を端末の外に出さない形。見分けは `RFCShowLab`（NO が出すアプリ）だけで、ウェブの画面では `src/core/appShape.ts`（`window.__rfcApp.lab` が false なら `storeApp`）。

| こと | 出すアプリ | どこで |
|---|---|---|
| ホーム | 腰スマホだけ。走り方を選ぶボタン・センサーの枠・テスト用のページ・フォームの見方（カメラ版の説明がほとんどのため）は出さない。いちばん上の説明は1文だけ（`MODE_NOTE`。ほかの形と同じ文で、1文・50字までをテストで見る）で、すぐ下に「なぜ、この2つ？」の1行を置く（ウェブ・開発用のアプリの腰スマホも同じ）。基準値のつまみと身長は「設定」の1行にたたみ（ウェブ・開発用のアプリも同じ）、「スマホの位置」は出さない（記録を端末の外に出さないので、選んでも何も変わらない）。2026-12-21 本人の指摘「説明文が多くて使いづらい」を受けて。いちばん下に「プライバシーポリシー」（公開先の https の `/privacy/` を Safari で開く。ウェブと開発用のアプリにも出す） | `src/screens/homeParts.ts`、`src/ui/Privacy.tsx`、`src/core/site.ts` |
| 「なぜ、この2つ？」の画面 | 足の回転と腰の沈みから直す理由（絵・研究1つ・アプリでの見方）と、段階（腰スマホ → トレッドミル）を先に見せ、ほかの研究・モデルの作り方・使っているデータはたたむ。中身もたたむ所も、ウェブ・開発用のアプリ・紹介サイト（`/why/`）と同じ。違うのは、段階に「いまのアプリ」「ウェブ版」の印を出すことと、フォームの見方へのリンクを出さないこと（リンクは論文だけで、Safari で開く）。書いてはいけない言葉（「最も重要」「効率が上がる」など、研究が示した関係より強い言い方）は `why.test.tsx` で見る | `src/why/`（文は `content.ts`、出し分けは `Why.tsx` の `place`） |
| 走る画面 | 確かめ用の印（センサーの回数・ジャイロ・GPS の速さ）と、ピッチの枠の「（仮）」「基準はまだ」を出さない（走る人には意味が伝わらないため。2026-12-21 本人の指摘「説明文が多くて使いづらい」を受けて）。残す印は「画面を消しても測ります」だけ。値が届かない・位置情報がない・速さで判定を止めた、は今までどおり言葉の枠で知らせる。走り始めの値は、どの形でも「走り始め ◯ 歩/分」と書く（設定の「基準値」と同じ言葉にしない） | `src/modes/phone/screens/PhoneLive.tsx` の `diag` |
| 声 | ピッチと腰の沈み（ウェブ・開発用のアプリと同じ。2026-12-21 本人の決め）。どのくらい崩れたら言うかはホームの「設定」の中の2つのつまみで動かし、`RunEngine.swift` が `cueSteps` で計算に渡す | `src/modes/phone/session.ts` の `PHONE_VOICED`、`params.ts` の `cueLine`、`screens/CueSetting.tsx` |
| 送らない | 手で入れた鍵があっても送らない（順番待ちに入れず、送る画面も出ない）。アプリの側も `/api/…` の中継を止める | `src/core/upload/uploads.ts` の `getUploadKey`、`WebHost.swift`（`blockApi`） |
| 字の形 | Google Fonts を読まない。数字の Barlow Condensed（SIL OFL 1.1、約0.3MB）だけ `fonts/` から入れ、日本語は端末の字（Hiragino Sans）。束に Google Fonts の読み込みが残っていたら作るのを止める | `ios/RunFormCoach/fonts/`、`release-web.sh` |
| 束 | `web/lab/`・`web/mediapipe/`・`web/models/` を除く（作ったアプリ 60MB → 12MB、シミュレータの Debug で測った） | `release-web.sh` |
| Info.plist | カメラ・マイク・Bluetooth の許可の文と、書類のフォルダを見せる印（`UIFileSharingEnabled`・`LSSupportsOpeningDocumentsInPlace`）と、`UIBackgroundModes` の `bluetooth-central` を消す（location・audio は残す）。`ITSAppUsesNonExemptEncryption` は NO（どちらのアプリも） | `release-plist.sh`、`Info.plist` |
| アプリの側 | `bt-shim.js` を入れず、`bt`・`sensorStart` の頼みを断り、カメラの許可を出さない（許可の文がないまま使うと落ちるため） | `WebHost.swift` |
| 位置情報 | 外の走りだけ（前から） | `RunEngine.swift` |

- Xcode のビルドの段「出すアプリの束を整える」が `release-web.sh` と `release-plist.sh` を呼ぶ。`RFC_SHOW_LAB=YES` では何も変えず、同じ作り先で NO のあとに YES で作っても、除いたもの・消したものが戻る（シミュレータで確かめた）。

## 作る・入れる

```
./ios/RunFormCoach/build.sh sim      # シミュレータ（起動しているもの）に入れる（Debug）
./ios/RunFormCoach/build.sh device   # ケーブルでつないだ iPhone に入れる（Release。/lab/ あり）
./ios/RunFormCoach/build.sh web      # アプリに入れるウェブの束（ios/RunFormCoach/web/）だけ作り直す
RFC_SHOW_LAB=NO ./ios/RunFormCoach/build.sh device   # /lab/ なし（出すアプリと同じ形）で入れる
```

- どれも先に `npm run build` を流し、`web/` を作り直す（`web/` は作ったものなのでリポジトリに入れない）。計算の JS（`phone-core.js`・`sensor-core.js`）と `bt-shim.js` は `js/vite.config.mjs` で作り、`jsc-prelude.js` は写す。
- iPhone の署名は、有料の登録（Apple Developer Program）をしたチーム（チームの ID は鍵束から読み、表示しない）。開発用のアプリの ID は `dev.runformcoach.app`。2026-12-21 に見た開発用のプロファイルの期限は 2027-12-17（前の無料のチームのときは7日で開けなくなった）。
- `BUILD=<番号> ./ios/RunFormCoach/build.sh store`：App Store に出すアプリ（`/lab/` なし・Release。版は `VERSION`、既定は次に出す 1.1）を作り、配る用の署名で `.ipa` に書き出す（`$OUT/store/`）。ID は `com.monworks.runformcoach`（開発用と別。App Store に上げたあとは変えられない）。ここでは上げない。上げるときは `DEST=upload` を付ける（本人の OK のあと。同じ番号では2回上げられないので `BUILD` を増やす）。
- 初めてのときは iPhone の「設定 → 一般 → VPNとデバイス管理」で開発元を信頼する。
- 許可：位置情報（走り始めたとき。「Appの使用中は許可」）・Bluetooth（センサーをつなぐとき）・カメラ（トレッドミル）・動き（聞かれたら許可。腰スマホの走りで気圧計を使うので、「モーションとフィットネス」を聞かれるはず。実機で確かめていない）。

### シミュレータで確かめる（動きのセンサー・カメラ・Bluetooth はない）

起動の引数で、ウェブの画面を触らずに走りを始め、確かめの記録を書類のフォルダに書く。

```
SIM=<シミュレータの id>
xcrun simctl privacy $SIM grant location dev.runformcoach.app
# 腰スマホ：模擬の走り（10倍）。45秒で終える
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -autostart run -autoSim 10 -autostopSec 45
# 腰スマホ：答えつきの記録（そのままの速さ）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -autostart lab -autoSim 1 -autostopSec 85
# 腰スマホ：記録した書き出しを流し直す（ファイルはアプリの書類のフォルダに replay.json として置く）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -replay replay.json -autostart run -autoSim 20 -autostopSec 108
# /lab/ の答えつきの記録＋いっしょに記録するセンサー（センサーなし＝Bluetooth がないので数は 0。区間の印が写るか・2つの記録がつながるかを見る）。模擬データでは記録しないので、作り物の動きの値で
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page /lab/ -autostart lab -fakeMotion YES -autoSensors YES -autostopSec 75
# センサーラン（センサーなし。腰のスマホの値は作り物）。75秒で終える
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -autostart sensor -fakeMotion YES -autostopSec 75
# ウェブの画面の口（secure context・getUserMedia・wakeLock・navigator.bluetooth の代わり）を見る／Bluetooth の頼みが BLEHub まで届くか
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -probe YES -btCheck YES
# スロー分析（骨格の推定）：書類のフォルダの動画を /lab/ の「スロー動画」に入れる（-videoCheck は「動画で試す」）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page /lab/ -slowCheck clip.mp4 -checkSec 90
# ウェブの画面からの声の頼み（say を2つ続けて。2つ目はファイルのない言葉＝端末の読み上げ）がネイティブで鳴り、audio:duck → audio:unduck と音の知らせ 'sound' がウェブの画面に届くか
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -sayCheck YES
# confirm の画面・/lab/ のファイルの入れ口の選ぶ画面が出るか（画面を撮って見る）
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page / -panelCheck YES
xcrun simctl launch $SIM dev.runformcoach.app -selfcheck YES -page /lab/ -fileCheck YES
```

- 書類のフォルダ（`xcrun simctl get_app_container $SIM dev.runformcoach.app data` の `Documents/`）に、`app-check.jsonl`（鳴らした声・ウェブの画面とのやりとり・確かめの結果）と、
  `check-<記録の id>.json`（ウェブの入れ物に入った記録を、Mac へ送るのと同じ形で書き出したもの）ができる。`/__check/<名前>` で書類のフォルダのファイルをページから読める（`-selfcheck` のときだけ）。
- シミュレータでは `/api/…`（記録を送る口）を止めてある（503）。`-checkProxy YES` か `-allowApi YES` のときだけ通す。罠：止めている間に入った記録（開発用のアプリは `/` で走った記録も）は送る順番待ちに残るので、通したときにまとめて本物の送り先（Vercel Blob）へ送られる。シミュレータで通すのは、順番待ちが空のときだけ。
  （2026-12-02 に、止める前の `-page /lab/` の確かめで、模擬の記録が2本送られた：`rfc-phone-20261202-1933_phone-log-1796207613226`・`rfc-phone-20261202-1935_phone-log-1796207700166`。`device.sim` が 10・20）
- 罠：起動の引数に JSON（`{…}`）を渡すと、設定の値として読まれて文字列にならない。だから短い名前で渡す。
- シミュレータの結果で「画面を消しても動く」とは言わない（後ろに回ったときのふるまいが実機と違う）。

## 本人が実機で確かめること

### 腰スマホ（外・ウエストポーチ・画面を消す）

1. アプリを開き、「腰スマホ」で「はじめる」。位置情報を聞かれたら「Appの使用中は許可」。
2. 画面に「画面を消しても測ります」、センサーの回数（100回/秒前後）、GPS が出るのを見る。
3. 画面を消してポーチに入れ、外を走る。声（走り出しの「始めます」）が聞こえるか。ピッチが落ちたとき、ピッチの声とメトロノームが鳴るか（3分の基準ができてから）。
4. 取り出してロックを外し、ピッチが出ているか。長押しで終え、結果の画面が出るか。
5. Mac で `npm run logs`。events の `app:background` から `app:active` の間に、生の値が 100回/秒前後で途切れずにあるか。
6. 下り坂のある道なら、events に `baro:on` があり、`baro` に高さが入っているか（`npm run grade` の「気圧計の高さの変わり」）。下り坂でピッチの声を止めるかを決めるのに要る（`sim/plan-phone-bath.md` の「直したこと 7」。2026-12-24）。

### トレッドミル（カメラ）

1. 「トレッドミル」で「はじめる」。カメラの許可を聞かれたら許可する（初めの1回）。傾きセンサーの許可が出たら許可。
2. 映像と骨格の線が出るか、画面が消えないか（自動ロックより長く置く）、声が聞こえるか、2つの立ち方から走り出しまで進むか。
3. 終えて結果の画面が出るか。

### センサー（つなぐ・震える）

1. ホームの「センサーをつなぐ」→「まとめてつなぐ」。Bluetooth の許可を聞かれたら許可。アプリの選ぶ画面にセンサー（名前が AdaDFU のものも）が出るか。選んで、正しい場所の枠につながるか（型番で決まる）。
2. 2回目からは、選ばずにつながるか（アプリを開き直して「まとめてつなぐ」）。
3. 「試す」などで震えるか（振動の書き込み）。

### センサーラン（外・ウエストポーチ・画面を消す）

1. センサーをつないでから「センサーラン」で「はじめる」。画面の「センサー ◯個」が、つないだ数と合うか（引き継ぎ）。
2. 画面を消してポーチに入れ、2つの立ち方の案内の声が聞こえるか。走り出して「始めます」、崩したときに震えるか。
3. 長押しで終え、結果の画面が出るか。`npm run logs` で記録が届くか。events の `app:background` の間に、センサーの値（`sensors.blocks`）と腰のスマホの値（`sensors.waistRaw`）が途切れずにあるか、`sensor:gap` が出ていないか。

### /lab/ の答えつきの記録＋センサー（外・ウエストポーチ・画面を消す）

1. `/lab/` の下の枠で、センサー（頭の並びなら額・胸・帽子〔えり〕・両足首）をつなぐ。並びを選んで「はじめる」。
2. 走る画面に「記録するセンサー ◯個（震えません）」が出て、数がつないだ数と合うか。
3. 画面を消してポーチに入れ、区間の声どおりに走る。センサーが震えないか（答えつきの記録は震わせない）。
4. 長押しで終え、結果の画面が出るか。`npm run logs` で、腰スマホの記録（`rfc-phone-…`）とセンサーの記録（`rfc-sensor-…`）が両方届くか。
5. 腰スマホの記録の events に `sensor:log <id>` があり、その id のセンサーの記録の events に `protocol:…` の印が腰スマホと同じ時刻（0.01秒まで）で入っているか。
   センサーの記録の `sensors.blocks` が、`app:background` から `app:active` の間も途切れずにあるか（`sensor:gap` が出ていないか）。

- 署名の期限（上の「作る・入れる」）が切れると開けなくなる。そのときはケーブルでつないで `./ios/RunFormCoach/build.sh device`。

## 確かめたこと・まだのこと（2026-12-02）

確かめたこと（シミュレータ iPhone 18 Pro・iOS 27.2 と、Mac の上のテスト）：

- 腰スマホ：計算の束が DOM のない JS の場所で動く。ウェブの走る画面と同じ順で `PhoneRun` を動かしたものと、アプリの計算のかたまりをつなぎ直したものが同じ（`src/modes/phone/native/core.test.ts`。包み方で値を落としていないことの確かめ）。模擬の走り・答えつきの記録・本人の 11-09 の記録の流し直し（基準のピッチ 170.71、Mac で直接 170.72）。記録の時計を「アプリを開いてからの秒」に変えたあとも、模擬の走りの記録がウェブの入れ物に入った（`clock.perfMs` が小さい値になる）。
- ホーム：3つの走り方・センサーの枠・テスト用のページの入り口が出る（画面を撮って見た）。
- カメラ：アプリのページで `isSecureContext` が true、`navigator.mediaDevices.getUserMedia` がある（本物のカメラは開いていない）。`/lab/` の「スロー動画」に横から撮ったトレッドミルの動画（10秒）を入れ、アプリの中で骨格の推定が動き、接地 22回・ピッチ 171歩/分が出た（同じ動画の前の目安は 169.4。測り方が違うので、合っているとまでは言えない）。「動画で試す」は流れて終わり、エラーは出なかった（10秒では結果が作られずホームに戻った。理由は確かめていない）。
- Bluetooth：`navigator.bluetooth` の代わりが入り、`getDevices`・`requestDevice` の頼みが BLEHub まで届いて返事が戻る（シミュレータには Bluetooth がないので「この端末は Bluetooth を使えません」で断られる）。作り物の相手（`src/modes/sensor/native/fakeBle.ts`。BLEHub の決まりを写したもの）で、`ble.ts` の「つなぐ」「まとめてつなぐ」・値の受け取り・振動の書き込み・切れたあとのつなぎ直しが通る（`btShim.test.ts`）。
- センサーラン：作り物の相手で、胸を引き継ぎ・値と腰のスマホと位置を記録・60秒ごとにファイルへ・終わりの言葉・変わった localStorage を返す（`native/core.test.ts`）。作った `sensor-core.js` を前置きと一緒に node の何もない場所で動かし、同じ流れが通った（これで `btoa` が JavaScriptCore にないのが見つかり、前置きに足した）。シミュレータで、センサーなしのセンサーランを 75秒（JavaScriptCore の時計・待ち・位置・腰の値・声の案内・60秒の書き出し・終わり・ウェブの入れ物に入って結果の画面）。
- `confirm` がネイティブの画面で出る、`/lab/` のファイルの入れ口で iPhone の選ぶ画面（写真ライブラリ・写真またはビデオを撮る・ファイルを選択）が出る（画面を撮って見た。選んで入れるところまでは押していない）。
- 出すアプリの形（`RFC_SHOW_LAB=NO`・Release）で作ると、`web/lab/` が束になく、`RFCShowLab` が NO。

App Store に出すアプリの形（2026-12-19。シミュレータ iPhone 17e・iOS 27.2 の Debug と、Mac の上のテスト）：

- `RFC_SHOW_LAB=NO` で作ると、束に `lab/`・`mediapipe/`・`models/` がなく、Google Fonts の読み込みがなく、`index.html`・`theory/index.html` が `fonts/fonts.css` を読む。Info.plist にカメラ・マイク・Bluetooth の許可の文と `bluetooth-central` がなく、`ITSAppUsesNonExemptEncryption` が NO。同じ作り先で YES に作り直すと、全部戻った。
- ホームは腰スマホだけ（画面を撮って見た。数字は Barlow Condensed で出た）。
- （12-19、腰の沈みの声を出すアプリに足す前）接地が線を越える模擬の値（4分ふつう → 同じピッチで上下動 9 → 7cm を90秒）を `-replay` で流すと、出すアプリは「腰が沈んで…」を言わず（接地の増えは最大 22% まで記録に入った）、開発用のアプリは2回言った。
- 2026-12-21（シミュレータ iPhone 17）：出すアプリの形で同じ模擬の値を流すと「腰が沈んで…」を言い、音声ファイルで鳴った。ホームのピッチと腰の沈みのつまみの段が、走りの始めに `cueSteps` で渡り、使った線が記録の `cueLines` に残った（左の端・右から2つ目：4%・14.25%、ふつう：5%・12%）。ピッチを約4.5% 落とす模擬の値では、左の端（4%）はふつう（5%）より8秒早く言い、右の端（8%）は言わなかった。
- 2026-12-21：`build.sh store` で Archive から `.ipa`（9.5MB）まで作れた。中を開けて見た：版 1.0（1）、`com.monworks.runformcoach`、配る用の証明書、`RFCShowLab` が NO、許可の文は位置と動きだけ、後ろの動きは location と audio だけ、`web/lab`・`mediapipe`・`models` なし、`licenses.txt` あり。
- 出すアプリの形は、実機では確かめていない。

/lab/ の腰スマホの走りでセンサーもいっしょに記録する（2026-12-09。シミュレータ iPhone 18 Pro・iOS 27.2 と、Mac の上のテスト）：

- 腰スマホの計算が、区間の印（`protocol:…`・`kind:drill:…`）を記録の events と同じ並び・同じ時刻で、もれなく1回ずつ返す。`sensor:log <id>` と結果の `sensorLogId` が入る。センサーの記録がないときは何も返さない（`phone/native/core.test.ts`。印を返すところを壊すと赤くなるのを見た）。
- センサーの計算の「腰スマホといっしょ」：渡した時計のまま・`with: 'phone'`・写した印が入る・声（終わりの言葉も）・ベルト・腰のスマホの値・`phase:sensorRun` がない・`SensorRunner` に震わせない（`haptic: false`）を渡す（`sensor/native/core.test.ts`。3か所をそれぞれ壊して赤くなるのを見た）。
- シミュレータで、答えつきの記録を作り物の動きの値で 75秒（`-autoSensors YES`）：2つの記録の `clock` が同じ、センサーの記録の events に `kind:drill:lab:base`・`protocol:jump1:start`…`protocol:stopped` が腰スマホの記録と同じ時刻（0.01秒に丸めたもの）で入った。センサーの記録を書き終えてから `finished` が出て、2本ともウェブの入れ物に入った。Bluetooth がないので、センサーの値そのものは入っていない（つながった数 0）。
- 出すアプリの形（`RFC_SHOW_LAB=NO`）では、同じ頼みでもセンサーの記録を始めない。センサーラン・腰スマホの模擬の走りは前と同じに動いた。
- アプリのウェブの画面に `navigator.share` があり、ファイルを渡せる（`canShare` が true。/lab/ の「記録を書き出す」が共有の画面で出る見込み。押しては確かめていない）。
- ウェブの画面がセンサーをつないだうえで `sensors` を付けて頼む道は、シミュレータではセンサーをつなげないので通していない。

まだ確かめていないこと（実機でしか分からない）：

- /lab/ の腰スマホの走りで、本物のセンサーの値がセンサーの記録に入るか、画面を消しても途切れないか、答えつきの記録で震えないか（上の「/lab/ の答えつきの記録＋センサー」）。

- 本物のセンサーにつながるか、選ぶ画面に出るか（センサーがサービス 0xFFE0 を広告に入れているかは、Bluefy で絞れていたことからの見込み）、震えるか、6個同時に通知が届くか。
- センサーランで画面を消して、Bluetooth の値・振動・声・記録が続くか（`bluetooth-central` と位置情報で起きている見込み）。
- カメラが実機で開くか、骨格が毎秒何コマ取れるか、傾きセンサーが届くか、画面が消えないか。
- 腰スマホを実機で画面を消して走ること（前からのまま）。Core Motion の加速度の符号が Safari と同じか。
- 長い走り（1時間より長い）でのメモリと電池。
- ほかのアプリの音（Brave の YouTube）が、声の間だけ下がって止まらないか（2026-12-03 に作り直した。シミュレータでは、声の前後に audio:duck・audio:unduck が出て、しくじりがないことだけ確かめた。ほかのアプリの音はシミュレータで鳴らせず、下がったか・止まらなかったかは見ていない）。記録の `audio:duck other:1` → `audio:mix other:1` なら、声のあともほかのアプリが鳴っていた。画面を消した後ろでも切り替えにしくじらないか（`audio:duck:error`・`audio:mix:error` が出ないか）。
