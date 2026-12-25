import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { Avatar, Layout, Title } from '../layout'
import { Icon, type IconName } from '../icons'
import { Chip, type Tone } from '../ui'
import { requireStudio, normEmail } from '../auth'
import { newId } from '../crypto'
import { sectionsFor, VARIANT_LABEL, type Variant } from '../onboarding'
import { pick, str } from '../util'

const MAX_REVIEWERS = 2
const VARIANTS: Variant[] = ['standard', 'light', 'international']
const STAGES = ['onboarding', 'active', 'paused', 'completed'] as const
const STAGE_NAME: Record<string, string> = { onboarding: 'Onboarding', active: 'Active', paused: 'Paused', completed: 'Completed' }
const StageChip = (props: { stage: string }) => {
  const look: Record<string, { tone: Tone; icon: IconName }> = {
    onboarding: { tone: 'blue', icon: 'progress' }, active: { tone: 'green', icon: 'approved' }, paused: { tone: 'orange', icon: 'paused' }, completed: { tone: 'grey', icon: 'check' },
  }
  return <Chip {...look[props.stage]}>{STAGE_NAME[props.stage]}</Chip>
}
const OnboardingChip = (props: { status: string }) => (
  props.status === 'submitted' ? <Chip tone="green" icon="approved">Submitted</Chip> : props.status === 'in_progress' ? <Chip tone="blue" icon="progress">In progress</Chip> : <Chip icon="todo">Not started</Chip>
)
const PLATFORMS = ['facebook', 'instagram', 'tiktok', 'meta_ads', 'google_business', 'youtube', 'linkedin', 'website', 'other'] as const
const PLATFORM_LABEL: Record<string, string> = {
  facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', meta_ads: 'Meta ad account',
  google_business: 'Google Business', youtube: 'YouTube', linkedin: 'LinkedIn', website: 'Website', other: 'Other',
}
const ACCESS = ['pending', 'partner', 'bitwarden', 'not_needed'] as const
const ACCESS_LABEL: Record<string, string> = {
  pending: 'Access pending', partner: 'Partner access granted', bitwarden: 'In Bitwarden', not_needed: 'Not needed',
}
const ONB_LABEL: Record<string, string> = { not_started: 'Not started', in_progress: 'In progress', submitted: 'Submitted' }

type ClientRow = {
  id: string; name: string; contact_name: string | null; phone: string | null; country: string | null
  onboarding: Variant; stage: string; notes: string | null; review_required: number; created_at: number
}

export const clients = new Hono<AppEnv>()
clients.use('*', requireStudio)

// ---------- List ----------
clients.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, c.contact_name, c.stage, COALESCE(o.status,'not_started') AS onb_status,
       (SELECT COUNT(*) FROM deliverables d JOIN projects p ON p.id = d.project_id WHERE p.client_id = c.id AND d.cancelled_at IS NULL AND d.stage != 'delivered') AS open,
       (SELECT COUNT(*) FROM deliverables d JOIN projects p ON p.id = d.project_id WHERE p.client_id = c.id AND d.cancelled_at IS NULL AND d.stage = 'client_review') AS waiting
     FROM clients c LEFT JOIN onboarding o ON o.client_id = c.id
     ORDER BY c.created_at DESC`,
  ).all<{ id: string; name: string; contact_name: string | null; stage: string; onb_status: string; open: number; waiting: number }>()

  return c.html(
    <Layout title="Clients" user={c.get('user')} at="/clients">
      <main id="main">
        <div class="head"><div class="head-row"><Title>Clients</Title><a class="btn" href="/clients/new"><Icon name="plus" />New client</a></div></div>
        {results.length === 0 ? (
          <div class="empty"><p>No clients yet. Add your first one once they've agreed on WhatsApp.</p></div>
        ) : (
          <>
            {results.length > 5 && <div class="search"><Icon name="search" /><input type="search" placeholder="Search clients" aria-label="Search clients" data-filter="client-list" /></div>}
            <ul class="cards" id="client-list">
              {results.map((r) => (
                <li class="ccard">
                  <div class="ccard-top">
                    <Avatar name={r.name} square big />
                    <div class="main"><a class="title" href={`/clients/${r.id}`}>{r.name}</a><div class="small muted">{r.contact_name ?? 'No contact yet'}</div></div>
                    <StageChip stage={r.stage} />
                  </div>
                  <dl class="trio">
                    <div><dd class="nums">{r.open}</dd><dt>Open work</dt></div>
                    <div><dd class={`nums ${r.waiting ? 'soon' : ''}`}>{r.waiting}</dd><dt>To approve</dt></div>
                    <div><dd>{ONB_LABEL[r.onb_status]}</dd><dt>Onboarding</dt></div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </Layout>,
  )
})

// ---------- New ----------
const NewClientForm = (props: { error?: string; values?: Record<string, string> }) => {
  const v = props.values ?? {}
  return (
    <form method="post" action="/clients" class="stack">
      {props.error && <div class="error" role="alert">{props.error}</div>}
      <div class="card fields">
        <h2>Business</h2>
        <div><label for="name">Business or brand name <span class="req">*</span></label><input id="name" name="name" required value={v.name} /></div>
        <div class="grid2">
          <div><label for="contact_name">Contact person</label><input id="contact_name" name="contact_name" value={v.contact_name} /></div>
          <div><label for="phone">WhatsApp number</label><input id="phone" name="phone" type="tel" value={v.phone} placeholder="+960" /></div>
        </div>
        <div>
          <label for="onboarding">Onboarding type</label>
          <select id="onboarding" name="onboarding">
            {VARIANTS.map((x) => <option value={x} selected={v.onboarding === x}>{VARIANT_LABEL[x]}</option>)}
          </select>
          <p class="help">Light is a short form for small projects. International adds time zone, currency and billing details.</p>
        </div>
      </div>
      <div class="card fields">
        <h2>Client logins</h2>
        <p class="help">Up to 2 people who review and approve work. Leave this empty for one-off clients, who can use a secure link instead.</p>
        {[1, 2].map((n) => (
          <div class="grid2">
            <div><label for={`r${n}_name`}>Reviewer {n} name</label><input id={`r${n}_name`} name={`r${n}_name`} value={v[`r${n}_name`]} /></div>
            <div><label for={`r${n}_email`}>Reviewer {n} email</label><input id={`r${n}_email`} name={`r${n}_email`} type="email" value={v[`r${n}_email`]} /></div>
          </div>
        ))}
      </div>
      <button class="btn" type="submit" style="align-self:flex-start">Create client</button>
    </form>
  )
}

const NewPage = (props: { user: AppEnv['Variables']['user']; error?: string; values?: Record<string, string> }) => (
  <Layout title="New client" user={props.user} at="/clients">
    <main id="main" class="narrow">
      <div class="head"><div class="crumbs"><a href="/clients">Clients</a></div><Title>New client</Title></div>
      <NewClientForm error={props.error} values={props.values} />
    </main>
  </Layout>
)

clients.get('/new', (c) => c.html(<NewPage user={c.get('user')} />))

clients.post('/', async (c) => {
  const f = (await c.req.parseBody()) as Record<string, string>
  const name = str(f.name)
  const reviewers = [1, 2]
    .map((n) => ({ name: str(f[`r${n}_name`]), email: str(f[`r${n}_email`]) }))
    .filter((r) => r.email)
    .map((r) => ({ name: r.name ?? r.email!.split('@')[0], email: normEmail(r.email!) }))

  const fail = (error: string) => c.html(<NewPage user={c.get('user')} error={error} values={f} />, 400)

  if (!name) return fail('Business name is required.')
  if (reviewers.length === 2 && reviewers[0].email === reviewers[1].email) return fail('The two reviewers need different emails.')
  for (const r of reviewers) {
    const taken = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(r.email).first()
    if (taken) return fail(`${r.email} already has a login.`)
  }

  const id = newId('c')
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO clients (id, name, contact_name, phone, onboarding) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, str(f.contact_name), str(f.phone), pick(f.onboarding, VARIANTS, 'standard')),
    c.env.DB.prepare('INSERT INTO onboarding (client_id) VALUES (?)').bind(id),
    ...reviewers.map((r) =>
      c.env.DB.prepare("INSERT INTO users (id, email, name, role, client_id) VALUES (?, ?, ?, 'client', ?)")
        .bind(newId('u'), r.email, r.name, id),
    ),
  ])
  return c.redirect(`/clients/${id}?saved=created`)
})

// ---------- Detail ----------
clients.get('/:id', async (c) => {
  const id = c.req.param('id')
  const client = await c.env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first<ClientRow>()
  if (!client) return c.notFound()
  const [rev, soc, onb, pro] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name, email, last_login FROM users WHERE client_id = ? ORDER BY created_at').bind(id),
    c.env.DB.prepare('SELECT * FROM social_accounts WHERE client_id = ? ORDER BY created_at').bind(id),
    c.env.DB.prepare('SELECT answers, status, submitted_at FROM onboarding WHERE client_id = ?').bind(id),
    c.env.DB.prepare(
      `SELECT p.id, p.name, p.kind, p.status, p.single,
         (SELECT COUNT(*) FROM deliverables d WHERE d.project_id = p.id AND d.cancelled_at IS NULL AND d.stage != 'delivered') AS open
       FROM projects p WHERE p.client_id = ? AND (p.single = 0 OR EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = p.id))
       ORDER BY p.single, p.status, p.created_at DESC`,
    ).bind(id),
  ])
  const projects = pro.results as { id: string; name: string; kind: string; status: string; single: number; open: number }[]
  const reviewers = rev.results as { id: string; name: string; email: string; last_login: number | null }[]
  const socials = soc.results as { id: string; platform: string; handle: string | null; url: string | null; access: string; notes: string | null }[]
  const o = (onb.results[0] as { answers: string; status: string; submitted_at: number | null } | undefined) ?? { answers: '{}', status: 'not_started', submitted_at: null }
  const answers = JSON.parse(o.answers) as Record<string, string>
  const saved = c.req.query('saved')
  const err = c.req.query('error')

  return c.html(
    <Layout title={client.name} user={c.get('user')} at="/clients">
      <main id="main">
        <div class="head">
          <div class="crumbs"><a href="/clients">Clients</a></div>
          <div class="head-row"><Title>{client.name}</Title>{c.get('user')!.role === 'owner' && <a class="btn ghost" href={`/finance/clients/${id}`}><Icon name="finance" />Finance</a>}</div>
          <div class="row"><StageChip stage={client.stage} /><span class="small muted">{VARIANT_LABEL[client.onboarding]}</span></div>
        </div>
        {(saved || err) && (
          <div class="stack" style="margin-bottom:24px">
            {saved && <div class="notice" role="status">{saved === 'created' ? 'Client created. Add their first project below.' : 'Saved.'}</div>}
            {err && <div class="error" role="alert">{err}</div>}
          </div>
        )}

        <div class="split">
          <div class="stack wide">
            <section>
              <div class="section-head"><h2>Projects and tasks</h2><a class="btn ghost small" href={`/d/new?project=client:${id}`}><Icon name="plus" size={16} />One-off task</a></div>
              {projects.length > 0 && (
                <ul class="list">
                  {projects.map((p) => (
                    <li>
                      <div class="wk simple">
                        <div class="lead"><span class="tile"><Icon name={p.single ? 'task' : 'folder'} size={20} /></span></div>
                        <div class="main"><a class="title" href={`/p/${p.id}`}>{p.name}</a><div class="small muted">{p.single ? 'Not part of a project' : p.kind === 'retainer' ? 'Retainer month' : 'Project'}</div></div>
                        <div class="end">{p.status === 'active' ? <span class="small soft nums">{p.open} open</span> : <Chip tone="green" icon="approved">Completed</Chip>}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <details class="adder" open={projects.length === 0}>
              <summary><Icon name="plus" />Add a project</summary>
              <form method="post" action="/p" class="card fields">
                <input type="hidden" name="client_id" value={id} />
                <div><label for="pname">Name</label><input id="pname" name="name" required maxlength={120} placeholder="January retainer" /></div>
                <div class="grid2">
                  <div><label for="kind">Type</label><select id="kind" name="kind"><option value="project">Project</option><option value="retainer">Retainer month</option></select></div>
                  <div><label for="pdue">Due date</label><input id="pdue" name="due_on" type="date" /></div>
                </div>
                <button class="btn" type="submit">Add project</button>
              </form>
              </details>
            </section>

            <section>
              <div class="section-head"><h2>Social and ad accounts</h2></div>
              <div class="card">
                <p class="help">Records only. Never store passwords here: use Meta partner access, or Bitwarden for shared passwords.</p>
                {socials.length > 0 && (
                  <ul class="files">
                    {socials.map((s) => (
                      <li style="flex-wrap:wrap">
                        <span class="name" style="min-width:160px">
                          {PLATFORM_LABEL[s.platform]}<br />
                          <span class="small muted">{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.handle ?? s.url}</a> : s.handle}{s.notes && ` · ${s.notes}`}</span>
                        </span>
                        <form method="post" action={`/clients/${id}/socials/${s.id}`} class="row" style="flex-wrap:nowrap">
                          <select name="access" aria-label={`${PLATFORM_LABEL[s.platform]} access`} style="width:auto">{ACCESS.map((a) => <option value={a} selected={s.access === a}>{ACCESS_LABEL[a]}</option>)}</select>
                          <button class="btn ghost small" type="submit">Save</button>
                        </form>
                        <form method="post" action={`/clients/${id}/socials/${s.id}/remove`}><button class="btn quiet small" type="submit" aria-label={`Remove ${PLATFORM_LABEL[s.platform]}`}>Remove</button></form>
                      </li>
                    ))}
                  </ul>
                )}
                <details>
                  <summary>Add an account</summary>
                  <form method="post" action={`/clients/${id}/socials`} class="fields">
                    <div class="grid2">
                      <div><label for="platform">Platform</label><select id="platform" name="platform">{PLATFORMS.map((p) => <option value={p}>{PLATFORM_LABEL[p]}</option>)}</select></div>
                      <div><label for="handle">Handle, page name or ad account ID</label><input id="handle" name="handle" /></div>
                      <div><label for="url">Link</label><input id="url" name="url" type="url" placeholder="https://" /></div>
                      <div><label for="snotes">Notes</label><input id="snotes" name="notes" /></div>
                    </div>
                    <button type="submit" class="btn ghost">Add account</button>
                  </form>
                </details>
              </div>
            </section>

            <section>
              <div class="section-head"><h2>Onboarding answers</h2></div>
              {Object.keys(answers).length === 0 ? <div class="empty"><p>Nothing filled in yet.</p></div> : (
                <div class="card">
                  {sectionsFor(client.onboarding).filter((s) => s.questions.some((q) => answers[q.id])).map((s) => (
                    <div>
                      <h3>{s.title}</h3>
                      <dl class="answers">{s.questions.filter((q) => answers[q.id]).map((q) => (<><dt>{q.label}</dt><dd>{answers[q.id]}</dd></>))}</dl>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside class="stack">
            <div class="card">
              <div class="row between"><h3>Client logins</h3><span class="small muted nums">{reviewers.length} of {MAX_REVIEWERS}</span></div>
              {reviewers.length === 0 && <p class="small muted">No logins yet. One-off clients can use a secure link instead.</p>}
              {reviewers.length > 0 && (
                <ul class="files">
                  {reviewers.map((r) => (
                    <li>
                      <span class="name">{r.name}<br /><span class="small muted">{r.email} · {r.last_login ? 'has logged in' : 'never logged in'}</span></span>
                      <form method="post" action={`/clients/${id}/reviewers/${r.id}/remove`}><button class="btn quiet small" type="submit" aria-label={`Remove ${r.name}`}>Remove</button></form>
                    </li>
                  ))}
                </ul>
              )}
              {reviewers.length < MAX_REVIEWERS && (
                <details>
                  <summary>Add a login</summary>
                  <form method="post" action={`/clients/${id}/reviewers`} class="fields">
                    <div><label for="rname">Name</label><input id="rname" name="name" /></div>
                    <div><label for="remail">Email</label><input id="remail" name="email" type="email" required /></div>
                    <button type="submit" class="btn ghost block">Add login</button>
                  </form>
                </details>
              )}
            </div>

            <div class="card">
              <h3>Onboarding</h3>
              <div class="row"><OnboardingChip status={o.status} />
                {o.submitted_at && <span class="small muted">{new Date(o.submitted_at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}</div>
              {o.status === 'submitted' && (
                <form method="post" action={`/clients/${id}/onboarding/reopen`}><button class="btn ghost block" type="submit">Reopen so the client can edit</button></form>
              )}
            </div>

            <div class="card">
              <h3>Details</h3>
              <dl class="facts">
                <dt>Contact</dt><dd>{client.contact_name ?? <span class="muted">Not added</span>}</dd>
                <dt>WhatsApp</dt><dd class="nums">{client.phone ?? <span class="muted">Not added</span>}</dd>
                <dt>Approvals</dt><dd>{client.review_required ? 'Client approves work' : 'Not needed'}</dd>
              </dl>
              {client.notes && <p class="pre small soft">{client.notes}</p>}
              <details>
              <summary>Edit details</summary>
              <form method="post" action={`/clients/${id}`} class="fields">
              <div><label for="name">Business name</label><input id="name" name="name" required value={client.name} /></div>
              <div><label for="contact_name">Contact person</label><input id="contact_name" name="contact_name" value={client.contact_name ?? ''} /></div>
              <div><label for="phone">WhatsApp</label><input id="phone" name="phone" type="tel" value={client.phone ?? ''} /></div>
              <div><label for="stage">Stage</label><select id="stage" name="stage">{STAGES.map((s) => <option value={s} selected={client.stage === s}>{STAGE_NAME[s]}</option>)}</select></div>
              <div><label for="onboarding">Onboarding type</label><select id="onboarding" name="onboarding">{VARIANTS.map((x) => <option value={x} selected={client.onboarding === x}>{VARIANT_LABEL[x]}</option>)}</select></div>
              <label class="check"><input type="checkbox" name="review_required" value="1" checked={!!client.review_required} /><span>This client approves work before it's delivered</span></label>
              <div><label for="notes">Internal notes (team only)</label><textarea id="notes" name="notes">{client.notes ?? ''}</textarea></div>
              <button class="btn block" type="submit">Save details</button>
              </form>
              </details>
            </div>
          </aside>
        </div>
      </main>
    </Layout>,
  )
})

clients.post('/:id', async (c) => {
  const id = c.req.param('id')
  const f = (await c.req.parseBody()) as Record<string, string>
  const name = str(f.name)
  if (!name) return c.redirect(`/clients/${id}?error=${encodeURIComponent('Business name is required.')}`)
  await c.env.DB.prepare('UPDATE clients SET name = ?, contact_name = ?, phone = ?, stage = ?, onboarding = ?, notes = ?, review_required = ? WHERE id = ?')
    .bind(name, str(f.contact_name), str(f.phone), pick(f.stage, STAGES, 'onboarding'), pick(f.onboarding, VARIANTS, 'standard'), str(f.notes), f.review_required === '1' ? 1 : 0, id)
    .run()
  return c.redirect(`/clients/${id}?saved=1`)
})

clients.post('/:id/reviewers', async (c) => {
  const id = c.req.param('id')
  const f = (await c.req.parseBody()) as Record<string, string>
  const email = normEmail(f.email ?? '')
  const back = (e?: string) => c.redirect(`/clients/${id}${e ? `?error=${encodeURIComponent(e)}` : '?saved=1'}`)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return back('Enter a valid email.')
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE client_id = ?').bind(id).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_REVIEWERS) return back(`A client can have at most ${MAX_REVIEWERS} logins.`)
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) return back(`${email} already has a login.`)
  if (!(await c.env.DB.prepare('SELECT 1 FROM clients WHERE id = ?').bind(id).first())) return c.notFound()
  await c.env.DB.prepare("INSERT INTO users (id, email, name, role, client_id) VALUES (?, ?, ?, 'client', ?)")
    .bind(newId('u'), email, str(f.name) ?? email.split('@')[0], id).run()
  return back()
})

clients.post('/:id/reviewers/:uid/remove', async (c) => {
  const { id, uid } = c.req.param()
  await c.env.DB.prepare('DELETE FROM users WHERE id = ? AND client_id = ?').bind(uid, id).run()
  return c.redirect(`/clients/${id}?saved=1`)
})

clients.post('/:id/socials', async (c) => {
  const id = c.req.param('id')
  const f = (await c.req.parseBody()) as Record<string, string>
  const handle = str(f.handle), url = str(f.url)
  if (!handle && !url) return c.redirect(`/clients/${id}?error=${encodeURIComponent('Add a handle or a link.')}`)
  if (url && !/^https?:\/\//i.test(url)) return c.redirect(`/clients/${id}?error=${encodeURIComponent('Links must start with https://')}`)
  await c.env.DB.prepare('INSERT INTO social_accounts (id, client_id, platform, handle, url, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('s'), id, pick(f.platform, PLATFORMS, 'other'), handle, url, str(f.notes)).run()
  return c.redirect(`/clients/${id}?saved=1`)
})

clients.post('/:id/socials/:sid', async (c) => {
  const { id, sid } = c.req.param()
  const f = (await c.req.parseBody()) as Record<string, string>
  await c.env.DB.prepare('UPDATE social_accounts SET access = ? WHERE id = ? AND client_id = ?')
    .bind(pick(f.access, ACCESS, 'pending'), sid, id).run()
  return c.redirect(`/clients/${id}?saved=1`)
})

clients.post('/:id/socials/:sid/remove', async (c) => {
  const { id, sid } = c.req.param()
  await c.env.DB.prepare('DELETE FROM social_accounts WHERE id = ? AND client_id = ?').bind(sid, id).run()
  return c.redirect(`/clients/${id}?saved=1`)
})

clients.post('/:id/onboarding/reopen', async (c) => {
  const id = c.req.param('id')
  await c.env.DB.prepare("UPDATE onboarding SET status = 'in_progress', submitted_at = NULL WHERE client_id = ?").bind(id).run()
  return c.redirect(`/clients/${id}?saved=1`)
})

