# 上半身まである走りの研究データ（2026-11-26 調べ）

Blender の体（MakeHuman）を研究データで動かし、胸・額・手首・足首・腰のスマホを何千通りもの付け方で置いて、アプリの判定と較正がずれを吸収できるかを確かめたい。RBDS（Fukuchi 2017）は骨盤と脚の印しかないので、胸・頭・腕まである走りのデータを探した。データはまだ取ってきていない（ページと、小さい説明のファイルだけを読んだ）。

- ラベル：「本文」は論文の本文。「データのページ」は置き場のページや、そこにある説明のファイル（readme など）。「要旨」は要旨や検索の見出しだけ。「推測」はこちらの見積もり。
- ほかに2つ使った：「手元のファイル」は `~/Developer/research-data/` にもうあるファイルを、こちらで開いて見たもの。「ファイルの頭」は、置き場の zip の目次と、中の c3d の頭（印の名前・コマ数）だけを範囲を指定して読んだもの（中身のデータは取っていない）。
- 取れなかったところ：PMC のページは自動の取得をはじいた（NCBI の API の efetch では本文が読めた）。Europe PMC の API はこの日、500 のエラーだった。ScienceDirect と Adelaide 大学の figshare のページは 403。Halle 大学の文献庫はボット確認の画面で止まった（回り込みはしていない）。Yareta（Grouvel 2023 の置き場）は画面を JavaScript で作るので、ライセンスの欄が読めなかった。

## 1. まとめ

- **手元にもう上半身まであるデータがある。** Riglet 2024（`RIGLET_DIR`、30人）は、頭の4つ（LFHD・RFHD・LBHD・RBHD）・耳の後ろ（LMAS・RMAS）・額の真ん中（GLAB）・C7・T2・T10・CLAV・STRN・RBAK・肩・上腕・肘・前腕・手首の2つ・指まで、全身の印がある（手元のファイル）。いまは頭と肩の関節の中心しか使っていない（`sim/riglet.ts`）。**まずこれを Blender の体に入れるのがいちばん早い。** ただしトレッドミルの床反力はなく、わざと姿勢を変えた走りもない。
- **本物の IMU と光学式の印を同時に取った走りは、Bath（Carter ら 2024、50人）がいちばんよい。** 仙骨・T10・左の上腕・左の手首・左の太もも・左のすね の6つの IMU（加速度とジャイロ）が、印・床反力といっしょに c3d に入っている（ファイルの頭）。速さ4つ×坂3つ、1本 2分以上（1人で見た）、CC BY。**頭の印はない。**
- **わざと姿勢を変えた走りは、上体の前傾だけ見つかった。** Braun ら（Offenburg、28人、秒速 2.5m）は、耳で聞く指示で上体を 28°・20°・12°・4°・−2° に保たせ、78個の全身の印と床反力を取っている（本文・データのページ）。CC BY。ただし生の記録は各条件**4歩だけ**。Van Hooren 2024（手元）にも「少し前に倒す」があるが、角度は決めていない。
- **猫背・頭を前に・腰を落とす・弾む・疲れで崩れた、の全身のデータは見つからなかった。** 探した範囲では、頭を前に出した走り、猫背にした走りの公開データはない。疲れは、腰の IMU 1つだけのもの（Kathirgamanathan 2024）と、脚だけのもの（Mei 2022）しか見つからなかった。
- **頭に本物の IMU を付けた走りは、見つかった中では Kuopio Full-Body（2025、13人）だけ。** ヘッドバンド・胸骨・骨盤・両腕などに Xsens を13個付け、全身の印と同時に取った。ただしゆっくりのジョグ（1人ずつ秒速 1.5〜2.8m、60秒）と、IMU が 60Hz なのが弱い。CC BY、約 37GB。

## 2. 表

「上半身」は、胸・頭・腕の印があるか。速さの km/h はこちらで換算したもの。

| データ | 出典 | 人数 | 速さ・長さ | 上半身の印 | 床反力 | わざとの姿勢 | ライセンス | 容量・形式 | 取り方 | このアプリでの使い道 |
|---|---|---|---|---|---|---|---|---|---|---|
| **Riglet 2024**（手元） | Sci Data 11:556、[figshare](https://doi.org/10.6084/m9.figshare.25592865.v1) | 30 | 楽なペース（本人が選ぶ）と +2km/h、各2分（本文）。7日あけて2回（本文） | **あり**：頭4・耳の後ろ2・額・C7・T2・T10・CLAV・STRN・RBAK・肩・上腕・肘・前腕・手首2・指（手元のファイル） | トレッドミルでは**なし**（床の力の板は地面の走りだけ。本文） | なし | **CC0**（figshare の API） | zip 1つ 30.4GB（figshare の API）。c3d・csv。手元は1回目のトレッドミルの走りだけ 3.1GB | 登録なし。範囲を指定して必要なファイルだけ取れる（前に取ったやり方） | 全身の体を動かす本線。**胸と骨盤に付けた本物の IMU の箱の動き**（IMU の信号は非公開）。2回目は印を貼り直している |
| **Bath / Carter 2024** | [Bath のデータの置き場](https://researchdata.bath.ac.uk/1341/)、doi 10.15125/BATH-01341 | 50（男25・女25） | 本人の楽なペース（時速 7.5〜15.3km、真ん中 10.9）の 90・100・110% と時速 12km、坂 +1・+6・−4%（データのページ）。1本 120秒、時速12km は 180秒、ふつうの速さは 262秒より長い（ファイルの頭。P002 の1人で見た） | **あり（頭はなし）**：胸骨の上（SJN）・C7・両肩（肩鎖関節）・両肘の外・両手首（橈骨と尺骨）（データのページ・ファイルの頭） | あり（走りは片方のベルトだけ。1000Hz） | なし（坂と速さだけ） | **CC BY 4.0** | 1人 459〜612MB の zip ×50、合わせて約 28.9GB（ページの数を足した）。c3d | 登録なし（データのページ） | **本物の IMU と印の突き合わせ**（仙骨・T10・左の上腕・左の手首・左の太もも・左のすね、Delsys の加速度とジャイロが c3d の中）。腰のスマホ・胸のセンサーの皮膚の揺れを確かめる |
| **Braun ら 2025 上体の前傾** | J Sport Health Sci 2025（doi 10.1016/j.jshs.2024.100985）、[Zenodo 17076278](https://zenodo.org/records/17076278) | 28（データのページ。JSHS の論文は30人） | 秒速 2.5m（時速9km）。各条件5分走り、**生の記録は最後の1分から4歩だけ**（データのページ） | あり（78個の全身の印。頭の印があるかは**確かめていない**。C7 と鎖骨の印はある＝本文） | あり（2000Hz） | **あり**：上体の前傾を耳の指示で 28.3°・20.4°・11.6°・4.2°・−2.0°（平均、本文）と、本人が選ぶ角度 | **CC BY 4.0** | 生の記録 172MB（ほかに平均の値・シミュレーション）。c3d | 登録なし | 「前傾が大きすぎる」の答えつきの材料（角度がそろっている）。4歩しかないので、長い走りは作れない |
| **Braun ら 2026 前傾＋つまずき** | [Zenodo 18611395](https://zenodo.org/records/18611395) | 16 | 秒速 2.5m。前傾の条件ごとに5本、ふつうの走りとベルトを急に速める揺さぶりの両方（データのページ）。1本の長さは確かめていない | 全身の模型で処理（印の一覧は**確かめていない**） | あり | **あり**（前傾の条件。角度は確かめていない） | **CC BY 4.0** | zip 1つ 9.7GB。c3d・OpenSim | 登録なし | 前傾の別の材料。揺さぶりの区間は切って使う |
| **Kuopio Full-Body 2025** | [Zenodo 17826878](https://zenodo.org/records/17826878)（Beattie ら） | 13 | トレッドミルのジョグ 60秒。readme は秒速 1.0〜2.0m、参加者の表では 1.5〜2.8m（時速 5.4〜10km）（データのページ） | **あり**：ヘッドバンドの頭4・C7・T10・CLAV・STRN・RBAK・肩・上腕・肘・前腕・手首2・指 | トレッドミルの力の板あり（ジョグで取ったかは確かめていない） | なし | **CC BY 4.0** | 3つの zip で約 36.7GB（raw・extracted・aligned）。形式の細かいところは確かめていない | 登録なし | **頭（ヘッドバンド）・胸骨・骨盤・両腕などの本物の IMU（Xsens 13個、60Hz）** と印。額のセンサーの揺れを見る唯一の材料。IMU と頭・骨盤・すねには印も付いている |
| **Van Hooren 2024**（手元） | Data in Brief 54:110312、[OSF](https://osf.io/7qbxc/) | 19 | 秒速 2.78・3.0・3.33・4.0・5.0m（時速 10〜18km）、坂、ピッチ ±10歩、前傾。各1分（3.33 は4分）（本文） | **少し**：C7・T10・剣状突起（XIPH）・胸骨の上（JN）だけ。頭・肩・腕はない（手元のファイル） | あり | **あり**：「少し前に倒して」。角度は決めず目で見ただけ（本文） | CC BY（論文。OSF にライセンスの欄はない） | 手元 2.7GB ほか。c3d | 登録なし | 胸の向き（C7・T10・JN・XIPH）は作れる。頭と腕はない |
| **Hamner & Delp 2013** | J Biomech 46:780、[SimTK nmbl_running](https://simtk.org/home/nmbl_running) | 10（男） | 秒速 2・3・4・5m（本文） | 54個（本文）。どこに付けたかは**確かめていない**（模型には腕が入っている） | あり | なし | ページに「MIT Use Agreement」とあるが、中身は**確かめていない** | 確かめていない | ログインが要るかは確かめていない | 速い走りまでの全身の材料の候補。中身を見てから |
| **Grouvel 2023** | Sci Data 10:180、[Yareta](https://doi.org/10.26037/yareta:xkxgaw6ewjdhfntdhtj7upepxy) | 10 | 10m の通路を、全力でない自分の速さで走る（本文）。1本は数秒（推測） | あり：脚は CGM1.0、上半身は Plug-in Gait（本文）。頭の印は確かめていない | あり（床の力の板3枚） | なし | 論文は CC BY。データのライセンスは**確かめていない** | 確かめていない | 確かめていない | 胴・骨盤・脚の8つの IMU（Physilog）に**印の束が付いていて、IMU の向きが印で分かる**。短いので付け方のずれの確かめだけ |
| **CMU Mocap** | [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu/) | 「run」で多数の人・本 | 地面を走る。撮れる広さが 3m×8m（データのページ）なので1本は数秒（推測） | 41個の全身の印（データのページ。位置の一覧は図と文書にあり、ここでは見ていない） | なし | なし（向きを変える・止まるはある） | 「すべての使い方で自由」「研究で自由。売る製品に入れてよいが、データそのものを売ってはいけない」（データのページ） | c3d 全部で 4GB 超（データのページ）。asf/amc | 登録なし。全部を自動で取るのはやめてと書いてある | 短いので、付け方のずれの止まった絵を作るくらい |
| **AMASS** | [amass.is.tue.mpg.de](https://amass.is.tue.mpg.de/) | 300人より多い・40時間より長い（データのページ） | 走りがどれだけ入っているかは確かめていない | 印ではなく、**体の表面（SMPL）**がそのまま出る | なし | 確かめていない | **商用でない研究・教育・芸術だけ**。人に渡せない。商用の学習にも使えない（データのページ） | 確かめていない | **登録が要る** | 体の表面にそのまま仮想のセンサーを置ける。ただしライセンスが製品とぶつかる |
| Wang ら 2023（Twente） | Wearable Technol 4:e11、[Zenodo 6457662](https://zenodo.org/records/6457662) | 12（論文の分析は9） | トレッドミル 時速 6.3・8.8・9.9km（データのページ・本文） | 胴と脚の33個。頭と腕は書いていない（本文） | あり | なし | Zenodo にライセンスの欄がない（**確かめていない**） | 約 31GB | 登録なし | 脚と胸骨の Xsens と印。上半身が足りない |
| Adelaide（McConnochie ら） | [figshare](https://doi.org/10.25909/25467889.v2)、コード [GitHub](https://github.com/GraceEMc/IMURunKinematics) | 6 | トレッドミル 3つの速さ（figshare の API） | 模型は脚と胴。印の位置は確かめていない | 確かめていない | なし | CC BY 4.0（figshare の API） | 153MB | 登録なし | 8つの IMU と印。小さい |

### 見たが、上半身が足りないもの

| データ | 分かったこと | ラベル |
|---|---|---|
| Ferber ら 2024（Running Injury Clinic、1798人） | 下半身の7つの部分だけ。1本 25〜60秒。CC BY 4.0、22.7GB | データのページ（figshare の API） |
| Mei ら 2022（5km 走る前と後、男20人） | 題が「下肢の関節」。生の c3d 36MB、CC BY 4.0。上半身の印は確かめていない | 要旨・データのページ |
| Kathirgamanathan ら 2024（疲れ） | 腰に Shimmer3 の IMU 1つだけ。19人、400m を疲れる前と後（あいだにビープテスト）。CC BY 4.0、656MB。印はない | データのページ |
| KIT Whole-Body Human Motion Database | 走りはある。ダウンロードにはアカウントが要る。データのライセンスは書いていない。印の一覧は見ていない | データのページ |

**確かめていないもの**（名前だけ挙げる。中身は見ていない）：TotalCapture、HumanEva、HuMoD（TU Darmstadt）、Matijevich 2019（CC BY・1.4GB までは見た。印は見ていない）、Twente の外で走った IMU のデータ（胸骨と手首の IMU あり、と検索の見出しだけ）。

## 3. 1つずつ

### 3-1. Riglet 2024（手元にある）

- 中身（本文）：30人、2回（7日あけて）。1回目と2回目で、印を貼る・立った記録・歩く・走るをもう一度やる（手順の3〜8）。トレッドミルは楽なペースと +2km/h を各2分、間に1分休み。Vicon 18台、100Hz。印は Conventional Gait Model 2.5 の全身の63個。
- 床反力（本文）：床に埋めた力の板2枚は、地面を歩く・走るときだけ。トレッドミルにはない。
- **IMU（本文）**：「3つの印を付けた IMU も付けた（IMU のデータは外の会社のもので、公開していない）」。手元のファイルには `TrunkIMUO/P/L`・`PelvisIMUO/P/L`・両太もも・両すねの IMU の点が入っている（手元のファイル）。こちらで12人を見ると、胴の IMU の点は CLAV から 7〜14cm・STRN から 8〜18cm（胸の前）、骨盤の IMU の点は左の PSIS から 5〜6cm（腰の後ろ）だった（手元のファイル、こちらの計算）。これらの点が IMU の箱の印そのものか、Nexus が箱の印から作った点かは確かめていない。
- 使い道（推測）：骨（胸郭・骨盤）の向きと、ベルトで留めた本物の箱の向きのずれが、走っている間どれだけ動くかが、30人分取れる。胸のセンサー・腰のスマホの「ゆるさ」の大きさの実物の材料になる。2回目の記録で、同じ人の印の貼り直しのずれも見られる。
- 手元にないもの：2回目（Session2）と、地面の走り。取るなら前と同じく、zip の中の必要なファイルだけを範囲を指定して取る。

### 3-2. Bath / Carter 2024

- 中身（データのページ）：50人（男25・女25、経験もいろいろ）。Bertec の床反力つきの左右に分かれたトレッドミル。Qualisys 12台、印 250Hz、床反力 1000Hz、IMU（Delsys Trigno）519Hz。IMU はテープかベルトで、左のすねの内側・左の太ももの外・仙骨・T10・左の上腕の外・左の手首。全部を同じ時計で c3d にまとめた。疲れが入らないよう、休みは好きなだけ取らせた。
- 速さ（データのページ）：楽なペースは「30分以上の楽な走り」の自己申告。その 90%・100%・110% と、全員 時速 12km。坂は +1%（平ら）・+6%（上り）・−4%（下り）。歩きもある。
- 印（データのページの MarkerSet_Info.docx と、ファイルの頭）：走りの記録には SJN・CV7・LSAJ・RSAJ・LHLE・RHLE・LRSP・LUSP・RRSP・RUSP・骨盤4・太もも・すねの4つの束・足の印・トレッドミルの角4つ。**頭の印はない。** IMU の箱には印が付いていない（一覧にない）。
- IMU の信号（ファイルの頭）：P002 の `flatrun_norm` の analog に、Wrist・Upperarm・T10・Sacrum・Thigh・Tibia の ACC X/Y/Z と GYRO X/Y/Z（合わせて36本）と、Channel_01〜12 の12本（床反力と見られる。推測）。analog の速さは 1500Hz と書いてある（519Hz から直したものかは確かめていない）。
- 長さ（ファイルの頭、P002 の1人）：走り 120秒、時速12km 180秒、ふつうの速さは c3d の頭の数が 65535 コマ（262秒）で頭打ち。ファイルの大きさから約5分（推測）。
- 使い道：腰のスマホ（仙骨の近く）と胸のセンサー（T10 は背中側）の本物の揺れを、骨盤・胸郭の印の向きと比べられる。50人・速さ4つ・坂3つ。手首のセンサーも左だけある。

### 3-3. Braun ら 上体の前傾（2025）と、前傾＋つまずき（2026）

- 前傾（本文）：30人、秒速 2.5m、5つの決めた前傾を各5分、順番はばらばら。上体の角度を画面に出し、3歩続けて 5° より外れたら指導者が声で直した。平均は 28.3°・20.4°・11.6°・4.2°・−2.0°。最後の1分を記録した。印は 78個の全身（Qualisys 24台、200Hz）。上体の軸は、両股関節の中心の真ん中から、鎖骨の印と C7 の真ん中へ。
- 置き場（データのページの ReadMe.docx）：28人。フォルダの名前は 25・15・5（前）、5・15（後ろ）、本人が選ぶ。**各条件の生の c3d は最後の1分から4歩だけ**（右のかかとが着いてから次に着くまで ×4）。印の位置は Willwacher ら 2016 を見るように書いてある（その論文は読んでいない）。
- 前傾＋つまずき（データのページの ReadMe.txt）：16人、秒速 2.5m、前傾の条件ごとに5本。ふつうの走りと、ベルトを急に速める揺さぶりが入っている。印の数は書いていない。
- 使い道：前傾の角度がはっきりそろった答えつきの材料。胸のセンサーの「その速さで正しい前傾」（`CHEST_EXPECT`）から外れたときに、仮想のセンサーで本当に外れと出るかを見られる。ただし前傾は猫背とはちがう（上体をまっすぐのまま倒す）。4歩なので、10秒より長い走りはそのままでは作れない。

### 3-4. Kuopio Full-Body 2025

- 中身（データのページの readme と参加者の表）：13人、2025年3〜9月。Vicon 10台 1000Hz、Xsens MTw Awinda 13個 60Hz、Delsys の筋電。走りに当たるのはトレッドミルのジョグ 60秒だけ。
- 印（readme）：ヘッドバンドの LBHD・RBHD（IMU のヘッドバンドの印）・RFHD・LFHD、C7・T10・CLAV・STRN・RBAK、両肩・上腕・肘・前腕・手首2・指、骨盤、IMU_PELVIS・IMU_LTIB・IMU_RTIB、脚と足。
- IMU（readme）：両足・両すね・両太もも・骨盤・胸骨・両上腕・両前腕・頭。
- 気をつけること：readme のジョグの速さ（秒速 1.0〜2.0m）と参加者の表（1.5〜2.8m）が合わない。ゆっくりなので、時速 10km より速い走りの材料にはならない。IMU が 60Hz なので、着地の衝撃は見られない。

### 3-5. AMASS（商用でない研究だけ）

- 中身（データのページ）：15の光学式の記録を、体の表面の模型（SMPL）にそろえたもの。300人より多く、40時間より長い。どの元データが入っているかはページに書いていない（確かめていない）。
- ライセンス（データのページ）：商用でない研究・教育・芸術だけ。商用の製品やサービスに入れてはいけない。人に渡してはいけない。商用のための学習もだめ。登録が要る。
- 使い道（推測）：体の表面がそのまま動くので、皮膚の上にセンサーを置くのはいちばん楽。ただしこのアプリはいずれ人に使ってもらうので、ここから作った数を製品の線に使うのは避けたほうがよい。使うなら確かめの材料だけにして、そう書く。

## 4. おすすめの順

1. **Riglet（手元）を Blender の体に入れる。** 新しく取ってくるものがなく、頭・胸・腕まであり、30人×2つの速さ（手元は1回目だけ。2回目は取れば使える）。胸と骨盤の IMU の点もある（箱の印そのものか、作った点かは確かめていない）。CC0。足りないのは床反力（トレッドミル）とわざとの崩れ。
2. **Bath を取る（約 29GB、CC BY）。** 本物の IMU と印が同時にある、いちばん大きな走りのデータ。速さ4つ・坂3つで、1本 2分以上。腰のスマホと胸の皮膚の揺れを、仮想のセンサーの雑音のモデルと突き合わせられる。頭はないので、頭は Riglet で作る。まず1人分（約 0.5GB）で中身を確かめてから全部取る。
3. **Braun の前傾（172MB、CC BY）を取る。** 小さく、前傾の角度がそろっている。4歩しかないので、「同じ人の前傾の角度ごとの姿勢」を作る材料に使い、長い走りは Riglet・Bath のふつうの走りから作る。
4. **Kuopio（約 37GB、CC BY）は、額のセンサーを確かめる段になったら。** 頭に本物の IMU がある唯一のデータ。遅いジョグだけなので、優先は下げる。
5. Hamner・Grouvel・CMU・AMASS は、上の4つで足りないときに中身を見る。AMASS はライセンスの縛りが強い。

## 5. 足りないもの

- **猫背（背中を丸める）・頭を前に出す・腰を落とす・弾む・大また**を、わざとさせた全身のデータは見つからなかった。上体の前傾（Braun・Van Hooren）とピッチの変化（Van Hooren）だけ。猫背と頭は、本人の `/lab/` と `drill:pose` の記録で作るしかない（いまの方針どおり）。
- **疲れで崩れた走りの全身のデータ**は見つからなかった。腰の IMU 1つ（Kathirgamanathan）と脚だけ（Mei）。
- **額に IMU を付けて速く走ったデータ**はない（Kuopio は遅いジョグ）。
- **手首の IMU は Bath の左だけ、足首（くるぶしの上）に付けたと書いてある IMU は見つからなかった**（Bath はすねの内側、Kuopio はすねと足。すねのどの高さかは確かめていない）。足首のセンサーは、すねの記録から位置をずらして作ることになる（推測）。
- Bath・Riglet の IMU の箱の、骨に対する正確な場所は、Bath は文字の説明だけ、Riglet は信号が非公開。

## 6. 置き場と文献

- Riglet L ら (2024) 3D motion analysis dataset of healthy young adult volunteers walking and running on overground and treadmill. Sci Data 11:556. doi 10.1038/s41597-024-03420-y。データ doi 10.6084/m9.figshare.25592865.v1（CC0）
- Carter J, Chen X, Cazzola D, Trewartha G, Preatoni E (2024) Full Body Kinematics and Ground Reaction Forces of Fifty Heterogeneous Runners Completing Treadmill Running at Various Speeds and Gradients. University of Bath. doi 10.15125/BATH-01341（CC BY 4.0）
- Braun L ら (2025) Managing lower extremity loading in distance running by altering sagittal plane trunk leaning. J Sport Health Sci. doi 10.1016/j.jshs.2024.100985（本文は PMC11809138）。データ doi 10.5281/zenodo.17076278（CC BY 4.0、別の論文「Humans choose trunk lean angles consistent with minimal metabolic costs」に付くもの）
- Braun L ら (2026) Balance control after slip-like perturbations in running when systematically altering forward trunk leaning. データ doi 10.5281/zenodo.18611395（CC BY 4.0）
- Beattie A ら (2025) Kuopio Full-Body Dataset. doi 10.5281/zenodo.17826878（CC BY 4.0）
- Van Hooren B, Meijer K (2024) Dataset of running kinematics, kinetics and muscle activation at different speeds, surface gradients, cadences and with forward trunk lean. Data in Brief 54:110312（本文は PMC11737525）。データ https://osf.io/7qbxc/
- Hamner SR, Delp SL (2013) Muscle contributions to fore-aft and vertical body mass center accelerations over a range of running speeds. J Biomech 46:780–787（本文は PMC3979434）。データ https://simtk.org/home/nmbl_running
- Grouvel G ら (2023) A dataset of asymptomatic human gait and movements obtained from markers, IMUs, insoles and force plates. Sci Data 10:180。データ doi 10.26037/yareta:xkxgaw6ewjdhfntdhtj7upepxy
- Wang H ら (2023) A wearable real-time kinetic measurement sensor setup for human locomotion. Wearable Technol 4:e11（本文は PMC7614461）。データ doi 10.5281/zenodo.6457662
- Ferber R ら (2024) A Biomechanical Dataset of 1,798 Healthy and Injured Subjects During Treadmill Walking and Running. Sci Data 11:1232。データ figshare 24255795
- Kathirgamanathan B ら (2024) Time Series data from wearable sensors to capture the onset of Fatigue in Runners. doi 10.5281/zenodo.11114096
- CMU Graphics Lab Motion Capture Database. http://mocap.cs.cmu.edu/
- AMASS（Mahmood ら 2019, ICCV）. https://amass.is.tue.mpg.de/
