import { Hono, type Context } from 'hono'
import type { AppEnv, Deliverable, Task, User } from '../types'
import { requireInternal, requireStudio } from '../auth'
import { canDeleteTaskFile, canSeeTask, canTickTask, isStudio } from '../access'
import { getDeliverable, getTask, listTasks, logEvent, taskFiles } from '../data'
import { newId } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { Chip, Due, Person } from '../ui'
import { notify } from '../notify'
import { removeFile } from '../storage'
import { backTo, fmtTime, str, ymd } from '../util'
import { assigneeOptions, PersonFields, readPerson } from './work'
import { FileCard } from './deliverable'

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
    <button class="btn small" type="submit" aria-label={`Take it: ${props.title}`}><Icon name="take" size={16} />Take it</button>
  </form>
)

const TaskFields = (props: { t?: Partial<Task>; people: People }) => {
  const t = props.t ?? {}
  return (
    <>
      <div><label for="t_title">What needs doing <span class="req">*</span></label><input id="t_title" name="title" required maxlength={160} value={t.title} placeholder="Write the caption" /></div>
      <PersonFields id="t_" value={t} people={props.people} />
      <div><label for="t_due_on">Due date</label><input id="t_due_on" name="due_on" type="date" value={t.due_on ?? ''} /></div>
      <div><label for="t_note">Description</label><textarea id="t_note" name="note" maxlength={5000}>{t.note ?? ''}</textarea></div>
    </>
  )
}

const StepText = (props: { t: Task }) => {
  const { t } = props
  const name = t.assignee_name ?? t.external_name
  return (
    <>
      <span class="title">{t.title}</span>
      {t.due_on && !t.done_at && <TaskDue t={t} />}
      {name && <Person name={name} compact />}
    </>
  )
}

/**
 * Steps: an optional checklist inside a task. Type a line and press Enter, or paste a whole list.
 * A person and a date are there for the few steps that need them, behind a tap.
 */
export const StepSection = (props: { d: Deliverable; steps: Task[]; people: People; user: User }) => {
  const { d, steps, people, user } = props
  const back = `/d/${d.id}#steps`
  const edit = isStudio(user) && !d.cancelled_at
  const done = steps.filter((t) => t.done_at).length
  const Add = () => (
    <form method="post" action="/t" class="add-step">
      <input type="hidden" name="deliverable_id" value={d.id} /><input type="hidden" name="back" value={back} />
      <Icon name="plus" /><textarea name="title" rows={1} required maxlength={4000} aria-label="Add a step" placeholder="Add a step" enterkeyhint="done" data-enter></textarea>
      <button class="btn ghost small" type="submit">Add</button>
    </form>
  )
  if (!steps.length) {
    return !edit ? null : (
      <details id="steps" class="adder steps-none">
        <summary><Icon name="plus" />Add steps</summary>
        <div class="card steps"><Add /><p class="help">Optional, for your team only. Type one and press Enter, or paste a list.</p></div>
      </details>
    )
  }
  return (
    <section id="steps" class="card steps">
      <div class="section-head"><h3>{user.role === 'freelancer' ? 'Your steps' : 'Steps'}</h3><span class="small muted nums">{done} of {steps.length} done</span></div>
      <ul>
        {steps.map((t) => (
          <li class={t.done_at ? 'is-done' : ''}>
            {canTickTask(user, t) && !d.cancelled_at ? <TickButton t={t} back={back} /> : <span class="tick still"><Icon name="check" size={16} /></span>}
            {!edit ? <div class="line"><StepText t={t} /></div> : (
              <details name="step">
                <summary class="line"><StepText t={t} /></summary>
                <form method="post" action={`/t/${t.id}`} class="fields">
                  <input type="hidden" name="back" value={back} />
                  <div><label for={`s_${t.id}`}>Step</label><input id={`s_${t.id}`} name="title" required maxlength={160} value={t.title} /></div>
                  <div>
                    <label for={`w_${t.id}`}>Who</label>
                    <select id={`w_${t.id}`} name="assignee_id">
                      <option value="">Whoever has the task</option>
                      {people.map((p) => <option value={p.id} selected={p.id === t.assignee_id}>{p.name}{p.role === 'freelancer' ? ' (freelancer)' : ''}</option>)}
                    </select>
                  </div>
                  <div><label for={`y_${t.id}`}>Due date</label><input id={`y_${t.id}`} type="date" name="due_on" value={t.due_on ?? ''} /></div>
                  <div class="row">
                    <button class="btn small" type="submit">Save</button>
                    {!t.done_at && <button class="btn ghost small" type="submit" formaction={`/t/${t.id}/split`} formnovalidate>Make it a task</button>}
                    <button class="btn quiet small" type="submit" formaction={`/t/${t.id}/delete`} formnovalidate>Delete</button>
                  </div>
                </form>
              </details>
            )}
          </li>
        ))}
      </ul>
      {edit && <Add />}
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

export const tellAssignee = (c: Ctx, t: Task) =>
  notify(c, { id: '', client_id: '', assignee_id: t.assignee_id }, ['assignee'], {
    subject: `New task: ${t.title}`, line: `${c.get('user')!.name} gave you the task "${t.title}" for ${place(t)}.`, quote: t.note, path: `/t/${t.id}`,
  })

// There is one form for everything new. This keeps old links working.
tasks.get('/new', requireStudio, (c) => c.redirect('/d/new'))

tasks.post('/', requireStudio, async (c) => {
  const user = c.get('user')!
  const f = await c.req.parseBody()
  const did = str(f.deliverable_id)
  const d = did ? await getDeliverable(c.env, did) : null
  if (did && (!d || d.cancelled_at)) return c.notFound()
  // Steps can come as a pasted list, one on each line, with or without bullets.
  const lines = (str(f.title, 4000) ?? '').split('\n').map((x) => str(d ? x.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, '') : x, 160)).filter((x) => x !== null)
  const titles = d ? lines.slice(0, 30) : lines.slice(0, 1)
  if (!titles.length) return c.redirect(backTo(f.back, '/d/new', { error: 'Give the task a name.' }))
  const who = await readPerson(c.env, f)
  const made = titles.map((title) => ({ id: newId('t'), title }))
  await c.env.DB.batch([
    ...made.map(({ id, title }) => c.env.DB.prepare('INSERT INTO tasks (id, deliverable_id, title, note, assignee_id, external_name, due_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, d?.id ?? null, title, str(f.note, 5000), who.assignee_id, who.external_name, ymd(f.due_on), user.id)),
    // Freelancers can read the activity list, so it never names a task.
    ...(d ? [logEvent(c.env, d.id, user.name, made.length === 1 ? 'added a step' : `added ${made.length} steps`)] : []),
  ])
  if (who.assignee_id) tellAssignee(c, (await getTask(c.env, made[0].id))!)
  return c.redirect(backTo(f.back, '/', { done: 'task' }))
})

tasks.get('/:id', async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { t, user } = x
  if (t.deliverable_id) return c.redirect(`/d/${t.deliverable_id}#steps`) // a step lives on its task's page
  const studio = isStudio(user)
  const files = await taskFiles(c.env, t.id)
  const error = c.req.query('error')
  return c.html(
    <Layout title={t.title} user={user} at="/">
      <main id="main" class="narrow">
        <div class="head">
          <div class="crumbs"><a href="/">Tasks</a></div>
          <Title>{t.title}</Title>
          <div class="row">
            {t.done_at ? <Chip tone="green" icon="approved">Done</Chip> : <Chip icon="todo">To do</Chip>}
            <span class="small soft"><Person name={t.assignee_name ?? t.external_name} /></span>
            <TaskDue t={t} />
          </div>
        </div>
        <div class="stack">
          {error && <div class="error" role="alert">{error}</div>}
          {c.req.query('done') === 'task' && <div class="notice" role="status">Task saved.</div>}
          {t.note && <div class="card"><h3>Description</h3><p class="pre soft">{t.note}</p></div>}
          <div class="row">
            {canTickTask(user, t) && (
              <form method="post" action={`/t/${t.id}/${t.done_at ? 'reopen' : 'done'}`}>
                <input type="hidden" name="back" value={t.done_at ? `/t/${t.id}` : '/'} />
                <button class={`btn ${t.done_at ? 'ghost' : ''}`} type="submit"><Icon name={t.done_at ? 'undo' : 'check'} />{t.done_at ? 'Reopen' : 'Mark done'}</button>
              </form>
            )}
            {studio && !t.done_at && !t.assignee_id && !t.external_name && (
              <form method="post" action={`/t/${t.id}/take`}><button class="btn ghost" type="submit"><Icon name="take" />Take it</button></form>
            )}
            {t.done_at && <span class="small muted">Finished {fmtTime(t.done_at)}</span>}
          </div>
          {canTickTask(user, t) && (
            <FileCard title="Files" help="References, documents, anything needed to get it done." files={files} task={t.id} canDelete={(f) => canDeleteTaskFile(user, t, f)} upload="working" />
          )}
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
  const at = x.t.deliverable_id ? `/d/${x.t.deliverable_id}#steps` : `/t/${x.t.id}`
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
  if (r.meta.changes && t.deliverable_id) await logEvent(c.env, t.deliverable_id, user.name, done ? 'finished a step' : 'reopened a step').run()
  return c.redirect(backTo(back, `/t/${t.id}`, done ? { ticked: t.id } : {}))
})

/** A step that turned out bigger becomes a task of its own, next to the one it was in. With no name on it, it stays with whoever had that task. */
tasks.post('/:id/split', requireStudio, async (c) => {
  const x = await load(c)
  if (!x || !x.t.deliverable_id || x.t.cancelled_at || x.t.done_at) return c.notFound()
  const { t, user } = x
  const id = newId('d')
  // Copied and removed together, so tapping twice can't make two.
  const [made] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deliverables (id, project_id, title, type, brief, due_on, assignee_id, external_name, created_by)
       SELECT ?, d.project_id, t.title, d.type, t.note, t.due_on,
         IIF(t.external_name IS NULL, COALESCE(t.assignee_id, d.assignee_id), NULL), IIF(t.assignee_id IS NULL, COALESCE(t.external_name, IIF(d.assignee_id IS NULL, d.external_name, NULL)), NULL), ? FROM tasks t JOIN deliverables d ON d.id = t.deliverable_id WHERE t.id = ?`,
    ).bind(id, user.id, t.id),
    c.env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(t.id),
  ])
  if (!made.meta.changes) return c.notFound()
  await c.env.DB.batch([logEvent(c.env, id, user.name, 'created this task from a step'), logEvent(c.env, t.deliverable_id!, user.name, 'turned a step into its own task')])
  return c.redirect(`/d/${id}`)
})

tasks.post('/:id/delete', requireStudio, async (c) => {
  const x = await load(c)
  if (!x) return c.notFound()
  const { results: kept } = await c.env.DB.prepare('SELECT storage_key, upload_id FROM files WHERE task_id = ?').bind(x.t.id).all<{ storage_key: string; upload_id: string | null }>()
  for (const f of kept) await removeFile(c.env, f.storage_key, f.upload_id)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(x.t.id),
    ...(x.t.deliverable_id ? [logEvent(c.env, x.t.deliverable_id, x.user.name, 'deleted a step')] : []),
  ])
  return c.redirect(backTo(null, x.t.deliverable_id ? `/d/${x.t.deliverable_id}#steps` : '/', { done: 'removed' }))
})

/** Open studio tasks, and open steps on client work, for the dashboard. */
export const openTasks = (env: AppEnv['Bindings'], user: User) =>
  listTasks(env, 't.done_at IS NULL AND d.cancelled_at IS NULL').then((r) => r.filter((t) => canSeeTask(user, t)))
