import type { ReactNode } from 'react'
import { Mannequin } from '../modes/camera/ui/Mannequin'
import { demoStride, REFERENCE } from '../modes/camera/ui/figure'
import { FORM, GAIT, GAIT_DRIFT, HIP_ABS, LANDING, LIMITS, REL_LIMITS, STAND_REF } from '../modes/camera/params'
import { PHRASES } from '../core/phrases'
import { Logic } from './Logic'
import { ContactLink } from '../ui/Contact'

// 脚の長さに対する割合を、小数1桁の % に
const pct1 = (x: number) => `${Math.round(x * 1000) / 10}`

// フォームの見方：見本のフォームが何から作られているか、9つの観点それぞれの基準・ずれたときに何が起きるか・根拠
// 見本の数字は src/modes/camera/reference.json（研究データから作ったもの）から出す

const ideal = REFERENCE.ideal
const normal = REFERENCE.normal
const strideSec = 120 / REFERENCE.cadence
const contactSec = (pct: number) => ((pct / 100) * strideSec).toFixed(2)
const stanceMax = (curve: number[], pct: number) => Math.round(Math.max(...curve.slice(0, Math.round(pct))))

const IDEAL = demoStride({ lean: 7, head: 0, drop: 0 })

type Status = 'coach' | 'record' | 'next'
const STATUS: Record<Status, { label: string; color: string }> = {
  coach: { label: '声かけあり', color: 'var(--accent)' },
  record: { label: '測って記録', color: '#9AA3AD' },
  next: { label: '準備中', color: '#6B7480' },
}

interface Ref {
  key: string
  text: string
  url: string
}
const REFS: Record<string, Ref> = {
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

interface Point {
  no: string
  title: string
  base: ReactNode // 見本（基準）
  off: ReactNode // ずれると何が起きるか
  how: ReactNode // アプリでの見方
  status: Status
  refs: string[]
  demo?: Parameters<typeof demoStride>[0] // ずれた形（見本と重ねて見せる）
  offLabel?: string
}

const POINTS: Point[] = [
  {
    no: '01',
    title: '頭の位置',
    base: '耳が肩の真上にある。走り出したら、まず頭がはっきり前に出ていないかを見て、出ていれば直してもらう。直した形を今日の基準にして、そこから前に出たら声をかける。',
    off: '頭が前に出ると、首と肩が頭を支え続けることになり、上体も前に引っぱられやすい。',
    how: `首の角度が${FORM.head.neck}°、頭の位置（肩→耳の前傾）が${FORM.head.headLean}°を両方越えたら、走り出しに直してもらう（アプリの骨格の点では、よい姿勢でも大きく出るので、はっきり前に出たときだけ）。そのあとは、今日の基準から${LIMITS.head.cue}°以上前に出た状態が続いたら声をかける。`,
    status: 'coach',
    refs: [],
    demo: { lean: 7, head: 12, drop: 0 },
    offLabel: '頭が前に出た形',
  },
  {
    no: '02',
    title: '上体の傾き',
    base: '腰から肩にかけて、わずかに前に傾く（見本は7°）。5000mのレースで測ると、接地のときの上体の前傾は日本の一流選手で約8.6°、ケニアの選手で約12.4°だった（筑波大学）。',
    off: '97人のランナーを調べた研究では、上体がまっすぐに近い人ほど記録が良かった（関係は弱く、エネルギーの消費とは関係がなかった）。上体を前に倒すと、膝の負担は減るが（7°ほど倒して約6%。減らなかった研究もある）、そのぶんお尻（股関節）の負担が増え、倒した角度に比例して大きくなった。大きく倒すと、エネルギーの消費も増えた（胴の前傾を約5°から12〜16°にして約2%、17〜22°で約8%）。人が自分で選ぶ前傾は、エネルギーの消費がいちばん少ないところに近かった。倒れすぎず、反りすぎずが目安。',
    how: `走り出しに、腰から肩の線が${FORM.trunk.min}〜${FORM.trunk.max}°、足首から肩の線が${FORM.body.min}〜${FORM.body.max}°（正しいフォームの範囲）に入っているかを見て、外れていれば1つずつ直してもらう。そのあとは、整えた形より腰から肩の線が${REL_LIMITS.trunk.cue}°以上、足首から肩の線が${REL_LIMITS.body.cue}°以上、前に倒れたり後ろに起きたりした状態が続いたら声をかける。背中が丸まった形（猫背）は、腰から肩の線の前傾と首の角度が、整えた形からいっしょに増えたとき（小さいほうが${LIMITS.hunch.cue}°を越えたとき）に、前かがみとは別に「${PHRASES.cueHunch}」と言う（横からの骨格の点では背中の曲がりそのものは測れないので、丸まると一緒に動く上体の線と頭で見る）。線の高さはランナーのレベルで変わる（上級ほどきびしい）。走る前のいつもの立ち方（a）からの頭の位置の差と、上体${STAND_REF.hunchTrunk}°以上かつ頭の位置${STAND_REF.hunchHead}°以上という決まった線（本人の記録だけで合わせた候補）は、記録するだけで声にはしない。`,
    status: 'coach',
    refs: ['enomoto', 'folland', 'teng', 'dossantos', 'teng2015', 'braun2025', 'carson', 'braun2026'],
    demo: { lean: 17, head: 3, drop: 0 },
    offLabel: '上体が倒れすぎた形',
  },
  {
    no: '03',
    title: '腕振り',
    base: '脚と反対に振る（左脚が前のとき左腕は後ろ）。肘は90°前後で、後ろに引く。',
    off: '腕を振らずに走ると、腕を後ろで組んだときで3%、胸の前で組んだときで9%、頭に乗せたときで13%、エネルギーの消費が増えた。腕振りは、脚の振りで生まれる体のねじれを打ち消している。筑波大学の研究では、肩と腰のねじれ（回旋）でピッチや脚のばねを変えられるかを調べ、肩と腰の回旋はコーチングの観点になり得るとまとめている。',
    how: '手前の腕の、肩から肘の線が前後に振れる幅と、肘の角度を1歩ずつ測り、結果の画面に出す（声はかけない）。研究データに腕の印がないので、よい範囲はまだ決めていない。左右の対称性は、真横からだと奥の腕が隠れるので見ていない。',
    status: 'record',
    refs: ['arellano', 'kaken'],
    demo: { lean: 7, head: 0, drop: 0, arm: 0.2 },
    offLabel: '腕をほとんど振らない形',
  },
  {
    no: '04',
    title: '着地の位置',
    base: `着地の瞬間のすねが鉛直に近い（見本は前に${Math.round(ideal.shankAtContact[0])}°）。足は腰の少し前に着く。`,
    off: `着地のすねが前に倒れているほど（足を前に出しすぎて着くほど）、記録が悪かった。研究データ全体の平均は前に${Math.round(normal.shankAtContact[0])}°で、見本はその中でも鉛直に近い4分の1の人たち。前に着くほどブレーキがかかる。日本の市民ランナーは95.7%がかかとから着地していて（福井大学、ハーフマラソン1,254人）、かかと着地と中足着地で走りの効率に差はなかった（筑波大学）。そこで、かかとで着くかどうかではなく、どれだけ前に着くかを見る。`,
    how: `足が一番前に出た瞬間（1歩ずつ）の、かかとが腰より前に出た量（脚の長さに対する割合）を、${LANDING.window}秒の中央値で見る。今日の基準（走り出しに整えた形）より脚の長さの${Math.round(LIMITS.landing.cue * 100)}%以上前に着く状態が続いたら声をかける${LANDING.early ? `（今日の基準ができるまでは、走り出して速さが落ち着いた${LANDING.earlyCollect}秒の着地を仮の基準にする）` : ''}。速さで大きく変わるので、速さを変えたら基準を作り直す。速さで補正した決まった線（+${Math.round(FORM.landing.max * 100)}%）は${FORM.landing.say ? '、走り出しに整える' : '試しで、いまは声にせず、越えている間は「整いました」と言わない'}。測れるのは足が前に着く形で、ブレーキの力そのものではない（くわしくは判定のロジックの 13）。`,
    status: 'coach',
    refs: ['tanaka', 'tanji', 'folland', 'fukuchi'],
    demo: { lean: 7, head: 0, drop: 0, over: 1 },
    offLabel: '足を前に出しすぎて着く形',
  },
  {
    no: '05',
    title: '接地時間',
    base: `1歩の接地は約${contactSec(ideal.stancePct)}秒（1周の${ideal.stancePct}%）。毎分${REFERENCE.cadence}歩のとき。`,
    off: '接地時間が短く、1周のうち地面に着いている割合が小さい人ほど、記録が良かった。日本でも、ハーフマラソンで順位が下の人ほど接地が長く（龍谷大学、283人。かかと着地 0.200秒・中足や前足 0.183秒）、トレッドミルの時速15kmでは大学生の接地が0.208秒だった（筑波大学）。',
    how: 'カメラでは測らない。1コマの間（0.07〜0.14秒）が接地の半分ほどあり、研究データの仮想実験で、速さやピッチを変えたときの接地時間の変化を追えなかった。トレッドミルの記録でも、足首のセンサーでは接地が延びた区間を、カメラは追えなかった。毎秒30コマ以上の撮影か、足首のセンサーが要る。',
    status: 'next',
    refs: ['hasegawa', 'tanji', 'folland', 'fukuchi'],
  },
  {
    no: '06',
    title: 'ピッチ',
    base: `毎分${REFERENCE.cadence}歩（研究データのランナーが、キロ4分10秒前後で走ったときの平均）。日本の男子大学生では、ジョグ（時速約10km）で毎分171.7歩（大阪学院大学・龍谷大学）、トレッドミルの時速15kmで約181歩（筑波大学）。トレッドミルでは地面よりピッチが高めに出る（日本体育大学ほか）。`,
    off: 'いつものピッチを5〜10%上げると、膝が吸収するエネルギーが減り、着地のブレーキと上下動も小さくなった。歩幅が小さくピッチが高い人ほど、エネルギーの消費が少なかった。フルマラソンの前後に同じ速さのトレッドミルで測ると、レースのあともピッチは落ちず、むしろ増える傾向だった（青森県スポーツ科学センター・筑波大学、13人）。',
    how: `足首が腰より一番前に出た瞬間を1歩として数え、1分あたりの歩数を出す（研究データの仮想実験で本当の値との差は±2歩／分ほど）。ピッチはベルトの速さと人で変わるので、ピッチそのものでは声をかけない。走り始めの自分（今日の基準）から、直近${GAIT_DRIFT.window}秒のピッチが${LIMITS.pitch.cue}%以上下がった状態が続いたら、「足の回転が落ちています」と1回だけ言い、あとはその日のテンポのメトロノームで知らせる（スマホ版と同じ）。ベルトの速さを変えた・変えたかもしれない秒（速さの目安が基準から±${Math.round(GAIT_DRIFT.speedTol * 100)}%を越えた）とそのあと${GAIT_DRIFT.after}秒は比べない。仮想実験で、ふつうの走りとベルトの速さを変えただけの走りの外れた声は10分あたり0.01回以下、同じ速さでピッチを下げた人の6割に声が出た。`,
    status: 'coach',
    refs: ['yamauchi', 'tanji', 'kashiwagi', 'sanbongi', 'heiderscheit', 'folland', 'fukuchi'],
  },
  {
    no: '07',
    title: '腰の高さ',
    base: `接地中に膝が曲がるのは${stanceMax(ideal.knee[0], ideal.stancePct)}°まで（研究データの平均は${stanceMax(normal.knee[0], normal.stancePct)}°）。腰が落ちずに、地面を真下に押して腰を高く運ぶ。`,
    off: '接地中に膝が伸びている人ほど、エネルギーの消費が少なかった。膝を深く曲げて腰を落として走ると、酸素の消費が最大50%増えた。日本でも、5000mのレースを横から撮った研究で、接地の中ほどで膝が伸びている人ほど力の使い方が良かった（筑波大学、32人、相関 r=0.362）。トレッドミルを真横から撮った研究では、接地から膝が曲がる量（膝のつぶれ）は平均21.6°だった（環太平洋大学ほか、7人）。',
    how: `今日の基準（走り出しに整えた形）の腰の高さ（脚の長さに対する割合）から、${LIMITS.hip.cue}%以上下がった状態が続いたら声をかける。走り終わったら、腰の高さを立った姿勢と比べた割合を、研究データのふつうの走り（${pct1(GAIT.typical.hip.min)}〜${pct1(GAIT.typical.hip.max)}%）と並べて出す。カメラでは人どうしの比べの誤差がこの範囲の幅と同じくらいあるので、「腰が低い」とは声にしない。走っている間の腰の高さそのもの（立脚中期）も、決まった線（${HIP_ABS.line}）と比べて記録するが、腰落ちの例とよい例が重なり、まだ確かめていないので声にはしない。今日の基準の腰は、この線より下にしない。走る前のいつもの立ち方（a）の腰の高さから、走っている腰がどれだけ下がったかも記録する（声にはしない）。`,
    status: 'coach',
    refs: ['enomoto1999', 'tanaka2025', 'folland', 'mcmahon'],
    demo: { lean: 7, head: 0, drop: 16 },
    offLabel: '腰が落ちた形',
  },
  {
    no: '08',
    title: '上下動',
    base: '接地中の腰の上下動が小さい。弾みすぎず、沈みすぎない。',
    off: '接地中の骨盤の上下動は、走りの効率（エネルギーの消費）を一番よく説明した要素だった。ピッチを上げると上下動も小さくなる。日本でも、接地の前半の体の上下動が小さい人ほど力の使い方が良かった（筑波大学、5000mのレース32人、相関 r=−0.344）。',
    how: `1歩ごとの腰の一番高い位置と低い位置の差を、脚の長さに対する割合で測り、結果の画面で研究データのふつうの走り（同じ測り方で${pct1(GAIT.typical.vo.min)}〜${pct1(GAIT.typical.vo.max)}%）と並べる。カメラのコマの間では本当の上下動より小さく出るが、同じ人がピッチを下げたときの増えは追えた。走り始めの自分（今日の基準）からの増えも記録する（ピッチが落ちていない秒だけ。線 ${LIMITS.bounce.cue}%）が、声はかけない（「弾みすぎ」を決める線を確かめていない）。`,
    status: 'record',
    refs: ['enomoto1999', 'folland', 'heiderscheit'],
  },
  {
    no: '09',
    title: '左右の差',
    base: '左右の接地時間や1歩の長さがそろっている。',
    off: '左右の1歩の時間をわざとずらして走ると、接地時間の左右差が10%増えるごとに、エネルギーの消費が7.8%増えた。筑波大学の研究では、腰に付けたセンサーで、続けて走る間の1歩ごとの左右差を長い時間にわたって出す方法を作っている。',
    how: '左右それぞれの接地時間と1歩の時間を比べる予定（真横からだと奥の脚が隠れるので、精度に限りがある）。',
    status: 'next',
    refs: ['beck', 'kaken'],
  },
]

export function Theory() {
  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: 'max(24px, env(safe-area-inset-top)) 16px 48px', display: 'flex', flexDirection: 'column', gap: 28 }}>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <a href="/" style={{ fontFamily: 'var(--num)', letterSpacing: 3, fontWeight: 700, fontSize: 16, color: 'var(--muted)', textDecoration: 'none' }}>
          RUN FORM COACH
        </a>
        <h1 style={{ margin: 0, fontSize: 30, fontWeight: 900, lineHeight: 1.35 }}>
          フォームの見方
          <br />
          <span style={{ color: 'var(--accent)' }}>見本と、9つの観点</span>
        </h1>
        <p style={P}>
          ランフォームコーチは、研究データから作った「見本のフォーム」を基準に、走っている人のフォームがどれだけずれているかを見ます。
          このページでは、見本が何から作られているか、9つの観点それぞれで「見本はどういう走りか」「ずれると何が起きるか」「アプリでどう見ているか」を、根拠の研究と一緒に紹介します。
        </p>
      </header>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <H2>判定の根拠</H2>
        <p style={P}>判定の基本は、日本の研究です。</p>
        <ul style={UL}>
          <li>
            <b>着地</b>：日本の市民ランナーの約96%がかかとから着地しているという調査（福井大学、ハーフマラソン1,254人）
            <Cite id="tanaka" />
            をふまえ、かかと着地そのものではなく「足が体よりどれだけ前に着いたか」を見ています。
          </li>
          <li>
            <b>ピッチ</b>：日本人ランナーの測定（筑波大学、大阪学院大学・龍谷大学、日本体育大学 ほか）
            <Cite id="yamauchi" />
            <Cite id="tanji" />
            <Cite id="kashiwagi" />
            を参考にしています。ジョグで1分間に約170歩、トレッドミルでは地面より高めに出ます。
          </li>
          <li>
            <b>上体の前傾</b>：日本の一流選手の測定（筑波大学、日本陸上競技連盟の協力。前傾 約8.6°）
            <Cite id="enomoto" />
            と照らし合わせています。
          </li>
        </ul>
        <p style={P}>ほかに、海外の研究も参考にしています。</p>
        <ul style={UL}>
          <li>
            ピッチを少し上げると着地の負担が減る（ウィスコンシン大学マディソン校、2011年）
            <Cite id="heiderscheit" />
          </li>
          <li>
            体の前傾・大また・走りの効率の関係（ラフバラー大学、2017年 ほか）
            <Cite id="folland" />
          </li>
          <li>
            見本の走り姿：公開された走りの計測データ（ブラジル・ABC連邦大学、2017年）
            <Cite id="fukuchi" />
          </li>
          <li>
            骨格の認識：Google の MediaPipe
            <Cite id="mediapipe" />
          </li>
        </ul>
      </section>

      <section style={SECTION}>
        <H2>見本のフォーム</H2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, alignItems: 'start' }}>
          <div className="stage" style={{ height: 300 }}>
            <Mannequin frames={IDEAL} upperColor="var(--accent)" width={330} height={300} viewBox="0 0 330 300" transform="translate(40,-8) scale(0.66)" />
            <div style={{ position: 'absolute', left: 12, top: 10, fontSize: 12, color: '#C9CFD5' }}>実際の速さ（毎分{REFERENCE.cadence}歩）</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p style={P}>
              脚の動き（股関節・膝・足首の角度、接地の長さ）は、いつも走っている人（論文では28人。10kmをキロ5分より速く走る人たち）をトレッドミルで3Dモーションキャプチャした公開データ
              <Cite id="fukuchi" />
              から作っています。キロ4分10秒前後（サブ3のペース）に合わせ、秒速3.5mと4.5mのデータを合わせました。
            </p>
            <p style={P}>
              データ全体の平均は「ふつうに走っている人」の走りで、かかとから着く人が多く、着地のすねは平均で前に{Math.round(normal.shankAtContact[0])}°倒れています。
              そこで見本は、<b>着地のすねが鉛直に近い上位4分の1の脚（{ideal.limbs}本・{ideal.runners}人）</b>の平均にしました。
            </p>
            <Numbers />
          </div>
        </div>
        <KneeChart />
        <Note>
          データにないもの：腕（脚と反対に振り、肘は90°前後とした）、上体の傾き（7°とした）、頭。股関節の角度は骨盤から見た太ももの角度なので、骨盤の前傾ぶん（データにない）を、接地中に膝が一番曲がった瞬間に足首が腰の真下に来るとして決めています。
          走りの上下動（跳ね）は、市民ランナー860人の実測（7.7 ± 1.2cm）
          <Cite id="malisoux" />
          に合わせました。平面の骨格では骨盤や腕の動きがないぶん上下動が小さく出るため、アニメーションでは接地中の膝をデータの平均より少し深く（最大約51°）曲げています。
        </Note>
      </section>

      <section style={SECTION}>
        <H2>9つの観点</H2>
        <p style={P}>
          見本の形（点線）と、ずれた形を重ねて見せています。「声かけあり」は今のアプリで走りながら声をかけている観点、「測って記録」は記録だけしている観点、「準備中」はこれから入れる観点です。
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {POINTS.map((p) => (
            <PointCard key={p.no} p={p} />
          ))}
        </div>
      </section>

      <Logic />

      <section style={SECTION}>
        <H2>このページの数字について</H2>
        <ul style={{ ...P, margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <li>研究の多くは、3Dモーションキャプチャなどの精密な装置で測ったものです。アプリはスマホ1台で真横から撮るので、同じ精度では測れません。特に膝や足首の角度は数度の誤差があり、奥側の脚は使えません。</li>
          <li>声をかける線（5°・15°など）や、判定のロジックの数字は、今は仮の値です。実際の記録を見ながら合わせていきます。</li>
          <li>研究で分かっているのは「その傾向がある」ということで、一人ひとりの最適なフォームは体格や走力で変わります。アプリが目指すのは、その日のフォームを正しいフォーム（その速さのよい例）と比べて、1つずつ近づけることです。</li>
          <li>けがの診断や治療のためのものではありません。痛みがあるときは医療機関に相談してください。</li>
        </ul>
      </section>

      <section style={SECTION}>
        <H2>参考にした研究</H2>
        <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {Object.entries(REFS).map(([id, r]) => (
            <li key={id} id={`ref-${id}`} style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--muted)' }}>
              {r.text}{' '}
              <a href={r.url} target="_blank" rel="noreferrer">
                リンク
              </a>
            </li>
          ))}
        </ol>
      </section>

      <a className="primary" href="/" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
        アプリを開く
      </a>
      <ContactLink />
    </main>
  )
}

const P = { margin: 0, fontSize: 15, lineHeight: 1.85, color: '#C9CFD5' } as const
const UL = { ...P, margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 } as const
const SECTION = { display: 'flex', flexDirection: 'column', gap: 14 } as const

function H2({ children }: { children: ReactNode }) {
  return <h2 style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>{children}</h2>
}

function Note({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: 'var(--faint)' }}>{children}</p>
}

function Cite({ id }: { id: string }) {
  return (
    <a href={`#ref-${id}`} style={{ fontSize: 12, marginLeft: 2, textDecoration: 'none' }}>
      [{REFS[id].key}]
    </a>
  )
}

function Numbers() {
  const rows: [string, string, string][] = [
    ['ピッチ', `毎分${REFERENCE.cadence}歩`, '論文の表（秒速3.5m・4.5m の平均）'],
    ['接地時間（1歩）', `${contactSec(ideal.stancePct)}秒`, `データ全体 ${contactSec(normal.stancePct)}秒`],
    ['着地のすね', `前に${Math.round(ideal.shankAtContact[0])}°`, `データ全体 前に${Math.round(normal.shankAtContact[0])}°`],
    ['接地中の膝の曲がり', `最大${stanceMax(ideal.knee[0], ideal.stancePct)}°`, `データ全体 最大${stanceMax(normal.knee[0], normal.stancePct)}°`],
  ]
  return (
    <div className="card" style={{ padding: '6px 16px' }}>
      {rows.map(([k, v, n]) => (
        <div key={k} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
          <div style={{ fontSize: 14 }}>{k}</div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent)' }}>{v}</div>
            <div style={{ fontSize: 11, color: 'var(--faint)' }}>{n}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

// 1周（0〜100%）の膝の曲がり：見本（線）と、データ全体の平均±標準偏差（帯）
function KneeChart() {
  const W = 680
  const H = 220
  const pad = { l: 52, r: 16, t: 10, b: 30 }
  const x = (i: number) => pad.l + (i / 100) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - v / 120) * (H - pad.t - pad.b)
  const line = (c: number[]) => c.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const [m, sd] = normal.knee
  const band = m.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v + sd[i]).toFixed(1)}`).join('') + m.map((_, j) => m.length - 1 - j).map((i) => `L${x(i).toFixed(1)} ${y(m[i] - sd[i]).toFixed(1)}`).join('') + 'Z'
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 14, fontWeight: 700 }}>膝の曲がり（1周＝2歩のあいだ）</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="膝の曲がりの見本と、データ全体の範囲">
        <rect x={x(0)} y={pad.t} width={x(ideal.stancePct) - x(0)} height={H - pad.t - pad.b} fill="#1A2016" />
        <text x={x(ideal.stancePct / 2)} y={pad.t + 24} fill="#7C8A5A" fontSize={20} textAnchor="middle">
          接地
        </text>
        {[0, 30, 60, 90, 120].map((v) => (
          <g key={v}>
            <path d={`M${pad.l} ${y(v)}H${W - pad.r}`} stroke="#1E2429" />
            <text x={pad.l - 6} y={y(v) + 7} fill="#6B7480" fontSize={18} textAnchor="end">
              {v}°
            </text>
          </g>
        ))}
        {[0, 25, 50, 75, 100].map((i) => (
          <text key={i} x={x(i)} y={H - 4} fill="#6B7480" fontSize={18} textAnchor="middle">
            {i}%
          </text>
        ))}
        <path d={band} fill="#9AA3AD" opacity={0.22} />
        <path d={line(m)} stroke="#9AA3AD" strokeWidth={1.5} strokeDasharray="5 4" fill="none" />
        <path d={line(ideal.knee[0])} stroke="var(--accent)" strokeWidth={3} fill="none" />
      </svg>
      <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--muted)', flexWrap: 'wrap' }}>
        <span>
          <span style={{ display: 'inline-block', width: 18, height: 3, background: 'var(--accent)', verticalAlign: 'middle', marginRight: 6 }} />
          見本（着地がきれいな上位4分の1）
        </span>
        <span>
          <span style={{ display: 'inline-block', width: 18, height: 10, background: '#9AA3AD', opacity: 0.4, verticalAlign: 'middle', marginRight: 6 }} />
          データ全体の平均±標準偏差（{normal.runners}人）
        </span>
      </div>
    </div>
  )
}

function PointCard({ p }: { p: Point }) {
  const st = STATUS[p.status]
  return (
    <article className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="num" style={{ fontSize: 22, color: 'var(--accent)' }}>
          {p.no}
        </span>
        <h3 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>{p.title}</h3>
        <span style={{ fontSize: 11, padding: '3px 9px', borderRadius: 10, border: `1px solid ${st.color}`, color: st.color }}>{st.label}</span>
      </div>
      {p.demo && (
        <div className="stage" style={{ height: 170, display: 'flex', justifyContent: 'center' }}>
          <Mannequin
            frames={demoStride(p.demo)}
            ghost={IDEAL}
            ghostColor="var(--accent)"
            upperColor="var(--warn)"
            width={170}
            height={170}
            viewBox="0 0 170 170"
            transform="translate(14,-6) scale(0.38)"
          />
          <div style={{ position: 'absolute', left: 12, top: 10, fontSize: 11, color: '#C9CFD5', lineHeight: 1.6 }}>
            <span style={{ color: 'var(--warn)' }}>■</span> {p.offLabel}
            <br />
            <span style={{ color: 'var(--accent)' }}>┄</span> 見本
          </div>
        </div>
      )}
      <Field label="見本">{p.base}</Field>
      <Field label="ずれると">
        {p.off}
        {p.refs.map((r) => (
          <Cite key={r} id={r} />
        ))}
      </Field>
      <Field label="アプリでは">{p.how}</Field>
    </article>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div style={{ fontSize: 11, color: 'var(--faint)', letterSpacing: 1 }}>{label}</div>
      <div style={{ fontSize: 14, lineHeight: 1.75, color: '#D5DADF' }}>{children}</div>
    </div>
  )
}
