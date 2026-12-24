import type { Context } from 'hono'
import type { AppEnv, Deliverable, Env } from './types'
import { escapeHtml } from './auth'
import { sendEmail } from './email'

type Person = { id: string; email: string; name: string; role: string }

const studioPeople = (env: Env) =>
  env.DB.prepare("SELECT id, email, name, role FROM users WHERE active = 1 AND role IN ('owner','team')").all<Person>().then((r) => r.results)
const clientPeople = (env: Env, clientId: string) =>
  env.DB.prepare("SELECT id, email, name, role FROM users WHERE active = 1 AND role = 'client' AND client_id = ?").bind(clientId).all<Person>().then((r) => r.results)
const assignee = (env: Env, d: Pick<Deliverable, 'assignee_id'>) =>
  env.DB.prepare("SELECT id, email, name, role FROM users WHERE active = 1 AND role != 'client' AND id = ?").bind(d.assignee_id).all<Person>().then((r) => r.results)

export type Audience = 'studio' | 'client' | 'assignee'

/** Emails the right people in the background. Client emails must never carry internal text. */
export function notify(
  c: Context<AppEnv>,
  d: Pick<Deliverable, 'id' | 'client_id' | 'assignee_id'>,
  to: Audience[],
  msg: { subject: string; line: string; quote?: string | null; button?: string; path?: string },
) {
  const env = c.env
  const actor = c.get('user')?.id
  const run = async () => {
    const lists = await Promise.all(to.map((a) => (a === 'studio' ? studioPeople(env) : a === 'client' ? clientPeople(env, d.client_id) : assignee(env, d))))
    const people = new Map(lists.flat().map((p) => [p.id, p]))
    if (actor) people.delete(actor)
    for (const p of people.values()) {
      // Demo accounts don't have real mailboxes.
      if (env.EMAIL_PROVIDER !== 'log' && p.email.endsWith('@example.com')) continue
      const url = `${p.role === 'client' ? env.PORTAL_URL : env.STUDIO_URL}${msg.path ?? `/d/${d.id}`}`
      const quote = msg.quote ? `\n\n"${msg.quote}"` : ''
      await sendEmail(env, {
        to: p.email,
        subject: msg.subject,
        text: `Hi ${p.name},\n\n${msg.line}${quote}\n\n${msg.button ?? 'Open'}: ${url}`,
        html:
          `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#0f0f0f;max-width:520px">` +
          `<p style="font-size:20px;font-weight:700;margin:0 0 24px">kaotive<span style="color:#cf2031">.</span></p>` +
          `<p>Hi ${escapeHtml(p.name)},</p><p>${escapeHtml(msg.line)}</p>` +
          (msg.quote ? `<blockquote style="margin:16px 0;padding:0 0 0 16px;border-left:3px solid #ddd;white-space:pre-wrap">${escapeHtml(msg.quote)}</blockquote>` : '') +
          `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#0f0f0f;color:#fff;text-decoration:none;padding:12px 22px;border-radius:99px;font-weight:600">${escapeHtml(msg.button ?? 'Open')}</a></p></div>`,
      }).catch((err) => console.error('notification failed', err))
    }
  }
  c.executionCtx.waitUntil(run().catch((err) => console.error('notification failed', err)))
}
