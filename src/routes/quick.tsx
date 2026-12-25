import { Hono } from 'hono'
import type { Child } from 'hono/jsx'
import type { AppEnv } from '../types'
import { requireOwner } from '../auth'
import { newId } from '../crypto'
import { fmtDay, pick, str, today } from '../util'
import { CURRENCIES, money } from '../finance/money'
import { CATEGORIES, getExpense, INCOME, listExpenses, monthMoney, PAID_WITH, saveReceipt, type Expense, type Flow } from '../finance/expenses'
import { addFrom, removeEntry } from './expenses'
import { Drop, SLIP, Sum, type Ctx } from './finance'

// A one-screen way to log money, kept as an icon on the owner's phone. It writes to the same records as Finance.
export const quick = new Hono<AppEnv>()
quick.use('*', requireOwner)

const Frame = (props: { children: Child }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="robots" content="noindex" />
      <meta name="theme-color" content="#0f0f0f" />
      <meta name="mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-status-bar-style" content="black" />
      <meta name="apple-mobile-web-app-title" content="Kaotive money" />
      <title>Kaotive money</title>
      <link rel="manifest" href="/quick.webmanifest" />
      <link rel="apple-touch-icon" href="/icons/money-180.png" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="stylesheet" href="/app.css" />
      <link rel="stylesheet" href="/finance.css" />
      <script type="module" src="/finance.js"></script>
    </head>
    <body class="quick"><main id="main">{props.children}</main><div id="live" class="sr" role="status"></div></body>
  </html>
)

const Kinds = (props: { flow: Flow; on: boolean; picked: string }) => (
  <fieldset class={`fin-cats for-${props.flow}`} data-for={props.flow} disabled={!props.on}>
    <legend class="sr">What kind?</legend>
    {(props.flow === 'in' ? INCOME : CATEGORIES).map((k) => <label><input type="radio" name="category" value={k} required checked={props.picked === k} /><span>{k}</span></label>)}
  </fieldset>
)

async function screen(c: Ctx, o: { v?: Record<string, unknown>; key?: string; error?: string; saved?: Expense; note?: string } = {}) {
  const v = (k: string) => str(o.v?.[k]) ?? ''
  const month = today().slice(0, 7)
  const [sums, recent, last] = await Promise.all([
    monthMoney(c.env, month), listExpenses(c.env, "e.paid = 1 AND e.created_at > unixepoch() - 7 * 86400 AND e.id NOT LIKE 'fx_fr_%'").then((r) => r.sort((a, b) => b.created_at - a.created_at).slice(0, 5)),
    c.env.DB.prepare('SELECT method FROM fin_entries ORDER BY created_at DESC, rowid DESC LIMIT 1').first<{ method: string }>(),
  ])
  const flow = pick(v('flow') || c.req.query('flow'), ['out', 'in'] as const, 'out')
  const method = v('method') || last?.method
  const { saved } = o
  return c.html(
    <Frame>
      <header class="q-top"><h1>Kaotive money<span class="dot" aria-hidden="true">.</span></h1><a class="btn ghost small" href="/finance">Finance</a></header>
      {c.env.PREVIEW_CODES === 'true' && <p class="small muted q-gap">Preview site. Don't enter real amounts here.</p>}
      {o.error && <div class="error q-gap" role="alert">{o.error}</div>}
      {o.note && <div class="notice q-gap" role="status">{o.note}</div>}
      {saved && (
        <div class="notice q-gap q-saved" role="status">
          <span>Saved: <strong>{money(saved.amount, saved.currency)}</strong> {saved.flow === 'in' ? 'in' : 'out'}, {saved.title}</span>
          <form method="post" action={`/quick/${saved.id}/undo`}><button class="btn ghost small" type="submit">Undo</button></form>
        </div>
      )}
      <form method="post" action="/quick" enctype="multipart/form-data" class="q-form" data-flow>
        <input type="hidden" name="key" value={o.key ?? newId('fx')} />
        <fieldset class="q-flow">
          <legend class="sr">Money out or in</legend>
          <label><input type="radio" name="flow" value="out" checked={flow === 'out'} /><span>Money out</span></label>
          <label><input type="radio" name="flow" value="in" checked={flow === 'in'} /><span>Money in</span></label>
        </fieldset>
        <div class="fin-big">
          <input id="amount" name="amount" inputmode="decimal" autocomplete="off" required placeholder="0.00" aria-label="Amount" value={v('amount')} />
          <select name="currency" aria-label="Currency">{CURRENCIES.map((x) => <option value={x} selected={v('currency') === x}>{x}</option>)}</select>
        </div>
        <Kinds flow="out" on={flow === 'out'} picked={v('category')} />
        <Kinds flow="in" on={flow === 'in'} picked={v('category')} />
        <p class="help for-in">A client paying an invoice? Record it on the <a href="/finance/invoices?show=unpaid">invoice</a> instead, so it isn't counted twice.</p>
        <input name="title" maxlength={160} placeholder="What for? (optional)" aria-label="What for (optional)" value={v('title')} />
        <details open={!!o.error}>
          <summary>Date, receipt and more</summary>
          <div class="stack tight">
            <div class="grid2">
              <div><label for="spent_on">Date</label><input id="spent_on" name="spent_on" type="date" required max={today()} value={v('spent_on') || today()} /></div>
              <div><label for="method">How</label><select id="method" name="method">{PAID_WITH.map((x) => <option value={x} selected={method === x}>{x}</option>)}</select></div>
            </div>
            <div><label for="payee">Who (optional)</label><input id="payee" name="payee" maxlength={120} autocomplete="off" value={v('payee')} /></div>
            <Drop id="receipt" name="receipt" title="Receipt" help="Take a photo or choose one. Optional." accept={SLIP} />
          </div>
        </details>
        <button class="btn block q-save" type="submit">Save</button>
      </form>
      <dl class="q-sums">
        <div><dt>In this month</dt><dd><Sum rows={sums.received} /></dd></div>
        <div><dt>Out this month</dt><dd><Sum rows={sums.spent} /></dd></div>
      </dl>
      {recent.length > 0 && (
        <section class="q-recent">
          <h2>Just added</h2>
          <ul>
            {recent.map((e) => (
              <li><a href={`/finance/expenses/${e.id}`}><span>{e.title}<small class="muted">{fmtDay(e.spent_on)}</small></span><span class="nums">{e.flow === 'in' ? '+' : '-'}{money(e.amount, e.currency)}</span></a></li>
            ))}
          </ul>
        </section>
      )}
      <details class="q-install">
        <summary>Keep this on your phone</summary>
        <p class="small soft"><strong>iPhone:</strong> open this page in Safari, tap Share, then Add to Home Screen.</p>
        <p class="small soft"><strong>Android:</strong> open it in Chrome, tap the menu, then Add to Home screen.</p>
      </details>
    </Frame>,
    o.error ? 400 : 200,
  )
}

quick.get('/', async (c) => {
  const id = c.req.query('saved')
  const saved = id ? await getExpense(c.env, id) : null
  return screen(c, {
    saved: saved ?? undefined,
    note: c.req.query('undone') ? 'Undone. Nothing was kept.' : c.req.query('receipt') ? "The receipt couldn't be saved, so add it again in Finance." : undefined,
  })
})
quick.post('/', async (c) => {
  const f = await c.req.parseBody()
  const later = String(f.spent_on) > today() // reminders and bills to pay belong in Finance
  const r = later ? { key: str(f.key, 60) ?? undefined, error: 'The date should be today or earlier.' } : await addFrom(c, f)
  if (!('x' in r) || !r.x) return screen(c, { v: f, key: r.key, error: r.error })
  const kept = !r.receipt || (await saveReceipt(c.env, r.key, r.receipt))
  return c.redirect(`/quick?saved=${encodeURIComponent(r.key)}&flow=${r.flow}${kept ? '' : '&receipt=lost'}`)
})
quick.post('/:id/undo', async (c) => ((await removeEntry(c, c.req.param('id'))) ? c.redirect('/quick?undone=1') : c.notFound()))
