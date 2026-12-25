import { IN_LAB } from '../../../core/lab'
import type { PhoneKind } from '../session'

// 走っている画面の、値が取れないときの知らせ。1行目に、いま止まっていること、2行目に、どうするか
// （2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」。前は1つの長い文だった）

// この知らせの言葉。速さが分からないと、しくみは何も判定しない（analyzer.ts の gate）ので、ピッチも腰の沈みも知らせられない。
// 始めと終わりの声などは出るので、「声を止めています」とは言わない
const TEXT = {
  location: {
    run: '位置情報の許可がなく、崩れを知らせられません',
    other: '位置情報の許可がなく、速さが分かりません',
    fix: (native: boolean) => `記録は取ります。設定の「プライバシーとセキュリティ」→「位置情報サービス」→${native ? '「ランフォームコーチ」' : '「Safari の Web サイト」'}で許可してください。`,
    treadmill: 'トレッドミルで走るときは、ホームの「どこで走る？」で「トレッドミル」を選びます。',
    practice: '練習のメトロノームは鳴らします。',
    test: '速さがそろっているかを確かめられません。',
    drill: 'ほかの記録は取ります。',
  },
  motion: {
    head: '動きのセンサーの値が届いていません',
    native: 'アプリをいったん閉じて開き直し、もう一度ホームから始めてください。',
    web: '許可しなかったときは、Safari をいったん閉じて開き直し、もう一度ホームから始めてください。',
  },
}

function Notice({ head, lines }: { head: string; lines: string[] }) {
  return (
    <div className="alert">
      <b>{head}</b>
      {lines.map((s) => (
        <div key={s}>{s}</div>
      ))}
    </div>
  )
}

// 位置情報が許可されていない（外の走りだけ）。kind がないのは、ふつうの走り
export function LocationNotice({ native, kind }: { native: boolean; kind?: PhoneKind['kind'] }) {
  const x = TEXT.location
  if (kind) return <Notice head={x.other} lines={[x[kind]]} />
  return <Notice head={x.run} lines={[x.fix(native), ...(IN_LAB ? [x.treadmill] : [])]} />
}

// 動きのセンサーの値が届かない
export function MotionNotice({ native }: { native: boolean }) {
  return <Notice head={TEXT.motion.head} lines={[native ? TEXT.motion.native : TEXT.motion.web]} />
}
