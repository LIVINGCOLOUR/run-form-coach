import { APP_STORE_URL } from '../core/site'
import { PHONE_LIMITS } from '../modes/phone/params'
import { REFS, WAIST_REFS, type Ref } from '../theory/refs'

// 「なぜ、この2つ？」：腰スマホが足の回転と腰の沈みから直す理由と、参考にした研究・モデルの作り方・使っているデータ（2026-12-24 本人の頼み）。
// 紹介サイトのページ /why/ と、アプリの中の画面（ホームの「なぜ、この2つ？」）が、この同じ中身を出す。見た目は Why.tsx。
//
// 言葉の決まり（why.test.tsx で見る）：
// ・研究が示したのは「関係」まで。51の研究のまとめ（Van Hooren 2024）では、フォームの1つの項目で説明できる効率の差は 4〜12%。
//   「最も重要」「効率が上がる」「速くなる」「けがが減る」とは書かない
// ・足が着いている時間そのものは、同じまとめで効率と関係がなかった。「接地は短いほどよい」とは書かない
// ・腰の沈みは、原因までは見分けられないことを、アプリでの見方に書く（2026-12-25 本人の決め：「色々原因があるけど、結果的に腰が落ちている」と言う）。
//   たたまずに、先に見せる所に書く。
//   原因の例に出すのは猫背だけ。頭を前に出す・上体を前に倒す走りでは、増えるとは言えなかった（数は docs/phone-spec.md の機能6）
// ・研究は機関の名前で書き、日本を先に置く（2026-10-21 本人の決め）。腰スマホの線は海外の研究と実際の走りから決めたので、「基本は日本の研究」とは書かない

// どこに出すか。site：紹介サイト、web：ウェブと開発用のアプリの中、store：App Store に出すアプリの中（腰スマホだけなので、ほかの入り口へのリンクを出さない）
export type Place = 'site' | 'web' | 'store'

export const TITLE = ['まず直すのは、', '足の回転と、腰の沈み。']
export const LEAD = 'どちらも、走りの効率との関係が研究で確かめられています。腰に付けたスマホ1台で見られます。'
export const GLOSS = '走りの効率＝同じ速さを、少ないエネルギーで走れること'

export interface Fact {
  text: string
  by: { who: string; how?: string }[] // どこの・いつの研究か、何人・どんな走りか
}
export interface Item {
  key: 'cadence' | 'sink'
  title: string
  facts: Fact[] // 先に見せるのは1つ目だけ。2つ目からは「くわしく」にたたむ
  see: string // アプリでの見方（先に見せる）
  more: string // 「くわしく」の右に出す、中身の一言
  how?: string // 「くわしく」に入れる、見方の続き
}
export const ITEMS: Item[] = [
  {
    key: 'cadence',
    title: '足の回転（ピッチ）',
    facts: [
      { text: '回転が多い人ほど、少ないエネルギーで走っていた。', by: [{ who: '筑波大学 2017', how: '中長距離の選手31人、速いペース' }, { who: 'マーストリヒト大学ほか 2024', how: '51の研究のまとめでも、同じ向き' }] },
      { text: '同じ速さで回転を5%上げると、膝が吸収するエネルギーが約2割減った。', by: [{ who: 'ウィスコンシン大学マディソン校 2011', how: '市民ランナー45人' }] },
    ],
    see: '腰の揺れから、1分間の歩数を数えます。',
    more: '膝の負担のこと',
  },
  {
    key: 'sink',
    title: '腰の沈み',
    facts: [
      { text: '着地後の沈み込みと、支える脚の曲がりが小さい人ほど、力の使い方がよかった。', by: [{ who: '筑波大学 1999', how: '5000mのレース、32人' }] },
      { text: '足が着いている間に腰が大きく上下する人ほど、エネルギーを多く使っていた。', by: [{ who: 'ラフバラー大学 2017', how: '97人。走りの24の値の中で、いちばん強い関係' }] },
      { text: '膝を曲げて腰を落とした走りは、酸素の消費が最大50%多かった。', by: [{ who: 'McMahon ら 1987' }] },
    ],
    see: '足が地面に着いている割合を、腰の揺れから見ます。増えたら、原因はいろいろでも、結果として腰が落ちている、とみて声をかけます。原因までは見分けられません。',
    more: 'ほかの研究・猫背のとき',
    how: '腰を落とすほど、足が地面に着いている割合が増えます。猫背になったときなどにも、増えることがあります。',
  },
]

export interface Stage {
  name: string
  how: string
  items: string[]
  mark: string // store：いまのアプリにあるか、ウェブ版か
  link: { text: string; href: string } // site
}
export const STAGES_TITLE = '1つずつ、段階を追って'
export const STAGES: Stage[] = [
  {
    name: '腰スマホ',
    how: 'スマホ1台を腰に付けて、外を走る',
    items: ['足の回転', '腰の沈み'],
    mark: 'いまのアプリ',
    link: { text: 'App Store で見る', href: APP_STORE_URL },
  },
  {
    name: 'トレッドミル',
    how: '横に置いたスマホのカメラで、全身を見る',
    items: ['猫背', '頭の位置', '上体の傾き', '着地の位置'],
    mark: 'ウェブ版',
    link: { text: 'ウェブ版を開く', href: '/' },
  },
]
export const STAGES_BETWEEN = '2つが落ち着いたら、次は姿勢へ'
export const STAGES_NOTE = '一度に直すのは1つ。声かけも1つずつです。'

export interface Study {
  what: string
  who: string
  ref: Ref
}
export const STUDIES: { group: string; list: Study[] }[] = [
  {
    group: '日本の研究',
    list: [
      { what: '腰に付けたセンサーで、ピッチ・上下動・左右差を測る方法', who: '筑波大学 榎本靖士ほか（科研費 21K11334）', ref: REFS.kaken },
      { what: '腰の沈みと、力の使い方', who: '筑波大学 1999', ref: REFS.enomoto1999 },
      { what: '足の回転と、走りの効率', who: '筑波大学 2017', ref: REFS.tanji },
      { what: '日本人ランナーの足の回転', who: '大阪学院大学・龍谷大学 2015', ref: REFS.yamauchi },
      { what: '一流選手の上体の前傾', who: '筑波大学 2015', ref: REFS.enomoto },
      { what: '市民ランナーの着地', who: '福井大学 2017', ref: REFS.tanaka },
    ],
  },
  {
    group: '海外の研究',
    list: [
      { what: 'フォームと効率（51の研究のまとめ）', who: 'マーストリヒト大学ほか 2024', ref: WAIST_REFS.vanhooren },
      { what: 'フォームと効率（97人）', who: 'ラフバラー大学 2017', ref: REFS.folland },
      { what: '足の回転と、膝の負担', who: 'ウィスコンシン大学マディソン校 2011', ref: REFS.heiderscheit },
      { what: '腰を落とした走りと、酸素の消費', who: 'McMahon ら 1987', ref: REFS.mcmahon },
      { what: '腰の加速度から、足が着いている時間を測る方法', who: 'ローザンヌ大学ほか 2021', ref: WAIST_REFS.patoz },
      { what: '身長と速さから見た、足の回転の目安（市民ランナー860人）', who: 'ルクセンブルク健康研究所ほか 2023', ref: REFS.malisoux },
    ],
  },
]
export const STUDY_COUNT = STUDIES.reduce((n, g) => n + g.list.length, 0)

// モデルの作り方。1 の数字は、アプリが使っている線そのもの。「基準」は、ホームの設定の「基準値」と同じ、声をかける線の意味だけに使う（走り始めの値は「走り始めのあなた」と書く）
export const MODEL_GLOSS = 'モデル＝フォームの崩れを見分けるしくみ'
export const MODEL_STEPS = [
  `研究から、見るものと、声をかける基準をまず決める（足の回転は${PHONE_LIMITS.cadence.cue}%の低下）`,
  '公開されている走りのデータで、測り方を確かめる。床を蹴る力などの「正解」と比べる',
  '3Dの人の体にスマホを付けて走らせ、付ける位置や向きがずれたときを試す',
  '開発者が実際に走り、ふつうの走りで声が出ないかを確かめて、基準を見直す',
]
// トレッドミルは、速さごとのよい例とも比べる。腰スマホも、身長を入れた人には体格の目安で1回だけ言うので、「走り始めと比べるだけ」とは書かない
export const MODEL_USE = '腰スマホは、走り始めの数分のあなたと比べて、崩れたときに声をかけます。'

export interface Data {
  who: string
  use: string
  source?: { people: string; ref: Ref } // 公開されているデータの人数と文献（開発者自身の走りにはない）
}
export const DATA: Data[] = [
  { who: 'カルガリー大学（カナダ）', use: '身長と速さから見た、足の回転の目安を確かめる', source: { people: '1,381', ref: WAIST_REFS.ferber } },
  { who: 'ABC連邦大学（ブラジル）', use: '体の動きと床を蹴る力を同時に測った84本の走りで、腰で測る値を確かめる', source: { people: '28', ref: REFS.fukuchi } },
  // 40人のうち、腰のセンサーの値が使えた人（sim/result-phone-bath.md）
  { who: 'バース大学（イギリス）', use: '腰のセンサーと床を蹴る力を同時に測った走りで、坂や速さが変わったときの値を確かめる', source: { people: '23', ref: WAIST_REFS.bath } },
  { who: 'マーストリヒト大学（オランダ）', use: '同じ速さのまま足の回転を変えた走りで、変化を追えるかを確かめる', source: { people: '19', ref: WAIST_REFS.vanhoorenData } },
  { who: 'ディジョン大学病院（フランス）', use: '速さで上体の傾きがどう変わるかを見る（トレッドミル用）', source: { people: '30', ref: WAIST_REFS.riglet } },
  { who: '開発者自身の走り', use: '外とトレッドミルで走った記録で、声の出方を確かめる' },
]

export const END = '研究で分かっているのは、多くの人に見られる傾向です。合うフォームは、体格や走力で一人ひとり違います。'
export const THEORY_LINK = 'フォームの見方（トレッドミル）'
