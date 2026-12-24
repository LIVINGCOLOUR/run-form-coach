import { useCallback, useEffect, useState } from 'react'
import type { Session } from './core/types'
import { CAMERA_LOGS, deleteLog, loadLogStamps, loadSessions } from './core/storage'
import { Home } from './screens/Home'
import { LabHome } from './screens/LabHome'
import { IN_LAB } from './core/lab'
import { Live } from './modes/camera/screens/Live'
import { Result } from './screens/Result'
import { Posture } from './modes/camera/screens/Posture'
import { Slow } from './modes/camera/screens/Slow'
import { PhoneLive } from './modes/phone/screens/PhoneLive'
import { PhoneResult } from './modes/phone/screens/PhoneResult'
import { deletePhoneLog, loadPhoneLogStamps, loadPhoneSessions, phoneEffortPayload, phoneLogPayload } from './modes/phone/storage'
import { EFFORT_UPLOAD } from './modes/phone/effort'
import { deleteSensorLog, loadSensorLogStamps, sensorLogPayload } from './modes/sensor/runLog'
import { SensorLive } from './modes/sensor/screens/SensorLive'
import { SensorResult } from './modes/sensor/screens/SensorResult'
import { cameraLogPayload } from './core/exportLog'
import { rebuildOldStrides } from './modes/camera/rebuild'
import { registerUploadSource, startUploads } from './core/upload/uploads'
import type { PhoneKind, PhoneSession, PhoneWhere } from './modes/phone/session'
import type { LocationPermission } from './modes/phone/sensor'
import { importNativeRuns, nativeActive, nativeHost } from './modes/phone/native/bridge'
import { isStoreApp } from './core/appShape'
import { Why } from './why/Why'

export type Screen = { name: 'home' } | { name: 'live'; video?: File } | { name: 'result'; id: string } | { name: 'posture'; id: string } | { name: 'slow'; video: File }
  // スマホ版（腰）。where：外（GPS の速さで判定を止める）かトレッドミル（実機テスト。速さは一定とみなす）。
  // location：外のとき、位置情報を許可されたか。sim は模擬データで試す速さ（倍。模擬データは速さ一定なのでトレッドミル扱い）
  | { name: 'phone'; where: PhoneWhere; location?: LocationPermission; sim?: number; kind?: PhoneKind }
  | { name: 'phoneResult'; id: string }
  // センサーラン（カメラなし・腰にスマホなし。センサーだけで外を走る）。結果は記録の id で開く
  | { name: 'sensorRun' }
  | { name: 'sensorResult'; logId: string }
  // 腰スマホが足の回転と腰の沈みから直す理由（src/why/）。ホームの「なぜ、この2つ？」から開く
  | { name: 'why' }

// 走った記録を Mac へ送るしくみ（テスト期間用。鍵を入れていない端末も、テスト期間の既定の鍵で送る）。
// どの入り口の記録をどう取り出すかと、端末に残っている記録の一覧（開いたときに、まだ送っていないものを入れる）
// remove：端末に残す数（uploads.ts の KEEP_RUNS）を超えて、送れた記録を消すとき
registerUploadSource('phone', (id) => phoneLogPayload(id), loadPhoneLogStamps, deletePhoneLog)
registerUploadSource(EFFORT_UPLOAD, phoneEffortPayload)
registerUploadSource('camera', (id) => cameraLogPayload(id), () => loadLogStamps(), (id) => deleteLog(CAMERA_LOGS, id))
registerUploadSource('sensor', (id) => sensorLogPayload(id), loadSensorLogStamps, deleteSensorLog)

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' })
  const [sessions, setSessions] = useState<Session[]>([])
  const [phoneSessions, setPhoneSessions] = useState<PhoneSession[]>([])

  const reload = useCallback(async () => {
    try {
      const list = await loadSessions()
      setSessions(list)
      // 前の作り方の走り姿は、端末に残っている記録から作り直す（あとから差し替える）
      void rebuildOldStrides(list).then((next) => next && setSessions(next)).catch(() => {})
    } catch {
      setSessions([])
    }
    try {
      setPhoneSessions(await loadPhoneSessions())
    } catch {
      setPhoneSessions([])
    }
  }, [])

  useEffect(() => {
    reload()
    startUploads()
    // iPhone アプリの中：アプリの側に残っている走りの記録を入れる（落ちた走りも）。走っている途中で画面が開き直されたら、走る画面に戻る
    if (nativeHost()) {
      void importNativeRuns()
        .catch(() => {})
        .then(() => reload())
      void nativeActive()
        .then((a) => {
          // センサーラン（mode: 'sensor'）は、センサーランの走る画面に戻る（アプリの側の走りにつなぐ。sensor/native/bridge.ts）
          if (a) setScreen(a.mode === 'sensor' ? { name: 'sensorRun' } : { name: 'phone', where: a.where, kind: a.kind ?? undefined, sim: a.sim ?? undefined })
        })
        .catch(() => {})
    }
  }, [reload])

  const find = (id: string) => sessions.find((s) => s.id === id)
  // ホーム：テスト用のページ（/lab/）ではテスト用のホーム。走っている間・結果の画面は同じものを使う
  const home = () => (IN_LAB ? <LabHome sessions={sessions} phoneSessions={phoneSessions} go={setScreen} reload={() => void reload()} /> : <Home sessions={sessions} phoneSessions={phoneSessions} go={setScreen} />)

  switch (screen.name) {
    case 'home':
      return home()
    case 'live':
      return (
        <Live
          video={screen.video}
          sessions={sessions}
          onDone={async (id) => {
            await reload()
            setScreen(id ? { name: 'result', id } : { name: 'home' })
          }}
        />
      )
    case 'result': {
      const s = find(screen.id)
      return s ? <Result session={s} sessions={sessions} go={setScreen} /> : home()
    }
    case 'phone':
      return (
        <PhoneLive
          sim={screen.sim}
          where={screen.where}
          location={screen.location}
          kind={screen.kind}
          sessions={phoneSessions}
          onDone={async (id) => {
            await reload()
            setScreen(id ? { name: 'phoneResult', id } : { name: 'home' })
          }}
        />
      )
    case 'phoneResult': {
      const s = phoneSessions.find((x) => x.id === screen.id)
      return s ? <PhoneResult session={s} sessions={phoneSessions} onHome={() => setScreen({ name: 'home' })} onSaved={() => void reload()} /> : home()
    }
    case 'sensorRun':
      return <SensorLive onDone={(logId) => setScreen(logId ? { name: 'sensorResult', logId } : { name: 'home' })} />
    case 'sensorResult':
      return <SensorResult logId={screen.logId} onHome={() => setScreen({ name: 'home' })} />
    case 'why':
      return <Why place={isStoreApp() ? 'store' : 'web'} onHome={() => setScreen({ name: 'home' })} />
    case 'slow':
      return <Slow video={screen.video} go={setScreen} />
    case 'posture': {
      const s = find(screen.id)
      return s ? <Posture session={s} go={setScreen} /> : home()
    }
  }
}
