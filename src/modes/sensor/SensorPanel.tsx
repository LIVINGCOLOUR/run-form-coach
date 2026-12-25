import { useEffect, useState, useSyncExternalStore } from 'react'
import { sensors, type NodeView } from './ble'
import { batteryPercent } from './battery'
import { ANKLES, BATTERY_LOW, CHEST, HEAD, HEAD_PLACE, HUNCH } from './params'
import { loadMount, markMountAsked, mountLabel, saveMount } from './mount'
import { MountPicker } from './MountPicker'
import { More } from '../../ui/parts'

// 走る前に、自作のセンサーをつなぐ小さな枠（ホームの「はじめる」の下）。つながなくてもカメラ版はいつもどおり使える。
// 胸のセンサーがつながっていれば、走っている間に猫背になったとき胸が、頭のセンサーなら頭が前に出たとき頭が震える（lean.ts）。
// 両足首なら、接地が長い・左右差で足首が震える（contactCoach.ts）
// 「震わす」で試せる場所（走っている間に震える場所）
const TEST_BUZZ = [HUNCH.place, HEAD.place, ANKLES.L, ANKLES.R]

// いつ震えるか（枠の中の「くわしく」）：震える場所と、そのとき
const WHEN: [string, string][] = [
  ['胸', `猫背が${HUNCH.hold}秒続いたとき`],
  ['頭', `頭が前に出たまま${HEAD.hold}秒続いたとき`],
  ['両足首', '接地が長い（腰が落ちている）とき'],
  ['長いほうの足首', '接地の長さが左右でずれたとき'],
]

// defaultOpen：はじめから開いておく（センサーランはセンサーが要るので）。use：選んだ走り方で、つないだセンサーをどう使うか（homeParts.ts の sensorUse）
export function SensorPanel({ defaultOpen = false, use }: { defaultOpen?: boolean; use?: string }) {
  const [open, setOpen] = useState(defaultOpen)
  const nodes = useSyncExternalStore(sensors.subscribe, sensors.snapshot)
  const bulk = useSyncExternalStore(sensors.subscribe, sensors.bulkSnapshot)
  const on = nodes.filter((n) => n.status === 'connected').length
  // 電池が少ない（BATTERY_LOW % 以下）センサー。閉じていても見えるように、ボタンにも出す
  const low = nodes.filter((n) => n.status === 'connected' && n.battery !== null && batteryPercent(n.battery) <= BATTERY_LOW)
  // 頭と胸を付ける場所（mount.ts）。初めて頭か胸がつながったときだけ、選ぶ画面を自動で開く（つないでいる途中は待つ）。次からは「付ける場所」の行から開く
  const [mount, setMount] = useState(loadMount)
  const [picking, setPicking] = useState(false)
  const leanOn = nodes.some((n) => n.status === 'connected' && (n.place === HEAD_PLACE || n.place === CHEST))
  useEffect(() => {
    if (!leanOn || mount.asked || bulk.busy) return
    markMountAsked()
    setMount((m) => ({ ...m, asked: true }))
    setOpen(true)
    setPicking(true)
  }, [leanOn, mount.asked, bulk.busy])

  // 前に選んだことのあるセンサーに、選ぶ画面なしでつなぎにいく（getDevices があるブラウザだけ。なければ何もしない）
  useEffect(() => {
    void sensors.restore()
  }, [])

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="link">
        センサー{on ? `（${on} / ${sensors.slots} つながっています）` : 'をつなぐ'}
        {low.length > 0 && <span style={{ color: 'var(--warn)', fontWeight: 700 }}>・電池が少ない：{low.map((n) => `${n.place} ${batteryPercent(n.battery!)}%`).join('、')}</span>}
      </button>
    )
  }
  return (
    <div className="part" style={{ width: '100%' }}>
      <div className="row">
        <div className="h">センサー</div>
        <button onClick={() => setOpen(false)} className="link">
          閉じる
        </button>
      </div>
      {picking && (
        <MountPicker
          initial={mount}
          onDone={(m) => {
            setMount(saveMount(m))
            setPicking(false)
          }}
        />
      )}
      {!sensors.supported ? (
        <div className="s">
          このブラウザではつなげません。iPhone では、Bluefy というブラウザで開いてください。センサーなしでも、トレッドミルと腰スマホは使えます。
        </div>
      ) : (
        <>
          <div className="s">
            {use}スイッチを入れて「まとめてつなぐ」を押し、出てきた名前を選びます。
          </div>
          {low.length > 0 && (
            <div className="alert">
              電池が {BATTERY_LOW}% 以下のセンサーがあります（{low.map((n) => n.place).join('、')}）。走っている途中で切れるかもしれないので、充電してください。
            </div>
          )}
          {bulk.left > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button disabled={bulk.busy} onClick={() => void sensors.connectAll()} className="btn">
                {bulk.busy ? 'つないでいます…' : bulk.needTap ? '次のセンサーを選ぶ' : 'まとめてつなぐ'}
              </button>
              {bulk.needTap && !bulk.busy && (
                <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                  1回に1個ずつ選びます（あと {bulk.left} 個）
                </div>
              )}
            </div>
          )}
          {nodes.map((n, i) => (
            <Row key={n.place} n={n} onConnect={() => void sensors.connect(i)} onTest={TEST_BUZZ.includes(n.place) ? () => void sensors.buzz(n.place, 1, 300) : undefined} />
          ))}
          {!picking && (
            // 付ける場所：めったに変えないので、小さな行だけ
            <button onClick={() => setPicking(true)} className="link">
              付ける場所：頭 {mountLabel('head', mount.head)}・胸 {mountLabel('chest', mount.chest)}（変える）
            </button>
          )}
          <More hint="いつ震えるか">
            {WHEN.map(([place, when]) => (
              <div key={place} style={{ display: 'flex', gap: 10 }}>
                <span style={{ width: 98, flexShrink: 0, color: 'var(--text)' }}>{place}</span>
                <span>{when}</span>
              </div>
            ))}
            <div>
              頭と足首は、直ると短く2回震えます。センサーがずれたとみたときは、その場所が短く{HUNCH.slipBuzzCount}回震え、結果の画面でも知らせます。つなぐ順番は自由です（どこのセンサーかは自動で見分けます）。
            </div>
            {bulk.diag.length > 0 && (
              // つないだときに起きたこと（Bluefy でどう動くかを確かめるため。走りの記録にも sensor:ble で入る）
              <div style={{ wordBreak: 'break-all' }}>
                {bulk.diag.slice(-3).map((d, k) => (
                  <div key={k}>{d}</div>
                ))}
              </div>
            )}
          </More>
        </>
      )}
    </div>
  )
}

function Row({ n, onConnect, onTest }: { n: NodeView; onConnect: () => void; onTest?: () => void }) {
  const ok = n.status === 'connected'
  const busy = n.status === 'connecting'
  const low = ok && (n.rate < 80 || n.lost > 0)
  const pct = n.battery !== null ? batteryPercent(n.battery) : null
  const empty = ok && pct !== null && pct <= BATTERY_LOW
  // 知らせの文は省かずに折り返す（スマホの幅で、長いエラーが切れて「つなぎ直す」が文の続きに見えたため）。ボタンは文の下の別の行に置く
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, opacity: n.name ? 1 : 0.5, minWidth: 0 }}>
      <div style={{ width: 56, flexShrink: 0, fontSize: 14, fontWeight: 700, lineHeight: 1.5 }}>{n.place}</div>
      <div className="s" style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div>{n.name ?? '使わない'}{n.fw ? `（${n.fw}）` : ''}</div>
        {n.name && <div style={{ color: ok ? 'var(--text)' : n.status === 'error' || n.status === 'lost' ? 'var(--warn)' : undefined, whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{n.message}</div>}
        {ok && (
          <div style={{ color: low ? 'var(--warn)' : undefined }}>
            {n.rate} 件/秒・抜け {n.lost}
            {pct !== null && <span style={{ color: empty ? 'var(--warn)' : undefined, fontWeight: empty ? 700 : undefined }}>・電池 {pct}%{empty ? '（充電してください）' : ''}</span>}
            {!n.canBuzz ? '・振動なし' : ''}
          </div>
        )}
        {((ok && onTest && n.canBuzz) || (n.name && !ok)) && (
          <div style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
            {ok && onTest && n.canBuzz && (
              <button onClick={onTest} className="btn">
                震わす
              </button>
            )}
            {n.name && !ok && (
              <button disabled={busy} onClick={onConnect} className="btn">
                {n.status === 'idle' ? 'つなぐ' : 'つなぎ直す'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
