import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { loadProgress, loadSettings } from '../../../core/storage'
import { preloadVoice, speak, stopVoice, voicePending } from '../../../core/voice'
import { PHRASES } from '../../../core/phrases'
import { keepAwake } from '../../../core/wake'
import { queueUpload } from '../../../core/upload/uploads'
import { sensors, type NodeView } from '../ble'
import { heart, type HeartView } from '../heart'
import type { GpsStatus } from '../gps'
import { SensorRunner, type SensorRunPhase } from '../runner'
import { SensorRunLog } from '../runLog'
import { SENSOR_RUN_NAME } from '../name'
import { parseKmh } from '../../camera/belt'
import { CHEST, HEAD_PLACE, HEART, SPEED_FIT } from '../params'
import { loadMount, type MountState } from '../mount'
import { MountBadge } from '../MountPicker'
import { fitSpeedA, saveSpeedFit } from '../speedFit'
import { nativeSensorRun, setNativeBelt, startNativeSensorRun } from '../native/bridge'
import type { SensorHud } from '../native/core'

// センサーラン：カメラなし・腰にスマホなしで、体に付けたセンサーだけで走る（スマホは腰のポーチ。画面は見ない）。
// 知らせは振動だけ（胸の猫背・頭が前に出る・接地が長い・左右差。ずれは短く3回、頭と接地は直ったら短く2回）。声は、立つ・待つの案内、センサーの途切れ（notice.ts）と、終わりの言葉だけ。
// 立った姿勢と走っているかは、センサーで決める（runner.ts）。記録は 60秒ごとに端末へ書き出す（runLog.ts。7時間まで）
// 腰のポーチに入れたこのスマホの向きも記録する（waist.ts。知らせには使わない）。
// 心拍計をつないでいれば、心拍も記録し、今の心拍を小さく出す（heart.ts。知らせには使わない。つなぐのはホームの心拍計の枠）。
// トレッドミルでは、ベルトの速さを入れられる（胸の、その速さで正しい前傾と、足首の速さの式の人ごとの合わせに使う。speedFit.ts）。
//   欄は画面のいちばん上に、走っている間も出しておく：始めて少し（SENSOR_RUN_SAY.pouch 秒）でポーチに入れるので、立つ間だけ出していたら入れそびれた（2026-11-06 の2本。
//   ベルト時速9kmで、足首の見積もりは 7.7 のまま）。胸に使うのは走る前傾を覚える時刻（走って40秒）までに入れた値、速さの合わせは終えるときの値。
//   外で走ることが多いので、カメラ版と違い前回の値は入れておかない（外の走りに前のベルトの速さを使わないため）

// label：時間の横の短い印（立ち方の何番目か）。ほかの段階は、下の文で分かるので出さない
const PHASE_TEXT: Record<SensorRunPhase | 'connecting', { label: string; text: string }> = {
  connecting: { label: '', text: 'つないであるセンサーを引き継いでいます' }, // アプリの中で、走りを始める前（native/core.ts）
  stand: { label: '立ち方 1/2', text: 'いつもの楽な立ち方で、3秒止まってください' },
  ready: { label: '', text: '走り出すと始まります' },
  run: { label: '', text: '見ています。崩れたら、その場所が震えます' },
  stop: { label: '', text: '止まっています。走り出すと続きます' },
}
const HOLD_MS = 1500 // 終えるボタンは長押し（ポケットの中で触れて終わらないように）

const mmss = (sec: number) => {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`
}

// iPhone アプリの中では、アプリの側（native/）で動かす（画面を消しても続く）。Safari・Bluefy では今までどおり、この画面が自分で動かす
export function SensorLive({ onDone }: { onDone: (logId?: string) => void }) {
  return nativeSensorRun() ? <SensorLiveApp onDone={onDone} /> : <SensorLiveWeb onDone={onDone} />
}

function SensorLiveWeb({ onDone }: { onDone: (logId?: string) => void }) {
  const [phase, setPhase] = useState<SensorRunPhase>('stand')
  const [stage, setStage] = useState<'a' | 'b'>('a') // 2つの立ち方のどちらを測っているか
  const [gps, setGps] = useState<GpsStatus | null>(null) // 位置情報の様子（記録に残すだけ。Bluefy で取れるかを画面で確かめる）
  const [runSec, setRunSec] = useState(0)
  const [wake, setWake] = useState(false)
  const [holding, setHolding] = useState(false)
  const finishRef = useRef<() => void>(() => {})
  const [beltText, setBeltText] = useState('')
  const beltRef = useRef<number | undefined>(undefined)
  beltRef.current = parseKmh(beltText)
  const beltInvalid = beltText.trim() !== '' && beltRef.current === undefined
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nodes = useSyncExternalStore(sensors.subscribe, sensors.snapshot)
  const hv = useSyncExternalStore(heart.subscribe, heart.snapshot)
  // 頭と胸を付けた場所（ホームで選んだもの）。2つの立ち方の案内の端に出して、毎回同じ場所に付けてもらう
  const [mount] = useState(loadMount)

  useEffect(() => {
    let finished = false
    const clock = { perfMs: performance.now(), epochMs: Date.now() }
    const rec = new SensorRunLog(clock)
    const runner = new SensorRunner({
      onEvent: rec.event,
      level: loadProgress().level,
      say: (text) => speak(text),
      speaking: voicePending,
      gps: true,
      waist: true,
      heart,
      belt: () => beltRef.current,
      onChange: () => {
        setPhase(runner.phase)
        setStage(runner.stage)
        setGps(runner.gpsStatus)
      },
    })
    setPhase(runner.phase)
    rec.event(clock.perfMs / 1000, 'phase:sensorRun')
    rec.start(runner)
    void preloadVoice(loadSettings().voice)
    const stopAwake = keepAwake(setWake)
    const ui = setInterval(() => setRunSec(runner.runSec), 1000)

    const finish = async () => {
      if (finished) return
      finished = true
      clearInterval(ui)
      speak(PHRASES.end)
      const t = performance.now() / 1000
      const belt = beltRef.current
      rec.event(t, belt === undefined ? 'belt:none' : `belt:kmh ${belt}`)
      // ベルトの速さが分かっていて、足首の1歩が足りれば、速さの式をこの人に合わせて端末に残す（speedFit.ts。カメラ版と同じ）
      const steps = runner.session.contactSteps.map((x) => x.s)
      if (belt !== undefined && steps.length >= SPEED_FIT.minSteps) {
        const fit = fitSpeedA(steps, belt)
        const a = saveSpeedFit(fit)
        if (fit) rec.event(t, `speedFit:A ${fit.speedA} n ${fit.n} spread ${fit.spread} use ${a}`)
      }
      await rec.finish()
      queueUpload('sensor', rec.log.id, rec.log.startedAt)
      onDone(rec.log.id)
    }
    finishRef.current = finish
    return () => {
      clearInterval(ui)
      stopAwake()
      if (!finished) {
        stopVoice()
        void rec.finish()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startHold = () => {
    setHolding(true)
    holdTimer.current = setTimeout(() => finishRef.current(), HOLD_MS)
  }
  const endHold = () => {
    setHolding(false)
    if (holdTimer.current) clearTimeout(holdTimer.current)
  }

  return (
    <SensorLiveView
      phase={phase}
      stage={stage}
      runSec={runSec}
      gps={gps}
      nodes={nodes}
      hv={hv}
      heartFresh={hv.bpm !== null && hv.t !== null && performance.now() / 1000 - hv.t <= HEART.stale}
      mount={mount}
      beltText={beltText}
      setBeltText={setBeltText}
      beltInvalid={beltInvalid}
      holding={holding}
      startHold={startHold}
      endHold={endHold}
      screenChip={<Chip ok={wake} label={wake ? '画面は消えません' : '画面が消えるかも'} />}
      screenNote={
        <>
          画面を消さないでください（消えると、センサーの値の受け取りや振動が止まるおそれがあります）。
          {wake ? '画面の明るさを下げておくと、電池が長くもちます。' : '設定の「画面表示と明るさ」→「自動ロック」を「なし」にし、明るさを下げてください。'}
        </>
      }
      waistNote="腰のポーチに入れると、このスマホの向きも記録します（画面が消えている間は途切れます）。ポケットに入れるときは、画面を体の側に向けてください。"
    />
  )
}

// iPhone アプリの中：測る・震わせる・声・記録はアプリの側（SensorEngine.swift と native/core.ts）。ここは始める・終える・ベルトの速さと、届いた値を出すだけ
function SensorLiveApp({ onDone }: { onDone: (logId?: string) => void }) {
  const [hud, setHud] = useState<SensorHud | null>(null)
  const [holding, setHolding] = useState(false)
  const finishRef = useRef<() => void>(() => {})
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [beltText, setBeltText] = useState('')
  const belt = parseKmh(beltText)
  const beltInvalid = beltText.trim() !== '' && belt === undefined
  const [mount] = useState(loadMount)
  const webNodes = useSyncExternalStore(sensors.subscribe, sensors.snapshot)

  useEffect(() => {
    return startNativeSensorRun({ level: loadProgress().level, voice: loadSettings().voice, onHud: setHud, finishRef, onDone })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // ベルトの速さは、変わるたびにアプリの側へ（胸に使うのは走って40秒までの値、速さの合わせは終えるときの値。ウェブと同じ）
  useEffect(() => {
    setNativeBelt(belt)
  }, [belt])

  const startHold = () => {
    setHolding(true)
    holdTimer.current = setTimeout(() => finishRef.current(), HOLD_MS)
  }
  const endHold = () => {
    setHolding(false)
    if (holdTimer.current) clearTimeout(holdTimer.current)
  }
  const hv: HeartView = hud?.heart ?? heart.snapshot()
  return (
    <SensorLiveView
      phase={hud?.phase ?? 'connecting'}
      stage={hud?.stage ?? 'a'}
      runSec={hud?.runSec ?? 0}
      gps={hud?.gps ?? null}
      nodes={hud?.nodes ?? webNodes}
      hv={hv}
      heartFresh={!!hud?.heartFresh}
      mount={mount}
      beltText={beltText}
      setBeltText={setBeltText}
      beltInvalid={beltInvalid}
      holding={holding}
      startHold={startHold}
      endHold={endHold}
      screenChip={<Chip ok label="画面を消しても測ります" />}
      screenNote={<>始めたら画面を消して、スマホを腰のポーチに入れてかまいません。センサーの値の受け取り・振動・声・記録は続きます。</>}
      waistNote="腰のポーチに入れると、このスマホの向きも記録します（画面を消している間も続きます）。ポケットに入れるときは、画面を体の側に向けてください。"
    />
  )
}

// 走っている間の画面（ウェブとアプリで同じ）
function SensorLiveView(p: {
  phase: SensorRunPhase | 'connecting'
  stage: 'a' | 'b'
  runSec: number
  gps: GpsStatus | null
  nodes: readonly NodeView[]
  hv: HeartView
  heartFresh: boolean
  mount: MountState
  beltText: string
  setBeltText: (s: string) => void
  beltInvalid: boolean
  holding: boolean
  startHold: () => void
  endHold: () => void
  screenChip: ReactNode
  screenNote: ReactNode
  waistNote: string
}) {
  const { phase, stage, runSec, gps, nodes, hv, mount, beltText, setBeltText, beltInvalid, holding, startHold, endHold } = p
  const on = nodes.filter((n) => n.status === 'connected')
  const lost = nodes.filter((n) => n.name && n.status === 'lost')
  // 付けているはずなのに、つながっていない場所（自動のつなぎ直しにしくじった・選ばなかった）。切れてつなぎ直している（lost・つないでいます）のとは分けて出す
  const missing = nodes.filter((n) => n.name && (n.status === 'idle' || n.status === 'error'))
  const shown = phase === 'stand' && stage === 'b' ? { label: '立ち方 2/2', text: '胸を開いて、肩を後ろに引いて、顎を軽く引いて、3秒止まってください' } : PHASE_TEXT[phase]

  return (
    <main className="page" style={{ gap: 14 }}>
      <div className="row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 10, height: 10, borderRadius: 5, background: phase === 'run' ? 'var(--accent)' : 'var(--faint)' }} />
          {shown.label && <div style={{ fontSize: 15, fontWeight: 700 }} className="muted">{shown.label}</div>}
        </div>
        <div className="num" style={{ fontSize: 44 }}>{mmss(runSec)}</div>
      </div>
      <div style={{ fontSize: 13 }} className="muted">{SENSOR_RUN_NAME}（走っていた時間）</div>

      <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1.5 }}>{shown.text}</div>
      {phase === 'stand' && <MountBadge mount={mount} head={on.some((n) => n.place === HEAD_PLACE)} chest={on.some((n) => n.place === CHEST)} />}

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, fontWeight: 700 }}>
          <span style={{ flexGrow: 1 }}>トレッドミルのベルトの速さ</span>
          <input
            type="number"
            inputMode="decimal"
            step={0.1}
            min={SPEED_FIT.kmhMin}
            max={SPEED_FIT.kmhMax}
            placeholder="例 9.0"
            aria-label="ベルトの速さ（時速 km）"
            value={beltText}
            onChange={(e) => setBeltText(e.target.value)}
            style={{ width: 110, padding: '8px 10px', borderRadius: 10, border: `1px solid ${beltInvalid ? 'var(--warn)' : 'var(--line)'}`, background: 'rgba(255,255,255,0.06)', color: 'var(--text)', fontSize: 16, fontFamily: 'var(--num)' }}
          />
          <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>km/h</span>
        </label>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: beltInvalid ? 'var(--warn)' : undefined }} className={beltInvalid ? undefined : 'muted'}>
          {beltInvalid
            ? `時速${SPEED_FIT.kmhMin}〜${SPEED_FIT.kmhMax}kmの数字を入れてください（このままだと使いません）`
            : phase === 'stand' || phase === 'ready'
              ? '外を走るときは空欄。入れると、胸の基準と、足首で見積もる速さの合わせに使います。'
              : '終える前に入れれば、足首で見積もる速さの合わせに使います。'}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Chip ok={on.length > 0} label={`センサー ${on.length}個`} />
        {missing.length > 0 && <Chip ok={false} label={`つながっていない：${missing.map((n) => n.place).join('・')}`} />}
        {lost.length > 0 && <Chip ok={false} label={`切れた：${lost.map((n) => n.place).join('・')}（つなぎ直しています）`} />}
        {p.screenChip}
        {/* 心拍計：つないだことがある（名前がある）か、いまつながっているときだけ出す */}
        {(hv.name || hv.status === 'connected') && (
          <Chip
            ok={hv.status === 'connected'}
            label={hv.status === 'connected' ? (p.heartFresh ? `心拍 ${hv.bpm}` : '心拍：待っています') : hv.status === 'lost' ? '心拍計：切れた（つなぎ直しています）' : '心拍計：つながっていません'}
          />
        )}
        <Chip ok={gps === 'on'} label={gps === 'on' ? 'GPS：記録しています' : gps === 'none' ? 'GPS：このブラウザでは使えません' : gps === 'denied' ? 'GPS：許可されていません' : 'GPS：待っています'} />
      </div>
      <div className="muted" style={{ fontSize: 12, lineHeight: 1.7 }}>
        {p.screenNote}
      </div>
      <details>
        <summary className="muted" style={{ fontSize: 12 }}>くわしく</summary>
        <div className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, fontSize: 12, lineHeight: 1.7 }}>
          <div>
            始めると、2つの立ち方を3秒ずつ測ります（案内の声が終わってから）。1つ目はいつもの楽な立ち方、2つ目は胸を開いた立ち方です。
            センサーは付けるたびに角度が変わるので、決まった線ではなく、この2つの違いを今日の猫背の物差しにします（違いが小さいと、もう一度お願いします）。
          </div>
          <div>ベルトの速さは、走り出して40秒までに入れたものを胸の基準に使います。足首で見積もる速さは、入れた走りのあと、次の走りから合います。</div>
          <div>{p.waistNote}</div>
        </div>
      </details>

      <div style={{ flexGrow: 1 }} />

      <button
        className="primary"
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerLeave={endHold}
        onPointerCancel={endHold}
        onContextMenu={(e) => e.preventDefault()}
        style={{ opacity: holding ? 0.6 : 1, userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'none' }}
      >
        {holding ? 'そのまま押し続けると終わります' : '長押しで終える'}
      </button>
    </main>
  )
}

function Chip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 16, background: ok ? 'rgba(200,240,60,0.16)' : 'rgba(255,138,61,0.16)', border: `1px solid ${ok ? 'var(--accent)' : 'var(--warn)'}`, fontSize: 13, fontWeight: 700, color: ok ? 'var(--accent)' : 'var(--warn)' }}>
      {ok ? '✓' : '・'} {label}
    </div>
  )
}
