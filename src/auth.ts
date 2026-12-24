import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { AppEnv, Env, User } from './types'
import { randomToken, sha256, sixDigitCode, timingSafeEqual } from './crypto'
import { sendEmail } from './email'
import { isInternal, isStudio } from './access'
import { now } from './util'

const CODE_TTL = 10 * 60          // 10 minutes
const RESEND_WAIT = 60            // 1 code per minute per email
const MAX_ATTEMPTS = 5
const SESSION_TTL = 30 * 24 * 3600 // 30 days
export const COOKIE = 'kp_session'

export const normEmail = (e: string) => e.trim().toLowerCase()

/** Sends a code if the email belongs to an active user. Always returns silently so
 *  the login page never reveals which emails have accounts. */
export async function requestCode(env: Env, rawEmail: string): Promise<string | void> {
  const email = normEmail(rawEmail)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return
  const user = await env.DB.prepare('SELECT id, name FROM users WHERE email = ? AND active = 1')
    .bind(email).first<{ id: string; name: string }>()
  if (!user) return

  const existing = await env.DB.prepare('SELECT sent_at FROM login_codes WHERE email = ?')
    .bind(email).first<{ sent_at: number }>()
  if (existing && now() - existing.sent_at < RESEND_WAIT) return

  const code = sixDigitCode()
  await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at,
       attempts = 0, sent_at = excluded.sent_at`,
  ).bind(email, await sha256(code), now() + CODE_TTL, now()).run()

  // Preview deploy only: demo accounts see their code on screen instead of by email.
  if (env.PREVIEW_CODES === 'true' && email.endsWith('@example.com')) return code

  await sendEmail(env, {
    to: email,
    subject: `${code} is your Kaotive code`,
    text: `Hi ${user.name},\n\nYour login code is ${code}. It expires in 10 minutes.\n\nIf you didn't ask for this, you can ignore this email.`,
    html: `<p>Hi ${escapeHtml(user.name)},</p><p>Your login code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in 10 minutes. If you didn't ask for this, you can ignore this email.</p>`,
  })
}

/** Checks a code; on success creates a session and returns its raw token. */
export async function verifyCode(env: Env, rawEmail: string, rawCode: string): Promise<string | null> {
  const email = normEmail(rawEmail)
  const code = rawCode.replace(/\D/g, '')
  const row = await env.DB.prepare('SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ?')
    .bind(email).first<{ code_hash: string; expires_at: number; attempts: number }>()
  if (!row || row.expires_at < now() || row.attempts >= MAX_ATTEMPTS) return null

  if (!timingSafeEqual(await sha256(code), row.code_hash)) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run()
    return null
  }

  const user = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND active = 1')
    .bind(email).first<{ id: string }>()
  if (!user) return null

  const token = randomToken()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), user.id, now() + SESSION_TTL),
    env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(now(), user.id),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
  ])
  return token
}

export function setSessionCookie(c: Context<AppEnv>, token: string) {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL,
  })
}

export async function logout(c: Context<AppEnv>) {
  const token = getCookie(c, COOKIE)
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
  deleteCookie(c, COOKIE, { path: '/' })
}

/** Loads the logged-in user (or null) on every request. */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE)
  let user: User | null = null
  if (token) {
    user = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.client_id FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    ).bind(await sha256(token), now()).first<User>()
  }
  c.set('user', user)
  await next()
}

/** Sends people to log in, then back to the page they wanted. */
function toLogin(c: Context<AppEnv>) {
  const url = new URL(c.req.url)
  const next = c.req.method === 'GET' && url.pathname !== '/' ? `?next=${encodeURIComponent(url.pathname)}` : ''
  return c.redirect(`/login${next}`)
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) return toLogin(c)
  await next()
}

/** Owner and team only. */
export const requireStudio: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) return toLogin(c)
  if (!isStudio(c.get('user'))) return c.notFound()
  await next()
}

/** Anyone on the Kaotive side. */
export const requireInternal: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) return toLogin(c)
  if (!isInternal(c.get('user'))) return c.notFound()
  await next()
}

export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) return toLogin(c)
  if (c.get('user')!.role !== 'owner') return c.notFound()
  await next()
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}
