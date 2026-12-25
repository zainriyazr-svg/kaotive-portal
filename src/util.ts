import type { Stage } from './types'

export const now = () => Math.floor(Date.now() / 1000)

const ZONE = 'Indian/Maldives'

/** Today's date in the Maldives, as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date())

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const fmtDay = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export const fmtTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: ZONE })

export function fmtSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** Trimmed form text, or null when empty. */
export function str(v: unknown, max = 2000): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  return s === '' ? null : s.slice(0, max)
}

export const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback

/** A real calendar date in YYYY-MM-DD, or null. */
export function ymd(v: unknown): string | null {
  const s = str(v)
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
export const isHttpUrl = (s: string) => /^https?:\/\/[^\s]+$/i.test(s)

/** Only allows redirects to a path on this site. */
export function safePath(v: unknown): string {
  const s = typeof v === 'string' ? v : ''
  return /^\/(?![/\\])[^\\\s]*$/.test(s) ? s : '/'
}

/** Where to go after a form: the page it was sent from (if it said so), with a fresh message. */
export function backTo(back: unknown, fallback: string, q: { error?: string; done?: string; ticked?: string } = {}): string {
  const u = new URL(back ? safePath(back) : fallback, 'http://local')
  for (const k of ['error', 'done', 'ticked'] as const) {
    u.searchParams.delete(k)
    if (q[k]) u.searchParams.set(k, q[k])
  }
  return safePath(u.pathname + u.search + u.hash) // checked again: "/..//x" only turns bad once it is resolved
}

export const STAGES: { id: Stage; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'internal_review', label: 'Internal review' },
  { id: 'client_review', label: 'Client review' },
  { id: 'approved', label: 'Approved' },
  { id: 'delivered', label: 'Delivered' },
]
export const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.id, s.label])) as Record<Stage, string>

export const TYPES: Record<string, string> = {
  static: 'Static post',
  carousel: 'Carousel',
  story: 'Story',
  reel: 'Reel or video',
  motion: 'Motion graphic',
  branding: 'Branding',
  web: 'Website',
  photo: 'Photography',
  print: 'Print',
  other: 'Other',
}

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  team: 'Team',
  reviewer: 'Reviewer',
  freelancer: 'Freelancer',
  client: 'Client',
}
