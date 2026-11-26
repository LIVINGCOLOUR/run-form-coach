# 腰落ち（膝を深く曲げて走る）の数の出どころ（2026-11-26 調べ）

仮想実験（`sim/blender-form.ts`）で腰落ちを作るのに使った数を、本文で確かめ直した。前は要旨と査読前の論文だけだった。あわせて、同じ人に「膝を曲げて」「腰を低く」「空中をなくして」と指示して走らせた、ほかの研究を探した。

- 「本文」は論文の本文（または著者の原稿）を読んだもの。「要旨」は要旨だけ。「二次」はほかの論文や学位論文が引いている内容。
- 数は読んだ本文から写した。計算したものは「計算」と書いた。推測には「推測」と書いた。
- 取れなかったところ：出版社のページ（journals.physiology.org・MDPI・JEB・Ovid）と CORE・Internet Archive Scholar・Ghent 大学の文献庫は、自動の取得をはじいた。Chrome の拡張はつながっていなかった。Playwright で出版社のページを開くのは、権限の確認で止められたので行っていない。

## 1. まとめ

- **McMahon 1987 の本文は、今回も読めなかった。** 無料で読める写しは見つからなかった（Unpaywall・Semantic Scholar・Europe PMC で「閉じている」）。要旨で、`u` は**着地のときの上下の速さ**だと確かめた。ほかの論文の式（McGowan ら 2012）でも同じ量になる。接地・空中・かたさ・膝の角度・重心の動きの本文の数は、二次の資料にしかない。
- **Khassetarash & Edwards 2026 は、まだ査読前のまま**（bioRxiv の版2、2026-08-23。Crossref と bioRxiv の API で、雑誌に載った記録はない）。本文で平均の数を確かめた。使った数（接地・空中・ピッチ・力の山）は合っていた。「空中が 7.5%・15.4% 減った」は、平均（約 48%・66% 減）と合わない。接地の時間の増え（7.5%・15.4%）と同じ数なので、写し間違いの見込み（推測）。**膝の角度・重心の動き・かたさは、この論文には書いていない。**
- 同じ研究室の**査読ずみの論文**（Khassetarash, Nigg & Edwards 2025、J Biomech）は「空中をなくす走り」で、腰落ちとは指示が違う。
- 同じ人に指示して変えた研究で、**接地中の重心の下がりだけを測った数は見つからなかった。** 見つかったのは、1歩全体の上下動が減ったという結果（Bonnaerens 2019・2022 の本文の前置き、Adams 2018 本文）と、重心の上下が変わらなかったという結果（Brašanac 2025、要旨）。
- 人と人の比べ（Lussiana 2019、本文）では、接地の割合が大きい人のほうが、**接地中の重心の下がりがわずかに小さかった**（時速10km で身長あたりの重心の高さの 5.7% と 6.4%。差は有意でない）。いまの仮想実験の「腰落ちで沈み込みは増えず、少し下がる」と向きは同じ。ただし同じ人が走り方を変えたときの数ではない。
- Khassetarash 2026 の接地と空中の時間を、ばねと重さのかんたんな式（Morin 2005）に入れると、接地中の重心の下がりは約 15% 減る（計算）。ピッチが変わらないので、この式では上下のかたさはほぼ変わらない。McMahon 1987 の「かたさが最大 82% 下がった」（二次）とは合わない。McMahon のかたさの出し方を本文で確かめられていないので、どちらが正しいかは決められない。
- **Bonnaerens 2022（本文）では、「空中をなくして」と指示すると接地の割合は増えたが、いちばん深い膝の曲がりは変わらなかった。** 接地が長い走りと、膝を深く曲げる走りは、同じではない。

## 2. 前に使った3本

### 2-1. McMahon, Valiant & Frederick 1987「Groucho running」

- J Appl Physiol 62(6):2326–2337。[doi:10.1152/jappl.1987.62.6.2326](https://doi.org/10.1152/jappl.1987.62.6.2326)。PubMed 3610929。
- 読めたもの：**要旨だけ**（[Europe PMC](https://europepmc.org/article/MED/3610929)）。本文の数は二次。
- 試したこと：Europe PMC（PMC なし）、Unpaywall（OA なし）、Semantic Scholar（`CLOSED`）、Internet Archive Scholar・fatcat（はじかれた）、Google での PDF 探し（見つからない）。出版社のページは前回はじかれたので、もう一度は取りに行っていない。

**要旨で確かめたこと**

- トレッドミルで、ふつうと膝を曲げた姿勢で走った。別の実験では、走路を走って床反力計を踏んだ。
- 膝を曲げると、体の上下のかたさが下がる。足から頭への衝撃が減る。酸素の消費は最大で約 50% 増える。
- 新しい無次元の数 `uω0/g`：`ω0` は体を表すばねと重さの固有の角振動数、`g` は重力、**`u` は着地のときの上下の速さ**。ふつうの走りで 1 に近く、深く曲げて空中がほとんどなくなると 0 に近づく。

**`uω0/g` の形（確かめたこと）**

- McGowan ら 2012（J R Soc Interface、[PMC3385759](https://pmc.ncbi.nlm.nih.gov/articles/PMC3385759/)、本文）は、Groucho 数を `Gr = Kvert^(1/2) × Fr_vert`、`Fr_vert = v/(g·L0)^(1/2)`（`v` は着地の上下の速さ）と書いている。`Kvert = k·L0/(m·g)` を入れると `v·√(k/m)/g` になり、要旨の `uω0/g` と同じ。
- 仮想実験の `uω0/g ≈ π·tf/(2·tc)` は、`u = g·tf/2`（空中で落ちる速さ）と `ω0 = π/tc`（接地を半周期とみなす）からの見積もり。前の2つの式は本文で確かめた。後ろの「接地 = 半周期」は McMahon の本文で確かめていない。

**二次の資料にある本文の内容（どれも本文では確かめていない）**

- 「膝を曲げると上下のかたさが最大 82% 下がった」「1つの遅めの速さだけ」：McGowan ら 2012（本文）。
- 「立脚の中ほどで膝 50°、かたさ 82% 減」「接地の時間が延びた」「すねから頭への加速度の比が 0.4〜0.6 から 0.1 に」「腰の軌道が低く、上下の動きが小さい」「遅い速さでは、空中がまったくなくなる人もいた」「すねの加速度の山はやや大きく、頭では小さい」「床反力の着地の山は変わらなかった」「膝の角度が深いほど酸素の消費が多い（図）」：O'Cathain の学位論文（ダブリン市立大学、[PDF](https://doras.dcu.ie/20818/1/Ciaran_OCathain_PhD_Final.pdf)、本文を読んだ。この論文は数の出どころの図・表の番号を書いていない）。
- 「6人の男性、30m の一定の速さの走り」：Struzik ら 2021 の表（[PMC8553457](https://pmc.ncbi.nlm.nih.gov/articles/PMC8553457/)、本文）。
- **本文で見たいが、まだ取れていない数**：接地・空中の時間、上下のかたさと脚のかたさ（とその出し方）、立脚の中ほどの膝の角度、上下の力の山、接地中の重心の下がり、1歩の上下の動き全体、ピッチ。ふつうと曲げ方ごと。

### 2-2. Khassetarash & Edwards 2026「Groucho running reveals disparate results between ground reaction force and tibia-fibula bone strain in runners」

- bioRxiv、[doi:10.64898/2026.08.14.744758](https://doi.org/10.64898/2026.08.14.744758)。版1 2026-08-19、版2 2026-08-23。**査読前**。CC BY-NC-ND。
- 読めたもの：**本文**（版2、[bioRxiv の全文ページ](https://www.biorxiv.org/content/10.64898/2026.08.14.744758v2.full)）。表はなく、数は本文と図にある。
- 雑誌の版：bioRxiv の API（`published: NA`）と Crossref（著者で 2026-06 以降を検索、この preprint だけ）で、**まだない**（2026-11-26 時点）。

**やり方**

- 体を動かしている男性9人。床反力の測れるトレッドミル、秒速 2.8m。ふつう・Groucho・Ex Groucho を順番をばらして走った。
- 指示は「立っている間に膝の曲がりを大げさにして」。画面に上下の床反力を出し、山をふつうの 85±2.5%（Groucho）と 75±2.5%（Ex Groucho）の帯に収めるようにした。ふつうの山は、5分走ったうちの最後の30秒の平均。
- つまり、**膝の角度ではなく、力の山の下がりで深さを決めた**。

**本文の平均（± は標準偏差）**

| 項目 | ふつう | Groucho | Ex Groucho |
|---|---|---|---|
| 上下の床反力の山（N） | 1757 ± 214 | 1479 ± 210 | 1354 ± 190 |
| 空中の時間（ms） | 64 ± 23 | 33 ± 16 | 22 ± 12 |
| 接地の時間（ms） | 297 ± 27 | 319 ± 22 | 342 ± 21 |
| 接地の割合（%） | 41 ± 3 | 45 ± 2 | 47 ± 1 |
| ピッチ（歩/分） | 166 ± 10.5 | 171 ± 10 | 165 ± 12 |

- 力の山の下がり：本文は −15.8%・−22.9%。平均から計算しても 0.842 倍・0.771 倍で合う。
- ピッチは条件で有意に変わらなかった（本文）。1歩の時間（60/ピッチ）と「接地 + 空中」は、3条件とも 1ms 以内で合う（計算：361/361、351/352、364/364 ms）。
- **合わないところ**：本文は空中の時間が「7.5% と 15.4% 減った」「Ex Groucho は Groucho よりさらに 7.4% 減った」と書く。平均からは約 48%・66%・33% の減り。接地の時間の文も「7.5% と 15.4% 増えた」で、平均からは 7.4%・15.2%。空中の文は、接地の文の数をそのまま写した見込み（推測）。仮想実験では平均の値を使っているので、影響はない。
- **書いていないもの**：膝の角度の数、重心の上下の動き、上下のかたさ・脚のかたさ、歩幅。すねの傾き（下腿の角度）は、骨のひずみとの相関（r 0.638・0.651）だけで、角度の数はない。かたさは前置きで「Groucho は脚のかたさが低い走り」と書くだけ。
- 著者の注意（本文の限界の段落）：人数が少ない。人が自然に Groucho の走りをすることは考えにくい（効率が悪く、酸素を多く使う）。

**力の山の下がりについての計算（推測を含む）**

- 接地と空中の時間だけから、ばねと重さの式（Morin ら 2005：力の山 = 体重 ×(π/2)×(空中/接地 + 1)）で力の山を出すと、ふつう 1.91 倍、Groucho 1.73 倍、Ex Groucho 1.67 倍の体重（計算）。ふつうに対して 0.91 倍・0.88 倍。
- 本文で測った下がり（0.84 倍・0.77 倍）は、この式よりも大きい。Groucho では力の形が、正弦の形より平たくなっている見込み（推測）。仮想実験の「元の形を時間の向きに伸ばすだけ」だと、力の山の下がりは小さめに出る。

### 2-3. Lussiana ら 2017「Do subjective assessments of running patterns reflect objective parameters?」

- Eur J Sport Sci 17(7):847–857。[doi:10.1080/17461391.2017.1325072](https://doi.org/10.1080/17461391.2017.1325072)。PubMed 28488928。
- 読めたもの：**要旨だけ**。Unpaywall・Semantic Scholar で OA の写しはなく、HAL にもなかった。
- 要旨で確かめたこと：54人、トレッドミルで時速 10・12・14・16・18km を各30秒。aerial 28人、terrestrial 26人。7つの3Dの値のうち5つが2つの群で違った。
- **表I の「頭の上下動が 1.16〜1.19 倍」は、今回は確かめられなかった**（本文が読めない）。前の調べで写した数のまま。
- 代わりに、同じ研究室の **Lussiana ら 2019**（下の 3-5）で、重心の上下の動きを本文で確かめた。

## 3. 同じ人に走り方を変えさせた、ほかの研究

### 3-1. Bonnaerens ら 2019「Grounded Running Reduces Musculoskeletal Loading」（査読ずみ）

- Med Sci Sports Exerc 51(4):708–715。[doi:10.1249/MSS.0000000000001846](https://doi.org/10.1249/MSS.0000000000001846)。訂正（Corrigendum）あり：[doi:10.1249/MSS.0000000000002043](https://doi.org/10.1249/MSS.0000000000002043)。
- 読めたもの：**要旨だけ**。出版社（Ovid）は有料。著者の原稿は CORE にあるが、取得をはじかれた。
- やり方（要旨）：男性30人、トレッドミル秒速 2.10m。指示した「空中なし」と、遅いふつうの走りを比べた。
- 数（要旨）：接地の割合 41.5% → 51.2%。衝撃の強さは最大 35.0%、全体の負担は最大 20.3%、筋の負担は最大 34.0% 下がった。代謝は 4.8% 増えた。
- 同じ研究室の 2022 年の論文（3-2）の前置き（本文）が、この論文の結果を「重心の上下の動き（vertical excursion）が下がり、上下の力の山が −20%」と書いている。Davis ら 2020 のまとめ（3-4、本文）の表でも「重心の上下の振れ：低い」「ピッチ：差なし」「歩幅：短い」。**重心の数そのものと、接地中だけの下がりは、確かめていない。**

### 3-2. Bonnaerens ら 2022「Peak Muscle and Joint Contact Forces of Running with Increased Duty Factors」（査読ずみ）

- Med Sci Sports Exerc。[doi:10.1249/MSS.0000000000002974](https://doi.org/10.1249/MSS.0000000000002974)。
- 読めたもの：**本文（著者の原稿）**。[アントワープ大学の文献庫](https://repository.uantwerpen.be/docstore/d:irua:14771)。
- やり方：男性10人、秒速 2.1m。指示は「空中なしで走ってみて」と、見本を1回見せた。ふつうと各5分。
- 表1（平均 ± 標準偏差、ふつう → 指示）：

| 項目 | ふつう | 空中なしの指示 |
|---|---|---|
| 接地の割合（%） | 40.6 ± 4.4 | 49.2 ± 2.7 |
| 接地の時間（s） | 0.32 ± 0.03 | 0.37 ± 0.03 |
| 1歩×2（ストライド）の時間（s） | 0.78 ± 0.03 | 0.75 ± 0.03 |
| ストライドの頻度（/s） | 1.28 ± 0.05 | 1.33 ± 0.05 |
| ストライドの長さ（m） | 1.65 ± 0.06 | 1.58 ± 0.06 |
| 振り出しの時間（s） | 0.47 ± 0.04 | 0.38 ± 0.02 |
| 上下の床反力の山（体重比） | 2.32 ± 0.25 | 1.92 ± 0.16 |

- 考察（本文）：「**いちばん深い膝の曲がりは変わらなかった**」（関節の角度は付録の図）。ピッチは少し上がった（約 4%）。
- 腰落ちの仮想実験との関係：接地の割合を大きくする指示でも、膝を深く曲げるとは限らない。ピッチもそのままではない。

### 3-3. Khassetarash, Nigg & Edwards 2025「Reducing flight time during running decreases tibial-fibular strains in male runners」（査読ずみ）

- J Biomech 2025、[doi:10.1016/j.jbiomech.2025.112917](https://doi.org/10.1016/j.jbiomech.2025.112917)。査読前の版：bioRxiv [doi:10.1101/2024.10.17.618929](https://doi.org/10.1101/2024.10.17.618929)。
- 読めたもの：**査読前の版の本文**（[bioRxiv 版1](https://www.biorxiv.org/content/10.1101/2024.10.17.618929v1.full)）と、雑誌の版の要旨。雑誌の版の本文は読んでいない（要旨の数は査読前と同じ）。
- やり方：男性9人、秒速 2.22m（要旨では 2.2）。指示は「空中をなくし、上下の力のいちばん低いところを 0 より少し上に保つ」。画面に力を出し、50N を下回ると帯で知らせた。
- 本文の数（ふつう → 空中なし）：空中 31 ± 11 → 13 ± 4 ms、接地 345 ± 25 → 354 ± 21 ms（有意でない）、ピッチ 160 ± 8.8 → 164 ± 8.9 歩/分（有意でない）、接地の割合 0.46 ± 0.16 → 0.48 ± 0.06、上下の床反力の山 1605 ± 211 → 1351 ± 240 N。
- 膝の角度・重心の動き・かたさは書いていない。腰落ち（膝を曲げる指示）ではなく、空中をなくす指示。

### 3-4. Davis ら 2020「Mechanics, energetics and implementation of grounded running technique: a narrative review」

- BMJ Open Sport Exerc Med 6:e000963。[PMC8323463](https://pmc.ncbi.nlm.nih.gov/articles/PMC8323463/)（OA）。読めたもの：**本文**。
- まとめの論文。表1：空中なし、両足の支えあり、秒速 1.5〜3.0m、重心の上下の振れは低い、歩幅は短い、ピッチは差なし、接地の割合は高い、脚のかたさは低い、上下の床反力は低い（出どころは主に Bonnaerens 2019）。
- 「Groucho は接地の初めの膝の曲がりが大きい」と、空中なしの走りと分けて書いている。

### 3-5. Lussiana ら 2019「The implications of time on the ground on running economy: less is not always better」（人と人の比べ）

- J Exp Biol 222:jeb192047。[doi:10.1242/jeb.192047](https://doi.org/10.1242/jeb.192047)。
- 読めたもの：**本文（著者の原稿）**。[ワイカト大学の文献庫](https://hdl.handle.net/10289/12623)。
- やり方：よく鍛えたランナー40人を、接地の割合で低い群・高い群の20人ずつに分けた。時速 10〜18km。**同じ人が走り方を変えたのではない。**
- 表2（重心の上下の動き。立った姿勢の重心の高さに対する %、平均 ± 標準偏差）：

| 速さ | 群 | 接地中に下がる量 | 接地中に上がる量 | 空中で上がる量 | 空中で下がる量 |
|---|---|---|---|---|---|
| 時速10km | 低い | 6.4 ± 1.0 | 9.3 ± 1.1 | 0.6 ± 0.6 | 3.5 ± 0.8 |
| | 高い | 5.7 ± 0.9 | 8.3 ± 1.1 | 0.0 ± 0.2 | 2.5 ± 0.7 |
| 時速12km | 低い | 6.1 ± 1.0 | 8.5 ± 1.0 | 1.2 ± 0.6 | 3.7 ± 0.8 |
| | 高い | 5.4 ± 0.9 | 8.1 ± 0.9 | 0.2 ± 0.1 | 2.8 ± 0.7 |
| 時速14km | 低い | 5.7 ± 0.9 | 7.7 ± 1.1 | 1.6 ± 0.6 | 3.6 ± 0.7 |
| | 高い | 5.2 ± 0.9 | 7.6 ± 0.8 | 0.4 ± 0.3 | 2.8 ± 0.6 |

- 群の差：接地中に下がる量 p = 0.225（有意でない）、空中で上がる量 p = 0.008。1歩全体の上下の動きは、低い群のほうが大きい（p = 0.047）。
- 表3（時速10km）：接地 0.252 → 0.289 s、空中 0.101 → 0.069 s（低い群 → 高い群）。
- 前置きと考察（同じ研究室の Patoz 2022、[PMC9760857](https://pmc.ncbi.nlm.nih.gov/articles/PMC9760857/)、本文）：接地の割合が高い人は、接地中に脚をより曲げ、重心の上下の振れが小さい。

### 3-6. Adams ら 2018「Altering cadence or vertical oscillation during running」（査読ずみ）

- Int J Sports Phys Ther 13(4):633–642。[PMC6088121](https://pmc.ncbi.nlm.nih.gov/articles/PMC6088121/)。読めたもの：**本文**。
- やり方：20人、自分で選んだ楽な速さのトレッドミル。各30秒。上下動・ピッチ・接地は**ランニングの時計**で測った（重心そのものではない）。
- 指示（上下動を下げる条件）：「猫背にならずに、体をできるだけ地面に低く保ち、弾みを減らして」。
- 表2（ふつうからの変化の平均）：ピッチ +5.1 歩/分、上下動 −1.7 cm、接地 +8.7 ms、上下の床反力の山 −0.3 体重。
- 「低く」と言うと、1歩全体の上下動は下がり、接地は少し延び、ピッチは少し上がった。膝の角度・接地中だけの下がりは測っていない。

### 3-7. Brašanac ら 2025「Application of Synchronized Inertial Measurement Units and Contact Grids in Running Technique Analysis」（査読ずみ）

- Biomechanics（MDPI）5(4):79。[doi:10.3390/biomechanics5040079](https://doi.org/10.3390/biomechanics5040079)。OA だが、MDPI が取得をはじいた。
- 読めたもの：**要旨だけ**（Crossref）。
- やり方：体を動かしている男性11人、歩きから走りに変わる速さの 1.5 倍。ふつうと Groucho を2回ずつ、各1分。IMU と接地のマット。
- 結果（要旨）：多くの値で2つの走りに差があったが、**接地の時間と重心の上下の振れは有意な差がなかった**。著者は、日によるばらつきが大きく、差が隠れた見込みと書く。
- 前置き（要旨）：これまでの研究で、Groucho とふつうを分けるのは主に重心の上下の振れと脚のかたさ。

### 3-8. そのほか（要旨だけ・関連が弱いもの）

- **Halvorsen ら 2012**（J Strength Cond Res、[doi:10.1519/JSC.0b013e318239f87f](https://doi.org/10.1519/JSC.0b013e318239f87f)、要旨）：16人、時速16km。重心の上下の動きを 5%・10% 下げる目標を画面か音で見せた。上下の動きとピッチは結びついていて、片方だけ下げるのは難しかった。上下を下げると、重心の高さも下がる傾向があった。
- **Eriksson ら 2011**（J Sports Sci、[doi:10.1080/02640414.2010.523088](https://doi.org/10.1080/02640414.2010.523088)、要旨）：18人、時速16km。上下の動きとピッチを見せると、ほぼ全員が合わせられた。
- **Lafortune ら 1996**（J Biomech、[doi:10.1016/S0021-9290(96)80003-0](https://doi.org/10.1016/S0021-9290(96)80003-0)、要旨）：走りではなく、振り子で足に当てる実験（21人、膝 0・20・40°）。膝を曲げると力の山は下がるが、すねの衝撃は増えた。
- **Edwards, Derrick & Hamill 2012**（J Appl Biomech、[doi:10.1123/jab.28.5.502](https://doi.org/10.1123/jab.28.5.502)、要旨）：インラインスケートで、膝 0・10・20・30°。走りではない。
- **Derrick 2004**（Med Sci Sports Exerc、[doi:10.1249/01.MSS.0000126779.65353.CB](https://doi.org/10.1249/01.MSS.0000126779.65353.CB)、要旨）：まとめ。接地の膝の曲がりを増やすと上下の衝撃の力は下がるが、すねの加速度は増えることがある。
- **日本語の文献**：J-STAGE で「腰を落とした 走」「膝を曲げた 走行 接地時間」「Groucho running」などで探したが、同じ人に腰を落として走らせた研究は見つからなかった。Davis 2020 が引く **Iwami & Ogihara 2017**（「Biomechanical analysis of human grounded running」、AMAM 2017 の発表、札幌）は、学会の短い発表で、中身は読んでいない。

## 4. 接地中の重心の下がりは、膝を深く曲げると増えるか減るか

**答え：同じ人で、接地中だけの下がりを測った数は見つからなかった。** 材料は次のとおりで、どれも決め手ではない。

| 材料 | 向き | 種類 |
|---|---|---|
| Lussiana 2019 表2 | 接地の割合が高い人は、接地中の下がりが少し小さい（5.7% と 6.4%、有意でない） | 本文・人と人の比べ |
| Bonnaerens 2019（2022 の前置き、Davis 2020） | 空中なしの指示で、重心の上下の動き（1歩全体）が下がる | 二次・同じ人。膝は深くならない（2022） |
| Adams 2018 | 「低く」で、上下動（1歩全体、時計）が −1.7 cm | 本文・同じ人 |
| Brašanac 2025 | Groucho とふつうで、重心の上下の振れに有意な差なし | 要旨・同じ人 |
| McMahon 1987 | 腰の軌道が低く、上下の動きが小さい／かたさ 82% 減 | 二次（本文未確認） |
| Khassetarash 2026 の時間をばねの式へ | 接地中の下がりは約 15% 減（59 → 51 mm、計算） | 計算・推測 |

- 空中がなくなると、1歩の上下の動き全体は、接地中の動きだけになる。なので「1歩全体が下がった」は、接地中の下がりが増えなかったことの弱い裏付けにはなる（推測）。
- 一方、McMahon の「かたさ 82% 減」がもし「力の山 ÷ 接地中の下がり」なら、力の山がほぼ同じでも、接地中の下がりは大きく増える計算になる。McMahon がかたさをどう出したか（下がりを測ったのか、接地の時間から出したのか）は本文でしか分からない。**ここがいちばん大事な未確認。**
- 仮想実験の「腰落ちで、腰の沈み込みは増えず少し下がる」は、人と人の比べ（Lussiana 2019）と、ばねの式の計算と向きが合う。同じ人の測った数で確かめたものではない。

## 5. まだ確かめていないこと

- McMahon 1987 の本文（表・図の数、かたさの出し方、接地中の重心の下がり）。大学の図書館か、本人がブラウザで出版社のページを開けば読める見込み（推測。APS の古い号は無料公開されていることが多いが、この論文で確かめていない）。
- Bonnaerens 2019 の本文（重心の上下の動きの数、膝の角度）。
- Brašanac 2025 の本文（重心の上下の振れ・脚のかたさ・膝と腰の曲がりの数）。
- Lussiana 2017 の表I（頭の上下動の倍）。
- Khassetarash 2026 の雑誌の版（出たら、空中の時間の文が直っているか）。

## 6. 文献

- McMahon TA, Valiant G, Frederick EC. Groucho running. *J Appl Physiol* 1987;62:2326–2337. [doi:10.1152/jappl.1987.62.6.2326](https://doi.org/10.1152/jappl.1987.62.6.2326)（要旨）
- Khassetarash A, Edwards WB. Groucho running reveals disparate results between ground reaction force and tibia-fibula bone strain in runners. *bioRxiv* 2026（査読前、版2）. [doi:10.64898/2026.08.14.744758](https://doi.org/10.64898/2026.08.14.744758)（本文）
- Lussiana T, Gindre C, Mourot L, Hébert-Losier K. Do subjective assessments of running patterns reflect objective parameters? *Eur J Sport Sci* 2017;17:847–857. [doi:10.1080/17461391.2017.1325072](https://doi.org/10.1080/17461391.2017.1325072)（要旨）
- Bonnaerens S, Fiers P, Galle S, et al. Grounded running reduces musculoskeletal loading. *Med Sci Sports Exerc* 2019;51:708–715. [doi:10.1249/MSS.0000000000001846](https://doi.org/10.1249/MSS.0000000000001846)（要旨）
- Bonnaerens S, Van Rossom S, Fiers P, et al. Peak muscle and joint contact forces of running with increased duty factors. *Med Sci Sports Exerc* 2022. [doi:10.1249/MSS.0000000000002974](https://doi.org/10.1249/MSS.0000000000002974)（本文・著者の原稿）
- Khassetarash A, Nigg BM, Edwards WB. Reducing flight time during running decreases tibial-fibular strains in male runners: a finite element analysis. *J Biomech* 2025. [doi:10.1016/j.jbiomech.2025.112917](https://doi.org/10.1016/j.jbiomech.2025.112917)（査読前の版の本文）
- Davis S, Fox A, Bonacci J, Davis F. Mechanics, energetics and implementation of grounded running technique: a narrative review. *BMJ Open Sport Exerc Med* 2020;6:e000963. [PMC8323463](https://pmc.ncbi.nlm.nih.gov/articles/PMC8323463/)（本文）
- Lussiana T, Patoz A, Gindre C, Mourot L, Hébert-Losier K. The implications of time on the ground on running economy: less is not always better. *J Exp Biol* 2019;222:jeb192047. [doi:10.1242/jeb.192047](https://doi.org/10.1242/jeb.192047)（本文・著者の原稿）
- Adams D, Pozzi F, Willy RW, Carrol A, Zeni J. Altering cadence or vertical oscillation during running: effects on running related injury factors. *Int J Sports Phys Ther* 2018;13:633–642. [PMC6088121](https://pmc.ncbi.nlm.nih.gov/articles/PMC6088121/)（本文）
- Brašanac Đ, Kapeleti M, Zlatović I, Ubović M, Mrdaković V. Application of synchronized inertial measurement units and contact grids in running technique analysis. *Biomechanics* 2025;5:79. [doi:10.3390/biomechanics5040079](https://doi.org/10.3390/biomechanics5040079)（要旨）
- McGowan CP, Grabowski AM, McDermott WJ, Herr HM, Kram R. Leg stiffness of sprinters using running-specific prostheses. *J R Soc Interface* 2012;9:1975–1982. [PMC3385759](https://pmc.ncbi.nlm.nih.gov/articles/PMC3385759/)（本文。Groucho 数の式）
- Morin JB, Dalleau G, Kyröläinen H, Jeannin T, Belli A. A simple method for measuring stiffness during running. *J Appl Biomech* 2005;21:167–180. [doi:10.1123/jab.21.2.167](https://doi.org/10.1123/jab.21.2.167)（この調べでは本文を読んでいない。式だけ使った）
- Halvorsen K, Eriksson M, Gullstrand L. Acute effects of reducing vertical displacement and step frequency on running economy. *J Strength Cond Res* 2012. [doi:10.1519/JSC.0b013e318239f87f](https://doi.org/10.1519/JSC.0b013e318239f87f)（要旨）
