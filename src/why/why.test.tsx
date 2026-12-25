import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import promo from '../../public/promo/index.html?raw'
import page from '../../why/index.html?raw'
import { APP_STORE_URL } from '../core/site'
import { PHONE_VOICED } from '../modes/phone/session'
import { REFS, WAIST_REFS } from '../theory/refs'
import { blocks, firstView, NOTE_MAX } from '../ui/firstView'
import { DATA, ITEMS, STAGES, STAGES_BETWEEN, STAGES_TITLE, STUDIES, type Place } from './content'
import { Why } from './Why'

// 「なぜ、この2つ？」のページ：紹介サイト（/why/）・ウェブのアプリの中・App Store に出すアプリの中の3つの出し方と、書いてはいけない言葉

const html = (place: Place) => renderToStaticMarkup(<Why place={place} onHome={place === 'site' ? undefined : () => {}} />)
const hrefs = (s: string) => [...s.matchAll(/href="([^"]*)"/g)].map((m) => m[1])
const papers = [...STUDIES.flatMap((g) => g.list.map((s) => s.ref)), ...DATA.flatMap((d) => (d.source ? [d.source.ref] : []))]
const urls = papers.map((r) => r.url)

// 研究が示したのは「関係」まで（content.ts の頭の決まり）。強い言い方と、出さない名前
const BANNED: [string, RegExp][] = [
  ['いちばん大事・いちばん効くと言い切る', /最も(重要|大事|大切|効)|(いちばん|一番)(重要|大事|大切|効)/],
  ['効率が上がる・速くなると約束する', /効率(が|を|も)(上が|上げ|よく|良く|高ま|高め)|速くな[るり]|速く走れ/],
  ['けがが減ると約束する', /(けが|ケガ|怪我)(が|を|の)(減|防|予防|しにく)/],
  ['接地は短いほどよい', /(着いている|接地の?)(時間|割合)?(が|は)?短い(ほど|方が)/],
  ['判定の基本は日本の研究', /基本(は|も)、?日本/],
  ['使ったデータはこれだけ', /これ(だけ|がすべて|が全て)/],
  ['材料をもらった人・動画の名前', /\dR|YouTube|ユーチューブ|講師/i],
]

describe('書いてはいけない言葉', () => {
  const texts: [string, string][] = [
    ['紹介サイトの /why/', page + html('site')],
    ['ウェブのアプリの中', html('web')],
    ['App Store に出すアプリの中', html('store')],
    ['紹介サイトの /promo/', promo],
  ]
  for (const [where, text] of texts) {
    it.each(BANNED)(`${where}：%s`, (_, re) => {
      expect(text).not.toMatch(re)
    })
  }

  it('2つの絵は、どちらも、違いを大きめに描いていると書く', () => {
    expect(html('site').match(/<figcaption>[^<]*違いは大きめに描いています/g)).toHaveLength(2)
  })

  // 猫背のときも同じ値が増えることがあり、原因は分けられない。どの出し方でも、判定の説明（アプリでは）に、たたまずに書く（2026-12-25 本人の決め）
  it.each<Place>(['site', 'web', 'store'])('腰の沈みは、原因までは見分けられず、結果として腰が落ちているとみる、と先に見せる所に書く（%s）', (place) => {
    const see = firstView(html(place)).split('アプリでは')[2].split('</section>')[0]
    expect(see).toMatch(/原因までは見分けられません/)
    expect(see).toMatch(/結果として腰が落ちている/)
  })

  it('センサーランは書かない（段階は腰スマホ → トレッドミルの2つ）', () => {
    expect(html('site')).not.toContain('センサーラン')
    expect(STAGES.map((s) => s.name)).toEqual(['腰スマホ', 'トレッドミル'])
  })

  it('腰スマホの段階で見るものは、アプリが声にする2つと同じ', () => {
    expect(PHONE_VOICED).toEqual(['cadence', 'contact'])
    expect(STAGES.map((s) => s.items)).toEqual([['足の回転', '腰の沈み'], ['猫背', '頭の位置', '上体の傾き', '着地の位置']])
  })
})

describe('文献', () => {
  it('参考にした研究は12本で、日本を先に置く。どれも名前と行き先がある', () => {
    expect(STUDIES.map((g) => g.group)).toEqual(['日本の研究', '海外の研究'])
    expect(STUDIES.flatMap((g) => g.list)).toHaveLength(12)
    for (const r of papers) {
      expect(r?.text).toBeTruthy()
      expect(r?.url).toMatch(/^https?:\/\//)
    }
  })

  it('2つの理由で名前を出した研究は、どれも下の一覧から論文を開ける', () => {
    const listed = STUDIES.flatMap((g) => g.list.map((s) => s.who))
    for (const f of ITEMS.flatMap((x) => x.facts)) for (const b of f.by) expect(listed).toContain(b.who)
  })

  it('/theory/ の一覧（REFS）には、このページで足した文献を混ぜない', () => {
    expect(Object.keys(REFS)).toHaveLength(25)
    for (const k of Object.keys(WAIST_REFS)) expect(REFS).not.toHaveProperty(k)
  })
})

// 文字が多くて読みにくいので、先に見せるのは絵・研究1つ・アプリでの見方と段階だけにした（2026-12-25 本人の頼み：「折り畳んだりして見やすくして」）
describe('先に見せる所とたたむ所', () => {
  it.each<Place>(['site', 'web', 'store'])('ほかの研究・作り方・データは、どこに出しても同じ形でたたみ、はじめは閉じておく（%s）', (place) => {
    const s = html(place)
    const folds = [...s.matchAll(/<details class="settings"><summary><span>(.*?)<\/span>/g)].map((m) => m[1])
    expect(folds).toEqual(['くわしく', 'くわしく', '参考にした研究', 'モデルの作り方', '精度を上げるために使うデータ'])
    expect(s.match(/<details/g)).toHaveLength(folds.length)
  })

  it.each<Place>(['site', 'web', 'store'])('先に見せる文は、1つ80字まで・全部で800字まで（%s）', (place) => {
    const seen = blocks(firstView(html(place)))
    for (const s of seen) expect(s.length, s).toBeLessThanOrEqual(NOTE_MAX)
    expect(seen.join('').length).toBeLessThanOrEqual(800)
  })
})

describe('出す場所ごとの違い', () => {
  it('紹介サイト：左上は /promo/、段階から App Store とウェブ版、最後にフォームの見方', () => {
    const s = html('site')
    expect(hrefs(s).filter((u) => !urls.includes(u))).toEqual(['/promo/', APP_STORE_URL, '/', '/theory/'])
    expect(s).not.toContain('ホーム')
  })

  it('ウェブのアプリの中：左上はホーム。論文のほかのリンクはフォームの見方だけ', () => {
    const s = html('web')
    expect(hrefs(s).filter((u) => !urls.includes(u))).toEqual(['/theory/'])
    expect(s).toContain('‹ ホーム</button>')
    expect(s).not.toContain('いまのアプリ')
  })

  // 出すアプリは腰スマホだけ（2026-12-19 本人の決め）。ほかの入り口・ウェブ版・ストアへ飛ぶ道を作らない
  it('App Store に出すアプリの中：論文のほかにリンクがない。段階に「いまのアプリ」「ウェブ版」の印だけを出す', () => {
    const s = html('store')
    expect(hrefs(s)).toEqual(urls)
    expect(s).toMatch(/腰スマホ<small>いまのアプリ<\/small>/)
    expect(s).toMatch(/トレッドミル<small>ウェブ版<\/small>/)
  })
})

// /promo/ は React を使わない1枚の HTML なので、段階の文を2か所に書いている。食い違ったら落とす
describe('紹介サイトの入り口（/promo/）', () => {
  const plain = promo.replace(/<[^>]+>/g, '')

  // 「フォームの見方」は、ほぼトレッドミルの説明。どの使い方の説明かが場所で分かるように、「トレッドミル」の箱の中に置く（2026-12-25 本人の OK）
  it('フォームの見方への入り口は、段階の「トレッドミル」の箱の中だけにある', () => {
    const box = promo.split('<h3>トレッドミル</h3>')[1].split('</div>')[0]
    expect(box).toContain('<a href="/theory/">フォームの見方')
    expect(promo.match(/href="\/theory\/"/g)).toHaveLength(1)
  })

  it('段階の名前・使い方・見るもの・行き先が、/why/ と同じ', () => {
    expect(plain).toContain(STAGES_TITLE)
    expect(plain).toContain(STAGES_BETWEEN)
    for (const s of STAGES) {
      for (const t of [s.name, s.how]) expect(plain).toContain(t)
      expect(promo).toContain(`<a href="${s.link.href}">${s.link.text} ›</a>`)
    }
    const see = [...promo.matchAll(/<p class="see">(.*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))
    expect(see).toEqual(STAGES.map((s) => s.items.join('・')))
  })

  it('/why/ への入り口がある', () => {
    expect(promo).toContain('<a href="/why/">なぜこの順番？')
  })
})
