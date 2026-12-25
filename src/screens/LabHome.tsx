import { useEffect, useRef, useState } from 'react'
import type { Screen } from '../App'
import type { Session } from '../core/types'
import { exportLog } from '../core/exportLog'
import { unlockVoice } from '../core/voice'
import { flushUploads } from '../core/upload/uploads'
import { UploadKeyButton, UploadPanel } from '../ui/Upload'
import { HistoryImport } from '../ui/HistoryImport'
import type { PhoneSession, PhoneWhere } from '../modes/phone/session'
import { nextPractice } from '../modes/phone/practice'
import { prevFormTest } from '../modes/phone/formtest'
import { FORM_TEST, PRACTICE } from '../modes/phone/params'
import { drillPlan, LAB_HEAD_TIME, LAB_TIME, labSteps, type DrillOptions, type DrillVersion, type LabOrder } from '../modes/phone/drill'
import { exportPhoneLog, loadPhoneWhere, savePhoneWhere } from '../modes/phone/storage'
import { startPhone } from '../modes/phone/screens/startPhone'
import { WearSetting } from '../modes/phone/screens/WearSetting'
import { nativeHost } from '../modes/phone/native/bridge'
import { SensorPanel } from '../modes/sensor/SensorPanel'
import { AppTitle, More } from '../ui/parts'
import { fmtDate } from './Home'

// テスト用のページ（/lab/）のホーム。アプリはまだ公開できる段階ではないので、テストの機能はふつうのアプリ（/）から外して、ここに置く
// （本人の決め 2026-11-17）。画面（走っている間・結果）と記録・Mac へ送るしくみは、ふつうのアプリと同じものを使う（App.tsx）。
//   いちばん上：答えつきの記録（腰のスマホ1台。外でもトレッドミルでも。drill.ts の labPlan）。アプリが声で区間を順に指示し、
//     終わったら指示なしの走り（自由走。free.ts）に切り替えて、腰のスマホの値だけで試しの声を出す。本人が長押しで終える。
//     並びは2つ：腰（腰落ち中心）と頭（胸なしで頭のセンサーだけで猫背・頭の前出しが見えるかを決める外の走り。sim/plan-no-chest.md の 8.8）。
//     そのすぐ下に、センサーをつなぐ枠（つながっている分だけ記録する。震わせない・立ち方の案内もしない）
//   崩しの撮影（トレッドミル。横の iPhone で全身を録画。drill.ts）、腰スマホの開発中の機能（ピッチを上げる練習・フォームのテスト）、
//   カメラ版の確かめ（動画で試す・スロー動画・記録の書き出し）、開発用（模擬データ・送る鍵）

const WHERE_LABEL: Record<PhoneWhere, string> = { outdoor: '外', treadmill: 'トレッドミル' }
const WHERE_NOTE: Record<PhoneWhere, string> = {
  outdoor: '平らで見通しのよい、人や車の少ない道で',
  treadmill: 'GPS は使わず、速さは一定とみなします',
}

// 説明の言葉。先に見せるのは、選ぶのに要る短い一言と、危ないことだけ。順番・走り方・付け方は「くわしく」にたたむ（2026-12-25 本人の頼み：「画面上での説明とかも見やすくして」）
const TEXT = {
  lab: '声の指示どおりに、わざと崩した走りを順に走ります。',
  form: (sec: number, back: number) => `崩しは${sec}秒ずつ、はっきり大きく。あいだの${back}秒は、走ったままふつうに戻します。この間はピッチの声とメトロノームは鳴りません。`,
  hipFree: (min: number) =>
    `約${min}分で区間が終わります。そのあとは指示なしで、いつもどおり走ります。崩れたら、腰のスマホの値だけで声で言います（試し。線は、この走りの崩しの区間から作ります）。`,
  end: '終えるときは「長押しで終える」。記録は、ふつうのアプリと同じく、走り終わると Mac へ送ります。',
  headFirst: '先に、下の「センサーをつなぐ」でまとめてつなぎます。',
  headWhy: '胸のセンサーなしで、頭のセンサーだけで猫背・頭の前出しが見えるかを決める走りです（外で、1本30分以上を2本）。',
  headFree: (min: number) => `約${min}分のあと、指示なしで30分を越えるまで走ります。`,
  headPlaces: 'センサーの場所：額＝1番、胸＝2番、帽子の後ろ（2本目はえりの後ろ）＝4番（左手首の枠）、足首 左＝6番・右＝3番。',
  headDanger: '頭も落とす猫背は前が見えにくくなります。前が見通せるところでだけ。危ないときはやらずに、ふつうに走ってください（飛ばした区間は、あとで教えてください）。',
  mount: '付け直すたびに止まって、付け方を変えて走ります。',
  mountWhen: { with: '答えつきの区間のあと、指示なしの走りの代わりに走ります。', only: '最初のふつう4分のあとに走ります。' },
  mountOrder: '順番：いつもどおり付け直す・上へ 3cm・横向き・ゆるめる・腰の後ろ・しっかり戻す。',
  mountHow:
    '付け直すたびに止まり（トレッドミルはベルトの横の台に立つ。ベルトは止めても、動かしたままでもよい）、10秒じっと立ち、ポーチを 2cm 引き下げて放すのを3回。手すりを持ってベルトに戻り、ふつう90秒と腰を落とす30秒。最後まで進むと自動で終わります。',
  wear: 'スマホは、上の端を体の左に向けて付けます。',
  wearHow: (native: boolean) => `腰のベルトかウエストポーチに、しっかり付けます。${native ? '画面は消してかまいません（アプリが測り続けます）。' : '画面はつけたままにします。'}`,
  gps: '外では、GPS で速さも記録します（位置情報の許可を求めます）。',
  sensors: 'センサー（頭・胸・手首・足首）は、下の「センサーをつなぐ」でつないだ分だけ記録します（答え合わせの材料。震えません。立ち方の案内もしません）。つながなくても走れます。',
  side: '横の iPhone でも撮るとき（トレッドミル。なくてもよい）は、真横から全身が映るように置いて、録画かカメラ版を先に始めます。',
  drill: (upper: boolean) => `横の iPhone で録画しながら、${upper ? '頭を前に・下を向く' : '頭を前に・腕を振らない'}などを、声の指示どおりに走ります。あいだはベルトのふちに立って休みます。`,
  slow: 'iPhone の「スロー」で、真横から1〜1.5m離れて、足元まで入れて数歩撮ります。',
}

const LAB = { version: 'lab', extra: false } as const
// 付け方の区間（drill.ts の MOUNT_STOPS）：なし・答えつきの区間のあとに続ける・付け方だけ
type LabMount = 'none' | 'with' | 'only'
const MOUNT_LABEL: Record<LabMount, string> = { none: 'なし', with: '続ける', only: '付け方だけ' }
// 答えつきの記録の並び（drill.ts の LAB_ORDER・LAB_HEAD_ORDER）
const ORDER_LABEL: Record<LabOrder, string> = { hip: '腰（腰落ちなど）', head: '頭（猫背・頭を前に）' }

export function LabHome({ sessions, phoneSessions = [], go, reload }: { sessions: Session[]; phoneSessions?: PhoneSession[]; go: (s: Screen) => void; reload?: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const slowRef = useRef<HTMLInputElement>(null)
  // 開いたら、送れていない記録を送ってみる
  useEffect(() => {
    void flushUploads()
  }, [])
  const [where, setWhere] = useState<PhoneWhere>(loadPhoneWhere)
  const chooseWhere = (w: PhoneWhere) => {
    setWhere(w)
    savePhoneWhere(w)
  }
  // 崩しの撮影（トレッドミルだけ）：ふつう版か短い版か、上半身だけにするか、最後に付け方の区間も走るか
  const [drill, setDrill] = useState<DrillOptions>({ version: 'full', extra: true, upper: false })
  // 答えつきの記録に、付け方の区間を足すか（端末に覚えない。走るたびに選ぶ）
  const [labMount, setLabMount] = useState<LabMount>('none')
  // 答えつきの記録の並び（端末に覚えない。走るたびに選ぶ）。頭の並びでは付け方の区間は走らない
  const [labOrder, setLabOrder] = useState<LabOrder>('hip')
  const head = labOrder === 'head'
  const labOpt: DrillOptions = head ? { ...LAB, order: 'head' } : labMount === 'none' ? LAB : { ...LAB, mount: labMount }
  const minOf = (o: DrillOptions) => Math.round(drillPlan(o).total / 60)
  const practice = nextPractice(phoneSessions, Date.now())
  const lastTest = prevFormTest(phoneSessions, Date.now())
  const testDays = lastTest ? Math.floor((Date.now() - lastTest.startedAt) / (24 * 3600 * 1000)) : null
  const testDue = testDays !== null && testDays >= FORM_TEST.everyDays
  const lastPhone = phoneSessions[0]
  const lastCamera = sessions[0]
  // 答えつきの記録の並び（画面に出す短い形。同じ崩しが続く2回目は「もう一度」でまとめる）
  const steps = labSteps().filter((s) => s.key !== 'normal1' && s.key !== 'normal2')
  const again = steps.findIndex((s, i) => steps.slice(0, i).some((x) => x.key === s.key))
  const names = (xs: typeof steps) => xs.map((s) => s.name).join('・')
  const order = `ふつう${LAB_TIME.base / 60}分 → ${again < 0 ? names(steps) : `${names(steps.slice(0, again))} → もう一度 ${names(steps.slice(again))}`} → ふつう${LAB_TIME.last / 60}分`
  const headSteps = labSteps('head').filter((s) => s.key !== 'normal1' && s.key !== 'normal2')
  const headOrder = `ふつう${LAB_HEAD_TIME.base / 60}分 → ${names(headSteps)} → ふつう${LAB_HEAD_TIME.last / 60}分`

  return (
    <main className="page">
      <div className="row">
        <AppTitle />
        <div className="s">テスト用</div>
      </div>
      <div className="s">
        ふつうに走るときは <a href="/">アプリ</a> へ。
      </div>

      <div className="part" style={{ gap: 14 }}>
        <div>
          <div className="h">答えつきの記録</div>
          <div className="s">{TEXT.lab}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 15 }}>並び</div>
          <div className="seg" role="group" aria-label="並び" style={{ gridTemplateColumns: '1fr 1fr' }}>
            {(['hip', 'head'] as LabOrder[]).map((o) => (
              <button key={o} aria-pressed={labOrder === o} onClick={() => setLabOrder(o)}>
                {ORDER_LABEL[o]}
              </button>
            ))}
          </div>
          {head && (
            <>
              <div className="alert">{TEXT.headDanger}</div>
              <div className="s">{TEXT.headFirst}</div>
            </>
          )}
          <More hint="順番・走り方">
            <div style={{ color: 'var(--text)' }}>{head ? headOrder : order} → 指示なしで走る</div>
            {(head
              ? [TEXT.headWhy, TEXT.form(LAB_HEAD_TIME.sec, LAB_HEAD_TIME.back), TEXT.headFree(minOf(labOpt)), TEXT.headPlaces, TEXT.end]
              : [TEXT.form(LAB_TIME.sec, LAB_TIME.back), TEXT.hipFree(minOf(LAB)), TEXT.end]
            ).map((s) => (
              <div key={s}>{s}</div>
            ))}
          </More>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 15 }}>どこで走る？</div>
          <div className="seg" role="group" aria-label="どこで走る？" style={{ gridTemplateColumns: '1fr 1fr' }}>
            {(['outdoor', 'treadmill'] as PhoneWhere[]).map((w) => (
              <button key={w} aria-pressed={where === w} onClick={() => chooseWhere(w)}>
                {WHERE_LABEL[w]}
              </button>
            ))}
          </div>
          <div className="s">{WHERE_NOTE[where]}</div>
        </div>
        <WearSetting />
        {!head && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 15 }}>付け方の区間</div>
            <div className="seg" role="group" aria-label="付け方の区間" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
              {(['none', 'with', 'only'] as LabMount[]).map((m) => (
                <button key={m} aria-pressed={labMount === m} onClick={() => setLabMount(m)}>
                  {MOUNT_LABEL[m]}
                </button>
              ))}
            </div>
            {labMount !== 'none' && (
              <>
                <div className="s">{TEXT.mount}</div>
                <More hint="付け直し方">
                  <div>{TEXT.mountWhen[labMount]}</div>
                  <div>{TEXT.mountOrder}</div>
                  <div>{TEXT.mountHow}</div>
                </More>
              </>
            )}
          </div>
        )}
        <button className="primary" onClick={() => void startPhone(go, where, { kind: 'drill', drill: labOpt })}>
          はじめる（約{minOf(labOpt)}分{head || labMount === 'none' ? ' ＋ 指示なし' : ''}）
        </button>
        <div>
          <div className="s">{TEXT.wear}</div>
          <More hint="付け方・センサー・横から撮る">
            <div>{TEXT.wearHow(!!nativeHost())}</div>
            {where === 'outdoor' && <div>{TEXT.gps}</div>}
            <div>{TEXT.sensors}</div>
            <div>{TEXT.side}</div>
          </More>
        </div>
      </div>

      <SensorPanel defaultOpen={false} />

      <div className="part">
        <div>
          <div className="h">崩しの撮影（トレッドミル）</div>
          <div className="s">{TEXT.drill(!!drill.upper)}</div>
        </div>
        <div className="seg" role="group" aria-label="崩しの撮影の長さ" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {(['full', 'short'] as DrillVersion[]).map((v) => (
            <button key={v} aria-pressed={drill.version === v} onClick={() => setDrill({ ...drill, version: v })}>
              {v === 'full' ? 'ふつう版' : '短い版'}（約{minOf({ ...drill, version: v })}分）
            </button>
          ))}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={!!drill.upper} onChange={(e) => setDrill({ ...drill, upper: e.target.checked })} style={{ accentColor: 'var(--text)', flex: 'none', width: 18, height: 18 }} />
          上半身だけ（頭・目線・背中・腕。脚に負担のかかる区間は走らない）
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, opacity: drill.upper ? 0.45 : 1 }}>
          <input type="checkbox" checked={drill.extra && !drill.upper} disabled={!!drill.upper} onChange={(e) => setDrill({ ...drill, extra: e.target.checked })} style={{ accentColor: 'var(--text)', flex: 'none', width: 18, height: 18 }} />
          最後に付け方の区間も（ゆるい・手・ポケット）
        </label>
        <Action title="崩しの撮影をはじめる" note={`トレッドミルで。約${minOf(drill)}分`} onClick={() => void startPhone(go, 'treadmill', { kind: 'drill', drill })} />
      </div>

      <div className="part">
        <div>
          <div className="h">腰スマホの開発中の機能</div>
          <div className="s">
            上の「どこで走る？」（いまは{WHERE_LABEL[where]}）で始まります
          </div>
        </div>
        <Action title="ふつうに走る" note="ふつうのアプリの腰スマホと同じです" onClick={() => void startPhone(go, where)} />
        <Action
          title="ピッチを上げる練習"
          note={practice.n === 1 ? `メトロノームに合わせて走ります。2週間で${PRACTICE.runs}回` : `${practice.n} / ${PRACTICE.runs} 回目。メトロノームに合わせて走ります`}
          onClick={() => void startPhone(go, where, { kind: 'practice', plan: practice })}
        />
        <Action
          title="フォームのテスト"
          note={testDays === null ? '声はかけずに5分。月1回' : testDue ? `前のテストから${testDays}日。そろそろ` : `前のテストから${testDays}日`}
          due={testDue}
          onClick={() => void startPhone(go, where, { kind: 'test' })}
        />
        {lastPhone && (
          <button onClick={() => go({ name: 'phoneResult', id: lastPhone.id })} className="link" style={{ paddingTop: 4 }}>
            腰スマホの前回の結果を見る（{fmtDate(lastPhone.startedAt)}）
          </button>
        )}
      </div>

      <div className="part">
        <div className="h">カメラ版の確かめ</div>
        <Action title="動画で試す" note="撮った動画を、走っている最中と同じしくみに通します" onClick={() => fileRef.current?.click()} />
        <Action title="スロー動画で詳しく見る" note="接地時間・着地のすね・上下動を測ります" onClick={() => slowRef.current?.click()} />
        <More hint="スロー動画の撮り方">{TEXT.slow}</More>
        {lastCamera && (
          <button onClick={() => go({ name: 'result', id: lastCamera.id })} className="link" style={{ paddingTop: 4 }}>
            カメラ版の前回の結果を見る（{fmtDate(lastCamera.startedAt)}）
          </button>
        )}
      </div>

      <UploadPanel />

      <details className="more">
        <summary>
          <span>開発用</span>
        </summary>
        <div className="more-body" style={{ alignItems: 'flex-start' }}>
          {/* iPhone アプリの中は Safari と入れ物が別なので、それまでの結果が出ない。Mac に届いている記録から作ったファイルで入れる（core/history.ts）。取り込んだ記録は送らない */}
          <HistoryImport onDone={reload} />
          <button onClick={() => exportPhoneLog().then((ok) => ok || alert('まだ腰スマホの記録がありません'))} className="link">
            腰スマホの直近の記録を書き出す
          </button>
          <button onClick={() => exportLog().then((ok) => ok || alert('まだカメラ版の記録がありません'))} className="link">
            カメラ版の直近の記録を書き出す
          </button>
          <button
            onClick={() => {
              unlockVoice()
              go({ name: 'phone', where: 'treadmill', sim: 10 })
            }}
            className="link"
          >
            模擬データで試す（センサーの代わりに作った値を流す）
          </button>
          <button
            onClick={() => {
              unlockVoice()
              go({ name: 'phone', where: 'treadmill', sim: 20, kind: { kind: 'drill', drill: head ? { ...LAB, order: 'head' } : LAB } })
            }}
            className="link"
          >
            模擬データで答えつきの記録を試す（上で選んだ並びを20倍の速さで）
          </button>
          <button
            onClick={() => {
              unlockVoice()
              go({ name: 'phone', where: 'treadmill', sim: 20, kind: { kind: 'drill', drill: { ...drill, version: 'short' } } })
            }}
            className="link"
          >
            模擬データで崩しの撮影を試す（上の選び方の短い版を20倍の速さで）
          </button>
          <UploadKeyButton />
          <a href="/theory/" className="link">
            フォームの見方
          </a>
        </div>
      </details>

      <input
        ref={slowRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) go({ name: 'slow', video: f })
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            unlockVoice()
            go({ name: 'live', video: f })
          }
        }}
      />
    </main>
  )
}

function Action({ title, note, due, onClick }: { title: string; note: string; due?: boolean; onClick: () => void }) {
  return (
    <button className="phone-action" onClick={onClick}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 15, fontWeight: 700 }}>{title}</span>
        <span className="s" style={{ color: due ? 'var(--text)' : undefined }}>
          {note}
        </span>
      </span>
      <span aria-hidden="true" className="muted" style={{ fontSize: 20 }}>
        ›
      </span>
    </button>
  )
}
