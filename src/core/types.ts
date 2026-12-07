// 画像上の点（ピクセル座標。y は下向き）と、MediaPipe の見えている確からしさ
export interface Pt {
  x: number
  y: number
  v: number
}

// 1コマの骨格（MediaPipe Pose の33点）
export type Frame = Pt[]

// 姿勢の項目。hunch は猫背（背中が丸まり、上体と首がいっしょに前へ）。trunkBack・bodyBack は、上体・体全体が起きすぎた（後ろに傾いた）側。
// landing は着地の位置（足が体より前に着く）。pitch・bounce は走りの数字（カメラ版：今日の基準からのピッチの下がりと上下動の増え。
// camera/gaitDrift.ts。声にするかは camera/params.ts の GAIT_DRIFT.say）
export type ItemKey = 'hunch' | 'head' | 'trunk' | 'trunkBack' | 'body' | 'bodyBack' | 'hip' | 'landing' | 'pitch' | 'bounce'
// 並び順が、声をかける優先順（猫背 → 頭 → 上体 → 上体の起きすぎ → 体全体 → 体全体の起きすぎ → 腰 → 着地 → ピッチ → 上下動）。
// 猫背は最初：背中が丸まると、頭も上体も前に出る。胸を開けば両方が戻るので、もとの崩れを先に言う。
// 着地は姿勢の最後：体が後ろに残る・腰が落ちると、着地も前に出る（人の動画）ので、もとの崩れを先に言う。
// ピッチ・上下動はそのあと：同じ速さでピッチが落ちると足が前に着き、上下動も増える（仮想実験 sim/result-gait.md）。上下動はピッチが落ちていない秒だけ見る
export const ITEM_KEYS: ItemKey[] = ['hunch', 'head', 'trunk', 'trunkBack', 'body', 'bodyBack', 'hip', 'landing', 'pitch', 'bounce']

// 初回だけ取る直立の基準
export interface Baseline {
  neck: number
  createdAt: number
  head?: number // 立ち姿勢：肩→耳の前傾（度）
  trunk?: number // 立ち姿勢：腰→肩の前傾（度）
}

// 1秒ごとの記録
export interface Sample {
  t: number // 練習開始からの秒（一時停止中は進まない）
  head: number // 今日の基準（整えたあとの形）から頭が前に出た量（度）。基準ができるまでは 0
  // 猫背：今日の基準からの、上体の前傾の増えと首の角度の増えの、小さいほう（度。両方がいっしょに増えたときだけ大きい）。基準ができるまでは無い
  hunch?: number
  trunk: number
  body: number
  hipDrop: number // 腰落ち（%）：今日の基準からの、立脚中期の腰の高さの下がりと、膝の曲がりの増え × HIP_MID.kneePct の大きいほう。測れなかった秒・基準ができるまでは 0
  // 腰（カメラ版）：その秒の立脚中期のコマ（n コマ）の、腰の高さ ÷ 立脚側の脚の長さ（hip）と膝の曲がり（knee、度）の平均。測れなかった秒は無い（腰を判定していない）
  hipMid?: { hip: number; knee: number; n: number }
  score: number // 姿勢スコア 0〜100
  quiet: boolean // 声なしで確認している時間か
  // 今日の基準からの崩れ（上体と体全体の増え方を LIMITS の目盛りに直したもの）。基準ができるまでは無い
  judge?: { trunk: number; body: number }
  // 起きすぎの側（今日の基準から後ろへ傾いた量を、LIMITS の目盛りに直したもの）。基準ができるまでは無い
  back?: { trunk: number; body: number }
  headLean?: number // 頭の位置そのもの（肩→耳の前傾、度）
  neck?: number // 首の角度そのもの（肩→耳の前傾 − 腰→肩の前傾、度）
  yaw?: number // スマホが体の前側から（正）か後ろ側から（負）撮っているか（geometry の yawSign の1秒の平均）
  noRoll?: boolean // スマホの左右の傾き（傾きセンサー）が分からなかった秒（カメラ版。体全体・上体・着地を正しいフォームの線と比べていない）
  // 正しいフォームの線（camera/params.ts の FORM）を外れた量を、LIMITS の目盛りに直したもの。判定しなかった項目は無い
  form?: Partial<Record<ItemKey, number>>
  // 顎：耳→鼻の線の上向きの、今日の基準からの変化（度。上体が起きた分は差し引く）。測って記録するだけで、声はかけない
  chin?: number
  // 着地（camera/landing.ts）：その秒の窓（ふつう16秒、間引いて見ている間は30秒）の、手前の脚のかかとの前（heel）・速さの目安（speed）・
  // 速さで補正したかかとの前（res）・山の数（n）と、今日の基準からの増え（drift。比べた秒だけ）。窓の山が足りない秒は無い
  land?: { heel: number; speed: number; res: number; n: number; drift?: number }
  // 姿勢を今日の基準と比べなかった秒（カメラ版：速さを変えている途中と、そのあと新しい速さで基準をためなおしている間）。
  // その秒の judge・back・head・hipDrop は前の基準との差で、判定にも点数にも使っていない
  paused?: boolean
  // 走りの数字の、今日の基準からの変化（カメラ版、camera/gaitDrift.ts。数字は camera/params.ts の GAIT_DRIFT）。
  // spm・vo：直近の窓のピッチ（歩／分）と上下動（脚の長さに対する割合）、n：窓の歩の数。drop：基準からのピッチの下がり（%、下がると正）、
  // rise：上下動の増え（%）。どちらも基準があって比べた秒だけ。hold：比べなかったわけ（speed：速さの見張りが外れている・その直後、
  // step：歩数で走っていない・その直後、ref：基準がない・ため直している）。sv：窓の速さの目安 ÷ 基準を作った秒の速さの目安。窓の歩が足りない秒は無い
  pace?: { spm: number; vo: number; n: number; sv?: number; drop?: number; rise?: number; hold?: 'speed' | 'step' | 'ref' }
  // 声をかける判定に入れた、ピッチの下がり・上下動の増え（GAIT_DRIFT.say の項目で、その秒に判定したものだけ）
  pitch?: number
  bounce?: number
}

// 正しいフォームとの比べ（カメラ版、src/modes/camera/form.ts）。結果の画面と次の一歩に使う。
// よい例（camera/params.ts の GOOD）との差は、ここには入れず、画面に出すときに value から出す（よい例を合わせ直したら、前の走りにも効くように）
export type FormGroup = 'body' | 'trunk' | 'head' | 'landing'
export interface FormResult {
  group: FormGroup
  key: ItemKey // 外れていた側（内側なら、近いほうの線の側）
  value: number // 走っていた秒の平均（度）。頭は首の角度。着地は、速さで補正したかかとの前（脚の長さに対する割合。30秒ごとの中央値の平均）
  value2?: number // 頭の位置そのもの（頭だけ）
  heel?: number // 着地だけ：手前の脚のかかとの前そのものの中央値（速さで補正する前）
  speed?: number // 着地だけ：速さの目安の中央値（脚の長さ／秒）
  over: number // 平均が線からどれだけ外れていたか（度。内側なら負）
  inside: number // 線と比べた窓の平均（FORM.window 秒）のうち、内側だった割合（0〜1）
  cues: number // 正しいフォームの線で知らせた回数
  fixed: boolean // 知らせたあと、線の内側に入った（直った）ことがある
  judged: boolean // 線と比べられた（頭は、斜めから撮っているときは比べない）
  // 走っていた秒の、前側・後ろ側の値（geometry の yawSign）の平均（頭だけ）。SETUP.frontMax を越えていたら、
  // スマホが前側から撮っていたか点の取り方がずれていて、頭は実際より大きく出ているかもしれない
  yaw?: number
}

export type Category = 'good' | 'mid' | 'bad'

// アニメーション用の1周（2歩）。鉛直をそろえたピクセル座標の骨格の連続
export interface Stride {
  frames: Frame[]
  dir: 1 | -1
  score: number
  avg: { head: number; trunk: number; body: number; hipDrop: number }
  // 1周の秒数。あれば frames は何周も重ねたきれいな1周（毎秒30コマで再生して実際の速さ）。
  // 無いのは前の記録で、決まった1.2秒を36コマにならしたもの（表示するときに1周に直す。camera/stride.ts の legacyCycle）
  sec?: number
}

export interface CueLog {
  t: number
  item: ItemKey | 'praise' | 'recover'
  text: string
  lead?: boolean // 正しいフォームの線で言った声（整える・直った・整った）
}

export interface Session {
  id: string
  startedAt: number
  durationSec: number
  speedKmh?: number // その走りの速さ（時速 km）。よい例の範囲（camera/params.ts の goodAt）をこの速さにする。無い走りは講師の速さの範囲で比べる
  speedSource?: 'belt' | 'sensor' | 'camera' // speedKmh の出どころ：走る前に入れたベルトの速さ（真）・足首のセンサーの見積もり・カメラの速さの目安
  samples: Sample[]
  cues: CueLog[]
  // 項目ごとの声をかけた回数と、1時間の上限（core/params.ts の LIMIT.perHour）に達した項目（engine.ts）。前の記録にはない
  cueCounts?: Partial<Record<ItemKey, number>>
  capped?: { item: ItemKey; t: number }[]
  strides: Partial<Record<Category, Stride>>
  share: Record<Category, number> // 0〜1
  breakdownMin?: number // 崩れ始め（分）
  quietHeldSec: number // 声なしで保てた秒数
  taps?: number[] // そばの人が「今悪い」を押した時刻（秒）。2026-11-06 にボタンを外した（古い記録にだけある）
  provisionalBaseline?: boolean // 動画で試したときの仮の基準
  logId?: string // 調整用の記録
  // 走る前の立ち姿勢（猫背のチェック）。hip は立った姿勢の腰の高さ（低いほうの足首から腰までの高さ ÷ 脚の長さ。走りの数字の腰の高さを割る）
  // 走る前の立ち姿勢（カメラ。胸を開いた立ち方）。issue：決まった線を越えていた（知らせるだけ）。habit：いつもの楽な立ち方（2つの立ち方の前の記録にはない）
  standing?: { head: number; trunk: number; issue: 'head' | 'back' | null; hip?: number; habit?: { head: number; trunk: number } }
  focus?: { level: 'beginner' | 'intermediate' | 'advanced'; step: number } // この走りのレベルと、注意した項目の段階（level.ts）
  form?: FormResult[] // 正しいフォームとの比べ（カメラ版）
  gait?: GaitResult // 走りの数字（カメラ版）。声はかけず、結果の画面に出すだけ
}

// 走りの数字（カメラ版、src/modes/camera/gait.ts）：走っていた間の1歩ずつの値の中央値。測れなかった項目は無い
export interface GaitResult {
  steps: number // 測れた歩数
  cadence?: number // ピッチ（歩／分）
  vo?: number // 上下動：1歩の間の腰の一番高い位置と低い位置の差 ÷ 脚の長さ
  hip?: number // 腰の高さ：低いほうの足首から腰までの高さ ÷ 脚の長さ（1歩の平均）。立った姿勢で割る前
  arm?: number // 腕振り：手前の腕の、肩→肘の線の前後の振れ幅（度）
  elbow?: number // 肘の角度（度。まっすぐで180）
}

// 調整用の記録（カメラ版は src/modes/camera/log.ts の LogRecorder で作る）
export interface RunLog {
  id: string
  startedAt: number
  width: number
  height: number
  columns: string[]
  points: number[]
  phases: readonly string[]
  rows: number[][]
  events: [number, string][] // [t, 話した言葉や段階の切り替え]
  sessionId?: string
  // 同じ瞬間の performance.now()（ms）と Date.now()（ms）。t が performance.now() の秒のとき（カメラで撮ったとき）だけある。
  // 別の端末の記録（スマホ版）と時刻を合わせるのに使う：ふつうの時刻（ms） = epochMs + (t × 1000 − perfMs)
  // 動画で試したときの t は動画の中の秒なので、付けない
  clock?: { perfMs: number; epochMs: number }
  // 走っている間も間引かず、毎コマ骨格を取った記録（カメラ版の「全コマ記録」?full=1 と、動画で試したとき）。
  // ないときは、安定して走っている間は間引いている（取らなかったコマは rows にない）
  full?: boolean
  // 自作のセンサー（Bluefy などでつないだとき）。つながなかった走りと、古い記録にはない
  sensors?: SensorLog
  // 走っている間に、少しずつ端末（IndexedDB）へ書き出した記録（core/logChunks.ts）。paths の配列（rows など）は、
  // 端末の中では n 個のかたまりに分けてあり、読むとき・送るときにつなぐ。送った記録（npm run logs で取ってきたもの）ではつないである。前の記録にはない
  chunks?: { n: number; paths: string[] }
  recording?: boolean // 走っている途中で書き出したまま（アプリが止まった・落ちた）。走り終わって書いたら false
  updatedAt?: number // 最後に書き出したふつうの時刻（ms）
  // センサーラン（カメラなし）か、腰スマホといっしょに使ったセンサーの記録（src/modes/sensor/runLog.ts）。カメラ版の記録にはない。
  // rows はなく、走っていたかはセンサーの1秒ごとのまとめ（sensors.sec の run）と events の sensor:run on/off で見る
  mode?: 'sensor'
  with?: 'phone' // 腰スマホといっしょに使った（スマホ版の記録は別のファイル。時刻は clock で合わせる）
  // 走り終わりのまとめ（センサーランの結果の画面）。runSec：走っていた秒、gaps：アプリが2秒より止まっていた回数（画面が消えた・裏に回った）、
  // trunk：胸か頭がつながっていた。cues：項目ごとの知らせた回数、capped：1時間の上限に達した回数、slips：ずれとみなした回数（sensor/session.ts の counts。前の記録にはない）、
  // gps：位置情報の様子（none＝使えないブラウザ、on＝取れた、denied＝許可されていない、error＝取れなかった。センサーランだけ）
  // drops：付けているセンサーが途切れた（値が2秒より来なかった）場所ごとの回数と合わせた秒、missing：その走りで値が1つも来なかった場所（sensor/notice.ts）
  // hr：心拍計（センサーランで一度でもつながったときだけ。sensor/heart.ts。記録だけ）。走っていた間の平均・最大（拍/分。届かなければ null）、走っていて心拍があった秒、途中で切れた回数
  summary?: { runSec: number; gaps: number; stood: boolean; trunk?: boolean; cues?: SensorCounts; capped?: SensorCounts; slips?: { chest: number; head: number }; gps?: string; drops?: { place: string; n: number; sec: number }[]; missing?: string[]; hr?: { avg: number | null; max: number | null; sec: number; lost: number } }
  // 走り始めたときの端末の入れ物の様子（navigator.storage。使えないブラウザではない）。usage・quota はバイト
  storage?: { usage?: number; quota?: number; persisted?: boolean }
}

// by：sensor（走る前傾そのまま）・cap（poseCap で抑えた）・speed（その速さで正しい胸の前傾。sensor/expect.ts）・camera（前の記録だけ：カメラの上体の増え + 5° で抑えた）。
// speed のときは、使った速さ kmh（時速 km、分からなければ null）とその出どころ speedBy（belt・sensor・none）、よい例の上体 trunk（度）
// expect：胸で、その速さで正しい前傾が走り出しの前傾 deg より大きく、deg まで下げたときの、もとの正しい前傾（sensor/lean.ts の poseOffset）
// dir：前の向きをどこから決めたか（pose：b→a、run：走り出しの前傾、none：決まらず向きによらない角度）。前の記録にはない
export type SensorRunLean = { dir?: 'pose' | 'run' | 'none'; t: number; deg: number; offset?: number; by?: 'sensor' | 'cap' | 'speed' | 'camera'; cam?: number | null; kmh?: number | null; speedBy?: 'belt' | 'sensor' | 'none'; trunk?: number; expect?: number }

// 腰のスマホ（センサーランだけ。sensor/waist.ts）の2つの立ち方：t：決めた t、a・b：スマホの軸での重力の向き、deg：a と b の角度（度）、
// mode：pose（b→a の向きに沿って見た）・fallback（差が小さい・片方だけ。b からの向きによらない角度）・none（測れなかった）
export interface SensorWaistLog {
  t: number
  a?: [number, number, number]
  b?: [number, number, number]
  deg: number | null
  mode: 'pose' | 'fallback' | 'none'
}

// センサーで知らせた項目ごとの回数（chest：猫背、head：頭が前、sit：接地が長い、longL・longR：左右差、stride：足が体より前に着く）
export type SensorCounts = { chest: number; head: number; sit: number; longL: number; longR: number; stride: number }

// 2つの立ち方（src/modes/sensor/session.ts の calibrate）。あとで、2つの立ち方の差と知らせた時刻を、確かめ走の区切りと比べるため。
//   t：決めた t、tries：測った回数（差が小さくて測り直したぶんを含む）、a・b：最後に測った、いつもの楽な立ち方・胸を開いた立ち方の重力の向き、
//   deg：a と b の角度（度）、mode：pose（2つの立ち方で見た）・fallback（差が poseMin より小さい、または片方しか測れず、b を立った姿勢にして今までの見方）、
//   margin：使う線の幅（度）、line：決まった度数の線の幅 poseLine（胸）、frac：poseFrac（poseLine が 0 のとき。頭）、degs：測った回ごとの角度、cam：カメラ版で a・b のときのカメラの上体と頭の位置（度）
// mode の small：胸の差が poseMin より小さかった（測り直しを使い切った）が、b を基準に2つの立ち方の見方のまま見た（前の向きは走り出しの前傾から。sensor/lean.ts の setSmall）
export interface SensorPoseLog {
  t: number
  tries: number
  a?: [number, number, number]
  b?: [number, number, number]
  deg: number | null
  mode: 'pose' | 'small' | 'fallback'
  margin?: number
  line?: number
  frac?: number
  degs?: (number | null)[]
  cam?: { a?: { trunk: number; head: number }; b?: { trunk: number; head: number } }
}

export type SensorPoseAttempt = { t: number; try: number; a?: [number, number, number]; b?: [number, number, number]; deg: number | null; peak: number | null }

// センサーの記録（src/modes/sensor/log.ts の SensorRecorder で作り、decodeBlock で戻す）。時刻 t は rows と同じ時計の秒
export interface SensorLog {
  version: 1
  // 腰のスマホの値（waistRaw・sec の wgx〜wgz・waist の a・b）の軸の並びと符号の決まり（src/modes/phone/axes.ts）。axes 2：端末の x・y・z 軸、
  // 加速度は W3C の向き。accSign：ブラウザの加速度にかけた数（iOS のウェブは −1）。2026-12-07 より前の記録にはない（Mac では axes.ts の currentSensorWaist でそろえる）
  motion?: { axes: number; accSign: 1 | -1 }
  nodes: { place: string; name: string; fw?: string; lost?: number; battery?: number }[] // lost：抜けた件数、battery：終わりの電圧（V）
  // 頭と胸のセンサーを付けた場所（本人がホームで選ぶ。src/modes/sensor/params.ts の MOUNTS）。head：forehead（額）・back（頭の後ろ）、
  // chest：upper（胸の上）・sternum（胸の真ん中）・pit（みぞおち）。set：本人が選んだか（false なら既定の forehead・sternum のまま）。
  // つながっていない場所も、そのときの選びが入る。2026-11-09 より前の記録にはない（その記録は額と胸の真ん中で付けていた）
  mount?: { head: string; chest: string; set: boolean }
  stride: number // 100Hz のうち、通し番号がこの数で割り切れる件だけ残した（strides があれば、そちらが場所ごとの値）
  // 場所ごと（nodes と同じ並び）の、100Hz のうち何件に1件を残したか。mean の場所は、通し番号が割り切れる件から次の件の前までの平均
  // （通し番号と時刻は、その先頭の件）。場所ごとに変える前の記録にはない（すべて stride）
  strides?: number[]
  mean?: boolean[]
  // [ブロックの先頭の件が届いた t, nodes の何番目か, base64]。中身は 先頭の通し番号 uint16・先頭の時刻 uint32 ms・加速度の範囲 uint8 g、
  // 続けて1件14バイト（前の件からの通し番号の差 uint8、時刻の差 uint8 ms、ジャイロ xyz int16、加速度 xyz int16。すべてリトルエンディアン。先頭の件の差は 0）
  blocks: [number, number, string][]
  cappedAt?: number // 前の記録だけ：上限（約35分）に達して、値を残すのをやめた t
  // 1秒ごとのまとめ（secCols の並び）。長い走りの、どこで崩れたかを見るため。値がない欄は null。前の記録にはない
  secCols?: string[]
  sec?: (number | null)[][]
  bat?: [number, number, number][] // 電池の電圧 [t, nodes の何番目か, V]（SENSOR_LOG.batteryEvery 秒ごと）。前の記録にはない
  bends?: [number, number][] // 体を曲げた（物を拾うなど）とみなして、胸と頭で知らせなかった [t, 胸の傾き（度）]。前の記録にはない
  stand?: { t: number; base: [number, number, number] } // 立った姿勢を覚えた t と、胸の重力の向き
  // 走る前傾を覚えた t と角度（度）。2つの立ち方で見たときは、そのうち基準として差し引いた分（offset、度）と、
  // 抑えたもの（by：sensor＝そのまま・cap＝上限・camera＝カメラの上体の増え）、カメラの上体の増え（cam、度）も
  runLean?: SensorRunLean
  pose?: SensorPoseLog // 2つの立ち方（胸）。前の記録にはない
  // 2つの立ち方を測った回ごと（測り直しも）：a・b の重力の向き、a と b の角度、b の案内の間（a を測ってから b を測るまで）に a からいちばん傾いた角度（度）。
  // 前の記録にはない（前は最後の回の a・b だけ）
  poseAttempts?: SensorPoseAttempt[]
  hrRR?: [number, number][] // 心拍計の RR 間隔（心拍の間）[届いた t, ms]（センサーランで、心拍計が RR を送るときだけ。sensor/heart.ts）。前の記録にはない
  waist?: SensorWaistLog // 腰のスマホの2つの立ち方（センサーランだけ。1秒ごとの値は sec の waist・wgx・wgy・wgz・wHz）。前の記録にはない
  cues: [number, number, number][] // 猫背で知らせた [t, 胸の傾き（度）, 震わせられたか 1/0]
  slips?: [number, number, number][] // 胸のセンサーがずれたとみなした [t, ずれを測るもとの基準（度）, 置き直した基準（度）]。見張る前の記録にはない
  // 頭が前に出たのを頭のセンサーで見た記録（胸と同じ形）。頭を見る前の記録にはない
  head?: {
    stand?: { t: number; base: [number, number, number] }
    runLean?: SensorRunLean
    pose?: SensorPoseLog
    poseAttempts?: SensorPoseAttempt[]
    cues: [number, number, number][] // [t, 頭の前への傾き（度）, 震わせられたか 1/0]
    slips?: [number, number, number][] // 胸と同じ形
  }
}
