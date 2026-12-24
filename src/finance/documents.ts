import { GREY, INK, PAGE, Pdf, RED, widthOf, wrap } from './pdf-writer'
import { amount, money, split, trimmed } from './money'
import type { Buyer, Doc, Line, Payment, Seller } from './store'
import { fullDay } from './store'

// The branded PDFs. Light paper, black ink, one red dot.
const L = 48, R = PAGE.w - 48, BOTTOM = PAGE.h - 84

export const docTitle = (d: Pick<Doc, 'kind' | 'tax_bp'>) =>
  d.kind === 'quote' ? 'Quote' : d.kind === 'credit' ? 'Credit note' : d.tax_bp > 0 ? 'Tax Invoice' : 'Invoice'
export const fileName = (number: string | null, buyer: Buyer) =>
  `${number ?? 'Draft'} ${buyer.name}`.normalize('NFKD').replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) + '.pdf'

function start(p: Pdf, title: string, facts: [string, string][]): number {
  p.addPage()
  p.text('kaotive', L, 72, { size: 25, face: 'bold', spacing: -0.7 })
  p.text('.', L + widthOf('kaotive', 25, 'bold', -0.7), 72, { size: 25, face: 'bold', color: RED })
  p.text(title, R, 72, { size: 25, face: 'bold', align: 'right', spacing: -0.5 })
  let y = 100
  for (const [k, v] of facts) {
    p.text(k, R - 100, y, { color: GREY, align: 'right' })
    p.text(v, R, y, { align: 'right', face: k === 'Number' ? 'bold' : 'regular' })
    y += 15
  }
  return y
}

function party(p: Pdf, label: string, x: number, y: number, w: number, lines: (string | null | undefined)[]): number {
  p.text(label, x, y, { size: 8.5, color: GREY })
  y += 16
  lines.filter((s): s is string => !!s).forEach((s, i) => {
    for (const row of wrap(s, w, i ? 9.5 : 11, i ? 'regular' : 'bold')) {
      p.text(row, x, y, i ? {} : { size: 11, face: 'bold' })
      y += 14
    }
  })
  return y
}
const parties = (p: Pdf, y: number, label: string, seller: Seller, buyer: Buyer) => Math.max(
  party(p, 'From', L, y, 230, [seller.name, seller.address, seller.tin && `TIN ${seller.tin}`, seller.email, seller.phone]),
  party(p, label, L + 260, y, 230, [buyer.name, buyer.attention && `Attention: ${buyer.attention}`, buyer.address, buyer.tin && `TIN ${buyer.tin}`, buyer.email]),
)

function finish(p: Pdf, seller: Seller, number: string | null, stamp: string | null) {
  for (let i = 0; i < p.pageCount; i++) {
    p.text([seller.name, seller.email].filter(Boolean).join('  ·  '), L, PAGE.h - 40, { size: 8.5, color: GREY, page: i })
    p.text(`${number ? `${number}  ·  ` : ''}Page ${i + 1} of ${p.pageCount}`, R, PAGE.h - 40, { size: 8.5, color: GREY, align: 'right', page: i })
    if (stamp) p.text(stamp, L, 100, { size: 11, face: 'bold', color: RED, page: i })
  }
}

export function docPdf(d: Doc, lines: Line[], seller: Seller, buyer: Buyer, extra: { sourceNumber?: string | null }): Uint8Array {
  const p = new Pdf()
  const facts: [string, string][] = [['Number', d.number ?? 'Not issued yet']]
  if (d.issued_on) facts.push(['Date', fullDay(d.issued_on)])
  if (d.kind === 'quote' && d.due_on) facts.push(['Valid until', fullDay(d.due_on)])
  if (d.kind === 'invoice' && d.due_on) facts.push(['Due', fullDay(d.due_on)])
  if (d.kind === 'credit' && extra.sourceNumber) facts.push(['For invoice', extra.sourceNumber])
  if (d.kind === 'invoice' && extra.sourceNumber) facts.push(['Quote', extra.sourceNumber])
  let y = Math.max(start(p, docTitle(d), facts), 150)
  y = parties(p, y + 10, d.kind === 'quote' ? 'Prepared for' : 'Billed to', seller, buyer) + 26

  /** Moves to a new page when the next block doesn't fit. */
  const room = (h: number) => {
    if (y + h <= BOTTOM) return false
    p.addPage()
    y = 64
    return true
  }
  const cols = { qty: R - 190, rate: R - 95, amount: R }
  const head = () => {
    p.text('Description', L, y, { size: 8.5, color: GREY })
    p.text('Qty', cols.qty, y, { size: 8.5, color: GREY, align: 'right' })
    p.text('Rate', cols.rate, y, { size: 8.5, color: GREY, align: 'right' })
    p.text(`Amount (${d.currency})`, cols.amount, y, { size: 8.5, color: GREY, align: 'right' })
    p.rule(L, R, y + 9, INK, 1)
    y += 27
  }
  if (d.title && d.kind !== 'credit') {
    for (const row of wrap(d.title, R - L, 14, 'bold')) { p.text(row, L, y, { size: 14, face: 'bold' }); y += 19 }
    y += 9
  }
  head()
  for (const l of lines) {
    const name = wrap(l.description, 270, 10, 'bold')
    const detail = l.detail ? wrap(l.detail, 270, 9) : []
    if (room(Math.min(name.length * 14 + 14, 200))) head()
    p.text(trimmed(l.qty), cols.qty, y, { align: 'right' })
    p.text(amount(l.rate), cols.rate, y, { align: 'right' })
    p.text(amount(l.amount), cols.amount, y, { align: 'right' })
    for (const row of name) { p.text(row, L, y, { size: 10, face: 'bold' }); y += 14 }
    for (const row of detail) { if (room(13)) head(); p.text(row, L, y, { size: 9, color: GREY }); y += 13 }
    p.rule(L, R, y - 2)
    y += 17
  }

  const sums: [string, string][] = []
  if (d.discount || d.tax_bp) sums.push([d.kind === 'credit' ? 'Amount before GST' : 'Subtotal', amount(d.subtotal)])
  if (d.discount) sums.push([d.discount_kind === 'percent' ? `Discount ${trimmed(d.discount_value)}%` : 'Discount', `-${amount(d.discount)}`])
  if (d.tax_bp && d.discount) sums.push(['Total before GST', amount(d.subtotal - d.discount)])
  if (d.tax_bp) sums.push([`GST ${trimmed(d.tax_bp)}%`, amount(d.tax)])
  room(sums.length * 17 + 44)
  y += 2
  for (const [k, v] of sums) {
    p.text(k, cols.rate, y, { color: GREY, align: 'right' })
    p.text(v, R, y, { align: 'right' })
    y += 17
  }
  y += sums.length ? 14 : 8
  p.text(d.kind === 'credit' ? 'Total credited' : 'Total', R - 130, y, { size: 11, align: 'right', color: GREY })
  p.text(money(d.total, d.currency), R, y, { size: 15, face: 'bold', align: 'right' })
  y += 36

  const block = (title: string, body: string[], wash = false) => {
    const h = body.length * 14 + 40
    room(Math.min(h, 400))
    if (wash && h <= 400) p.box(L, y - 6, R - L, h - 6)
    const x = wash ? L + 16 : L
    y += 14
    p.text(title, x, y, { face: 'bold', size: 10 })
    y += 17
    for (const row of body) { room(14); p.text(row, x, y); y += 14 }
    y += 16
  }
  if (d.kind === 'quote' && d.schedule) {
    const steps = JSON.parse(d.schedule) as { label: string; percent: number }[]
    const parts = split(d.total, steps)
    block('How payment works', steps.map((s, i) => `${s.label}${steps.length > 1 ? ` (${s.percent}%)` : ''}: ${money(parts[i], d.currency)}`), true)
  }
  if (d.kind === 'invoice') {
    const bank = d.currency === 'USD' ? seller.bank_usd : seller.bank_mvr
    if (bank) block('Pay by bank transfer', [...wrap(bank, R - L - 32, 9.5), ...(d.number ? [`Please use ${d.number} as the reference.`] : [])], true)
  }
  if (d.terms) block(d.kind === 'credit' ? 'Reason' : 'Terms', wrap(d.terms, R - L, 9.5))
  finish(p, seller, d.number, d.status === 'draft' ? 'DRAFT, NOT ISSUED' : d.status === 'void' ? 'VOID' : null)
  return p.build(`${docTitle(d)} ${d.number ?? 'draft'}`)
}

export function receiptPdf(pay: Payment, inv: Doc, seller: Seller, buyer: Buyer): Uint8Array {
  const p = new Pdf()
  let y = Math.max(start(p, 'Receipt', [['Number', pay.number!], ['Payment date', fullDay(pay.paid_on)], ['For invoice', inv.number!]]), 150)
  y = parties(p, y + 10, 'Received from', seller, buyer) + 26
  p.box(L, y, R - L, 74)
  p.text('Amount received', L + 20, y + 28, { color: GREY })
  p.text(money(pay.amount, inv.currency), L + 20, y + 54, { size: 22, face: 'bold', spacing: -0.4 })
  y += 108
  const rows: [string, string][] = [
    ['For', inv.title],
    ['Paid by', pay.method],
    ...(pay.reference ? [['Reference', pay.reference] as [string, string]] : []),
    ['Invoice total', money(inv.total, inv.currency)],
    ['Left to pay after this', money(pay.balance_after, inv.currency)],
  ]
  for (const [k, v] of rows) {
    p.text(k, L, y, { color: GREY })
    for (const row of wrap(v, R - L - 160, 9.5)) { p.text(row, L + 160, y); y += 14 }
    p.rule(L, R, y - 3)
    y += 15
  }
  p.text('Thank you.', L, y + 14, { size: 11, face: 'bold' })
  finish(p, seller, pay.number, pay.void_at ? 'VOID' : null)
  return p.build(`Receipt ${pay.number}`)
}
