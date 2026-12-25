import { Hono, type Context } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { trimTrailingSlash } from 'hono/trailing-slash'
import type { AppEnv, Env } from './types'
import { Layout, Title, type Brand } from './layout'
import { loadUser, requireUser, requestCode, verifyCode, setSessionCookie, logout, normEmail } from './auth'
import { safePath } from './util'
import { clients } from './routes/clients'
import { onboarding } from './routes/onboarding'
import { newDeliverable, projects } from './routes/work'
import { studioHome } from './routes/home'
import { tasks } from './routes/tasks'
import { deliverables } from './routes/deliverable'
import { clientHome } from './routes/client'
import { files } from './routes/files'
import { share } from './routes/share'
import { team } from './routes/team'
import { finance } from './routes/finance'
import { expenses } from './routes/expenses'
import { quick } from './routes/quick'
import { financeDaily } from './finance/daily'

const app = new Hono<AppEnv>()

const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"

app.use('*', trimTrailingSlash())
app.use('*', async (c, next) => {
  await next()
  if (!c.res.headers.has('Content-Security-Policy')) c.res.headers.set('Content-Security-Policy', CSP)
  if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'no-store')
})
app.use('*', secureHeaders())
app.use('*', csrf())
app.use('*', loadUser)

app.notFound((c) =>
  c.html(
    <Layout title="Not found" user={c.get('user')}>
      <main id="main" class="auth"><div class="head"><Title>Not found</Title><p class="lead">This page doesn't exist, or your login can't open it.</p></div><a class="btn" href="/">Go home</a></main>
    </Layout>,
    404,
  ),
)
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error(err)
  if (c.req.header('accept')?.includes('text/html')) {
    return c.html(
      <Layout title="Something went wrong">
        <main id="main" class="auth"><div class="head"><Title>Something went wrong</Title><p class="lead">Nothing was lost. Go back and try again.</p></div><a class="btn" href="/">Go home</a></main>
      </Layout>,
      500,
    )
  }
  return c.json({ error: 'Something went wrong. Try again.' }, 500)
})

/** One app, two names: studio.kaotive.com greets the team, portal.kaotive.com greets clients. */
const brandOf = (c: Context<AppEnv>): Brand => (c.env.STUDIO_URL !== c.env.PORTAL_URL && new URL(c.req.url).host === new URL(c.env.STUDIO_URL).host ? 'studio' : 'portal')

// ---------- Login ----------
app.get('/login', (c) => {
  const next = safePath(c.req.query('next'))
  if (c.get('user')) return c.redirect(next)
  return c.html(
    <Layout title="Log in" brand={brandOf(c)}>
      <main id="main" class="auth">
        <div class="head">
          <Title>Log in</Title>
          <p class="lead">Enter your email and we'll send you a 6-digit code. No password needed.</p>
        </div>
        <form method="post" action="/login" class="fields">
          <input type="hidden" name="next" value={next} />
          <div><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" inputmode="email" required autofocus /></div>
          <button class="btn block" type="submit">Send code</button>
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
  const q = new URLSearchParams({ email, next: safePath(form.next) })
  if (previewCode) q.set('demo', previewCode)
  return c.redirect(`/verify?${q}`)
})

const VerifyPage = (props: { email: string; next: string; brand: Brand; error?: string; demo?: string }) => (
  <Layout title="Enter code" brand={props.brand}>
    <main id="main" class="auth">
      <div class="head">
        <Title>Check your email</Title>
        <p class="lead">If <strong>{props.email}</strong> has a Kaotive account, a code is on its way. It works for 10 minutes.</p>
      </div>
      <form method="post" action="/verify" class="fields">
        {props.demo && <div class="notice">Preview mode: demo accounts don't get emails. Your code is <strong>{props.demo}</strong></div>}
        {props.error && <div class="error" role="alert">{props.error}</div>}
        <input type="hidden" name="email" value={props.email} />
        <input type="hidden" name="next" value={props.next} />
        <div><label for="code">6-digit code</label><input id="code" name="code" class="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength={7} required autofocus /></div>
        <button class="btn block" type="submit">Log in</button>
      </form>
      <p class="muted small" style="margin-top:20px"><a href={`/login?next=${encodeURIComponent(props.next)}`}>Use a different email</a></p>
    </main>
  </Layout>
)

app.get('/verify', (c) => {
  const demo = c.env.PREVIEW_CODES === 'true' ? c.req.query('demo')?.replace(/\D/g, '').slice(0, 6) : undefined
  return c.html(<VerifyPage email={c.req.query('email') ?? ''} next={safePath(c.req.query('next'))} brand={brandOf(c)} demo={demo} />)
})

app.post('/verify', async (c) => {
  const form = await c.req.parseBody()
  const email = String(form.email ?? '')
  const next = safePath(form.next)
  const token = await verifyCode(c.env, email, String(form.code ?? ''))
  if (!token) {
    return c.html(<VerifyPage email={email} next={next} brand={brandOf(c)} error="That code didn't work or has expired. Try again or request a new one." />, 400)
  }
  setSessionCookie(c, token)
  return c.redirect(next)
})

app.post('/logout', async (c) => {
  await logout(c)
  return c.redirect('/login')
})

// ---------- Pages ----------
app.get('/', requireUser, async (c) => {
  const user = c.get('user')!
  return c.html(user.role === 'client' ? await clientHome(c.env, user) : await studioHome(c.env, user, c.req.query()))
})
app.route('/clients', clients)
app.route('/onboarding', onboarding)
app.route('/p', projects)
app.route('/d', newDeliverable)
app.route('/d', deliverables)
app.route('/t', tasks)
app.route('/files', files)
app.route('/r', share)
app.route('/team', team)
app.route('/quick', quick)
app.route('/finance/expenses', expenses)
app.route('/finance', finance)

app.get('/health', (c) => c.json({ ok: true }))

export default {
  fetch: app.fetch,
  /** Runs every morning, see "triggers" in wrangler.jsonc. */
  scheduled: (_event, env, ctx) => ctx.waitUntil(financeDaily(env)),
} satisfies ExportedHandler<Env>
