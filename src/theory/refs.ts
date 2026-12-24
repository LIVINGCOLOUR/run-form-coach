// 引用した研究の一覧（文献・リンク）。ここ1か所に置き、フォームの見方のページ（Theory.tsx）と、「なぜ、この2つ？」のページ（src/why/）で使う。
// REFS：フォームの見方のページのいちばん下に、この並びのまま全部出る。/theory/ で引いたものだけを入れる
export interface Ref {
  key: string
  text: string
  url: string
}
export const REFS: Record<string, Ref> = {
  tanaka: {
    key: '田中 2017',
    text: '田中秀一, 井上裕生, 田邊章乃. ハーフマラソンレース中におけるランナーの接地パターン. 福井大学教育・人文社会系部門紀要（芸術・体育学 体育編）2 (2017).',
    url: 'http://hdl.handle.net/10098/10325',
  },
  yamauchi: {
    key: '山内 2015',
    text: '山内武, 長谷川裕. 大学男子長距離ランナーにおけるステップ頻度、ステップ長と走速度の関係. ランニング学研究 26:31–40 (2015).',
    url: 'https://www.jstage.jst.go.jp/article/running/26/2/26_31/_article/-char/ja',
  },
  tanji: {
    key: '丹治 2017',
    text: '丹治史弥, 榎本靖士, 鍋倉賢治. 中長距離ランナーにおける高強度走行中のステップ変数と走の経済性. 体育学研究 62(2):523–534 (2017).',
    url: 'https://doi.org/10.5432/jjpehss.17013',
  },
  kashiwagi: {
    key: '柏木 2015',
    text: '柏木悠, 平野智也, 山岸道央, 袴田智子, 金子憲一, 船渡和男. 矢状面カーブ形状の走路を有する自走式トレッドミル上でのランニング動作時の地面反力および下肢運動学の特徴. 体力科学 64(3):333–344 (2015).',
    url: 'https://doi.org/10.7600/jspfsm.64.333',
  },
  enomoto: {
    key: '榎本 2015',
    text: '榎本靖士. 東アフリカランナーの走動作のバイオメカニクス的特徴. ランニング学研究 26:81–91 (2015).',
    url: 'https://www.jstage.jst.go.jp/article/running/26/2/26_81/_article/-char/ja',
  },
  enomoto1999: {
    key: '榎本 1999',
    text: '榎本靖士, 阿江通良, 岡田英孝, 藤井範久. 力学的エネルギー利用の有効性からみた長距離走の疾走技術. バイオメカニクス研究 3(1):12–19 (1999).',
    url: 'https://www.jstage.jst.go.jp/article/jjbse/3/1/3_1999_002/_article/-char/ja',
  },
  sanbongi: {
    key: '三本木 2003',
    text: '三本木温, 佐伯徹郎, 鍋倉賢治, 高松薫. マラソンレースにおける走速度の低下と走の経済性、走動作および筋力・筋パワーの変化との関係. 体育学研究 48(6):725–736 (2003).',
    url: 'https://www.jstage.jst.go.jp/article/jjpehss/48/6/48_KJ00003390889/_article/-char/ja',
  },
  tanaka2025: {
    key: '田中 2025',
    text: '田中耕作, 森寿仁, 高井洋平, 山本正嘉. 上り坂を利用したドリル運動は水平面走行時の「膝のつぶれ」を改善させる. スポーツパフォーマンス研究 17:59–65 (2025).',
    url: 'https://www.jstage.jst.go.jp/article/rjsp/17/0/17_2293/_article/-char/ja',
  },
  hasegawa: {
    key: 'Hasegawa 2007',
    text: 'Hasegawa H, Yamauchi T, Kraemer WJ. Foot strike patterns of runners at the 15-km point during an elite-level half marathon. J Strength Cond Res 21(3):888–893 (2007).',
    url: 'https://doi.org/10.1519/R-22096.1',
  },
  kaken: {
    key: '科研費 21K11334',
    text: '榎本靖士. 慣性センサーとAIを用いたランニングフォームの評価・診断方法の開発. 科学研究費助成事業 基盤研究(C) 21K11334 研究成果報告書 (2024).',
    url: 'https://kaken.nii.ac.jp/ja/file/KAKENHI-PROJECT-21K11334/21K11334seika.pdf',
  },
  fukuchi: {
    key: 'Fukuchi 2017',
    text: 'Fukuchi RK, Fukuchi CA, Duarte M. A public data set of running biomechanics and the effects of running speed on lower extremity kinematics and kinetics. PeerJ 5:e3298 (2017). データ：figshare（CC BY 4.0）',
    url: 'https://doi.org/10.7717/peerj.3298',
  },
  folland: {
    key: 'Folland 2017',
    text: 'Folland JP, Allen SJ, Black MI, Handsaker JC, Forrester SE. Running Technique is an Important Component of Running Economy and Performance. Med Sci Sports Exerc 49(7):1412–1423 (2017).',
    url: 'https://doi.org/10.1249/MSS.0000000000001245',
  },
  heiderscheit: {
    key: 'Heiderscheit 2011',
    text: 'Heiderscheit BC, Chumanov ES, Michalski MP, Wille CM, Ryan MB. Effects of step rate manipulation on joint mechanics during running. Med Sci Sports Exerc 43(2):296–302 (2011).',
    url: 'https://doi.org/10.1249/MSS.0b013e3181ebedf4',
  },
  arellano: {
    key: 'Arellano 2014',
    text: 'Arellano CJ, Kram R. The metabolic cost of human running: is swinging the arms worth it? J Exp Biol 217(14):2456–2461 (2014).',
    url: 'https://doi.org/10.1242/jeb.100420',
  },
  teng: {
    key: 'Teng 2014',
    text: 'Teng HL, Powers CM. Sagittal plane trunk posture influences patellofemoral joint stress during running. J Orthop Sports Phys Ther 44(10):785–792 (2014).',
    url: 'https://doi.org/10.2519/jospt.2014.5249',
  },
  teng2015: {
    key: 'Teng 2015',
    text: 'Teng HL, Powers CM. Influence of trunk posture on lower extremity energetics during running. Med Sci Sports Exerc 47(3):625–630 (2015).',
    url: 'https://doi.org/10.1249/MSS.0000000000000436',
  },
  dossantos: {
    key: 'dos Santos 2019',
    text: 'dos Santos AF, Nakagawa TH, Serrão FV, Ferber R. Patellofemoral joint stress measured across three different running techniques. Gait & Posture 68:37–43 (2019).',
    url: 'https://doi.org/10.1016/j.gaitpost.2018.11.002',
  },
  braun2025: {
    key: 'Braun 2025',
    text: 'Braun L, Mai P, Hipper M, et al. Managing lower extremity loading in distance running by altering sagittal plane trunk leaning. J Sport Health Sci 14:100985 (2025).',
    url: 'https://doi.org/10.1016/j.jshs.2024.100985',
  },
  carson: {
    key: 'Carson 2024',
    text: 'Carson NM, Aslan DH, Ortega JD. The effect of forward postural lean on running economy, kinematics, and muscle activation. PLoS One 19(5):e0302249 (2024).',
    url: 'https://doi.org/10.1371/journal.pone.0302249',
  },
  braun2026: {
    key: 'Braun 2026',
    text: 'Braun L, Umberger BR, Joshi V, Denis Y, Anedda B, Willwacher S. Humans choose trunk lean angles consistent with minimal metabolic costs—an integrative experimental and musculoskeletal simulation approach. Proc R Soc B 293:20252717 (2026).',
    url: 'https://doi.org/10.1098/rspb.2025.2717',
  },
  mcmahon: {
    key: 'McMahon 1987',
    text: 'McMahon TA, Valiant G, Frederick EC. Groucho running. J Appl Physiol 62(6):2326–2337 (1987).',
    url: 'https://doi.org/10.1152/jappl.1987.62.6.2326',
  },
  beck: {
    key: 'Beck 2018',
    text: 'Beck ON, Azua EN, Grabowski AM. Step time asymmetry increases metabolic energy expenditure during running. Eur J Appl Physiol 118(10):2147–2154 (2018).',
    url: 'https://doi.org/10.1007/s00421-018-3939-3',
  },
  malisoux: {
    key: 'Malisoux 2023',
    text: 'Malisoux L, Napier C, Gette P, Delattre N, Theisen D. Reference Values and Determinants of Spatiotemporal and Kinetic Variables in Recreational Runners. Orthop J Sports Med 11(10):23259671231204629 (2023).',
    url: 'https://doi.org/10.1177/23259671231204629',
  },
  novacheck: {
    key: 'Novacheck 1998',
    text: 'Novacheck TF. The biomechanics of running. Gait & Posture 7(1):77–95 (1998).',
    url: 'https://doi.org/10.1016/S0966-6362(97)00038-6',
  },
  mediapipe: {
    key: 'MediaPipe',
    text: 'Google. MediaPipe Pose Landmarker（骨格の推定）.',
    url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker',
  },
}

// 腰スマホの「なぜ、この2つ？」のページ（src/why/）だけで引くもの。フォームの見方のページの一覧には出さない
export const WAIST_REFS = {
  vanhooren: {
    key: 'Van Hooren 2024',
    text: 'Van Hooren B, Jukic I, Cox M, Frenken KG, Bautista I, Moore IS. The Relationship Between Running Biomechanics and Running Economy: A Systematic Review and Meta-Analysis of Observational Studies. Sports Med 54(5):1269–1316 (2024).',
    url: 'https://doi.org/10.1007/s40279-024-01997-3',
  },
  patoz: {
    key: 'Patoz 2021',
    text: 'Patoz A, Lussiana T, Breine B, Gindre C, Malatesta D. Estimating effective contact and flight times using a sacral-mounted inertial measurement unit. J Biomech 127:110667 (2021).',
    url: 'https://doi.org/10.1016/j.jbiomech.2021.110667',
  },
  ferber: {
    key: 'Ferber 2024',
    text: 'Ferber R, Brett A, Fukuchi RK, Hettinga B, Osis ST. A Biomechanical Dataset of 1,798 Healthy and Injured Subjects During Treadmill Walking and Running. Sci Data 11:1232 (2024). データ：figshare（CC BY 4.0）',
    url: 'https://doi.org/10.1038/s41597-024-04011-7',
  },
  vanhoorenData: {
    key: 'Van Hooren & Meijer 2024',
    text: 'Van Hooren B, Meijer K. Dataset of running kinematics, kinetics and muscle activation at different speeds, surface gradients, cadences and with forward trunk lean. Data in Brief 54:110312 (2024).',
    url: 'https://doi.org/10.1016/j.dib.2024.110312',
  },
  bath: {
    key: 'Carter 2024',
    text: 'Carter J, Chen X, Cazzola D, Trewartha G, Preatoni E. Full Body Kinematics and Ground Reaction Forces of Fifty Heterogeneous Runners Completing Treadmill Running at Various Speeds and Gradients. University of Bath (2024). データ：CC BY 4.0',
    url: 'https://doi.org/10.15125/BATH-01341',
  },
  riglet: {
    key: 'Riglet 2024',
    text: 'Riglet L, Delphin C, Claquesin L, Orliac B, Ornetti P, Laroche D, Gueugnon M. 3D motion analysis dataset of healthy young adult volunteers walking and running on overground and treadmill. Sci Data 11:556 (2024). データ：figshare（CC0）',
    url: 'https://doi.org/10.1038/s41597-024-03420-y',
  },
} satisfies Record<string, Ref>
