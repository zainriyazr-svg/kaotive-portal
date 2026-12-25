import { Hono } from 'hono'
import type { AppEnv, Role } from '../types'
import { normEmail, requireOwner } from '../auth'
import { newId } from '../crypto'
import { Avatar, Layout, Title } from '../layout'
import { Chip } from '../ui'
import { isEmail, pick, ROLE_LABEL, str } from '../util'

const ROLES = ['team', 'reviewer', 'freelancer'] as const
const ROLE_HELP: Record<string, string> = {
  team: 'Team: all studio work. Can approve and send to clients. No finance.',
  reviewer: 'Reviewer: sees the work and leaves internal notes. Nothing else.',
  freelancer: 'Freelancer: only the work assigned to them.',
}

export const team = new Hono<AppEnv>()
team.use('*', requireOwner)

team.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, email, role, active, last_login FROM users WHERE role != 'client' ORDER BY active DESC, role = 'owner' DESC, name",
  ).all<{ id: string; name: string; email: string; role: Role; active: number; last_login: number | null }>()
  return c.html(
    <Layout title="Team" user={c.get('user')} at="/team">
      <main id="main" class="narrow">
        <div class="head"><Title>Team</Title><p class="lead">Everyone logs in with an email code. Freelancers without a login don't need to be here.</p></div>
        <div class="stack wide">
          {c.req.query('error') && <div class="error" role="alert">{c.req.query('error')}</div>}
          <ul class="list">
            {results.map((u) => (
              <li>
                <div class="wk simple roomy">
                  <div class="lead"><Avatar name={u.name} big /></div>
                  <div class="main"><strong>{u.name}</strong><div class="small muted">{u.email} · {u.last_login ? 'has logged in' : 'never logged in'}</div></div>
                  <div class="end">
                  {u.active ? <Chip>{ROLE_LABEL[u.role]}</Chip> : <Chip tone="red" icon="lock">No access</Chip>}
                  {u.role !== 'owner' ? (
                    <form method="post" action={`/team/${u.id}/${u.active ? 'off' : 'on'}`}><button class="btn ghost small" type="submit">{u.active ? 'Remove access' : 'Restore'}</button></form>
                  ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <form method="post" action="/team" class="card fields">
            <h2>Add someone</h2>
            <div class="grid2">
              <div><label for="name">Name</label><input id="name" name="name" required maxlength={80} /></div>
              <div><label for="email">Email</label><input id="email" name="email" type="email" required /></div>
            </div>
            <div>
              <label for="role">Role</label>
              <select id="role" name="role">{ROLES.map((r) => <option value={r}>{ROLE_LABEL[r]}</option>)}</select>
              {ROLES.map((r) => <p class="help">{ROLE_HELP[r]}</p>)}
            </div>
            <button class="btn" type="submit">Add to team</button>
          </form>
        </div>
      </main>
    </Layout>,
  )
})

team.post('/', async (c) => {
  const f = await c.req.parseBody()
  const back = (e: string) => c.redirect(`/team?error=${encodeURIComponent(e)}`)
  const email = normEmail(String(f.email ?? ''))
  const name = str(f.name, 80)
  if (!name || !isEmail(email)) return back('Enter a name and a valid email.')
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) return back(`${email} already has a login.`)
  await c.env.DB.prepare('INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, ?)').bind(newId('u'), email, name, pick(f.role, ROLES, 'freelancer')).run()
  return c.redirect('/team')
})

team.post('/:id/:state{on|off}', async (c) => {
  const { id, state } = c.req.param()
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET active = ? WHERE id = ? AND role IN ('team','reviewer','freelancer')").bind(state === 'on' ? 1 : 0, id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND user_id IN (SELECT id FROM users WHERE active = 0)").bind(id),
  ])
  return c.redirect('/team')
})
