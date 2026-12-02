# iPhone アプリを App Store に出すには

iPhone アプリ（`ios/RunFormCoach/`、作りは `docs/ios-app.md`）を App Store に出すときに、本人がすること・審査で止まりそうなところ・出す前に直すものをまとめた。
Apple と Google の一次情報を 2026-12-02 に読んで書いた（出典は最後の表）。法律の助言ではない。一次情報で確かめられなかったことには「未確認」、読み方を自分で決めたところには「推測」と付けた。

## 先に結論

- **いちばん早く「7日で切れる」をなくす道は、App Store に出すことではなく、有料の登録＋TestFlight の内部テスト。** 内部のテスター（自分を含め最大100人）に配るだけなら、外部テストのような審査の話は出てこない（Apple の TestFlight の説明は「外部のテスターを招くと審査が要ることがある」と書く。内部は審査がないと読んだ＝推測）。ビルドは90日使える。
  ただし、App Store Connect に上げる時点で、プライバシーマニフェスト（下の B1）は要る。アプリのアイコン（B2）もそろえておく。
- **App Store に出す前に止まるもの（大きい順）**
  1. 走った記録を、ほかの人の端末から開発者の Vercel Blob に送るしくみ（テスト期間の既定の鍵 `run`）。同意・プライバシーポリシー・消し方がない。出すアプリでは送らないのがいちばん簡単。
  2. プライバシーマニフェスト（`PrivacyInfo.xcprivacy`）がない。2024-05-01 からは、ないと App Store Connect が受け付けない。そのうえ、記録に「起動からの秒」がそのまま入っていて、Apple の決まり（35F9.1）では端末の外に出せない値になっている。
  3. アプリのアイコンがない（`ios/RunFormCoach/` に asset catalog がない）。
  4. テスト用のページ `/lab/` と、確かめ用の起動の引数が、出すアプリに残っている（隠れた機能は 2.5.19 で禁止）。

## 1. 本人がすること・払うもの

| こと | 中身 | 出典 |
|---|---|---|
| Apple Developer Program に登録 | 年 99 米ドル。「価格は地域によって異なり、登録手続きの際は現地通貨で表示」。円の金額は Apple のページに書いていない（第三者の手引きに 12,980円〔税込〕とあるが **未確認**。登録の画面で見る） | Apple「Apple Developer Program」登録のページ（日本語） |
| 個人で登録 | 2ファクタ認証つきの Apple Account、成人していること、Apple Account の姓名は正式な名前（日本語の名前は半角ローマ字）。**App Store の販売元に本人の名前が出る**。D-U-N-S 番号は組織だけ | 同上 |
| 組織で登録（あとで） | D-U-N-S 番号が要る。販売元は組織の名前。ジム向けに売る段（`docs/product.md`）で考える。個人で出したアプリを組織に移せるかは **未確認** | 同上 |
| 無料のチームとの違い | 無料（Xcode の Personal Team）：アプリの ID は10個まで・7日で切れる、端末3台まで・7日、1台に3つまで、プロビジョニングは7日で切れて入れ直し。有料：Certificates, Identifiers & Profiles と App Store Connect（提出・ベータ配布・配信の管理）が使える | Apple「メンバーシップの比較」 |
| TestFlight | 内部テスター最大100人（App Store Connect の役割を持つ人）、外部テスター最大10,000人。ビルドは90日まで。外部は最初のビルドが審査に回る。テスターは無料の TestFlight アプリで入れる。TestFlight に出すものも「公開を前提とし、ガイドラインに従う」（2.2） | Apple「TestFlight」「TestFlight の概要」、ガイドライン 2.2 |
| App Store Connect に書くもの | スクリーンショット・説明（4000字まで）・キーワード（100バイト）・**サポートの URL（本当の連絡先に行くもの）** は必須。**プライバシーポリシーの URL** はアプリの中にも置く（5.1.1(i)）。App Privacy（データの扱いの表示）も答える | Apple「プラットフォームのバージョン情報」、ガイドライン 5.1.1(i)・2.3 |
| EU の「トレーダー」の申告 | EU で配らなくても、トレーダーかどうかの申告は要る。トレーダーとして EU で配ると、個人は住所（私書箱も可）・電話・メールが App Store のページに出る。最初は日本だけで配るのが楽 | Apple「EU デジタルサービス法のトレーダー要件」 |
| 暗号の輸出の質問 | HTTPS を OS の機能で使うだけなら、ふつうは書類が要らない側。`Info.plist` に `ITSAppUsesNonExemptEncryption` = NO を入れると、上げるたびの質問を省ける。書類が要らない側でも、年末の自己分類の報告が要る場合がある、と Apple は書く（このアプリが当たるかは未確認） | Apple「暗号の輸出規制への準拠」「ITSAppUsesNonExemptEncryption」 |

Apple Account の登録や設定は本人がする（このまとめのために触っていない）。

## 2. このアプリで審査に引っかかりそうなところ

### 2-1. ウェブの画面をアプリで包んでいること（4.2・2.5.2・4.7）

- 4.2：「包み直しただけのウェブサイト」を超える機能・中身・画面が要る。4.2.2：ウェブの切り抜きやリンク集だけのアプリはだめ。
- このアプリには、ウェブにはできないものがある：画面を消しても Core Motion を100回/秒で測り続ける、JavaScriptCore で計算する、ネイティブの声とメトロノーム、電波がなくても開ける（ウェブの束をアプリに入れている）。審査のメモ（App Review の Notes）に、これをはっきり書く。2.3.1(a) も「機能は Notes に具体的に書く」と求める。
- 2.5.2：アプリはバンドルの中で完結し、機能を変えるコードを落として動かしてはいけない。いまは JS をアプリに入れて `rfcapp://` から読むので合っている。**出したあとにウェブの側から JS を落として機能を変える形にはしない**。
- 4.7（HTML5 のミニアプリ）は「バイナリに入っていない」ソフトの話なので、いまの形には当たらない（推測）。
- 気になるところ：外のリンク（/theory/ の doi.org など）を押すと、アプリの中のウェブの画面がそのまま外のサイトへ行く（`WebHost.swift` に外のリンクを Safari へ出す処理がない。作業中の変更で `decidePolicyFor` が入りかけているが、/lab/ を止めるだけ）。ブラウザのように見えると 4.2 で不利なので、外のリンクは Safari で開く。
- 字の形（Google Fonts）をネットから読んでいる（`index.html`・`lab/index.html`・`theory/index.html`）。電波がないと字が変わり、Google に通信が出る。アプリに入れる。

### 2-2. 画面を消しても動かすこと（2.5.4・5.1.5・許可の文）

- 2.5.4：後ろで動く機能（音を流す・位置情報など）は、本来の目的だけに使う。
- Apple の Core Location の説明は、後ろでの位置情報を使う例に「ハイキングや運動の道すじを正確に記録する」を挙げている。`allowsBackgroundLocationUpdates` を true にして前で始めると、「使用中のみ許可」のままでも後ろで続き、青い印が出る（Apple の説明どおり。いまの作りもこれ）。
- **トレッドミルで、位置情報を「速さには使わず、起こしておくためだけ」に使うのは、2.5.4 の本来の目的から外れると見られやすい（推測）。** いまのホームでは、腰スマホのトレッドミルは /lab/ からだけ（`src/screens/Home.tsx` の説明）なので、出すアプリでは外を走るときだけ位置情報を使う形にそろえる。トレッドミル（カメラ版）は画面を点けたまま使うので、後ろの位置情報は要らない。
- 後ろの音（`audio`）は、走っている間に声とメトロノームを鳴らすので本来の目的に合う。
- 5.1.2(i)：位置情報などを許可しないと使えない、にしてはいけない。いまは断られても走りは始まる（`RunEngine.swift` で `gpsError = 1` にして続ける）。断ったときは画面を消すと止まる見込みなので、そのことを画面で知らせる。
- 5.1.5：位置情報を使う理由をアプリの中で説明し、集める・送る前に同意を取る。
- 許可の文（`ios/RunFormCoach/Info.plist`）：
  - 位置：`NSLocationWhenInUseUsageDescription` はある。「場所そのものは記録しません」は、緯度・経度を記録に入れていないので合っている（`src/modes/phone/log.ts` の gps の列は精度・速さ・高さなど）。ただし**高さ（altitude）は記録して、送る設定なら送る**。文に「速さと高さは記録します」と足す。
  - 動き：`NSMotionUsageDescription` はある（ないと動きの値を読むときに落ちる、と Apple の説明）。
  - カメラ：カメラ版をアプリに入れるなら `NSCameraUsageDescription` が要る（作業中の変更で入りかけ。未コミット）。マイク（`NSMicrophoneUsageDescription`）も入りかけ。マイクを使わないなら入れない（5.1.1(iii) 要るものだけ）。
  - Bluetooth：センサーをアプリでつなぐなら `NSBluetoothAlwaysUsageDescription` が要る。いまのアプリには Core Bluetooth がない。**センサーランの入り口をアプリのホームに出すなら、つなげないままの機能を見せることになり 2.1（完成していること）で止まる（推測）**。つなげるまで出さない。
- 2.5.14：利用者の動き（カメラなど）を記録するときは、はっきり同意を取り、見て・聞いて分かる印を出す。走りの記録をとっていることを画面で示す。

### 2-3. 体・けが・正確さの言い方（1.4.1・2.3・2.3.7）

- 1.4.1：医療のアプリは厳しく見られ、体の測定の正確さを言うなら、その根拠のデータと方法を示す。示せなければ落とす。医師に相談するよう促す。
- このアプリは医療のアプリではないが、説明やスクリーンショットで「けがを防ぐ」「膝の負担が減る」と言うと、1.4.1 側で見られる（推測）。**App Store の説明・副題では、けがの予防や治療を言わない。** 「走っている最中にピッチの落ちを声で知らせる」など、起きていることだけを書く。
- 2.3.7：副題に「確かめられない製品の主張」を入れない。2.3：説明・スクショ・プライバシー情報は、本当の中身と合わせる（腰スマホで直すのはピッチだけ、姿勢はほとんど見えない＝`docs/product.md`）。
- 良いところ：/theory/ に、数字の出どころ・装置との精度の違い・仮の値であること・「けがの診断や治療のためのものではありません」がある（`src/theory/Theory.tsx`）。アプリのホームからも開ける。説明文からもここを指す。

### 2-4. 走った記録を開発者のところへ送ること（5.1.1・5.1.2・5.1.3・App Privacy）

いまのしくみ（`src/core/upload/uploads.ts`）：
- `/lab/` と `?full=1` で開いたときは、テスト期間の既定の鍵 `TEST_UPLOAD_KEY = 'run'` で、**断りなく**記録を Vercel Blob に送る。`/lab/` を開くと端末の直近14日の記録（`/` で走ったものも）を送る。
- ふつうのアプリ（`/`）は、手で鍵を入れた端末だけ送る。ただしアプリには URL の欄がないので、/lab/ への入り口があればそこから送られる（作業中の変更で、出すアプリでは /lab/ を開かない `RFCShowLab` が入りかけ。未コミット）。
- 鍵 `run` はアプリの中の JS にそのまま入っているので、取り出せばだれでも Blob に書き込める（`api/upload.ts` は鍵を見るだけ）。

当たるガイドライン：
- 5.1.1(i)：プライバシーポリシーの URL を App Store Connect とアプリの中に置き、集めるもの・集め方・使い道、第三者（Vercel など）も同じ保護をすること、残す期間と消し方、同意の取り消し方を書く。
- 5.1.1(ii)：使い方のデータを集めるなら、匿名のつもりでも同意を取る。取り消しやすい方法も要る。
- 5.1.2(i)：個人のデータを、許可なく使う・送る・分けない。
- 5.1.3(i)：Motion and Fitness など運動のデータは、広告などに使わず、健康の管理をよくするか研究のためだけ、それも許可を取って。どの運動のデータを集めるかを示す。
- **5.1.3(iii)(iv)：健康に関する人を対象にした研究は、参加の同意（目的・期間・手順・危険と利点・データの扱い・問い合わせ先・やめ方）と、独立した倫理審査の承認が要る。** ほかの人の記録で判定の線を決め直すのが「研究」に当たるかは、ガイドラインからは決められない（未確認）。当たるなら、個人の開発では重い。
- 5.1.1(v)：アカウントを作れるアプリはアプリの中で消せること。このアプリはアカウントがないので、ここは当たらない。ただし 5.1.1(i) の「消し方」は要る。いまの記録は id（`phone-log-<始めた時刻>`）しかないので、利用者が「自分の記録を消して」と頼むには、記録の id をアプリで見せるなどの手が要る。

App Privacy（App Store の「データの扱い」の表示）：
- Apple の決まりでは、端末の中だけで使うデータは「集める」に当たらず、表示しなくてよい。
- **送らないなら**「データの収集なし」で出せる見込み（ただし Google Fonts を読んでいると Google に通信が出るので、字の形をアプリに入れてから。推測）。
- **送るなら**、少なくとも「フィットネス（Motion and Fitness を含む運動のデータ）」、記録の events（声の時刻・アプリの様子の変わり目）は「製品の操作」か「その他の診断データ」に当たる見込み。GPS の速さ・高さが「おおよその位置」に当たるかは未確認（Apple の定義は「緯度・経度の小数3けた」との比べで、速さ・高さだけのものは書いていない）。利用者に結びつくか：アカウントも端末の ID もないが、Apple は「法律でいう個人情報は結びつくものとみなす」と書くので、判断は未確認。
- 送る場合のおすすめは、出す前に「記録を送って開発に協力する」を初めの画面で選ばせる（選ばなくても全部使える）。Apple の「製品改善のプログラム」の条件（はっきりした2つの選択・いつでも変えられる・機能に差をつけない・利用者に結びつけない・改善だけに使う）を満たせば、表示を省ける場合がある。

**おすすめ：最初に App Store に出す版では、記録を送らない**（`TEST_UPLOAD_KEY` を null、鍵の入力も出さない）。本人の記録は、TestFlight の内部テストの版（/lab/ あり・送る）で集める。ほかの人の記録を集めたくなったら、同意の画面・ポリシー・消し方・研究に当たるかを決めてから。

### 2-5. 研究データから作った数字・AI で作った声

- Apple のガイドラインには、研究データから作った判定の数字や、AI で作った声そのものについての決まりは見つからなかった（2026-10-16 版の全文を探した。AI に触れるのは、個人のデータを第三者の AI に送るときの 5.1.2(i) と、AI で中身を作るアプリの 1.2 だけ）。
- 5.2.1：権利のないものをアプリに入れない。
  - 研究データ：RBDS（Fukuchi 2017）と Van Hooren 2024 の論文は CC BY 4.0、Riglet 2024 は CC0（`~/Developer/research-data/README.txt` に記録した figshare・論文の表示）。アプリに入っているのは、そこから決めた数字と /theory/ の説明で、データそのものは入れていない。数字だけでも CC BY の表示が要るかは未確認。/theory/ の「参考にした研究」に出典を出しているので、表示としては足りる見込み（推測）。
  - **講師の動画から取った「よい例の範囲」（カメラ版の `GOOD`）と、YouTube の動画から作る材料は、本人の決めでは「商用でない私的な目的」（`docs/product.md`「素材」）。** カメラ版をアプリに入れて App Store に出す（のちに有料にする）と、この決めと食い違う。数字が著作物に当たるかは法律の話で未確認。出す前に本人が決める。
- 声（`public/voices/female/`）は `scripts/gen-voices.mjs` で、Vertex AI の Gemini の TTS モデル（`gemini-3.8-flash-tts`）か Gemini API で作っている。Google Cloud の Service Specific Terms（Last modified 2026-04-02 と表示）では：
  - 20(a)：作られたもの（Generated Output）は利用者のデータで、Google は新しい知的財産の権利を主張しない。
  - 17(a)(b)：作られたものを、Google と競う製品づくりや、Google のモデルに似たモデルづくりに使わない。
  - 20(c)：生成 AI の禁止の決まり（2024-12-17 更新）を守る。そこには「だますために、人だけで作ったと偽る」「だますために、実在の人になりすます」が入る。
  - アプリに入れて配ることをはっきり禁じる文は見つからなかった。配ってよいと書いた文もないが、20(a) から配れると読んだ（推測）。Gemini API（Vertex でないほう）で作った声は、Gemini API の決まりが別にあり、読んでいない（未確認）。
- 声の言葉で、実在のコーチの声や名前をまねない。

### 2-6. アプリに残っているテストの機能（2.5.19・2.2・2.1）

- 2.5.19：隠れた・眠っている・説明していない機能を入れない。2.2：デモやベータは App Store ではなく TestFlight で。
- `/lab/`（答えつきの記録・付け方の区間・崩しの撮影・記録の書き出し・既定の鍵で送る）は、出すアプリから外す。作業中の変更（未コミット）で、`Info.plist` の `RFCShowLab`（Xcode の設定 `RFC_SHOW_LAB`。プロジェクトの既定は NO、`build.sh` は YES）で、出すアプリではホームの入り口を出さず、`/lab` へ行くのも止める形が入りかけている。止めても `web/lab/` はアプリの束に残るので、出す版の束からは外すのがよい。
- 確かめ用の起動の引数（`-selfcheck`・`-autostart`・`-replay`・`-autoSim`・`-checkProxy`、作業中の `-probe`・`-slowCheck`・`/__check/`）と `fakeMotion` は、利用者は使えないが、出す版では `#if DEBUG` で外す。
- `webView.isInspectable = true`（Safari から中を見られる）も、出す版では外す。

## 3. 出す前に直すもの（ファイルつき）

### 止まるもの（TestFlight に上げる前から要るもの）

| # | 直すこと | ファイル |
|---|---|---|
| B1 | プライバシーマニフェストを足す。使っているのは UserDefaults（理由 CA92.1）と `ProcessInfo.systemUptime`（起動からの時間。理由 35F9.1）。送るならデータの種類（`NSPrivacyCollectedDataTypes`）も書く。上げる前に Xcode の Privacy Report で見直す | 新しく `ios/RunFormCoach/RunFormCoach/PrivacyInfo.xcprivacy`、`project.pbxproj` |
| B1b | **記録に「起動からの秒」を入れない。** 35F9.1 では、起動の時刻とそこから分かるものは端末の外に出せない（出してよいのはアプリの中の出来事どうしの間の時間だけ）。いまアプリの記録は `clock.perfMs`＝`systemUptime` × 1000（`RunEngine.swift` の `up`、`core.ts` の `perfMs: o.up * 1000`）で、`epochMs − perfMs` で起動の時刻が分かる。生の値の `t` は Core Motion の `timestamp` そのまま（これも起動からの秒と読んだが、Apple の文書では未確認）。始めた時刻からの秒に直してから記録する（ウェブの `performance.now()` はページを開いてからの時間なので問題ない） | `RunEngine.swift`（`up`・`m.timestamp` を渡すところ）、`src/modes/phone/native/core.ts`（`perfMs: o.up * 1000`）。直したら `docs/ios-app.md` と Mac の読み手（`npm run merge` などの `wallMs`）が壊れないか見る |
| B2 | アプリのアイコン（1024×1024 から作れる）を asset catalog に足す。ないと上げられない見込み（Apple の文書では未確認） | 新しく `ios/RunFormCoach/RunFormCoach/Assets.xcassets/AppIcon.appiconset` |

### 止まるもの（App Store に出す前）

| # | 直すこと | ファイル |
|---|---|---|
| B3 | ほかの人の記録を断りなく送らない。出す版は `TEST_UPLOAD_KEY` を null にし、Vercel の `UPLOAD_KEY` も変える（`CLAUDE.md` の決まりのとおり）。送るなら、初めに選ばせる同意の画面・取り消し・記録の id を見せる | `src/core/upload/uploads.ts`、`src/ui/Upload.tsx`、Vercel の環境変数 |
| B4 | プライバシーポリシーを作って公開し、App Store Connect とアプリの中（ホームの下など）に URL を置く。送らない版でも置く（全部のアプリに要る）。サポートの URL（連絡先）も用意する | 新しいページ（例 `public/privacy/`）、`src/screens/Home.tsx` |
| B5 | App Privacy に答える（送らない版なら「データの収集なし」、送るなら 2-4 の表） | App Store Connect |
| B6 | /lab/ と確かめ用の引数を出す版から外す（作業中の `RFCShowLab` を仕上げ、出す版の `web/` から `lab/` を除き、起動の引数を `#if DEBUG` に） | `WebHost.swift`、`RunEngine.swift`（`fakeMotion`）、`build.sh`、`Info.plist` |
| B7 | アプリでまだ動かない入り口を出さない（センサーランは Core Bluetooth がないので、つなげるまでホームに出さない。カメラ版を出すなら実機で通して確かめる） | `src/screens/Home.tsx`（作業中の変更で3つの入り口を出す形になっている） |
| B8 | 説明・副題・スクショで、けがの予防・治療・確かめていない正確さを言わない | App Store Connect の文 |
| B9 | 講師・YouTube の動画から作った数字を、商用で出すアプリに入れてよいか本人が決める（カメラ版を入れるときだけ） | `src/modes/camera/params.ts` の `GOOD`、`docs/product.md`「素材」 |

### あるとよいもの

| # | 直すこと | ファイル |
|---|---|---|
| N1 | 位置の許可の文に「速さと高さは記録します」を足す。マイクを使わないなら `NSMicrophoneUsageDescription` を入れない | `Info.plist` |
| N2 | 位置情報を断ったとき「画面を消すと止まります」と知らせる | 腰スマホの走る画面 |
| N3 | 外のリンクを Safari で開く（`decidePolicyFor` で rfcapp 以外を `UIApplication.open` に） | `WebHost.swift` |
| N4 | 字の形（Barlow Condensed・Zen Kaku Gothic New）をアプリに入れ、Google Fonts を読まない。ライセンス（SIL OFL の見込み、未確認）を確かめる | `index.html`・`lab/index.html`・`theory/index.html` |
| N5 | `ITSAppUsesNonExemptEncryption` = NO | `Info.plist` |
| N6 | `isInspectable` を出す版で外す | `WebHost.swift` |
| N7 | 使ったオープンソース（React・MediaPipe〔Apache 2.0〕など）のライセンスの一覧をアプリの中に置く | 新しいページ |
| N8 | 審査のメモに、画面を消しても測る理由・位置情報の使い道（外の速さ・後ろで続けるため）・腰に付けて外を走って試すこと・試せないときの見方を書く | App Store Connect の Notes |
| N9 | `web/` に、build.sh が除くはずだった `mediapipe/`（34MB）・`models/`（14MB）が入っている（2026-12-02 20:21 の作り。作業中の変更でカメラ版を入れるため、わざと入れる形に変わりかけ）。腰スマホだけで出すなら外す | `ios/RunFormCoach/build.sh` |

## 確かめた出典（すべて 2026-12-02 に読んだ）

| 出典 | 表示の日付 | 使ったところ |
|---|---|---|
| App Review Guidelines https://developer.apple.com/app-store/review/guidelines/ | Last Updated: 2026-10-16 | 1.2、1.4.1、2.1(a)、2.2、2.3、2.3.1、2.3.7、2.5.2、2.5.4、2.5.14、2.5.19、3.1.1、4.2、4.2.2、4.7、5.1.1(i)〜(v)、5.1.2(i)、5.1.3、5.1.5、5.2.1 |
| Apple Developer Program 登録 https://developer.apple.com/jp/programs/enroll/ ・ https://developer.apple.com/programs/enroll/ | なし | 年会費 99 米ドル、個人・組織の条件、販売元の名前 |
| メンバーシップの比較 https://developer.apple.com/jp/support/compare-memberships/ | なし | 無料のチームの7日・台数・アプリ数 |
| TestFlight https://developer.apple.com/testflight/ ・ TestFlight の概要 https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/ | なし | 人数、90日、外部の審査 |
| App Privacy Details https://developer.apple.com/app-store/app-privacy-details/ | なし | 「集める」の定義、表示を省ける条件、データの種類、結びつき、端末の中だけのデータ |
| Required reason API https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api ・ NSPrivacyAccessedAPIType | なし | 2024-05-01 から受け付けない、CA92.1、35F9.1、systemUptime が対象 |
| 許可の文のキー（NSCameraUsageDescription・NSBluetoothAlwaysUsageDescription・NSMotionUsageDescription・NSLocationWhenInUseUsageDescription） | なし | 要るとき・ないと落ちる（動き） |
| Core Location：Handling location updates in the background、allowsBackgroundLocationUpdates、showsBackgroundLocationIndicator | なし | 運動の記録が使い道の例、使用中のみ許可でも後ろで続く・青い印 |
| 暗号の輸出規制・ITSAppUsesNonExemptEncryption | なし | N5 |
| アイコンの設定 https://developer.apple.com/documentation/xcode/configuring-your-app-icon | なし | B2（ないと上げられないとは書いていない） |
| プラットフォームのバージョン情報 https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information | なし | 必須の項目、サポートの URL |
| EU DSA のトレーダー要件 https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/ | なし | トレーダーの申告と表示 |
| Google Cloud Service Specific Terms https://cloud.google.com/terms/service-terms | Last modified 2026-04-02 | 17(a)(b)、20(a)(c) |
| Generative AI Prohibited Use Policy https://policies.google.com/terms/generative-ai/use-policy | 2024-12-17 | 4.2・4.5 |

## 確かめられなかったこと

- 年会費の円の金額（登録の画面で表示される）。
- 内部テストの TestFlight に審査がないこと（外部に審査が要る、という書き方からの推測）。TestFlight の外部テストにプライバシーポリシーの URL が要るか。
- アイコンがないと App Store Connect が受け付けないこと（Apple の文書で、はっきりした文を見つけていない）。
- 個人で出したアプリを、あとで組織のアカウントへ移せるか。
- GPS の速さ・高さが App Privacy の「おおよその位置」に当たるか。記録が「利用者に結びつく」に当たるか。
- ほかの人の記録で線を決め直すことが、5.1.3 の「健康に関する人を対象にした研究」に当たるか。
- 研究データ（CC BY）から決めた数字だけを配るときに表示が要るか、講師・YouTube の動画から決めた数字を商用で使えるか（法律の話）。
- Gemini API（Vertex でないほう）で作った声の決まり。字の形のライセンス。
- 日本の法律（個人情報保護法、電気通信事業法の外部送信の決まり）でアプリに要る表示。Apple のガイドラインの外なので読んでいない。
- 有料（カメラ版の月1,000円）にするときの決まり。3.1.1 は「アプリの中で機能を開けるなら App 内課金を使う」と書く。日本で別の支払いを使える決まりがあるかは読んでいない。
- 作業中の変更（`RFCShowLab`・カメラの許可の文・3つの入り口）は未コミットで、まだ変わる。このまとめは 2026-12-02 に見た作業ツリーの状態で書いた。
