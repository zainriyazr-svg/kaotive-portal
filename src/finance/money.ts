// Money is always a whole number of laari or cents. Nothing here uses decimals for amounts.

export type Currency = 'MVR' | 'USD'
export const CURRENCIES = ['MVR', 'USD'] as const
const MAX = 100_000_000_000 // 1 billion rufiyaa, well inside what a number can hold exactly

/** "4,000.50" becomes 400050. Returns null for anything that isn't a clean amount. */
export function parseMoney(v: unknown): number | null {
  const s = String(v ?? '').trim().replace(/,/g, '')
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return n <= MAX ? n : null
}
/** Quantities ("1.5" becomes 150) and percentages ("12.5" becomes 1250) use the same rule. */
export const parseHundredths = parseMoney

export function plain(n: number): string {
  const a = Math.abs(n)
  return `${n < 0 ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`
}
/** For form fields and quantities: 150 becomes "1.5", 100 becomes "1". */
export const trimmed = (n: number) => plain(n).replace(/\.?0+$/, '')

export function amount(n: number): string {
  const [whole, dec] = plain(n).split('.')
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ',')}.${dec}`
}
export const money = (n: number, currency: string) => `${currency} ${amount(n)}`

export type LineInput = { description: string; detail: string | null; qty: number; rate: number }
export type Discount = { kind: 'percent' | 'amount'; value: number }
export type Totals = { subtotal: number; discount: number; tax: number; total: number }

export const lineAmount = (l: { qty: number; rate: number }) => Math.round((l.qty * l.rate) / 100)
export const share = (n: number, bp: number) => Math.round((n * bp) / 10_000)

/** The discount comes off before tax. */
export function totals(lines: { qty: number; rate: number }[], d: Discount, taxBp: number): Totals {
  const subtotal = lines.reduce((s, l) => s + lineAmount(l), 0)
  const discount = Math.min(subtotal, d.kind === 'percent' ? share(subtotal, d.value) : d.value)
  const tax = share(subtotal - discount, taxBp)
  return { subtotal, discount, tax, total: subtotal - discount + tax }
}

export type Step = { label: string; percent: number }

/** Splits an amount by a payment schedule. The steps always add back up to the exact amount. */
export function split(n: number, steps: Step[]): number[] {
  let cum = 0, before = 0
  return steps.map((s, i) => {
    cum += s.percent
    const upTo = i === steps.length - 1 ? n : share(n, cum * 100)
    const part = upTo - before
    before = upTo
    return part
  })
}

export const SCHEDULES: Record<string, { label: string; steps: Step[] }> = {
  '50-50': { label: '50% to start, 50% on delivery', steps: [{ label: 'Deposit', percent: 50 }, { label: 'Balance on delivery', percent: 50 }] },
  '40-60': { label: '40% to start, 60% on delivery', steps: [{ label: 'Deposit', percent: 40 }, { label: 'Balance on delivery', percent: 60 }] },
  '100-start': { label: 'All of it to start', steps: [{ label: 'Full payment to start', percent: 100 }] },
  '100-end': { label: 'All of it on delivery', steps: [{ label: 'Full payment on delivery', percent: 100 }] },
}
export const CUSTOM = 'custom'

/** Reads a schedule from a form: a ready-made one, or any deposit percentage. */
export function readSchedule(choice: unknown, depositPercent: unknown): Step[] | null {
  if (typeof choice === 'string' && Object.hasOwn(SCHEDULES, choice)) return SCHEDULES[choice].steps
  const n = Number(String(depositPercent ?? '').trim())
  if (!Number.isInteger(n) || n < 1 || n > 99) return null
  return [{ label: 'Deposit', percent: n }, { label: 'Balance on delivery', percent: 100 - n }]
}
export const scheduleId = (steps: Step[]) =>
  Object.entries(SCHEDULES).find(([, s]) => JSON.stringify(s.steps) === JSON.stringify(steps))?.[0] ?? CUSTOM

/** The same day next month, or that month's last day when it's shorter. `day` is the day the cycle started on. */
export function nextMonth(ymd: string, day: number): string {
  const [y, m] = ymd.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10)
}
