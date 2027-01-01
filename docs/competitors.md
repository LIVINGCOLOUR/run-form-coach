# 競合の調査

定期的に調べ直し、下の「調べた記録」に追記する。調べ方は最後の「次に調べるとき」にそろえる。

## このアプリの売り（比べる軸）

- スマホのカメラ1台で、**走っている最中に見続け**、姿勢の崩れを**その場で声で直す**
- 体の全体（首・上体・体全体の傾き・腰の落ち込み）が見える
- 機器を買わなくてよい。インストールも要らない（ウェブ）。日本語
- 映像は端末の外に出さない
- 弱み：カメラ版はトレッドミルの上でしか使えない（外は腰スマホとセンサーラン。姿勢まで見られるのはセンサーだけ）

## 地図（2027-01-01 時点）

> 2027-01-01 は、この調べの環境から App Store・Google Play・公式サイトのページを開けなかった（通信の設定で止められた）。今回足した・書き換えた中身は、Web 検索の結果の要約（ストアの説明文の抜き書き）による。ストアの版・評価数・料金は、ページで確かめていない。GitHub のページだけは開いて確かめた。

### 1. カメラ × 走っている最中に声で直す（このアプリと同じ席）

| 名前 | 中身 | 見立て |
|---|---|---|
| [RunForm AI - Running Coach](https://apps.apple.com/app/id6763226958) | 中国系の個人開発（Zhang Wei）。トレッドミルの横に iPhone を置き、走りながら声で指導、13項目・18の言葉とうたう。無料で月5回の「深い解析」、あとは月・3か月・年の定期払い（2027-01-01 の検索の要約。前は月 $2.99〜3.99） | 評価は0件のまま（よそのアプリの集計サイトの値。ページでは未確認）。宣伝文だけで、ライバル未満 |
| [RunAlign: Knees and Spine](https://apps.apple.com/app/id6829002871)（2027-01-01 に初めて見つけた） | iPhone だけ。トレッドミルの横か前にスマホを立て、1・2・3・5分ごとに10秒だけフォームを見て、そのたびに短い声を1つ言う、とうたう。ひざと背骨に注目。2次元の関節の推定 | **この席に入ってきた製品**。ただし見続けるのではなく、間をあけて少しだけ見る。開発元・料金・評価数・出た日は未確認（検索の要約だけ。ページは開けていない） |
| [KneeDrive](https://apps.apple.com/us/app/kneedrive/id6761278359) | 「ライブ」は短い区間を撮ってすぐ結果を見せる。トレッドミル用は横から撮って、時間をおいて比べる | 走りながら声で直すとは書いていない（検索の要約）。同じ席ではなく、撮ってすぐ見る形 |
| [running-form-analyzer](https://github.com/henryczup/running-form-analyzer)、[RunTrack](https://github.com/DrDraesel/runtrack) | GitHub の個人の試作。カメラ＋骨格推定＋その場の表示や音声 | 製品ではない |
| [Gait Coach](https://github.com/mihirk460/gait_analysis)（2026-09） | 作りはこのアプリとほぼ同じ（iPhone の Safari＋MediaPipe、横と後ろ、読み上げ） | 作者は実機の iPhone で動かしていないと書いている。製品ではない |
| [runningcoach](https://github.com/aileene9-personal/runningcoach)（2027-01-01 に見つけた） | ブラウザ＋MediaPipe、トレッドミルで後ろか横から撮る。声は1つずつ、約25秒ごと。崩れが約6秒続いたときだけ言い、長い走りでは同じ声を減らす。既定で見るのは腰の落ち（左右）。走ったあとにピッチと腰の落ちのグラフ。GitHub Pages で公開 | 考え方はこのアプリにいちばん近い（1つずつ・続いたら言う・減らす）。星0、実機で確かめたとは書いていない。製品ではない（GitHub のページで確かめた） |

**ちゃんとした製品はまだない。** 新しく RunAlign が「トレッドミルの横のスマホで見て声で言う」とうたい始めたが、間をあけて10秒だけ見る形で、見続けて崩れたときに直す形ではない。席は半分空いている。

### 2. カメラ × 撮ってから解析（混み合っている）

| 名前 | 中身 | 見立て |
|---|---|---|
| [Ochy](https://apps.apple.com/jp/app/running-gait-analysis-ochy/id1531481638)（フランス） | 短い動画から解析。トレッドミル用の設定あり。月1,500円、年5,000円（2026-10 の値）。英語のみ。評価58件・平均4.5（2026-10 の値）。Google Play は 2026-12-19 に更新（検索の要約）。App Store の更新の説明は、撮った解析を見返す画面（区間の操作・拡大・後ろからの全画面）の話 | **一番手強い**。その場で見るモードは、2027-01-01 の検索では見つからなかった。[足の3D計測の Volumental とつなぎ、イギリスの靴店 Runners Need で使われ始めた](https://product.ferryman.app/en/articles/2026-11-03-ochy/)（2026-11 の記事）。靴店の売り場の道具の方向に進んでいる。[170万ドルの資金、adidas adiClub と連携](https://www.businesswire.com/news/home/20250219340484/en/AI-Running-Gait-Platform-Ochy-Secures-1.7M-Pre-Seed-Funding-and-Announces-Integration-within-adidas-adiClub-Program/)、[イギリス陸連と提携](https://www.englandathletics.org/about-us/our-partners/ochy/)。その場で見るモードを足してくる可能性が一番高い |
| [RUN!](https://prtimes.jp/main/html/rd/p/000000005.000166599.html)（TNQ Tech、国内） | 3D姿勢解析、床反力の推定、点数化、ストレッチの提案。2025-10 発表 | 撮った後に解析 |
| [Form Atlas](https://note.com/runner_vision/n/nd39424678c15)、[AI陸上トレーナー](https://play.google.com/store/apps/details?id=com.harutowatanabe.mealier&listing=track-and-field&hl=ja)、[Run Pose Pro](https://apps.apple.com/jp/app/run-pose-pro/id6748298583)、[AIスポーツトレーナー](https://ai-sportstrainer.com/columns/track-and-field-app-comparison)（国内） | 個人や小さな会社。動画から解析 | 撮った後に解析 |
| [RunForm AI: Running Gait](https://apps.apple.com/us/app/runform-ai-running-gait/id6753753064)（PacoStudio） | 動画を上げると横・後ろから20以上の項目。クレジット制。評価5件・平均3.4 | 撮った後に解析 |
| Run AiK、StrideIQ | 30秒の動画から解析 | 撮った後に解析 |
| [Twinrun](https://apps.apple.com/app/id6841560862)（2027-01-01 に見つけた。フランスの理学療法士 Nicolas Litchman の監修） | 自分の走りに、リズムの合うトップ選手の走りを重ねて見せる。着地・ひざ・上体・上下動・ピッチ。解析ごとに払う（定期払いなし）。店やコーチ向けの Pro もある | 撮った後に解析（検索の要約） |
| [GaitLab Coach](https://apps.apple.com/us/app/gaitlab-coach-run-pain-free/id6755685826) | 横から60秒の動画で、1〜10の点と、痛みの元の崩れと、4週間の計画。$4.99 の買い切りと書いたページもある | 撮った後に解析。けがの予防をうたう（「けが 62% 減」は宣伝文で、根拠は未確認） |
| [Run Fun Voice Coach](https://apps.apple.com/app/id6752311992) | スマホの前を走って撮るか動画を上げ、解析はクラウド。走っている間の声は Apple Watch（Series 8 以降）と AirPods で、声は ElevenLabs | 走っている間の声は時計のデータで、カメラは撮った後（検索の要約） |

### 3. 体に付けるセンサー × その場で声（カメラなし）

| 名前 | 中身 | 見立て |
|---|---|---|
| [StrideCoach](https://apps.apple.com/jp/app/id6746169274)（Beflex、韓国） | **AirPods の動きのセンサー**で、走りながら声で指導。ピッチ・接地時間・上下動・衝撃・**頭の角度**・左右差など8項目。月800円、年5,000円（2026-10 の値）。日本 評価16件、米国 約28件・平均約4.7（2027-01-01 の検索の要約。ページでは未確認）。最近の更新は「プロフィールのタブを足した」 | **一番近い対抗馬**。外でも使え、機器も要らない。ただし頭しか見えず、上体・体全体・腰は見えない |
| [Runmetrix](https://runmetrix.casio.com/jp/application/)（カシオ・アシックス） | 腰のセンサー（14,080円）。走りながらの「[リアルタイムコーチング](https://runmetrix.casio.com/jp/rtc/)」（目的別に基本・健康・フォーム改善。イヤホンが要る）を足した | リアルタイムコーチングは**トレッドミルでは使えない**と公式に書いてある（2026-10-20 確認）。ストアの説明には「トレッドミル計測に対応」とあるが、いつからか、コーチングもトレッドミルで使えるようになったかは未確認（2027-01-01、検索の要約）。声で何を言うかは未確認 |
| [RunSense](https://apps.apple.com/app/id6763195853)（2027-01-01 に見つけた） | 端末の動きのセンサーで、その場でフォームを見て、崩れたら振動と声で知らせる、とうたう。ピッチ・接地時間・上下動・腕の左右差、0〜100の点、どの区間で疲れて崩れたか。声は有料版。Apple Watch の版もある | 「スマホ（か時計）だけで、走りながら声で知らせる」とうたう初めてのもの。どこに付けるか（腰・ポケット・腕）、開発元、評価数は未確認（検索の要約だけ） |
| [Lumo Run](https://lumobodytech.com/lumo-run) | 腰のセンサーで、その場で声でフォーム指導していた | **販売終了**。その場のフォーム指導に払い続けてもらう難しさの前例 |
| NURVV Run（中敷き）、STRIV（中敷き） | 足裏のセンサーで、その場の指導 | 今の状態は未確認 |

### 4. ジム・医療向けの機器やサービス

| 名前 | 中身 |
|---|---|
| Technogym | Google Cloud と組んだ「AI のしくみ」を発表。カメラでのランのフォーム指導は、2027-01-01 の検索では見つからなかった（Life Fitness も見つからなかった） |
| [Visbody Creator600](https://visbody.com/visbody-creator600/) | 視覚センサー付きのAIトレッドミル。ジム・リハビリ施設・チーム向け。見積もり制。**トレッドミルごと買い替え**が要る |
| [Runeasi](https://runeasi.ai/)、[DorsaVI](https://dorsavi.com/ai-motion-analysis/) | 理学療法士向け。センサーや動画AI |
| [LEOMO Performance Center Tokyo](https://jp.leomo.io/pages/lpco) | センサーを5か所に付ける対面の有料診断 |
| [ジー・サーチ ランニングフォーム診断](https://kyodonewsprwire.jp/index.php/release/202510297997) | 富士通の骨格認識。法人向け |
| Peloton Run Analysis（2026-10-01 開始） | 2027-01-01 の検索でも、走った後だけのまま（その場の声はない）。その場の声は筋トレのほうだけ。新しいトレッドミルのカメラで、ピッチ・歩幅・上下動を見て、走った後に点数（1〜100）と助言。**走っている最中は直さない**：ウィスコンシン大学の生体力学の専門家に相談して「走りながら歩幅を大きく変えさせるのは気が散る・危ない」と判断した（[Pelobuddy](https://www.pelobuddy.com/?p=45644)）。このアプリは、この点への答えを持っておく |

### 5. 時計（Apple Watch・Garmin）との比較（2026-10-12）

> 腰スマホと時計の比べは、6（2026-12-10）のほうが新しい。この表は、カメラ版・センサー版も並べた前の版として残す。

走る人の多くがもう持っている時計と比べる。料金の形（無料＝スマホ1台、月1,000円＝トレッドミルのカメラ、センサーは別売り）の各モードと並べる。

◎＝得意、○＝できる、△＝推定や条件付き、×＝できない

| | Apple Watch | Garmin の時計 | 無料版（スマホを腰に） | 有料版（トレッドミルのカメラ） | センサー版（予定） |
|---|---|---|---|---|---|
| 追加で要るもの | 時計本体 | 時計本体（胸ベルトがあればより正確） | ランニングベルト | トレッドミル | センサー（別売り） |
| 使える場所 | どこでも | どこでも | どこでも | トレッドミルの上 | どこでも |
| ピッチ | ○ | ○ | ○ | ○ | ○ |
| 上下動・接地時間・歩幅 | ○ | ○ | ○（予定） | ○（スロー動画の解析で） | ○ |
| ランニングパワー | ○ | ○ | ― | ― | ― |
| 猫背（頭が前に出る） | × | × | × | ◎ | ○（首と胸） |
| 上体・体全体の前傾 | × | × | △（胸に付けたときだけ） | ◎ | ○（胸） |
| 腰の落ち込み | × | × | × | ◎ | ×（腰のセンサーがない） |
| 着地が前すぎる | × | × | △（ブレーキから推定） | ○（スロー動画で） | ○（足首） |
| 腕振り | × | × | × | × | ○（手首） |
| 走っている最中の知らせ方 | 決めた範囲を外れたら通知（ペース・パワー・心拍・ピッチ） | 決めた範囲を外れたら振動や音（ピッチなど。未確認） | 声で、何をどう直すか | 声で、何をどう直すか | 崩れた場所の振動（カメラ版といっしょのときは、接地は声も） |
| 直し方を言葉で言うか | ×（数字だけ） | ×（数字だけ） | ○ | ○ | △（振動で場所を知らせる。言葉で言うのは、カメラ版といっしょに使うときの接地の声だけ） |
| 声を減らして身につけさせる | × | × | ○ | ○ | ○ |
| 比べる基準 | 一般的な目安 | 一般的な目安（色で評価） | 走り始めの自分 | 正しいフォームの線と、整えたあとの自分（よい例は速さごと） | 走る前の2つの立ち方（目指す形）と走り出しの自分。接地は速さごとの市民ランナーの線 |
| 走った後 | グラフ | グラフ、色の評価 | 崩れ始めた時間、次に直す1項目 | 良い1歩・悪い1歩の走り姿、崩れ始めた時間、次に直す1項目 | 同左（走り姿は除く） |

- Apple Watch：上下動・接地時間・歩幅・ランニングパワー・ピッチを時計だけで測る。ペース・パワー・心拍・ピッチの範囲を外れたら知らせる設定ができる（watchOS 9 以降）。[Apple のユーザガイド](https://support.apple.com/guide/watch/apd2a367064b/9.0/watchos/9.0)、[9to5Mac](https://9to5mac.com/2022/06/17/apple-watch-running-metrics-watchos-9/)
- Garmin：Forerunner 265・965 以降は、手首だけでパワー・ピッチ・接地時間・歩幅・上下動・上下動比を測る。胸ベルト（HRM 600 など）があるとより正確。[the5krunner](https://the5krunner.com/2023/02/06/new-garmin-wrist-running-dynamics-which-models-will-get-it/)、[Garmin HRM 600 の発表](https://www.garmin.com/en-US/newsroom/?p=5640)
- Garmin でピッチの範囲を外れたら知らせる機能は、確かめていない。

**差は3つ**：①上半身の姿勢を見る（時計は手首にあるので見えない）、②直し方を言葉で言う（時計は数字と振動だけ）、③声を減らして身につけさせる（時計は外れるたびに鳴り続ける）。

**無料版の弱み**：腰のスマホで見られるものは時計とほぼ重なる。差は声のかけ方だけ。走っている最中と走った後に「姿勢はカメラやセンサーで見られる」と見せること、胸に付けた人には上体の前傾も見せることで補う。

### 6. 腰スマホと時計・ほかのアプリ（2026-12-10 調べ直し。本人の頼み「この比較表は大事なので、いつでも参照できるように」）

ストアの説明（iTunes の検索 API・Google Play のページ、2026-12-10 に読んだ値）と公式ページで調べた。どのアプリ・時計も実際には使っていない。

**スマホを腰・ポケットに入れて、走っている最中にフォームを声で直すアプリは、見つからなかった。**（2027-01-01 追記：[RunSense](https://apps.apple.com/app/id6763195853) が「端末の動きのセンサーで、崩れたら振動と声」とうたっている。付ける場所は未確認。上の地図の3に載せた）近いもの：

| 名前 | 何が違うか |
|---|---|
| Flyrun（Motivactiv） | スマホだけでピッチ・歩幅・接地時間・滞空時間・接地の左右を測るが、見せるのは走ったあと（地図の上）。Android だけ。★3.8・1.53K件、更新 2026-11-24。最中に声で言うかは説明にない（未確認） |
| StrideCoach（Beflex） | 声で直すが、測るのは AirPods。iPhone だけの段はフォームを測らない（[機能の表](https://stridecoach-beflex.web.app/features)）。版 2.8（2026-04-09） |
| Runmetrix（カシオ） | 声で直すが、別売りの腰のセンサーとイヤホンが要る。トレッドミルは非対応のまま（[rtc](https://runmetrix.casio.com/jp/rtc/)）。版 1.4.2（2026-11-11）、日本 3,495件・★4.55。センサーの生産完了は未確認 |
| ランニングマン（F DESIGN WORKS）、Velo、하이러너스、PaceBeat、StrideCue | ピッチだけ、または測るものが書いていない、または時計で測る。どれも評価0件か少ない |
| Lumo Run | ストアから消えている（App Store 米・日で0件、Google Play は 404）。公式の終了の告知は見つからない（上の「販売終了」は、正しくは「ストアから消えている」） |

**時計との比べ（watchOS 27・Garmin）**

| | Apple Watch | Garmin | 腰スマホ（このアプリ） |
|---|---|---|---|
| 要るもの | 時計（Series 9 以降・SE 3・Ultra 2 以降）＋ iPhone 11 以降［1］ | 時計（手首だけでフォームの値は Forerunner 265・965 以降） | iPhone とベルト・ポーチ |
| ピッチ・上下動・接地時間 | ○［2］ | ○ | ○（声はピッチと、接地の増えを「腰が沈んでいる」と言う試し〔2026-12-10〕。上下動は測って記録するだけ） |
| 歩幅・パワー | ○（パワーは外だけ）［2］ | ○ | × |
| 腰の沈み・左右 | × | △（左右は胸ベルトなどが要る） | △（記録だけ） |
| 測り方の確からしさ（下の「手首と腰」） | ピッチは足のセンサーと誤差 4.1%。接地時間は 19% ずれた。上下動は正解の機器と比べた研究なし | 手首だけの値を正解の機器と比べた研究なし。胸ベルトは検証が厚い | ピッチは足首のセンサーとほぼ同じ（実機2本）。上下動・接地は正解の機器と比べていない。ポーチの揺れで上下動が変わった例（付け直しだけで 4.6→7.2cm、2026-10-19） |
| 走っている最中の知らせ | 自分で決めた範囲を外れたら通知（ペース・パワー・ピッチ・心拍）［3］。音声フィードバックで主な通知を読み上げられる［4］ | 範囲を外れたら画面のメッセージ（ピッチの範囲もある）［5］ | 声とメトロノーム |
| 直し方を言葉で言う | ×。Workout Buddy は励まし・記録の更新・ペースや距離の進み具合・走ったあとのまとめだけ［6］ | × | ○（「小さな歩幅で、軽く刻んでください」） |
| 日本語の声 | Workout Buddy は英語とスペイン語だけ［6］［7］ | 未確認 | ○ |
| 比べる相手 | 自分で決めた線（フォームの値の目安は Apple の文書にない） | 一般の目安（色のゲージ） | 走り始めの自分 |
| 声をだんだん減らす | 書いていない | 書いていない | ○ |
| 画面を消して・ポケットで | 手首 | 手首 | ○（iPhone アプリ） |
| 値段 | 時計の値段 | 時計の値段（Forerunner 70 は $249.99［8］） | 無料 |

- ［1］[Apple newsroom 2026-09-09](https://www.apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence/)、［2］[Workout views and running metrics（watchOS 27）](https://support.apple.com/guide/watch/workout-views-and-running-metrics-apd1f24d4d35/27/watchos/27)、［3］[ワークアウトのストアのページ](https://apps.apple.com/us/app/workout/id1584215851)・[Create a Custom Workout](https://support.apple.com/guide/watch/create-a-custom-workout-apd66fcd5c5c/27/watchos/27)、［4］[Start a workout](https://support.apple.com/guide/watch/start-a-workout-apdd16e8761a/27/watchos/27)、［5］[Forerunner 165 の Activity Alerts](https://www8.garmin.com/manuals-apac/webhelp/forerunner165series/EN-SG/GUID-4643EFD8-62B6-43C8-941D-81CE31F6E2F1-2545.html)、［6］[Use Workout Buddy（watchOS 27）](https://support.apple.com/guide/watch/use-workout-buddy-apd65c7938e6/27/watchos/27)、［7］[watchOS 27 Feature Availability](https://www.apple.com/watchos/feature-availability/)、［8］[Garmin の発表](https://www.garmin.com/en-US/newsroom/press-release/sports-fitness/run-further-with-forerunner-70-and-forerunner-170-from-garmin/)
- ［2］［6］の Workout Buddy の言語と言う中身は、司令塔も Apple のページで確かめた（Feature Availability の地域の一覧は、ページの一部を要約で読んだ）
- **手首と腰（測り方の確からしさ、2026-12-10 調べ）**
  - 手首と腰を同じ人・同じ正解の機器で比べた研究は見つからなかった。手首だけの上下動・接地時間を正解の機器（モーションキャプチャ・床反力）と比べた査読つきの研究も、Apple・Garmin とも見つからなかった。Apple・Garmin とも計算のしかたは公開していない（Garmin は、全部の項目には胸ベルトか腰の RD Pod が要ると書いている）
  - Apple Watch Series 7（watchOS 9）と靴ひもの RunScribe の比べ（65人・191本、正解の機器ではない）：平均ピッチ 162.8 対 169.1 歩/分、MAE 6.8、MAPE 4.1%、CCC 0.66。接地時間 254.5 対 318.1 ms、MAE 66.6 ms、MAPE 19.0%、CCC 0.30（表1。司令塔も本文で確かめた）— [Meingast 2025](https://doi.org/10.3390/s25175553)
  - 胸ベルトは検証が厚い（HRM-Pro のピッチ ICC 0.99、接地時間 ICC 0.83〜0.97 — [Willy 2026](https://doi.org/10.1002/ejsc.70215)）。腰はしっかり固定すれば上下動・接地がよく合う（仙骨の IMU で接地 +9〜+19 ms、100人 — Patoz 2021）が、ウエストに挟む・巻く市販品は大きくずれた例がある（Myotest の接地 34% 短い — Gindre 2016、RunScribe Sacral の上下動は時速15kmで ICC 0.37 — [Ruiz-Malagón 2023](https://doi.org/10.3390/s23052604)）
  - このアプリの腰スマホ：ピッチは実機2本で1歩の平均時間が足首のセンサーとほぼ同じ（`sim/result-phone-side-real.md`）。上下動・有効接地時間は正解の機器と比べていない。有効接地時間は本当の接地時間ではなく（実機 140〜171 ms、足首 240〜264 ms）、左右差は大きく出すぎる。だから値そのものではなく「走り始めの自分からの変わり」で見ている
  - 読み：上下動と接地は腰（体幹）が筋がよいが、「腰が手首より正確」と直接示した研究はない。腰の強みは、しっかり付けたときだけ。ピッチは手首でも誤差 4% ほど
- 確かめていない：Apple Watch の通知が振動か音か、Garmin の声の日本語、時計が同じ通知を何度も鳴らすか
- 見立て：測る項目は時計のほうが多い。違いは「日本語の声で、何をどう直すかを言い、だんだん減らす」こと。いちばんの心配は Workout Buddy が日本語とフォームの声に広がること。時計では見えない腰の沈みなどを声にするのが強みになる

## 見立て（2027-01-01）

1. カメラで見続けて、その場で声で直す席は、まだちゃんとした製品がいない。ただ、RunAlign（間をあけて10秒だけ見て声を1つ）が入ってきた。「見続けて、崩れたときだけ言う」「今日の自分と正しいフォームを基準にする」「日本語」が差になる。RunAlign が実際に動くか・評価が付くかを来月見る。
2. 一番近いのは StrideCoach（AirPods だけ、外でも使える）。手軽さは向こうが上。こちらの差は**全身の姿勢が見える**こと。腰スマホの席には RunSense（端末のセンサーで、崩れたら声と振動）がうたい始めた。
3. Lumo Run が販売終了していることから、個人に月額で払い続けてもらうのは難しい。
4. 後から入ってくるなら Ochy。今は英語のみで、靴店の売り場の道具に力を入れているので、日本では時間がある。
5. ジム・コーチ向けでは強みがある。Visbody はトレッドミルごと買い替えさせるが、こちらは**今あるトレッドミルにスマホを置くだけ**。Peloton・Technogym も、走りながらの声のフォーム指導はまだ出していない。
6. 時計は変わらない。Workout Buddy は英語とスペイン語のまま、watchOS 27.2 にフォームの新しい機能は見つからなかった。Garmin も声でフォームを直す機能は見つからなかった。
7. 名前：Garmin の時計に入れるよその人のアプリに「[RunFormCoach](https://apps.garmin.com/en-US/apps/26271b4b-660c-44c3-be6e-cb736013f9db)」（心拍あたりの距離など、走りの効率を出す。無料、★4.7、1,000以上。検索の要約）がある。英語の名前（RUN FORM COACH）で出すときは、かぶることを覚えておく。

## 調べた記録

### 2027-01-01

- **この調べの環境から、App Store・Google Play・iTunes の検索 API・公式サイト（ochy.io・runmetrix.casio.com など）を開けなかった**（通信の設定で止められた）。そのため、今回は Web 検索の結果の要約で調べた。ストアの版・評価数・料金は、どれもページで確かめていない。GitHub だけは開けた。
- **同じ席の新顔：[RunAlign: Knees and Spine](https://apps.apple.com/app/id6829002871)**。トレッドミルの横か前の iPhone で、1〜5分ごとに10秒だけフォームを見て、短い声を1つ言う、とうたう。見続ける形ではない。開発元・料金・評価は未確認。
- GitHub の試作 [runningcoach](https://github.com/aileene9-personal/runningcoach)：ブラウザ＋MediaPipe、トレッドミル、約25秒ごとに声を1つ、崩れが約6秒続いたら言う、減らす。このアプリの考え方に近い。星0で、製品ではない。
- 腰スマホに近い新顔：[RunSense](https://apps.apple.com/app/id6763195853)。端末の動きのセンサーで、崩れたら振動と声で知らせる、とうたう（声は有料版）。付ける場所は未確認。
- 撮ってから解析の新顔：[Twinrun](https://apps.apple.com/app/id6841560862)（トップ選手の走りと重ねる。解析ごとに払う）、[GaitLab Coach](https://apps.apple.com/us/app/gaitlab-coach-run-pain-free/id6755685826)（60秒の動画で点と4週間の計画）、[KneeDrive](https://apps.apple.com/us/app/kneedrive/id6761278359)（撮ってすぐ見る「ライブ」）、[Run Fun Voice Coach](https://apps.apple.com/app/id6752311992)（声は Apple Watch のデータ、カメラは撮った後）。
- Ochy：その場で見るモードは見つからなかった。Google Play は 2026-12-19 に更新。足の3D計測の Volumental とつなぎ、イギリスの靴店で使われ始めた（[2026-11 の記事](https://product.ferryman.app/en/articles/2026-11-03-ochy/)）。
- StrideCoach：米国で約28件・平均約4.7、日本は16件のまま（要約の値）。上体や腰、トレッドミル対応は見つからなかった。
- RunForm AI - Running Coach：評価は0件のまま（よそのアプリの集計サイトの値）。無料で月5回、あとは定期払いの形に変わったらしい（要約）。
- RUN!（TNQ Tech）：2026年の更新は見つからなかった。Runmetrix：ストアの説明に「トレッドミル計測に対応」。リアルタイムコーチングがトレッドミルで使えるかは未確認。
- Peloton の Run Analysis は走った後だけのまま。Technogym は Google Cloud と組んだ AI を発表したが、カメラのランの指導は見つからなかった。
- 時計：Workout Buddy は英語とスペイン語のまま（[Apple のユーザガイド](https://support.apple.com/en-ae/guide/watch/apd65c7938e6/watchos)）。watchOS 27.2・Garmin に、姿勢を見る・言葉で直し方を言う機能は見つからなかった。
- 料金：解析ごと・買い切り（Twinrun・GaitLab）と、無料の回数つきの定期払い（RunForm AI）が増えた。月額の相場は確かめていない。
- どのアプリも実際には使っていない。

### 2026-10-20（海外と競合を足した）

- 海外の YouTuber（22チャンネル）と競合アプリを `~/Developer/research-data/creators-overseas-2026-10-20.md` にまとめた（専門家の言うことの一致と食い違いも）。
- StrideCoach の Beflex は韓国の会社（KAIST の研究者が作った）。前回「国内」としたのは誤り。
- 大手は走っている最中の声を避けた（Peloton）か、外だけにした（Runmetrix）。カメラで走りながら声をうたう製品は今も RunForm AI だけ（評価は表示されないまま）。

### 2026-10-09（初回）

- 上の地図を作った。
- 前回の見立てで「大手がすでにやっている」と書いたのは誤り。その場で声をかけるとうたうのは RunForm AI（個人開発）だけだった。
- どのアプリも実際には使っていない。宣伝文とストアのページでの確認。

## 次に調べるとき

前回からの**変化**を中心に見て、上の「調べた記録」に日付を付けて追記する。地図と見立ても書き換える。

1. **同じ席への新顔**：カメラで走りを見続けて、その場で声で直すアプリが出ていないか
   - 検索例：`real-time running form feedback app camera voice`、`ランニングフォーム リアルタイム 音声 カメラ`
   - App Store・Google Play で「running form」「ランニングフォーム」の新着
2. **Ochy**：その場で見るモード、音声、日本語対応が入っていないか。ストアの更新履歴と ochy.io のブログ
3. **StrideCoach**：評価数の伸び、上体や腰まで測るようになっていないか、トレッドミル対応
4. **RunForm AI - Running Coach**：評価が付き始めたか（実際に動くかの手がかり）
5. **RUN!**・国内の個人開発：その場で見る機能が足されていないか
6. **ジム向け**：トレッドミルのメーカー（Technogym・Life Fitness・国内のジムチェーン）がカメラでのフォーム指導を入れていないか
7. 料金の変化（月額の相場）
8. **前回見つけた新顔**：RunAlign（id6829002871。いちばん大事。開発元・料金・評価数・出た日・本当に見続けないのか）、RunSense（id6763195853。付ける場所・評価数）、runningcoach（GitHub。製品になるか）、KneeDrive・Twinrun・GaitLab Coach・Run Fun Voice Coach
   - 検索例：`treadmill form monitor voice cue iPhone camera`、`running form real time motion sensors voice alerts`
   - **調べる環境の通信の設定で、apps.apple.com・itunes.apple.com・play.google.com と主な公式サイトを開けるようにしておく。** 2027-01-01 は止められて、検索の要約でしか確かめられなかった
9. **時計（Apple Watch・Garmin）**：姿勢（猫背・上体の前傾）を測り始めていないか、走っている最中に言葉で直し方を言うようになっていないか。watchOS と Garmin の新機能の発表。上の比較表も書き換える
