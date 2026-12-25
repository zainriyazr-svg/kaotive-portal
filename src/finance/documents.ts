import { GREEN, GREY, INK, ORANGE, PAGE, Pdf, RED, WHITE, widthOf, wrap } from './pdf-writer'
import { amount, money, split, trimmed } from './money'
import type { Buyer, Doc, Line, Payment, Seller } from './store'
import { fullDay } from './store'

// The branded PDFs, built on Zain's own invoice layout: the mark, a black table bar and a black total bar.
// How to pay always sits at the foot of the last page.
const L = 48, R = PAGE.w - 48, FOOT = PAGE.h - 66
const SIDE = R - 250 // where the totals start

export const docTitle = (d: Pick<Doc, 'kind' | 'tax_bp'>) =>
  d.kind === 'quote' ? 'Quotation' : d.kind === 'credit' ? 'Credit note' : d.tax_bp > 0 ? 'Tax Invoice' : 'Invoice'
export const fileName = (number: string | null, buyer: Buyer) =>
  `${number ?? 'Draft'} ${buyer.name}`.normalize('NFKD').replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) + '.pdf'

function start(p: Pdf, title: string, number: string) {
  p.addPage()
  p.mark(L, 42, 54)
  p.text(title, R, 74, { size: 34, face: 'bold', align: 'right', spacing: -1 })
  p.text(number, R, 94, { size: 11, face: 'bold', align: 'right', color: GREY })
}

function party(p: Pdf, label: string, x: number, y: number, w: number, lines: (string | null | undefined)[]): number {
  p.text(label, x, y, { size: 8.5, color: GREY })
  y += 16
  lines.filter((s): s is string => !!s).forEach((s, i) => {
    for (const row of wrap(s, w, i ? 9.5 : 11, i ? 'regular' : 'bold')) {
      p.text(row, x, y, i ? {} : { size: 11, face: 'bold' })
      y += i ? 13.5 : 15
    }
  })
  return y
}
/** Who it's from, who it's for, and the dates, side by side. */
function top(p: Pdf, label: string, seller: Seller, buyer: Buyer, facts: [string, string][]): number {
  const y = 134
  let fy = y + 16
  for (const [k, v] of facts) {
    p.text(k, R - 84, fy, { color: GREY, align: 'right' })
    p.text(v, R, fy, { align: 'right', face: 'bold' })
    fy += 16
  }
  return Math.max(fy,
    party(p, 'From', L, y, 160, [seller.name, seller.address, seller.tin && `TIN ${seller.tin}`, seller.email, seller.phone]),
    party(p, label, L + 178, y, 168, [buyer.name, buyer.attention && `Attn: ${buyer.attention}`, buyer.address, buyer.tin && `TIN ${buyer.tin}`, buyer.email]))
}

function finish(p: Pdf, seller: Seller) {
  const line = seller.tagline ?? '', web = seller.website || seller.email
  for (let i = 0; i < p.pageCount; i++) {
    p.text(line, L, PAGE.h - 38, { size: 9, page: i })
    if (line) p.text('.', L + widthOf(line, 9), PAGE.h - 38, { size: 14, face: 'bold', color: RED, page: i })
    p.text([web, p.pageCount > 1 ? `Page ${i + 1} of ${p.pageCount}` : ''].filter(Boolean).join('  ·  '), R, PAGE.h - 38, { size: 9, color: GREY, align: 'right', page: i })
  }
}

/** `money` is what has happened to an issued invoice since. Leave it out for a clean copy of the original. */
export type Extra = { sourceNumber?: string | null; money?: { paid: number; credited: number; balance: number; paidOn: string | null } | null }

export function docPdf(d: Doc, lines: Line[], seller: Seller, buyer: Buyer, extra: Extra): Uint8Array {
  const p = new Pdf()
  const live = d.kind === 'invoice' && d.status === 'issued' ? extra.money : null
  const settled = !!live && live.balance <= 0 && live.paid > 0
  start(p, docTitle(d), d.number ?? 'Not issued yet')
  if (d.status === 'draft') p.text('DRAFT, NOT ISSUED', L + 60, 74, { size: 11, face: 'bold', color: RED })
  const facts: [string, string][] = []
  if (d.issued_on) facts.push(['Issued', fullDay(d.issued_on)])
  if (d.kind === 'quote' && d.due_on) facts.push(['Valid until', fullDay(d.due_on)])
  if (d.kind === 'invoice' && d.due_on) facts.push(['Due', fullDay(d.due_on)])
  if (extra.sourceNumber) facts.push([d.kind === 'credit' ? 'Invoice' : 'Quotation', extra.sourceNumber])
  let y = top(p, d.kind === 'quote' ? 'Prepared for' : 'Billed to', seller, buyer, facts) + 22

  /** Moves to a new page when the next block doesn't fit. */
  const room = (h: number) => {
    if (y + h <= FOOT) return false
    p.addPage()
    y = 60
    return true
  }
  const cols = { qty: R - 196, rate: R - 100, amount: R - 12 }
  const head = () => {
    p.box(L, y, R - L, 27)
    const o = { size: 9, face: 'bold', color: WHITE } as const
    p.text('Description', L + 12, y + 17, o)
    p.text('Qty', cols.qty, y + 17, { ...o, align: 'right' })
    p.text('Rate', cols.rate, y + 17, { ...o, align: 'right' })
    p.text('Amount', cols.amount, y + 17, { ...o, align: 'right' })
    y += 48
  }
  if (d.title && d.kind !== 'credit') {
    for (const row of wrap(d.title, R - L, 17, 'bold')) { p.text(row, L, y + 8, { size: 17, face: 'bold', spacing: -0.3 }); y += 21 }
    y += 6
  }
  head()
  for (const l of lines) {
    const name = wrap(l.description, 275, 10.5, 'bold')
    const detail = l.detail ? wrap(l.detail, 275, 9.5) : []
    if (room(Math.min(name.length * 14 + 16, 200))) head()
    p.text(trimmed(l.qty), cols.qty, y, { align: 'right' })
    p.text(amount(l.rate), cols.rate, y, { align: 'right' })
    p.text(amount(l.amount), cols.amount, y, { align: 'right' })
    for (const row of name) { p.text(row, L + 12, y, { size: 10.5, face: 'bold' }); y += 14.5 }
    for (const row of detail) { if (room(14)) head(); p.text(row, L + 12, y, { color: GREY }); y += 13.5 }
    p.rule(L, R, y)
    y += 20
  }

  const sums: [string, string][] = []
  if (d.discount || d.tax_bp) sums.push([d.kind === 'credit' ? 'Amount before GST' : 'Subtotal', amount(d.subtotal)])
  if (d.discount) sums.push([d.discount_kind === 'percent' ? `Discount ${trimmed(d.discount_value)}%` : 'Discount', `-${amount(d.discount)}`])
  if (d.tax_bp && d.discount) sums.push(['Total before GST', amount(d.subtotal - d.discount)])
  if (d.tax_bp) sums.push([`GST ${trimmed(d.tax_bp)}%`, amount(d.tax)])
  const after: [string, string][] = []
  if (live?.credited) after.push(['Credited', `-${amount(live.credited)}`])
  if (live?.paid) after.push(['Paid', `-${amount(live.paid)}`])
  if (after.length && live) after.push([live.balance < 0 ? 'To refund' : 'Left to pay', money(Math.abs(live.balance), d.currency)])
  const stamped = d.status === 'void' || settled
  room(Math.max((sums.length + after.length) * 17 + 56, stamped ? 84 : 0))
  const from = y
  const row = ([k, v]: [string, string], strong = false) => {
    p.text(k, SIDE + 14, y, strong ? { face: 'bold' } : { color: GREY })
    p.text(v, cols.amount, y, { align: 'right', face: strong ? 'bold' : 'regular' })
    y += 17
  }
  sums.forEach((s) => row(s))
  y -= sums.length ? 4 : 12
  p.box(SIDE, y, R - SIDE, 34)
  p.text(d.kind === 'credit' ? 'Total credited' : 'Total', SIDE + 14, y + 21.5, { size: 11, face: 'bold', color: WHITE })
  p.text(money(d.total, d.currency), cols.amount, y + 22.5, { size: 15, face: 'bold', color: WHITE, align: 'right' })
  y += 54
  after.forEach((s, i) => row(s, i === after.length - 1))
  if (d.status === 'void') p.stamp('VOID', null, L + 100, from + 30, RED)
  else if (settled) p.stamp('PAID', live!.paidOn ? fullDay(live!.paidOn) : null, L + 100, from + 34, GREEN)
  if (stamped) y = Math.max(y, from + 84)

  if (d.terms) {
    const body = wrap(d.terms, R - L, 9.5)
    y += 14
    room(Math.min(body.length * 14 + 20, 300))
    p.text(d.kind === 'credit' ? 'Reason' : 'Terms', L, y, { face: 'bold', size: 10.5 })
    y += 17
    for (const r of body) { room(14); p.text(r, L, y); y += 14 }
  }

  // ---------- The foot of the last page ----------
  const panel = (title: string, h: number, draw: (y: number) => void) => {
    if (y + h + 16 > FOOT) p.addPage()
    const at = FOOT - h
    p.rule(L, R, at, INK, 1.2)
    p.text(title, L, at + 32, { size: 22, face: 'bold', spacing: -0.5 })
    draw(at)
    p.rule(L, R, FOOT + 4)
  }
  const label = (k: string, x: number, at: number) => p.text(k, x, at, { size: 8.5, color: GREY })

  if (d.kind === 'quote' && d.schedule) {
    const steps = JSON.parse(d.schedule) as { label: string; percent: number }[]
    const parts = split(d.total, steps)
    panel('Payment', 84, (at) => steps.forEach((s, i) => {
      const x = L + 178 + i * 166
      label(steps.length > 1 ? `${s.label}, ${s.percent}%` : s.label, x, at + 24)
      p.text(money(parts[i], d.currency), x, at + 43, { size: 14, face: 'bold' })
    }))
  }
  if (settled) {
    panel('Paid in full', 72, (at) => p.text(`Thank you. We've received your payment${live!.paidOn ? ` on ${fullDay(live!.paidOn)}` : ''}.`, L, at + 54))
  } else if (d.kind === 'invoice' && d.status !== 'void' && (live ? live.balance > 0 : true)) {
    const bank = wrap((d.currency === 'USD' ? seller.bank_usd : seller.bank_mvr) || '', 170, 9.5).filter(Boolean)
    const qr = d.currency === 'MVR' ? seller.qr : null
    if (bank.length || qr) {
      panel('Payment', Math.max(qr ? 150 : 100, bank.length * 14 + 74), (at) => {
        label('Amount to pay', L, at + 56)
        p.text(money(live ? live.balance : d.total, d.currency), L, at + 74, { size: 14, face: 'bold' })
        if (d.due_on) { label('Pay by', L, at + 98); p.text(fullDay(d.due_on), L, at + 113, { face: 'bold' }) }
        const x = L + 178
        if (bank.length) {
          label('Bank transfer', x, at + 24)
          bank.forEach((b, i) => p.text(b, x, at + 40 + i * 14, { face: i ? 'regular' : 'bold' }))
        }
        if (d.number) {
          const ry = at + (bank.length ? bank.length * 14 + 46 : 24)
          label('Use this reference', x, ry)
          p.text(d.number, x, ry + 15, { face: 'bold' })
        }
        if (qr) {
          p.qr(qr, R - 112, at + 14, 112)
          p.text('Scan to pay', R - 56 + widthOf('Scan to pay', 9.5, 'bold') / 2, at + 140, { size: 9.5, face: 'bold', align: 'right' })
        }
      })
    }
  }
  finish(p, seller)
  return p.build(`${docTitle(d)} ${d.number ?? 'draft'}`)
}

export function receiptPdf(pay: Payment, inv: Doc, seller: Seller, buyer: Buyer): Uint8Array {
  const p = new Pdf()
  start(p, 'Receipt', pay.number!)
  let y = top(p, 'Received from', seller, buyer, [['Paid on', fullDay(pay.paid_on)], ['Invoice', inv.number!]]) + 26
  p.box(L, y, R - L, 74)
  p.text('Amount received', L + 20, y + 27, { color: WHITE })
  p.text(money(pay.amount, inv.currency), L + 20, y + 54, { size: 24, face: 'bold', color: WHITE, spacing: -0.4 })
  y += 106
  const rows: [string, string][] = [
    ['For', inv.title],
    ['Paid by', pay.method],
    ...(pay.reference ? [['Bank reference', pay.reference] as [string, string]] : []),
    ['Invoice total', money(inv.total, inv.currency)],
    ['Left to pay', money(pay.balance_after, inv.currency)],
  ]
  for (const [k, v] of rows) {
    p.text(k, L, y, { color: GREY })
    for (const r of wrap(v, R - L - 160, 10, 'bold')) { p.text(r, L + 160, y, { size: 10, face: 'bold' }); y += 14 }
    p.rule(L, R, y - 2)
    y += 18
  }
  const [word, color] = pay.void_at ? ['VOID', RED] as const : pay.balance_after <= 0 ? ['PAID', GREEN] as const : ['PART PAID', ORANGE] as const
  p.stamp(word, pay.void_at ? null : fullDay(pay.paid_on), R - 110, y + 46, color)
  p.text('Thank you.', L, y + 44, { size: 22, face: 'bold', spacing: -0.5 })
  finish(p, seller)
  return p.build(`Receipt ${pay.number}`)
}
