import { Hono, type Context } from 'hono'
import type { AppEnv, Comment, Deliverable, FileRow, User, Version } from '../types'
import { requireStudio, requireUser } from '../auth'
import { canDeleteFile, canHelp, canSeeFile, canSeeTask, canView, canWork, isStudio } from '../access'
import { addComment, clientHasCommented, getDeliverable, listTasks, loadBundle, logEvent, move, openDraft, roundOf, type Bundle } from '../data'
import { newId, randomToken, sha256 } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, HOLD_LABEL, Person, STAGE_LOOK, StageBar, StagePill, Thread, VersionBody, type Marking } from '../ui'
import { notify } from '../notify'
import { markLabels } from '../marks'
import { previewKind } from '../storage'
import { backTo, fmtSize, fmtTime, isHttpUrl, now, pick, str, today, TYPES, ymd } from '../util'
import { isHeld } from '../finance/store'
import { alone, readProject } from './projects'
import { assigneeOptions, DetailFields, readDetails } from './work'
import { TaskSection } from './tasks'
import { clientDeliverablePage } from './client'

const CHANNELS = ['WhatsApp', 'Telegram', 'Phone call', 'Email', 'In person'] as const

export const deliverables = new Hono<AppEnv>()
deliverables.use('*', requireUser)

const fileUrl = (f: FileRow) => `/files/${f.id}`
type Ctx = Context<AppEnv>

const go = (c: Ctx, id: string, q: { error?: string; done?: string } = {}) => {
  const p = new URLSearchParams(q as Record<string, string>).toString()
  return c.redirect(`/d/${id}${p ? `?${p}` : ''}`)
}
const STALE = 'This changed while you had it open. Check the latest version and try again.'

/** Loads the deliverable only if this person may see it. */
async function load(c: Ctx): Promise<{ d: Deliverable; user: User } | null> {
  const user = c.get('user')!
  const d = await getDeliverable(c.env, c.req.param('id')!)
  return d && canView(user, d) ? { d, user } : null
}

// ---------- Page ----------
const DONE: Record<string, string> = {
  saved: 'Saved.',
  submitted: 'Sent for internal review.',
  sent: 'Sent to the client.',
  back: 'Sent back for changes.',
  recorded: 'Recorded. Next, send the final files.',
  delivered: 'Final files sent. This task is complete.',
  elsewhere: 'Marked as sent. This task is complete.',
  comment: 'Comment added.',
  task: 'Step saved.',
  removed: 'Step deleted.',
}

deliverables.get('/:id', async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const b = await loadBundle(c.env, d.id)
  const notice = { error: c.req.query('error'), done: c.req.query('done') }
  if (user.role === 'client') return clientDeliverablePage(c, d, b, notice)

  const studio = isStudio(user)
  const work = canWork(user, d)
  const v = b.versions.find((y) => String(y.number) === c.req.query('v')) ?? b.versions[0] ?? null
  const latest = b.versions[0] ?? null
  const versionFiles = b.files.filter((f) => f.version_id === v?.id)
  const seen = (f: FileRow) => canSeeFile(user, d, f, b.versions.find((y) => y.id === f.version_id) ?? null)
  const working = b.files.filter((f) => f.category === 'working' && seen(f))
  const finals = b.files.filter((f) => f.category === 'final' && seen(f))
  const [held, people, events, links, tasks, siblings] = await Promise.all([
    studio ? isHeld(c.env, d.project_id) : false,
    studio ? assigneeOptions(c.env) : [],
    c.env.DB.prepare('SELECT actor, action, created_at FROM events WHERE deliverable_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 40').bind(d.id)
      .all<{ actor: string; action: string; created_at: number }>().then((r) => r.results),
    studio
      ? c.env.DB.prepare('SELECT id, kind, recipient, expires_at FROM share_links WHERE deliverable_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC')
          .bind(d.id, now()).all<{ id: string; kind: string; recipient: string; expires_at: number }>().then((r) => r.results)
      : [],
    listTasks(c.env, 't.deliverable_id = ?', [d.id]).then((r) => r.filter((t) => canSeeTask(user, t))),
    studio
      ? c.env.DB.prepare("SELECT id, name FROM projects WHERE client_id = ? AND single = 0 AND (status = 'active' OR id = ?) ORDER BY name").bind(d.client_id, d.project_id)
          .all<{ id: string; name: string }>().then((r) => r.results)
      : [],
  ])
  const vLabel = (id: string | null) => {
    const y = b.versions.find((q) => q.id === id)
    return y ? `v${y.number}` : 'Before v1'
  }
  const labels = markLabels(b.comments)
  const markHref = (m: Comment) => `/d/${d.id}?v=${b.versions.find((q) => q.id === m.version_id)?.number}#${m.id}`
  const marks: Marking | undefined = v && !d.cancelled_at ? {
    action: `/d/${d.id}/comments`, versionId: v.id, comments: b.comments, labels, visibility: studio && v.published_at ? ['internal', 'client'] : ['internal'],
  } : undefined
  const drafting = work && (d.stage === 'todo' || d.stage === 'in_progress')
  const draft = latest && !latest.submitted_at ? latest : null

  return c.html(
    <Layout title={d.title} user={user} at="/">
      <main id="main">
        <div class="head">
          <div class="crumbs">
            {studio ? <a href={`/clients/${d.client_id}`}>{d.client_name}</a> : <a href="/">Tasks</a>}
            {user.role !== 'freelancer' && d.project_name && <a href={`/p/${d.project_id}`}>{d.project_name}</a>}
          </div>
          <div class="head-row"><Title>{d.title}</Title></div>
          <div class="row facts-row">
            <StagePill d={d} />
            <span class="small soft"><Person name={d.assignee_name ?? d.external_name} /></span>
            <Due d={user.role === 'freelancer' && d.stage === 'approved' ? { ...d, stage: 'delivered' } : d} />
            <span class="small muted">{TYPES[d.type]}</span>
          </div>
        </div>
        <div class="stack" style="margin-bottom:32px">
          {notice.error && <div class="error" role="alert">{notice.error}</div>}
          {notice.done && DONE[notice.done] && <div class="notice" role="status">{DONE[notice.done]}</div>}
          {d.cancelled_at && <div class="error">Cancelled. {d.cancel_reason}</div>}
          {d.hold && !d.cancelled_at && <div class="error">{HOLD_LABEL[d.hold]}. {d.hold_reason}</div>}
          <StageBar stage={d.stage} />
        </div>

        <div class="split">
          <div class="stack wide">
            <section>
              <div class="section-head">
                <h2>{v ? `Version ${v.number}` : 'The work'}</h2>
                {b.versions.length > 1 && (
                  <nav class="versions" aria-label="Versions">
                    {b.versions.map((y) => <a href={`/d/${d.id}?v=${y.number}`} aria-current={y.id === v?.id ? 'true' : undefined}>v{y.number}</a>)}
                  </nav>
                )}
              </div>
              {v && (
                <p class="small muted" style="margin-bottom:16px">
                  {!v.submitted_at ? 'Draft, not submitted yet' : `Submitted ${fmtTime(v.submitted_at)}`}
                  {v.published_at && ` · sent to client ${fmtTime(v.published_at)} as round ${roundOf(b.versions, v.id)}`}
                </p>
              )}
              {v && (versionFiles.length > 0 || v.link_url || v.caption) ? <VersionBody v={v} files={versionFiles} href={fileUrl} marks={marks} /> : (
                !drafting && <div class="empty"><p>Nothing uploaded yet.</p></div>
              )}
              {drafting && (!v || v.id === latest?.id) && <DraftEditor d={d} draft={draft} files={draft ? versionFiles : []} />}
            </section>

            {(tasks.length > 0 || (studio && !d.cancelled_at)) && <TaskSection d={d} tasks={tasks} people={people} user={user} />}

            <section class="card">
              <div class="section-head"><h2>Internal notes</h2><Chip icon="lock">Team only</Chip></div>
              <div class="stack">
                <div data-live="internal"><Thread comments={b.comments.filter((m) => m.visibility === 'internal')} label={vLabel} labels={labels} markHref={markHref} empty="No notes yet. The client never sees this section." /></div>
                <CommentForm d={d} v={v} visibility="internal" label="Add an internal note" button="Add note" />
              </div>
            </section>

            {(studio || b.versions.some((y) => y.published_at)) && (
              <section class="card">
                <div class="section-head"><h2>Client feedback</h2><Chip tone="yellow" icon="eye">Client can see this</Chip></div>
                <div class="stack">
                  <div data-live="client"><Thread comments={b.comments.filter((m) => m.visibility === 'client')} decisions={b.decisions} label={vLabel} labels={labels} markHref={markHref} internal={studio} empty="Nothing from the client yet." /></div>
                  {studio && b.versions.some((y) => y.published_at) && (
                    <details><summary>Write to the client</summary><div><CommentForm d={d} v={b.versions.find((y) => y.published_at)!} visibility="client" label="The client will see this and get an email" button="Send to client" /></div></details>
                  )}
                </div>
              </section>
            )}
          </div>

          <aside class="stack">
            {studio && !d.cancelled_at && <NextStep d={d} held={held} owner={user.role === 'owner'} latest={latest} b={b} finals={finals} links={links} portal={c.env.PORTAL_URL} />}
            {(d.stage === 'approved' || d.stage === 'delivered' || finals.length > 0) && (
              <FileCard title="Final files" help="Clean exports for the client. They can only download them once you send them." files={finals} d={d} canDelete={(f) => canDeleteFile(user, d, f, null)}
                upload={studio && !d.cancelled_at ? 'final' : undefined} />
            )}
            {d.brief && <div class="card"><h3>Description</h3><p class="pre soft">{d.brief}</p></div>}
            {user.role !== 'reviewer' && (
              <FileCard title="Team files" help="References, PSD, AI, footage. Never shown to the client." files={working} d={d} canDelete={(f) => canDeleteFile(user, d, f, null)}
                upload={canHelp(user, d) ? 'working' : undefined} />
            )}

            {studio && (
              <div class="card">
                <details>
                  <summary>Edit details</summary>
                  <form method="post" action={`/d/${d.id}/details`} class="fields">
                    <DetailFields d={d} people={people} />
                    {!held && siblings.length > 0 && (
                      <div>
                        <label for="project_id">Project</label>
                        <select id="project_id" name="project_id">
                          <option value={alone(d.client_id)}>None, just this task</option>
                          {siblings.map((p) => <option value={p.id} selected={p.id === d.project_id}>{p.name}</option>)}
                        </select>
                      </div>
                    )}
                    <button class="btn block" type="submit">Save details</button>
                  </form>
                </details>
                <details>
                  <summary>{d.hold ? 'Update hold' : 'Block or put on hold'}</summary>
                  <form method="post" action={`/d/${d.id}/hold`} class="fields">
                    <div><label for="hold">Status</label><select id="hold" name="hold"><option value="">Not on hold</option><option value="blocked" selected={d.hold === 'blocked'}>Blocked</option><option value="on_hold" selected={d.hold === 'on_hold'}>On hold</option></select></div>
                    <div><label for="hold_reason">Reason and next step</label><textarea id="hold_reason" name="reason" maxlength={500}>{d.hold_reason ?? ''}</textarea></div>
                    <button class="btn ghost block" type="submit">Save</button>
                  </form>
                </details>
                {d.cancelled_at ? (
                  <form method="post" action={`/d/${d.id}/restore`}><button class="btn ghost block" type="submit">Restore this task</button></form>
                ) : d.stage !== 'delivered' && (
                  <details>
                    <summary>Cancel task</summary>
                    <form method="post" action={`/d/${d.id}/cancel`} class="fields">
                      <p class="help" style="margin-top:0">It's hidden from the client and kept in the history. You can restore it.</p>
                      <div><label for="cancel_reason">Reason</label><input id="cancel_reason" name="reason" required maxlength={500} /></div>
                      <button class="btn ghost block" type="submit">Cancel it</button>
                    </form>
                  </details>
                )}
              </div>
            )}

            <div class="card">
              <details>
                <summary>Activity</summary>
                <ul class="log">{events.map((e) => <li><span class="soft">{e.actor}</span> {e.action}, {fmtTime(e.created_at)}</li>)}</ul>
              </details>
            </div>
          </aside>
        </div>
      </main>
    </Layout>,
  )
})

const CommentForm = (props: { d: Deliverable; v: Version | null; visibility: 'internal' | 'client'; label: string; button: string }) => (
  <form method="post" action={`/d/${props.d.id}/comments`} class="fields">
    <input type="hidden" name="visibility" value={props.visibility} />
    <input type="hidden" name="version_id" value={props.v?.id ?? ''} />
    <div><label for={`c_${props.visibility}`}>{props.label}</label><textarea id={`c_${props.visibility}`} name="body" required maxlength={5000}></textarea></div>
    <button class="btn ghost" type="submit">{props.button}</button>
  </form>
)

const DropZone = (props: { d?: Deliverable; task?: string; category: string; title: string; help: string }) => (
  <div>
    <div class="drop" data-upload data-deliverable={props.d?.id} data-task={props.task} data-category={props.category}>
      <Icon name="upload" size={22} /><strong>{props.title}</strong>{props.help}
      <input type="file" multiple aria-label={props.title} />
    </div>
    <ul class="uploads"></ul>
  </div>
)

const DeleteFile = (props: { f: FileRow }) => (
  <form method="post" action={`/files/${props.f.id}/delete`}><button class="btn quiet small" type="submit" aria-label={`Delete ${props.f.name}`}>Delete</button></form>
)

const DraftEditor = (props: { d: Deliverable; draft: Version | null; files: FileRow[] }) => {
  const { d, draft, files } = props
  return (
    <div class="card" style="margin-top:20px">
      <h3>{draft ? `Version ${draft.number} draft` : 'Upload the next version'}</h3>
      <DropZone d={d} category="review" title={files.length ? 'Add more files' : 'Drop files here or tap to choose'} help="Images, video or PDF preview best. Up to 2 GB each." />
      {files.length > 0 && <ul class="files">{files.map((f) => <li><span class="name">{f.name}<br /><span class="small muted nums">{fmtSize(f.size)}</span></span><DeleteFile f={f} /></li>)}</ul>}
      <form method="post" action={`/d/${d.id}/submit`} class="fields">
        <input type="hidden" name="version_id" value={draft?.id ?? ''} />
        <div><label for="caption">Caption or copy (optional)</label><textarea id="caption" name="caption" maxlength={5000}>{draft?.caption ?? ''}</textarea></div>
        <div><label for="link_url">Link (optional)</label><input id="link_url" name="link_url" type="url" value={draft?.link_url ?? ''} placeholder="https://" /><p class="help">For a website preview or prototype. Clients see this too.</p></div>
        <div class="row">
          <button class="btn" type="submit" name="action" value="submit">Submit for review</button>
          <button class="btn ghost" type="submit" name="action" value="save">Save draft</button>
        </div>
      </form>
    </div>
  )
}

/** Files on a deliverable (pass `d`) or on a studio task (pass `task`). */
export const FileCard = (props: { title: string; help: string; files: FileRow[]; d?: Deliverable; task?: string; canDelete: (f: FileRow) => boolean; upload?: string }) => (
  <div class="card">
    <div><h3>{props.title}</h3><p class="help">{props.help}</p></div>
    {props.files.length > 0 && (
      <ul class="files">
        {props.files.map((f) => (
          <li>
            {previewKind(f.mime) === 'image' && f.size < 3e6
              ? <a class="tile" href={`/files/${f.id}`} target="_blank" rel="noopener" aria-label={`Look at ${f.name}`}><img src={`/files/${f.id}`} alt="" loading="lazy" /></a>
              : <span class="tile"><Icon name="file" size={20} /></span>}
            <span class="name"><a href={`/files/${f.id}?download=1`}>{f.name}</a><br /><span class="small muted nums">{fmtSize(f.size)}{f.released_at ? ' · released' : ''}</span></span>
            {props.canDelete(f) && <DeleteFile f={f} />}
          </li>
        ))}
      </ul>
    )}
    {props.upload && <DropZone d={props.d} task={props.task} category={props.upload} title="Add files" help="Drop here or tap to choose" />}
    {!props.upload && props.files.length === 0 && <p class="small muted">None yet.</p>}
  </div>
)

const Vid = (props: { v: Version }) => <input type="hidden" name="version_id" value={props.v.id} />

/** The one card that says what has to happen now. */
const NextStep = (props: { d: Deliverable; held: boolean; owner: boolean; latest: Version | null; b: Bundle; finals: FileRow[]; links: { id: string; kind: string; recipient: string; expires_at: number }[]; portal: string }) => {
  const { d, latest: v, b } = props
  const url = `/d/${d.id}`
  const message = `Hi! ${d.title} is ready for you to review: ${props.portal}${url}`
  const isLocked = !!v?.submitted_at

  const Outside = () => (
    <>
      <details>
        <summary>Record approval from a chat or call</summary>
        <form method="post" action={`${url}/external`} class="fields">
          <Vid v={v!} />
          <div><label for="by_name">Who approved it</label><input id="by_name" name="by_name" required maxlength={80} /></div>
          <div class="grid2">
            <div><label for="channel">Where</label><select id="channel" name="channel">{CHANNELS.map((x) => <option>{x}</option>)}</select></div>
            <div><label for="decided_on">When</label><input id="decided_on" name="decided_on" type="date" required value={today()} max={today()} /></div>
          </div>
          <div><label for="evidence">Evidence (team only)</label><textarea id="evidence" name="evidence" required maxlength={2000} placeholder="Paste their message, or say what was agreed"></textarea></div>
          <button class="btn ghost block" type="submit">Record approval of v{v!.number}</button>
        </form>
      </details>
      <details>
        <summary>Approval not required</summary>
        <form method="post" action={`${url}/exempt`} class="fields">
          <Vid v={v!} />
          <div><label for="exempt_note">Why (team only)</label><input id="exempt_note" name="note" required maxlength={500} value={d.review_required ? '' : 'Client review is turned off for this client'} /></div>
          <button class="btn ghost block" type="submit">Skip client approval</button>
        </form>
      </details>
    </>
  )
  const LinkForm = (p: { kind: 'review' | 'download' }) => (
    <details>
      <summary>Link for someone without a login</summary>
      <form method="post" action={`${url}/link`} class="fields">
        <input type="hidden" name="kind" value={p.kind} />
        <div><label for="recipient">Who is it for</label><input id="recipient" name="recipient" required maxlength={80} /><p class="help">{p.kind === 'review' ? 'Their name is recorded on the decision, so make one link per person.' : 'They can download the released files.'}</p></div>
        <div><label for="days">Works for</label><select id="days" name="days"><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
        <button class="btn ghost block" type="submit">Create link</button>
      </form>
    </details>
  )
  const Links = () => props.links.length === 0 ? null : (
    <ul class="files">
      {props.links.map((l) => (
        <li>
          <span class="name">{l.recipient}<br /><span class="small muted">{l.kind === 'review' ? 'Review' : 'Download'} link until {fmtTime(l.expires_at)}</span></span>
          <form method="post" action={`${url}/link/${l.id}/revoke`}><button class="btn quiet small" type="submit">Turn off</button></form>
        </li>
      ))}
    </ul>
  )
  const NewVersion = () => (
    <details>
      <summary>Start a new version</summary>
      <form method="post" action={`${url}/new-version`} class="fields">
        <p class="help" style="margin-top:0">{d.stage === 'internal_review' ? 'This version stays in the history.' : 'The new version needs a fresh approval. This one stays in the history.'}</p>
        <button class="btn ghost block" type="submit">Start v{(v?.number ?? 0) + 1}</button>
      </form>
    </details>
  )

  const Pending = () => (
    <div class="notice info stack tight">
      <strong>Release pending</strong>
      {props.owner ? (
        <form method="post" action={`/finance/projects/${d.project_id}/hold`}>
          <input type="hidden" name="hold" value="0" /><input type="hidden" name="back" value={url} />
          <p class="small" style="margin-bottom:12px">You're holding final files for this project.</p>
          <button class="btn block" type="submit">Allow release</button>
        </form>
      ) : <span class="small">Final files for this project can't be delivered yet. Everything else carries on as normal.</span>}
    </div>
  )

  if (d.stage === 'todo' || d.stage === 'in_progress') {
    const asked = b.decisions.at(-1)
    return (
      <div class={`card next t-${STAGE_LOOK[d.stage].tone}`}>
        <p class="eyebrow"><Icon name={STAGE_LOOK[d.stage].icon} size={16} />Next step</p>
        <h3>{asked?.decision === 'changes' && asked.version_id === v?.id ? `${asked.by_name} asked for changes` : v && !isLocked ? 'Finish the draft and submit it' : 'Upload a version'}</h3>
        {!d.assignee_id && !d.external_name && <form method="post" action={`${url}/take`}><button class="btn block" type="submit"><Icon name="take" />Take it</button></form>}
      </div>
    )
  }
  if (!v) return null
  if (d.stage === 'internal_review') {
    return (
      <div class={`card next t-${STAGE_LOOK[d.stage].tone}`}>
        <p class="eyebrow"><Icon name={STAGE_LOOK[d.stage].icon} size={16} />Next step</p>
        <h3>Check v{v.number}, then send it to {d.client_name}</h3>
        <form method="post" action={`${url}/send`}><Vid v={v} /><button class="btn block" type="submit"><Icon name="send" />Send v{v.number} to client</button></form>
        <details>
          <summary>Send back for changes</summary>
          <form method="post" action={`${url}/send-back`} class="fields">
            <Vid v={v} />
            <div><label for="back">What needs to change (team only)</label><textarea id="back" name="note" required maxlength={5000}></textarea></div>
            <button class="btn ghost block" type="submit">Send back</button>
          </form>
        </details>
        <Outside />
      </div>
    )
  }
  if (d.stage === 'client_review') {
    return (
      <div class={`card next t-${STAGE_LOOK[d.stage].tone}`}>
        <p class="eyebrow"><Icon name={STAGE_LOOK[d.stage].icon} size={16} />Waiting on client</p>
        <h3>{d.client_name} is reviewing v{v.number}</h3>
        <div class="row">
          <a class="btn" href={`https://wa.me/${(d.client_phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
          <button class="btn ghost" type="button" data-copy={`${props.portal}${url}`}>Copy link</button>
        </div>
        <p class="help">This link asks them to log in with their email.</p>
        <Links />
        <LinkForm kind="review" />
        <Outside />
        <NewVersion />
      </div>
    )
  }
  const last = [...b.decisions].reverse().find((x) => x.version_id === v.id && x.decision !== 'changes')
  if (d.stage === 'approved') {
    const own = b.files.filter((f) => f.version_id === v.id).length
    return (
      <div class={`card next t-${STAGE_LOOK[d.stage].tone}`}>
        <p class="eyebrow"><Icon name={STAGE_LOOK[d.stage].icon} size={16} />Next step</p>
        <h3>{props.finals.length ? 'Send the final files' : 'Upload and send the final files'}</h3>
        <p class="small soft">{last?.decision === 'exempt' ? `Approval of v${v.number} was not required.` : `${last?.by_name ?? 'The client'} approved v${v.number}.`} The task is complete once they're sent.</p>
        {props.held ? <Pending /> : <form method="post" action={`${url}/deliver`} class="fields">
          <Vid v={v} />
          {own > 0 && <label class="check"><input type="checkbox" name="include_version" value="1" checked={props.finals.length === 0} /><span>Send the {own === 1 ? 'file' : `${own} files`} from v{v.number}</span></label>}
          <p class="help">{props.finals.length ? `Everything in Final files below (${props.finals.length}) is sent too.` : own || v.link_url ? 'Add clean exports under Final files below, or send the approved version as it is.' : 'Add clean exports under Final files below first.'}</p>
          <button class="btn block" type="submit"><Icon name="send" />Send final files</button>
        </form>}
        {!props.held && (
          <details>
            <summary>Already sent another way</summary>
            <form method="post" action={`${url}/deliver`} class="fields">
              <Vid v={v} />
              <div><label for="sent_on">Where did you send them</label><select id="sent_on" name="sent_on">{CHANNELS.map((x) => <option>{x}</option>)}</select></div>
              <button class="btn ghost block" type="submit">Mark as sent</button>
            </form>
          </details>
        )}
        <NewVersion />
      </div>
    )
  }
  return (
    <div class="card next t-green">
      <p class="eyebrow"><Icon name="delivered" size={16} />Done</p>
      <h3>Final files sent{d.delivered_at ? ` ${fmtTime(d.delivered_at)}` : ''}</h3>
      {props.finals.some((f) => !f.released_at) && (props.held ? <Pending /> :
        <form method="post" action={`${url}/deliver`}><Vid v={v} /><button class="btn block" type="submit">Send the new final files</button></form>
      )}
      <Links />
      <LinkForm kind="download" />
      <NewVersion />
    </div>
  )
}

// ---------- Actions ----------
deliverables.post('/:id/details', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const v = await readDetails(c.env, f)
  if (!v.title) return go(c, d.id, { error: 'Give it a title.' })
  // Freelancers read the activity list, so the project isn't named there. Moving is within the same client. While final files are held it waits, or moving would be a way around the hold.
  const to = f.project_id === undefined ? null : await readProject(c.env, f.project_id)
  const moved = !!to && to.id !== d.project_id
  if (moved && to.client_id !== d.client_id) return c.notFound()
  if (moved && (await isHeld(c.env, d.project_id))) return go(c, d.id, { error: 'Release pending. This task can\'t change project yet.' })
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE deliverables SET project_id = ?, title = ?, type = ?, brief = ?, due_on = ?, assignee_id = ?, external_name = ?, updated_at = unixepoch() WHERE id = ?')
      .bind(moved ? to.id : d.project_id, v.title, v.type, v.brief, v.due_on, v.assignee_id, v.external_name, d.id),
    logEvent(c.env, d.id, user.name, moved ? 'moved this to another project' : 'edited the details'),
  ])
  if (v.assignee_id && v.assignee_id !== d.assignee_id) {
    notify(c, { ...d, assignee_id: v.assignee_id }, ['assignee'], { subject: `New work: ${v.title}`, line: `${user.name} assigned you "${v.title}" for ${d.client_name}.` })
  }
  return go(c, d.id, { done: 'saved' })
})

deliverables.post('/:id/take', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const r = await c.env.DB.prepare('UPDATE deliverables SET assignee_id = ?, updated_at = unixepoch() WHERE id = ? AND assignee_id IS NULL AND external_name IS NULL')
    .bind(x.user.id, x.d.id).run()
  const { back } = await c.req.parseBody()
  if (!r.meta.changes) return c.redirect(backTo(back, `/d/${x.d.id}`, { error: 'Someone already has this one.' }))
  await logEvent(c.env, x.d.id, x.user.name, 'took this on').run()
  return c.redirect(backTo(back, `/d/${x.d.id}`))
})

deliverables.post('/:id/hold', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const f = await c.req.parseBody()
  const hold = f.hold === 'blocked' || f.hold === 'on_hold' ? f.hold : null
  const reason = hold ? str(f.reason, 500) : null
  if (hold && !reason) return go(c, x.d.id, { error: 'Say why, and what happens next.' })
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE deliverables SET hold = ?, hold_reason = ?, updated_at = unixepoch() WHERE id = ?').bind(hold, reason, x.d.id),
    logEvent(c.env, x.d.id, x.user.name, hold ? `marked this ${HOLD_LABEL[hold].toLowerCase()}: ${reason}` : 'took this off hold'),
  ])
  return go(c, x.d.id, { done: 'saved' })
})

deliverables.post('/:id/cancel', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const reason = str((await c.req.parseBody()).reason, 500)
  if (!reason) return go(c, x.d.id, { error: 'Give a reason for cancelling.' })
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE deliverables SET cancelled_at = unixepoch(), cancel_reason = ?, updated_at = unixepoch() WHERE id = ? AND stage != 'delivered'").bind(reason, x.d.id),
    logEvent(c.env, x.d.id, x.user.name, `cancelled this: ${reason}`),
  ])
  return go(c, x.d.id)
})

deliverables.post('/:id/restore', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE deliverables SET cancelled_at = NULL, cancel_reason = NULL, updated_at = unixepoch() WHERE id = ?').bind(x.d.id),
    logEvent(c.env, x.d.id, x.user.name, 'restored this'),
  ])
  return go(c, x.d.id)
})

deliverables.post('/:id/submit', async (c) => {
  const x = await load(c)
  if (!x || !canWork(x.user, x.d)) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const caption = str(f.caption, 5000)
  const link = str(f.link_url)
  if (link && !isHttpUrl(link)) return go(c, d.id, { error: 'Links must start with https://' })
  if (d.stage !== 'todo' && d.stage !== 'in_progress') return go(c, d.id, { error: STALE })

  // With no draft open yet, a caption or link alone can start one.
  let vid = str(f.version_id)
  if (!vid && (caption || link)) vid = await openDraft(c.env, d, user.id, user.name)
  if (!vid) return go(c, d.id, { error: 'Add a file, a caption or a link first.' })
  const r = await c.env.DB.prepare('UPDATE versions SET caption = ?, link_url = ? WHERE id = ? AND deliverable_id = ? AND submitted_at IS NULL').bind(caption, link, vid, d.id).run()
  if (!r.meta.changes) return go(c, d.id, { error: STALE })
  if (f.action !== 'submit') return go(c, d.id, { done: 'saved' })

  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE version_id = ? AND status = 'ready'").bind(vid).first<{ n: number }>()
  if (!n?.n && !link && !caption) return go(c, d.id, { error: 'Add a file, a caption or a link first.' })
  const ok = await move(c.env, { id: d.id, versionId: vid, from: ['todo', 'in_progress'], to: 'internal_review', actor: user.name, action: 'submitted a version for internal review', submit: true })
  if (!ok) return go(c, d.id, { error: STALE })
  notify(c, d, ['studio'], { subject: `Ready for internal review: ${d.title}`, line: `${user.name} submitted "${d.title}" for ${d.client_name}.`, button: 'Review it' })
  return go(c, d.id, { done: 'submitted' })
})

deliverables.post('/:id/send', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const vid = str((await c.req.parseBody()).version_id) ?? ''
  const ok = await move(c.env, { id: d.id, versionId: vid, from: ['internal_review'], to: 'client_review', actor: user.name, action: 'cleared internal review and sent it to the client', publishBy: user.id })
  if (!ok) return go(c, d.id, { error: STALE })
  notify(c, d, ['client'], { subject: `Ready for your review: ${d.title}`, line: `"${d.title}" is ready for you to look at. You can approve it or ask for changes.`, button: 'Review it' })
  return go(c, d.id, { done: 'sent' })
})

deliverables.post('/:id/send-back', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const note = str(f.note, 5000)
  if (!note) return go(c, d.id, { error: 'Say what needs to change.' })
  const ok = await move(c.env, {
    id: d.id, versionId: str(f.version_id) ?? '', from: ['internal_review'], to: 'in_progress', actor: user.name, action: 'sent it back for changes',
    comment: { visibility: 'internal', author_id: user.id, author_name: user.name, body: note },
  })
  if (!ok) return go(c, d.id, { error: STALE })
  notify(c, d, ['assignee'], { subject: `Changes needed: ${d.title}`, line: `${user.name} sent "${d.title}" back for changes.`, quote: note })
  return go(c, d.id, { done: 'back' })
})

deliverables.post('/:id/external', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const by = str(f.by_name, 80), evidence = str(f.evidence), on = ymd(f.decided_on)
  if (!by || !evidence || !on || on > today()) return go(c, d.id, { error: 'Fill in who approved it, when, and the evidence.' })
  const ok = await move(c.env, {
    id: d.id, versionId: str(f.version_id) ?? '', from: ['internal_review', 'client_review'], to: 'approved', actor: user.name, action: `recorded ${by}'s approval`,
    // The client saw it somewhere, so it becomes one of their versions.
    publishBy: user.id,
    decision: { decision: 'approved', source: 'external', by_name: by, channel: pick(f.channel, CHANNELS, 'WhatsApp'), evidence, decided_on: on, recorded_by: user.name },
  })
  return go(c, d.id, ok ? { done: 'recorded' } : { error: STALE })
})

deliverables.post('/:id/exempt', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const note = str(f.note, 500)
  if (!note) return go(c, d.id, { error: 'Say why approval is not required.' })
  const ok = await move(c.env, {
    id: d.id, versionId: str(f.version_id) ?? '', from: ['internal_review', 'client_review'], to: 'approved', actor: user.name, action: 'marked approval as not required',
    decision: { decision: 'exempt', source: 'studio', by_user: user.id, by_name: user.name, note, recorded_by: user.name },
  })
  return go(c, d.id, ok ? { done: 'recorded' } : { error: STALE })
})

deliverables.post('/:id/new-version', requireStudio, async (c) => {
  const x = await load(c)
  if (!x || x.d.cancelled_at) return c.notFound()
  await openDraft(c.env, x.d, x.user.id, x.user.name)
  return go(c, x.d.id)
})

deliverables.post('/:id/deliver', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  if (await isHeld(c.env, d.project_id)) return go(c, d.id, { error: 'Release pending. Final files for this project can\'t be delivered yet.' })
  const f = await c.req.parseBody()
  const vid = str(f.version_id) ?? ''
  // Sent outside the portal: the task is complete, but nothing new opens up for the client here.
  if (f.sent_on !== undefined) {
    const sent = await move(c.env, { id: d.id, versionId: vid, from: ['approved'], to: 'delivered', actor: user.name, action: `sent the final files (${pick(f.sent_on, CHANNELS, 'WhatsApp')})` })
    return go(c, d.id, sent ? { done: 'elsewhere' } : { error: STALE })
  }
  const includeVersion = f.include_version === '1'
  const n = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM files WHERE deliverable_id = ? AND status = 'ready' AND (category = 'final' ${includeVersion ? 'OR version_id = ?' : ''})`,
  ).bind(d.id, ...(includeVersion ? [vid] : [])).first<{ n: number }>()
  const link = await c.env.DB.prepare('SELECT link_url FROM versions WHERE id = ?').bind(vid).first<{ link_url: string | null }>()
  if (!n?.n && !link?.link_url) return go(c, d.id, { error: 'Add final files, or tick the box to send the approved version.' })
  const ok = await move(c.env, { id: d.id, versionId: vid, from: ['approved', 'delivered'], to: 'delivered', actor: user.name, action: 'sent the final files', release: { includeVersion } })
  if (!ok) return go(c, d.id, { error: STALE })
  notify(c, d, ['client'], { subject: `Delivered: ${d.title}`, line: `The final files for "${d.title}" are ready to download.`, button: 'Get the files' })
  return go(c, d.id, { done: 'delivered' })
})

// ---------- Client decisions (logged in) ----------
deliverables.post('/:id/decide', async (c) => {
  const x = await load(c)
  if (!x || x.user.role !== 'client') return c.notFound()
  const f = await c.req.parseBody()
  const res = await decide(c, x.d, { name: x.user.name, userId: x.user.id, source: 'portal' }, f)
  return go(c, x.d.id, res)
})

/** Records a client's decision on the exact version they were looking at. Shared with secure links. */
export async function decide(
  c: Ctx, d: Deliverable, who: { name: string; userId: string | null; source: 'portal' | 'link' }, f: Record<string, unknown>, onlyVersion?: string,
): Promise<{ error?: string; done?: string }> {
  const vid = onlyVersion ?? str(f.version_id) ?? ''
  const approve = f.decision === 'approved'
  if (!approve && f.decision !== 'changes') return { error: 'Choose approve or request changes.' }
  const note = str(f.note, 5000)
  if (!approve && !note && !(await clientHasCommented(c.env, vid))) return { error: 'Tell us what you would like changed.' }
  const ok = await move(c.env, {
    id: d.id, versionId: vid, from: ['client_review'], to: approve ? 'approved' : 'in_progress', actor: who.name, action: approve ? 'approved it' : 'asked for changes',
    decision: { decision: approve ? 'approved' : 'changes', source: who.source, by_user: who.userId, by_name: who.name, note },
  })
  if (!ok) return { error: 'This has already been answered or updated. Here is the latest.' }
  notify(c, d, ['studio', 'assignee'], {
    subject: approve ? `Approved: ${d.title}` : `Changes requested: ${d.title}`,
    line: `${who.name} (${d.client_name}) ${approve ? 'approved' : 'asked for changes to'} "${d.title}".${approve ? ' Next, send the final files.' : ''}`, quote: note,
  })
  return { done: approve ? 'approved' : 'changes' }
}

// ---------- Comments ----------
deliverables.post('/:id/comments', async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const isClient = user.role === 'client'
  // Clients always write to the client thread. Only owner and team may write there from our side.
  const visibility = isClient ? 'client' : pick(f.visibility, ['internal', 'client'], 'internal')
  if (visibility === 'client' && !isClient && !isStudio(user)) return c.notFound()
  const v = await c.env.DB.prepare(`SELECT id FROM versions WHERE id = ? AND deliverable_id = ? ${visibility === 'client' ? 'AND published_at IS NOT NULL' : ''}`)
    .bind(str(f.version_id) ?? '', d.id).first<{ id: string }>()
  if (visibility === 'client' && !v) return go(c, d.id, { error: 'There is nothing published to comment on yet.' })
  const res = await addComment(c.env, d, v?.id ?? null, visibility, user, f)
  if ('error' in res) return go(c, d.id, res)
  if (!res.quiet) {
    notify(c, d, isClient ? ['studio', 'assignee'] : visibility === 'client' ? ['client'] : ['studio', 'assignee'], {
      subject: `New comment: ${d.title}`, line: `${user.name} commented on "${d.title}"${res.at}. Open it to see everything they marked.`, quote: res.body, button: 'Read and reply',
    })
  }
  return go(c, d.id, { done: 'comment' })
})

// ---------- Secure links for people without a login ----------
deliverables.post('/:id/link', requireStudio, async (c) => {
  const x = await load(c)
  if (!x || x.d.cancelled_at) return c.notFound()
  const { d, user } = x
  const f = await c.req.parseBody()
  const kind = pick(f.kind, ['review', 'download'], 'review')
  const recipient = str(f.recipient, 80)
  const days = Number(pick(f.days, ['3', '7', '14', '30'], '7'))
  if (!recipient) return go(c, d.id, { error: 'Say who the link is for.' })
  if (d.stage !== (kind === 'review' ? 'client_review' : 'delivered')) return go(c, d.id, { error: STALE })
  const token = randomToken()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO share_links (id, token_hash, deliverable_id, version_id, kind, recipient, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(newId('l'), await sha256(token), d.id, d.current_version_id, kind, recipient, user.id, now() + days * 86400),
    logEvent(c.env, d.id, user.name, `made a ${kind} link for ${recipient}`),
  ])
  const url = `${c.env.PORTAL_URL}/r/${token}`
  const text = kind === 'review' ? `Hi ${recipient}! ${d.title} is ready for you to review: ${url}` : `Hi ${recipient}! Your final files for ${d.title} are here: ${url}`
  return c.html(
    <Layout title="Link ready" user={user} at="/">
      <main id="main" class="narrow">
        <div class="head"><div class="crumbs"><a href={`/d/${d.id}`}>{d.title}</a></div><Title>Link ready</Title>
          <p class="lead">For {recipient} only. It works for {days} days, and you can turn it off at any time.</p></div>
        <div class="card">
          <div><label for="url">Copy it now. For safety it won't be shown again.</label><input id="url" readonly value={url} /></div>
          <div class="row">
            <a class="btn" href={`https://wa.me/${(d.client_phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
            <button class="btn ghost" type="button" data-copy={url}>Copy link</button>
            <a class="btn quiet" href={`/d/${d.id}`}>Back</a>
          </div>
        </div>
      </main>
    </Layout>,
  )
})

deliverables.post('/:id/link/:lid/revoke', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE share_links SET revoked_at = unixepoch() WHERE id = ? AND deliverable_id = ?').bind(c.req.param('lid'), x.d.id),
    logEvent(c.env, x.d.id, x.user.name, 'turned off a link'),
  ])
  return go(c, x.d.id, { done: 'saved' })
})
