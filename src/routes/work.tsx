import { Hono } from 'hono'
import type { AppEnv, Deliverable, User } from '../types'
import { requireInternal, requireStudio } from '../auth'
import { isStudio } from '../access'
import { covers, getDeliverable, getTask, listDeliverables, logEvent } from '../data'
import { newId } from '../crypto'
import { Avatar, Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, Edge, edgeTone, FinalsNote, Person, StagePill, TYPE_ICON, TypeTile } from '../ui'
import { TakeButton, tellAssignee } from './tasks'
import { notify } from '../notify'
import { addDays, fmtDay, pick, str, today, TYPES, ymd } from '../util'

// ---------- Rows ----------

export const DeliverableRows = (props: { rows: Deliverable[]; user: User; showClient?: boolean; art?: Map<string, string> }) => (
  <ul class="list">
    {props.rows.map((d) => (
      <li>
        <Edge tone={edgeTone(d)} />
        <div class="wk">
          <div class="lead">{props.art?.has(d.id) ? <span class="tile art"><img src={`/files/${props.art.get(d.id)}`} alt="" loading="lazy" /></span> : <TypeTile type={d.type} />}</div>
          <div class="main">
            <a class="title" href={`/d/${d.id}`}>{d.title}</a>
            <div class="small muted">{props.showClient ? `${d.client_name} · ${d.project_name}` : TYPES[d.type] ?? 'Other'}</div>
            {isStudio(props.user) && <FinalsNote d={d} />}
          </div>
          <div class="meta">
            <span class="owner small soft">
              {!d.assignee_name && !d.external_name && isStudio(props.user) && !d.cancelled_at && (d.stage === 'todo' || d.stage === 'in_progress')
                ? <TakeButton href={`/d/${d.id}`} title={d.title} back={`/p/${d.project_id}`} />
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
  const [rows, art] = await Promise.all([listDeliverables(c.env, 'd.project_id = ?', [p.id]), covers(c.env)])
  const live = rows.filter((d) => !d.cancelled_at)
  const gone = rows.filter((d) => d.cancelled_at)
  return c.html(
    <Layout title={p.name} user={user}>
      <main id="main">
        <div class="head">
          <div class="crumbs">{isStudio(user) ? <><a href="/clients">Clients</a><a href={`/clients/${p.client_id}`}>{p.client_name}</a></> : <a href="/">Tasks</a>}</div>
          <div class="head-row">
            <Title>{p.name}</Title>
            {isStudio(user) && <a class="btn" href={`/d/new?project=${p.id}`}><Icon name="plus" />New task</a>}
          </div>
          <div class="row">
            <Chip icon="folder">{p.kind === 'retainer' ? 'Retainer' : 'Project'}</Chip>
            {p.status === 'completed' && <Chip tone="green" icon="approved">Completed</Chip>}
            {p.due_on && <span class="small muted"><Due d={{ due_on: p.due_on, stage: p.status === 'completed' ? 'delivered' : 'todo', cancelled_at: null }} /></span>}
          </div>
        </div>
        <div class="stack wide">
          {live.length ? <DeliverableRows rows={live} user={user} art={art} /> : <div class="empty"><p>No tasks yet. Each post, video or design the client approves is one task.</p></div>}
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
      <div><label for="brief">Description (team only)</label><textarea id="brief" name="brief" maxlength={5000}>{d.brief ?? ''}</textarea></div>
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

/** The picked project: a client's project, "studio" for work without a client, or nothing valid. */
const STUDIO = 'studio'

export const newDeliverable = new Hono<AppEnv>()

/** The one form for new work. With a client it becomes a deliverable they can review, without one a studio task. */
newDeliverable.get('/new', requireStudio, async (c) => {
  const user = c.get('user')!
  const [people, list] = await Promise.all([
    assigneeOptions(c.env),
    c.env.DB.prepare("SELECT p.id, p.name, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.status = 'active' ORDER BY c.name, p.name")
      .all<{ id: string; name: string; client: string }>().then((r) => r.results),
  ])
  const byClient = new Map<string, typeof list>()
  for (const p of list) byClient.set(p.client, [...(byClient.get(p.client) ?? []), p])
  const chosen = c.req.query('project')
  const quick: [string, string][] = [['Today', today()], ['Tomorrow', addDays(today(), 1)], ['In 3 days', addDays(today(), 3)], ['In a week', addDays(today(), 7)]]
  return c.html(
    <Layout title="New task" user={user} at="/">
      <main id="main" class="compose">
        <div class="head"><div class="crumbs"><a href="/">Tasks</a></div><Title>New task</Title></div>
        <form method="post" action="/d" class="compose-form" data-create>
          <div class="error" role="alert" hidden={!c.req.query('error')}>{c.req.query('error')}</div>
          <div class="card compose-main">
            <div><label for="title">What needs doing <span class="req">*</span></label><input id="title" class="big" name="title" required maxlength={160} placeholder="Eid campaign post" autofocus /></div>
            <div><label for="brief">Description</label><textarea id="brief" name="brief" maxlength={5000} rows={7} placeholder="What it's for, the size, the copy, links, anything that helps"></textarea></div>
            <div>
              <span class="label" id="files-l">Files</span>
              <div class="drop" data-pick>
                <Icon name="upload" size={22} /><strong>Drop files here or tap to choose</strong>References, photos, documents. The client never sees these.
                <input type="file" multiple aria-labelledby="files-l" />
              </div>
              <ul class="picked"></ul>
            </div>
          </div>
          <div class="card compose-side">
            <div>
              <label for="project_id">For <span class="req">*</span></label>
              <select id="project_id" name="project_id" required>
                <option value="" disabled selected={!chosen}>Choose a client or the studio</option>
                <option value={STUDIO} selected={chosen === STUDIO}>Studio (no client)</option>
                {[...byClient].map(([client, ps]) => (
                  <optgroup label={client}>{ps.map((p) => <option value={p.id} selected={p.id === chosen}>{client}: {p.name}</option>)}</optgroup>
                ))}
              </select>
              <p class="help">Client missing? <a href="/clients">Add a project for them</a> first.</p>
            </div>
            <fieldset class="types">
              <legend class="label">Type</legend>
              <div class="picks">
                {Object.entries(TYPES).map(([k, v]) => <label class="pick"><input type="radio" name="type" value={k} checked={k === 'static'} /><Icon name={TYPE_ICON[k] ?? 'file'} size={17} />{v}</label>)}
              </div>
            </fieldset>
            <fieldset>
              <legend class="label">Who does it</legend>
              <div class="picks">
                <label class="pick"><input type="radio" name="assignee_id" value="" checked /><Icon name="take" size={17} />Anyone can take it</label>
                {people.map((p) => <label class="pick has-av"><input type="radio" name="assignee_id" value={p.id} /><Avatar name={p.name} />{p.id === user.id ? 'Me' : p.name}</label>)}
                <label class="pick"><input type="radio" name="assignee_id" value="external" /><Icon name="person" size={17} />Someone else</label>
              </div>
              <div class="outside"><label for="external_name">Their name</label><input id="external_name" name="external_name" maxlength={80} /><p class="help">For someone without a login. You update the task for them.</p></div>
            </fieldset>
            <div>
              <label for="due_on">Due date</label>
              <div class="picks" data-dates>
                {quick.map(([label, date]) => <button class="pick" type="button" data-date={date} title={fmtDay(date)} aria-pressed="false">{label}</button>)}
              </div>
              <input id="due_on" name="due_on" type="date" />
            </div>
          </div>
          <div class="compose-end">
            <a class="btn ghost" href="/">Cancel</a>
            <button class="btn" type="submit"><Icon name="plus" />Create task</button>
          </div>
        </form>
      </main>
    </Layout>,
  )
})

newDeliverable.post('/', requireStudio, async (c) => {
  const user = c.get('user')!
  const f = await c.req.parseBody()
  // The form sends with JavaScript when there are files, so it can upload them once the task exists.
  const json = !!c.req.header('accept')?.startsWith('application/json')
  const done = (kind: 'deliverable' | 'task', id: string) => {
    const url = kind === 'task' ? `/t/${id}` : `/d/${id}`
    return json ? c.json({ [kind]: id, url }) : c.redirect(url)
  }
  const studio = f.project_id === STUDIO
  const project = !studio && str(f.project_id) ? await getProject(c.env, String(f.project_id)) : null
  if (!project && !studio) return json ? c.json({ error: 'Choose who this is for.' }, 404) : c.notFound()
  // "Anyone" wins over a name typed before changing your mind.
  const v = await readDetails(c.env, f.assignee_id === '' ? { ...f, external_name: '' } : f)
  if (!v.title) return json ? c.json({ error: 'Give it a title.' }, 400) : c.redirect(`/d/new?project=${project?.id ?? STUDIO}&error=${encodeURIComponent('Give it a title.')}`)

  if (!project) {
    const id = newId('t')
    await c.env.DB.prepare('INSERT INTO tasks (id, title, note, assignee_id, external_name, due_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, v.title, v.brief, v.assignee_id, v.external_name, v.due_on, user.id).run()
    if (v.assignee_id) tellAssignee(c, (await getTask(c.env, id))!)
    return done('task', id)
  }
  const id = newId('d')
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO deliverables (id, project_id, title, type, brief, due_on, assignee_id, external_name, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, project.id, v.title, v.type, v.brief, v.due_on, v.assignee_id, v.external_name, user.id),
    logEvent(c.env, id, user.name, 'created this task'),
  ])
  const d = await getDeliverable(c.env, id)
  if (d?.assignee_id) notify(c, d, ['assignee'], { subject: `New work: ${d.title}`, line: `${user.name} assigned you "${d.title}" for ${d.client_name}.` })
  return done('deliverable', id)
})
