import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { Layout, Title } from '../layout'
import { requireUser } from '../auth'
import { newId } from '../crypto'
import { questionsFor, sectionsFor, type Question, type Variant } from '../onboarding'

export const onboarding = new Hono<AppEnv>()
onboarding.use('*', requireUser)

type State = { variant: Variant; clientName: string; answers: Record<string, string>; status: string }

async function load(c: { env: AppEnv['Bindings'] }, clientId: string): Promise<State | null> {
  const row = await c.env.DB.prepare(
    `SELECT c.name, c.onboarding, COALESCE(o.answers,'{}') AS answers, COALESCE(o.status,'not_started') AS status
     FROM clients c LEFT JOIN onboarding o ON o.client_id = c.id WHERE c.id = ?`,
  ).bind(clientId).first<{ name: string; onboarding: Variant; answers: string; status: string }>()
  if (!row) return null
  return { variant: row.onboarding, clientName: row.name, answers: JSON.parse(row.answers), status: row.status }
}

const Field = (props: { q: Question; value: string; locked: boolean }) => {
  const { q, value, locked } = props
  const id = `q_${q.id}`
  return (
    <div>
      <label for={id}>{q.label} {q.required && <span class="req">*</span>}</label>
      {q.help && <p class="help">{q.help}</p>}
      {q.type === 'textarea' ? (
        <textarea id={id} name={q.id} disabled={locked}>{value}</textarea>
      ) : q.type === 'select' ? (
        <select id={id} name={q.id} disabled={locked}>
          <option value="">Choose…</option>
          {q.options!.map((o) => <option value={o} selected={value === o}>{o}</option>)}
        </select>
      ) : (
        <input id={id} name={q.id} type={q.type === 'url' ? 'url' : q.type === 'date' ? 'date' : 'text'} value={value} disabled={locked} />
      )}
    </div>
  )
}

const Page = (props: { c: any; s: State; error?: string; saved?: boolean }) => {
  const { s } = props
  const locked = s.status === 'submitted'
  return (
    <Layout title="About you" user={props.c.get('user')} at="/onboarding">
      <main id="main" class="narrow">
        <div class="head">
          <Title>{locked ? 'Your answers' : 'Welcome to Kaotive'}</Title>
          <p class="lead">
            {locked
              ? "Thanks! We've got your answers. If something changes, message us on WhatsApp and we'll reopen this form."
              : 'Tell us about your business so we can get started. You can save and come back any time. Fields marked * are required.'}
          </p>
        </div>
        <form method="post" action="/onboarding" class="stack">
          {props.error && <div class="error" role="alert">{props.error}</div>}
          {props.saved && <div class="notice" role="status">Saved. You can come back and finish later.</div>}
          {sectionsFor(s.variant).map((sec) => (
            <section class="card fields">
              <h2>{sec.title}</h2>
              {sec.intro && <p class="help">{sec.intro}</p>}
              {sec.questions.map((q) => <Field q={q} value={s.answers[q.id] ?? ''} locked={locked} />)}
            </section>
          ))}
          {!locked && (
            <div class="row">
              <button class="btn" type="submit" name="action" value="submit">Submit</button>
              <button class="btn ghost" type="submit" name="action" value="save">Save for later</button>
            </div>
          )}
        </form>
      </main>
    </Layout>
  )
}

function clientIdOf(c: any): string | null {
  const u = c.get('user')
  return u?.role === 'client' ? u.client_id : null
}

onboarding.get('/', async (c) => {
  const cid = clientIdOf(c)
  if (!cid) return c.redirect('/clients')
  const s = await load(c, cid)
  if (!s) return c.notFound()
  return c.html(<Page c={c} s={s} saved={c.req.query('saved') === '1'} />)
})

onboarding.post('/', async (c) => {
  const cid = clientIdOf(c)
  if (!cid) return c.redirect('/clients')
  const s = await load(c, cid)
  if (!s) return c.notFound()
  if (s.status === 'submitted') return c.redirect('/onboarding')

  const f = (await c.req.parseBody()) as Record<string, string>
  const questions = questionsFor(s.variant)
  const answers: Record<string, string> = {}
  for (const q of questions) {
    const v = String(f[q.id] ?? '').trim().slice(0, 4000)
    if (!v) continue
    if (q.type === 'select' && !q.options!.includes(v)) continue
    answers[q.id] = v
  }
  const submit = f.action === 'submit'

  if (submit) {
    const missing = questions.filter((q) => q.required && !answers[q.id])
    const badUrl = questions.filter((q) => q.type === 'url' && answers[q.id] && !/^https?:\/\//i.test(answers[q.id]))
    if (missing.length || badUrl.length) {
      const msg = missing.length
        ? `Please fill in: ${missing.map((q) => q.label).join(', ')}.`
        : `Links must start with https:// (${badUrl.map((q) => q.label).join(', ')}).`
      return c.html(<Page c={c} s={{ ...s, answers }} error={msg} />, 400)
    }
  }

  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO onboarding (client_id, answers, status, submitted_at, updated_at) VALUES (?, ?, ?, ?, unixepoch())
       ON CONFLICT(client_id) DO UPDATE SET answers = excluded.answers, status = excluded.status,
         submitted_at = excluded.submitted_at, updated_at = unixepoch()`,
    ).bind(cid, JSON.stringify(answers), submit ? 'submitted' : 'in_progress', submit ? Math.floor(Date.now() / 1000) : null),
  ]

  if (submit) {
    // Copy social answers into account records (skip ones the team already has).
    for (const q of questions.filter((q) => q.social && answers[q.id])) {
      const v = answers[q.id]
      const isUrl = /^https?:\/\//i.test(v)
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO social_accounts (id, client_id, platform, handle, url, notes)
           SELECT ?, ?, ?, ?, ?, 'From onboarding'
           WHERE NOT EXISTS (SELECT 1 FROM social_accounts WHERE client_id = ? AND platform = ? AND (handle = ? OR url = ?))`,
        ).bind(newId('s'), cid, q.social!, isUrl ? null : v, isUrl ? v : null, cid, q.social!, v, v),
      )
    }
    if (answers.contact_name || answers.whatsapp) {
      stmts.push(
        c.env.DB.prepare('UPDATE clients SET contact_name = COALESCE(contact_name, ?), phone = COALESCE(phone, ?) WHERE id = ?')
          .bind(answers.contact_name ?? null, answers.whatsapp ?? null, cid),
      )
    }
  }

  await c.env.DB.batch(stmts)
  return c.redirect(submit ? '/' : '/onboarding?saved=1')
})
