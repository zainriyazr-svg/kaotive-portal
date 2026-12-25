import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireOwner } from '../auth'
import { newId } from '../crypto'
import { removeFile, serveFile } from '../storage'
import { pick, str, today, ymd } from '../util'
import { CURRENCIES, money, parseMoney, plain } from '../finance/money'
import { finEvent, fullDay, readSlip } from '../finance/store'
import {
  addExpense, CATEGORIES, getExpense, listExpenses, INCOME, listRepeats, monthMoney, PAID_WITH, runRepeats, saveExpense, saveReceipt, toPay,
  type Expense, type ExpenseInput, type Flow,
} from '../finance/expenses'
import { csv, dec, Drop, Empty, go, Page, Pill, SLIP, Sum, type Ctx } from './finance'

// What the studio spends, and money in that isn't from an invoice. Owner only, like the rest of Finance: it includes salaries.
export const expenses = new Hono<AppEnv>()
expenses.use('*', requireOwner)

const monthName = (m: string, year = true) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
const shift = (m: string, by: number) => {
  const [y, n] = m.split('-').map(Number)
  return new Date(Date.UTC(y, n - 1 + by, 1)).toISOString().slice(0, 7)
}
const about = (e: Expense) => [e.title !== e.category && e.category, e.payee, e.project_name && `${e.client_name}, ${e.project_name}`].filter(Boolean).join(' · ')

const Rows = (props: { rows: Expense[]; due?: boolean }) => (
  <ul class="list">
    {props.rows.map((e) => (
      <li>
        <div class="item fin">
          <div>
            <a class="title" href={`/finance/expenses/${e.id}`}>{e.title}</a>
            <div class="small muted">{[about(e), e.receipt_key && 'Receipt added'].filter(Boolean).join(' · ')}</div>
            <div class="small muted fin-when">{props.due && 'Due '}{fullDay(e.spent_on)}</div>
          </div>
          <div class="small muted nums hide-s">{props.due && 'Due '}{fullDay(e.spent_on)}</div>
          <div class="nums fin-amount">{money(e.amount, e.currency)}</div>
          <div class="end">
            {props.due
              ? <div class="row">{e.spent_on < today() && <Pill s={{ id: 'overdue', label: 'Late' }} />}<form method="post" action={`/finance/expenses/${e.id}/paid`}><button class="btn small" type="submit" aria-label={`Mark ${e.title} as paid`}>Paid</button></form></div>
              : <span class="small muted">{e.method}</span>}
          </div>
        </div>
      </li>
    ))}
  </ul>
)

/** Where the month went, one block per currency. */
const Breakdown = (props: { rows: Expense[] }) => (
  <>
    {CURRENCIES.map((cur) => {
      const rows = props.rows.filter((e) => e.currency === cur)
      const total = rows.reduce((s, e) => s + e.amount, 0)
      const by = CATEGORIES.map((k) => ({ k, n: rows.filter((e) => e.category === k).reduce((s, e) => s + e.amount, 0) })).filter((x) => x.n).sort((a, b) => b.n - a.n)
      return total > 0 && (
        <ul class="fin-bars">
          {by.map((x) => <li><span>{x.k}</span><span class="nums">{money(x.n, cur)}</span><i aria-hidden="true"><b style={`width:${Math.max(1, Math.round((x.n / total) * 100))}%`}></b></i></li>)}
        </ul>
      )
    })}
  </>
)

expenses.get('/', async (c) => {
  await runRepeats(c.env)
  const now = today().slice(0, 7)
  const asked = c.req.query('month') ?? ''
  const month = ymd(`${asked}-01`) && asked <= now ? asked : now
  const [all, due, sums, repeats] = await Promise.all([
    listExpenses(c.env, 'e.paid = 1 AND substr(e.spent_on, 1, 7) = ?', [month]), month === now ? toPay(c.env) : [], monthMoney(c.env, month), month === now ? listRepeats(c.env) : [],
  ])
  const rows = all.filter((e) => e.flow === 'out'), income = all.filter((e) => e.flow === 'in')
  return c.html(
    <Page c={c} title="Expenses" tab="/finance/expenses" action={<><a class="btn ghost" href="/finance/expenses/export.csv">Export</a><a class="btn ghost" href="/finance/expenses/new?flow=in">Add income</a><a class="btn" href="/finance/expenses/new">Add expense</a></>}>
      <p class="fin-tip small soft"><a href="/quick">Quick add</a> is a small screen you can keep as an icon on your phone.</p>
      <nav class="fin-month" aria-label="Month">
        <a class="btn ghost small" href={`/finance/expenses?month=${shift(month, -1)}`} aria-label={monthName(shift(month, -1))}>‹</a>
        <h2>{monthName(month)}</h2>
        {month < now && <a class="btn ghost small" href={`/finance/expenses?month=${shift(month, 1)}`} aria-label={monthName(shift(month, 1))}>›</a>}
      </nav>
      <div class="stats fin-stats fin-flow">
        <div class="stat"><span class="small muted">Spent</span><Sum rows={sums.spent} /></div>
        <a class="stat" href="/finance/payments"><span class="small muted">Received</span><Sum rows={sums.received} /></a>
        <div class="stat"><span class="small muted">Left over</span><Sum rows={sums.left} /></div>
      </div>
      <div class="stack wide">
        {due.length > 0 && <section><div class="section-head"><h2>To pay</h2></div><Rows rows={due} due /></section>}
        {rows.length > 0 && <section><div class="section-head"><h2>Where it went</h2></div><Breakdown rows={rows} /></section>}
        <section>
          {rows.length > 0 && <div class="section-head"><h2>Paid</h2></div>}
          {rows.length ? <Rows rows={rows} /> : <Empty><p>Nothing spent in {monthName(month, false)} yet. Add purchases, salaries and subscriptions here.</p></Empty>}
        </section>
        {income.length > 0 && <section><div class="section-head"><h2>Other money in</h2></div><Rows rows={income} /></section>}
        {repeats.length > 0 && (
          <section>
            <div class="section-head"><h2>Every month</h2></div>
            <ul class="list">
              {repeats.map((r) => (
                <li>
                  <details class="fin-repeat">
                    <summary><span><strong>{r.title}</strong><span class="small muted">{money(r.amount, r.currency)} · {r.active ? `${r.auto ? 'Charged by itself, next' : 'Next'} ${fullDay(r.next_on)}` : 'Stopped'}</span></span></summary>
                    <form method="post" action={`/finance/expenses/monthly/${r.id}`} class="row fin-inline">
                      <input name="amount" inputmode="decimal" value={plain(r.amount)} aria-label={`Amount a month in ${r.currency}`} required />
                      <button class="btn ghost" type="submit">Save amount</button>
                      <button class="btn ghost" type="submit" name="active" value={r.active ? '0' : '1'}>{r.active ? 'Stop' : 'Start again'}</button>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Page>,
  )
})

// ---------- Add and edit ----------
const kinds = (flow: Flow) => (flow === 'in' ? INCOME : CATEGORIES)
type Values = Record<'amount' | 'currency' | 'category' | 'title' | 'payee' | 'spent_on' | 'method' | 'note' | 'project_id' | 'repeat', string>
const KEYS = ['amount', 'currency', 'category', 'title', 'payee', 'spent_on', 'method', 'note', 'project_id', 'repeat'] as const
const valuesOf = (e: Expense): Values => ({ amount: plain(e.amount), currency: e.currency, category: e.category, title: e.title === e.category ? '' : e.title, payee: e.payee ?? '', spent_on: e.spent_on, method: e.method, note: e.note ?? '', project_id: e.project_id ?? '', repeat: 'no' })
const typed = (f: Record<string, unknown>) => Object.fromEntries(KEYS.map((k) => [k, str(f[k]) ?? ''])) as Values

export async function read(c: Ctx, f: Record<string, unknown>, flow: Flow): Promise<ExpenseInput | string> {
  const n = parseMoney(f.amount), on = ymd(f.spent_on)
  if (!n) return 'Enter an amount, such as 2000 or 2,000.50.'
  const category = String(f.category)
  if (!(kinds(flow) as readonly string[]).includes(category)) return `Pick what kind of ${flow === 'in' ? 'income' : 'expense'} it is.`
  if (!on) return 'Pick a date.'
  if (flow === 'in' && on > today()) return 'The date should be today or earlier.'
  const project = str(f.project_id, 60)
  return {
    flow, amount: n, currency: pick(f.currency, CURRENCIES, 'MVR'), category, spent_on: on, title: str(f.title, 160) ?? category, payee: str(f.payee, 120),
    method: pick(f.method, PAID_WITH, 'Other'), note: str(f.note, 1000),
    project_id: project && (await c.env.DB.prepare('SELECT id FROM projects WHERE id = ?').bind(project).first()) ? project : null,
  }
}

async function form(c: Ctx, v: Values, flow: Flow, o: { e?: Expense; key?: string; error?: string }) {
  const { e } = o
  const [projects, payees] = await Promise.all([
    c.env.DB.prepare('SELECT p.id, p.name, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id ORDER BY c.name, p.name').all<{ id: string; name: string; client: string }>().then((r) => r.results),
    c.env.DB.prepare('SELECT DISTINCT payee FROM fin_entries WHERE payee IS NOT NULL ORDER BY payee LIMIT 100').all<{ payee: string }>().then((r) => r.results),
  ])
  const more = !!(v.note || v.project_id), into = flow === 'in'
  return c.html(
    <Page c={c} title={`${e ? 'Edit' : 'Add'} ${into ? 'income' : 'expense'}`} narrow error={o.error} crumbs={<a href="/finance/expenses">Expenses</a>}>
      <form method="post" action={e ? `/finance/expenses/${e.id}` : '/finance/expenses'} enctype="multipart/form-data" class="card fields fin-form">
        {into && !e && <p class="help">For money that isn't from an invoice. When a client pays an invoice, record it on that invoice.</p>}
        {!e && <input type="hidden" name="flow" value={flow} />}
        {o.key && <input type="hidden" name="key" value={o.key} />}
        <div class="fin-big">
          <div><label for="amount">Amount</label><input id="amount" name="amount" inputmode="decimal" autocomplete="off" required placeholder="0.00" value={v.amount} autofocus={!e} /></div>
          <div><label for="currency">Currency</label><select id="currency" name="currency">{CURRENCIES.map((x) => <option value={x} selected={v.currency === x}>{x}</option>)}</select></div>
        </div>
        <fieldset class="fin-cats">
          <legend class="label">What kind?</legend>
          {kinds(flow).map((k) => <label><input type="radio" name="category" value={k} required checked={v.category === k} /><span>{k}</span></label>)}
        </fieldset>
        <div class="grid2">
          <div><label for="title">What for (optional)</label><input id="title" name="title" maxlength={160} value={v.title} placeholder={into ? 'Logo fix' : 'Camera battery'} /></div>
          <div><label for="payee">{into ? 'From' : 'Paid to'} (optional)</label><input id="payee" name="payee" maxlength={120} value={v.payee} list="payees" autocomplete="off" /><datalist id="payees">{payees.map((p) => <option value={p.payee} />)}</datalist></div>
          <div><label for="spent_on">Date</label><input id="spent_on" name="spent_on" type="date" required value={v.spent_on} />{!into && <p class="help">Pick a later date to be reminded to pay it.</p>}</div>
          <div><label for="method">{into ? 'Received by' : 'Paid with'}</label><select id="method" name="method">{PAID_WITH.map((x) => <option value={x} selected={v.method === x}>{x}</option>)}</select></div>
        </div>
        {!e && !into && (
          <div>
            <label for="repeat">Repeats</label>
            <select id="repeat" name="repeat">
              <option value="no" selected={v.repeat === 'no'}>Just once</option>
              <option value="remind" selected={v.repeat === 'remind'}>Every month, remind me to pay it</option>
              <option value="auto" selected={v.repeat === 'auto'}>Every month, it's charged by itself</option>
            </select>
          </div>
        )}
        {e?.receipt_key && (
          <div class="fin-picked">
            <a href={`/finance/expenses/${e.id}/receipt`} target="_blank" rel="noopener">{e.receipt_mime!.startsWith('image/') ? <img src={`/finance/expenses/${e.id}/receipt`} alt="Receipt" /> : 'Open the receipt (PDF)'}</a>
            <span class="small muted">Receipt</span>
          </div>
        )}
        <Drop id="receipt" name="receipt" title={e?.receipt_key ? 'Use a different receipt' : 'Receipt or transfer slip'} help="Take a photo, drop it, paste it or tap to choose. Optional." accept={SLIP} />
        <details open={more}>
          <summary>Note and project</summary>
          <div class="stack tight">
            <div><label for="note">Note</label><textarea id="note" name="note" maxlength={1000} rows={2}>{v.note}</textarea></div>
            <div><label for="project_id">{into ? 'For a project' : 'Bought for a project'}</label><select id="project_id" name="project_id"><option value="">No</option>{projects.map((p) => <option value={p.id} selected={v.project_id === p.id}>{p.client}: {p.name}</option>)}</select></div>
          </div>
        </details>
        <div class="row">
          {e && !e.paid && <button class="btn" type="submit" name="paid" value="1">Mark as paid</button>}
          <button class={`btn ${e && !e.paid ? 'ghost' : ''} ${e ? '' : 'block'}`} type="submit">{e ? 'Save' : into ? 'Save income' : 'Save expense'}</button>
        </div>
      </form>
      {e && (
        <div class="card fin-form fin-after">
          <a class="btn ghost" href={`/finance/expenses/new?from=${e.id}`}>Add the same again</a>
          <details><summary>Delete</summary><form method="post" action={`/finance/expenses/${e.id}/delete`} class="stack tight"><p class="small soft">This removes it and its receipt for good.</p><div><button class="btn ghost" type="submit">Delete it</button></div></form></details>
        </div>
      )}
    </Page>,
    o.error ? 400 : 200,
  )
}

const FLOWS = ['out', 'in'] as const
expenses.get('/new', async (c) => {
  const from = c.req.query('from')
  const [e, last] = await Promise.all([
    from ? getExpense(c.env, from) : null,
    c.env.DB.prepare('SELECT method, currency FROM fin_entries ORDER BY created_at DESC, rowid DESC LIMIT 1').first<{ method: string; currency: string }>(),
  ])
  const blank: Values = { amount: '', currency: 'MVR', category: '', title: '', payee: '', spent_on: '', method: last?.method ?? 'BML transfer', note: '', project_id: '', repeat: 'no' }
  return form(c, { ...(e ? valuesOf(e) : blank), spent_on: today() }, e?.flow ?? pick(c.req.query('flow'), FLOWS, 'out'), { key: newId('fx') })
})
/** The expense is kept even if its receipt can't be stored. */
async function finish(c: Ctx, id: string, receipt: Awaited<ReturnType<typeof readSlip>>, done: string) {
  if (receipt && typeof receipt !== 'string' && !(await saveReceipt(c.env, id, receipt))) return go(c, `/expenses/${id}`, { done, error: "The receipt couldn't be saved. Try adding it again." })
  return go(c, '/expenses', { done })
}
/** Adds one from a form, for the full form and the quick one. The same form sent twice adds it once. */
export async function addFrom(c: Ctx, f: Record<string, unknown>) {
  const sent = str(f.key, 60)
  const key = sent && /^fx_[\w-]+$/.test(sent) ? sent : newId('fx')
  const flow = pick(f.flow, FLOWS, 'out')
  const x = await read(c, f, flow), receipt = await readSlip(f.receipt, 'receipt')
  if (typeof x === 'string' || typeof receipt === 'string') return { key, flow, error: typeof x === 'string' ? x : (receipt as string) }
  await addExpense(c.env, key, x, flow === 'in' ? 'no' : pick(f.repeat, ['no', 'remind', 'auto'] as const, 'no'))
  return { key, flow, x, receipt }
}
expenses.post('/', async (c) => {
  const f = await c.req.parseBody()
  const r = await addFrom(c, f)
  if (!r.x) return form(c, typed(f), r.flow, { key: r.key, error: r.error })
  return finish(c, r.key, r.receipt, r.x.spent_on > today() ? 'topay' : r.flow === 'in' ? 'income' : 'spent')
})
expenses.get('/export.csv', async (c) => csv(c, 'expenses', [
  ['Date', 'Direction', 'Status', 'Kind', 'What for', 'Paid to', 'Currency', 'Amount', 'Paid with', 'Client', 'Project', 'Receipt', 'Note'],
  ...(await listExpenses(c.env, '1=1')).map((e) => [e.spent_on, e.flow === 'in' ? 'In' : 'Out', e.flow === 'in' ? 'Received' : e.paid ? 'Paid' : 'To pay', e.category, e.title, e.payee, e.currency, dec(e.amount), e.method, e.client_name, e.project_name, e.receipt_key ? 'Yes' : '', e.note]),
]))
expenses.post('/monthly/:id', async (c) => {
  const f = await c.req.parseBody(), id = c.req.param('id')
  if (f.active === '0') await c.env.DB.prepare('UPDATE fin_repeats SET active = 0 WHERE id = ?').bind(id).run()
  else if (f.active === '1') {
    // Months missed while it was stopped aren't added.
    await c.env.DB.prepare('UPDATE fin_repeats SET active = 1, day = CASE WHEN next_on < ? THEN ? ELSE day END, next_on = MAX(next_on, ?) WHERE id = ? AND active = 0')
      .bind(today(), Number(today().slice(8)), today(), id).run()
  } else {
    const n = parseMoney(f.amount)
    if (!n) return go(c, '/expenses', { error: 'Enter an amount, such as 2000 or 2,000.50.' })
    await c.env.DB.prepare('UPDATE fin_repeats SET amount = ? WHERE id = ?').bind(n, id).run()
  }
  return go(c, '/expenses', { done: 'saved' })
})
expenses.get('/:id', async (c) => {
  const e = await getExpense(c.env, c.req.param('id'))
  return e ? form(c, valuesOf(e), e.flow, { e }) : c.notFound()
})
expenses.post('/:id', async (c) => {
  const e = await getExpense(c.env, c.req.param('id'))
  if (!e) return c.notFound()
  const f = await c.req.parseBody()
  const x = await read(c, f, e.flow), receipt = await readSlip(f.receipt, 'receipt')
  const error = typeof x === 'string' ? x : typeof receipt === 'string' ? receipt : f.paid === '1' && x.spent_on > today() ? 'To mark it as paid, set the date you paid it.' : null
  if (error || typeof x === 'string') return form(c, typed(f), e.flow, { e, error: error! })
  await saveExpense(c.env, e, x, f.paid === '1')
  if (x.amount !== e.amount || x.currency !== e.currency) await finEvent(c.env, null, c.get('user')!.name, `changed the ${e.flow === 'in' ? 'income' : 'expense'} "${e.title}" from ${money(e.amount, e.currency)} to ${money(x.amount, x.currency)}`).run()
  return finish(c, e.id, receipt, 'saved')
})
expenses.post('/:id/paid', async (c) => {
  const r = await c.env.DB.prepare('UPDATE fin_entries SET paid = 1, spent_on = ? WHERE id = ? AND paid = 0').bind(today(), c.req.param('id')).run()
  return r.meta.changes ? go(c, '/expenses', { done: 'spent' }) : c.notFound()
})
export async function removeEntry(c: Ctx, id: string) {
  const e = await getExpense(c.env, id)
  if (!e) return null
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM fin_entries WHERE id = ?').bind(e.id),
    finEvent(c.env, null, c.get('user')!.name, `deleted the ${e.flow === 'in' ? 'income' : 'expense'} "${e.title}", ${money(e.amount, e.currency)} on ${fullDay(e.spent_on)}`),
  ])
  if (e.receipt_key) await removeFile(c.env, e.receipt_key).catch((err) => console.error('receipt not removed', err))
  return e
}
expenses.post('/:id/delete', async (c) => ((await removeEntry(c, c.req.param('id'))) ? go(c, '/expenses', { done: 'unspent' }) : c.notFound()))
expenses.get('/:id/receipt', async (c) => {
  const e = await getExpense(c.env, c.req.param('id'))
  if (!e?.receipt_key) return c.notFound()
  return serveFile(c.env, { storage_key: e.receipt_key, name: 'receipt', mime: e.receipt_mime!, size: e.receipt_size! }, { range: c.req.header('range') })
})
