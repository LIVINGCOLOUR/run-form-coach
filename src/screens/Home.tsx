import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import type { Screen } from '../App'
import type { Category, ItemKey, Session } from '../core/types'
import { goodFor, mainStride, pct0, todayFocus } from '../modes/camera/nextStep'
import { FORM, kmh1 } from '../modes/camera/params'
import { loadProgress, loadSettings, saveSettings, setLevel, type Settings } from '../core/storage'
import { ALL, LEVEL_LABEL, LEVEL_NOTE, type Level, type Progress } from '../core/level'
import { Mannequin } from '../modes/camera/ui/Mannequin'
import { preloadVoice, speak, unlockVoice } from '../core/voice'
import { PHRASES } from '../core/phrases'
import { VOICES, VOICE_ORDER, type VoiceKind } from '../core/voices'
import { startGravity } from '../modes/camera/gravity'
import { fullFrames } from '../modes/camera/fullFrames'
import { correctFrames, demoStride, normalizeStride } from '../modes/camera/ui/figure'
import { ShareBar } from '../ui/ShareBar'
import { AppTitle, Delta } from '../ui/parts'
import type { PhoneSession } from '../modes/phone/session'
import { requestMotionPermission } from '../modes/phone/sensor'
import { startPhone } from '../modes/phone/screens/startPhone'
import { HeightSetting } from '../modes/phone/screens/HeightSetting'
import { CueSetting } from '../modes/phone/screens/CueSetting'
import { WearSetting } from '../modes/phone/screens/WearSetting'
import { nativeHost } from '../modes/phone/native/bridge'
import { appShape } from '../core/appShape'
import { homeParts, MODE_NOTE, sensorUse, type RunMode } from './homeParts'
import { flushUploads } from '../core/upload/uploads'
import { UploadPanel } from '../ui/Upload'
import { ContactLink } from '../ui/Contact'
import { PrivacyLink } from '../ui/Privacy'
import { SensorPanel } from '../modes/sensor/SensorPanel'
import { sensors } from '../modes/sensor/ble'
import { SENSOR_RUN_NAME } from '../modes/sensor/name'
import { requestWakeLock as keepScreenOn } from '../core/wake'

const ITEM_LABEL: Record<ItemKey, string> = { hunch: '背中の丸まり', head: '頭の前への出', trunk: '体幹の前傾', trunkBack: '体幹の起きすぎ', body: '体全体の前傾', bodyBack: '体全体の起きすぎ', hip: '腰の下がり', landing: '着地の位置', pitch: 'ピッチの落ち', bounce: '上下動の増え' }
const unit = (item: ItemKey) => (item === 'hip' ? '%' : '°')
// 小数1桁まで（よい例までの差は1°に満たないことがあり、整数に丸めると「7° → 7°」になるため）
const fmt1 = (x: number) => String(Math.round(x * 10) / 10)
// 着地は、速さで補正したかかとの前（脚の長さに対する割合）を % で
const show = (item: ItemKey, x: number) => (item === 'landing' ? pct0(x) : `${fmt1(x)}${unit(item)}`)

// ふだんのホームは、走り方・はじめる・フォームの見方だけにする（本人の希望。2026-11-05）。
// テストの機能（答えつきの記録・崩しの撮影・動画で試す・スロー動画・腰スマホの練習とテスト・記録の書き出しなど）は、
// テスト用のページ /lab/（LabHome.tsx）に分けた（本人の決め 2026-11-17）

// 走り方（入り口）。ホームのいちばん上で選び、画面の下の「はじめる」1つで始める。選んだものは端末に覚えておく。説明の文は homeParts.ts の MODE_NOTE
const MODE_KEY = 'rfc.runMode'
const MODES: { key: RunMode; label: string }[] = [
  { key: 'waist', label: '腰スマホ' },
  { key: 'treadmill', label: 'トレッドミル' },
  { key: 'sensor', label: SENSOR_RUN_NAME },
]
// 最初に選ばれているのは腰スマホ（本人の決め 2026-11-19：普及はスマホ1台から。並びも左から 腰スマホ・トレッドミル・センサーラン）
const loadMode = (): RunMode => {
  try {
    const v = localStorage.getItem(MODE_KEY)
    return v === 'treadmill' || v === 'sensor' ? v : 'waist'
  } catch {
    return 'waist'
  }
}
const saveMode = (m: RunMode) => {
  try {
    localStorage.setItem(MODE_KEY, m)
  } catch {
    /* 保存できない環境では何もしない */
  }
}

export function Home({ sessions, phoneSessions = [], go }: { sessions: Session[]; phoneSessions?: PhoneSession[]; go: (s: Screen) => void }) {
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [progress, setProgress] = useState<Progress>(loadProgress)
  const native = !!nativeHost()
  // 出す走り方と枠は、アプリの形で決める（homeParts.ts。App Store に出すアプリは腰スマホだけ）
  const parts = homeParts(appShape(), sensors.supported)
  const modes = MODES.filter((m) => parts.modes.includes(m.key))
  const [mode, setMode] = useState<RunMode>(() => {
    const m = loadMode()
    return modes.some((x) => x.key === m) ? m : 'waist'
  })
  const chooseMode = (m: RunMode) => {
    setMode(m)
    saveMode(m)
  }
  const sensorNodes = useSyncExternalStore(sensors.subscribe, sensors.snapshot)
  const sensorsOn = sensorNodes.filter((n) => n.status === 'connected').length
  // ホームを開いたら、送れていない記録を送ってみる
  useEffect(() => {
    void flushUploads()
  }, [])

  const last = sessions[0]
  const prev = sessions[1]
  // 今日の意識：走り出す前に言う1つと同じもの（nextStep.ts の todayFocus）。走り姿の右に、前回の値 → 目指す値で出す
  const focus = useMemo(() => todayFocus(sessions, progress), [sessions, progress])
  const next = focus.next

  // 走り姿：後ろの灰色の人形が正しいフォーム（その走りの速さのよい例の真ん中に、上体と頭を直した形。figure.ts の correctFrames）、
  // 上の白い点線が前回の走り（いちばん多かった姿勢の1周。nextStep.ts の mainStride）。同じ1周から作るので、同じタイミングで動く。
  // 点線を黄緑にしないのは、ほかの画面（あなたの走り姿・なぜ、この2つ？）では黄緑の点線が「正しいフォーム」だから。
  // 過去でいちばん良い走りは出さない（良い姿勢の割合は、その日の自分の基準との比べなので、正しいフォームに近いとは限らない。2026-11-07 本人の決め）。
  // まだ走っていなければ、見本（研究データの脚に、上体 7° を足したもの）だけ
  const run = sessions.find((s) => mainStride(s))
  const { correct, today, good } = useMemo(() => {
    const st = run && mainStride(run)
    if (!run || !st) return { correct: demoStride({ lean: 7, head: 0, drop: 0 }), today: undefined, good: undefined }
    const frames = normalizeStride(st, run.gait?.cadence)
    const good = goodFor(run)
    return { correct: correctFrames(frames, good), today: frames, good }
  }, [run])
  // 腰スマホのときの見本（カメラの走りの値は使わない）
  const demo = useMemo(() => demoStride({ lean: 7, head: 0, drop: 0 }), [])
  const shownToday = mode === 'waist' ? undefined : today
  // 前回の走りが今日なら「今日のフォーム」、前の日なら「前回のフォーム」
  const todayRun = !!run && new Date(run.startedAt).toDateString() === new Date().toDateString()
  const runLabel = todayRun ? '今日のフォーム' : '前回のフォーム'
  // 次の一歩の項目が、前回の走り（白い点線）の項目のときだけ右に出す（前回の走りに比べがなく、もっと前の走りから選んだときは出さない）
  const nextShown = !!today && !!next && run === sessions[0]

  const chooseLevel = (level: Level) => {
    if (level === progress.level) return
    setProgress(setLevel(level))
  }

  const setVoice = async (voice: VoiceKind) => {
    const s = { ...settings, voice }
    setSettings(s)
    saveSettings(s)
    // 選んだ声で、ためしに一言話す
    unlockVoice()
    await preloadVoice(voice)
    speak(PHRASES.sample, voice)
  }

  // 腰スマホ：外で走る（GPS で速さを見る）。トレッドミルで試すのは /lab/ から。
  // 前回の走りは、ふつうの走りだけ（/lab/ の練習・テスト・答えつきの記録は入れない）。判定した時間がない走りは割合を出さない
  const phoneRuns = phoneSessions.filter((s) => !s.kind)
  const lastPhone = phoneRuns[0]
  const prevPhone = phoneRuns[1]
  const judged = (s: PhoneSession) => s.share.good + s.share.mid + s.share.bad > 0
  const phonePct = lastPhone && judged(lastPhone) ? Math.round(lastPhone.share.good * 100) : null
  const phoneDelta = phonePct !== null && prevPhone && judged(prevPhone) ? phonePct - Math.round(prevPhone.share.good * 100) : null

  const goodPct = last ? Math.round(last.share.good * 100) : null
  const delta = last && prev ? Math.round((last.share.good - prev.share.good) * 100) : null
  const sensorBlocked = mode === 'sensor' && sensorsOn === 0

  // 腰スマホの説明の下の1行：足の回転と腰の沈みから直す理由（src/why/）を開く。くわしい話はそちらに置き、ホームには文を足さない（2026-12-24 本人の頼み）
  const why = mode === 'waist' && (
    <button className="why-open" onClick={() => go({ name: 'why' })}>
      なぜ、この2つ？ ›
    </button>
  )

  // 並び（2026-11-19 本人の決め：紹介動画を見て、基本の使い方は分かっている人が使う前提）：
  //   いちばん上で走り方を選び、その下には、選んだ走り方に関わるものだけを出す
  //   （走り姿・今日の意識・前回の良い姿勢はカメラ版のもの。レベルはカメラ版とセンサー〔センサーランと、いっしょにつないだとき〕で使う）。
  //   「はじめる」は画面の下に固定して、スクロールしなくても押せるようにする（iPhone の小さい画面で、下に隠れていた）
  return (
    <main className="page">
      <AppTitle />

      {parts.picker ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="seg" role="group" aria-label="走り方" style={{ gridTemplateColumns: `repeat(${modes.length}, 1fr)` }}>
            {modes.map((m) => (
              <button key={m.key} aria-pressed={mode === m.key} onClick={() => chooseMode(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
          <div className="s">{MODE_NOTE[mode]}</div>
          {why}
        </div>
      ) : (
        // 走り方が1つ（出すアプリ）：名前は出さず、何をするアプリかを、ふつうの大きさの字で言う
        <div style={{ fontSize: 15, lineHeight: 1.7 }}>
          {MODE_NOTE[mode]}
          {why}
        </div>
      )}

      {/* 腰スマホのときも走り姿を出す（見本だけ。前回の走りと今日の意識はカメラ版の値なので出さない） */}
      {(mode === 'treadmill' || mode === 'waist') && (
        <>
          <div className="stage" style={{ height: 236 }}>
            <Mannequin
              frames={mode === 'waist' ? demo : correct}
              ghost={shownToday}
              ghostColor="var(--text)"
              upperColor="#6B7480"
              width={358}
              height={236}
              viewBox="0 0 358 236"
              transform="translate(52,-22) scale(0.56)"
            />
            {shownToday ? (
              <div className="s" style={{ position: 'absolute', left: 0, top: 8, maxWidth: 128 }}>
                <Key line={{ width: 16, height: 8, borderRadius: 4, background: '#6B7480' }}>正しいフォーム</Key>
                <Key line={{ width: 16, borderTop: '2px dashed var(--text)' }}>{runLabel}</Key>
                {good && <div>{good.kmh !== undefined ? `時速${kmh1(good.kmh)}kmのよい例` : '時速12kmのよい例（速さが分からないとき）'}</div>}
              </div>
            ) : (
              <div style={{ position: 'absolute', left: 0, top: 8 }}>
                <div className="h">見本</div>
                <div className="s">研究にもとづく目安</div>
              </div>
            )}
            {mode === 'treadmill' && nextShown && next && (
              <div className="s" style={{ position: 'absolute', right: 0, top: 60, textAlign: 'right' }}>
                <div>{next.kind === 'good' ? `${next.group === 'head' ? '首の角度' : ITEM_LABEL[next.group]}（よい例へ）` : ITEM_LABEL[next.item]}</div>
                <div className="num" style={{ fontSize: 30, color: 'var(--text)' }}>
                  {show(next.item, next.from)} <span style={{ fontSize: 20, color: 'var(--muted)' }}>→</span> {show(next.item, next.to)}
                </div>
                <div>{next.kind === 'line' ? (next.group === 'landing' && !FORM.landing.say ? '試しの線まで' : '声をかける線まで') : 'よい例の範囲まで'}</div>
              </div>
            )}
          </div>

          {mode === 'treadmill' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="s">今日の意識</div>
              <div style={{ fontSize: 22, fontWeight: 900 }}>{focus.title}</div>
              <div className="s">{focus.reason}</div>
            </div>
          )}
        </>
      )}

      {mode !== 'waist' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="h">あなたのレベル</div>
          <div className="seg" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {(['beginner', 'intermediate', 'advanced'] as Level[]).map((lv) => (
              <button key={lv} aria-pressed={progress.level === lv} onClick={() => chooseLevel(lv)}>
                {LEVEL_LABEL[lv]}
              </button>
            ))}
          </div>
          <div className="s">
            {LEVEL_NOTE[progress.level]}
            {mode === 'treadmill' && progress.level !== 'advanced' && (progress.step >= ALL ? '（すべての項目を見ています）' : `（${progress.step + 1}/${ALL}段階目）`)}
          </div>
        </div>
      )}

      {mode === 'treadmill' && last && <LastRun title="前回の良い姿勢" run={last} pct={goodPct} delta={delta} onOpen={() => go({ name: 'result', id: last.id })} />}
      {mode === 'waist' && lastPhone && <LastRun title="前回の良い走り" run={lastPhone} pct={phonePct} delta={phoneDelta} onOpen={() => go({ name: 'phoneResult', id: lastPhone.id })} />}

      {/* 腰スマホの設定：ピッチと腰の沈みの声を、どのくらい崩れたらかけるか、スマホの位置（腰の前か後ろか。記録に残す）と、身長（任意。体格と速さの目安との比べ）。
          どれも初めの値のままで走れるので、ふだんは閉じておく（最初の画面は「はじめる」だけにする。2026-12-21 本人の指摘：説明が多い） */}
      {mode === 'waist' && (
        <details className="settings">
          <summary>
            <span>設定</span>
            <span className="hint">{parts.wear ? '声をかける基準・スマホの位置・身長' : '声をかける基準・身長'}</span>
          </summary>
          <div className="settings-body">
            <CueSetting />
            {parts.wear && <WearSetting />}
            <HeightSetting />
          </div>
        </details>
      )}

      {VOICE_ORDER.length > 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="s">声（押すと試しに話します）</div>
          <div className="seg" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            {VOICE_ORDER.map((v) => (
              <button key={v} aria-pressed={settings.voice === v} onClick={() => setVoice(v)}>
                {VOICES[v].label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ flexGrow: 1 }} />

      {/* 「はじめる」は画面の下に固定（スクロールしても見える）。下のセンサーの枠などは、その下に続く */}
      <div
        style={{
          position: 'sticky',
          bottom: 0,
          zIndex: 5,
          margin: '0 -16px',
          padding: '16px 16px max(12px, env(safe-area-inset-bottom))',
          background: 'linear-gradient(to bottom, rgba(10,12,14,0), var(--bg) 16px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: 'center',
        }}
      >
        <button
          className="primary"
          disabled={sensorBlocked}
          style={sensorBlocked ? { opacity: 0.4 } : undefined}
          onClick={() => {
            unlockVoice()
            if (mode === 'waist') return void startPhone(go, 'outdoor')
            if (mode === 'sensor') {
              // 腰のポーチに入れたこのスマホの向きも記録する（sensor/waist.ts）。iPhone は押した流れの中でしか、動きのセンサーの許可が出ない
              // アプリの中では、動き・位置はアプリの側が受け取り、画面は消えてよい（sensor/native/）ので、ここでは求めない
              if (!native) {
                void requestMotionPermission()
                void keepScreenOn()
              }
              return go({ name: 'sensorRun' })
            }
            startGravity()
            go({ name: 'live' })
          }}
        >
          はじめる
        </button>
        {sensorBlocked && <div style={{ fontSize: 13, color: 'var(--warn)' }}>{SENSOR_RUN_NAME}は、センサーを1つ以上つないでから始めます</div>}
        {mode === 'treadmill' && fullFrames() && (
          <div className="s">全コマ記録（検証用）：走っている間も間引かず、毎コマ骨格を取って残します</div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
        {parts.sensors && <SensorPanel key={mode === 'sensor' ? 'open' : 'closed'} defaultOpen={sensorBlocked} use={sensorUse(mode, native)} />}
        <div className="s">
          {parts.theoryLink && (
            <>
              <a href="/theory/">フォームの見方</a>
              {' · '}
            </>
          )}
          {/* テスト用のページ：ウェブでは URL で開く（ホームには出さない）。アプリには URL の欄がないので、開発用に作ったアプリ（build.sh）だけここに出す。
              App Store に出すアプリには出さない（テストの機能をふつうのアプリに出さない決まり。WebHost.swift の RFCShowLab。homeParts.ts） */}
          {parts.labLink && (
            <>
              <a href="/lab/">テスト用のページ</a>
              {' · '}
            </>
          )}
          <PrivacyLink />
        </div>
        <UploadPanel />
        <ContactLink />
      </div>
    </main>
  )
}

// 絵の線の見分け方の1行
function Key({ line, children }: { line: CSSProperties; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 'none', ...line }} />
      {children}
    </div>
  )
}

// 前回の走り（カメラ版・腰スマホで同じ形）。押すと、その走りの結果
function LastRun({ title, run, pct, delta, onOpen }: { title: string; run: { startedAt: number; durationSec: number; share: Record<Category, number> }; pct: number | null; delta: number | null; onOpen: () => void }) {
  return (
    <button className="card" onClick={onOpen} style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row">
        <span className="h">{title}</span>
        <span className="s">
          {fmtDate(run.startedAt)}・{Math.round(run.durationSec / 60)}分　›
        </span>
      </div>
      {pct !== null ? (
        <>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
            <div className="num" style={{ fontSize: 72, lineHeight: 0.85 }}>
              {pct}
              <span style={{ fontSize: 36 }}>%</span>
            </div>
            <Delta value={delta} unit={(x) => `${x}%`} />
          </div>
          <ShareBar share={run.share} />
        </>
      ) : (
        <div className="s">判定した時間がありませんでした（走り始めの基準は3分で作ります）</div>
      )}
    </button>
  )
}

export function fmtDate(ms: number) {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}
