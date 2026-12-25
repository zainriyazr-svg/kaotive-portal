import type { Env } from '../types'
import { newId } from '../crypto'
import { putFile, removeFile } from '../storage'
import { addDays, today } from '../util'
import type { Qr } from './qr'
import { lineAmount, nextMonth, share, split, totals, type Currency, type Discount, type LineInput, type Step } from './money'

export type Kind = 'quote' | 'invoice' | 'credit'
export type Doc = {
  id: string; kind: Kind; number: string | null
  status: 'draft' | 'issued' | 'accepted' | 'declined' | 'void'
  client_id: string; project_id: string | null; title: string; currency: Currency; days: number
  issued_on: string | null; due_on: string | null
  discount_kind: 'percent' | 'amount'; discount_value: number; tax_bp: number
  subtotal: number; discount: number; tax: number; total: number
  terms: string | null; schedule: string | null; source_id: string | null; stage: number | null; retainer_id: string | null
  seller: string | null; buyer: string | null; sent_at: number | null; sent_to: string | null; void_reason: string | null; created_at: number
  client_name: string
}
export type Invoice = Doc & { paid: number; credited: number; balance: number }
export type Line = LineInput & { id: string; amount: number }
export type Payment = {
  id: string; invoice_id: string; kind: 'payment' | 'refund'; number: string | null; amount: number; paid_on: string; method: string
  reference: string | null; balance_after: number; sent_at: number | null; void_at: number | null; void_reason: string | null; created_at: number
}
export type Slip = { id: string; payment_id: string; name: string; mime: string; size: number; storage_key: string }
export type Settings = {
  business_name: string; address: string; email: string; phone: string; tin: string; bank_mvr: string; bank_usd: string
  gst_registered: number; gst_bp: number; quote_days: number; invoice_days: number; quote_terms: string; invoice_terms: string
  website: string; tagline: string; pay_qr: string | null; pay_qr_bits: string | null
}
export type Billing = { client_id: string; name: string; phone: string | null; legal_name: string | null; attention: string | null; address: string | null; tin: string | null; email: string | null; currency: Currency; invoice_days: number | null }
export type Seller = { name: string; address: string; email: string; phone: string; tin: string; bank_mvr: string; bank_usd: string; website?: string; tagline?: string; qr?: Qr | null }
export type Buyer = { name: string; attention: string | null; address: string | null; tin: string | null; email: string | null }
export type Retainer = { id: string; client_id: string; client_name: string; title: string; detail: string | null; currency: Currency; amount: number; next_on: string; day: number; active: number }

export const fullDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

// ---------- Reading ----------
export const getSettings = (env: Env) => env.DB.prepare('SELECT * FROM fin_settings WHERE id = 1').first<Settings>().then((s) => s!)

const BILLING = `SELECT c.id AS client_id, c.name, c.phone, f.legal_name, f.attention, f.address, f.tin, f.email,
  COALESCE(f.currency, 'MVR') AS currency, f.invoice_days FROM clients c LEFT JOIN fin_clients f ON f.client_id = c.id`
export const getBilling = (env: Env, clientId: string) => env.DB.prepare(`${BILLING} WHERE c.id = ?`).bind(clientId).first<Billing>()
export const listBilling = (env: Env) => env.DB.prepare(`${BILLING} ORDER BY c.name`).all<Billing>().then((r) => r.results)

export const getDoc = (env: Env, id: string) =>
  env.DB.prepare('SELECT d.*, c.name AS client_name FROM fin_docs d JOIN clients c ON c.id = d.client_id WHERE d.id = ?').bind(id).first<Doc>()
export const getInvoice = (env: Env, id: string) =>
  env.DB.prepare('SELECT i.*, c.name AS client_name FROM fin_invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = ?').bind(id).first<Invoice>()
export const listInvoices = (env: Env, where = '1=1', binds: unknown[] = []) =>
  env.DB.prepare(`SELECT i.*, c.name AS client_name FROM fin_invoices i JOIN clients c ON c.id = i.client_id WHERE ${where}
    ORDER BY i.status = 'draft' DESC, i.issued_on DESC, i.number DESC, i.created_at DESC`).bind(...binds).all<Invoice>().then((r) => r.results)
export const listDocs = (env: Env, kind: Kind, where = '1=1', binds: unknown[] = []) =>
  env.DB.prepare(`SELECT d.*, c.name AS client_name FROM fin_docs d JOIN clients c ON c.id = d.client_id WHERE d.kind = ? AND ${where}
    ORDER BY d.status = 'draft' DESC, d.issued_on DESC, d.number DESC, d.created_at DESC`).bind(kind, ...binds).all<Doc>().then((r) => r.results)
export const getLines = (env: Env, id: string) =>
  env.DB.prepare('SELECT * FROM fin_lines WHERE doc_id = ? ORDER BY position').bind(id).all<Line>().then((r) => r.results)
export const getPayments = (env: Env, invoiceId: string) =>
  env.DB.prepare('SELECT * FROM fin_payments WHERE invoice_id = ? ORDER BY created_at, rowid').bind(invoiceId).all<Payment>().then((r) => r.results)

/** What a person would call the state of a document today. */
export type State = { id: string; label: string }
export function stateOf(d: Doc | Invoice): State {
  if (d.status === 'draft') return { id: 'draft', label: 'Draft' }
  if (d.status === 'void') return { id: 'void', label: 'Void' }
  if (d.kind === 'quote') {
    if (d.status === 'accepted') return { id: 'paid', label: 'Accepted' }
    if (d.status === 'declined') return { id: 'void', label: 'Declined' }
    return d.due_on! < today() ? { id: 'overdue', label: 'Expired' } : { id: 'open', label: d.sent_at ? 'Sent' : 'Issued' }
  }
  if (d.kind === 'credit' || !('balance' in d)) return { id: 'paid', label: 'Issued' }
  if (d.balance < 0) return { id: 'part', label: 'Refund due' }
  if (d.balance === 0) return d.credited >= d.total ? { id: 'void', label: 'Credited' } : { id: 'paid', label: 'Paid' }
  if (d.due_on! < today()) return { id: 'overdue', label: d.paid > 0 ? 'Part paid, overdue' : 'Overdue' }
  if (d.paid > 0) return { id: 'part', label: 'Part paid' }
  return { id: 'open', label: d.sent_at ? 'Sent' : 'Issued' }
}

// ---------- Copies frozen onto issued documents ----------
export const sellerOf = (s: Settings): Seller => ({ name: s.business_name, address: s.address, email: s.email, phone: s.phone, tin: s.tin, bank_mvr: s.bank_mvr, bank_usd: s.bank_usd,
  website: s.website, tagline: s.tagline, qr: s.pay_qr_bits ? JSON.parse(s.pay_qr_bits) : null })
export const buyerOf = (b: Billing): Buyer => ({ name: b.legal_name ?? b.name, attention: b.attention, address: b.address, tin: b.tin, email: b.email })
export async function partiesOf(env: Env, d: Doc): Promise<{ seller: Seller; buyer: Buyer }> {
  if (d.seller && d.buyer) return { seller: JSON.parse(d.seller), buyer: JSON.parse(d.buyer) }
  const [s, b] = await Promise.all([getSettings(env), getBilling(env, d.client_id)])
  return { seller: sellerOf(s), buyer: buyerOf(b!) }
}

export const finEvent = (env: Env, docId: string | null, actor: string, action: string, clientId: string | null = null) =>
  env.DB.prepare('INSERT INTO fin_events (id, doc_id, client_id, actor, action) VALUES (?, ?, ?, ?, ?)').bind(newId('fe'), docId, clientId, actor, action)

/** No GST at all while the studio isn't registered. Charging it before then is an offence under MIRA's GST regulation, section 13. */
export const taxNow = (s: Settings) => (s.gst_registered ? s.gst_bp : 0)

// ---------- Drafts ----------
export type DraftInput = {
  kind: 'quote' | 'invoice'; client_id: string; project_id: string | null; title: string; currency: Currency; days: number
  discount: Discount; terms: string | null; schedule: Step[] | null; lines: LineInput[]
  source_id?: string | null; stage?: number | null
}

const lineInserts = (env: Env, docId: string, lines: LineInput[]) => lines.map((l, i) =>
  env.DB.prepare('INSERT INTO fin_lines (id, doc_id, position, description, detail, qty, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId('fl'), docId, i, l.description, l.detail, l.qty, l.rate, lineAmount(l)))

export async function createDraft(env: Env, x: DraftInput, actor: string): Promise<string> {
  const bp = taxNow(await getSettings(env))
  const t = totals(x.lines, x.discount, bp)
  const id = newId(x.kind === 'quote' ? 'fq' : 'fi')
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO fin_docs (id, kind, client_id, project_id, title, currency, days, discount_kind, discount_value, tax_bp, subtotal, discount, tax, total, terms, schedule, source_id, stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, x.kind, x.client_id, x.project_id, x.title, x.currency, x.days, x.discount.kind, x.discount.value, bp, t.subtotal, t.discount, t.tax, t.total,
      x.terms, x.schedule ? JSON.stringify(x.schedule) : null, x.source_id ?? null, x.stage ?? null),
    ...lineInserts(env, id, x.lines),
    finEvent(env, id, actor, 'created this draft'),
  ])
  return id
}

export async function saveDraft(env: Env, id: string, x: DraftInput): Promise<boolean> {
  const bp = taxNow(await getSettings(env))
  const t = totals(x.lines, x.discount, bp)
  try {
    // If it was issued a moment ago, the database refuses the line changes and nothing is saved.
    const r = await env.DB.batch([
      env.DB.prepare('DELETE FROM fin_lines WHERE doc_id = ?').bind(id),
      ...lineInserts(env, id, x.lines),
      env.DB.prepare(
        `UPDATE fin_docs SET client_id = ?, project_id = ?, title = ?, currency = ?, days = ?, discount_kind = ?, discount_value = ?, tax_bp = ?,
           subtotal = ?, discount = ?, tax = ?, total = ?, terms = ?, schedule = ? WHERE id = ? AND status = 'draft'`,
      ).bind(x.client_id, x.project_id, x.title, x.currency, x.days, x.discount.kind, x.discount.value, bp, t.subtotal, t.discount, t.tax, t.total,
        x.terms, x.schedule ? JSON.stringify(x.schedule) : null, id),
    ])
    return r[r.length - 1].meta.changes > 0
  } catch (err) {
    if (/locked/.test(String(err))) return false
    throw err
  }
}

// ---------- Issuing ----------
const takeNumber = (env: Env, kind: string, guard: string, binds: unknown[]) =>
  env.DB.prepare(`UPDATE fin_counters SET next = next + 1 WHERE kind = ? AND ${guard}`).bind(kind, ...binds)
/** The number just taken, as SQL. The number and the document are saved together or not at all. */
const NUMBER = "(SELECT prefix || '-' || ? || '-' || printf('%04d', next - 1) FROM fin_counters WHERE kind = ?)"

/** Gives the draft its number and dates, and freezes it. Returns an error to show, or null. */
export async function issue(env: Env, d: Doc, actor: string): Promise<string | null> {
  const [s, b] = await Promise.all([getSettings(env), getBilling(env, d.client_id)])
  if (d.status !== 'draft') return 'This has already been issued.'
  if (!s.business_name) return 'Add your business name in Finance settings first.'
  if (d.kind === 'invoice' && !(d.currency === 'USD' ? s.bank_usd : s.bank_mvr || s.pay_qr)) return `Add your ${d.currency} bank details in Finance settings first, so the client knows where to pay.`
  if (s.gst_registered && !s.tin) return 'Add your TIN in Finance settings first. Tax invoices must show it.'
  const lines = await getLines(env, d.id)
  const bp = taxNow(s)
  const t = totals(lines, { kind: d.discount_kind, value: d.discount_value }, bp)
  if (t.total <= 0) return 'The total has to be more than zero.'
  const on = today()
  // Only if it's still the same draft that was on screen.
  const guard = "EXISTS (SELECT 1 FROM fin_docs WHERE id = ? AND status = 'draft' AND subtotal = ? AND discount = ?)"
  const g = [d.id, t.subtotal, t.discount]
  const r = await env.DB.batch([
    takeNumber(env, d.kind, guard, g),
    env.DB.prepare(
      `UPDATE fin_docs SET status = 'issued', number = ${NUMBER}, issued_on = ?, due_on = ?, tax_bp = ?, tax = ?, total = ?, seller = ?, buyer = ? WHERE id = ? AND ${guard}`,
    ).bind(on.slice(0, 4), d.kind, on, addDays(on, d.days), bp, t.tax, t.total, JSON.stringify(sellerOf(s)), JSON.stringify(buyerOf(b!)), d.id, ...g),
  ])
  if (!r[1].meta.changes) return 'This changed while you had it open. Check it and try again.'
  await finEvent(env, d.id, actor, 'issued it').run()
  return null
}

/** The next invoice a quote still needs, or null when every step is billed. */
export async function nextStep(env: Env, q: Doc): Promise<{ index: number; step: Step; steps: Step[] } | null> {
  const steps = JSON.parse(q.schedule ?? '[]') as Step[]
  const { results } = await env.DB.prepare("SELECT stage FROM fin_docs WHERE source_id = ? AND kind = 'invoice' AND status != 'void' AND stage IS NOT NULL").bind(q.id).all<{ stage: number }>()
  const done = new Set(results.map((r) => r.stage))
  const index = steps.findIndex((_, i) => !done.has(i))
  return index < 0 ? null : { index, step: steps[index], steps }
}

/** Turns the next step of an accepted quote into a draft invoice, with nothing to type again. */
export async function billNextStep(env: Env, q: Doc, actor: string): Promise<string | null> {
  const next = await nextStep(env, q)
  if (!next) return null
  const [s, b, lines] = await Promise.all([getSettings(env), getBilling(env, q.client_id), getLines(env, q.id)])
  const whole = next.steps.length === 1
  const net = q.subtotal - q.discount
  const part = split(net, next.steps)[next.index]
  try {
    return await createDraft(env, {
      kind: 'invoice', client_id: q.client_id, project_id: q.project_id, currency: q.currency,
      title: whole ? q.title : `${q.title}: ${next.step.label.toLowerCase()}`,
      days: b!.invoice_days ?? s.invoice_days, terms: s.invoice_terms || null, schedule: null, source_id: q.id, stage: next.index,
      discount: whole ? { kind: q.discount_kind, value: q.discount_value } : { kind: 'percent', value: 0 },
      lines: whole ? lines : [{
        description: `${next.step.label}, ${next.step.percent}%`,
        detail: `${lines.map((l) => l.description).join(', ')}\nQuote ${q.number}`, qty: 100, rate: part,
      }],
    }, actor)
  } catch (err) {
    if (/UNIQUE/.test(String(err))) return null // made in another tab
    throw err
  }
}

// ---------- Payments ----------
/** Adds a payment and its receipt number. Refuses more than is owed, even if two people save at once. */
export async function addPayment(env: Env, inv: Invoice, x: { amount: number; paid_on: string; method: string; reference: string | null }, actor: string): Promise<string | null> {
  const guard = "EXISTS (SELECT 1 FROM fin_invoices WHERE id = ? AND status = 'issued' AND balance >= ?)"
  const id = newId('fp')
  const r = await env.DB.batch([
    takeNumber(env, 'receipt', guard, [inv.id, x.amount]),
    env.DB.prepare(
      `INSERT INTO fin_payments (id, invoice_id, kind, number, amount, paid_on, method, reference, balance_after)
       SELECT ?, ?, 'payment', ${NUMBER}, ?, ?, ?, ?, (SELECT balance FROM fin_invoices WHERE id = ?) - ? WHERE ${guard}`,
    ).bind(id, inv.id, today().slice(0, 4), 'receipt', x.amount, x.paid_on, x.method, x.reference, inv.id, x.amount, inv.id, x.amount),
  ])
  if (!r[1].meta.changes) return null
  await finEvent(env, inv.id, actor, `recorded a payment of ${inv.currency} ${(x.amount / 100).toFixed(2)}`).run()
  return id
}

export async function addRefund(env: Env, inv: Invoice, x: { amount: number; paid_on: string; method: string; reference: string | null }, actor: string): Promise<string | null> {
  const id = newId('fp')
  const r = await env.DB.prepare(
    `INSERT INTO fin_payments (id, invoice_id, kind, amount, paid_on, method, reference, balance_after)
     SELECT ?, ?, 'refund', ?, ?, ?, ?, i.balance + ? FROM fin_invoices i WHERE i.id = ? AND i.status = 'issued' AND -i.balance >= ?`,
  ).bind(id, inv.id, x.amount, x.paid_on, x.method, x.reference, x.amount, inv.id, x.amount).run()
  if (!r.meta.changes) return null
  await finEvent(env, inv.id, actor, `recorded a refund of ${inv.currency} ${(x.amount / 100).toFixed(2)}`).run()
  return id
}

/** Takes an amount off an issued invoice with a numbered credit note. `total` includes any GST. */
export async function addCredit(env: Env, inv: Invoice, total: number, reason: string, actor: string): Promise<string | null> {
  const s = await getSettings(env)
  const net = inv.tax_bp ? Math.round((total * 10_000) / (10_000 + inv.tax_bp)) : total
  const id = newId('fc'), on = today()
  const guard = "EXISTS (SELECT 1 FROM fin_invoices WHERE id = ? AND status = 'issued' AND total - credited >= ?)"
  const g = [inv.id, total]
  const r = await env.DB.batch([
    // Made as a draft first because lines can only be added to drafts, then issued in the same step.
    env.DB.prepare(
      `INSERT INTO fin_docs (id, kind, client_id, project_id, title, currency, days, tax_bp, subtotal, tax, total, terms, source_id)
       SELECT ?, 'credit', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
    ).bind(id, inv.client_id, inv.project_id, `Credit for ${inv.number}`, inv.currency, inv.tax_bp, net, total - net, total, reason, inv.id, ...g),
    env.DB.prepare('INSERT INTO fin_lines (id, doc_id, position, description, qty, rate, amount) SELECT ?, id, 0, ?, 100, ?, ? FROM fin_docs WHERE id = ?')
      .bind(newId('fl'), `Credit against invoice ${inv.number}`, net, net, id),
    takeNumber(env, 'credit', 'EXISTS (SELECT 1 FROM fin_docs WHERE id = ?)', [id]),
    env.DB.prepare(`UPDATE fin_docs SET status = 'issued', number = ${NUMBER}, issued_on = ?, due_on = ?, seller = ?, buyer = ? WHERE id = ?`)
      .bind(on.slice(0, 4), 'credit', on, on, JSON.stringify(sellerOf(s)), inv.buyer, id),
  ])
  if (!r[3].meta.changes) return null
  await finEvent(env, inv.id, actor, `credited ${inv.currency} ${(total / 100).toFixed(2)}: ${reason}`).run()
  return id
}

/** An invoice with money or credits on it can't be voided, only credited. */
export async function voidDoc(env: Env, d: Doc, reason: string, actor: string): Promise<boolean> {
  const r = await env.DB.prepare(
    `UPDATE fin_docs SET status = 'void', void_reason = ? WHERE id = ? AND kind IN ('quote','invoice') AND status IN ('issued','accepted','declined')
       AND NOT EXISTS (SELECT 1 FROM fin_payments WHERE invoice_id = fin_docs.id AND void_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM fin_docs k WHERE k.source_id = fin_docs.id AND k.status != 'void')`,
  ).bind(reason, d.id).run()
  if (!r.meta.changes) return false
  await finEvent(env, d.id, actor, `voided it: ${reason}`).run()
  return true
}

// ---------- Retainers ----------
const LEAD_DAYS = 3
const cycleText = (from: string, day: number) => `${fullDay(from)} to ${fullDay(addDays(nextMonth(from, day), -1))}`

/** Makes a draft invoice for each cycle that starts within 3 days. Safe to run as often as you like. */
export async function runRetainers(env: Env): Promise<number> {
  const s = await getSettings(env)
  const limit = addDays(today(), LEAD_DAYS)
  const { results } = await env.DB.prepare(
    `SELECT r.*, c.name AS client_name, f.invoice_days FROM fin_retainers r JOIN clients c ON c.id = r.client_id LEFT JOIN fin_clients f ON f.client_id = r.client_id
     WHERE r.active = 1 AND r.next_on <= ?`,
  ).bind(limit).all<Retainer & { invoice_days: number | null }>()
  let made = 0
  for (const r of results) {
    let from = r.next_on
    for (let i = 0; i < 12 && from <= limit; i++) {
      const bp = taxNow(s), tax = share(r.amount, bp)
      const id = `fi_${r.id}_${from}`
      const next = nextMonth(from, r.day)
      // The step to the next cycle and the draft are saved together, so no month is billed twice or missed.
      const due = 'EXISTS (SELECT 1 FROM fin_retainers WHERE id = ? AND active = 1 AND next_on = ?)'
      const res = await env.DB.batch([
        env.DB.prepare(
          `INSERT OR IGNORE INTO fin_docs (id, kind, client_id, title, currency, days, tax_bp, subtotal, tax, total, terms, retainer_id)
           SELECT ?, 'invoice', ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${due}`,
        ).bind(id, r.client_id, r.title, r.currency, r.invoice_days ?? s.invoice_days, bp, r.amount, tax, r.amount + tax, s.invoice_terms || null, r.id, r.id, from),
        env.DB.prepare(`INSERT OR IGNORE INTO fin_lines (id, doc_id, position, description, detail, qty, rate, amount) SELECT ?, ?, 0, ?, ?, 100, ?, ? WHERE ${due}`)
          .bind(`fl_${id}`, id, r.title, [cycleText(from, r.day), r.detail].filter(Boolean).join('\n'), r.amount, r.amount, r.id, from),
        env.DB.prepare('UPDATE fin_retainers SET next_on = ? WHERE id = ? AND active = 1 AND next_on = ?').bind(next, r.id, from),
      ])
      if (!res[2].meta.changes) break
      made += res[0].meta.changes
      from = next
    }
  }
  return made
}

// ---------- Transfer slips ----------
const SLIP_MAX = 10 * 1024 * 1024
/** The type comes from the file's first bytes, never from its name. */
function slipType(b: Uint8Array): { mime: string; ext: string } | null {
  const head = String.fromCharCode(...b.subarray(0, 12))
  if (head.startsWith('\x89PNG')) return { mime: 'image/png', ext: 'png' }
  if (head.startsWith('\xff\xd8\xff')) return { mime: 'image/jpeg', ext: 'jpg' }
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
  return head.startsWith('%PDF-') ? { mime: 'application/pdf', ext: 'pdf' } : null
}
export type SlipFile = { bytes: ArrayBuffer; mime: string; ext: string }

/** The slip or receipt from a form: null when none was added, or text saying what's wrong with it. */
export async function readSlip(v: unknown, what = 'slip'): Promise<SlipFile | string | null> {
  if (!(v instanceof File) || v.size === 0) return null
  if (v.size > SLIP_MAX) return `The ${what} can be up to 10 MB.`
  const bytes = await v.arrayBuffer()
  const t = slipType(new Uint8Array(bytes))
  return t ? { bytes, ...t } : `The ${what} should be a picture (JPG, PNG or WebP) or a PDF.`
}

export async function saveSlip(env: Env, paymentId: string, invoiceId: string, f: SlipFile, actor: string): Promise<boolean> {
  const id = newId('fs'), key = `finance/slips/${id}`
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', f.bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
  try {
    await putFile(env, key, f.bytes, f.mime)
    await env.DB.batch([
      env.DB.prepare('INSERT INTO fin_slips (id, payment_id, name, mime, size, hash, storage_key) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, paymentId, `slip.${f.ext}`, f.mime, f.bytes.byteLength, hash, key),
      finEvent(env, invoiceId, actor, 'added a transfer slip'),
    ])
    return true
  } catch (err) {
    console.error('slip not saved', err)
    await removeFile(env, key).catch(() => {})
    return false
  }
}
export const getSlips = (env: Env, invoiceId: string) =>
  env.DB.prepare('SELECT s.* FROM fin_slips s JOIN fin_payments p ON p.id = s.payment_id WHERE p.invoice_id = ? ORDER BY s.created_at').bind(invoiceId).all<Slip>().then((r) => r.results)

/** Other live payments that share a slip or a bank reference with one on this invoice. It may be one transfer counted twice. */
export const lookAlikes = (env: Env, invoiceId: string) =>
  env.DB.prepare(
    `SELECT DISTINCT p.id AS payment_id, o.number, d.number AS invoice_number FROM fin_payments p
     JOIN fin_payments o ON o.id != p.id AND o.void_at IS NULL AND o.kind = 'payment' JOIN fin_docs d ON d.id = o.invoice_id
     WHERE p.invoice_id = ? AND p.void_at IS NULL AND p.kind = 'payment' AND (lower(p.reference) = lower(o.reference)
       OR EXISTS (SELECT 1 FROM fin_slips a JOIN fin_slips b ON b.hash = a.hash WHERE a.payment_id = p.id AND b.payment_id = o.id))`,
  ).bind(invoiceId).all<{ payment_id: string; number: string; invoice_number: string }>().then((r) => r.results)

// ---------- Release hold ----------
/** The team only ever learns that a release is pending, never why. */
export const isHeld = (env: Env, projectId: string) =>
  env.DB.prepare('SELECT release_hold AS h FROM projects WHERE id = ?').bind(projectId).first<{ h: number }>().then((r) => !!r?.h)
