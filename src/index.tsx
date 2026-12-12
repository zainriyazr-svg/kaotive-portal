import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { csrf } from 'hono/csrf'
import { trimTrailingSlash } from 'hono/trailing-slash'
import type { AppEnv } from './types'
import { Layout } from './layout'
import { loadUser, requireUser, requestCode, verifyCode, setSessionCookie, logout, normEmail } from './auth'
import { clients } from './routes/clients'
import { onboarding } from './routes/onboarding'

const app = new Hono<AppEnv>()

app.use('*', trimTrailingSlash())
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
  let previewCode: string | void = undefined
  try {
    previewCode = await requestCode(c.env, email)
  } catch (err) {
    console.error('login email failed', err)
  }
  const demo = previewCode ? `&demo=${previewCode}` : ''
  return c.redirect(`/verify?email=${encodeURIComponent(email)}${demo}`)
})

const VerifyPage = (props: { email: string; error?: string; demo?: string }) => (
  <Layout title="Enter code">
    <main>
      <h1>Check your email</h1>
      <p class="muted">If <strong>{props.email}</strong> has a Kaotive account, a code is on its way. It expires in 10 minutes.</p>
      {props.demo && <div class="notice">Preview mode: demo accounts don't get emails. Your code is <strong>{props.demo}</strong></div>}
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

app.get('/verify', (c) => {
  const demo = c.env.PREVIEW_CODES === 'true' ? c.req.query('demo')?.replace(/\D/g, '').slice(0, 6) : undefined
  return c.html(<VerifyPage email={c.req.query('email') ?? ''} demo={demo} />)
})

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

// ---------- Home ----------
app.get('/', requireUser, async (c) => {
  const user = c.get('user')!
  if (user.role !== 'client') return c.redirect('/clients')
  const row = await c.env.DB.prepare(
    `SELECT c.name, COALESCE(o.status,'not_started') AS status FROM clients c
     LEFT JOIN onboarding o ON o.client_id = c.id WHERE c.id = ?`,
  ).bind(user.client_id).first<{ name: string; status: string }>()
  const done = row?.status === 'submitted'
  return c.html(
    <Layout title="Home" user={user}>
      <main class="wide" style="max-width:640px">
        <h1>Hi {user.name}</h1>
        <p class="muted">{row?.name} on Kaotive</p>
        {!done ? (
          <div class="card">
            <h2>{row?.status === 'in_progress' ? 'Finish your onboarding' : 'Start your onboarding'}</h2>
            <p class="muted">A few questions about your business so we can get started. It takes about 10 minutes and you can save as you go.</p>
            <a class="btn" href="/onboarding">{row?.status === 'in_progress' ? 'Continue' : 'Start'}</a>
          </div>
        ) : (
          <div class="card">
            <h2>You're all set</h2>
            <p class="muted">Thanks for completing onboarding. Work for you to review and approve will show up here.</p>
            <a href="/onboarding">View your answers</a>
          </div>
        )}
      </main>
    </Layout>,
  )
})

app.route('/clients', clients)
app.route('/onboarding', onboarding)

app.get('/health', (c) => c.json({ ok: true }))

export default app
