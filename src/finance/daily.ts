import type { Env } from '../types'
import { escapeHtml } from '../auth'
import { sendEmail } from '../email'
import { addDays, today } from '../util'
import { money } from './money'
import { runRepeats, toPay } from './expenses'
import { listDocs, listInvoices, runRetainers } from './store'

const NUDGE_AFTER = [1, 7, 14, 30, 60]

/** The morning run: drafts retainer invoices, then emails the owner only when something changed today. */
export async function financeDaily(env: Env) {
  const made = await runRetainers(env)
  await runRepeats(env)
  const t = today()
  const [unpaid, quotes, bills] = await Promise.all([
    listInvoices(env, "i.status = 'issued' AND i.balance > 0"),
    listDocs(env, 'quote', "d.status = 'issued' AND d.due_on = ?", [addDays(t, 2)]),
    toPay(env),
  ])
  const lines = [
    ...(made ? [`${made} retainer invoice${made === 1 ? ' is' : 's are'} drafted and ready for you to check and issue.`] : []),
    ...unpaid.filter((i) => i.due_on === t).map((i) => `${i.number} for ${i.client_name} is due today: ${money(i.balance, i.currency)}.`),
    ...NUDGE_AFTER.flatMap((n) => unpaid.filter((i) => i.due_on === addDays(t, -n))
      .map((i) => `${i.number} for ${i.client_name} is ${n} day${n === 1 ? '' : 's'} overdue: ${money(i.balance, i.currency)}.`)),
    ...bills.filter((e) => e.spent_on === t).map((e) => `Pay today: ${e.title}${e.payee ? ` to ${e.payee}` : ''}, ${money(e.amount, e.currency)}.`),
    ...NUDGE_AFTER.flatMap((n) => bills.filter((e) => e.spent_on === addDays(t, -n)).map((e) => `Still to pay: ${e.title}${e.payee ? ` to ${e.payee}` : ''}, ${money(e.amount, e.currency)}, due ${n} day${n === 1 ? '' : 's'} ago.`)),
    ...quotes.map((q) => `Quote ${q.number} for ${q.client_name} expires in 2 days.`),
  ]
  if (!lines.length) return
  const { results: owners } = await env.DB.prepare("SELECT email, name FROM users WHERE role = 'owner' AND active = 1").all<{ email: string; name: string }>()
  for (const o of owners) {
    if (env.EMAIL_PROVIDER !== 'log' && o.email.endsWith('@example.com')) continue
    const url = `${env.STUDIO_URL}/finance`
    await sendEmail(env, {
      to: o.email, subject: `Finance today: ${lines.length} thing${lines.length === 1 ? '' : 's'} to look at`,
      text: `Hi ${o.name},\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\nOpen Finance: ${url}`,
      html: `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#0f0f0f;max-width:520px"><p>Hi ${escapeHtml(o.name)},</p><ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul><p><a href="${escapeHtml(url)}">Open Finance</a></p></div>`,
    }).catch((err) => console.error('finance email failed', err))
  }
}
