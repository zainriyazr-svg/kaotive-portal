import type { Env } from './types'

type Mail = { to: string; subject: string; text: string; html: string }

// Provider is swappable: start on Resend's free plan, move to Cloudflare Email
// Sending once the account is on Workers Paid (only the provider changes).
export async function sendEmail(env: Env, mail: Mail): Promise<void> {
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set')
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
    })
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`)
    return
  }
  // Local development: print instead of sending.
  console.log(`[email:log] to=${mail.to} subject="${mail.subject}"\n${mail.text}`)
}
