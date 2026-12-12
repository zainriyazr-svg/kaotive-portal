import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { Layout } from '../layout'
import { requireTeam, normEmail } from '../auth'
import { newId } from '../crypto'
import { sectionsFor, VARIANT_LABEL, type Variant } from '../onboarding'

const MAX_REVIEWERS = 2
const VARIANTS: Variant[] = ['standard', 'light', 'international']
const STAGES = ['onboarding', 'active', 'paused', 'completed'] as const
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
  onboarding: Variant; stage: string; notes: string | null; created_at: number
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(String(v) as T) ? (String(v) as T) : fallback
const str = (v: unknown) => {
  const s = String(v ?? '').trim()
  return s === '' ? null : s.slice(0, 2000)
}

export const clients = new Hono<AppEnv>()
clients.use('*', requireTeam)

// ---------- List ----------
clients.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, c.onboarding, c.stage, COALESCE(o.status,'not_started') AS onb_status,
       (SELECT COUNT(*) FROM users u WHERE u.client_id = c.id) AS reviewers
     FROM clients c LEFT JOIN onboarding o ON o.client_id = c.id
     ORDER BY c.created_at DESC`,
  ).all<{ id: string; name: string; onboarding: Variant; stage: string; onb_status: string; reviewers: number }>()

  return c.html(
    <Layout title="Clients" user={c.get('user')}>
      <main class="wide">
        <div class="row">
          <h1>Clients</h1>
          <a class="btn" href="/clients/new">+ New client</a>
        </div>
        {results.length === 0 ? (
          <div class="card">No clients yet. Add your first one once they've agreed on WhatsApp.</div>
        ) : (
          <table style="margin-top:16px">
            <thead><tr><th>Client</th><th>Stage</th><th>Onboarding</th><th>Logins</th></tr></thead>
            <tbody>
              {results.map((r) => (
                <tr>
                  <td><a href={`/clients/${r.id}`}><strong>{r.name}</strong></a><div class="help" style="margin:0">{VARIANT_LABEL[r.onboarding]}</div></td>
                  <td><span class={`pill ${r.stage}`}>{r.stage}</span></td>
                  <td><span class={`pill ${r.onb_status}`}>{ONB_LABEL[r.onb_status]}</span></td>
                  <td>{r.reviewers}/{MAX_REVIEWERS}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
    </Layout>,
  )
})

// ---------- New ----------
const NewClientForm = (props: { error?: string; values?: Record<string, string> }) => {
  const v = props.values ?? {}
  return (
    <form method="post" action="/clients">
      {props.error && <div class="error">{props.error}</div>}
      <div class="card">
        <h2>Business</h2>
        <label for="name">Business or brand name <span class="req">*</span></label>
        <input id="name" name="name" required value={v.name} />
        <div class="grid2">
          <div><label for="contact_name">Contact person</label><input id="contact_name" name="contact_name" value={v.contact_name} /></div>
          <div><label for="phone">WhatsApp number</label><input id="phone" name="phone" value={v.phone} /></div>
        </div>
        <label for="onboarding">Onboarding type</label>
        <select id="onboarding" name="onboarding">
          {VARIANTS.map((x) => <option value={x} selected={v.onboarding === x}>{VARIANT_LABEL[x]}</option>)}
        </select>
        <p class="help" style="margin-top:6px">Light is a short form for small projects. International adds time zone, currency and billing details.</p>
      </div>
      <div class="card">
        <h2>Client logins</h2>
        <p class="muted">Up to 2 people who review and approve work. They log in with an email code. You can add them later too.</p>
        {[1, 2].map((n) => (
          <div class="grid2">
            <div><label for={`r${n}_name`}>Reviewer {n} name</label><input id={`r${n}_name`} name={`r${n}_name`} value={v[`r${n}_name`]} /></div>
            <div><label for={`r${n}_email`}>Reviewer {n} email</label><input id={`r${n}_email`} name={`r${n}_email`} type="email" value={v[`r${n}_email`]} /></div>
          </div>
        ))}
      </div>
      <button type="submit">Create client</button>
    </form>
  )
}

clients.get('/new', (c) =>
  c.html(
    <Layout title="New client" user={c.get('user')}>
      <main class="wide" style="max-width:640px">
        <p><a href="/clients">← Clients</a></p>
        <h1>New client</h1>
        <NewClientForm />
      </main>
    </Layout>,
  ),
)

clients.post('/', async (c) => {
  const f = (await c.req.parseBody()) as Record<string, string>
  const name = str(f.name)
  const reviewers = [1, 2]
    .map((n) => ({ name: str(f[`r${n}_name`]), email: str(f[`r${n}_email`]) }))
    .filter((r) => r.email)
    .map((r) => ({ name: r.name ?? r.email!.split('@')[0], email: normEmail(r.email!) }))

  const fail = (error: string) =>
    c.html(
      <Layout title="New client" user={c.get('user')}>
        <main class="wide" style="max-width:640px">
          <p><a href="/clients">← Clients</a></p>
          <h1>New client</h1>
          <NewClientForm error={error} values={f} />
        </main>
      </Layout>,
      400,
    )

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
  const [rev, soc, onb] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name, email, last_login FROM users WHERE client_id = ? ORDER BY created_at').bind(id),
    c.env.DB.prepare('SELECT * FROM social_accounts WHERE client_id = ? ORDER BY created_at').bind(id),
    c.env.DB.prepare('SELECT answers, status, submitted_at FROM onboarding WHERE client_id = ?').bind(id),
  ])
  const reviewers = rev.results as { id: string; name: string; email: string; last_login: number | null }[]
  const socials = soc.results as { id: string; platform: string; handle: string | null; url: string | null; access: string; notes: string | null }[]
  const o = (onb.results[0] as { answers: string; status: string; submitted_at: number | null } | undefined) ?? { answers: '{}', status: 'not_started', submitted_at: null }
  const answers = JSON.parse(o.answers) as Record<string, string>
  const saved = c.req.query('saved')
  const err = c.req.query('error')

  return c.html(
    <Layout title={client.name} user={c.get('user')}>
      <main class="wide">
        <p><a href="/clients">← Clients</a></p>
        <div class="row">
          <div>
            <h1>{client.name}</h1>
            <p class="muted">{VARIANT_LABEL[client.onboarding]} · <span class={`pill ${client.stage}`}>{client.stage}</span></p>
          </div>
        </div>
        {saved && <div class="notice">{saved === 'created' ? 'Client created.' : 'Saved.'}</div>}
        {err && <div class="error">{err}</div>}

        <div class="grid2">
          <form method="post" action={`/clients/${id}`} class="card">
            <h2>Details</h2>
            <label for="name">Business name</label><input id="name" name="name" required value={client.name} />
            <label for="contact_name">Contact person</label><input id="contact_name" name="contact_name" value={client.contact_name ?? ''} />
            <label for="phone">WhatsApp</label><input id="phone" name="phone" value={client.phone ?? ''} />
            <div class="grid2">
              <div>
                <label for="stage">Stage</label>
                <select id="stage" name="stage">{STAGES.map((s) => <option value={s} selected={client.stage === s}>{s}</option>)}</select>
              </div>
              <div>
                <label for="onboarding">Onboarding type</label>
                <select id="onboarding" name="onboarding">{VARIANTS.map((x) => <option value={x} selected={client.onboarding === x}>{VARIANT_LABEL[x]}</option>)}</select>
              </div>
            </div>
            <label for="notes">Internal notes (team only)</label>
            <textarea id="notes" name="notes">{client.notes ?? ''}</textarea>
            <button type="submit">Save details</button>
          </form>

          <div>
            <div class="card">
              <h2>Client logins ({reviewers.length}/{MAX_REVIEWERS})</h2>
              {reviewers.length === 0 && <p class="muted">No logins yet.</p>}
              {reviewers.map((r) => (
                <div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
                  <div><strong>{r.name}</strong><div class="help" style="margin:0">{r.email} · {r.last_login ? 'has logged in' : 'never logged in'}</div></div>
                  <form method="post" action={`/clients/${id}/reviewers/${r.id}/remove`} class="inline"><button type="submit">Remove</button></form>
                </div>
              ))}
              {reviewers.length < MAX_REVIEWERS && (
                <form method="post" action={`/clients/${id}/reviewers`}>
                  <div class="grid2">
                    <div><label for="rname">Name</label><input id="rname" name="name" /></div>
                    <div><label for="remail">Email</label><input id="remail" name="email" type="email" required /></div>
                  </div>
                  <button type="submit" class="secondary">Add login</button>
                </form>
              )}
            </div>

            <div class="card">
              <h2>Onboarding</h2>
              <p><span class={`pill ${o.status}`}>{ONB_LABEL[o.status]}</span>
                {o.submitted_at && <span class="muted"> on {new Date(o.submitted_at * 1000).toLocaleDateString('en-GB')}</span>}</p>
              {o.status === 'submitted' && (
                <form method="post" action={`/clients/${id}/onboarding/reopen`} class="inline"><button type="submit">Reopen so the client can edit</button></form>
              )}
            </div>
          </div>
        </div>

        <div class="card">
          <h2>Social and ad accounts</h2>
          <p class="muted">Records only. Never store passwords here: use Meta partner access, or Bitwarden for shared passwords.</p>
          {socials.length > 0 && (
            <table>
              <thead><tr><th>Platform</th><th>Account</th><th>Access</th><th></th></tr></thead>
              <tbody>
                {socials.map((s) => (
                  <tr>
                    <td>{PLATFORM_LABEL[s.platform]}</td>
                    <td>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.handle ?? s.url}</a> : s.handle}{s.notes && <div class="help" style="margin:0">{s.notes}</div>}</td>
                    <td>
                      <form method="post" action={`/clients/${id}/socials/${s.id}`} class="inline" style="display:flex;gap:6px">
                        <select name="access" style="padding:6px 8px;font-size:14px">{ACCESS.map((a) => <option value={a} selected={s.access === a}>{ACCESS_LABEL[a]}</option>)}</select>
                        <button type="submit">Save</button>
                      </form>
                    </td>
                    <td><form method="post" action={`/clients/${id}/socials/${s.id}/remove`} class="inline"><button type="submit">Remove</button></form></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <form method="post" action={`/clients/${id}/socials`}>
            <div class="grid2">
              <div><label for="platform">Platform</label><select id="platform" name="platform">{PLATFORMS.map((p) => <option value={p}>{PLATFORM_LABEL[p]}</option>)}</select></div>
              <div><label for="handle">Handle, page name or ad account ID</label><input id="handle" name="handle" /></div>
              <div><label for="url">Link</label><input id="url" name="url" type="url" /></div>
              <div><label for="snotes">Notes</label><input id="snotes" name="notes" /></div>
            </div>
            <button type="submit" class="secondary">Add account</button>
          </form>
        </div>

        <div class="card">
          <h2>Onboarding answers</h2>
          {Object.keys(answers).length === 0 ? <p class="muted">Nothing filled in yet.</p> : (
            sectionsFor(client.onboarding).filter((s) => s.questions.some((q) => answers[q.id])).map((s) => (
              <div style="margin-top:12px">
                <strong>{s.title}</strong>
                <dl>{s.questions.filter((q) => answers[q.id]).map((q) => (<><dt>{q.label}</dt><dd>{answers[q.id]}</dd></>))}</dl>
              </div>
            ))
          )}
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
  await c.env.DB.prepare('UPDATE clients SET name = ?, contact_name = ?, phone = ?, stage = ?, onboarding = ?, notes = ? WHERE id = ?')
    .bind(name, str(f.contact_name), str(f.phone), pick(f.stage, STAGES, 'onboarding'), pick(f.onboarding, VARIANTS, 'standard'), str(f.notes), id)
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

