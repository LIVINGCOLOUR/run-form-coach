import { Fragment, useLayoutEffect, type ReactNode } from 'react'
import { DATA, END, GLOSS, ITEMS, LEAD, MODEL_GLOSS, MODEL_STEPS, MODEL_USE, STAGES, STAGES_BETWEEN, STAGES_NOTE, STAGES_TITLE, STUDIES, STUDY_COUNT, THEORY_LINK, TITLE, type Fact, type Item, type Place, type Stage } from './content'
import { Footprints, SunkRunner } from './figures'
import './why.css'

// 「なぜ、この2つ？」のページ。中身は content.ts。先に見せるのは、2つの理由（絵・研究1つ・アプリでの見方）と段階だけ。
// ほかの研究・作り方・データは、紹介サイト（/why/）でもアプリの中でも、同じ形でたたむ（2026-12-25 本人の頼み：「折り畳んだりして見やすくして」）
// onHome：アプリの中で、ホームに戻る
export function Why({ place, onHome }: { place: Place; onHome?: () => void }) {
  useTopInApp(!!onHome)
  return (
    <main className="page why">
      <Back onHome={onHome} />
      <Head />
      {ITEMS.map((x) => (
        <ItemCard key={x.key} item={x} />
      ))}
      <Stages place={place} />
      <Parts />
      <p className="why-end">{END}</p>
      {place !== 'store' && (
        <a className="why-go" href="/theory/">
          {THEORY_LINK} ›
        </a>
      )}
      {onHome && (
        <button className="primary quiet" onClick={onHome}>
          ホームへ
        </button>
      )}
    </main>
  )
}

// アプリの中では、開いたときも、ホームに戻るときも、いちばん上から見せる（紹介サイトでは、ブラウザの動きにまかせる）
function useTopInApp(inApp: boolean) {
  useLayoutEffect(() => {
    if (!inApp) return
    window.scrollTo(0, 0)
    return () => {
      window.scrollTo(0, 0)
    }
  }, [inApp])
}

function Back({ onHome }: { onHome?: () => void }) {
  if (onHome) {
    return (
      <button className="why-back" onClick={onHome}>
        ‹ ホーム
      </button>
    )
  }
  return (
    <a className="why-back" href="/promo/">
      ‹ アプリの紹介
    </a>
  )
}

function Head() {
  return (
    <header>
      <h1>
        {TITLE[0]}
        <br />
        {TITLE[1]}
      </h1>
      <p>{LEAD}</p>
      <p className="why-small">{GLOSS}</p>
    </header>
  )
}

function ItemCard({ item }: { item: Item }) {
  return (
    <section className="why-item">
      <h2>{item.title}</h2>
      {item.key === 'cadence' ? <Footprints /> : <SunkRunner />}
      <Facts list={item.facts.slice(0, 1)} />
      <div className="why-see">
        <b>アプリでは</b>
        <p>{item.see}</p>
      </div>
      <Fold title="くわしく" hint={item.more}>
        <Facts list={item.facts.slice(1)} />
        {item.how && <p className="why-how">{item.how}</p>}
      </Fold>
    </section>
  )
}

function Facts({ list }: { list: Fact[] }) {
  return (
    <ul className="why-facts">
      {list.map((f) => (
        <li key={f.text}>
          {f.text}
          {f.by.map((b) => (
            <div key={b.who}>
              <span>{b.who}</span>
              {b.how && <span>{b.how}</span>}
            </div>
          ))}
        </li>
      ))}
    </ul>
  )
}

function Stages({ place }: { place: Place }) {
  return (
    <section className="why-stages">
      <h2>{STAGES_TITLE}</h2>
      {STAGES.map((s, i) => (
        <Fragment key={s.name}>
          {i > 0 && <p className="why-between">↓　{STAGES_BETWEEN}</p>}
          <StageCard no={i + 1} stage={s} place={place} />
        </Fragment>
      ))}
      <p>{STAGES_NOTE}</p>
    </section>
  )
}

function StageCard({ no, stage, place }: { no: number; stage: Stage; place: Place }) {
  return (
    <div className="why-stage">
      <div className="num">{no}</div>
      <div>
        <h3>
          {stage.name}
          {place === 'store' && <small>{stage.mark}</small>}
        </h3>
        <p className="why-small">{stage.how}</p>
        <p className="why-items">
          {stage.items.map((x, i) => (
            <span key={x}>
              {x}
              {i < stage.items.length - 1 && '・'}
            </span>
          ))}
        </p>
        {place === 'site' && (
          <a className="why-go" href={stage.link.href}>
            {stage.link.text} ›
          </a>
        )}
      </div>
    </div>
  )
}

function Parts() {
  return (
    <div className="why-parts">
      <Fold title="参考にした研究" hint={`${STUDY_COUNT}本`}>
        <Studies />
      </Fold>
      <Fold title="モデルの作り方" hint={`${MODEL_STEPS.length}つの手順`}>
        <Model />
      </Fold>
      <Fold title="精度を上げるために使うデータ">
        <DataList />
      </Fold>
    </div>
  )
}

// たたむ所。ホームの「設定」と同じ行の形にする
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className="settings">
      <summary>
        <span>{title}</span>
        <span className="hint">{hint}</span>
      </summary>
      <div className="settings-body why-part">{children}</div>
    </details>
  )
}

function Studies() {
  return (
    <>
      {STUDIES.map((g) => (
        <div key={g.group}>
          <h3>{g.group}</h3>
          <ul className="why-rows">
            {g.list.map((s) => (
              <li key={s.what}>
                <a href={s.ref.url} title={s.ref.text} target="_blank" rel="noreferrer">
                  {s.what}
                  <span>{s.who} ↗</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  )
}

function Model() {
  return (
    <>
      <p className="why-small">{MODEL_GLOSS}</p>
      <ol className="why-model">
        {MODEL_STEPS.map((s, i) => (
          <li key={s}>
            <span className="num">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <p>{MODEL_USE}</p>
    </>
  )
}

function DataList() {
  return (
    <ul className="why-rows">
      {DATA.map((d) => (
        <li key={d.who}>
          {d.source ? (
            <>
              <div className="why-people">
                <span className="num">{d.source.people}</span>人
              </div>
              <a href={d.source.ref.url} title={d.source.ref.text} target="_blank" rel="noreferrer">
                {d.use}
                <span>{d.who} ↗</span>
              </a>
            </>
          ) : (
            <>
              <b>{d.who}</b>
              <div>{d.use}</div>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
