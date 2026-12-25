// テストだけで使う：画面を開いてすぐ見える文を数える道具。
// 説明が多くて読みにくいと3回言われた（2026-12-21・22・25 本人）ので、先に見せる文の長さに上限を置き、残りは「くわしく」（ui/parts.tsx の More）にたたむ

// いちばん内側の、閉じてある欄（<details open> は開いて見えているので、そのまま残す）
const FOLD = /<details(?: class="[^"]*")?><summary>((?:(?!<\/summary>)[\s\S])*)<\/summary>(?:(?!<details)[\s\S])*?<\/details>/g

// 開いてすぐ見える所（たたんだ中身を除いた HTML）。押す行の名前は残す
export function firstView(html: string): string {
  const s = html.replace(FOLD, '<div>$1</div>')
  return s === html ? s : firstView(s)
}

// 文のまとまり。絵の中の字は除き、太字やリンクで切れた文は1つにつなぐ
export function blocks(html: string): string[] {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<\/?(?:a|b|span|small|br|wbr)\b[^>]*>/g, '')
    .split(/<[^>]+>/)
    .map((s) => s.replace(/\s+/g, ''))
    .filter(Boolean)
}

// 先に見せる説明の、1つの長さの上限（字）。どの画面も同じ。画面ごとの合計の上限は、それぞれのテストに書く
export const NOTE_MAX = 80

// 先に見せる説明：20字以上のまとまり（名前・数字・短い印は数えない）
export const notes = (html: string): string[] => blocks(firstView(html)).filter((s) => s.length >= 20)
