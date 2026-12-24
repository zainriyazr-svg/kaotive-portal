import type { Context } from 'hono'
import type { AppEnv, Deliverable, FileRow, User } from '../types'
import { clientBundle, listDeliverables, roundOf, type Bundle } from '../data'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, STAGE_LOOK, Thread, TypeTile, VersionBody } from '../ui'
import { previewKind } from '../storage'
import { fmtSize, TYPES } from '../util'

// Clients see three simple states. Internal stages, team dates and names stay on our side.
const ClientPill = (props: { d: Deliverable }) => {
  const { stage } = props.d
  if (stage === 'client_review') return <Chip tone="yellow" icon="eye">Ready for you</Chip>
  if (stage === 'approved') return <Chip {...STAGE_LOOK.approved}>Approved</Chip>
  if (stage === 'delivered') return <Chip {...STAGE_LOOK.delivered}>Files ready</Chip>
  return <Chip {...STAGE_LOOK.in_progress}>In progress</Chip>
}

// ---------- Home ----------
export async function clientHome(env: AppEnv['Bindings'], user: User) {
  const [row, all] = await Promise.all([
    env.DB.prepare("SELECT c.name, COALESCE(o.status,'not_started') AS status FROM clients c LEFT JOIN onboarding o ON o.client_id = c.id WHERE c.id = ?")
      .bind(user.client_id).first<{ name: string; status: string }>(),
    listDeliverables(env, 'p.client_id = ? AND d.cancelled_at IS NULL', [user.client_id]),
  ])
  const ready = all.filter((d) => d.stage === 'client_review')
  const moving = all.filter((d) => d.stage !== 'client_review' && d.stage !== 'delivered')
  const done = all.filter((d) => d.stage === 'delivered').sort((a, b) => (b.delivered_at ?? 0) - (a.delivered_at ?? 0))
  const thumbs = new Map<string, { id: string; mime: string }>()
  if (ready.length) {
    const { results } = await env.DB.prepare(
      `SELECT f.id, f.mime, f.deliverable_id FROM files f
       JOIN deliverables d ON d.current_version_id = f.version_id JOIN projects p ON p.id = d.project_id
       WHERE p.client_id = ? AND d.stage = 'client_review' AND f.status = 'ready' ORDER BY f.created_at, f.name`,
    ).bind(user.client_id).all<{ id: string; mime: string; deliverable_id: string }>()
    for (const f of results) if (!thumbs.has(f.deliverable_id) && ['image', 'video'].includes(previewKind(f.mime) ?? '')) thumbs.set(f.deliverable_id, f)
  }
  const first = user.name.split(' ')[0]
  return (
    <Layout title="Home" user={user} at="/">
      <main id="main">
        <div class="head">
          <p class="eyebrow">{row?.name}</p>
          <Title>Welcome back, {first}</Title>
          <p class="lead">{ready.length ? `${ready.length === 1 ? 'One thing is' : `${ready.length} things are`} ready for you to look at.` : all.length ? 'Nothing needs you right now. We will email you when something is ready.' : 'This is where your work will show up for you to review and approve.'}</p>
        </div>
        <div class="stack wide">
          {ready.length > 0 && (
            <section>
              <div class="section-head"><h2>Ready for you<span class="tally t-yellow">{ready.length}</span></h2></div>
              <div class="review-grid">
                {ready.map((d) => {
                  const t = thumbs.get(d.id)
                  return (
                    <a class="card review" href={`/d/${d.id}`}>
                      <div class="thumb">
                        {!t ? <TypeTile type={d.type} /> : (previewKind(t.mime) === 'image' ? <img src={`/files/${t.id}`} alt="" /> : <video src={`/files/${t.id}#t=0.1`} preload="metadata" muted playsinline></video>)}
                      </div>
                      <div class="text"><h3>{d.title}</h3><span class="small muted">{TYPES[d.type]} · {d.project_name}</span><span class="btn">Review</span></div>
                    </a>
                  )
                })}
              </div>
            </section>
          )}
          {row?.status !== 'submitted' && (
            <section class="card solid t-blue">
              <h2>{row?.status === 'in_progress' ? 'Finish telling us about you' : 'Tell us about your business'}</h2>
              <p class="soft">A few questions so we can get started. It takes about 10 minutes, and you can save as you go.</p>
              <a class="btn" href="/onboarding">{row?.status === 'in_progress' ? 'Continue' : 'Start'}</a>
            </section>
          )}
          {moving.length > 0 && <Rows title="In progress" rows={moving} />}
          {done.length > 0 && <Rows title="Delivered" rows={done} />}
        </div>
      </main>
    </Layout>
  )
}

const Rows = (props: { title: string; rows: Deliverable[] }) => (
  <section>
    <div class="section-head"><h2>{props.title}</h2></div>
    <ul class="list">
      {props.rows.map((d) => (
        <li>
          <div class="wk simple">
            <div class="lead"><TypeTile type={d.type} /></div>
            <div class="main"><a class="title" href={`/d/${d.id}`}>{d.title}</a><div class="small muted">{TYPES[d.type]} · {d.project_name}</div></div>
            <div class="end"><ClientPill d={d} /></div>
          </div>
        </li>
      ))}
    </ul>
  </section>
)

// ---------- One deliverable, as the client sees it ----------
const SAID: Record<string, string> = {
  approved: 'Approved. Thank you! We will prepare the final files.',
  changes: "Got it. We'll make the changes and send you a new round.",
  comment: 'Comment sent.',
}

/** Shared by logged-in clients and secure links. Pass a bundle already cut down by clientBundle. */
export const ReviewView = (props: {
  d: Deliverable; b: Bundle; at: string | undefined; path: string; href: (f: FileRow) => string
  canDecide: boolean; canComment: boolean; notice: { error?: string; done?: string }; crumb?: boolean
  /** Secure links hold one version only, so they pass in which round it was and whether it has been replaced. */
  linkRound?: number; replaced?: boolean
}) => {
  const { d, b, path } = props
  const v = b.versions.find((y) => String(roundOf(b.versions, y.id)) === props.at) ?? b.versions[0] ?? null
  const latest = !!v && v.id === b.versions[0].id
  const round = (id: string | null) => {
    const n = id ? (props.linkRound ?? roundOf(b.versions, id)) : 0
    return n ? `Round ${n}` : ''
  }
  const released = b.files.filter((f) => f.released_at)
  const deciding = props.canDecide && latest && d.stage === 'client_review' && v.id === d.current_version_id
  return (
    <main id="main" class="narrow">
      <div class="head">
        {props.crumb && <div class="crumbs back"><a href="/">Home</a></div>}
        <Title>{d.title}</Title>
        <div class="row">{!props.replaced && <ClientPill d={d} />}<span class="small muted">{TYPES[d.type]} · {d.project_name}</span></div>
      </div>
      <div class="stack wide">
        {props.notice.error && <div class="error" role="alert">{props.notice.error}</div>}
        {props.notice.done && SAID[props.notice.done] && <div class="notice" role="status">{SAID[props.notice.done]}</div>}

        {props.replaced && <div class="notice info">This round has been replaced. We'll send you a new link when the next one is ready.</div>}

        {released.length > 0 && (
          <section class="card next t-green">
            <h2>Your files</h2>
            <ul class="files">
              {released.map((f) => (
                <li><span class="name">{f.name}<br /><span class="small muted nums">{fmtSize(f.size)}</span></span><a class="btn small" href={`${props.href(f)}?download=1`} aria-label={`Download ${f.name}`}><Icon name="download" size={16} />Download</a></li>
              ))}
            </ul>
          </section>
        )}

        {v ? (
          <section>
            <div class="section-head">
              <h2>{round(v.id)}</h2>
              {b.versions.length > 1 && (
                <nav class="versions" aria-label="Rounds">
                  {b.versions.map((y) => <a href={`${path}?round=${roundOf(b.versions, y.id)}`} aria-current={y.id === v.id ? 'true' : undefined}>{round(y.id)}</a>)}
                </nav>
              )}
            </div>
            {!latest && <p class="notice info" style="margin-bottom:16px">You're looking at an earlier round. <a href={path}>See the latest</a></p>}
            <VersionBody v={v} files={b.files.filter((f) => f.version_id === v.id)} href={props.href} />
          </section>
        ) : released.length === 0 && (
          <div class="empty"><p>We're working on this one. You'll get an email when it's ready for you.</p></div>
        )}

        {v && (props.canComment || b.decisions.length > 0) && (
          <section>
            <div class="section-head"><h2>Feedback</h2></div>
            <div class="stack">
              <Thread comments={b.comments} decisions={b.decisions} label={round} empty="No comments yet." />
              {props.canComment && (
                <form method="post" action={`${path}/comments`} class="fields">
                  <input type="hidden" name="version_id" value={v.id} />
                  <div><label for="body">Add a comment</label><textarea id="body" name="body" required maxlength={5000}></textarea><p class="help">A comment doesn't approve or reject anything.</p></div>
                  <button class="btn ghost" type="submit">Send comment</button>
                </form>
              )}
            </div>
          </section>
        )}

        {deciding && (
          <>
            <div class="decide" role="group" aria-label="Your decision">
              <button class="btn ghost" type="button" data-open="dlg-changes">Request changes</button>
              <button class="btn yes" type="button" data-open="dlg-approve"><Icon name="check" />Approve</button>
            </div>
            <dialog id="dlg-approve" aria-labelledby="ha">
              <form method="post" action={`${path}/decide`}>
                <input type="hidden" name="version_id" value={v.id} /><input type="hidden" name="decision" value="approved" />
                <h2 id="ha">Approve {d.title}?</h2>
                <p class="soft">We'll prepare the final files from {round(v.id).toLowerCase()} exactly as you see it.</p>
                <div><label for="note_a">Anything to add? (optional)</label><textarea id="note_a" name="note" maxlength={5000}></textarea></div>
                <div class="row"><button class="btn ghost" type="button" data-close>Not yet</button><button class="btn yes" type="submit"><Icon name="check" />Approve</button></div>
              </form>
            </dialog>
            <dialog id="dlg-changes" aria-labelledby="hc">
              <form method="post" action={`${path}/decide`}>
                <input type="hidden" name="version_id" value={v.id} /><input type="hidden" name="decision" value="changes" />
                <h2 id="hc">What should we change?</h2>
                <div><label for="note_c">Be as specific as you like</label><textarea id="note_c" name="note" required maxlength={5000} placeholder="Make the price bigger, and use the photo of the terrace"></textarea></div>
                <div class="row"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn" type="submit">Send changes</button></div>
              </form>
            </dialog>
          </>
        )}
      </div>
    </main>
  )
}

export function clientDeliverablePage(c: Context<AppEnv>, d: Deliverable, b: Bundle, notice: { error?: string; done?: string }) {
  return c.html(
    <Layout title={d.title} user={c.get('user')} at="/">
      <ReviewView d={d} b={clientBundle(b)} at={c.req.query('round')} path={`/d/${d.id}`} href={(f) => `/files/${f.id}`} canDecide canComment notice={notice} crumb />
    </Layout>,
  )
}
