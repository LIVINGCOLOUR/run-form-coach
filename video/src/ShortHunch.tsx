import React, { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { AbsoluteFill, Audio, cancelRender, continueRender, delayRender, Easing, Freeze, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame } from 'remotion'
import { PHRASES } from '../../src/core/phrases'
import { headCircle } from '../../src/modes/camera/ui/head'
import { C, FPS, H, jp, num, W } from './theme'

// YouTube ショート用の紹介動画（縦 1080×1920、約21秒、ナレーションなし）。言うことは1つ：「崩れた瞬間、声で直す。」
//   0秒から本人の走りの録画に骨格を重ね、「わざと猫背で走ったら、AIに何秒でバレる？」を数える
//   → 4秒でアプリの声 → 直すとほめる → ひとこと → 使い方 → 誘導 → 最初の絵に戻して終える（くり返し再生のつなぎ目を目立たなくする）
// 材料（録画と点の数字は本人だけのもの。video/public/private/ にあり、git に入れない。作り方は scripts/ss-prep.mjs）：
//   private/ss-clip2-bg.mp4 … 本人がトレッドミルで走る真横の録画（29秒、背景はぼかしてある。画面の左へ向かって走る）
//   private/ss-data.json    … ss-clip.mp4 の1コマ（毎秒30）ごとの骨格の点と、なめらかな猫背の値、線（3°）、声の時刻
//   ss/cueHunch.m4a・ss/recover2.m4a … アプリの本物の声（src/core/phrases.ts の cueHunch・recover2）
// 時刻の対応：ss-clip2 は ss-clip の前に8秒足した録画。ショートの0秒 = ss-clip の 9.0秒 = ss-clip2 の 17.0秒。
//   ss-clip の 9.07秒で猫背の値が線を越える → 13.0秒でアプリの決まりどおり声（ショートの 4.0秒）→ 14.5秒で線の内側 → 17.0秒で「直った」（8.0秒）。
//   見出しの「4秒」は、線を越えてから声までの 3.93秒。データが変わってこの対応が崩れたら、読み込みで止める（下の check）
// 気をつけること：ss-data.json の猫背の値と声の時刻は、骨格の推定がトレッドミルの台をつかんだ3コマ（下の buildPoses の 1）も入れたまま
//   計算されている（scripts/ss-prep.mjs は外れを落とさない）。この3コマを除いて同じ決まりを当て直すと、今日の基準の上体が 3.60° → 2.76° に下がり、
//   線を越えるのは 8.63秒、声は 12.0秒（越えてから 3.4秒）になる。この動画は ss-data.json の値のまま作っている。
//   数字を作り直したら、下の CLIP0・AT・COUNT_TO を合わせる（合っていないと check が止める）
// 場面の切り替え（10.0・13.5・17.5・21.0秒）は、音楽の拍（1拍 0.5秒）に合わせてある

// ---- 時刻（コマ） ----
const CLIP0 = 9 * FPS // ショートの0秒にあたる ss-clip のコマ
const PRE = 8 * FPS // ss-clip2 が ss-clip より前に足している秒
const VIDEO0 = CLIP0 + PRE // ショートの0秒にあたる ss-clip2 のコマ
const AT = {
  cue: 4 * FPS, // 声がかかる
  rec: 8 * FPS, // ほめる
  one: 10 * FPS, // ひとこと
  how: 13.5 * FPS, // 使い方
  cta: 17.5 * FPS, // 誘導
  loop: 21 * FPS, // 最初の絵に戻す
}
const LOOP_LEN = 12 // 最初の絵に戻して止める長さ（0.4秒）
export const SHORT_TOTAL = AT.loop + LOOP_LEN
const COUNT_TO = 4 // 見出しの「4秒」
const CUE_LEN = Math.round(3.9 * FPS) // cueHunch.m4a の長さ
const REC_LEN = Math.round(1.5 * FPS) // recover2.m4a の長さ
// 使い方の場面の小さい録画：ふつうに走っているところ（ss-clip の 4.0〜8.0秒。猫背の値はずっと線の内側）
const CALM0 = 4 * FPS

// 音楽（music3.mp3）：32.09秒から音が厚くなる。そこを「ひとこと」の頭（10.0秒）に合わせる。拍は 0.5秒ごと
const MUSIC0 = Math.round((32.09 - AT.one / FPS) * FPS)

// ショートの画面で、ボタンや題名に隠れない範囲（大事な字と絵はこの中に置く）
const SAFE = { l: 60, r: 900, t: 200, b: 1420 }
// 録画と骨格を下へずらす px。走ると頭が上下に弾み、そのままだと頭の丸が見出しの下のはしに重なるため。
// 上にできるすき間は、上の暗いぼかしで見えない
const DROP = 48
const PUNCH_AT = { x: 700, y: 900 } // 声の瞬間に寄せる中心（走る人の胸のあたり）

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const
const pop = (f: number, at: number, damping = 14, stiffness = 170) => spring({ frame: f - at, fps: FPS, config: { damping, stiffness } })
const fadeUp = (f: number, at: number, dur = 10, dy = 36) => ({
  opacity: interpolate(f, [at, at + dur], [0, 1], clamp),
  transform: `translateY(${interpolate(f, [at, at + dur], [dy, 0], { ...clamp, easing: Easing.out(Easing.cubic) })}px)`,
})
// 録画の上の字に付ける影（明るいところに重なっても読めるように）
const SHADOW = '0 3px 0 rgba(10,12,14,0.55), 0 6px 28px rgba(10,12,14,0.75), 0 0 8px rgba(10,12,14,0.6)'
const tight: CSSProperties = { fontWeight: 900, whiteSpace: 'nowrap', letterSpacing: '-0.02em' }
// 字の高さは変えずに、横だけ詰める（長体）。11字の見出しは 90px のままだと横 920px になり、SAFE の幅（840px）に入らないため
const narrow = (k: number): CSSProperties => ({ transform: `scaleX(${k})`, transformOrigin: 'left center' })

// ---- 骨格の点 ----

type FrameData = { p: number[][] | null; ok: boolean; hunch?: number }
type ShortData = { line: number; cue: number | null; recover: number | null; frames: FrameData[] }
type Pt = { x: number; y: number }
type Pose = Pt[] // MediaPipe の33点（画面の px）
type Loaded = { poses: Pose[]; over: boolean[] }

const STRIDE = 21 // この録画の走りの1回り（左右1歩ずつ）のコマ数。足の動きがいちばん重なるずれ（毎分171歩）
const OUTLIER = 150 // 肩の中心が、前後のコマのどちらからもこれより飛んだコマは外れ（px）
const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const hipOf = (p: Pose) => mid(p[23], p[24])

// 骨格の点を、毎コマ描ける形にする。
//   1) 外れたコマを落とす（骨格の推定が、人ではなくトレッドミルの台をつかんだコマが3つある：ss-clip の 55・111・400 コマ目。
//      鼻が台の位置に出て、上体の角度が 60°前後になる）
//   2) 膝から下の点が1コマだけ飛ぶのをならす（前後のコマとの3つの真ん中の値）。足は速く動いてぶれるので、足首・つま先が前後のコマの間から
//      110px 以上（膝は 60px 以上）外れるコマが、使う範囲（ss-clip の 4〜8秒と 9〜19秒）に23ある。ならすと、足首・つま先の点は平均 12px 動く
//   3) 点が取れていないコマ（630コマのうち65コマ、長いところで7コマ続く）を埋める。
//      走りは同じ動きのくり返しなので、1回り前と後の同じところの動きを写し、抜けの両はしで実際の点に合わせる。
//      脚（膝から下）だけは、点ごとではなく腰の中心で合わせる（抜けのすぐ前後は足の点が乱れやすく、点ごとに合わせるとその乱れを引きずる）。
//      そろっている58か所にわざと7コマの抜けを作って比べると、前後を線でつなぐだけでは脚が平均 58px・上体 26px・腕 46px ずれ、
//      この埋め方では 26px・12px・14px（2コマの抜けでは、どちらも脚 24px・上体 10px ほどで変わらない）
function buildPoses(frames: FrameData[]): Pose[] {
  const n = frames.length
  const raw: (Pose | null)[] = frames.map((fd) => (fd.p ? fd.p.map(([x, y]) => ({ x: x * W, y: y * H })) : null))
  const shoulder = (p: Pose) => mid(p[11], p[12])
  const near = (k: number, step: number) => {
    let q = k + step
    while (q >= 0 && q < n && !raw[q]) q += step
    return q >= 0 && q < n ? q : null
  }
  const kept: (Pose | null)[] = raw.map((p, k) => {
    if (!p) return null
    const a = near(k, -1)
    const b = near(k, 1)
    const da = a === null ? Infinity : far(shoulder(p), shoulder(raw[a] as Pose))
    const db = b === null ? Infinity : far(shoulder(p), shoulder(raw[b] as Pose))
    return Math.min(da, db) > OUTLIER ? null : p
  })
  const mid3 = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))
  const ok: (Pose | null)[] = kept.map((p, k) => {
    const a = kept[k - 1]
    const b = kept[k + 1]
    if (!p || !a || !b) return p
    return p.map((q, i) => (i >= 25 ? { x: mid3(a[i].x, q.x, b[i].x), y: mid3(a[i].y, q.y, b[i].y) } : q))
  })
  const have = (k: number) => k >= 0 && k < n && ok[k] !== null
  const out = ok.slice()
  let k = 0
  while (k < n) {
    if (ok[k]) {
      k++
      continue
    }
    let end = k
    while (end + 1 < n && !ok[end + 1]) end++
    const a = k - 1
    const b = end + 1
    for (let q = k; q <= end; q++) {
      if (!have(a) || !have(b)) {
        out[q] = ok[have(a) ? a : b]
        continue
      }
      const A = ok[a] as Pose
      const B = ok[b] as Pose
      const u = (q - a) / (b - a)
      // 1回り前・後のコマが、抜けの両はしも含めてそろっているものだけ使う
      const shifts = [-STRIDE, STRIDE].filter((s) => have(q + s) && have(a + s) && have(b + s))
      out[q] = A.map((pa, i) => {
        if (shifts.length === 0) return { x: pa.x + (B[i].x - pa.x) * u, y: pa.y + (B[i].y - pa.y) * u }
        let x = 0
        let y = 0
        for (const s of shifts) {
          const S = ok[q + s] as Pose
          const SA = ok[a + s] as Pose
          const SB = ok[b + s] as Pose
          // 両はしでの、実際の点と写す元とのずれ（膝から下は腰の中心のずれ）
          const leg = i >= 25
          const ea = leg ? { x: hipOf(A).x - hipOf(SA).x, y: hipOf(A).y - hipOf(SA).y } : { x: pa.x - SA[i].x, y: pa.y - SA[i].y }
          const eb = leg ? { x: hipOf(B).x - hipOf(SB).x, y: hipOf(B).y - hipOf(SB).y } : { x: B[i].x - SB[i].x, y: B[i].y - SB[i].y }
          x += S[i].x + ea.x + (eb.x - ea.x) * u
          y += S[i].y + ea.y + (eb.y - ea.y) * u
        }
        return { x: x / shifts.length, y: y / shifts.length }
      })
    }
    k = end + 1
  }
  return out as Pose[]
}

// 読み込んだ数字が、この動画の時刻の決め（上の説明）と合っているかを確かめる。合わなければ書き出しを止める
function check(j: ShortData) {
  if (j.frames.length < CLIP0 + AT.one) throw new Error(`ss-data.json のコマ数 ${j.frames.length} が足りない`)
  if (j.cue === null || j.cue * FPS - CLIP0 !== AT.cue) throw new Error(`声の時刻 ${j.cue} が、ショートの ${AT.cue / FPS}秒と合わない`)
  if (j.recover === null || j.recover * FPS - CLIP0 !== AT.rec) throw new Error(`「直った」の時刻 ${j.recover} が、ショートの ${AT.rec / FPS}秒と合わない`)
  const cross = j.frames.findIndex((fd, k) => k >= CLIP0 && (fd.hunch ?? 0) > j.line)
  const sec = (j.cue * FPS - cross) / FPS
  if (cross < 0 || Math.round(sec) !== COUNT_TO) throw new Error(`線を越えてから声まで ${sec.toFixed(2)}秒で、見出しの ${COUNT_TO}秒と合わない`)
}

// ---- 骨格の絵 ----

// 線は、アプリの撮る画面（src/modes/camera/screens/Live.tsx の draw）と同じ結び方。奥の腕は見えないので描かない。
// 上体は腰の中心→肩の中心、首は→手前の耳（アプリが角度を測る点）。頭の丸もアプリと同じ（ui/head.ts）。
// 両脚は同じ色・同じ太さで描く（骨格の推定は真横だと左右の脚を取り違えることがあり、描き分けるとちらつく）
const LIMBS: [number, number][] = [
  [24, 26], [26, 28], [28, 32], // 奥の脚
  [23, 25], [25, 27], [27, 31], // 手前の脚
  [11, 13], [13, 15], // 手前の腕
]
const JOINTS = [26, 28, 25, 27, 13, 15]

function Skeleton({ p, color, pulse = 0, k = 1 }: { p: Pose; color: string; pulse?: number; k?: number }) {
  const hip = mid(p[23], p[24])
  const sh = mid(p[11], p[12])
  const ear = p[7]
  const head = headCircle(ear, p[0])
  const limbs = LIMBS.map(([a, b]) => `M${p[a].x} ${p[a].y}L${p[b].x} ${p[b].y}`).join('')
  const back = `M${hip.x} ${hip.y}L${sh.x} ${sh.y}L${ear.x} ${ear.y}`
  const round = { strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const
  return (
    <g>
      {/* 下に暗いふちを敷いて、肌や床の上でも線が見えるようにする */}
      <path d={limbs + back} stroke={C.bg} strokeOpacity={0.55} strokeWidth={17 * k} {...round} />
      <circle cx={head.x} cy={head.y} r={head.r} stroke={C.bg} strokeOpacity={0.55} strokeWidth={15 * k} fill="none" />
      {/* 色が変わった瞬間に、背中の線を一度ふくらませる */}
      {pulse > 0 && <path d={back} stroke={color} strokeOpacity={0.5 * pulse} strokeWidth={(22 + 46 * (1 - pulse)) * k} {...round} />}
      <path d={limbs} stroke={color} strokeWidth={10 * k} {...round} />
      <circle cx={head.x} cy={head.y} r={head.r} stroke={color} strokeWidth={9 * k} fill="none" />
      <path d={back} stroke={color} strokeWidth={17 * k} {...round} />
      {JOINTS.map((i) => (
        <circle key={i} cx={p[i].x} cy={p[i].y} r={10 * k} fill={C.bg} stroke={color} strokeWidth={5 * k} />
      ))}
      {[hip, sh, ear].map((q, i) => (
        <circle key={i} cx={q.x} cy={q.y} r={13 * k} fill={C.bg} stroke={color} strokeWidth={6 * k} />
      ))}
    </g>
  )
}

// ---- 部品 ----

function Speaker({ color, f, size }: { color: string; f: number; size: number }) {
  // 声が出ている間、音の波を順に光らせる
  const w = (i: number) => 0.35 + 0.65 * Math.max(0, Math.sin(((f - i * 5) / 9) * Math.PI))
  return (
    <div style={{ width: size, height: size, borderRadius: size / 2, background: color, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none" stroke={C.bg} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9v6h4l5 4V5L8 9H4z" fill={C.bg} />
        <path d="M16.5 8.5a5 5 0 0 1 0 7" opacity={w(0)} />
        <path d="M19 6a8.5 8.5 0 0 1 0 12" opacity={w(1)} />
      </svg>
    </div>
  )
}

// アプリの声の吹き出し（下。録画の人の上体にかからない高さ）。小さな札「アプリの声」で、説明の字と分ける
function Bubble({ f, from, to, color, size, children }: { f: number; from: number; to: number; color: string; size: number; children: ReactNode }) {
  if (f < from || f >= to) return null
  const s = pop(f, from, 11, 200)
  const o = interpolate(f, [to - 4, to], [1, 0], clamp)
  return (
    <div style={{ position: 'absolute', left: SAFE.l, bottom: H - SAFE.b + 6, opacity: o, transform: `scale(${0.8 + 0.2 * s})`, transformOrigin: 'left bottom' }}>
      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 26, padding: '40px 36px 30px 30px', borderRadius: 40, background: '#0D1013', border: `6px solid ${color}`, boxShadow: `0 0 70px ${color}55, 0 20px 50px rgba(0,0,0,0.5)` }}>
        <div style={{ position: 'absolute', left: 34, top: -30, padding: '5px 22px 7px', borderRadius: 999, background: color, color: C.bg, fontSize: 34, lineHeight: 1.3, fontWeight: 900 }}>アプリの声</div>
        <Speaker color={color} f={f - from} size={104} />
        <div style={{ ...tight, fontSize: size, lineHeight: 1.3 }}>{children}</div>
      </div>
    </div>
  )
}

function Logo({ size = 66 }: { size?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.32 }}>
      <svg width={size * 1.25} height={size * 1.25} viewBox="0 0 28 28" fill="none" stroke={C.accent} strokeWidth={2.4}>
        <circle cx={14} cy={14} r={12} />
        <circle cx={14} cy={14} r={4.5} />
        <path d="M14 2v4M14 22v4" />
      </svg>
      <div style={{ fontFamily: num, fontWeight: 700, fontSize: size, lineHeight: 1, letterSpacing: size * 0.11, whiteSpace: 'nowrap' }}>RUN FORM COACH</div>
    </div>
  )
}

// 暗い背景に薄い方眼（サムネイルと同じ雰囲気）
function Grid({ children }: { children: ReactNode }) {
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: jp, color: C.text }}>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        <g stroke={C.grid} strokeWidth={2}>
          {Array.from({ length: 11 }, (_, i) => (
            <path key={`h${i}`} d={`M0 ${(i + 1) * 160}H${W}`} />
          ))}
          {Array.from({ length: 6 }, (_, i) => (
            <path key={`v${i}`} d={`M${(i + 1) * 160 - 20} 0V${H}`} />
          ))}
        </g>
      </svg>
      {children}
    </AbsoluteFill>
  )
}

// ---- 1〜3. 録画：数える → 声がかかる → ほめる ----

function Run({ d }: { d: Loaded }) {
  const f = useCurrentFrame()
  const k = Math.min(d.poses.length - 1, CLIP0 + f)
  const warn = d.over[k]
  const col = warn ? C.warn : C.accent
  // 色が変わってからのコマ数（背中の線をふくらませる）
  let since = 0
  while (since < 12 && k - since - 1 >= CLIP0 && d.over[k - since - 1] === warn) since++
  const pulse = since < 12 && k - since - 1 >= CLIP0 ? 1 - since / 12 : 0

  // 数える：1秒ごとに 1 → 2 → 3 → 4（その秒が終わると次へ。4 が終わったところで声）
  const n = Math.min(COUNT_TO, Math.floor(f / FPS) + 1)
  const tick = f - (n - 1) * FPS
  const beat = n === 1 ? 1 : 1 + 0.15 * (1 - pop(tick, 0, 13, 230)) // 数字が替わった瞬間に少し大きく
  const white = n === 1 ? 0 : interpolate(tick, [0, 5], [0.85, 0], clamp) // 同じ瞬間だけ白っぽく
  const countOut = interpolate(f, [AT.cue, AT.cue + 3], [1, 0], clamp)

  const flash = interpolate(f, [AT.cue - 1, AT.cue + 1, AT.cue + 30], [0, 1, 0], clamp)
  // 同じ瞬間に、録画と骨格をほんの少しだけ寄せて戻す
  const punch = 1 + 0.035 * interpolate(f, [AT.cue - 1, AT.cue + 1, AT.cue + 12], [0, 1, 0], { ...clamp, easing: Easing.out(Easing.quad) })
  const good = interpolate(f, [AT.rec - 1, AT.rec + 2, AT.rec + 26], [0, 1, 0], clamp)
  const caught = pop(f, AT.cue, 13, 190) // 少しだけ弾む（いちばん大きいところで 1.07倍）
  const praise = pop(f, AT.rec, 12, 200)
  const cueLines = PHRASES.cueHunch.split('。').filter(Boolean) // 句点ごとに1行

  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: jp, color: C.text }}>
      <OffthreadVideo src={staticFile('private/ss-clip2-bg.mp4')} trimBefore={VIDEO0} muted style={{ position: 'absolute', left: 0, top: DROP, width: W, height: H, transform: `scale(${punch})`, transformOrigin: `${PUNCH_AT.x}px ${PUNCH_AT.y - DROP}px` }} />
      {/* 字を読みやすくする、上と下の暗いぼかし */}
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(10,12,14,1) 0px, rgba(10,12,14,0.94) 80px, rgba(10,12,14,0.8) 320px, rgba(10,12,14,0.3) 460px, rgba(10,12,14,0) 580px, rgba(10,12,14,0) 1260px, rgba(10,12,14,0.7) 1580px, rgba(10,12,14,0.92) 1920px)' }} />
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        <g transform={`translate(${PUNCH_AT.x} ${PUNCH_AT.y}) scale(${punch}) translate(${-PUNCH_AT.x} ${DROP - PUNCH_AT.y})`}>
          <Skeleton p={d.poses[k]} color={col} pulse={pulse} />
        </g>
      </svg>

      {/* 声がかかった瞬間：画面のふちがオレンジに光って消える。ほめる瞬間は、黄緑でうすく */}
      <AbsoluteFill style={{ boxShadow: `inset 0 0 0 ${24 * flash}px ${C.warn}, inset 0 0 ${170 * flash}px ${16 * flash}px rgba(255,138,61,${0.7 * flash})`, background: `rgba(255,138,61,${0.14 * interpolate(f, [AT.cue - 1, AT.cue + 1, AT.cue + 8], [0, 1, 0], clamp)})` }} />
      <AbsoluteFill style={{ boxShadow: `inset 0 0 ${170 * good}px ${14 * good}px rgba(200,240,60,${0.4 * good})` }} />

      {/* 見出し（上） */}
      {f < AT.cue && (
        <div style={{ position: 'absolute', left: SAFE.l, top: SAFE.t - 7, ...tight, lineHeight: 1.1, textShadow: SHADOW }}>
          <div style={{ fontSize: 90, ...narrow(0.9) }}>わざと猫背で走ったら、</div>
          <div style={{ fontSize: 96, color: C.accent }}>AIに何秒でバレる？</div>
        </div>
      )}
      {/* いちばん大きい字。SAFE の幅いっぱい（数字 262px、かな・漢字 130px） */}
      {f >= AT.cue && f < AT.rec && (
        <div style={{ position: 'absolute', left: SAFE.l, top: SAFE.t - 24, ...tight, color: C.warn, textShadow: SHADOW, display: 'flex', alignItems: 'baseline', transform: `scale(${0.6 + 0.4 * caught})`, transformOrigin: 'left center', opacity: interpolate(f, [AT.rec - 4, AT.rec], [1, 0], clamp) }}>
          <span style={{ fontFamily: num, fontWeight: 700, fontSize: 262, lineHeight: 0.8, letterSpacing: 0, marginRight: 10 }}>{COUNT_TO}</span>
          <span style={{ fontSize: 130 }}>秒でバレた。</span>
        </div>
      )}
      {f >= AT.rec && (
        <div style={{ position: 'absolute', left: SAFE.l, top: SAFE.t - 4, transform: `translateY(${(1 - praise) * 30}px)` }}>
          <div style={{ ...tight, fontSize: 90, lineHeight: 1.16, textShadow: SHADOW, ...narrow(0.9) }}>
            直すと、<span style={{ color: C.accent }}>ほめてくれる。</span>
          </div>
        </div>
      )}

      {/* 数える（体の前の空いたところ） */}
      {f < AT.cue + 3 && (
        <div style={{ position: 'absolute', left: SAFE.l + 4, top: 452, opacity: countOut, transform: `scale(${1 + 0.25 * (1 - countOut)})`, transformOrigin: '160px 240px', textShadow: SHADOW }}>
          <div style={{ ...tight, fontSize: 56 }}>猫背のまま</div>
          {/* その1秒の進み。いっぱいになると次の数字へ（4 がいっぱいになったところで声） */}
          <div style={{ position: 'absolute', left: 2, top: 88, width: 300, height: 10, borderRadius: 5, background: 'rgba(242,244,245,0.3)', overflow: 'hidden', boxShadow: '0 2px 10px rgba(10,12,14,0.6)' }}>
            <div style={{ width: `${((tick + 1) / FPS) * 100}%`, height: '100%', background: C.warn }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 4 }}>
            <div style={{ position: 'relative', width: 180, textAlign: 'right', fontFamily: num, fontWeight: 700, fontSize: 400, lineHeight: 0.8, color: C.warn, transform: `scale(${beat})`, transformOrigin: '70% 80%' }}>
              {n}
              <div style={{ position: 'absolute', inset: 0, color: C.text, opacity: white, textShadow: 'none' }}>{n}</div>
            </div>
            <div style={{ ...tight, fontSize: 112, marginLeft: 14 }}>秒</div>
          </div>
        </div>
      )}

      {/* アプリの声（下） */}
      <Bubble f={f} from={AT.cue} to={AT.rec} color={C.warn} size={58}>
        {cueLines.map((t) => (
          <div key={t}>{t}。</div>
        ))}
      </Bubble>
      {/* 場面の終わりまで出したまま（to を場面の外に置いて、消える動きをさせない） */}
      <Bubble f={f} from={AT.rec} to={AT.one + 10} color={C.accent} size={82}>
        {PHRASES.recover2}
      </Bubble>
    </AbsoluteFill>
  )
}

// ---- 4. ひとこと ----

function OneLine() {
  const f = useCurrentFrame()
  const len = AT.how - AT.one
  const out = interpolate(f, [len - 5, len], [1, 0], clamp)
  const a = pop(f, 0, 13, 210)
  const b = pop(f, 15, 13, 210) // 次の拍
  const big: CSSProperties = { ...tight, fontSize: 130, lineHeight: 1.22 } // いちばん大きい字は「4秒でバレた。」。それより大きくしない
  return (
    <Grid>
      <div style={{ position: 'absolute', left: SAFE.l + 4, top: 480, opacity: out, transform: `scale(${interpolate(f, [0, len], [1, 1.035])})`, transformOrigin: '0% 40%' }}>
        <Logo />
        <div style={{ marginTop: 84 }}>
          <div style={{ ...big, color: C.warn, transform: `scale(${1.2 - 0.2 * a})`, transformOrigin: 'left center' }}>崩れた瞬間、</div>
          <div style={{ ...big, color: C.accent, opacity: f >= 15 ? 1 : 0, transform: `scale(${1.2 - 0.2 * b})`, transformOrigin: 'left center' }}>声で直す。</div>
        </div>
        <div style={{ ...tight, fontWeight: 700, fontSize: 41, marginTop: 64, color: C.muted, ...fadeUp(f, 21, 9) }}>
          走っている間ずっと、<span style={{ color: C.text, fontWeight: 900 }}>AIがフォームを見守る</span>
        </div>
      </div>
    </Grid>
  )
}

// ---- 5. 使い方 ----

const TAGS = ['アプリのインストール不要', '映像は保存しません', '無料で試せます']

function HowTo({ d }: { d: Loaded }) {
  const f = useCurrentFrame()
  const len = AT.cta - AT.how
  const out = interpolate(f, [len - 5, len], [1, 0], clamp)
  // 角の丸い枠の中の録画（スマホから見える絵）。枠は横 520px。録画は上と下の空きを切って、人とトレッドミルを大きく見せる。
  // 骨格はずっと線の内側なので黄緑
  const FW = 496 // 枠の中の幅
  const FH = 608 // 枠の中の高さ
  const SC = FW / W // 録画を縮める割合
  const CUT = 330 // 録画の上を切る高さ（もとの大きさで。頭の丸の上のはしは 360 あたり、足は 1551 まで）
  const k = Math.min(CLIP0 - 1, CALM0 + f)
  const rise = pop(f, 4, 15, 150)
  return (
    <Grid>
      <div style={{ opacity: out }}>
        <div style={{ position: 'absolute', left: SAFE.l, top: SAFE.t - 10, ...tight, fontSize: 90, lineHeight: 1.2 }}>
          <div style={{ marginLeft: -24 }}>トレッドミルの横に、</div>
          <div style={{ color: C.accent, ...fadeUp(f, 3, 8, 24) }}>スマホを置くだけ。</div>
        </div>
        <div style={{ position: 'absolute', left: (SAFE.l + SAFE.r - FW) / 2 - 12, top: 424, width: FW + 24, height: FH + 24, boxSizing: 'border-box', borderRadius: 46, background: '#1C2126', border: `3px solid ${C.limb}`, boxShadow: `0 0 100px rgba(200,240,60,${0.16 * rise}), 0 30px 70px rgba(0,0,0,0.6)`, opacity: Math.min(1, rise * 1.5), transform: `translateY(${(1 - rise) * 60}px) rotate(${-3 + 3 * rise}deg)` }}>
          <div style={{ position: 'absolute', left: 9, top: 9, width: FW, height: FH, borderRadius: 34, overflow: 'hidden', background: C.bg }}>
            <OffthreadVideo src={staticFile('private/ss-clip2-bg.mp4')} trimBefore={PRE + CALM0} muted style={{ position: 'absolute', left: 0, top: -CUT * SC, width: FW, height: H * SC }} />
            <svg width={FW} height={H * SC} viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', left: 0, top: -CUT * SC }}>
              <Skeleton p={d.poses[k]} color={C.accent} k={1.4} />
            </svg>
          </div>
        </div>
        <div style={{ position: 'absolute', left: SAFE.l, top: 1078 }}>
          {TAGS.map((t, i) => {
            const s = pop(f, 15 + i * 15, 13, 190) // 1拍（0.5秒）ずつ
            return (
              <div key={t} style={{ display: 'flex', marginBottom: 12, opacity: Math.min(1, s * 1.5), transform: `translateX(${(1 - s) * -60}px)` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 20, padding: '12px 36px 14px 18px', borderRadius: 999, background: '#14181C', border: `3px solid ${C.line}` }}>
                  <div style={{ width: 64, height: 64, borderRadius: 32, background: C.accent, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width={38} height={38} viewBox="0 0 24 24" fill="none" stroke={C.bg} strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </div>
                  <div style={{ ...tight, fontSize: 58, lineHeight: 1.25 }}>{t}</div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Grid>
  )
}

// ---- 6. 誘導 ----

function Cta() {
  const f = useCurrentFrame()
  const a = pop(f, 0, 12, 200)
  const b = pop(f, 10, 14, 180)
  const ring = (f % 30) / 30 // 1拍おきに広がる輪
  const len = AT.loop - AT.cta
  return (
    <Grid>
      <div style={{ position: 'absolute', left: SAFE.l + 2, top: 440, opacity: interpolate(f, [len - 5, len], [1, 0], clamp) }}>
        <div style={{ ...tight, fontSize: 118, lineHeight: 1.2, color: C.accent, transform: `scale(${1.2 - 0.2 * a})`, transformOrigin: 'left center' }}>無料で試せます</div>
        <div style={{ display: 'flex', marginTop: 34, opacity: Math.min(1, b * 1.5), transform: `translateY(${(1 - b) * 30}px)` }}>
          <div style={{ position: 'relative', padding: '18px 40px 22px', borderRadius: 999, border: `4px solid ${C.text}`, ...tight, fontSize: 62, lineHeight: 1.25 }}>
            <div style={{ position: 'absolute', inset: -4, borderRadius: 999, border: `4px solid ${C.text}`, opacity: f > 24 ? 0.5 * (1 - ring) : 0, transform: `scale(${1 + 0.05 * ring}, ${1 + 0.22 * ring})` }} />
            プロフィールのリンクから
          </div>
        </div>
        <div style={{ marginTop: 150, ...fadeUp(f, 22) }}>
          <Logo />
        </div>
        <div style={{ fontFamily: num, fontWeight: 600, fontSize: 54, lineHeight: 1.2, letterSpacing: 1.5, marginTop: 30, color: C.text, ...fadeUp(f, 28) }}>run-form-coach.vercel.app</div>
        <div style={{ fontSize: 32, fontWeight: 700, marginTop: 26, color: C.muted, ...fadeUp(f, 34) }}>※開発中のアプリです</div>
      </div>
    </Grid>
  )
}

// ---- 全体 ----

// ---- 音の大きさ ----
// 目安は、全体で −15 LUFS 前後・山は −1 dBFS 以下。主役はアプリの声で、声の間は音楽をしっかり下げる。
// 声（モノラル）は、左右に分けて混ぜるときに 3 dB 下がる。1.41 で元のファイルと同じ大きさになる。
// 元の声は山がいっぱいまで入っている（cueHunch.m4a の山は +0.9 dBFS、recover2.m4a は −0.2 dBFS）ので、1.41 のままでは山が 0 dBFS に届く。
// そこで、山のあるコマだけ少し下げて、声の山を −2 dBFS までにする（[始めのコマ, 終わりのコマ, 下げる dB]）。
// コマは、声のファイルの頭から数える（毎秒30。ffmpeg でファイルのコマごとの山を測って決めた）。音の大きさの式はファイルの中の時刻で効く。
// 混ぜたあとの声は、置いたコマより 0.09秒（2.6コマ）遅れて鳴る（m4a の頭の余白）ので、書き出した音で山を探すときは、その分ずれて見える。
// 声のファイルを入れ替えたら、測り直す
type Dip = [number, number, number]
const VOICE = 1.41
const CUE_DIPS: Dip[] = [[7, 10, -2.7], [13, 16, -0.9], [45, 47, -2.4], [94, 96, -1.6]]
const REC_DIPS: Dip[] = [[13, 15, -1.9]]
const voiceVolume = (dips: Dip[]) => (f: number) => VOICE * 10 ** (Math.min(0, ...dips.map(([a, b, db]) => db * interpolate(f, [a - 1, a, b, b + 1], [0, 1, 1, 0], clamp))) / 20)
// click.wav と beep.wav は元の音が小さい（山が −19 dB・−22 dB）ので、大きく上げる
const CLICK = 7
const BEEP = 6
// 音楽：数える間・声の間・そのあと（「ひとこと」の頭で戻す）。最後は消える
const MUSIC = { count: 0.8, voice: 0.12, after: 0.72 }
const musicVolume = (f: number) => {
  const level = interpolate(f, [0, 4, AT.cue - 8, AT.cue, AT.rec + REC_LEN + 2, AT.one, SHORT_TOTAL - 40, SHORT_TOTAL], [0, MUSIC.count, MUSIC.count, MUSIC.voice, MUSIC.voice, MUSIC.after, MUSIC.after, 0], clamp)
  // 数える音の瞬間だけ、音楽を引っこめる（カチが音楽の拍に埋もれないように）
  const d = f < AT.cue - FPS / 2 ? ((f + 2) % FPS) - 2 : FPS
  return level * interpolate(d, [-2, 0, 2, 6], [1, 0.45, 0.45, 1], clamp)
}

export function ShortHunch() {
  const [d, setD] = useState<Loaded | null>(null)
  const [handle] = useState(() => delayRender('short-hunch'))
  useEffect(() => {
    fetch(staticFile('private/ss-data.json'))
      .then((r) => r.json())
      .then((j: ShortData) => {
        check(j)
        setD({ poses: buildPoses(j.frames), over: j.frames.map((fd) => (fd.hunch ?? 0) > j.line) })
        continueRender(handle)
      })
      .catch((e) => cancelRender(e))
  }, [handle])
  if (!d) return null
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <Sequence durationInFrames={AT.one}>
        <Run d={d} />
      </Sequence>
      <Sequence from={AT.one} durationInFrames={AT.how - AT.one}>
        <OneLine />
      </Sequence>
      <Sequence from={AT.how} durationInFrames={AT.cta - AT.how}>
        <HowTo d={d} />
      </Sequence>
      <Sequence from={AT.cta} durationInFrames={AT.loop - AT.cta}>
        <Cta />
      </Sequence>
      {/* 最後は、最初のコマと同じ絵に戻して止める（くり返し再生で、つなぎ目が目立たないように） */}
      <Sequence from={AT.loop}>
        <Freeze frame={0}>
          <Run d={d} />
        </Freeze>
      </Sequence>

      {/* 数える音（数字が出るたび）・声がかかる合図・アプリの声 */}
      {Array.from({ length: COUNT_TO }, (_, i) => (
        <Sequence key={i} from={i * FPS} durationInFrames={6}>
          <Audio src={staticFile('app-modes/click.wav')} volume={CLICK} />
        </Sequence>
      ))}
      <Sequence from={AT.cue} durationInFrames={10}>
        <Audio src={staticFile('ss/beep.wav')} volume={BEEP} />
      </Sequence>
      <Sequence from={AT.cue} durationInFrames={CUE_LEN}>
        <Audio src={staticFile('ss/cueHunch.m4a')} volume={voiceVolume(CUE_DIPS)} />
      </Sequence>
      <Sequence from={AT.rec} durationInFrames={REC_LEN}>
        <Audio src={staticFile('ss/recover2.m4a')} volume={voiceVolume(REC_DIPS)} />
      </Sequence>
      <Audio src={staticFile('music3.mp3')} trimBefore={MUSIC0} volume={musicVolume} />
    </AbsoluteFill>
  )
}
