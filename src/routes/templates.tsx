import { Hono } from 'hono'
import type { AppEnv, Env } from '../types'
import { requireStudio } from '../auth'
import { newId } from '../crypto'
import { Layout, Title } from '../layout'
import { Icon } from '../icons'
import { pick, str, TYPES } from '../util'

export type TemplateTask = { title: string; type: string }
export type Template = { id: string; name: string; kind: 'project' | 'retainer'; tasks: TemplateTask[] }
type Row = Omit<Template, 'tasks'> & { tasks: string }

/** The most tasks one template can fill in. */
export const MAX_TASKS = 30
const read = (r: Row): Template => ({ ...r, tasks: JSON.parse(r.tasks) as TemplateTask[] })

export const listTemplates = (env: Env) =>
  env.DB.prepare('SELECT id, name, kind, tasks FROM project_templates ORDER BY created_at, rowid').all<Row>().then((r) => r.results.map(read))
export const getTemplate = (env: Env, id: string) =>
  env.DB.prepare('SELECT id, name, kind, tasks FROM project_templates WHERE id = ?').bind(id).first<Row>().then((r) => r && read(r))

export const templates = new Hono<AppEnv>()
templates.use('*', requireStudio)

templates.get('/', async (c) => {
  const list = await listTemplates(c.env)
  return c.html(
    <Layout title="Templates" user={c.get('user')} at="/p">
      <main id="main">
        <div class="head">
          <div class="crumbs"><a href="/p">Projects</a></div>
          <div class="head-row"><Title>Templates</Title><a class="btn" href="/p/templates/new"><Icon name="plus" />New template</a></div>
          <p class="soft">The usual tasks for each kind of project. Tap one to change it.</p>
        </div>
        {list.length === 0 ? <div class="empty"><Icon name="layers" size={28} /><p>No templates yet.</p></div> : (
          <ul class="cards">
            {list.map((t) => (
              <li class="ccard pcard">
                <div><a class="title" href={`/p/templates/${t.id}`}>{t.name}</a><p class="small muted">{t.tasks.length} {t.tasks.length === 1 ? 'task' : 'tasks'}{t.kind === 'retainer' && ' · Retainer month'}</p></div>
                <p class="small soft">{t.tasks.map((x) => x.title).join(', ')}</p>
              </li>
            ))}
          </ul>
        )}
      </main>
    </Layout>,
  )
})

const Editor = (props: { t?: Template }) => {
  const { t } = props
  const spare = Math.min(t ? 3 : 6, MAX_TASKS - (t?.tasks.length ?? 0))
  const rows: TemplateTask[] = [...(t?.tasks ?? []), ...Array.from({ length: spare }, () => ({ title: '', type: 'static' }))]
  return (
    <form method="post" action={`/p/templates/${t?.id ?? 'new'}`} class="card fields">
      <div class="grid2">
        <div><label for="name">Name <span class="req">*</span></label><input id="name" name="name" required maxlength={60} value={t?.name} placeholder="Website" /></div>
        <div><label for="kind">For</label><select id="kind" name="kind"><option value="project">A project</option><option value="retainer" selected={t?.kind === 'retainer'}>A retainer month</option></select></div>
      </div>
      <fieldset>
        <legend class="label">Tasks</legend>
        <ol class="t-rows">
          {rows.map((x, i) => (
            <li>
              <input name="title" maxlength={160} value={x.title} aria-label={`Task ${i + 1}`} placeholder={x.title ? undefined : 'Another task'} />
              <select name="type" aria-label={`Type of task ${i + 1}`}>{Object.entries(TYPES).map(([k, v]) => <option value={k} selected={k === x.type}>{v}</option>)}</select>
            </li>
          ))}
        </ol>
        <p class="help">Empty a line to remove it. Save to get more empty lines.</p>
      </fieldset>
      <button class="btn" type="submit">Save template</button>
    </form>
  )
}

templates.get('/:id', async (c) => {
  const id = c.req.param('id')
  const t = id === 'new' ? undefined : await getTemplate(c.env, id)
  if (t === null) return c.notFound()
  const error = c.req.query('error')
  return c.html(
    <Layout title={t?.name ?? 'New template'} user={c.get('user')} at="/p">
      <main id="main" class="narrow">
        <div class="head"><div class="crumbs"><a href="/p">Projects</a><a href="/p/templates">Templates</a></div><Title>{t?.name ?? 'New template'}</Title></div>
        <div class="stack">
          {error && <div class="error" role="alert">{error}</div>}
          {c.req.query('done') && <div class="notice" role="status">Saved. Projects you already started stay as they are.</div>}
          <Editor t={t} />
          {t && (
            <details>
              <summary>Delete template</summary>
              <form method="post" action={`/p/templates/${t.id}/delete`} class="card fields">
                <p class="help" style="margin-top:0">Projects made from it keep their tasks.</p>
                <button class="btn ghost" type="submit">Delete it</button>
              </form>
            </details>
          )}
        </div>
      </main>
    </Layout>,
  )
})

templates.post('/:id', async (c) => {
  const id = c.req.param('id')
  const f = await c.req.parseBody({ all: true })
  const many = (v: unknown) => (Array.isArray(v) ? v : [v])
  const types = many(f.type)
  const tasks = many(f.title)
    .map((x, i) => ({ title: str(x, 160), type: pick(types[i], Object.keys(TYPES), 'other') }))
    .filter((x): x is TemplateTask => x.title !== null).slice(0, MAX_TASKS)
  const name = str(f.name, 60)
  if (!name || !tasks.length) return c.redirect(`/p/templates/${id}?error=${encodeURIComponent('Give it a name and at least one task.')}`)
  const kind = pick(f.kind, ['project', 'retainer'], 'project')
  const to = id === 'new' ? newId('pt') : id
  const r = id === 'new'
    ? await c.env.DB.prepare('INSERT INTO project_templates (id, name, kind, tasks) VALUES (?, ?, ?, ?)').bind(to, name, kind, JSON.stringify(tasks)).run()
    : await c.env.DB.prepare('UPDATE project_templates SET name = ?, kind = ?, tasks = ? WHERE id = ?').bind(name, kind, JSON.stringify(tasks), id).run()
  return r.meta.changes ? c.redirect(`/p/templates/${to}?done=1`) : c.notFound()
})

templates.post('/:id/delete', async (c) => {
  await c.env.DB.prepare('DELETE FROM project_templates WHERE id = ?').bind(c.req.param('id')).run()
  return c.redirect('/p/templates')
})
