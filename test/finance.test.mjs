// Finance against a real local Worker and D1: money adds up, issued documents stay locked, and only the owner gets in.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { checksum, drawQr, isDark, readPayQr } from '../src/finance/qr.ts'
import { money, nextMonth, parseMoney, split, totals, trimmed } from '../src/finance/money.ts'

const PORT = 8798
const BASE = `http://localhost:${PORT}`
const dir = mkdtempSync(join(tmpdir(), 'kaotive-fin-'))
const wrangler = join('node_modules', '.bin', 'wrangler')
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }
let server, log = ''
const run = (q) => execFileSync(wrangler, ['d1', 'execute', 'kaotive-portal', '--local', '--persist-to', dir, '--json', '--command', q], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const sql = (q) => JSON.parse(run(q))[0].results
const refused = (q) => { try { run(q); return false } catch (e) { return /locked|kept/.test(`${e.stdout}${e.stderr}`) } }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Indian/Maldives' }).format(new Date())
const shift = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const year = today.slice(0, 4)

before(async () => {
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'kaotive-portal', '--local', '--persist-to', dir], { env })
  sql(`INSERT INTO users (id,email,name,role) VALUES ('owner','owner@example.com','Olly Owner','owner'),('team','team@example.com','Tess Team','team'),
    ('rev','rev@example.com','Rae Reviewer','reviewer'),('free','free@example.com','Finn Free','freelancer');`)
  sql(`INSERT INTO clients (id,name,phone) VALUES ('ca','Reef Cafe','+960 7000000'),('cb','Rival Cafe',NULL);`)
  sql(`INSERT INTO users (id,email,name,role,client_id) VALUES ('ua','a@example.com','Aisha','client','ca');`)
  sql(`INSERT INTO projects (id,client_id,name) VALUES ('pa','ca','Brand refresh'),('pb','cb','Other job');`)
  server = spawn(wrangler, ['dev', '--port', PORT, '--persist-to', dir, '--test-scheduled', '--var', 'PREVIEW_CODES:true', `PORTAL_URL:${BASE}`, `STUDIO_URL:${BASE}`], { env, detached: true })
  server.stdout.on('data', (b) => (log += b))
  server.stderr.on('data', (b) => (log += b))
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${BASE}/health`).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`server did not start\n${log}`)
})
after(() => {
  if (server) process.kill(-server.pid)
  rmSync(dir, { recursive: true, force: true })
})

class Person {
  cookie = ''
  async req(path, opts = {}) {
    const r = await fetch(BASE + path, { redirect: 'manual', ...opts, headers: { Origin: BASE, Accept: 'text/html', Cookie: this.cookie, ...opts.headers } })
    const set = r.headers.get('set-cookie')
    if (set) this.cookie = set.split(';')[0]
    return r
  }
  async page(path) { const r = await this.req(path); assert.equal(r.status, 200, `GET ${path}`); return r.text() }
  async post(path, form = {}) {
    const r = await this.req(path, { method: 'POST', body: new URLSearchParams(form) })
    const to = new URL(r.headers.get('location') ?? '/', BASE)
    return { status: r.status, path: to.pathname, id: to.pathname.split('/').pop(), done: to.searchParams.get('done'), error: to.searchParams.get('error'), text: await r.text(), q: to.searchParams }
  }
}
async function login(email) {
  const p = new Person()
  const code = (await p.post('/login', { email })).q.get('demo')
  await p.post('/verify', { email, code })
  return p
}
const P = {}
const row = (id) => sql(`SELECT * FROM fin_docs WHERE id='${id}'`)[0]
const inv = (id) => sql(`SELECT * FROM fin_invoices WHERE id='${id}'`)[0]
const at = (id) => `/finance/docs/${id}`
const form = (extra = {}, lines = [['Brand refresh', '1', '4,000']]) => {
  const f = new URLSearchParams({ kind: 'quote', client_id: 'ca', project_id: 'pa', title: 'Brand refresh', currency: 'MVR', days: '14', discount: '', discount_kind: 'percent', schedule: '50-50', terms: 'Two rounds', ...extra })
  for (const [d, q, r] of lines) { f.append('line_description', d); f.append('line_detail', ''); f.append('line_qty', q); f.append('line_rate', r) }
  return f
}
const make = async (extra, lines) => { const r = await P.owner.post('/finance/docs', form(extra, lines)); assert.equal(r.status, 302, r.text.match(/role="alert">[^<]*/)?.[0]); return r.id }
const invoice = async (extra, lines) => { const id = await make({ kind: 'invoice', ...extra }, lines); assert.equal((await P.owner.post(`${at(id)}/issue`)).done, 'issued'); return id }
const pay = (id, amount, extra = {}) => P.owner.post(`${at(id)}/pay`, { amount, paid_on: today, method: 'BML transfer', reference: 'BLAZ123', ...extra })
/** The words in one of our PDFs. */
function words(buf) {
  const s = Buffer.from(buf).toString('latin1')
  return [...s.matchAll(/<([0-9a-f]*)> Tj/g)].map((m) => new TextDecoder('windows-1252').decode(Buffer.from(m[1], 'hex'))).join('\n')
}
/** A made-up PayMV code: right shape, no real account. */
const tag = (id, v) => id + String(v.length).padStart(2, '0') + v
const payQr = (name = 'EXAMPLE STUDIO', country = 'MV') => {
  const s = tag('00', '01') + tag('01', '11') + tag('26', tag('00', 'mv.favara.mpqr') + tag('03', '7700000000001')) + tag('52', '0000') + tag('53', '462') + tag('58', country) + tag('59', name) + '6304'
  return s + checksum(s)
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
async function upload(who, path, fields, bytes, name = 'slip.png', field = 'slip') {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  if (bytes) f.append(field, new Blob([bytes]), name)
  const r = await who.req(path, { method: 'POST', body: f })
  const to = new URL(r.headers.get('location') ?? '/', BASE)
  return { status: r.status, done: to.searchParams.get('done'), error: to.searchParams.get('error') }
}
const pdfWords = async (path) => words(await (await P.owner.req(path)).arrayBuffer())
const settings = (extra = {}) => ({
  business_name: 'Kaotive Studio', address: 'Male, Maldives', email: 'hello@example.com', phone: '', tin: '', bank_mvr: 'BML\nKaotive Studio\n7700000000001', bank_usd: '', quote_terms: '', invoice_terms: '',
  gst: '8', quote_days: '14', invoice_days: '7', prefix_quote: 'KS', next_quote: '16', prefix_invoice: 'INV', next_invoice: '1', prefix_receipt: 'RCT', next_receipt: '1', prefix_credit: 'CN', next_credit: '1', ...extra,
})

test('sums: amounts, rounding, discounts, tax and splits', () => {
  assert.equal(parseMoney('4,000.50'), 400050)
  assert.equal(parseMoney('0.1'), 10)
  for (const bad of ['', '-5', '1.234', 'abc', '1e5', '٤٠٠', '99999999999']) assert.equal(parseMoney(bad), null, bad)
  assert.equal(money(123456789, 'MVR'), 'MVR 1,234,567.89')
  assert.deepEqual([1000, 150, 5, 0].map(trimmed), ['10', '1.5', '0.05', '0'])
  assert.deepEqual(totals([{ qty: 300, rate: 3333 }, { qty: 50, rate: 1001 }], { kind: 'percent', value: 1000 }, 800), { subtotal: 10500, discount: 1050, tax: 756, total: 10206 })
  assert.equal(totals([{ qty: 100, rate: 500 }], { kind: 'amount', value: 900 }, 0).total, 0, 'a discount never goes below zero')
  for (const n of [1, 99, 400001, 33333]) for (const s of [[50, 50], [40, 60], [33, 67], [30, 30, 40]]) assert.equal(split(n, s.map((percent) => ({ label: '', percent }))).reduce((a, b) => a + b), n)
  assert.equal(nextMonth('2027-01-31', 31), '2027-02-28')
  assert.equal(nextMonth('2027-02-28', 31), '2027-03-31')
  assert.equal(nextMonth('2027-12-10', 10), '2028-01-10')
})

test('nobody but the owner reaches any part of Finance', async () => {
  for (const k of ['owner', 'team', 'rev', 'free', 'a']) P[k] = await login(`${k}@example.com`)
  await P.owner.page('/finance')
  const id = await make({ title: 'SECRETQUOTE' })
  const gets = ['/../quick', '', '/invoices', '/quotes', '/payments', '/retainers', '/clients', '/clients/ca', '/settings', '/new', `/docs/${id}`, `/docs/${id}/pdf`, `/docs/${id}/edit`, '/payments/x/pdf', '/slips/x', '/expenses', '/expenses/new', '/expenses/export.csv', '/expenses/x', '/expenses/x/receipt', '/export/invoices.csv', '/export/quotes.csv', '/export/payments.csv']
  const posts = ['/../quick', '/../quick/x/undo', '/docs', `/docs/${id}`, ...['issue', 'delete', 'send', 'remind', 'mark-sent', 'accept', 'decline', 'bill', 'copy', 'void', 'pay', 'refund', 'credit'].map((x) => `/docs/${id}/${x}`), '/payments/x/send', '/payments/x/void', '/payments/x/slip', '/slips/x/remove', '/settings/qr', '/settings/qr/remove', '/expenses', '/expenses/x', '/expenses/x/paid', '/expenses/x/delete', '/expenses/monthly/x', '/projects/pa/hold', '/clients/ca', '/retainers', '/retainers/x/stop', '/settings']
  for (const who of ['team', 'rev', 'free', 'a']) {
    for (const p of gets) { const r = await P[who].req(`/finance${p}`); assert.equal(r.status, 404, `${who} GET ${p}`); assert.ok(!(await r.text()).includes('SECRETQUOTE')) }
    for (const p of posts) assert.equal((await P[who].post(`/finance${p}`, form())).status, 404, `${who} POST ${p}`)
    assert.ok(!(await P[who].page('/')).includes('/finance'), `${who} sees no link`)
  }
  assert.ok(!(await P.team.page('/clients/ca')).includes('/finance'))
  assert.equal((await new Person().req(`/finance/docs/${id}`)).status, 302)
  assert.equal(row(id).status, 'draft')
  assert.equal(sql("SELECT release_hold h FROM projects WHERE id='pa'")[0].h, 0)
  assert.equal((await P.owner.post(`${at(id)}/delete`)).done, 'deleted')
  assert.equal(sql('SELECT COUNT(*) n FROM fin_lines')[0].n, 0)
})

test('quote to deposit to balance: nothing typed twice, and every number adds up', async () => {
  const q = await make({ discount: '10' }, [['Logo', '1', '3000.01'], ['Guidelines', '1.5', '1000']])
  assert.equal(row(q).total, 405001)
  const draftPdf = words(await (await P.owner.req(`${at(q)}/pdf`)).arrayBuffer())
  assert.ok(draftPdf.includes('DRAFT, NOT ISSUED'))
  assert.equal((await P.owner.post(`${at(q)}/issue`)).done, 'issued')
  assert.equal(row(q).number, `KS-${year}-0016`, 'carries on from Zoho')
  const w = words(await (await P.owner.req(`${at(q)}/pdf`)).arrayBuffer())
  for (const s of ['Quotation', 'Reef Cafe', 'MVR 4,050.01', 'Deposit, 50%', 'MVR 2,025.01', 'Balance on delivery, 50%', 'MVR 2,025.00', 'Discount 10%']) assert.ok(w.includes(s), s)
  assert.ok(!w.includes('GST') && !w.includes('TIN'))

  assert.equal((await P.owner.post(`${at(q)}/bill`)).status, 404, 'not before they accept')
  assert.equal((await P.owner.post(`${at(q)}/accept`)).done, 'accepted')
  assert.ok((await P.owner.post(`${at(q)}/decline`)).error)
  const one = (await P.owner.post(`${at(q)}/bill`)).id, two = (await P.owner.post(`${at(q)}/bill`)).id
  assert.ok((await P.owner.post(`${at(q)}/bill`)).error, 'each step is billed once')
  assert.deepEqual([row(one).total, row(two).total], [202501, 202500])

  assert.match((await P.owner.post(`${at(one)}/issue`)).error, /bank details/)
  assert.equal(row(one).number, null)
  assert.equal((await P.owner.post('/finance/settings', settings({ next_quote: '17' }))).done, 'saved')
  assert.equal((await P.owner.post(`${at(one)}/issue`)).done, 'issued')
  assert.ok((await P.owner.post(`${at(one)}/issue`)).error, 'only once')
  assert.equal(row(one).number, `INV-${year}-0001`)
  assert.equal(row(one).due_on, shift(7))
  const i = words(await (await P.owner.req(`${at(one)}/pdf`)).arrayBuffer())
  for (const s of ['Invoice', '7700000000001', 'Use this reference', `INV-${year}-0001`, `KS-${year}-0016`]) assert.ok(i.includes(s), s)
  assert.ok(!i.includes('Tax Invoice'))
  P.first = one
  P.second = two
})

test('payments: part, full, never too much, and corrections keep their history', async () => {
  const id = P.first
  assert.ok((await pay(id, '2025.02')).error, 'more than owed')
  for (const bad of ['0', '-1', 'abc']) assert.ok((await pay(id, bad)).error)
  assert.ok((await pay(id, '5', { paid_on: shift(1) })).error, 'not in the future')
  assert.equal((await pay(id, '1,000')).done, 'paid')
  assert.equal(inv(id).balance, 102501)
  assert.ok((await P.owner.page(at(id))).includes('Part paid'))
  // Two people pressing at once: only one can fit
  const both = await Promise.all([pay(id, '1025.01'), pay(id, '1025.01')])
  assert.equal(both.filter((r) => r.done).length, 1)
  assert.equal(inv(id).balance, 0)
  const pays = sql(`SELECT * FROM fin_payments WHERE invoice_id='${id}' ORDER BY rowid`)
  assert.deepEqual(pays.map((p) => [p.number, p.balance_after]), [[`RCT-${year}-0001`, 102501], [`RCT-${year}-0002`, 0]])
  const w = words(await (await P.owner.req(`/finance/payments/${pays[0].id}/pdf`)).arrayBuffer())
  for (const s of ['Receipt', 'MVR 1,000.00', 'MVR 1,025.01', 'BLAZ123', `INV-${year}-0001`]) assert.ok(w.includes(s), s)

  assert.ok((await P.owner.post(`${at(id)}/void`, { reason: 'x' })).error, 'paid invoices are credited, not voided')
  assert.equal((await P.owner.post(`/finance/payments/${pays[1].id}/void`, { reason: 'Typed twice' })).done, 'voided')
  assert.equal(inv(id).balance, 102501)
  assert.ok(words(await (await P.owner.req(`/finance/payments/${pays[1].id}/pdf`)).arrayBuffer()).includes('VOID'))
  assert.equal((await pay(id, '1025.01')).done, 'paid')
  assert.equal(sql("SELECT next FROM fin_counters WHERE kind='receipt'")[0].next, 4, 'refused payments use no number')
})

test('credit notes and refunds', async () => {
  const id = P.first
  assert.ok((await P.owner.post(`${at(id)}/credit`, { amount: '9999', reason: 'x' })).error)
  const k = await P.owner.post(`${at(id)}/credit`, { amount: '25.01', reason: 'Rounded down' })
  assert.equal(k.done, 'credited')
  assert.equal(row(k.id).number, `CN-${year}-0001`)
  assert.equal(inv(id).balance, -2501)
  assert.ok((await P.owner.page(at(id))).includes('Refund due'))
  assert.ok((await P.owner.post(`${at(id)}/refund`, { amount: '26', paid_on: today, method: 'Cash' })).error)
  assert.equal((await P.owner.post(`${at(id)}/refund`, { amount: '25.01', paid_on: today, method: 'Cash' })).done, 'refunded')
  assert.equal(inv(id).balance, 0)
})

test('issued documents are locked, even in the database', async () => {
  const id = P.first
  assert.ok((await P.owner.post(at(id), form({ title: 'Changed' }))).error)
  assert.ok((await P.owner.post(`${at(id)}/delete`)).error)
  assert.equal((await P.owner.req(`${at(id)}/edit`)).status, 404)
  for (const q of [`UPDATE fin_docs SET total = 1 WHERE id='${id}'`, `UPDATE fin_docs SET status = 'draft' WHERE id='${id}'`, `DELETE FROM fin_docs WHERE id='${id}'`,
    `UPDATE fin_lines SET amount = 1 WHERE doc_id='${id}'`, `DELETE FROM fin_lines WHERE doc_id='${id}'`, `UPDATE fin_payments SET amount = 1 WHERE invoice_id='${id}'`, `DELETE FROM fin_payments WHERE invoice_id='${id}'`]) assert.ok(refused(q), q)
  // New billing details never rewrite an old invoice
  await P.owner.post('/finance/clients/ca', { legal_name: 'Reef Holdings Pvt Ltd', currency: 'MVR', email: 'accounts@example.com' })
  const w = words(await (await P.owner.req(`${at(id)}/pdf`)).arrayBuffer())
  assert.ok(w.includes('Reef Cafe') && !w.includes('Reef Holdings'))
})

test('numbers run in order with no gaps, and voided ones are kept', async () => {
  const ids = []
  for (let i = 0; i < 3; i++) ids.push(await make({ kind: 'invoice', title: `Job ${i}` }))
  await Promise.all(ids.map((id) => P.owner.post(`${at(id)}/issue`)))
  assert.deepEqual(ids.map((id) => row(id).number).sort(), [2, 3, 4].map((n) => `INV-${year}-000${n}`))
  assert.equal((await P.owner.post(`${at(ids[0])}/void`, { reason: 'Wrong client' })).done, 'voided')
  assert.ok((await pay(ids[0], '1')).error)
  assert.ok(words(await (await P.owner.req(`${at(ids[0])}/pdf`)).arrayBuffer()).includes('VOID'))
  assert.ok((await P.owner.post('/finance/settings', settings({ next_quote: '17', next_invoice: '2', next_receipt: '4', next_credit: '2' }))).error, 'numbers only move forward')
  // Voiding a step's invoice frees that step to be billed again
  await P.owner.post(`${at(P.second)}/issue`)
  const q = row(P.second).source_id
  await P.owner.post(`${at(P.second)}/void`, { reason: 'Redo' })
  assert.equal(row((await P.owner.post(`${at(q)}/bill`)).id).total, 202500)
})

test('GST stays off until registered, then shows as a tax invoice', async () => {
  const now = { next_quote: '17', next_invoice: '6', next_receipt: '4', next_credit: '2' }
  const draft = await make({ kind: 'invoice', title: 'Before' }, [['Work', '1', '1000']])
  assert.match((await P.owner.post('/finance/settings', settings({ ...now, gst_registered: '1' }))).error, /TIN/)
  assert.equal((await P.owner.post('/finance/settings', settings({ ...now, gst_registered: '1', tin: '1000001GST501' }))).done, 'saved')
  await P.owner.post(`${at(draft)}/issue`)
  assert.deepEqual([row(draft).tax, row(draft).total], [8000, 108000], 'worked out again when issued')
  const w = words(await (await P.owner.req(`${at(draft)}/pdf`)).arrayBuffer())
  for (const s of ['Tax Invoice', 'GST 8%', 'TIN 1000001GST501', '80.00']) assert.ok(w.includes(s), s)
  const k = await P.owner.post(`${at(draft)}/credit`, { amount: '540', reason: 'Half' })
  assert.deepEqual([row(k.id).subtotal, row(k.id).tax], [50000, 4000])
  assert.equal(inv(draft).balance, 54000)
  assert.equal((await P.owner.post('/finance/settings', settings({ ...now, next_invoice: '7', next_credit: '3' }))).done, 'saved')
})

test('retainers draft one invoice per cycle, however often it runs', async () => {
  assert.equal((await P.owner.post('/finance/retainers', { client_id: 'cb', title: 'Social retainer', amount: '8,000', currency: 'MVR', next_on: shift(2), detail: '12 posts' })).done, 'saved')
  await Promise.all([P.owner.page('/finance'), P.owner.page('/finance/retainers'), fetch(`${BASE}/__scheduled?cron=0+3+*+*+*`)])
  await P.owner.page('/finance')
  const made = sql("SELECT * FROM fin_docs WHERE retainer_id IS NOT NULL")
  assert.equal(made.length, 1)
  assert.equal(made[0].status, 'draft')
  assert.equal(made[0].total, 800000)
  assert.equal(sql(`SELECT COUNT(*) n FROM fin_lines WHERE doc_id='${made[0].id}'`)[0].n, 1)
  assert.equal(sql('SELECT next_on FROM fin_retainers')[0].next_on, nextMonth(shift(2), Number(shift(2).slice(8))))
  await P.owner.post(`${at(made[0].id)}/delete`)
  await P.owner.page('/finance')
  assert.equal(sql("SELECT COUNT(*) n FROM fin_docs WHERE retainer_id IS NOT NULL")[0].n, 0, 'a deleted draft stays deleted')
})

test('final files can wait, and the team never learns why', async () => {
  const d = (await P.team.post('/d', { project_id: 'pa', title: 'Logo files', type: 'branding' })).id
  await P.team.post(`/d/${d}/submit`, { caption: 'x', link_url: 'https://example.com/logo', action: 'submit' })
  const v = sql(`SELECT current_version_id v FROM deliverables WHERE id='${d}'`)[0].v
  await P.team.post(`/d/${d}/exempt`, { version_id: v, note: 'ok' })
  assert.equal((await P.owner.post('/finance/projects/pa/hold', { hold: '1', back: '/finance/clients/ca' })).done, 'held')
  const page = await P.team.page(`/d/${d}`)
  assert.ok(page.includes('Release pending') && !page.includes('Deliver to client'))
  assert.ok(!/invoice|payment|unpaid|owed|MVR|finance/i.test(page.replace(/<head>.*<\/head>/s, '')))
  assert.match((await P.team.post(`/d/${d}/deliver`, { version_id: v })).error, /Release pending/)
  assert.ok(!(await P.a.page(`/d/${d}`)).includes('Release pending'), 'the client sees nothing either')
  assert.equal((await P.owner.post('/finance/projects/pa/hold', { hold: '0', back: `/d/${d}` })).path, `/d/${d}`)
  assert.equal((await P.team.post(`/d/${d}/deliver`, { version_id: v })).done, 'delivered')
})

test('emails go only where the owner sends them, with the PDF attached', async () => {
  const id = await invoice({ client_id: 'cb', project_id: '', title: 'Menu design' })
  assert.ok((await P.owner.post(`${at(id)}/send`, { to: 'not-an-email', message: 'Hi' })).error)
  assert.equal(row(id).sent_at, null)
  assert.equal((await P.owner.post(`${at(id)}/send`, { to: 'pay@example.com', message: 'Hello there' })).done, 'notsent')
  assert.equal((await P.owner.post(`${at(id)}/remind`, { to: 'pay@example.com', message: 'Reminder text' })).done, 'notsent')
  await pay(id, '4000')
  const p = sql(`SELECT id FROM fin_payments WHERE invoice_id='${id}'`)[0].id
  await P.owner.post(`/finance/payments/${p}/send`, { to: 'pay@example.com' })
  const mails = log.split('[email:log] ').slice(1).filter((m) => /INV-|RCT-|KS-|Hello there/.test(m))
  assert.equal(mails.length, 3)
  assert.ok(mails.every((m) => m.startsWith('to=pay@example.com') && /attachment="(INV|RCT)-/.test(m)))
})

test('the morning email goes to the owner only, and only when there is something to say', async () => {
  const count = () => log.split('subject="Finance today').length - 1
  const before = count()
  await fetch(`${BASE}/__scheduled?cron=0+3+*+*+*`)
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(count(), before)
  await invoice({ title: 'Due now', days: '0' })
  await fetch(`${BASE}/__scheduled?cron=0+3+*+*+*`)
  await new Promise((r) => setTimeout(r, 800))
  assert.equal(count(), before + 1)
  assert.ok(log.split('[email:log] ').filter((m) => m.includes('Finance today')).every((m) => m.startsWith('to=owner@example.com')))
})

test('bad input, other clients and spreadsheet tricks', async () => {
  const tries = [[{ title: '' }], [{ days: 'x' }], [{ discount: '101' }], [{ schedule: 'custom', deposit: '0' }], [{}, [['', '1', '5']]], [{}, [['A', '0', '5']]], [{}, [['A', '1', '-5']]], [{}, [['ދިވެހި', '1', '5']]], [{}, [['A', '10000', '9999999999']]]]
  for (const [extra, lines] of tries) assert.equal((await P.owner.post('/finance/docs', form(extra, lines))).status, 400, JSON.stringify([extra, lines]))
  const x = await make({ project_id: 'pb', title: '=HYPERLINK("x")' })
  assert.equal(row(x).project_id, null, "another client's project is ignored")
  await P.owner.post(`${at(x)}/issue`)
  const csv = await (await P.owner.req('/finance/export/quotes.csv')).text()
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`))
  const all = await (await P.owner.req('/finance/export/invoices.csv')).text()
  assert.ok(all.includes(`INV-${year}-0001`) && all.includes(`CN-${year}-0001`) && all.includes('Void'))
  assert.ok((await (await P.owner.req('/finance/export/payments.csv')).text()).includes('Refund'))
  const html = await P.owner.page(at(await make({ title: '<script>alert(1)</script>' })))
  assert.ok(!html.includes('<script>alert(1)'))
})

test('a long document runs onto more pages, and the PDF is well formed', async () => {
  const id = await make({}, Array.from({ length: 45 }, (_, i) => [`Item number ${i + 1}`, '1', '10']))
  const buf = Buffer.from(await (await P.owner.req(`${at(id)}/pdf`)).arrayBuffer())
  const s = buf.toString('latin1')
  assert.ok(Number(s.match(/\/Count (\d+)/)[1]) >= 2)
  const w = words(buf)
  for (let i = 1; i <= 45; i++) assert.ok(w.includes(`Item number ${i}`))
  const start = Number(s.match(/startxref\n(\d+)/)[1])
  assert.equal(s.slice(start, start + 4), 'xref')
  for (const [n, off] of [...s.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m, i) => [i + 1, Number(m[1])])) assert.ok(s.startsWith(`${n} 0 obj`, off))
  const font = s.match(/\/Length (\d+) \/Length1 (\d+)[^>]*>>\nstream\n/)
  const from = font.index + font[0].length
  assert.equal(inflateSync(buf.subarray(from, from + Number(font[1]))).length, Number(font[2]))
})

test('the QR code is checked, frozen on issued invoices, and only on rufiyaa ones', async () => {
  assert.equal(checksum('123456789'), '29B1')
  assert.deepEqual(readPayQr(payQr()), { name: 'EXAMPLE STUDIO' })
  for (const bad of ['', 'https://example.com', payQr('X', 'SG'), payQr().replace('EXAMPLE', 'EXAMPLF')]) assert.equal(readPayQr(bad), null, bad)
  const q = drawQr(payQr())
  assert.deepEqual([isDark(q, 0, 0), isDark(q, 1, 1), isDark(q, 3, 3), isDark(q, 0, 7)], [true, false, true, false])

  const plain = await invoice({ title: 'Before the code' })
  assert.ok((await P.owner.post('/finance/settings/qr', { payload: 'https://example.com' })).error)
  assert.equal((await P.owner.post('/finance/settings/qr', { payload: payQr() })).done, 'qr')
  assert.ok((await P.owner.page('/finance/settings')).includes('EXAMPLE STUDIO'))
  const id = await invoice({ title: 'With the code' })
  const scan = 'Scan to pay'
  assert.ok((await pdfWords(`${at(id)}/pdf`)).includes(scan))
  assert.ok(!(await pdfWords(`${at(plain)}/pdf`)).includes(scan), 'older invoices stay as sent')
  assert.ok(!(await pdfWords(`${at(await make({ kind: 'invoice', currency: 'USD' }))}/pdf`)).includes(scan))
  assert.equal((await P.owner.post('/finance/settings/qr/remove')).done, 'noqr')
  assert.ok((await pdfWords(`${at(id)}/pdf`)).includes(scan))
})

test('transfer slips: saved with the payment, owner only, checked and spotted when used twice', async () => {
  const id = await invoice({ title: 'Slip job' })
  const fields = { amount: '1000', paid_on: today, method: 'BML transfer', reference: 'SLIP1' }
  assert.match((await upload(P.owner, `${at(id)}/pay`, fields, Buffer.from('<svg onload=alert(1)>'))).error, /picture/)
  assert.match((await upload(P.owner, `${at(id)}/pay`, fields, Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]))).error, /10 MB/)
  assert.equal(inv(id).balance, inv(id).total, 'a bad slip records nothing')
  assert.equal((await upload(P.owner, `${at(id)}/pay`, fields, PNG)).done, 'paid')
  const slip = sql('SELECT * FROM fin_slips')[0]
  const r = await P.owner.req(`/finance/slips/${slip.id}`)
  assert.equal(r.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG)
  for (const who of ['team', 'rev', 'free', 'a']) {
    assert.equal((await P[who].req(`/finance/slips/${slip.id}`)).status, 404)
    assert.equal((await P[who].post(`/finance/slips/${slip.id}/remove`)).status, 404)
  }
  assert.ok(!(await P.owner.page(at(id))).includes('counted twice'))

  const other = await invoice({ title: 'Other job' })
  assert.equal((await pay(other, '500', { reference: 'SOMETHING ELSE' })).done, 'paid')
  const p2 = sql(`SELECT id FROM fin_payments WHERE invoice_id='${other}'`)[0].id
  assert.ok((await upload(P.owner, `/finance/payments/${p2}/slip`, {})).error)
  assert.equal((await upload(P.owner, `/finance/payments/${p2}/slip`, {}, PNG)).done, 'slip')
  assert.ok((await P.owner.page(at(other))).includes('counted twice'))
  assert.equal((await P.owner.post(`/finance/slips/${slip.id}/remove`)).done, 'unslipped')
  assert.equal((await P.owner.req(`/finance/slips/${slip.id}`)).status, 404)
  assert.ok(!(await P.owner.page(at(other))).includes('counted twice'))
})

test('PAID is stamped on receipts and paid invoices, and the original stays clean', async () => {
  const id = await invoice({ title: 'Stamp job' }, [['Work', '1', '100']])
  const has = (w, x) => w.split('\n').includes(x)
  await pay(id, '40', { reference: '' })
  assert.ok(!has(await pdfWords(`${at(id)}/pdf`), 'PAID'))
  await pay(id, '60', { reference: '' })
  const [one, two] = sql(`SELECT id FROM fin_payments WHERE invoice_id='${id}' ORDER BY rowid`)
  assert.ok(has(await pdfWords(`/finance/payments/${one.id}/pdf`), 'PART PAID'))
  assert.ok(has(await pdfWords(`/finance/payments/${two.id}/pdf`), 'PAID'))
  assert.ok(has(await pdfWords(`${at(id)}/pdf`), 'PAID'))
  assert.ok(!has(await pdfWords(`${at(id)}/pdf?original=1`), 'PAID'))
  await P.owner.post(`/finance/payments/${two.id}/void`, { reason: 'Bounced' })
  assert.ok(!has(await pdfWords(`${at(id)}/pdf`), 'PAID'), 'the stamp goes when the payment does')
})

const spend = (extra = {}, bytes) => upload(P.owner, '/finance/expenses', { amount: '100', currency: 'MVR', category: 'Software', title: '', payee: '', spent_on: today, method: 'Card', note: '', project_id: '', repeat: 'no', ...extra }, bytes, 'r.png', 'receipt')
const cost = (title) => sql(`SELECT * FROM fin_entries WHERE title='${title}' ORDER BY spent_on`)

test('expenses: quick to add, once each, with a private receipt, and easy to fix', async () => {
  for (const bad of [{ amount: '' }, { amount: '-5' }, { category: 'Yacht' }, { spent_on: 'x' }]) assert.equal((await spend(bad)).status, 400, JSON.stringify(bad))
  assert.equal((await spend({ title: 'Bad file' }, Buffer.from('nope'))).status, 400)
  assert.equal(sql('SELECT COUNT(*) n FROM fin_entries')[0].n, 0)
  // An amount and a kind is enough, and a double tap adds it once
  await Promise.all([spend({ key: 'fx_sa_m-e' }), spend({ key: 'fx_sa_m-e' })])
  assert.equal(cost('Software').length, 1)
  assert.equal((await spend({ amount: '2,500.50', category: 'Equipment', title: 'Lens', payee: 'SECRETSHOP', project_id: 'pa' }, PNG)).done, 'spent')
  const lens = cost('Lens')[0]
  assert.deepEqual([lens.amount, lens.paid, lens.project_id], [250050, 1, 'pa'])
  assert.deepEqual(Buffer.from(await (await P.owner.req(`/finance/expenses/${lens.id}/receipt`)).arrayBuffer()), PNG)
  for (const who of ['team', 'rev', 'free', 'a']) {
    for (const p of ['', '/receipt']) assert.equal((await P[who].req(`/finance/expenses/${lens.id}${p}`)).status, 404)
    assert.equal((await P[who].post(`/finance/expenses/${lens.id}/delete`)).status, 404)
    assert.ok(!(await P[who].page('/')).includes('SECRETSHOP'))
  }
  assert.equal((await upload(P.owner, `/finance/expenses/${lens.id}`, { amount: '2600', currency: 'MVR', category: 'Equipment', title: 'Lens', spent_on: today, method: 'Cash' })).done, 'saved')
  assert.deepEqual([cost('Lens')[0].amount, cost('Lens')[0].receipt_key], [260000, lens.receipt_key], 'editing keeps the receipt')
  const csv = await (await P.owner.req('/finance/expenses/export.csv')).text()
  assert.ok(csv.includes('SECRETSHOP') === false && csv.includes('Lens') && csv.includes('2600'), 'the cleared name is gone')
  assert.equal((await P.owner.post(`/finance/expenses/${lens.id}/delete`)).done, 'unspent')
  assert.equal((await P.owner.req(`/finance/expenses/${lens.id}/receipt`)).status, 404)
})

test('expenses: the month adds up in each currency, and unpaid ones wait', async () => {
  await spend({ amount: '40', currency: 'USD', title: 'Dollar tool' })
  assert.equal((await spend({ amount: '9000', title: 'Rent', category: 'Office', spent_on: shift(5) })).done, 'topay')
  const got = sql(`SELECT SUM(CASE p.kind WHEN 'payment' THEN p.amount ELSE -p.amount END) n FROM fin_payments p JOIN fin_docs d ON d.id=p.invoice_id WHERE p.void_at IS NULL AND d.currency='MVR'`)[0].n
  let page = await P.owner.page('/finance/expenses')
  assert.ok(page.includes(money(got - 10000, 'MVR')) && page.includes('USD -40.00') && page.includes('To pay'))
  const rent = cost('Rent')[0]
  assert.equal((await P.owner.post(`/finance/expenses/${rent.id}/paid`)).done, 'spent')
  assert.equal((await P.owner.post(`/finance/expenses/${rent.id}/paid`)).status, 404, 'only once')
  assert.deepEqual([cost('Rent')[0].paid, cost('Rent')[0].spent_on], [1, today])
  page = await P.owner.page('/finance/expenses')
  assert.ok(page.includes(money(got - 910000, 'MVR')))
  assert.ok(!(await P.owner.page('/finance/expenses?month=2020-01')).includes('Rent'))
  await P.owner.page('/finance/expenses?month=nonsense')
})

test('monthly expenses: salaries wait to be paid, subscriptions count themselves, never twice', async () => {
  await spend({ amount: '8000', category: 'Salary', title: 'Pay Sam', payee: 'Sam', repeat: 'remind' })
  await spend({ amount: '15', title: 'Fonts', repeat: 'auto' })
  assert.deepEqual([cost('Pay Sam').length, cost('Fonts').length], [1, 1])
  sql(`UPDATE fin_repeats SET next_on='${today}'`)
  await Promise.all([1, 2, 3].map(() => P.owner.page('/finance/expenses')))
  await P.owner.page('/finance')
  assert.deepEqual([cost('Pay Sam').map((e) => e.paid).sort(), cost('Fonts').map((e) => e.paid)], [[0, 1], [1, 1]])
  const at = log.length
  await fetch(`${BASE}/__scheduled?cron=0+3+*+*+*`)
  await new Promise((r) => setTimeout(r, 800))
  assert.ok(log.slice(at).includes('Pay today: Pay Sam to Sam, MVR 8,000.00.'))
  const rep = sql("SELECT * FROM fin_repeats WHERE title='Pay Sam'")[0]
  assert.equal((await P.owner.post(`/finance/expenses/monthly/${rep.id}`, { amount: '8500' })).done, 'saved')
  await P.owner.post(`/finance/expenses/monthly/${rep.id}`, { amount: '1', active: '0' })
  sql("UPDATE fin_repeats SET next_on='2026-01-31', day=31 WHERE title='Pay Sam'")
  await P.owner.page('/finance/expenses')
  assert.equal(cost('Pay Sam').length, 2, 'stopped means stopped')
  await P.owner.post(`/finance/expenses/monthly/${rep.id}`, { active: '1' })
  await P.owner.page('/finance/expenses')
  assert.equal(cost('Pay Sam').length, 2, 'missed months are not added, and today is not added again')
  const after = sql("SELECT * FROM fin_repeats WHERE title='Pay Sam'")[0]
  assert.ok(after.next_on > today && after.amount === 850000)
})

test('quick add: money in and out from one screen, undo, and no double counting', async () => {
  const quick = (extra, bytes) => upload(P.owner, '/quick', { flow: 'out', amount: '45', currency: 'MVR', category: 'Travel', title: 'Quick taxi', spent_on: today, method: 'Cash', ...extra }, bytes, 'r.png', 'receipt')
  const sums = async () => { const [i, o] = [...(await P.owner.page('/quick')).matchAll(/this month<\/dt><dd>.*?MVR ([\d,.]+)/g)].map((m) => Number(m[1].replace(/,/g, ''))); return [i, o] }
  assert.equal((await new Person().req('/quick')).headers.get('location'), '/login?next=%2Fquick', 'back to it after logging in')
  const [in0, out0] = await sums()
  assert.equal((await quick({ key: 'fx_quick1' })).status, 302)
  assert.equal((await quick({ key: 'fx_quick1' })).status, 302)
  assert.equal((await quick({ flow: 'in', category: 'Small job', title: 'Logo fix', amount: '700' }, PNG)).status, 302)
  assert.deepEqual(await sums(), [in0 + 700, out0 + 45])
  assert.ok(cost('Logo fix')[0].receipt_key)
  // The wrong kind for the direction, no kind, a later date
  for (const bad of [{ flow: 'in' }, { category: '' }, { spent_on: shift(1) }, { amount: '0' }]) assert.equal((await quick({ title: 'Never', ...bad })).status, 400, JSON.stringify(bad))
  assert.equal(cost('Never').length, 0)
  assert.ok((await P.owner.page('/quick?saved=fx_quick1')).includes('Undo'))
  const full = await P.owner.page('/finance/expenses')
  assert.ok(full.includes('Quick taxi') && full.includes('Other money in') && full.includes('Logo fix'))
  assert.ok((await (await P.owner.req('/finance/expenses/export.csv')).text()).includes('In,Received,Small job,Logo fix'))
  assert.equal((await P.owner.post('/quick/fx_quick1/undo')).status, 302)
  assert.equal((await P.owner.post('/quick/fx_quick1/undo')).status, 404)
  assert.deepEqual(await sums(), [in0 + 700, out0])
  const m = await (await fetch(`${BASE}/quick.webmanifest`)).json()
  assert.equal(m.start_url, '/quick')
  for (const i of m.icons) assert.equal((await fetch(BASE + i.src)).status, 200)
})
