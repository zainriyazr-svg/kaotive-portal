import type { Env } from '../types'
import { newId } from '../crypto'
import { putFile, removeFile } from '../storage'
import { addDays, today } from '../util'
import { nextMonth, type Currency } from './money'
import type { SlipFile } from './store'

export const CATEGORIES = ['Salary', 'Freelancer', 'Software', 'Equipment', 'Ads', 'Travel', 'Office', 'Bank fees', 'Tax', 'Other'] as const
/** Money in that isn't a client paying an invoice. Those are recorded on the invoice, so nothing counts twice. */
export const INCOME = ['Small job', 'Commission', 'Refund', 'Own money added', 'Other income'] as const
export type Flow = 'out' | 'in'
export const PAID_WITH = ['BML transfer', 'Card', 'Cash', 'Other'] as const

/** `paid` is 0 while it still waits to be paid. Then `spent_on` is the day it's due. */
export type Expense = {
  id: string; flow: Flow; category: string; title: string; payee: string | null; amount: number; currency: Currency; spent_on: string; method: string
  note: string | null; project_id: string | null; repeat_id: string | null; paid: number
  receipt_key: string | null; receipt_mime: string | null; receipt_size: number | null; created_at: number
  project_name: string | null; client_name: string | null
}
export type ExpenseInput = Pick<Expense, 'flow' | 'category' | 'title' | 'payee' | 'amount' | 'currency' | 'spent_on' | 'method' | 'note' | 'project_id'>
export type Repeat = Omit<ExpenseInput, 'flow' | 'spent_on' | 'note'> & { id: string; next_on: string; day: number; auto: number; active: number }

const EXPENSE = `SELECT e.*, p.name AS project_name, c.name AS client_name FROM fin_entries e
  LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN clients c ON c.id = p.client_id`
export const getExpense = (env: Env, id: string) => env.DB.prepare(`${EXPENSE} WHERE e.id = ?`).bind(id).first<Expense>()
export const listExpenses = (env: Env, where: string, binds: unknown[] = []) =>
  env.DB.prepare(`${EXPENSE} WHERE ${where} ORDER BY e.spent_on DESC, e.created_at DESC, e.rowid DESC`).bind(...binds).all<Expense>().then((r) => r.results)
/** Everything still to pay, soonest first. */
export const toPay = (env: Env) => listExpenses(env, 'e.paid = 0').then((r) => r.reverse())
export const listRepeats = (env: Env) =>
  env.DB.prepare('SELECT * FROM fin_repeats ORDER BY active DESC, next_on, title').all<Repeat>().then((r) => r.results)

type Sums = { currency: string; n: number }[]
/** What came in and what went out in one month, YYYY-MM. `received` is invoice payments less refunds, plus other income. */
export async function monthMoney(env: Env, month: string): Promise<{ received: Sums; spent: Sums; left: Sums }> {
  const [a, b] = await env.DB.batch<{ currency: string; n: number }>([
    env.DB.prepare(
      `SELECT currency, SUM(n) AS n FROM (
         SELECT d.currency, CASE p.kind WHEN 'payment' THEN p.amount ELSE -p.amount END AS n FROM fin_payments p JOIN fin_docs d ON d.id = p.invoice_id
           WHERE p.void_at IS NULL AND substr(p.paid_on, 1, 7) = ?1
         UNION ALL SELECT currency, amount FROM fin_entries WHERE flow = 'in' AND substr(spent_on, 1, 7) = ?1
       ) GROUP BY currency`,
    ).bind(month),
    env.DB.prepare("SELECT currency, SUM(amount) AS n FROM fin_entries WHERE flow = 'out' AND paid = 1 AND substr(spent_on, 1, 7) = ? GROUP BY currency").bind(month),
  ])
  return { received: a.results, spent: b.results, left: [...a.results, ...b.results.map((x) => ({ ...x, n: -x.n }))] }
}

const COLS = ['flow', 'category', 'title', 'payee', 'amount', 'currency', 'spent_on', 'method', 'note', 'project_id'] as const
const vals = (x: ExpenseInput) => COLS.map((k) => x[k])

/** `id` comes with the form, so pressing Save twice still adds it once. A date still to come means it isn't paid yet. */
export async function addExpense(env: Env, id: string, x: ExpenseInput, repeat: 'no' | 'remind' | 'auto') {
  const day = Number(x.spent_on.slice(8))
  let next = nextMonth(x.spent_on, day)
  while (next < today()) next = nextMonth(next, day)
  const rid = repeat === 'no' ? null : `fr_${id}`
  await env.DB.batch([
    ...(rid ? [env.DB.prepare(
      `INSERT OR IGNORE INTO fin_repeats (id, category, title, payee, amount, currency, method, project_id, next_on, day, auto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(rid, x.category, x.title, x.payee, x.amount, x.currency, x.method, x.project_id, next, day, repeat === 'auto' ? 1 : 0)] : []),
    env.DB.prepare(`INSERT OR IGNORE INTO fin_entries (id, ${COLS.join(', ')}, repeat_id, paid) VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?)`)
      .bind(id, ...vals(x), rid, x.spent_on <= today() ? 1 : 0),
  ])
}

export async function saveExpense(env: Env, e: Expense, x: ExpenseInput, markPaid: boolean) {
  await env.DB.prepare(`UPDATE fin_entries SET ${COLS.map((k) => `${k} = ?`).join(', ')}, paid = ? WHERE id = ?`)
    .bind(...vals(x), x.spent_on <= today() && (e.paid || markPaid) ? 1 : 0, e.id).run()
}

/** One receipt each. A new one replaces the old one. */
export async function saveReceipt(env: Env, id: string, f: SlipFile): Promise<boolean> {
  const key = `finance/expenses/${newId('fs')}`
  try {
    const old = await env.DB.prepare('SELECT receipt_key AS k FROM fin_entries WHERE id = ?').bind(id).first<{ k: string | null }>()
    await putFile(env, key, f.bytes, f.mime)
    await env.DB.prepare('UPDATE fin_entries SET receipt_key = ?, receipt_mime = ?, receipt_size = ? WHERE id = ?').bind(key, f.mime, f.bytes.byteLength, id).run()
    if (old?.k) await removeFile(env, old.k).catch(() => {})
    return true
  } catch (err) {
    console.error('receipt not saved', err)
    await removeFile(env, key).catch(() => {})
    return false
  }
}

const LEAD_DAYS = 3
/**
 * Adds this month's salaries and subscriptions. Ones that need paying show up 3 days early under "To pay";
 * ones charged automatically are counted on the day itself. Safe to run as often as you like.
 */
export async function runRepeats(env: Env) {
  const t = today()
  const { results } = await env.DB.prepare('SELECT * FROM fin_repeats WHERE active = 1 AND next_on <= ?').bind(addDays(t, LEAD_DAYS)).all<Repeat>()
  for (const r of results) {
    const limit = r.auto ? t : addDays(t, LEAD_DAYS)
    let on = r.next_on
    for (let i = 0; i < 12 && on <= limit; i++) {
      const next = nextMonth(on, r.day)
      // Saved together, so no month is added twice or missed.
      const res = await env.DB.batch([
        env.DB.prepare(
          `INSERT OR IGNORE INTO fin_entries (id, category, title, payee, amount, currency, spent_on, method, project_id, repeat_id, paid)
           SELECT 'fx_' || id || '_' || next_on, category, title, payee, amount, currency, next_on, method, project_id, id, auto FROM fin_repeats WHERE id = ? AND active = 1 AND next_on = ?`,
        ).bind(r.id, on),
        env.DB.prepare('UPDATE fin_repeats SET next_on = ? WHERE id = ? AND active = 1 AND next_on = ?').bind(next, r.id, on),
      ])
      if (!res[1].meta.changes) break
      on = next
    }
  }
}
