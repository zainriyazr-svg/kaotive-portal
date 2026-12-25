import type { Context } from 'hono'
import type { AppEnv, Deliverable, FileRow, User } from '../types'
import { clientBundle, listDeliverables, roundOf, type Bundle } from '../data'
import { Layout, Title } from '../layout'
import { Icon, type IconName } from '../icons'
import { Chip, Edge, Media, STAGE_LOOK, Thread, TypeTile, type Tone } from '../ui'
import { markLabels } from '../marks'
import { previewKind } from '../storage'
import { fmtSize, TYPES } from '../util'

// Clients see three simple states. Internal stages, team dates and names stay on our side.
const clientLook = ({ stage, released }: Deliverable): { tone: Tone; icon: IconName; label: string } => {
  if (stage === 'client_review') return { tone: 'yellow', icon: 'eye', label: 'Ready for you' }
  if (stage === 'approved') return { ...STAGE_LOOK.approved, label: 'Approved' }
  if (stage === 'delivered') return { ...STAGE_LOOK.delivered, label: released ? 'Files ready' : 'Delivered' }
  return { ...STAGE_LOOK.in_progress, label: 'In progress' }
}
const ClientPill = (props: { d: Deliverable }) => {
  const { label, ...look } = clientLook(props.d)
  return <Chip {...look}>{label}</Chip>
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
  // The newest picture or video of each piece, from rounds this client has been sent.
  const thumbs = new Map<string, Thumb>()
  if (all.length) {
    const { results } = await env.DB.prepare(
      `SELECT f.id, f.mime, f.deliverable_id FROM files f
       JOIN versions v ON v.id = f.version_id JOIN deliverables d ON d.id = f.deliverable_id JOIN projects p ON p.id = d.project_id
       WHERE p.client_id = ? AND d.cancelled_at IS NULL AND v.published_at IS NOT NULL AND f.status = 'ready' ORDER BY v.number DESC, f.created_at, f.name`,
    ).bind(user.client_id).all<Thumb & { deliverable_id: string }>()
    for (const f of results) if (!thumbs.has(f.deliverable_id) && ['image', 'video'].includes(previewKind(f.mime) ?? '')) thumbs.set(f.deliverable_id, f)
  }
  const first = user.name.split(' ')[0]
  const side = all.length > 0 || row?.status !== 'submitted'
  return (
    <Layout title="Home" user={user} at="/">
      <main id="main">
        <div class="head">
          <p class="eyebrow">{row?.name}</p>
          <Title>Welcome back, {first}</Title>
          <p class="lead">{ready.length ? `${ready.length === 1 ? 'One thing is' : `${ready.length} things are`} ready for you to look at.` : all.length ? 'Nothing needs you right now. We will email you when something is ready.' : 'This is where your work will show up for you to review and approve.'}</p>
        </div>
        <div class={side ? 'split client-home' : ''}>
          <div class="stack wide">
            {ready.length > 0 && (
              <section>
                <h2 class="stage-h t-yellow"><Icon name="eye" size={20} />Ready for you<span class="tally">{ready.length}</span></h2>
                <div class={`review-grid ${ready.length === 1 ? 'one' : ''}`}>
                  {ready.map((d) => {
                    const t = thumbs.get(d.id)
                    return (
                      <a class="card review" href={`/d/${d.id}`}>
                        <div class="thumb">
                          {!t ? <TypeTile type={d.type} /> : (previewKind(t.mime) === 'image' ? <img src={`/files/${t.id}`} alt="" /> : <video src={`/files/${t.id}#t=0.1`} preload="metadata" muted playsinline></video>)}
                        </div>
                        <div class="text"><h3>{d.title}</h3><span class="small muted">{TYPES[d.type]}{d.project_name && ` · ${d.project_name}`}</span><span class="btn">Review</span></div>
                      </a>
                    )
                  })}
                </div>
              </section>
            )}
            {moving.length > 0 && <Rows title="In progress" tone="blue" icon="progress" rows={moving} thumbs={thumbs} />}
            {done.length > 0 && <Rows title="Delivered" tone="green" icon="delivered" rows={done} thumbs={thumbs} />}
          </div>
          {side && (
            <aside class="stack">
              {row?.status !== 'submitted' && (
                <section class="card next t-blue">
                  <p class="eyebrow"><Icon name="about" size={16} />About you</p>
                  <h3>{row?.status === 'in_progress' ? 'Finish telling us about you' : 'Tell us about your business'}</h3>
                  <p class="soft">A few questions so we can get started. It takes about 10 minutes, and you can save as you go.</p>
                  <a class="btn block" href="/onboarding">{row?.status === 'in_progress' ? 'Continue' : 'Start'}</a>
                </section>
              )}
              {all.length > 0 && (
                <section class="card at-a-glance">
                  <h3>At a glance</h3>
                  <dl class="glance">
                    <div class="t-yellow"><dt><Icon name="eye" />Ready for you</dt><dd class="nums">{ready.length}</dd></div>
                    <div class="t-blue"><dt><Icon name="progress" />In progress</dt><dd class="nums">{moving.length}</dd></div>
                    <div class="t-green"><dt><Icon name="delivered" />Delivered</dt><dd class="nums">{done.length}</dd></div>
                  </dl>
                </section>
              )}
            </aside>
          )}
        </div>
      </main>
    </Layout>
  )
}

type Thumb = { id: string; mime: string }
const Rows = (props: { title: string; tone: Tone; icon: IconName; rows: Deliverable[]; thumbs: Map<string, Thumb> }) => (
  <section>
    <h2 class={`stage-h t-${props.tone}`}><Icon name={props.icon} size={20} />{props.title}<span class="tally">{props.rows.length}</span></h2>
    <ul class="list">
      {props.rows.map((d) => (
        <li>
          <Edge tone={clientLook(d).tone} />
          <div class="wk simple">
            <div class="lead">{previewKind(props.thumbs.get(d.id)?.mime ?? '') === 'image' ? <span class="tile art"><img src={`/files/${props.thumbs.get(d.id)!.id}`} alt="" loading="lazy" /></span> : <TypeTile type={d.type} />}</div>
            <div class="main"><a class="title" href={`/d/${d.id}`}>{d.title}</a><div class="small muted">{TYPES[d.type]}{d.project_name && ` · ${d.project_name}`}</div></div>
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
  const labels = markLabels(b.comments)
  const said = !!v && b.comments.some((m) => m.version_id === v.id && m.by_client)
  const released = b.files.filter((f) => f.released_at)
  const shown = b.files.filter((f) => v && f.version_id === v.id)
  const deciding = props.canDecide && latest && d.stage === 'client_review' && v.id === d.current_version_id
  return (
    <main id="main" class={deciding ? 'deciding' : ''}>
      <div class="head">
        {props.crumb && <div class="crumbs back"><a href="/">Home</a></div>}
        <Title>{d.title}</Title>
        <div class="row">{!props.replaced && <ClientPill d={d} />}<span class="small muted">{TYPES[d.type]}{d.project_name && ` · ${d.project_name}`}</span></div>
      </div>
      {(props.notice.error || (props.notice.done && SAID[props.notice.done]) || props.replaced || (v && !latest)) && (
        <div class="stack" style="margin-bottom:24px">
          {props.notice.error && <div class="error" role="alert">{props.notice.error}</div>}
          {props.notice.done && SAID[props.notice.done] && <div class="notice" role="status">{SAID[props.notice.done]}</div>}
          {props.replaced && <div class="notice info">This round has been replaced. We'll send you a new link when the next one is ready.</div>}
          {v && !latest && <p class="notice info">You're looking at an earlier round. <a href={path}>See the latest</a></p>}
        </div>
      )}
      {!v && released.length === 0 ? (
        <div class="empty"><Icon name="progress" size={28} /><p>We're working on this one. You'll get an email when it's ready for you.</p></div>
      ) : (
        /* On a computer the work sits beside the decision and stays in view. On a phone it all stacks, with the decision by the thumb. */
        <div class={v ? 'review-page' : 'review-page one'}>
          {v && (
            <section class="stage-area">
              <div class="section-head">
                <h2>{round(v.id)}</h2>
                {b.versions.length > 1 && (
                  <nav class="versions" aria-label="Rounds">
                    {b.versions.map((y) => <a href={`${path}?round=${roundOf(b.versions, y.id)}`} aria-current={y.id === v.id ? 'true' : undefined}>{round(y.id)}</a>)}
                  </nav>
                )}
              </div>
              {shown.length > 0 ? <Media files={shown} href={props.href} marks={{ action: `${path}/comments`, versionId: v.id, comments: b.comments, labels, readOnly: !props.canComment }} /> : !v.link_url && v.caption && <div class="card words"><p class="pre">{v.caption}</p></div>}
              {v.link_url && <a class="btn ghost" href={v.link_url} target="_blank" rel="noopener noreferrer"><Icon name="go" />Open the live link</a>}
            </section>
          )}
          <aside class="stack">
            {deciding && (
              <section class="card next t-yellow decide-card" aria-labelledby="decide-h">
                <h2 id="decide-h">Happy with it?</h2>
                <p class="soft">Approve it as it is, or tell us what to change.</p>
                <div class="decide" role="group" aria-label="Your decision">
                  <button class="btn yes" type="button" data-open="dlg-approve"><Icon name="check" />Approve</button>
                  <button class="btn ghost" type="button" data-open="dlg-changes">Request changes</button>
                </div>
              </section>
            )}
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
            {v?.caption && (shown.length > 0 || v.link_url) && (
              <section class="card"><h2>Caption</h2><p class="pre soft">{v.caption}</p></section>
            )}
            {v && (props.canComment || b.decisions.length > 0) && (
              <section class="card">
                <h2>Feedback</h2>
                <div data-live="client" data-said={said ? '1' : undefined}>
                  <Thread comments={b.comments} decisions={b.decisions} label={round} labels={labels} empty="No comments yet."
                    markHref={(m) => `${path}${props.linkRound || !m.version_id ? '' : `?round=${roundOf(b.versions, m.version_id)}`}#${m.id}`} />
                </div>
                {props.canComment && (
                  <form method="post" action={`${path}/comments`} class="fields">
                    <input type="hidden" name="version_id" value={v.id} />
                    <div><label for="body">Add a general comment</label><textarea id="body" name="body" required maxlength={5000}></textarea><p class="help">A comment doesn't approve or reject anything.</p></div>
                    <button class="btn ghost" type="submit">Send comment</button>
                  </form>
                )}
              </section>
            )}
          </aside>
        </div>
      )}
      {deciding && (
        <>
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
            <div><p class="soft" style="margin-bottom:16px" data-if-said hidden={!said}>We'll go through every comment you left on the work.</p><label for="note_c">Be as specific as you like<span data-if-said hidden={!said}> (optional)</span></label><textarea id="note_c" name="note" required={!said} maxlength={5000} placeholder="Make the price bigger, and use the photo of the terrace"></textarea></div>
            <div class="row"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn" type="submit">Send changes</button></div>
          </form>
        </dialog>
        </>
      )}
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
