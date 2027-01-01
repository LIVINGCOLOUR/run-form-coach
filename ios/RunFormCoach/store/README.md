# App Store に出す文と欄

App Store Connect の説明文・スクリーンショット・プライバシーの欄を触る前に読む。パスはリポジトリのいちばん上から。
最初の版は「腰スマホだけ・日本語だけ・日本だけ・無料」（2026-12-19 本人の決め）。声はピッチと腰の沈み（12-19 の「ピッチだけ」から、2026-12-21 に本人が変えた）。上下動・ブレーキ・左右差・気圧計の高さは、記録するか走ったあとに見せるだけ。
審査で止まりそうなところと出典は `docs/ios-appstore.md`。この文書は、Mindstella（`~/Developer/Seiza/apps/keisaku/store/README.md`、2026-12-17 に審査へ）の形にそろえた。

## いまの状態（2026-12-30）

**1.1（6）を公開した。** 2026-12-29 16:16 に審査へ出し、12-30 の朝に通り、同じ日に本人が公開のボタンを押した。17:06 に管理画面で「1.1 配信準備完了」（1.1 が配信の版）を見た。2027-01-01 に Apple の公開の検索の口（iTunes Lookup、日本）で、版 1.1（更新 2026-12-30）が出ているのを見た。ビルドは 12-29 の 09:33 に TestFlight に上げ、本人のグループに入っている。 本人の決め（2026-12-29）：「位置情報がない時は声でも知らせるのは追加して。テスト〔本人の走り〕を待たず更新したい」。

- 1.0 から変わること：画面の見た目と説明（1.1（4）と同じ）、位置情報の許可がないことを走り出す前に声でも言う（`phoneNoLocation`）。**声をかける決まりは 1.0 のまま**（ピッチ 5%・腰の沈み 12%、坂は見ない）。
- 坂の見分けと腰の沈みの 5% は、坂の走りで確かめたあとの版（1.2）で出す。その形で先に上げた 1.1（5）は、審査に出さない（枝 `phone-downhill-pitch`）。
- 上げる前に見た：束の版・名前・許可の文・後ろの動き・`RFCShowLab` NO。`web/` 195 ファイルは、シミュレータで動かしたものと同じ。シミュレータで、位置情報を断ると新しい声が鳴り、許可すると鳴らない。実機では見ていない。
- 出す前に管理画面を開き直して見た：ビルド 6、新しいスクリーンショット5枚、手動で公開、サインイン不要。プロモーション・説明・新機能・審査のメモは、この文書と同じ字の並び（SHA-256 の頭16桁が同じ）。
- 「このバージョンの新機能」：
  > 画面を見やすくしました。
  > 位置情報の許可がないときは、走り出す前に声でも知らせます。
  > 声をかける決まりは前と同じです。

### 前の状態（2026-12-26）

**次の版 1.1（4）を、2026-12-26 07:58 に TestFlight に上げた（内部テストの本人だけ。審査には出していない）。** 本人の OK（「画面の直しだけを入れた 1.1 を作って、TestFlight に上げていいですか」→「はい」）のあと。

- 1.1 で変わるのは画面だけ：見た目の4つの直しと、短くした説明（`d992c67`）、アプリの中の「なぜ、この2つ？」のページ（`4d51bdf`・`ebf085c`）。声をかける決まりは 1.0 と同じ（ピッチ −5%・腰の沈み +12%。腰スマホの計算 `web/phone-core.js` が、1.0（3）のコミット `b960bb8` から作り直したものと1バイトも違わない）。腰の沈みの +5% と坂の見分けは、下り坂の走りで確かめてから、そのあとの版で出す。
- 上げる前に束を開けて見た：版 1.1（4）、`RFCShowLab` が NO、許可の文は位置と動きだけ、後ろの動きは location と audio だけ、`web/lab`・`mediapipe`・`models` なし。`web/` は、シミュレータ（iPhone 17）で模擬の走りを通して見たアプリのものと同じ（194 ファイル）。設定と「なぜ、この2つ？」は、同じ `web/` を幅 375・320 のブラウザで見た。
- 上げたあと、TestFlight に届いたところは管理画面で見ていない（サインインが切れていた）。1.0（3）のときは、上げて5分で、何もしなくても本人のグループに入った。
- 本人が iPhone で見て OK なら：GitHub → main（ウェブ版も同じ画面になる）→ App Store Connect に 1.1 の欄を作る（「このバージョンの新機能」・新しい画面のスクリーンショット5枚・ビルド 4・手動で公開）→ 審査 → 承認のあと、本人の OK で公開。
- かかる時間（Apple の文書で 2026-12-26 に見た）：審査は、少なくとも半分が24時間以内、9割が48時間以内。手動で公開したあと、ストアに出るまで最大24時間。1.0 は、出してから公開まで約30時間だった（公開のボタンを押すまでの時間も入る）。


**1.0 が日本の App Store で公開中**（ https://apps.apple.com/jp/app/id6850218861 ）。Apple の公開の検索の口（iTunes Lookup）で 2026-12-24 に見た：版 1.0、出た時刻は 2026-12-23 07:40（日本時間）、無料、iOS 16.0 以上、評価 0 件。本人も自分の iPhone にダウンロードした。
審査に出したのは 1.0（3）（2026-12-22 01:25 に出し直し）。「手動で公開」にしてあり、審査のあとに本人が公開した（2026-12-24 本人）。

- 1.0（3）は、説明文を減らした画面：ホームの説明を1文に・設定を1行にたたむ・出すアプリは「スマホの位置」を出さない（`2943ed0`）、走る画面の確かめ用の印を外す（`5334776`）、結果の目安の数字と断り書きを「くわしく」へ（`b960bb8`）。2026-12-21 本人の指摘「説明文が多くて使いづらい」を受けたもの。12-22 00:55 に TestFlight に上げ、本人が自分の iPhone で見て OK を出した（01:06「いい感じだね。差し替えておいて」）。
- 差し替えで合わせたもの：ビルドを 2 から 3 へ／説明文の「ホームのつまみで変えられます」→「ホームの「設定」で変えられます」／審査の人へのメモ（つまみは「設定」の中にある・「はじめる」は送らなくても見える）／スクリーンショット5枚を 1.0（3）の画面で撮り直した。
- 出し直す前に管理画面で見たこと：ビルドが 3、スクリーンショットが新しい5枚、説明文・プロモーション・審査のメモがこの文書と同じ字の並び（SHA-256 の頭16桁が同じ）、手動で公開、サインイン不要。
- これまで：12-21 22:50 に 1.0（1）を出し、設定の言葉を直すために取り下げた。23:26 に 1.0（2）を出し、説明文を減らすために 12-22 の 01 時すぎに取り下げた（「審査待ち」の間は、取り下げないと新しいビルドを出せない＝管理画面の表示）。

App Store Connect にアプリを登録した（Apple ID 6850218861、SKU `runformcoach-ios`）。名前はそのまま通った。

- 入れて保存した：名前・サブタイトル・プロモーション・説明・キーワード・サポートの URL・プライバシーポリシーの URL・カテゴリ（ヘルスケア／フィットネス）・年齢制限（9+）・値段（無料）・国（日本だけ）・Mac と Vision Pro で配らない・審査の人へのメモ・サインイン不要・手動で公開・スクリーンショット5枚（medium）・ビルド 1.0（3）。
- プライバシーの答えは「データの収集なし」で公開した。
- TestFlight の内部テストに本人だけを招待した。
- プライバシーポリシーのページは PR #3 で公開した（開けることを確かめた）。著作権と審査の連絡先は Mindstella と同じもの。コンテンツ配信権は「第三者のものは含まない」（本人の答え）。
- していない：出した版（1.0）を実機で走る確認（本人の決めで省いた）。

## 決まり

- **審査に出す前に、出す版を TestFlight で本人が自分の iPhone で見る**（2026-12-22）。1.0 は、出したあとに本人が iPhone で見て、2回直しが出た（設定の言葉、説明文の多さ）。シミュレータの絵と文書では気づけなかった。画面の説明文は、出す形・スマホの幅で開いて字数を数える（ホームのいちばん上は1文・50字まで＝`src/screens/homeParts.test.ts`）。
- 字数の上限（Mindstella の文書に、2026-12-11 に Apple の App information・Platform version information で確かめたとある。こちらでは読み直していない）：名前30字・サブタイトル30字・プロモーション170字・説明4000字・キーワード100バイト（日本語は1字3バイト）。
- キーワードは1つ3文字以上にした（Apple の説明は「2文字より長い」。日本語の2文字が通るかは確かめていない＝Mindstella と同じ）。
- 書くのは、起きていること（「ピッチが落ちたら声で知らせる」）と測り方だけ。けがの予防・治療・「フォームが良くなる」・正確さは書かない（審査の決まり 1.4.1・2.3.7。`docs/ios-appstore.md` の 2-3）。測り方と、医療機器ではないことは説明文に書く。
- 出すアプリにない機能（トレッドミルのカメラ・センサーラン・ピッチを上げる練習・フォームのテスト）は書かない（2.3）。
- 腰の沈みは、腰の高さではなく接地の割合から見ているので、説明文でそう書く（猫背などでも同じ値が上がる。`src/modes/phone/params.ts` の `PHONE_LIMITS.contact`）。
- 記録の中身を変えたら（`src/modes/phone/log.ts`）、ここと `public/privacy/index.html`・`ios/RunFormCoach/RunFormCoach/PrivacyInfo.xcprivacy` を同じ変更で直す。

## 名前（30字まで）

ランフォームコーチ：ピッチの声かけ

<!-- 17字。ホームの画面の名前（Info.plist の CFBundleDisplayName）は「ランフォームコーチ」のまま -->

## サブタイトル（30字まで）

スマホを腰に付けて、外を走るだけ

## プロモーション（170字まで）

スマホを腰のポーチに入れて、外を走るだけ。走り始めの自分よりピッチ（1分あたりの歩数）が落ちたり、腰が沈んだりしたままになると、走っている最中に声で知らせます。画面は消したままでかまいません。

## 説明

スマホを腰のベルトかウエストポーチに付けて、外を走る。
ランフォームコーチは、走っている最中のピッチ（1分あたりの歩数）と腰の沈みを見て、崩れたままになったら、その場で声で知らせます。

■ 走っている最中に、声で知らせる
走り始めの数分で、その日のあなたのピッチを測ります。そこから5%以上落ちた状態が続くと（どのくらい落ちたら知らせるかは変えられます）、「足の回転が落ちています。小さな歩幅で、軽く刻んでください。」と一度だけ声で知らせ、そのあとは走り始めのテンポのメトロノームを短く鳴らします。ピッチが戻ったら止まります。

■ 腰の沈みも、声で知らせる
腰が沈むと、足が地面に着いている時間が長くなります。その割合が走り始めよりはっきり増えた状態が続くと、「腰が沈んで、足が地面に長く着いています。」と知らせます。どのくらい沈んだら知らせるかは、ホームの「設定」で変えられます。背中が丸くなったときなどにも、この声が出ることがあります。

■ 比べるのは、走り始めの自分
決まった数字ではなく、その日の走り始めのあなたと比べます。信号で止まったり、ペースを落としたりした間は、GPS の速さを見て判定を止めます。迷ったときは、声をかけない側にしています。

■ 身長を入れると（入れなくても使えます）
走り始めに1回だけ、ピッチを、体格と速さの目安（市民ランナーの研究の式）と比べます。目安よりはっきり少ないときだけ、声で知らせます。

■ 付け方の確認
スマホが腰ではなく、腕や手やポケットにあるように見えたら、腰のベルトに付けるよう声で知らせます。

■ 画面を消したままで
始めたら、画面を消してポーチに入れてかまいません。音楽など、ほかのアプリの音は止めず、声の間だけ小さくします。

■ 走ったあとに
ピッチの移り変わり、声なしで保てた時間を見られます。接地の長さ・上下動・着地のブレーキの、走り始めからの変化と、左右の接地の差の向きも見られます（上下動・ブレーキ・左右の差は、声では知らせません）。

■ 測り方
iPhone の動きのセンサー（加速度・ジャイロ）で腰の揺れを測り、1歩ごとの間隔からピッチを出します。速さは GPS で測ります。腰に付けたスマホの値を専用の測定機と比べた研究は見つかっていないため、数字は目安です。姿勢（猫背や頭の位置）は見えません。
医療機器ではなく、けがや病気の診断・治療・予防には使えません。痛みや体のことで気になるときは、医師に相談してください。

■ 記録
走りの記録は iPhone の中だけに残し、外へ送りません。アカウントはいりません。位置情報は、外を走っている間の速さを測るためと、画面を消しても測り続けるために使い、緯度・経度は記録に残しません。

■ 走るときは
周りの車や人に気をつけて走ってください。

<!-- 説明文のもと：ピッチの声・5%・5秒続いたら・メトロノーム・速さで止める・身長の目安（8%、Malisoux 2023）・付け方の確認は docs/phone-spec.md の機能1・2・4。声の言葉は同じ文書の「知らせ方」。
     ほかのアプリの音を止めないのは docs/ios-app.md の「音の種類」。走ったあとの画面は src/modes/phone/screens/PhoneResult.tsx（声なしで保てた時間・ピッチの推移・上下動・着地のブレーキ・接地の長さ・左右差）。
     未確認：別の係が出すアプリの形に直している最中。直したあとの結果の画面に、上の「走ったあとに」の項目が残っているかを見る（「良い走りの割合」も出ているが、言葉が強いので説明文には書いていない） -->

## キーワード（100バイトまで）

ランニング,ケイデンス,メトロノーム,マラソン,ジョギング,走り方,cadence

<!-- 97バイト。名前にある語（ラン・フォーム・コーチ・ピッチ・声かけ）は入れていない -->

## そのほかの欄

- 版：1.0。Bundle ID は `com.monworks.runformcoach`（開発用の `dev.runformcoach.app` と別）。どちらも `build.sh store` が入れる。
- カテゴリ：ヘルスケア／フィットネス（Mindstella と同じ）。2つ目は「スポーツ」の案（本人が決める）。
- プライバシーポリシーの URL：https://run-form-coach.vercel.app/privacy/ （`public/privacy/index.html`。2026-12-21 に公開した）
- サポートの URL：https://run-form-coach.vercel.app/privacy/#contact （連絡先のメールは Mindstella と同じ MonWorks のもの。2026-12-21 に本人に任された）
- 著作権：`2026 MonWorks`（Mindstella と同じ。個人の登録なので、販売元は本人の正式な名前になる＝`docs/ios-appstore.md` の 1）
- プライバシーの欄（Apple の App privacy details）：**「データの収集なし」。ただし、出すアプリで次の3つがそろったときだけ。**
  <!-- 2026-12-21：上げた束の中身を見て、1（送る鍵なし・/api/ を止める）と 2（字の形は束の中）はそろっていた。3 は、カメラ版の MediaPipe の JS が束に残り、使うと Google へ記録を送る作りだが、出すアプリでは読み込む入り口がなく、モデルも入っていない。実機で通信を見る確認はまだ -->
  1. 記録を送るしくみが動かない（`src/core/upload/uploads.ts` の `TEST_UPLOAD_KEY`、`WebHost.swift` の中継 `proxy`。別の係が直している）
  2. 字の形を Google Fonts から読まない（`index.html`・`theory/index.html` が `fonts.googleapis.com` を読んでいる。アプリに字の形を入れる＝`docs/ios-appstore.md` の N4）
  3. ほかに端末の外へ出る通信がない（上げる前に、Xcode の Privacy Report と、実機で通信を見て確かめる）
  - Apple の決まりでは、端末の中だけで使うデータは「集める」に当たらない（`docs/ios-appstore.md` の 2-4）。`PrivacyInfo.xcprivacy` の `NSPrivacyCollectedDataTypes` は空で、これと合っている。
- 対応する国：日本だけ（1.0 は日本語だけなので。2026-12-19 本人の決め）
- 値段：無料（2026-12-19 本人の決め）
- 機器：iPhone だけ（`TARGETED_DEVICE_FAMILY = 1`）。Mac と Apple Vision Pro では配らない（腰に付けて外を走るアプリなので。Mindstella と同じ）。iOS 16.0 から（`IPHONEOS_DEPLOYMENT_TARGET`）
- 年齢制限：9+（2026-12-21 に答えを入れて出た区分。Mindstella と同じ答え方：「健康またはウェルネス関連」だけ「はい」、医療・治療の情報とほかは「なし」）
- コンテンツ配信権：「いいえ」（2026-12-21 本人「他の人が作ったものは使っていません」）。材料：声は Google の Gemini の読み上げで作った（`scripts/gen-voices.mjs`。Google の決まりでは作ったものは利用者のもの、と読んだ＝`docs/ios-appstore.md` の 2-5）。判定の数字は CC BY・CC0 の研究データから決め、出典は /theory/ に出している。字の形をアプリに入れるなら、そのライセンス（SIL OFL の見込み、未確認）
- 規制対象の医療機器の申告：EU 圏・英国・米国で配るヘルスケア／フィットネスのアプリに求められる。日本だけなら要らない見込み（Mindstella の文書のとおり。こちらでは Apple の文書を読み直していない）。聞かれたら「いいえ」
- 暗号の輸出：`Info.plist` に `ITSAppUsesNonExemptEncryption` = NO を入れてある
- 審査の連絡先：名前・電話・メールが要る。Mindstella と同じものを入れた
- サインイン：要らない

## 審査の人へのメモ（App Review Information の Notes）

英語で書く。サインインは要らない。画面を消しても測る理由（後ろの音・位置情報・動きのセンサー）を、隠さずに書く（2.5.4 で聞かれやすいところ）。

> Run Form Coach is a running app (Japanese only). No sign-in is needed.
>
> WHAT IT DOES
> The user wears the iPhone in a waist belt or waist pouch and runs outdoors. During the first minutes of a run the app measures the runner's own cadence (steps per minute). If the cadence stays more than 5% below that baseline, the app says one short Japanese voice cue and then plays a short metronome at the starting tempo. It also says a short cue when the estimated share of each step spent on the ground stays clearly above the baseline ("your hips are sinking"). Both thresholds can be adjusted with sliders under "設定" (Settings) on the home screen; the cadence default of 5% is based on published running research, and the app says so when the user moves away from it. Other values (vertical bounce, braking, left/right difference, barometric altitude change) are only recorded, and some are shown on the result screen after the run.
>
> HOW TO TEST
> 1. On the home screen, tap the large button "はじめる" (Start). Allow Location ("While Using the App") and Motion & Fitness when asked. If Location is not allowed, the app cannot judge the run; it says so by voice before the run starts and shows how to fix it.
> 2. Put the iPhone in a waist pouch or running belt and run outdoors for at least 5 minutes. The first 30 seconds to 3 minutes are used to build the baseline, so there is no cue before that.
> 3. You may lock the screen. Measuring, the voice cue and the metronome continue.
> 4. To see a cadence cue, run at your normal pace for about 5 minutes, then deliberately take longer, slower steps at the same speed for about 20 seconds.
> 5. To finish, unlock the screen and press and hold the button "長押しで終える" (Hold to finish). The result screen shows the cadence over time.
> If you cannot run outdoors, you can start a run while walking; the app works, but it will usually not give a cadence cue because walking does not form a running baseline.
>
> BACKGROUND MODES
> - Location: used only during an outdoor run, to measure running speed (judging is paused while the speed differs from the baseline, e.g. at traffic lights) and to keep the run active while the screen is locked in the pouch. "While Using the App" permission is enough; the blue location indicator is shown. Latitude and longitude are not stored. Location stops when the run ends.
> - Audio: used only during a run, to play the voice cue and the metronome with the screen locked. The app mixes with other audio (music keeps playing and is only lowered while the voice speaks).
> - Core Motion (accelerometer, gyroscope) and the barometer (CMAltimeter) are read only during a run.
>
> DATA
> All run data stays on the device. Nothing is sent to us or to third parties. There is no account and no tracking.
>
> NOT A MEDICAL DEVICE
> The app does not diagnose, treat or prevent injury or disease. The App Store description states this and tells users to consult a doctor about pain or health concerns.

<!-- 未確認（出す前に、出すアプリで本当にこうなっているかを見る）：
     ・1 のボタンの言葉と、許可の画面が出る順番（位置は走りを始めたときに RunEngine.swift が聞く。気圧計で「モーションとフィットネス」の許可が出るかは実機でまだ見ていない）
     ・5 の止め方（長押し）。docs/ios-app.md は「始める・終える（長押し）」と書く
     ・4 のやり方で声が出るか（5秒続いたら・速さが基準の ±10% の中にあること。わざと遅くするとペースも落ちやすく、速さで止まって声が出ないことがある）
     ・審査の人が外を走れないときに備えて、走っている画面と声が鳴る場面の画面録画を添えると通りやすい見込み（推測）
     ・「Location stops when the run ends」は RunEngine.swift の stopUpdatingLocation から。Bluetooth の後ろの動き（bluetooth-central）が Info.plist に残っていたら、ここに書けないので外す -->

## アイコン

もとの絵は `ios/RunFormCoach/AppIcon.svg`。1024×1024 の `RunFormCoach/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png` がある。App Store Connect が受け付けた（2026-12-21）。

## スクリーンショット

`store/screenshots/large`・`medium` に5枚ずつ（2026-12-29 に 1.1（6）の画面で撮り直した。シミュレータ iPhone 18 Pro Max・iPhone 17）：1 ホーム、2 ピッチの声、3 腰の沈みの声、4 走ったあと、5 「設定」を開いたところ（基準値のつまみ2つと身長）。本物の画面だが、走りは模擬データ（約12分。ピッチを約7% 落とすところと、上下動を減らして接地の割合を増やすところを1回ずつ）、位置もシミュレータの作り物。撮ったシミュレータ用のアプリの `web/` は、上げた 1.1（6）の束の `web/` と同じ（195 ファイル）。App Store Connect に上げるのは medium の5枚。

- 大きさは Mindstella と同じ2つ：large（1320×2868）と medium（1206×2622）。Mindstella の文書では、Apple が求めるのは medium の大きさ（iPhone with Dynamic Island, medium display）が最低1枚。iPhone 専用なので iPad の分は要らない。（未確認：こちらでは Apple の文書を読み直していない。上げる画面で求められる大きさを見る）
- シミュレータで、出すアプリと同じ設定（`RFC_SHOW_LAB=NO`。/lab/ への入り口が写らないもの）で本物の画面を撮る。走りは模擬データなので、数字は作りもの。撮り方（12-21・12-22）：Debug の起動の引数 `-selfcheck YES -replay <模擬の走りの記録>` で動かし、シミュレータに入れる写しにだけ、設定を開く・「はじめる」を押すための小さなスクリプトと、模擬の位置を通す直しを足した（リポジトリには入れていない。同じ速さで約12分かかる）。
- 撮る候補（5枚）：
  1. ホーム（腰スマホの走りの始めるボタンと、画面を消してよいことの説明）
  2. 走っている画面（ピッチと、走り始めの基準）
  3. 声で知らせた場面（走る画面の知らせの言葉）
  4. 走ったあと：ピッチの移り変わりのグラフと、声なしで保てた時間
  5. 走ったあと：くわしく（上下動・着地のブレーキ・接地の長さの変化、左右差）
- 写すもの・言葉で、けがの予防や「フォームが良くなる」を言わない。カメラ・センサーの入り口が写らないこと。

## 字数の確かめ方

上の欄の字数とバイト数は、この文書から欄を取り出して数えた（JavaScript の `[...文字列].length` と `Buffer.byteLength`）。文を変えたら数え直す。

| 欄 | 上限 | いま |
|---|---|---|
| 名前 | 30字 | 17字 |
| サブタイトル | 30字 | 16字 |
| プロモーション | 170字 | 96字 |
| 説明 | 4000字 | 1190字（改行を含む） |
| キーワード | 100バイト | 97バイト |
