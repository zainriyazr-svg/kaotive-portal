import { Hono, type Context } from 'hono'
import type { AppEnv, Deliverable, Task, User } from '../types'
import { requireInternal, requireStudio } from '../auth'
import { canSeeTask, canTickTask, isStudio } from '../access'
import { getDeliverable, getTask, listTasks, logEvent } from '../data'
import { newId } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, HoldChip, Person } from '../ui'
import { notify } from '../notify'
import { backTo, fmtTime, str, ymd } from '../util'
import { assigneeOptions, PersonFields, readPerson } from './work'

type People = { id: string; name: string; role: string }[]

export const TaskDue = (props: { t: Task }) => (
  <Due d={{ due_on: props.t.due_on, stage: props.t.done_at ? 'delivered' : 'todo', cancelled_at: props.t.cancelled_at }} />
)

/** A circle to tap when the task is done, and again to undo it. */
export const TickButton = (props: { t: Task; back: string }) => (
  <form method="post" action={`/t/${props.t.id}/${props.t.done_at ? 'reopen' : 'done'}`}>
    <input type="hidden" name="back" value={props.back} />
    <button class="tick" type="submit" title={props.t.done_at ? 'Reopen' : 'Mark done'} aria-label={`${props.t.done_at ? 'Reopen' : 'Mark done'}: ${props.t.title}`}><Icon name="check" size={16} /></button>
  </form>
)

export const TakeButton = (props: { href: string; title: string; back: string }) => (
  <form method="post" action={`${props.href}/take`}>
    <input type="hidden" name="back" value={props.back} />
    <button class="btn ghost small" type="submit" aria-label={`Assign to me: ${props.title}`}>Assign to me</button>
  </form>
)

const TaskFields = (props: { t?: Partial<Task>; people: People }) => {
  const t = props.t ?? {}
  return (
    <>
      <div><label for="t_title">Task <span class="req">*</span></label><input id="t_title" name="title" required maxlength={160} value={t.title} placeholder="Write the caption" /></div>
      <PersonFields id="t_" value={t} people={props.people} />
      <div><label for="t_due_on">Due date</label><input id="t_due_on" name="due_on" type="date" value={t.due_on ?? ''} /></div>
      <div><label for="t_note">Note</label><textarea id="t_note" name="note" maxlength={5000}>{t.note ?? ''}</textarea></div>
    </>
  )
}

/** The task list on a deliverable's page. */
export const TaskSection = (props: { d: Deliverable; tasks: Task[]; people: People; user: User }) => {
  const { d, tasks, people, user } = props
  const back = `/d/${d.id}#tasks`
  const done = tasks.filter((t) => t.done_at).length
  return (
    <section id="tasks">
      <div class="section-head"><h2>{user.role === 'freelancer' ? 'Your tasks' : 'Tasks'}</h2>{tasks.length > 0 && <span class="small muted nums">{done} of {tasks.length} done</span>}</div>
      {tasks.length > 0 ? (
        <ul class="list">
          {tasks.map((t) => (
            <li>
              <div class={`wk ${t.done_at ? 'is-done' : ''}`}>
                <div class="lead">{canTickTask(user, t) && !d.cancelled_at ? <TickButton t={t} back={back} /> : <span class="tick still"><Icon name="check" size={16} /></span>}</div>
                <div class="main"><a class="title" href={`/t/${t.id}`}>{t.title}</a>{t.note && <div class="small muted clip">{t.note}</div>}</div>
                <div class="meta">
                  <span class="owner small soft"><Person name={t.assignee_name ?? t.external_name} /></span>
                  <span class="when"><TaskDue t={t} /></span>
                </div>
                <div class="end">{!t.assignee_id && !t.external_name && isStudio(user) && !t.done_at && !d.cancelled_at && <TakeButton href={`/t/${t.id}`} title={t.title} back={back} />}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : <p class="small muted">Optional. Split bigger work into steps, like copy, design and animation. The client never sees these.</p>}
      {isStudio(user) && !d.cancelled_at && (
        <details class="adder">
          <summary><Icon name="plus" />Add a task</summary>
          <form method="post" action="/t" class="card fields">
            <input type="hidden" name="deliverable_id" value={d.id} />
            <input type="hidden" name="back" value={back} />
            <TaskFields people={people} />
            <button class="btn" type="submit">Add task</button>
          </form>
        </details>
      )}
    </section>
  )
}

export const tasks = new Hono<AppEnv>()
tasks.use('*', requireInternal)

type Ctx = Context<AppEnv>
async function load(c: Ctx): Promise<{ t: Task; user: User } | null> {
  const user = c.get('user')!
  const t = await getTask(c.env, c.req.param('id')!)
  return t && canSeeTask(user, t) ? { t, user } : null
}
const place = (t: Task) => (t.deliverable_title ? `${t.deliverable_title} (${t.client_name})` : 'the studio')

const tellAssignee = (c: Ctx, t: Task) =>
  notify(c, { id: '', client_id: '', assignee_id: t.assignee_id }, ['assignee'], {
    subject: `New task: ${t.title}`, line: `${c.get('user')!.name} gave you the task "${t.title}" for ${place(t)}.`, quote: t.note, path: `/t/${t.id}`,
  })

tasks.get('/new', requireStudio, async (c) => {
  const [people, work] = await Promise.all([
    assigneeOptions(c.env),
    c.env.DB.prepare(
      `SELECT d.id, d.title, c.name AS client FROM deliverables d JOIN projects p ON p.id = d.project_id JOIN clients c ON c.id = p.client_id
       WHERE d.cancelled_at IS NULL AND d.stage != 'delivered' ORDER BY c.name, d.title`,
    ).all<{ id: string; title: string; client: string }>().then((r) => r.results),
  ])
  const error = c.req.query('error')
  return c.html(
    <Layout title="New task" user={c.get('user')} at="/">
      <main id="main" class="narrow">
        <div class="head"><div class="crumbs"><a href="/">Work</a></div><Title>New task</Title></div>
        <form method="post" action="/t" class="card fields">
          {error && <div class="error" role="alert">{error}</div>}
          <div>
            <label for="deliverable_id">Part of</label>
            <select id="deliverable_id" name="deliverable_id">
              <option value="">Nothing, it's a studio task</option>
              {work.map((d) => <option value={d.id}>{d.client}: {d.title}</option>)}
            </select>
          </div>
          <TaskFields people={people} />
          <button class="btn" type="submit">Add task</button>
        </form>
      </main>
    </Layout>,
  )
})

tasks.post('/', requireStudio, async (c) => {
  const user = c.get('user')!
  const f = await c.req.parseBody()
  const did = str(f.deliverable_id)
  const d = did ? await getDeliverable(c.env, did) : null
  if (did && (!d || d.cancelled_at)) return c.notFound()
  const title = str(f.title, 160)
  if (!title) return c.redirect(backTo(f.back, '/t/new', { error: 'Give the task a name.' }))
  const who = await readPerson(c.env, f)
  const id = newId('t')
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO tasks (id, deliverable_id, title, note, assignee_id, external_name, due_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, d?.id ?? null, title, str(f.note, 5000), who.assignee_id, who.external_name, ymd(f.due_on), user.id),
    // Freelancers can read the activity list, so it never names a task.
    ...(d ? [logEvent(c.env, d.id, user.name, 'added a task')] : []),
  ])
  if (who.assignee_id) tellAssignee(c, (await getTask(c.env, id))!)
  return c.redirect(backTo(f.back, '/', { done: 'task' }))
})

tasks.get('/:id', async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { t, user } = x
  const studio = isStudio(user)
  const error = c.req.query('error')
  return c.html(
    <Layout title={t.title} user={user} at="/">
      <main id="main" class="narrow">
        <div class="head">
          <div class="crumbs"><a href="/">Work</a>{t.deliverable_id && <a href={`/d/${t.deliverable_id}`}>{t.deliverable_title}</a>}</div>
          <Title>{t.title}</Title>
          <div class="row">
            {t.done_at ? <Chip tone="green" icon="approved">Done</Chip> : t.hold ? <HoldChip hold={t.hold} /> : <Chip icon="todo">Task to do</Chip>}
            <span class="small soft"><Person name={t.assignee_name ?? t.external_name} /></span>
            <TaskDue t={t} />
            {t.client_name && <span class="small muted">{t.client_name}</span>}
          </div>
        </div>
        <div class="stack">
          {error && <div class="error" role="alert">{error}</div>}
          {c.req.query('done') === 'task' && <div class="notice" role="status">Task saved.</div>}
          {t.cancelled_at && <div class="error">The deliverable this belongs to was cancelled.</div>}
          {t.note && <div class="card"><h3>Note</h3><p class="pre soft">{t.note}</p></div>}
          <div class="row">
            {canTickTask(user, t) && (
              <form method="post" action={`/t/${t.id}/${t.done_at ? 'reopen' : 'done'}`}>
                <input type="hidden" name="back" value={t.done_at ? `/t/${t.id}` : '/'} />
                <button class={`btn ${t.done_at ? 'ghost' : ''}`} type="submit"><Icon name={t.done_at ? 'undo' : 'check'} />{t.done_at ? 'Reopen' : 'Mark done'}</button>
              </form>
            )}
            {studio && !t.done_at && !t.assignee_id && !t.external_name && (
              <form method="post" action={`/t/${t.id}/take`}><button class="btn ghost" type="submit">Assign to me</button></form>
            )}
            {t.done_at && <span class="small muted">Finished {fmtTime(t.done_at)}</span>}
          </div>
          {studio && (
            <div class="card">
              <details>
                <summary>Edit task</summary>
                <form method="post" action={`/t/${t.id}`} class="fields">
                  <TaskFields t={t} people={await assigneeOptions(c.env)} />
                  <button class="btn block" type="submit">Save task</button>
                </form>
              </details>
              <details>
                <summary>Delete task</summary>
                <form method="post" action={`/t/${t.id}/delete`} class="fields">
                  <p class="help" style="margin-top:0">This can't be undone. If the work is finished, mark it done instead.</p>
                  <button class="btn ghost block" type="submit">Delete it</button>
                </form>
              </details>
            </div>
          )}
        </div>
      </main>
    </Layout>,
  )
})

tasks.post('/:id', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const f = await c.req.parseBody()
  const at = `/t/${x.t.id}`
  const title = str(f.title, 160)
  if (!title) return c.redirect(backTo(null, at, { error: 'Give the task a name.' }))
  const who = await readPerson(c.env, f)
  await c.env.DB.prepare('UPDATE tasks SET title = ?, note = ?, due_on = ?, assignee_id = ?, external_name = ? WHERE id = ?')
    .bind(title, str(f.note, 5000), ymd(f.due_on), who.assignee_id, who.external_name, x.t.id).run()
  if (who.assignee_id && who.assignee_id !== x.t.assignee_id) tellAssignee(c, (await getTask(c.env, x.t.id))!)
  return c.redirect(backTo(null, at, { done: 'task' }))
})

tasks.post('/:id/take', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { back } = await c.req.parseBody()
  // Only succeeds while nobody has it, so two people tapping at once can't both get it.
  const r = await c.env.DB.prepare('UPDATE tasks SET assignee_id = ? WHERE id = ? AND assignee_id IS NULL AND external_name IS NULL AND done_at IS NULL')
    .bind(x.user.id, x.t.id).run()
  return c.redirect(backTo(back, `/t/${x.t.id}`, r.meta.changes ? {} : { error: 'Someone already has this one.' }))
})

tasks.post('/:id/:state{done|reopen}', async (c) => {
  const x = await load(c)
  if (!x || !canTickTask(x.user, x.t)) return c.notFound()
  const { t, user } = x
  const { back } = await c.req.parseBody()
  const done = c.req.param('state') === 'done'
  const r = await c.env.DB.prepare(
    done ? 'UPDATE tasks SET done_at = unixepoch(), done_by = ? WHERE id = ? AND done_at IS NULL' : 'UPDATE tasks SET done_at = NULL, done_by = NULL WHERE id = ? AND done_at IS NOT NULL',
  ).bind(...(done ? [user.id, t.id] : [t.id])).run()
  if (r.meta.changes && t.deliverable_id) await logEvent(c.env, t.deliverable_id, user.name, done ? 'finished a task' : 'reopened a task').run()
  return c.redirect(backTo(back, `/t/${t.id}`, done ? { ticked: t.id } : {}))
})

tasks.post('/:id/delete', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(x.t.id),
    ...(x.t.deliverable_id ? [logEvent(c.env, x.t.deliverable_id, x.user.name, 'deleted a task')] : []),
  ])
  return c.redirect(backTo(null, x.t.deliverable_id ? `/d/${x.t.deliverable_id}#tasks` : '/', { done: 'removed' }))
})

/** Open tasks for the dashboard. */
export const openTasks = (env: AppEnv['Bindings'], user: User) =>
  listTasks(env, 't.done_at IS NULL AND d.cancelled_at IS NULL').then((r) => r.filter((t) => canSeeTask(user, t)))
