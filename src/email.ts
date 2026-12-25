import type { Env } from './types'

type Mail = {
  to: string; subject: string; text: string; html: string
  replyTo?: string
  attachment?: { name: string; bytes: Uint8Array }
}

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

// Provider is swappable: start on Resend's free plan, move to Cloudflare Email
// Sending once the account is on Workers Paid (only the provider changes).
export async function sendEmail(env: Env, mail: Mail): Promise<void> {
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set')
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html,
        ...(mail.replyTo && { reply_to: mail.replyTo }),
        ...(mail.attachment && { attachments: [{ filename: mail.attachment.name, content: base64(mail.attachment.bytes) }] }),
      }),
    })
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`)
    return
  }
  // Local development: print instead of sending.
  console.log(`[email:log] to=${mail.to} subject="${mail.subject}"${mail.attachment ? ` attachment="${mail.attachment.name}"` : ''}\n${mail.text}`)
}
