import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { csrf } from 'hono/csrf'
import type { AppEnv } from './types'
import { Layout } from './layout'
import { loadUser, requireUser, requestCode, verifyCode, setSessionCookie, logout, normEmail } from './auth'

const app = new Hono<AppEnv>()

app.use('*', secureHeaders())
app.use('*', csrf())
app.use('*', loadUser)

// ---------- Login ----------
app.get('/login', (c) => {
  if (c.get('user')) return c.redirect('/')
  return c.html(
    <Layout title="Log in">
      <main>
        <h1>Kaotive Portal</h1>
        <p class="muted">Enter your email and we'll send you a 6-digit code. No password needed.</p>
        <form method="post" action="/login">
          <label for="email">Email</label>
          <input id="email" name="email" type="email" autocomplete="email" inputmode="email" required autofocus />
          <button type="submit">Send code</button>
        </form>
      </main>
    </Layout>,
  )
})

app.post('/login', async (c) => {
  const form = await c.req.parseBody()
  const email = normEmail(String(form.email ?? ''))
  try {
    await requestCode(c.env, email)
  } catch (err) {
    console.error('login email failed', err)
  }
  return c.redirect(`/verify?email=${encodeURIComponent(email)}`)
})

const VerifyPage = (props: { email: string; error?: string }) => (
  <Layout title="Enter code">
    <main>
      <h1>Check your email</h1>
      <p class="muted">If <strong>{props.email}</strong> has a Kaotive account, a code is on its way. It expires in 10 minutes.</p>
      {props.error && <div class="error">{props.error}</div>}
      <form method="post" action="/verify">
        <input type="hidden" name="email" value={props.email} />
        <label for="code">6-digit code</label>
        <input id="code" name="code" class="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength={7} required autofocus />
        <button type="submit">Log in</button>
      </form>
      <p class="muted" style="margin-top:16px"><a href="/login">Use a different email</a></p>
    </main>
  </Layout>
)

app.get('/verify', (c) => c.html(<VerifyPage email={c.req.query('email') ?? ''} />))

app.post('/verify', async (c) => {
  const form = await c.req.parseBody()
  const email = String(form.email ?? '')
  const token = await verifyCode(c.env, email, String(form.code ?? ''))
  if (!token) {
    return c.html(<VerifyPage email={email} error="That code didn't work or has expired. Try again or request a new one." />, 400)
  }
  setSessionCookie(c, token)
  return c.redirect('/')
})

app.post('/logout', async (c) => {
  await logout(c)
  return c.redirect('/login')
})

// ---------- Home (placeholder until weeks 1–2 screens land) ----------
app.get('/', requireUser, async (c) => {
  const user = c.get('user')!
  const isTeam = user.role !== 'client'
  const client = user.client_id
    ? await c.env.DB.prepare('SELECT name FROM clients WHERE id = ?').bind(user.client_id).first<{ name: string }>()
    : null
  return c.html(
    <Layout title="Home">
      <main class="wide">
        <header class="top">
          <div>
            <h1>Hi {user.name}</h1>
            <p class="muted">{isTeam ? 'Team dashboard' : `${client?.name ?? 'Your'} portal`}</p>
          </div>
          <form method="post" action="/logout" class="inline"><button type="submit">Log out</button></form>
        </header>
        <div class="card">
          {isTeam ? 'Clients, onboarding and tasks will appear here.' : 'Your files for review and approvals will appear here.'}
        </div>
      </main>
    </Layout>,
  )
})

app.get('/health', (c) => c.json({ ok: true }))

export default app
