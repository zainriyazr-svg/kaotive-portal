import { Hono } from 'hono'
import type { AppEnv, Deliverable, Env } from '../types'
import { requireInternal, requireStudio } from '../auth'
import { isStudio } from '../access'
import { covers, listDeliverables } from '../data'
import { newId } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, edgeTone } from '../ui'
import { pick, STAGES, str, ymd } from '../util'
import { DeliverableRows } from './work'

export type Project = {
  id: string; client_id: string; name: string; kind: 'project' | 'retainer'; status: 'active' | 'completed'; due_on: string | null
  /** 1 for the hidden holder of a client's individual tasks. */
  single: number
  client_name: string
}
const SELECT = 'SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id'

export const getProject = (env: Env, id: string) => env.DB.prepare(`${SELECT} WHERE p.id = ?`).bind(id).first<Project>()

// ---------- Picking where a task goes ----------
/** In a form, "client:<id>" means a task that stands alone, outside any project. */
export const alone = (clientId: string) => `client:${clientId}`

/** Finds what was picked. A client's first individual task creates the holder for them. */
export async function readProject(env: Env, value: unknown): Promise<Project | null> {
  const v = str(value, 80)
  if (!v?.startsWith('client:')) return v ? getProject(env, v) : null
  const clientId = v.slice('client:'.length)
  await env.DB.prepare("INSERT OR IGNORE INTO projects (id, client_id, name, kind, single) SELECT ?, id, 'Individual tasks', 'project', 1 FROM clients WHERE id = ?")
    .bind(newId('p'), clientId).run()
  return env.DB.prepare(`${SELECT} WHERE p.client_id = ? AND p.single = 1`).bind(clientId).first<Project>()
}

// ---------- Progress ----------
const done = (rows: Deliverable[]) => rows.filter((d) => d.stage === 'delivered').length
const order = (d: Deliverable) => STAGES.findIndex((s) => s.id === d.stage)

/** One piece per task, in the colour of its status, so a project shows how far it is and where it is stuck.
 *  Approved work stays a dim green until its final files are sent. */
const Progress = (props: { rows: Deliverable[] }) => (
  <div class="progress">
    <span class="segs" aria-hidden="true">
      {props.rows.length ? [...props.rows].sort((a, b) => order(b) - order(a)).map((d) => <i class={`t-${edgeTone(d)} ${d.stage === 'approved' && edgeTone(d) === 'green' ? 'unsent' : ''}`}></i>) : <i class="none"></i>}
    </span>
    <span class="small soft nums">{props.rows.length ? `${done(props.rows)} of ${props.rows.length} ${props.rows.length === 1 ? 'task' : 'tasks'} delivered` : 'No tasks yet'}</span>
  </div>
)
const ProjectDue = (props: { p: Project }) => !props.p.due_on ? null : (
  <Due d={{ due_on: props.p.due_on, stage: props.p.status === 'completed' ? 'delivered' : 'todo', cancelled_at: null }} />
)

const ProjectFields = (props: { p?: Project }) => (
  <>
    <div><label for="name">Name <span class="req">*</span></label><input id="name" name="name" required maxlength={120} value={props.p?.name} placeholder="Brand refresh" /></div>
    <div class="grid2">
      <div>
        <label for="kind">Type</label>
        <select id="kind" name="kind"><option value="project">Project</option><option value="retainer" selected={props.p?.kind === 'retainer'}>Retainer month</option></select>
      </div>
      <div><label for="due_on">Due date</label><input id="due_on" name="due_on" type="date" value={props.p?.due_on ?? ''} /></div>
    </div>
    <p class="help">A project completes by itself when every task in it is delivered. A retainer month stays open until you complete it.</p>
  </>
)

export const projects = new Hono<AppEnv>()
projects.use('*', requireInternal)

// ---------- All projects ----------
projects.get('/', async (c) => {
  const user = c.get('user')!
  if (user.role === 'freelancer') return c.notFound()
  const finished = c.req.query('show') === 'completed'
  const [list, work] = await Promise.all([
    c.env.DB.prepare(`${SELECT} WHERE p.single = 0 ORDER BY p.due_on IS NULL, p.due_on, p.created_at DESC`).all<Project>().then((r) => r.results),
    listDeliverables(c.env, 'd.cancelled_at IS NULL AND p.single = 0 AND p.status = ?', [finished ? 'completed' : 'active']),
  ])
  const active = list.filter((p) => p.status === 'active')
  const past = list.filter((p) => p.status === 'completed')
  const shown = finished ? past : active
  const studio = isStudio(user)
  return c.html(
    <Layout title="Projects" user={user} at="/p">
      <main id="main">
        <div class="head"><div class="head-row"><Title>Projects</Title>{studio && <a class="btn" href="/p/new"><Icon name="plus" />New project</a>}</div></div>
        <nav class="tabset solo" aria-label="Which projects">
          <a href="/p" aria-current={!finished ? 'page' : undefined}>Active<span class="tally">{active.length}</span></a>
          <a href="/p?show=completed" aria-current={finished ? 'page' : undefined}>Completed<span class="tally">{past.length}</span></a>
        </nav>
        {shown.length === 0 ? (
          <div class="empty"><Icon name="folder" size={28} /><p>{finished ? 'Nothing completed yet.' : 'No active projects. Use one for work that takes several tasks to finish.'}</p></div>
        ) : (
          <ul class="cards">
            {shown.map((p) => (
              <li class="ccard pcard">
                <div>
                  <a class="title" href={`/p/${p.id}`}>{p.name}</a>
                  <p class="small muted">{p.client_name}{p.kind === 'retainer' && ' · Retainer'}</p>
                </div>
                <Progress rows={work.filter((d) => d.project_id === p.id)} />
                <ProjectDue p={p} />
              </li>
            ))}
          </ul>
        )}
      </main>
    </Layout>,
  )
})

// ---------- New project ----------
projects.get('/new', requireStudio, async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, name FROM clients ORDER BY name').all<{ id: string; name: string }>()
  const chosen = c.req.query('client')
  const error = c.req.query('error')
  return c.html(
    <Layout title="New project" user={c.get('user')} at="/p">
      <main id="main" class="narrow">
        <div class="head"><div class="crumbs"><a href="/p">Projects</a></div><Title>New project</Title></div>
        {results.length === 0 ? <div class="empty"><p>Add a client first.</p><a class="btn" href="/clients/new"><Icon name="plus" />New client</a></div> : (
          <form method="post" action="/p" class="card fields">
            {error && <div class="error" role="alert">{error}</div>}
            <div>
              <label for="client_id">Client <span class="req">*</span></label>
              <select id="client_id" name="client_id" required><option value="" disabled selected={!chosen}>Choose a client</option>{results.map((x) => <option value={x.id} selected={x.id === chosen}>{x.name}</option>)}</select>
            </div>
            <ProjectFields />
            <button class="btn" type="submit"><Icon name="plus" />Create project</button>
          </form>
        )}
      </main>
    </Layout>,
  )
})

projects.post('/', requireStudio, async (c) => {
  const f = await c.req.parseBody()
  const clientId = str(f.client_id)
  const name = str(f.name, 120)
  if (!clientId || !(await c.env.DB.prepare('SELECT 1 FROM clients WHERE id = ?').bind(clientId).first())) return c.notFound()
  if (!name) return c.redirect(`/p/new?client=${clientId}&error=${encodeURIComponent('Give the project a name.')}`)
  const id = newId('p')
  await c.env.DB.prepare('INSERT INTO projects (id, client_id, name, kind, due_on) VALUES (?, ?, ?, ?, ?)')
    .bind(id, clientId, name, pick(f.kind, ['project', 'retainer'], 'project'), ymd(f.due_on)).run()
  return c.redirect(`/p/${id}`)
})

// ---------- One project ----------
projects.get('/:id', async (c) => {
  const user = c.get('user')!
  const p = await getProject(c.env, c.req.param('id'))
  if (!p || user.role === 'freelancer') return c.notFound()
  const studio = isStudio(user)
  const [rows, art] = await Promise.all([listDeliverables(c.env, 'd.project_id = ?', [p.id]), covers(c.env)])
  const live = rows.filter((d) => !d.cancelled_at)
  const open = live.filter((d) => d.stage !== 'delivered')
  const delivered = live.filter((d) => d.stage === 'delivered')
  const gone = rows.filter((d) => d.cancelled_at)
  const complete = p.status === 'completed'
  const add = `/d/new?project=${p.single ? alone(p.client_id) : p.id}`
  const error = c.req.query('error')
  return c.html(
    <Layout title={p.name} user={user} at="/p">
      <main id="main">
        <div class="head">
          <div class="crumbs"><a href="/p">Projects</a>{studio && <a href={`/clients/${p.client_id}`}>{p.client_name}</a>}</div>
          <div class="head-row">
            <Title>{p.name}</Title>
            {studio && <a class="btn" href={add}><Icon name="plus" />New task</a>}
          </div>
          {p.single ? <p class="soft">Tasks for {p.client_name} that aren't part of a project.</p> : (
            <div class="row">
              {complete ? <Chip tone="green" icon="approved">Completed</Chip> : p.kind === 'retainer' && <Chip icon="folder">Retainer</Chip>}
              <ProjectDue p={p} />
              {!studio && <span class="small muted">{p.client_name}</span>}
            </div>
          )}
        </div>
        <div class="stack wide">
          {error && <div class="error" role="alert">{error}</div>}
          {!p.single && live.length > 0 && <Progress rows={live} />}
          {studio && !p.single && !complete && p.kind === 'retainer' && live.length > 0 && open.length === 0 && (
            <div class="card next t-green">
              <p class="eyebrow"><Icon name="approved" size={16} />Everything is delivered</p>
              <h3>Is this month finished?</h3>
              <form method="post" action={`/p/${p.id}/complete`}><button class="btn" type="submit"><Icon name="check" />Complete it</button></form>
            </div>
          )}
          {live.length === 0 && <div class="empty"><Icon name="task" size={28} /><p>No tasks yet. Add everything that has to be made for this.</p>{studio && <a class="btn" href={add}><Icon name="plus" />New task</a>}</div>}
          {open.length > 0 && <DeliverableRows rows={open} user={user} art={art} />}
          {delivered.length > 0 && (
            <section>
              <h2 class="stage-h t-green"><Icon name="delivered" size={20} />Delivered<span class="tally">{delivered.length}</span></h2>
              <DeliverableRows rows={delivered} user={user} art={art} />
            </section>
          )}
          {gone.length > 0 && <details><summary>Cancelled ({gone.length})</summary><DeliverableRows rows={gone} user={user} /></details>}
          {studio && !p.single && (
            <details>
              <summary>Edit project</summary>
              <form method="post" action={`/p/${p.id}`} class="card fields">
                <ProjectFields p={p} />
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
  await c.env.DB.prepare('UPDATE projects SET name = COALESCE(?, name), kind = ?, due_on = ? WHERE id = ? AND single = 0')
    .bind(str(f.name, 120), pick(f.kind, ['project', 'retainer'], 'project'), ymd(f.due_on), id).run()
  return c.redirect(`/p/${id}`)
})

/** Only once nothing in it is open, so work can't disappear into a finished project. */
projects.post('/:id/complete', requireStudio, async (c) => {
  const id = c.req.param('id')
  const r = await c.env.DB.prepare(
    `UPDATE projects SET status = 'completed' WHERE id = ? AND single = 0
       AND NOT EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = projects.id AND d.cancelled_at IS NULL AND d.stage != 'delivered')`,
  ).bind(id).run()
  return c.redirect(`/p/${id}${r.meta.changes ? '' : `?error=${encodeURIComponent('Some tasks are still open. Deliver, move or cancel them first.')}`}`)
})
