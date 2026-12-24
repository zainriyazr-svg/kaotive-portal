import { Hono } from 'hono'
import type { AppEnv, Deliverable, User } from '../types'
import { requireInternal, requireStudio } from '../auth'
import { isStudio } from '../access'
import { listDeliverables, logEvent } from '../data'
import { newId } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, Person, StagePill, TypeTile } from '../ui'
import { notify } from '../notify'
import { getDeliverable } from '../data'
import { pick, str, TYPES, ymd } from '../util'

// ---------- Rows ----------
export const isOpen = (d: Deliverable) => d.stage !== 'approved' && d.stage !== 'delivered'

export const DeliverableRows = (props: { rows: Deliverable[]; user: User; showClient?: boolean }) => (
  <ul class="list">
    {props.rows.map((d) => (
      <li>
        <div class="wk">
          <div class="lead"><TypeTile type={d.type} /></div>
          <div class="main">
            <a class="title" href={`/d/${d.id}`}>{d.title}</a>
            <div class="small muted">{props.showClient ? `${d.client_name} · ${d.project_name}` : TYPES[d.type] ?? 'Other'}</div>
          </div>
          <div class="meta">
            <span class="owner small soft">
              {!d.assignee_name && !d.external_name && isStudio(props.user) && !d.cancelled_at && isOpen(d)
                ? <form method="post" action={`/d/${d.id}/take`}><button class="btn ghost small" type="submit" aria-label={`Assign to me: ${d.title}`}>Assign to me</button></form>
                : <Person name={d.assignee_name ?? d.external_name} />}
            </span>
            <span class="when"><Due d={d} /></span>
          </div>
          <div class="end"><StagePill d={d} /></div>
        </div>
      </li>
    ))}
  </ul>
)

// ---------- Projects ----------
type Project = { id: string; client_id: string; name: string; kind: string; status: string; due_on: string | null; client_name: string }
const getProject = (env: AppEnv['Bindings'], id: string) =>
  env.DB.prepare('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?').bind(id).first<Project>()

export const projects = new Hono<AppEnv>()
projects.use('*', requireInternal)

projects.post('/', requireStudio, async (c) => {
  const f = await c.req.parseBody()
  const clientId = str(f.client_id)
  const name = str(f.name, 120)
  if (!clientId || !(await c.env.DB.prepare('SELECT 1 FROM clients WHERE id = ?').bind(clientId).first())) return c.notFound()
  if (!name) return c.redirect(`/clients/${clientId}?error=${encodeURIComponent('Give the project a name.')}`)
  const id = newId('p')
  await c.env.DB.prepare('INSERT INTO projects (id, client_id, name, kind, due_on) VALUES (?, ?, ?, ?, ?)')
    .bind(id, clientId, name, pick(f.kind, ['project', 'retainer'], 'project'), ymd(f.due_on)).run()
  return c.redirect(`/p/${id}`)
})

projects.get('/:id', async (c) => {
  const user = c.get('user')!
  const p = await getProject(c.env, c.req.param('id'))
  if (!p || user.role === 'freelancer') return c.notFound()
  const rows = await listDeliverables(c.env, 'd.project_id = ?', [p.id])
  const live = rows.filter((d) => !d.cancelled_at)
  const gone = rows.filter((d) => d.cancelled_at)
  return c.html(
    <Layout title={p.name} user={user}>
      <main id="main">
        <div class="head">
          <div class="crumbs">{isStudio(user) ? <><a href="/clients">Clients</a><a href={`/clients/${p.client_id}`}>{p.client_name}</a></> : <a href="/">Work</a>}</div>
          <div class="head-row">
            <Title>{p.name}</Title>
            {isStudio(user) && <a class="btn" href={`/d/new?project=${p.id}`}><Icon name="plus" />New deliverable</a>}
          </div>
          <div class="row">
            <Chip icon="folder">{p.kind === 'retainer' ? 'Retainer' : 'Project'}</Chip>
            {p.status === 'completed' && <Chip tone="green" icon="approved">Completed</Chip>}
            {p.due_on && <span class="small muted"><Due d={{ due_on: p.due_on, stage: p.status === 'completed' ? 'delivered' : 'todo', cancelled_at: null }} /></span>}
          </div>
        </div>
        <div class="stack wide">
          {live.length ? <DeliverableRows rows={live} user={user} /> : <div class="empty"><p>No deliverables yet. Each post, video or design the client approves is one deliverable.</p></div>}
          {gone.length > 0 && <details><summary>Cancelled ({gone.length})</summary><DeliverableRows rows={gone} user={user} /></details>}
          {isStudio(user) && (
            <details>
              <summary>Edit project</summary>
              <form method="post" action={`/p/${p.id}`} class="card">
                <div class="grid2">
                  <div><label for="name">Name</label><input id="name" name="name" required value={p.name} /></div>
                  <div><label for="kind">Type</label><select id="kind" name="kind"><option value="project" selected={p.kind === 'project'}>Project</option><option value="retainer" selected={p.kind === 'retainer'}>Retainer cycle</option></select></div>
                  <div><label for="due_on">Due date</label><input id="due_on" name="due_on" type="date" value={p.due_on ?? ''} /></div>
                  <div><label for="status">Status</label><select id="status" name="status"><option value="active" selected={p.status === 'active'}>Active</option><option value="completed" selected={p.status === 'completed'}>Completed</option></select></div>
                </div>
                <button class="btn" type="submit">Save</button>
              </form>
            </details>
          )}
        </div>
      </main>
    </Layout>,
  )
})

projects.post('/:id', requireStudio, async (c) => {
  const f = await c.req.parseBody()
  const id = c.req.param('id')
  await c.env.DB.prepare('UPDATE projects SET name = COALESCE(?, name), kind = ?, status = ?, due_on = ? WHERE id = ?')
    .bind(str(f.name, 120), pick(f.kind, ['project', 'retainer'], 'project'), pick(f.status, ['active', 'completed'], 'active'), ymd(f.due_on), id).run()
  return c.redirect(`/p/${id}`)
})

// ---------- New deliverable ----------
export const assigneeOptions = (env: AppEnv['Bindings']) =>
  env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 AND role IN ('owner','team','freelancer') ORDER BY role = 'freelancer', name")
    .all<{ id: string; name: string; role: string }>().then((r) => r.results)

type People = { id: string; name: string; role: string }[]

/** Who does it: someone with a login, or just a name. `id` keeps labels apart when a page has two of these. */
export const PersonFields = (props: { value: { assignee_id?: string | null; external_name?: string | null }; people: People; id?: string }) => {
  const { value, people, id = '' } = props
  return (
    <div class="grid2">
      <div>
        <label for={`${id}assignee_id`}>Assigned to</label>
        <select id={`${id}assignee_id`} name="assignee_id">
          <option value="">Nobody yet</option>
          {people.map((p) => <option value={p.id} selected={value.assignee_id === p.id}>{p.name}{p.role === 'freelancer' ? ' (freelancer)' : ''}</option>)}
        </select>
      </div>
      <div><label for={`${id}external_name`}>Or someone without a login</label><input id={`${id}external_name`} name="external_name" maxlength={80} value={value.external_name ?? ''} /></div>
    </div>
  )
}

/** An assignee must be a real, active person on the Kaotive side. */
export async function readPerson(env: AppEnv['Bindings'], f: Record<string, unknown>) {
  const assignee_id = (await assigneeOptions(env)).find((p) => p.id === f.assignee_id)?.id ?? null
  return { assignee_id, external_name: assignee_id ? null : str(f.external_name, 80) }
}

export const DetailFields = (props: { d?: Partial<Deliverable>; people: People }) => {
  const d = props.d ?? {}
  return (
    <>
      <div><label for="title">Title <span class="req">*</span></label><input id="title" name="title" required maxlength={160} value={d.title} placeholder="Eid campaign post" /></div>
      <div class="grid2">
        <div><label for="type">Type</label><select id="type" name="type">{Object.entries(TYPES).map(([k, v]) => <option value={k} selected={(d.type ?? 'static') === k}>{v}</option>)}</select></div>
        <div><label for="due_on">Due date</label><input id="due_on" name="due_on" type="date" value={d.due_on ?? ''} /></div>
      </div>
      <div><label for="brief">Brief (team only)</label><textarea id="brief" name="brief" maxlength={5000}>{d.brief ?? ''}</textarea></div>
      <PersonFields value={d} people={props.people} />
    </>
  )
}

/** Reads the shared fields. */
export async function readDetails(env: AppEnv['Bindings'], f: Record<string, unknown>) {
  return {
    title: str(f.title, 160),
    type: pick(f.type, Object.keys(TYPES), 'other'),
    brief: str(f.brief, 5000),
    due_on: ymd(f.due_on),
    ...(await readPerson(env, f)),
  }
}

export const newDeliverable = new Hono<AppEnv>()

newDeliverable.get('/new', requireStudio, async (c) => {
  const [people, list] = await Promise.all([
    assigneeOptions(c.env),
    c.env.DB.prepare("SELECT p.id, p.name, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.status = 'active' ORDER BY c.name, p.name")
      .all<{ id: string; name: string; client: string }>().then((r) => r.results),
  ])
  return c.html(
    <Layout title="New deliverable" user={c.get('user')} at="/">
      <main id="main" class="narrow">
        <div class="head"><div class="crumbs"><a href="/">Work</a></div><Title>New deliverable</Title></div>
        {list.length === 0 ? (
          <div class="empty"><p>A deliverable belongs to a project. Open a client and add a project first.</p><a class="btn ghost" href="/clients">Go to clients</a></div>
        ) : (
          <form method="post" action="/d" class="card fields">
            {c.req.query('error') && <div class="error" role="alert">{c.req.query('error')}</div>}
            <div>
              <label for="project_id">Project</label>
              <select id="project_id" name="project_id">{list.map((p) => <option value={p.id} selected={p.id === c.req.query('project')}>{p.client}: {p.name}</option>)}</select>
            </div>
            <DetailFields people={people} />
            <button class="btn" type="submit">Create deliverable</button>
          </form>
        )}
      </main>
    </Layout>,
  )
})

newDeliverable.post('/', requireStudio, async (c) => {
  const user = c.get('user')!
  const f = await c.req.parseBody()
  const project = str(f.project_id) ? await getProject(c.env, String(f.project_id)) : null
  if (!project) return c.notFound()
  const v = await readDetails(c.env, f)
  if (!v.title) return c.redirect(`/d/new?project=${project.id}&error=${encodeURIComponent('Give it a title.')}`)
  const id = newId('d')
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO deliverables (id, project_id, title, type, brief, due_on, assignee_id, external_name, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, project.id, v.title, v.type, v.brief, v.due_on, v.assignee_id, v.external_name, user.id),
    logEvent(c.env, id, user.name, 'created this deliverable'),
  ])
  const d = await getDeliverable(c.env, id)
  if (d?.assignee_id) notify(c, d, ['assignee'], { subject: `New work: ${d.title}`, line: `${user.name} assigned you "${d.title}" for ${d.client_name}.` })
  return c.redirect(`/d/${id}`)
})
