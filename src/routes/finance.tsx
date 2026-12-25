import { Hono, type Context } from 'hono'
import type { Child } from 'hono/jsx'
import type { AppEnv } from '../types'
import { escapeHtml, requireOwner } from '../auth'
import { newId } from '../crypto'
import { sendEmail } from '../email'
import { Icon, type IconName } from '../icons'
import { Layout, Title } from '../layout'
import { Chip, type Tone } from '../ui'
import { fmtTime, isEmail, now, pick, safePath, str, today, ymd } from '../util'
import {
  amount, CURRENCIES, CUSTOM, money, parseHundredths, parseMoney, plain, readSchedule, scheduleId, SCHEDULES, split, trimmed,
  type LineInput, type Step,
} from '../finance/money'
import {
  addCredit, addPayment, addRefund, billNextStep, createDraft, finEvent, fullDay, getBilling, getDoc, getInvoice, getLines, getPayments, getSettings, getSlips,
  issue, listBilling, listDocs, listInvoices, lookAlikes, nextStep, partiesOf, readSlip, runRetainers, saveDraft, saveSlip, stateOf, voidDoc,
  type Billing, type Buyer, type Doc, type DraftInput, type Invoice, type Payment, type Retainer, type Settings, type Slip, type State,
} from '../finance/store'
import { docPdf, docTitle, fileName, receiptPdf } from '../finance/documents'
import { drawQr, isDark, readPayQr, type Qr } from '../finance/qr'
import { removeFile, serveFile } from '../storage'
import { monthMoney, runRepeats, toPay } from '../finance/expenses'
import { unprintable } from '../finance/pdf-writer'

// Owner only, all of it: pages, PDFs, exports and forms. Everyone else gets the same "Not found" as a page that doesn't exist.
export const finance = new Hono<AppEnv>()
finance.use('*', requireOwner)

export type Ctx = Context<AppEnv>
const METHODS = ['BML transfer', 'Other bank transfer', 'Cash', 'Payoneer', 'Other'] as const
export const go = (c: Ctx, path: string, q: { error?: string; done?: string } = {}) => {
  const p = new URLSearchParams(q as Record<string, string>).toString()
  return c.redirect(`/finance${path}${p ? `?${p}` : ''}`)
}
const cantPrint = (...texts: (string | null | undefined)[]) => {
  const bad = unprintable(texts.filter(Boolean).join('\n'))
  return bad.length ? `The PDF font only has Latin letters, so it can't print: ${bad.slice(0, 5).join(' ')}` : null
}

const DONE: Record<string, string> = {
  saved: 'Saved.',
  issued: 'Issued and locked. Now send it to the client.',
  sent: 'Emailed to the client with the PDF attached.',
  notsent: "Marked as sent. Email isn't switched on here, so nothing was actually emailed.",
  marked: 'Marked as sent.',
  accepted: 'Quote accepted.',
  declined: 'Marked as declined.',
  paid: 'Payment recorded and a receipt is ready.',
  refunded: 'Refund recorded.',
  credited: 'Credit note issued.',
  voided: 'Voided. It stays in your records with its number.',
  deleted: 'Draft deleted.',
  held: 'Final files are on hold. The team only sees "Release pending".',
  released: 'Final files can be delivered.',
  copied: 'Copied to a new draft.',
  slip: 'Transfer slip saved with the payment.',
  unslipped: 'Transfer slip removed.',
  spent: 'Expense saved.',
  topay: "Saved under To pay. We'll remind you on the day.",
  unspent: 'Expense deleted.',
  qr: 'QR code saved. New rufiyaa invoices will show it.',
  noqr: 'QR code removed.',
}

const TABS = [
  ['/finance', 'Overview'], ['/finance/expenses', 'Expenses'], ['/finance/invoices', 'Invoices'], ['/finance/quotes', 'Quotes'], ['/finance/payments', 'Payments'],
  ['/finance/retainers', 'Retainers'], ['/finance/clients', 'Clients'], ['/finance/settings', 'Settings'],
]

export const Page = (props: { c: Ctx; title: string; tab?: string; crumbs?: Child; action?: Child; sub?: Child; narrow?: boolean; error?: string; children: Child }) => {
  const { c } = props
  const error = props.error ?? c.req.query('error')
  const done = c.req.query('done')
  return (
    <Layout title={props.title} user={c.get('user')} at="/finance">
      <link rel="stylesheet" href="/finance.css" />
      <script type="module" src="/finance.js"></script>
      <main id="main" class={props.narrow ? 'narrow' : ''}>
        {props.tab && <nav class="versions fin-tabs" aria-label="Finance">{TABS.map(([href, label]) => <a href={href} aria-current={props.tab === href ? 'page' : undefined}>{label}</a>)}</nav>}
        <div class="head">
          {props.crumbs && <div class="crumbs"><a href="/finance">Finance</a>{props.crumbs}</div>}
          <div class="head-row"><Title>{props.title}</Title>{props.action && <div class="row">{props.action}</div>}</div>
          {props.sub}
        </div>
        <div class="stack" style="margin-bottom:24px">
          {c.env.PREVIEW_CODES === 'true' && <div class="notice info">This is the preview site, and anyone with its address can log in. Don't put real clients, bank details or amounts here.</div>}
          {error && <div class="error" role="alert">{error}</div>}
          {done && DONE[done] && <div class="notice" role="status">{DONE[done]}</div>}
        </div>
        {props.children}
      </main>
    </Layout>
  )
}

const LOOK: Record<State['id'], { tone: Tone; icon: IconName }> = {
  draft: { tone: 'grey', icon: 'todo' }, open: { tone: 'yellow', icon: 'send' }, part: { tone: 'blue', icon: 'progress' },
  paid: { tone: 'green', icon: 'approved' }, overdue: { tone: 'red', icon: 'late' }, void: { tone: 'grey', icon: 'cancelled' },
}
const Pill = (props: { s: State }) => <Chip {...LOOK[props.s.id]}>{props.s.label}</Chip>
const Empty = (props: { children: Child }) => <div class="empty">{props.children}</div>

/** One picture or PDF: drop it, paste it or choose it. Pasting anywhere on the page fills the first one showing. */
export const Drop = (props: { id: string; name: string; title: string; help: string; accept: string; qr?: boolean }) => (
  <div class="fin-drop" data-slip data-qr={props.qr ? '1' : undefined}>
    <div class="drop"><strong>{props.title}</strong><span>{props.help}</span><input type="file" id={props.id} name={props.name} accept={props.accept} aria-label={props.title} /></div>
    <div class="fin-picked" hidden><img alt="" hidden /><span></span><button class="btn quiet small" type="button" data-slip-clear>Remove</button></div>
    <button class="btn ghost small" type="button" data-slip-paste hidden>Paste picture</button>
  </div>
)
const SLIP = 'image/png,image/jpeg,image/webp,application/pdf'
export { Empty, Pill, SLIP }

const KIND: Record<string, string> = { quote: 'quote', invoice: 'invoice', credit: 'credit note' }
const dueText = (d: Doc) => {
  if (d.status === 'draft') return 'Not issued'
  if (d.kind === 'quote') return d.status === 'issued' ? `Valid until ${fullDay(d.due_on!)}` : fullDay(d.issued_on!)
  if (d.kind === 'credit') return fullDay(d.issued_on!)
  return `Due ${fullDay(d.due_on!)}`
}
const DocRows = (props: { rows: (Doc | Invoice)[]; hideClient?: boolean }) => (
  <ul class="list">
    {props.rows.map((d) => (
      <li>
        <div class="item fin">
          <div>
            <a class="title" href={`/finance/docs/${d.id}`}>{d.title}</a>
            <div class="small muted">{d.number ?? `Draft ${KIND[d.kind]}`}{!props.hideClient && ` · ${d.client_name}`}</div>
          </div>
          <div class="small muted nums hide-s">{dueText(d)}</div>
          <div class="nums fin-amount">
            {money('balance' in d && d.status === 'issued' && d.balance > 0 ? d.balance : d.total, d.currency)}
            {'balance' in d && d.status === 'issued' && d.balance > 0 && d.balance < d.total && <div class="small muted">of {amount(d.total)}</div>}
          </div>
          <div class="end"><Pill s={stateOf(d)} /></div>
        </div>
      </li>
    ))}
  </ul>
)

/** One total per currency, since rufiyaa and dollars can't be added together. */
export const Sum = (props: { rows: { currency: string; n: number }[] }) => {
  const by = CURRENCIES.map((cur) => ({ cur, n: props.rows.filter((r) => r.currency === cur).reduce((s, r) => s + r.n, 0) })).filter((x) => x.n !== 0)
  return <b>{by.length ? by.map((x) => <span>{money(x.n, x.cur)}</span>) : <span>MVR 0.00</span>}</b>
}

// ---------- Overview ----------
finance.get('/', async (c) => {
  await Promise.all([runRetainers(c.env), runRepeats(c.env)])
  const t = today(), month = t.slice(0, 7)
  const [inv, quotes, s, flow, bills] = await Promise.all([
    listInvoices(c.env, "i.status IN ('draft','issued')"),
    listDocs(c.env, 'quote', "d.status IN ('draft','issued')"),
    getSettings(c.env),
    monthMoney(c.env, month),
    toPay(c.env),
  ])
  const income = flow.received
  const open = inv.filter((i) => i.status === 'issued' && i.balance > 0)
  const late = open.filter((i) => i.due_on! < t)
  const drafts = [...inv.filter((i) => i.status === 'draft'), ...quotes.filter((q) => q.status === 'draft')]
  const refunds = inv.filter((i) => i.status === 'issued' && i.balance < 0)
  const waiting = quotes.filter((q) => q.status === 'issued')
  const owed = (rows: Invoice[]) => rows.map((i) => ({ currency: i.currency, n: i.balance }))
  const setup = [!s.bank_mvr && !s.pay_qr && 'your bank details', !s.address && 'your address', !s.email && 'your email'].filter(Boolean)
  return c.html(
    <Page c={c} title="Finance" tab="/finance" action={<><a class="btn" href="/finance/expenses/new">Add expense</a><a class="btn ghost" href="/finance/new?kind=invoice">New invoice</a><a class="btn ghost" href="/finance/new?kind=quote">New quote</a></>}>
      {setup.length > 0 && (
        <div class="card next" style="margin-bottom:32px"><h3>Finish setting up</h3><p class="soft">Add {setup.join(' and ').replace(/ and (?=.* and )/g, ', ')} so they show on your PDFs.</p><a class="btn" href="/finance/settings">Open settings</a></div>
      )}
      <div class="stats fin-stats">
        <a class={`stat t-yellow ${open.length ? 'on' : ''}`} href="/finance/invoices?show=unpaid"><span class="stat-h"><Icon name="send" />Waiting to be paid</span><Sum rows={owed(open)} /></a>
        <a class={`stat t-red ${late.length ? 'on' : ''}`} href="/finance/invoices?show=overdue"><span class="stat-h"><Icon name="late" />Overdue</span><Sum rows={owed(late)} /></a>
        <a class={`stat t-green ${income.length ? 'on' : ''}`} href="/finance/payments"><span class="stat-h"><Icon name="approved" />Received this month</span><Sum rows={income} /></a>
      </div>
      <div class="stack wide">
        <section class="card fin-out">
          <div><h2>Spending this month</h2><p class="small muted">{bills.length ? `${bills.length} still to pay` : 'Nothing waiting to be paid'}</p></div>
          <dl><div><dt>Spent</dt><dd><Sum rows={flow.spent} /></dd></div><div><dt>Left over</dt><dd><Sum rows={flow.left} /></dd></div></dl>
          <a class="btn ghost small" href="/finance/expenses">Open expenses</a>
        </section>
        {late.length > 0 && <section><div class="section-head"><h2>Overdue</h2></div><DocRows rows={late} /></section>}
        {refunds.length > 0 && <section><div class="section-head"><h2>Refunds you owe</h2></div><DocRows rows={refunds} /></section>}
        {drafts.length > 0 && <section><div class="section-head"><h2>Drafts to finish</h2></div><DocRows rows={drafts} /></section>}
        {open.length > late.length && <section><div class="section-head"><h2>Waiting to be paid</h2></div><DocRows rows={open.filter((i) => i.due_on! >= t)} /></section>}
        {waiting.length > 0 && <section><div class="section-head"><h2>Quotes waiting for an answer</h2></div><DocRows rows={waiting} /></section>}
        {!open.length && !drafts.length && !waiting.length && !refunds.length && <Empty><p>Nothing is waiting on you. Start with a quote, and it turns into invoices once the client says yes.</p></Empty>}
      </div>
    </Page>,
  )
})

// ---------- Lists ----------
const SHOW: Record<string, { label: string; match: (i: Invoice) => boolean }> = {
  all: { label: 'All', match: () => true },
  unpaid: { label: 'Unpaid', match: (i) => i.status === 'issued' && i.balance > 0 },
  overdue: { label: 'Overdue', match: (i) => i.status === 'issued' && i.balance > 0 && i.due_on! < today() },
  paid: { label: 'Paid', match: (i) => i.status === 'issued' && i.balance <= 0 },
  draft: { label: 'Drafts', match: (i) => i.status === 'draft' },
}
finance.get('/invoices', async (c) => {
  const show = pick(c.req.query('show'), Object.keys(SHOW), 'all')
  const [all, credits] = await Promise.all([listInvoices(c.env), show === 'all' ? listDocs(c.env, 'credit') : []])
  const rows = all.filter(SHOW[show].match)
  return c.html(
    <Page c={c} title="Invoices" tab="/finance/invoices" action={<><a class="btn ghost" href="/finance/export/invoices.csv">Export</a><a class="btn" href="/finance/new?kind=invoice">New invoice</a></>}>
      <div class="stack wide">
        <section>
          <nav class="versions" aria-label="Filter" style="margin-bottom:16px">{Object.entries(SHOW).map(([k, v]) => <a href={`/finance/invoices?show=${k}`} aria-current={k === show ? 'true' : undefined}>{v.label}</a>)}</nav>
          {rows.length ? <DocRows rows={rows} /> : <Empty><p>No invoices here.</p></Empty>}
        </section>
        {credits.length > 0 && <section><div class="section-head"><h2>Credit notes</h2></div><DocRows rows={credits} /></section>}
      </div>
    </Page>,
  )
})
finance.get('/quotes', async (c) => {
  const rows = await listDocs(c.env, 'quote')
  return c.html(
    <Page c={c} title="Quotes" tab="/finance/quotes" action={<><a class="btn ghost" href="/finance/export/quotes.csv">Export</a><a class="btn" href="/finance/new?kind=quote">New quote</a></>}>
      {rows.length ? <DocRows rows={rows} /> : <Empty><p>No quotes yet.</p></Empty>}
    </Page>,
  )
})

type PaymentRow = Payment & { currency: string; invoice_number: string; client_name: string }
const listPayments = (c: Ctx) =>
  c.env.DB.prepare(
    `SELECT p.*, d.currency, d.number AS invoice_number, c.name AS client_name FROM fin_payments p
     JOIN fin_docs d ON d.id = p.invoice_id JOIN clients c ON c.id = d.client_id ORDER BY p.paid_on DESC, p.created_at DESC, p.rowid DESC`,
  ).all<PaymentRow>().then((r) => r.results)

finance.get('/payments', async (c) => {
  const rows = await listPayments(c)
  return c.html(
    <Page c={c} title="Payments" tab="/finance/payments" action={<a class="btn ghost" href="/finance/export/payments.csv">Export</a>}>
      {rows.length === 0 ? <Empty><p>No payments yet. Open an invoice to record one.</p></Empty> : (
        <ul class="list">
          {rows.map((p) => (
            <li>
              <div class="item fin">
                <div><a class="title" href={`/finance/docs/${p.invoice_id}`}>{p.client_name}</a><div class="small muted">{p.number ?? 'Refund'} · {p.invoice_number} · {p.method}</div></div>
                <div class="small muted nums hide-s">{fullDay(p.paid_on)}</div>
                <div class="nums fin-amount">{p.kind === 'refund' && '-'}{money(p.amount, p.currency)}</div>
                <div class="end">{p.void_at ? <Chip icon="cancelled">Void</Chip> : p.number && <a class="btn ghost small" href={`/finance/payments/${p.id}/pdf`} target="_blank" rel="noopener">Receipt</a>}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>,
  )
})

// ---------- Spreadsheet exports ----------
/** Text starting with = + - or @ could run as a formula in Excel, so it gets a leading apostrophe. */
const cell = (v: string | number | null | undefined) => {
  let s = v == null ? '' : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const dec = (n: number) => Number(plain(n)) // a real number, so negatives stay numbers
export function csv(c: Ctx, name: string, rows: (string | number | null | undefined)[][]) {
  c.header('Content-Type', 'text/csv; charset=utf-8')
  c.header('Content-Disposition', `attachment; filename="kaotive-${name}-${today()}.csv"`)
  return c.body(`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`)
}
const buyerName = (d: Doc) => (d.buyer ? (JSON.parse(d.buyer) as Buyer) : null)
finance.get('/export/invoices.csv', async (c) => {
  const [inv, credits] = await Promise.all([listInvoices(c.env, "i.status != 'draft'"), listDocs(c.env, 'credit', "d.status != 'draft'")])
  const numbers = new Map(inv.map((i) => [i.id, i.number]))
  return csv(c, 'invoices', [
    ['Type', 'Number', 'Status', 'Issued', 'Due', 'Client', 'Client TIN', 'Title', 'Currency', 'Subtotal', 'Discount', 'GST', 'Total', 'Paid', 'Credited', 'Balance', 'For invoice', 'Note'],
    ...inv.map((i) => [docTitle(i), i.number, stateOf(i).label, i.issued_on, i.due_on, buyerName(i)?.name, buyerName(i)?.tin, i.title, i.currency, dec(i.subtotal), dec(i.discount), dec(i.tax), dec(i.total),
      dec(i.paid), dec(i.credited), i.status === 'void' ? 0 : dec(i.balance), '', i.void_reason]),
    ...credits.map((k) => ['Credit note', k.number, 'Issued', k.issued_on, '', buyerName(k)?.name, buyerName(k)?.tin, k.title, k.currency, -dec(k.subtotal), 0, -dec(k.tax), -dec(k.total), '', '', '', numbers.get(k.source_id!), k.terms]),
  ])
})
finance.get('/export/quotes.csv', async (c) => csv(c, 'quotes', [
  ['Number', 'Status', 'Issued', 'Valid until', 'Client', 'Title', 'Currency', 'Total'],
  ...(await listDocs(c.env, 'quote', "d.status != 'draft'")).map((q) => [q.number, stateOf(q).label, q.issued_on, q.due_on, buyerName(q)?.name, q.title, q.currency, dec(q.total)]),
]))
finance.get('/export/payments.csv', async (c) => csv(c, 'payments', [
  ['Type', 'Receipt', 'Date', 'Client', 'Invoice', 'Currency', 'Amount', 'Method', 'Reference', 'Void', 'Void reason'],
  ...(await listPayments(c)).map((p) => [p.kind === 'payment' ? 'Payment' : 'Refund', p.number, p.paid_on, p.client_name, p.invoice_number, p.currency, p.kind === 'refund' ? -dec(p.amount) : dec(p.amount), p.method, p.reference, p.void_at ? 'Yes' : '', p.void_reason]),
]))

// ---------- New and edit ----------
type Row = { description: string; detail: string; qty: string; rate: string }
type Values = {
  title: string; project_id: string; currency: string; days: string; discount: string; discount_kind: string
  schedule: string; deposit: string; terms: string; lines: Row[]
}
const BLANK: Row = { description: '', detail: '', qty: '1', rate: '' }

const LineRow = (props: { l: Row; n: number }) => (
  <fieldset class="fin-line">
    <legend class="sr">Line {props.n}</legend>
    <div class="what">
      <label>Description<input name="line_description" value={props.l.description} maxlength={200} placeholder="Marketing email design" /></label>
      <label>Details (optional)<textarea name="line_detail" maxlength={1000} rows={2}>{props.l.detail}</textarea></label>
    </div>
    <label>Qty<input name="line_qty" value={props.l.qty} inputmode="decimal" /></label>
    <label>Rate<input name="line_rate" value={props.l.rate} inputmode="decimal" placeholder="0.00" /></label>
    <div class="fin-line-end"><span class="small muted">Amount</span><output class="nums">0.00</output><button class="btn quiet small" type="button" data-remove-line>Remove</button></div>
  </fieldset>
)

const Editor = (props: { kind: 'quote' | 'invoice'; action: string; client: Billing; projects: { id: string; name: string }[]; v: Values; s: Settings; button: string }) => {
  const { v, kind } = props
  return (
    <form method="post" action={props.action} class="stack" data-lines data-tax={props.s.gst_registered ? props.s.gst_bp : 0}>
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="client_id" value={props.client.client_id} />
      <div class="card fields">
        <div><label for="title">Title <span class="req">*</span></label><input id="title" name="title" required maxlength={160} value={v.title} placeholder="Brand refresh" /></div>
        <div class="grid2">
          <div>
            <label for="project_id">Project</label>
            <select id="project_id" name="project_id"><option value="">Not linked yet</option>{props.projects.map((p) => <option value={p.id} selected={v.project_id === p.id}>{p.name}</option>)}</select>
          </div>
          <div><label for="currency">Currency</label><select id="currency" name="currency">{CURRENCIES.map((x) => <option value={x} selected={v.currency === x}>{x === 'MVR' ? 'MVR, rufiyaa' : 'USD, US dollars'}</option>)}</select></div>
        </div>
      </div>
      <div class="card">
        <h2>What it's for</h2>
        <div class="fin-lines">{(v.lines.length ? v.lines : [BLANK]).map((l, i) => <LineRow l={l} n={i + 1} />)}</div>
        <button class="btn ghost small" type="button" data-add-line>Add a line</button>
        <div class="grid2">
          <div><label for="discount">Discount</label><input id="discount" name="discount" inputmode="decimal" value={v.discount} placeholder="0" /></div>
          <div><label for="discount_kind">Discount type</label><select id="discount_kind" name="discount_kind"><option value="percent" selected={v.discount_kind === 'percent'}>Percent</option><option value="amount" selected={v.discount_kind === 'amount'}>Fixed amount</option></select></div>
        </div>
        <div class="fin-total" aria-live="polite">
          {!!props.s.gst_registered && <span class="small muted">Includes GST {trimmed(props.s.gst_bp)}%</span>}
          <span class="muted">Total</span><output class="nums" data-total>0.00</output>
        </div>
      </div>
      <div class="card fields">
        <h2>Terms</h2>
        <div class="grid2">
          <div><label for="days">{kind === 'quote' ? 'Valid for (days)' : 'Due in (days)'}</label><input id="days" name="days" inputmode="numeric" required value={v.days} /></div>
          {kind === 'quote' && (
            <div>
              <label for="schedule">How they pay</label>
              <select id="schedule" name="schedule">
                {Object.entries(SCHEDULES).map(([id, x]) => <option value={id} selected={v.schedule === id}>{x.label}</option>)}
                <option value={CUSTOM} selected={v.schedule === CUSTOM}>Another split</option>
              </select>
            </div>
          )}
        </div>
        {kind === 'quote' && <div data-custom><label for="deposit">Deposit percent, for another split</label><input id="deposit" name="deposit" inputmode="numeric" value={v.deposit} placeholder="30" /></div>}
        <div><label for="terms">Terms shown on the PDF</label><textarea id="terms" name="terms" maxlength={3000}>{v.terms}</textarea></div>
      </div>
      <div class="row"><button class="btn" type="submit">{props.button}</button></div>
    </form>
  )
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === 'string' ? x : ''))

function readValues(f: Record<string, unknown>): Values {
  const d = list(f.line_description), t = list(f.line_detail), q = list(f.line_qty), r = list(f.line_rate)
  const s = (k: string) => (typeof f[k] === 'string' ? (f[k] as string).trim() : '')
  return {
    title: s('title'), project_id: s('project_id'), currency: s('currency'), days: s('days'), discount: s('discount'), discount_kind: s('discount_kind'),
    schedule: s('schedule'), deposit: s('deposit'), terms: s('terms'),
    lines: d.slice(0, 100).map((x, i) => ({ description: x.trim(), detail: (t[i] ?? '').trim(), qty: (q[i] ?? '').trim(), rate: (r[i] ?? '').trim() })),
  }
}

const MAX_TOTAL = 100_000_000_000
/** Checks every field and turns it into whole numbers, or says what's wrong. */
function readDraft(v: Values, kind: 'quote' | 'invoice', client: Billing, projects: { id: string }[]): DraftInput | string {
  if (!v.title) return 'Give it a title.'
  const lines: LineInput[] = []
  for (const [i, l] of v.lines.entries()) {
    if (!l.description && !l.detail && !l.rate) continue
    const qty = parseHundredths(l.qty), rate = parseMoney(l.rate)
    if (!l.description) return `Line ${i + 1} needs a description.`
    if (!qty || qty > 1_000_000) return `Line ${i + 1} needs a quantity between 0.01 and 10,000.`
    if (rate === null) return `Line ${i + 1} needs a rate, such as 4000 or 4,000.50.`
    if ((qty * rate) / 100 > MAX_TOTAL) return `Line ${i + 1} is too large.`
    lines.push({ description: l.description.slice(0, 200), detail: l.detail.slice(0, 1000) || null, qty, rate })
  }
  if (!lines.length) return 'Add at least one line.'
  if (lines.reduce((s, l) => s + (l.qty * l.rate) / 100, 0) > MAX_TOTAL) return 'The total is too large.'
  const discountKind = pick(v.discount_kind, ['percent', 'amount'], 'percent')
  const discount = v.discount ? parseHundredths(v.discount) : 0
  if (discount === null || (discountKind === 'percent' && discount > 10_000)) return 'The discount should be a number, up to 100 for a percentage.'
  if (!/^\d{1,3}$/.test(v.days)) return 'Days should be a whole number.'
  const schedule = kind === 'quote' ? readSchedule(v.schedule, v.deposit) : null
  if (kind === 'quote' && !schedule) return 'The deposit should be a whole percentage from 1 to 99.'
  const bad = cantPrint(v.title, v.terms, ...lines.flatMap((l) => [l.description, l.detail]))
  if (bad) return bad
  return {
    kind, client_id: client.client_id, project_id: projects.find((p) => p.id === v.project_id)?.id ?? null, title: v.title.slice(0, 160),
    currency: pick(v.currency, CURRENCIES, 'MVR'), days: Number(v.days), discount: { kind: discountKind, value: discount }, terms: v.terms.slice(0, 3000) || null, schedule, lines,
  }
}
const clientProjects = (c: Ctx, clientId: string) =>
  c.env.DB.prepare('SELECT id, name, kind, status, release_hold FROM projects WHERE client_id = ? ORDER BY status, created_at DESC').bind(clientId)
    .all<{ id: string; name: string; kind: string; status: string; release_hold: number }>().then((r) => r.results)

finance.get('/new', async (c) => {
  const kind = pick(c.req.query('kind'), ['quote', 'invoice'], 'quote')
  const id = c.req.query('client')
  if (!id) {
    const all = await listBilling(c.env)
    return c.html(
      <Page c={c} title={`New ${kind}`} crumbs={<a href={`/finance/${kind}s`}>{kind === 'quote' ? 'Quotes' : 'Invoices'}</a>} narrow sub={<p class="lead">Who is it for?</p>}>
        {all.length === 0 ? <Empty><p>Add a client first.</p><a class="btn" href="/clients/new">New client</a></Empty> : (
          <ul class="list">{all.map((b) => <li><div class="item people"><a class="title" href={`/finance/new?kind=${kind}&client=${b.client_id}`}>{b.name}</a></div></li>)}</ul>
        )}
      </Page>,
    )
  }
  const [b, s, projects] = await Promise.all([getBilling(c.env, id), getSettings(c.env), clientProjects(c, id)])
  if (!b) return c.notFound()
  const v: Values = {
    title: '', project_id: projects.length === 1 ? projects[0].id : '', currency: b.currency, days: String(kind === 'quote' ? s.quote_days : b.invoice_days ?? s.invoice_days),
    discount: '', discount_kind: 'percent', schedule: '50-50', deposit: '', terms: kind === 'quote' ? s.quote_terms : s.invoice_terms, lines: [],
  }
  return c.html(
    <Page c={c} title={`New ${kind}`} crumbs={<a href={`/finance/clients/${id}`}>{b.name}</a>} narrow>
      <Editor kind={kind} action="/finance/docs" client={b} projects={projects} v={v} s={s} button="Save draft" />
    </Page>,
  )
})

finance.post('/docs', async (c) => {
  const f = await c.req.parseBody({ all: true })
  const kind = pick(f.kind, ['quote', 'invoice'], 'quote')
  const [b, s] = await Promise.all([getBilling(c.env, String(f.client_id ?? '')), getSettings(c.env)])
  if (!b) return c.notFound()
  const projects = await clientProjects(c, b.client_id)
  const v = readValues(f)
  const x = readDraft(v, kind, b, projects)
  if (typeof x === 'string') {
    return c.html(
      <Page c={c} title={`New ${kind}`} crumbs={<a href={`/finance/clients/${b.client_id}`}>{b.name}</a>} narrow error={x}>
        <Editor kind={kind} action="/finance/docs" client={b} projects={projects} v={v} s={s} button="Save draft" />
      </Page>, 400)
  }
  return go(c, `/docs/${await createDraft(c.env, x, c.get('user')!.name)}`)
})

const editable = (d: Doc | null): d is Doc & { kind: 'quote' | 'invoice' } => !!d && d.status === 'draft' && d.kind !== 'credit'

finance.get('/docs/:id/edit', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!editable(d)) return c.notFound()
  const [b, s, projects, lines] = await Promise.all([getBilling(c.env, d.client_id), getSettings(c.env), clientProjects(c, d.client_id), getLines(c.env, d.id)])
  const steps = d.schedule ? (JSON.parse(d.schedule) as Step[]) : SCHEDULES['50-50'].steps
  const v: Values = {
    title: d.title, project_id: d.project_id ?? '', currency: d.currency, days: String(d.days), discount: d.discount_value ? trimmed(d.discount_value) : '', discount_kind: d.discount_kind,
    schedule: scheduleId(steps), deposit: String(steps[0].percent), terms: d.terms ?? '',
    lines: lines.map((l) => ({ description: l.description, detail: l.detail ?? '', qty: trimmed(l.qty), rate: plain(l.rate) })),
  }
  return c.html(
    <Page c={c} title={`Edit ${d.kind}`} crumbs={<a href={`/finance/docs/${d.id}`}>{d.title}</a>} narrow>
      <Editor kind={d.kind} action={`/finance/docs/${d.id}`} client={b!} projects={projects} v={v} s={s} button="Save changes" />
    </Page>,
  )
})

finance.post('/docs/:id', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d) return c.notFound()
  if (!editable(d)) return go(c, `/docs/${d.id}`, { error: 'This has been issued, so it is locked.' })
  const f = await c.req.parseBody({ all: true })
  const [b, s, projects] = await Promise.all([getBilling(c.env, d.client_id), getSettings(c.env), clientProjects(c, d.client_id)])
  const v = readValues(f)
  const x = readDraft(v, d.kind, b!, projects)
  if (typeof x === 'string') {
    return c.html(
      <Page c={c} title={`Edit ${d.kind}`} crumbs={<a href={`/finance/docs/${d.id}`}>{d.title}</a>} narrow error={x}>
        <Editor kind={d.kind} action={`/finance/docs/${d.id}`} client={b!} projects={projects} v={v} s={s} button="Save changes" />
      </Page>, 400)
  }
  return go(c, `/docs/${d.id}`, (await saveDraft(c.env, d.id, x)) ? { done: 'saved' } : { error: 'This has been issued, so it is locked.' })
})

// ---------- One document ----------
const waLink = (phone: string | null, text: string) => `https://wa.me/${(phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`

function letter(d: Doc | Invoice, buyer: Buyer, seller: { name: string }) {
  const hi = `Hi ${(buyer.attention ?? buyer.name).trim()},`
  const what = `${docTitle(d).toLowerCase()} ${d.number}`
  const send = d.kind === 'quote'
    ? `${hi}\n\nHere is ${what} for ${d.title}, for ${money(d.total, d.currency)}. It's valid until ${fullDay(d.due_on!)}. Reply to let us know if you'd like to go ahead, or if you have any questions.\n\nThank you,\n${seller.name}`
    : d.kind === 'credit'
      ? `${hi}\n\nHere is ${what}, for ${money(d.total, d.currency)}.\n\nThank you,\n${seller.name}`
      : 'balance' in d && d.balance <= 0
        ? `${hi}\n\nThank you, ${what} for ${d.title} is paid in full. Your paid copy is attached.\n\n${seller.name}`
      : `${hi}\n\nHere is ${what} for ${d.title}, for ${money(d.total, d.currency)}, due by ${fullDay(d.due_on!)}. The PDF shows how to pay. Please use ${d.number} as the reference.\n\nThank you,\n${seller.name}`
  const remind = 'balance' in d
    ? `${hi}\n\nA quick reminder that ${money(d.balance, d.currency)} for invoice ${d.number} ${d.due_on! < today() ? 'was' : 'is'} due on ${fullDay(d.due_on!)}. If you've already sent it, please share the transfer slip with us.\n\nThank you,\n${seller.name}`
    : ''
  return { send, remind }
}

finance.get('/docs/:id', async (c) => {
  const base = await getDoc(c.env, c.req.param('id'))
  if (!base) return c.notFound()
  const inv = base.kind === 'invoice' ? await getInvoice(c.env, base.id) : null
  const d: Doc | Invoice = inv ?? base
  const [lines, pays, who, billing, source, linked, events, project, slips, alike] = await Promise.all([
    getLines(c.env, d.id), inv ? getPayments(c.env, d.id) : [], partiesOf(c.env, d), getBilling(c.env, d.client_id),
    d.source_id ? getDoc(c.env, d.source_id) : null,
    d.kind === 'quote' ? listInvoices(c.env, 'i.source_id = ?', [d.id]) : inv ? listDocs(c.env, 'credit', 'd.source_id = ?', [d.id]) : [],
    c.env.DB.prepare('SELECT actor, action, created_at FROM fin_events WHERE doc_id = ? ORDER BY created_at DESC, rowid DESC').bind(d.id).all<{ actor: string; action: string; created_at: number }>().then((r) => r.results),
    d.project_id ? c.env.DB.prepare('SELECT id, name, release_hold FROM projects WHERE id = ?').bind(d.project_id).first<{ id: string; name: string; release_hold: number }>() : null,
    inv ? getSlips(c.env, d.id) : [], inv ? lookAlikes(c.env, d.id) : [],
  ])
  const state = stateOf(d)
  const at = `/finance/docs/${d.id}`
  const next = d.kind === 'quote' && d.status === 'accepted' ? await nextStep(c.env, d) : null
  const msg = d.number ? letter(d, who.buyer, who.seller) : null
  const steps = d.schedule ? (JSON.parse(d.schedule) as Step[]) : null
  const parts = steps ? split(d.total, steps) : []
  const live = pays.filter((p) => !p.void_at)

  const Share = () => (
    <div class="row">
      <a class="btn ghost" href={`${at}/pdf`} target="_blank" rel="noopener">Open PDF</a>
      <button class="btn ghost" type="button" hidden data-share={`${at}/pdf`} data-name={fileName(d.number, who.buyer)}>Share PDF</button>
    </div>
  )
  const Send = (p: { what: 'send' | 'remind'; primary?: boolean }) => (
    <form method="post" action={`${at}/${p.what}`} class="fields">
      <div><label for={`to_${p.what}`}>Email to</label><input id={`to_${p.what}`} name="to" type="email" required value={who.buyer.email ?? billing?.email ?? ''} /></div>
      <div><label for={`m_${p.what}`}>Message</label><textarea id={`m_${p.what}`} name="message" required maxlength={5000} style="min-height:190px">{msg![p.what]}</textarea></div>
      <button class={`btn block ${p.primary ? '' : 'ghost'}`} type="submit">{p.what === 'send' ? 'Email it with the PDF' : 'Email the reminder'}</button>
      <a class="btn ghost block" href={waLink(billing?.phone ?? null, msg![p.what])} target="_blank" rel="noopener noreferrer">Write on WhatsApp instead</a>
    </form>
  )
  const Act = (p: { to: string; label: string; ghost?: boolean }) => <form method="post" action={`${at}/${p.to}`}><button class={`btn block ${p.ghost ? 'ghost' : ''}`} type="submit">{p.label}</button></form>
  const Void = () => (
    <details>
      <summary>Void this {KIND[d.kind]}</summary>
      <form method="post" action={`${at}/void`} class="fields">
        <p class="help" style="margin-top:0">Use this for mistakes. It keeps its number and stays in your records.</p>
        <div><label for="void_reason">Reason</label><input id="void_reason" name="reason" required maxlength={300} /></div>
        <button class="btn ghost block" type="submit">Void it</button>
      </form>
    </details>
  )
  const PayForm = (p: { refund?: boolean; max: number }) => (
    <form method="post" action={`${at}/${p.refund ? 'refund' : 'pay'}`} enctype="multipart/form-data" class="fields">
      <Drop id="slip" name="slip" title={p.refund ? 'Your transfer slip' : "Client's BML receipt"} help="Drop it here, paste it, or tap to choose. Optional." accept={SLIP} />
      <div><label for="amount">Amount ({d.currency})</label><input id="amount" name="amount" inputmode="decimal" required value={plain(p.max)} /></div>
      <div class="fields">
        <div><label for="paid_on">Date</label><input id="paid_on" name="paid_on" type="date" required max={today()} value={today()} /></div>
        <div><label for="method">How</label><select id="method" name="method">{METHODS.map((m) => <option value={m}>{m}</option>)}</select></div>
      </div>
      <div><label for="reference">Bank reference</label><input id="reference" name="reference" maxlength={120} /></div>
      <button class="btn block" type="submit">{p.refund ? 'Record refund' : 'Record payment'}</button>
    </form>
  )

  return c.html(
    <Page c={c} title={d.number ?? `Draft ${KIND[d.kind]}`} crumbs={<><a href={d.kind === 'quote' ? '/finance/quotes' : '/finance/invoices'}>{d.kind === 'quote' ? 'Quotes' : 'Invoices'}</a><a href={`/finance/clients/${d.client_id}`}>{d.client_name}</a></>}
      sub={<div class="row"><Pill s={state} /><span class="small muted">{dueText(d)}</span>{d.sent_at && <span class="small muted">Sent {fmtTime(d.sent_at)}{d.sent_to && ` to ${d.sent_to}`}</span>}</div>}>
      <div class="split">
        <div class="stack wide">
          <section class="card">
            <div><h2>{d.title}</h2><p class="small muted">For {who.buyer.name}{project && ` · ${project.name}`}{source && <> · <a href={`/finance/docs/${source.id}`}>{source.number}</a></>}</p></div>
            {d.status === 'void' && <div class="error">Void. {d.void_reason}</div>}
            <table class="fin-table">
              <thead><tr><th>Description</th><th class="n hide-s">Qty</th><th class="n hide-s">Rate</th><th class="n">Amount</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr><td><strong>{l.description}</strong>{l.detail && <div class="small muted pre">{l.detail}</div>}</td><td class="n hide-s">{trimmed(l.qty)}</td><td class="n hide-s">{amount(l.rate)}</td><td class="n">{amount(l.amount)}</td></tr>
                ))}
              </tbody>
            </table>
            <dl class="fin-sums nums">
              {(d.discount > 0 || d.tax_bp > 0) && <div><dt>Subtotal</dt><dd>{amount(d.subtotal)}</dd></div>}
              {d.discount > 0 && <div><dt>Discount{d.discount_kind === 'percent' && ` ${trimmed(d.discount_value)}%`}</dt><dd>-{amount(d.discount)}</dd></div>}
              {d.tax_bp > 0 && <div><dt>GST {trimmed(d.tax_bp)}%</dt><dd>{amount(d.tax)}</dd></div>}
              <div class="total"><dt>Total</dt><dd>{money(d.total, d.currency)}</dd></div>
              {inv && inv.credited > 0 && <div><dt>Credited</dt><dd>-{amount(inv.credited)}</dd></div>}
              {inv && inv.paid !== 0 && <div><dt>Paid</dt><dd>-{amount(inv.paid)}</dd></div>}
              {inv && inv.status === 'issued' && (inv.paid !== 0 || inv.credited > 0) && <div class="total"><dt>{inv.balance < 0 ? 'To refund' : 'Left to pay'}</dt><dd>{money(Math.abs(inv.balance), inv.currency)}</dd></div>}
            </dl>
            {steps && <div><p class="label">How they pay</p><ul class="files">{steps.map((s, i) => <li><span class="name">{s.label}{steps.length > 1 && ` (${s.percent}%)`}</span><span class="nums">{money(parts[i], d.currency)}</span></li>)}</ul></div>}
            {d.terms && <div><p class="label">{d.kind === 'credit' ? 'Reason' : 'Terms'}</p><p class="pre soft">{d.terms}</p></div>}
          </section>

          {linked.length > 0 && <section><div class="section-head"><h2>{d.kind === 'quote' ? 'Invoices from this quote' : 'Credit notes'}</h2></div><DocRows rows={linked} hideClient /></section>}

          {pays.length > 0 && (
            <section>
              <div class="section-head"><h2>Payments</h2></div>
              <ul class="list">
                {pays.map((p) => (
                  <li>
                    <div class="fin-pay">
                      <div class="row between">
                        <div><strong class="nums">{p.kind === 'refund' && 'Refund: '}{money(p.amount, d.currency)}</strong><div class="small muted">{[p.number, fullDay(p.paid_on), p.method, p.reference].filter(Boolean).join(' · ')}</div></div>
                        {p.void_at ? <Chip icon="cancelled">Void</Chip> : p.number && (
                          <div class="row">
                            <a class="btn ghost small" href={`/finance/payments/${p.id}/pdf`} target="_blank" rel="noopener">Receipt</a>
                            <button class="btn ghost small" type="button" hidden data-share={`/finance/payments/${p.id}/pdf`} data-name={fileName(p.number, who.buyer)}>Share</button>
                          </div>
                        )}
                      </div>
                      {alike.filter((x) => x.payment_id === p.id).slice(0, 1).map((x) => (
                        <p class="error fin-alike">{x.number} on {x.invoice_number} has the same slip or bank reference. Check this transfer isn't counted twice.</p>
                      ))}
                      {slips.filter((x) => x.payment_id === p.id).map((x) => (
                        <div class="fin-picked">
                          <a href={`/finance/slips/${x.id}`} target="_blank" rel="noopener">{x.mime.startsWith('image/') ? <img src={`/finance/slips/${x.id}`} alt="Transfer slip" loading="lazy" /> : 'Open the slip (PDF)'}</a>
                          <span class="small muted">Transfer slip</span>
                          <form method="post" action={`/finance/slips/${x.id}/remove`}><button class="btn quiet small" type="submit">Remove</button></form>
                        </div>
                      ))}
                      {p.void_at ? <p class="small muted">Voided: {p.void_reason}</p> : (
                        <details>
                          <summary>{p.sent_at ? `Receipt emailed ${fmtTime(p.sent_at)}` : p.number ? 'Email the receipt, add a slip or fix a mistake' : 'Add a slip or fix a mistake'}</summary>
                          {p.number && (
                            <form method="post" action={`/finance/payments/${p.id}/send`} class="row fin-inline">
                              <input name="to" type="email" required aria-label="Email the receipt to" value={who.buyer.email ?? billing?.email ?? ''} placeholder="client@business.mv" /><button class="btn ghost" type="submit">Email receipt</button>
                            </form>
                          )}
                          <form method="post" action={`/finance/payments/${p.id}/slip`} enctype="multipart/form-data" class="fields fin-addslip">
                            <Drop id={`slip_${p.id}`} name="slip" title="Add the BML receipt" help="Drop it here, paste it, or tap to choose." accept={SLIP} />
                            <button class="btn ghost" type="submit">Save slip</button>
                          </form>
                          <form method="post" action={`/finance/payments/${p.id}/void`} class="row fin-inline">
                            <input name="reason" required maxlength={300} aria-label="Why it's wrong" placeholder="Entered twice" /><button class="btn ghost" type="submit">Void this entry</button>
                          </form>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside class="stack">
          {d.status === 'draft' && (
            <div class="card next">
              <p class="eyebrow">Next step</p><h3>Check it, then issue it</h3>
              <p class="small soft">Issuing gives it a number and today's date, and locks it. Nothing is sent yet.</p>
              <Act to="issue" label={`Issue ${KIND[d.kind]}`} />
              <a class="btn ghost block" href={`${at}/edit`}>Edit</a>
              <Share />
              <details><summary>Delete this draft</summary><Act to="delete" label="Delete draft" ghost /></details>
            </div>
          )}
          {d.kind === 'quote' && d.status === 'issued' && (
            <div class="card next">
              <p class="eyebrow">{d.sent_at ? 'Waiting for an answer' : 'Next step'}</p><h3>{d.sent_at ? `Has ${d.client_name} said yes?` : 'Send it to the client'}</h3>
              <Share />
              {d.sent_at ? <><Act to="accept" label="They accepted" /><Act to="decline" label="They declined" ghost /><details><summary>Send it again</summary><Send what="send" /></details></>
                : <><Send what="send" primary /><Act to="mark-sent" label="I sent it myself" ghost /><details><summary>They already answered</summary><div class="stack tight"><Act to="accept" label="They accepted" ghost /><Act to="decline" label="They declined" ghost /></div></details></>}
            </div>
          )}
          {d.kind === 'quote' && d.status === 'accepted' && (
            <div class={`card ${next ? 'next' : ''}`}>
              <p class="eyebrow">{next ? 'Next step' : 'Done'}</p>
              {next ? <><h3>{next.step.label}: {money(parts[next.index], d.currency)}</h3><Act to="bill" label="Make the invoice" /></> : <h3>Every step has an invoice</h3>}
              <Share />
            </div>
          )}
          {inv && inv.status === 'issued' && inv.balance > 0 && (
            <>
              {!inv.sent_at && <div class="card next"><p class="eyebrow">Next step</p><h3>Send it to the client</h3><Share /><Send what="send" primary /><Act to="mark-sent" label="I sent it myself" ghost /></div>}
              <div class={`card ${inv.sent_at ? 'next' : ''}`}>
                <h3>Record a payment</h3><p class="small soft">Left to pay: <strong class="nums">{money(inv.balance, inv.currency)}</strong></p>
                <PayForm max={inv.balance} />
              </div>
              {inv.sent_at && <div class="card"><Share /><details open={state.id === 'overdue'}><summary>Send a reminder</summary><Send what="remind" /></details><details><summary>Send the invoice again</summary><Send what="send" /></details></div>}
            </>
          )}
          {inv && inv.status === 'issued' && inv.balance < 0 && <div class="card next"><p class="eyebrow">Next step</p><h3>Refund {money(-inv.balance, inv.currency)}</h3><PayForm refund max={-inv.balance} /></div>}
          {inv && inv.status === 'issued' && inv.balance === 0 && <div class="card"><p class="eyebrow">Done</p><h3>{state.label === 'Credited' ? 'Fully credited' : 'Paid in full'}</h3>
            {state.label === 'Paid' && <p class="small soft">The PDF now has a PAID stamp. <a href={`${at}/pdf?original=1`} target="_blank" rel="noopener">Open it without the stamp</a></p>}
            <Share />{state.label === 'Paid' && <details><summary>Email the paid copy</summary><Send what="send" /></details>}</div>}
          {d.kind === 'credit' && <div class="card"><h3>Credit note</h3><Share /><details open={!d.sent_at}><summary>Send it to the client</summary><Send what="send" /></details></div>}

          {project && d.kind !== 'credit' && (
            <div class={`card ${project.release_hold && inv && inv.balance <= 0 && inv.status === 'issued' ? 'next' : ''}`}>
              <h3>Final files for {project.name}</h3>
              <p class="small soft">{project.release_hold ? 'On hold. The team only sees "Release pending", not why.' : 'The team can deliver final files whenever work is approved.'}</p>
              <form method="post" action={`/finance/projects/${project.id}/hold`}>
                <input type="hidden" name="hold" value={project.release_hold ? '0' : '1'} /><input type="hidden" name="back" value={at} />
                <button class="btn ghost block" type="submit">{project.release_hold ? 'Allow release' : 'Hold final files'}</button>
              </form>
            </div>
          )}

          <div class="card">
            {(d.status !== 'draft' && d.kind !== 'credit') && <details><summary>Copy to a new draft</summary><Act to="copy" label={`Copy ${KIND[d.kind]}`} ghost /></details>}
            {inv && inv.status === 'issued' && inv.credited < inv.total && (
              <details>
                <summary>Reduce it with a credit note</summary>
                <form method="post" action={`${at}/credit`} class="fields">
                  <div><label for="credit_amount">Amount to take off ({d.currency}{d.tax_bp > 0 && ', with GST'})</label><input id="credit_amount" name="amount" inputmode="decimal" required value={plain(inv.balance > 0 ? inv.balance : inv.total - inv.credited)} /></div>
                  <div><label for="credit_reason">Reason, shown to the client</label><input id="credit_reason" name="reason" required maxlength={300} /></div>
                  <button class="btn ghost block" type="submit">Issue credit note</button>
                </form>
              </details>
            )}
            {(d.kind === 'quote' || d.kind === 'invoice') && ['issued', 'accepted', 'declined'].includes(d.status) && live.length === 0 && !linked.some((k) => k.status !== 'void') && <Void />}
            <details><summary>History</summary><ul class="log">{events.map((e) => <li><span class="soft">{e.actor}</span> {e.action}, {fmtTime(e.created_at)}</li>)}</ul></details>
          </div>
        </aside>
      </div>
    </Page>,
  )
})

function pdf(c: Ctx, bytes: Uint8Array, name: string) {
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"` })
}
/** A paid invoice comes out stamped PAID, unless the original is asked for. */
async function makePdf(c: Ctx, d: Doc, original = false) {
  const [lines, who, source, inv, last] = await Promise.all([
    getLines(c.env, d.id), partiesOf(c.env, d), d.source_id ? getDoc(c.env, d.source_id) : null, d.kind === 'invoice' && !original ? getInvoice(c.env, d.id) : null,
    c.env.DB.prepare("SELECT MAX(paid_on) AS on_day FROM fin_payments WHERE invoice_id = ? AND kind = 'payment' AND void_at IS NULL").bind(d.id).first<{ on_day: string | null }>(),
  ])
  const money = inv && { paid: inv.paid, credited: inv.credited, balance: inv.balance, paidOn: last?.on_day ?? null }
  return { bytes: docPdf(d, lines, who.seller, who.buyer, { sourceNumber: source?.number, money }), name: fileName(d.number, who.buyer), who }
}
finance.get('/docs/:id/pdf', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d) return c.notFound()
  const x = await makePdf(c, d, c.req.query('original') === '1')
  return pdf(c, x.bytes, x.name)
})

// ---------- Actions ----------
finance.post('/docs/:id/issue', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d) return c.notFound()
  const error = await issue(c.env, d, c.get('user')!.name)
  return go(c, `/docs/${d.id}`, error ? { error } : { done: 'issued' })
})
finance.post('/docs/:id/delete', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d) return c.notFound()
  const r = await c.env.DB.prepare("DELETE FROM fin_docs WHERE id = ? AND status = 'draft'").bind(d.id).run()
  if (!r.meta.changes) return go(c, `/docs/${d.id}`, { error: 'Issued documents are kept. You can void it instead.' })
  return go(c, `/${d.kind}s`, { done: 'deleted' })
})

/** Emails a PDF to an address the owner typed or confirmed on screen. */
async function mailPdf(c: Ctx, to: string, subject: string, message: string, replyTo: string, bytes: Uint8Array, name: string) {
  await sendEmail(c.env, {
    to, subject, text: message, replyTo: isEmail(replyTo) ? replyTo : undefined, attachment: { name, bytes },
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#0f0f0f;max-width:560px"><p style="font-size:20px;font-weight:700;margin:0 0 24px">kaotive<span style="color:#cf2031">.</span></p><div style="white-space:pre-wrap">${escapeHtml(message)}</div></div>`,
  })
}
const sentAs = (c: Ctx) => (c.env.EMAIL_PROVIDER === 'resend' ? 'sent' : 'notsent')

finance.post('/docs/:id/:what{send|remind}', async (c) => {
  const { id, what } = c.req.param()
  const d = await getDoc(c.env, id)
  if (!d || !d.number || d.status === 'void') return c.notFound()
  const f = await c.req.parseBody()
  const to = str(f.to, 200), message = str(f.message, 5000)
  if (!to || !isEmail(to) || !message) return go(c, `/docs/${id}`, { error: 'Add an email address and a message.' })
  const x = await makePdf(c, d)
  const subject = what === 'remind' ? `Reminder: invoice ${d.number}` : `${docTitle(d)} ${d.number} from ${x.who.seller.name}`
  try {
    await mailPdf(c, to, subject, message, x.who.seller.email, x.bytes, x.name)
  } catch (err) {
    console.error('finance email failed', err)
    return go(c, `/docs/${id}`, { error: "The email didn't go out. Try again, or share the PDF on WhatsApp." })
  }
  await c.env.DB.batch([
    ...(what === 'send' ? [c.env.DB.prepare('UPDATE fin_docs SET sent_at = ?, sent_to = ? WHERE id = ?').bind(now(), to, id)] : []),
    finEvent(c.env, id, c.get('user')!.name, what === 'send' ? `emailed it to ${to}` : `emailed a reminder to ${to}`),
  ])
  return go(c, `/docs/${id}`, { done: sentAs(c) })
})
finance.post('/docs/:id/mark-sent', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d || !d.number || d.status === 'void') return c.notFound()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE fin_docs SET sent_at = ?, sent_to = NULL WHERE id = ?').bind(now(), d.id),
    finEvent(c.env, d.id, c.get('user')!.name, 'marked it as sent'),
  ])
  return go(c, `/docs/${d.id}`, { done: 'marked' })
})

finance.post('/docs/:id/:answer{accept|decline}', async (c) => {
  const { id, answer } = c.req.param()
  const d = await getDoc(c.env, id)
  if (!d || d.kind !== 'quote') return c.notFound()
  const status = answer === 'accept' ? 'accepted' : 'declined'
  const r = await c.env.DB.prepare("UPDATE fin_docs SET status = ? WHERE id = ? AND kind = 'quote' AND status = 'issued'").bind(status, id).run()
  if (!r.meta.changes) return go(c, `/docs/${id}`, { error: 'This quote has already been answered.' })
  await finEvent(c.env, id, c.get('user')!.name, `marked it as ${status}`).run()
  return go(c, `/docs/${id}`, { done: status })
})
finance.post('/docs/:id/bill', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d || d.kind !== 'quote' || d.status !== 'accepted') return c.notFound()
  const id = await billNextStep(c.env, d, c.get('user')!.name)
  return id ? go(c, `/docs/${id}`) : go(c, `/docs/${d.id}`, { error: 'That invoice already exists.' })
})

finance.post('/docs/:id/copy', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d || d.kind === 'credit') return c.notFound()
  const id = await createDraft(c.env, {
    kind: d.kind, client_id: d.client_id, project_id: d.project_id, title: d.title, currency: d.currency, days: d.days, discount: { kind: d.discount_kind, value: d.discount_value },
    terms: d.terms, schedule: d.schedule ? JSON.parse(d.schedule) : null, lines: await getLines(c.env, d.id),
  }, c.get('user')!.name)
  return go(c, `/docs/${id}`, { done: 'copied' })
})
finance.post('/docs/:id/void', async (c) => {
  const d = await getDoc(c.env, c.req.param('id'))
  if (!d) return c.notFound()
  const reason = str((await c.req.parseBody()).reason, 300)
  if (!reason) return go(c, `/docs/${d.id}`, { error: 'Say why it is being voided.' })
  return go(c, `/docs/${d.id}`, (await voidDoc(c.env, d, reason, c.get('user')!.name)) ? { done: 'voided' } : { error: "It has payments, credits or invoices linked to it, so it can't be voided. Use a credit note instead." })
})

/** Shared by payments and refunds. Returns the clean values, or what's wrong. */
async function readMoney(f: Record<string, unknown>) {
  const n = parseMoney(f.amount), on = ymd(f.paid_on), reference = str(f.reference, 120)
  if (!n) return 'Enter an amount, such as 2000 or 2,000.50.'
  if (!on || on > today()) return 'The date should be today or earlier.'
  const bad = cantPrint(reference)
  return bad ?? { amount: n, paid_on: on, method: pick(f.method, METHODS, 'Other') as string, reference }
}
finance.post('/docs/:id/:what{pay|refund}', async (c) => {
  const { id, what } = c.req.param()
  const inv = await getInvoice(c.env, id)
  if (!inv) return c.notFound()
  const f = await c.req.parseBody()
  const x = await readMoney(f)
  if (typeof x === 'string') return go(c, `/docs/${id}`, { error: x })
  const slip = await readSlip(f.slip)
  if (typeof slip === 'string') return go(c, `/docs/${id}`, { error: slip })
  const actor = c.get('user')!.name
  const made = what === 'refund' ? await addRefund(c.env, inv, x, actor) : await addPayment(c.env, inv, x, actor)
  if (!made) return go(c, `/docs/${id}`, { error: what === 'refund' ? "That's more than you owe them." : `That's more than what's left to pay (${money(Math.max(inv.balance, 0), inv.currency)}).` })
  const done = what === 'refund' ? 'refunded' : 'paid'
  // The payment counts even if the picture can't be stored.
  if (slip && !(await saveSlip(c.env, made, id, slip, actor))) return go(c, `/docs/${id}`, { done, error: "The slip couldn't be saved. Add it again under the payment." })
  return go(c, `/docs/${id}`, { done })
})
finance.post('/docs/:id/credit', async (c) => {
  const inv = await getInvoice(c.env, c.req.param('id'))
  if (!inv) return c.notFound()
  const f = await c.req.parseBody()
  const n = parseMoney(f.amount), reason = str(f.reason, 300)
  const error = !n ? 'Enter an amount.' : !reason ? 'Give a reason.' : cantPrint(reason)
  if (error) return go(c, `/docs/${inv.id}`, { error })
  const id = await addCredit(c.env, inv, n!, reason!, c.get('user')!.name)
  return id ? go(c, `/docs/${id}`, { done: 'credited' }) : go(c, `/docs/${inv.id}`, { error: "That's more than the invoice is for." })
})

// ---------- Receipts ----------
async function loadPayment(c: Ctx, id: string) {
  const p = await c.env.DB.prepare('SELECT * FROM fin_payments WHERE id = ?').bind(id).first<Payment>()
  const d = p && (await getDoc(c.env, p.invoice_id))
  return p && d ? { p, d, who: await partiesOf(c.env, d) } : null
}
finance.get('/payments/:id/pdf', async (c) => {
  const x = await loadPayment(c, c.req.param('id'))
  if (!x?.p.number) return c.notFound()
  return pdf(c, receiptPdf(x.p, x.d, x.who.seller, x.who.buyer), fileName(x.p.number, x.who.buyer))
})
finance.post('/payments/:id/send', async (c) => {
  const x = await loadPayment(c, c.req.param('id'))
  if (!x?.p.number || x.p.void_at) return c.notFound()
  const to = str((await c.req.parseBody()).to, 200)
  if (!to || !isEmail(to)) return go(c, `/docs/${x.d.id}`, { error: 'Add an email address.' })
  const { p, d, who } = x
  try {
    await mailPdf(c, to, `Receipt ${p.number} from ${who.seller.name}`,
      `Hi ${who.buyer.attention ?? who.buyer.name},\n\nThank you. We've received ${money(p.amount, d.currency)} for invoice ${d.number}. Your receipt is attached.\n\n${who.seller.name}`,
      who.seller.email, receiptPdf(p, d, who.seller, who.buyer), fileName(p.number, who.buyer))
  } catch (err) {
    console.error('finance email failed', err)
    return go(c, `/docs/${d.id}`, { error: "The email didn't go out. Try again, or share the receipt on WhatsApp." })
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE fin_payments SET sent_at = ? WHERE id = ?').bind(now(), p.id),
    finEvent(c.env, d.id, c.get('user')!.name, `emailed receipt ${p.number} to ${to}`),
  ])
  return go(c, `/docs/${d.id}`, { done: sentAs(c) })
})
finance.post('/payments/:id/slip', async (c) => {
  const x = await loadPayment(c, c.req.param('id'))
  if (!x || x.p.void_at) return c.notFound()
  const slip = await readSlip((await c.req.parseBody()).slip)
  if (!slip || typeof slip === 'string') return go(c, `/docs/${x.d.id}`, { error: slip ?? 'Choose a slip first.' })
  return go(c, `/docs/${x.d.id}`, (await saveSlip(c.env, x.p.id, x.d.id, slip, c.get('user')!.name)) ? { done: 'slip' } : { error: "The slip couldn't be saved. Try again." })
})
const loadSlip = (c: Ctx) =>
  c.env.DB.prepare('SELECT s.*, p.invoice_id FROM fin_slips s JOIN fin_payments p ON p.id = s.payment_id WHERE s.id = ?').bind(c.req.param('id')).first<Slip & { invoice_id: string }>()
finance.get('/slips/:id', async (c) => {
  const s = await loadSlip(c)
  return s ? serveFile(c.env, s, { range: c.req.header('range') }) : c.notFound()
})
finance.post('/slips/:id/remove', async (c) => {
  const s = await loadSlip(c)
  if (!s) return c.notFound()
  await removeFile(c.env, s.storage_key)
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM fin_slips WHERE id = ?').bind(s.id), finEvent(c.env, s.invoice_id, c.get('user')!.name, 'removed a transfer slip')])
  return go(c, `/docs/${s.invoice_id}`, { done: 'unslipped' })
})
finance.post('/payments/:id/void', async (c) => {
  const x = await loadPayment(c, c.req.param('id'))
  if (!x) return c.notFound()
  const reason = str((await c.req.parseBody()).reason, 300)
  if (!reason) return go(c, `/docs/${x.d.id}`, { error: 'Say what was wrong.' })
  const r = await c.env.DB.prepare('UPDATE fin_payments SET void_at = ?, void_reason = ? WHERE id = ? AND void_at IS NULL').bind(now(), reason, x.p.id).run()
  if (r.meta.changes) await finEvent(c.env, x.d.id, c.get('user')!.name, `voided ${x.p.number ?? 'a refund'}: ${reason}`).run()
  return go(c, `/docs/${x.d.id}`, { done: 'voided' })
})

// ---------- Release hold ----------
finance.post('/projects/:id/hold', async (c) => {
  const f = await c.req.parseBody()
  const hold = f.hold === '1' ? 1 : 0
  const p = await c.env.DB.prepare('UPDATE projects SET release_hold = ? WHERE id = ? RETURNING client_id, name').bind(hold, c.req.param('id')).first<{ client_id: string; name: string }>()
  if (!p) return c.notFound()
  await finEvent(c.env, null, c.get('user')!.name, `${hold ? 'held' : 'released'} final files for ${p.name}`, p.client_id).run()
  const back = safePath(f.back)
  return c.redirect(back.startsWith('/finance/') ? `${back}?done=${hold ? 'held' : 'released'}` : back === '/' ? `/finance/clients/${p.client_id}` : back)
})

// ---------- Clients ----------
finance.get('/clients', async (c) => {
  const [all, inv] = await Promise.all([listBilling(c.env), listInvoices(c.env, "i.status = 'issued' AND i.balance != 0")])
  return c.html(
    <Page c={c} title="Clients" tab="/finance/clients">
      {all.length === 0 ? <Empty><p>No clients yet.</p></Empty> : (
        <ul class="list">
          {all.map((b) => {
            const owes = CURRENCIES.map((cur) => ({ cur, n: inv.filter((i) => i.client_id === b.client_id && i.currency === cur).reduce((s, i) => s + i.balance, 0) })).filter((x) => x.n !== 0)
            return <li><div class="item people"><div><a class="title" href={`/finance/clients/${b.client_id}`}>{b.name}</a><div class="small muted">{b.legal_name || b.address ? b.legal_name ?? b.name : 'No billing details yet'}</div></div><span></span><span class="nums">{owes.length ? owes.map((o) => <div>{money(o.n, o.cur)}</div>) : <span class="muted">Nothing owed</span>}</span></div></li>
          })}
        </ul>
      )}
    </Page>,
  )
})
finance.get('/clients/:id', async (c) => {
  const id = c.req.param('id')
  const [b, s, inv, quotes, credits, projects, logins, holds] = await Promise.all([
    getBilling(c.env, id), getSettings(c.env), listInvoices(c.env, 'i.client_id = ?', [id]), listDocs(c.env, 'quote', 'd.client_id = ?', [id]), listDocs(c.env, 'credit', 'd.client_id = ?', [id]), clientProjects(c, id),
    c.env.DB.prepare('SELECT email FROM users WHERE client_id = ? ORDER BY created_at LIMIT 1').bind(id).first<{ email: string }>(),
    c.env.DB.prepare('SELECT actor, action, created_at FROM fin_events WHERE client_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20').bind(id).all<{ actor: string; action: string; created_at: number }>().then((r) => r.results),
  ])
  if (!b) return c.notFound()
  const open = inv.filter((i) => i.status === 'issued')
  return c.html(
    <Page c={c} title={b.name} crumbs={<a href="/finance/clients">Clients</a>} action={<><a class="btn ghost" href={`/finance/new?kind=invoice&client=${id}`}>New invoice</a><a class="btn" href={`/finance/new?kind=quote&client=${id}`}>New quote</a></>}>
      <div class="split">
        <div class="stack wide">
          <div class="stats fin-stats two">
            <div class="stat"><span class="stat-h"><Icon name="clock" />Owes now</span><Sum rows={open.map((i) => ({ currency: i.currency, n: i.balance }))} /></div>
            <div class="stat"><span class="stat-h"><Icon name="approved" />Paid so far</span><Sum rows={open.map((i) => ({ currency: i.currency, n: i.paid }))} /></div>
          </div>
          <section><div class="section-head"><h2>Invoices</h2></div>{inv.length ? <DocRows rows={inv} hideClient /> : <Empty><p>No invoices yet.</p></Empty>}</section>
          {quotes.length > 0 && <section><div class="section-head"><h2>Quotes</h2></div><DocRows rows={quotes} hideClient /></section>}
          {credits.length > 0 && <section><div class="section-head"><h2>Credit notes</h2></div><DocRows rows={credits} hideClient /></section>}
        </div>
        <aside class="stack">
          <form method="post" action={`/finance/clients/${id}`} class="card fields">
            <h3>Billing details</h3>
            <p class="help">Only you can see these. Changes apply to new documents, not ones already issued.</p>
            <div><label for="legal_name">Registered name</label><input id="legal_name" name="legal_name" maxlength={160} value={b.legal_name ?? ''} placeholder={b.name} /></div>
            <div><label for="attention">Attention</label><input id="attention" name="attention" maxlength={120} value={b.attention ?? ''} /></div>
            <div><label for="address">Address</label><textarea id="address" name="address" maxlength={500}>{b.address ?? ''}</textarea></div>
            <div><label for="tin">TIN</label><input id="tin" name="tin" maxlength={40} value={b.tin ?? ''} /></div>
            <div><label for="email">Billing email</label><input id="email" name="email" type="email" value={b.email ?? ''} placeholder={logins?.email} /></div>
            <div class="grid2">
              <div><label for="currency">Currency</label><select id="currency" name="currency">{CURRENCIES.map((x) => <option value={x} selected={b.currency === x}>{x}</option>)}</select></div>
              <div><label for="invoice_days">Pays in (days)</label><input id="invoice_days" name="invoice_days" inputmode="numeric" value={b.invoice_days ?? ''} placeholder={String(s.invoice_days)} /></div>
            </div>
            <button class="btn block" type="submit">Save billing details</button>
          </form>
          {projects.length > 0 && (
            <div class="card">
              <h3>Final files</h3><p class="small soft">Hold a project's final files until you're ready. The team only sees "Release pending".</p>
              <ul class="files">
                {projects.map((p) => (
                  <li><span class="name">{p.name}{!!p.release_hold && <><br /><span class="small muted">On hold</span></>}</span>
                    <form method="post" action={`/finance/projects/${p.id}/hold`}><input type="hidden" name="hold" value={p.release_hold ? '0' : '1'} /><input type="hidden" name="back" value={`/finance/clients/${id}`} /><button class="btn ghost small" type="submit" aria-label={`${p.release_hold ? 'Allow release of' : 'Hold'} ${p.name}`}>{p.release_hold ? 'Allow release' : 'Hold'}</button></form></li>
                ))}
              </ul>
              {holds.length > 0 && <details><summary>History</summary><ul class="log">{holds.map((e) => <li><span class="soft">{e.actor}</span> {e.action}, {fmtTime(e.created_at)}</li>)}</ul></details>}
            </div>
          )}
        </aside>
      </div>
    </Page>,
  )
})
finance.post('/clients/:id', async (c) => {
  const id = c.req.param('id')
  if (!(await getBilling(c.env, id))) return c.notFound()
  const f = await c.req.parseBody()
  const [legal, attention, address, tin, email, days] = [str(f.legal_name, 160), str(f.attention, 120), str(f.address, 500), str(f.tin, 40), str(f.email, 200), str(f.invoice_days, 5)]
  const error = email && !isEmail(email) ? 'Enter a valid email.' : days && !/^\d{1,3}$/.test(days) ? 'Days should be a whole number.' : cantPrint(legal, attention, address, tin)
  if (error) return go(c, `/clients/${id}`, { error })
  await c.env.DB.prepare(
    `INSERT INTO fin_clients (client_id, legal_name, attention, address, tin, email, currency, invoice_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_id) DO UPDATE SET legal_name = excluded.legal_name, attention = excluded.attention, address = excluded.address, tin = excluded.tin, email = excluded.email, currency = excluded.currency, invoice_days = excluded.invoice_days`,
  ).bind(id, legal, attention, address, tin, email, pick(f.currency, CURRENCIES, 'MVR'), days === null ? null : Number(days)).run()
  return go(c, `/clients/${id}`, { done: 'saved' })
})

// ---------- Retainers ----------
finance.get('/retainers', async (c) => {
  await runRetainers(c.env)
  const [rows, all] = await Promise.all([
    c.env.DB.prepare('SELECT r.*, c.name AS client_name FROM fin_retainers r JOIN clients c ON c.id = r.client_id ORDER BY r.active DESC, r.next_on').all<Retainer>().then((r) => r.results),
    listBilling(c.env),
  ])
  return c.html(
    <Page c={c} title="Retainers" tab="/finance/retainers" sub={<p class="lead">Each month, billed in advance. A draft invoice shows up 3 days before the cycle starts, for you to check and issue.</p>}>
      <div class="stack wide">
        {rows.length > 0 && (
          <ul class="list">
            {rows.map((r) => (
              <li>
                <div class="item fin">
                  <div><strong>{r.title}</strong><div class="small muted">{r.client_name}</div></div>
                  <div class="small muted">{r.active ? `Next cycle ${fullDay(r.next_on)}` : 'Stopped'}</div>
                  <div class="nums fin-amount">{money(r.amount, r.currency)}</div>
                  <div class="end"><form method="post" action={`/finance/retainers/${r.id}/${r.active ? 'stop' : 'start'}`}><button class="btn ghost small" type="submit" aria-label={`${r.active ? 'Stop' : 'Start'} ${r.title} for ${r.client_name}`}>{r.active ? 'Stop' : 'Start again'}</button></form></div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {all.length === 0 ? <Empty><p>Add a client first.</p></Empty> : (
          <form method="post" action="/finance/retainers" class="card fields fin-form">
            <h2>Add a retainer</h2>
            <div class="grid2">
              <div><label for="client_id">Client</label><select id="client_id" name="client_id" required>{all.map((b) => <option value={b.client_id}>{b.name}</option>)}</select></div>
              <div><label for="title">Name</label><input id="title" name="title" required maxlength={160} placeholder="Social media retainer" /></div>
              <div><label for="amount">Amount a month</label><input id="amount" name="amount" inputmode="decimal" required placeholder="0.00" /></div>
              <div><label for="currency">Currency</label><select id="currency" name="currency">{CURRENCIES.map((x) => <option value={x}>{x}</option>)}</select></div>
              <div><label for="next_on">First cycle starts</label><input id="next_on" name="next_on" type="date" required min={today()} /><p class="help">It repeats on the same day each month.</p></div>
              <div><label for="detail">What's included (optional)</label><textarea id="detail" name="detail" maxlength={1000}></textarea></div>
            </div>
            <button class="btn" type="submit">Add retainer</button>
          </form>
        )}
      </div>
    </Page>,
  )
})
finance.post('/retainers', async (c) => {
  const f = await c.req.parseBody()
  const title = str(f.title, 160), detail = str(f.detail, 1000), n = parseMoney(f.amount), on = ymd(f.next_on)
  if (!(await getBilling(c.env, String(f.client_id ?? '')))) return c.notFound()
  const error = !title ? 'Give the retainer a name.' : !n ? 'Enter an amount, such as 8000.' : !on || on < today() ? 'The first cycle should start today or later.' : cantPrint(title, detail)
  if (error) return go(c, '/retainers', { error })
  await c.env.DB.prepare('INSERT INTO fin_retainers (id, client_id, title, detail, currency, amount, next_on, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId('fr'), String(f.client_id), title, detail, pick(f.currency, CURRENCIES, 'MVR'), n, on, Number(on!.slice(8))).run()
  return go(c, '/retainers', { done: 'saved' })
})
finance.post('/retainers/:id/:state{start|stop}', async (c) => {
  const { id, state } = c.req.param()
  // Starting again never bills the months it was stopped for.
  if (state === 'stop') await c.env.DB.prepare('UPDATE fin_retainers SET active = 0 WHERE id = ?').bind(id).run()
  else await c.env.DB.prepare('UPDATE fin_retainers SET active = 1, next_on = MAX(next_on, ?), day = CASE WHEN next_on < ? THEN ? ELSE day END WHERE id = ? AND active = 0')
    .bind(today(), today(), Number(today().slice(8)), id).run()
  return go(c, '/retainers', { done: 'saved' })
})

// ---------- Settings ----------
const COUNTERS: [string, string][] = [['quote', 'Quotes'], ['invoice', 'Invoices'], ['receipt', 'Receipts'], ['credit', 'Credit notes']]
type Counter = { kind: string; prefix: string; next: number }
const QrPicture = (props: { q: Qr }) => {
  const { q } = props
  let d = ''
  for (let r = 0; r < q.size; r++) for (let x = 0; x < q.size; x++) if (isDark(q, r, x)) d += `M${x} ${r}h1v1h-1z`
  return <svg viewBox={`-4 -4 ${q.size + 8} ${q.size + 8}`} role="img" aria-label="Your QR code" shape-rendering="crispEdges"><rect x="-4" y="-4" width={q.size + 8} height={q.size + 8} fill="#fff" /><path d={d} /></svg>
}
finance.post('/settings/qr', async (c) => {
  const payload = str((await c.req.parseBody()).payload, 600)
  if (!payload || !readPayQr(payload)) return go(c, '/settings', { error: "That isn't a PayMV QR code. Use the one from your BML app." })
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE fin_settings SET pay_qr = ?, pay_qr_bits = ? WHERE id = 1').bind(payload, JSON.stringify(drawQr(payload))),
    finEvent(c.env, null, c.get('user')!.name, 'changed the payment QR code'),
  ])
  return go(c, '/settings', { done: 'qr' })
})
finance.post('/settings/qr/remove', async (c) => {
  await c.env.DB.batch([c.env.DB.prepare('UPDATE fin_settings SET pay_qr = NULL, pay_qr_bits = NULL WHERE id = 1'), finEvent(c.env, null, c.get('user')!.name, 'removed the payment QR code')])
  return go(c, '/settings', { done: 'noqr' })
})
finance.get('/settings', async (c) => {
  const [s, counters] = await Promise.all([getSettings(c.env), c.env.DB.prepare('SELECT * FROM fin_counters').all<Counter>().then((r) => r.results)])
  const T = (p: { k: keyof Settings; label: string; area?: boolean; help?: string; type?: string }) => (
    <div><label for={p.k}>{p.label}</label>{p.area ? <textarea id={p.k} name={p.k} maxlength={3000}>{String(s[p.k])}</textarea> : <input id={p.k} name={p.k} type={p.type ?? 'text'} maxlength={200} value={String(s[p.k])} />}{p.help && <p class="help">{p.help}</p>}</div>
  )
  return c.html(
    <Page c={c} title="Finance settings" tab="/finance/settings">
      <script defer src="/vendor/jsqr.js"></script>
      <form method="post" action="/finance/settings" class="stack fin-form">
        <div class="card fields">
          <h2>Your business</h2><p class="help">This is what clients see on every PDF.</p>
          <T k="business_name" label="Name" /><T k="address" label="Address" area />
          <div class="grid2"><T k="email" label="Email" type="email" help="Replies to emailed invoices go here." /><T k="phone" label="Phone" type="tel" /><T k="website" label="Website" /><T k="tagline" label="Line at the foot of the page" /></div>
        </div>
        <div class="card fields">
          <h2>Bank details</h2><p class="help">Printed on invoices in that currency. Include the bank, account name and account number.</p>
          <T k="bank_mvr" label="Rufiyaa account" area /><T k="bank_usd" label="US dollar account" area />
        </div>
        <div class="card fields">
          <h2>Default terms</h2>
          <div class="grid2">
            <div><label for="quote_days">Quotes are valid for (days)</label><input id="quote_days" name="quote_days" inputmode="numeric" value={s.quote_days} /></div>
            <div><label for="invoice_days">Invoices are due in (days)</label><input id="invoice_days" name="invoice_days" inputmode="numeric" value={s.invoice_days} /></div>
          </div>
          <T k="quote_terms" label="Quote terms" area /><T k="invoice_terms" label="Invoice terms" area />
        </div>
        <div class="card fields">
          <h2>GST</h2>
          <p class="help">Leave this off until MIRA has registered you. Charging GST before that isn't allowed.</p>
          <label class="check"><input type="checkbox" name="gst_registered" value="1" checked={!!s.gst_registered} /><span>Kaotive is registered for GST</span></label>
          <div class="grid2"><T k="tin" label="Your TIN" /><div><label for="gst">GST rate (%)</label><input id="gst" name="gst" inputmode="decimal" value={trimmed(s.gst_bp)} /></div></div>
        </div>
        <div class="card fields">
          <h2>Numbering</h2><p class="help">Numbers run in order and are never reused. You can only move them forward.</p>
          {COUNTERS.map(([kind, label]) => {
            const n = counters.find((x) => x.kind === kind)!
            return <div class="grid2"><div><label for={`prefix_${kind}`}>{label} start with</label><input id={`prefix_${kind}`} name={`prefix_${kind}`} maxlength={8} value={n.prefix} /></div><div><label for={`next_${kind}`}>Next number</label><input id={`next_${kind}`} name={`next_${kind}`} inputmode="numeric" value={n.next} /></div></div>
          })}
        </div>
        <button class="btn" type="submit" style="align-self:flex-start">Save settings</button>
      </form>
      <section class="card fin-form" style="margin-top:20px" id="qr">
        <h2>BML QR code</h2>
        <p class="help">Shown on rufiyaa invoices so local clients can scan and pay. In the BML app, open your PayMV QR and save or screenshot it.</p>
        {s.pay_qr && s.pay_qr_bits ? (
          <div class="fin-qr">
            <QrPicture q={JSON.parse(s.pay_qr_bits)} />
            <div class="stack tight"><p>Pays into <strong>{readPayQr(s.pay_qr)?.name}</strong></p><form method="post" action="/finance/settings/qr/remove"><button class="btn ghost small" type="submit">Remove it</button></form></div>
          </div>
        ) : null}
        <form method="post" action="/finance/settings/qr" class="fields" data-qr-form>
          <Drop id="qr_file" name="qr_file" title={s.pay_qr ? 'Use a different QR picture' : 'Add your QR picture'} help="Drop it here, paste it, or tap to choose." accept="image/png,image/jpeg,image/webp" qr />
          <input type="hidden" name="payload" /><p class="small" data-qr-says role="status"></p>
        </form>
      </section>
    </Page>,
  )
})
finance.post('/settings', async (c) => {
  const f = await c.req.parseBody()
  const fail = (error: string) => go(c, '/settings', { error })
  const text = (k: string, max = 200) => str(f[k], max) ?? ''
  const v = {
    business_name: text('business_name'), address: text('address', 500), email: text('email'), phone: text('phone'), tin: text('tin', 40), website: text('website'), tagline: text('tagline', 80),
    bank_mvr: text('bank_mvr', 800), bank_usd: text('bank_usd', 800), quote_terms: text('quote_terms', 3000), invoice_terms: text('invoice_terms', 3000),
  }
  if (!v.business_name) return fail('Your business name is required.')
  if (v.email && !isEmail(v.email)) return fail('Enter a valid email.')
  const bad = cantPrint(...Object.values(v))
  if (bad) return fail(bad)
  const gst = parseHundredths(f.gst), registered = f.gst_registered === '1' ? 1 : 0
  if (gst === null || gst > 10_000 || (registered && !gst)) return fail('The GST rate should be a percentage, such as 8.')
  if (registered && !v.tin) return fail('Add your TIN before turning GST on.')
  const qd = text('quote_days'), id = text('invoice_days')
  if (!/^\d{1,3}$/.test(qd) || !/^\d{1,3}$/.test(id)) return fail('Days should be whole numbers.')
  const { results: old } = await c.env.DB.prepare('SELECT * FROM fin_counters').all<Counter>()
  const counters: Counter[] = []
  for (const n of old) {
    const prefix = text(`prefix_${n.kind}`), next = text(`next_${n.kind}`)
    if (!/^[A-Za-z][A-Za-z0-9]{0,7}$/.test(prefix)) return fail('Number prefixes should be 1 to 8 letters or digits, starting with a letter.')
    if (!/^\d{1,7}$/.test(next) || Number(next) < n.next) return fail("Numbers can only move forward, so two documents never share one.")
    counters.push({ kind: n.kind, prefix: prefix.toUpperCase(), next: Number(next) })
  }
  if (new Set(counters.map((x) => x.prefix)).size !== counters.length) return fail('Each kind of document needs its own prefix.')
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE fin_settings SET business_name = ?, address = ?, email = ?, phone = ?, tin = ?, bank_mvr = ?, bank_usd = ?, quote_terms = ?, invoice_terms = ?,
         website = ?, tagline = ?, gst_registered = ?, gst_bp = ?, quote_days = ?, invoice_days = ? WHERE id = 1`,
    ).bind(v.business_name, v.address, v.email, v.phone, v.tin, v.bank_mvr, v.bank_usd, v.quote_terms, v.invoice_terms, v.website, v.tagline, registered, gst, Number(qd), Number(id)),
    ...counters.map((x) => c.env.DB.prepare('UPDATE fin_counters SET prefix = ?, next = MAX(next, ?) WHERE kind = ?').bind(x.prefix, x.next, x.kind)),
    finEvent(c.env, null, c.get('user')!.name, 'changed the Finance settings'),
  ])
  return go(c, '/settings', { done: 'saved' })
})
