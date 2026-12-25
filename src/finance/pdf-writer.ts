import { bold, regular, type PdfFont } from './fonts'
import { isDark, type Qr } from './qr'

// A very small PDF writer: text, lines, boxes and links on A4 pages. It exists because the ready-made
// libraries need more processing time per request than Cloudflare's free plan allows.

export const PAGE = { w: 595.28, h: 841.89 }
export type Face = 'regular' | 'bold'
const FONTS: Record<Face, PdfFont> = { regular, bold }

// The bytes 0x80-0x9F in the Windows Latin set, which is what the embedded fonts cover.
const HIGH = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ'
function byteOf(ch: string): number | null {
  const c = ch.codePointAt(0)!
  if ((c >= 32 && c < 127) || (c >= 160 && c < 256)) return c
  const i = c === 0 ? -1 : HIGH.indexOf(ch)
  return i < 0 ? null : 128 + i
}
const clean = (s: string) => s.normalize('NFC').replace(/[\t\u2007\u202f]/g, ' ').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\u2212|\u2010|\u2011/g, '-')

/** Letters the PDF font can't draw, such as Thaana or emoji. Checked before anything is saved. */
export function unprintable(text: string): string[] {
  return [...new Set([...clean(text)].filter((ch) => ch !== '\n' && ch !== '\r' && byteOf(ch) === null))]
}
const bytes = (s: string) => [...clean(s)].map((ch) => byteOf(ch) ?? 63)

export function widthOf(s: string, size: number, face: Face = 'regular', spacing = 0): number {
  const b = bytes(s)
  return b.reduce((w, c) => w + (FONTS[face].widths[c - 32] * size) / 1000, 0) + spacing * b.length
}

/** Breaks text to a width, keeping the line breaks people typed. Very long words are cut. */
export function wrap(text: string, width: number, size: number, face: Face = 'regular'): string[] {
  const out: string[] = []
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = ''
    for (let word of para.split(/\s+/)) {
      if (line && widthOf(`${line} ${word}`, size, face) <= width) { line += ` ${word}`; continue }
      if (line) out.push(line)
      while (widthOf(word, size, face) > width) {
        let n = word.length - 1
        while (n > 1 && widthOf(word.slice(0, n), size, face) > width) n--
        out.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = word
    }
    out.push(line)
  }
  return out
}

const num = (n: number) => String(Math.round(n * 100) / 100)
type Rgb = readonly [number, number, number]
export const INK: Rgb = [0.06, 0.06, 0.06], GREY: Rgb = [0.4, 0.4, 0.4], RULE: Rgb = [0.86, 0.86, 0.86], RED: Rgb = [0.812, 0.125, 0.192], WHITE: Rgb = [1, 1, 1], GREEN: Rgb = [0.06, 0.48, 0.27], ORANGE: Rgb = [0.75, 0.4, 0.02]

/** The Kaotive mark, traced from the logo on Zain's Zoho invoice. 100 units tall, 79 wide. */
const MARK = 'M 25.2 99.9 C 22.8 99.3 22.1 94.1 23.5 87.6 C 23.6 87.4 23.7 86.6 23.9 85.9 C 24.6 82.6 25.6 78.6 26.4 75.9 C 26.5 75.6 26.6 75.1 26.7 74.8 C 27.8 70.9 28.3 69.2 29.5 65.6 C 30.6 62.3 32.4 57.1 32.9 56.0 C 32.9 55.9 33.3 54.8 33.7 53.7 C 34.7 51.2 35.5 49.2 37.5 44.5 C 38.0 43.2 40.4 37.2 40.7 36.3 C 41.1 35.2 41.1 34.8 40.6 34.6 C 40.1 34.5 39.9 34.7 38.8 36.2 C 37.9 37.4 37.3 38.2 36.0 40.0 C 35.4 40.8 34.6 41.9 34.3 42.4 C 33.9 42.9 33.3 43.7 32.9 44.2 C 32.5 44.8 31.8 45.7 31.3 46.4 C 30.1 48.0 27.0 52.1 26.1 53.2 C 25.8 53.7 25.0 54.6 24.5 55.3 C 23.7 56.4 22.4 58.0 20.5 60.2 C 15.8 66.1 8.5 65.5 4.6 58.9 C 2.2 55.0 0.5 47.9 0.1 40.1 C 0.0 38.4 -0.0 28.2 0.0 27.4 C 0.2 25.7 0.9 24.7 1.8 24.7 C 2.6 24.8 3.0 25.7 3.0 27.6 C 3.0 30.1 4.3 34.6 5.7 36.7 C 9.7 42.9 16.5 41.1 27.2 30.9 C 30.2 28.1 32.0 26.3 39.9 18.2 C 50.9 6.8 57.0 1.8 61.3 0.3 C 62.3 0.0 65.3 -0.2 66.1 0.1 C 67.7 0.5 66.9 4.2 64.0 9.3 C 63.3 10.5 63.1 11.0 61.2 14.5 C 60.9 15.1 60.2 16.3 59.8 17.1 C 59.4 17.8 58.7 19.2 58.3 20.0 C 57.9 20.9 57.4 21.9 57.1 22.3 C 56.0 24.3 52.6 31.3 50.7 35.7 C 50.4 36.3 50.2 37.0 50.1 37.2 C 47.4 43.3 44.1 54.1 44.6 55.0 C 45.2 56.1 47.0 55.4 49.6 53.2 C 57.7 46.3 63.9 44.0 66.1 47.3 C 67.2 48.9 66.9 50.5 64.7 54.9 C 60.9 62.3 60.9 62.3 60.6 64.6 C 59.5 72.3 64.7 76.3 74.9 75.3 C 78.6 75.0 79.3 75.4 79.3 77.9 C 79.2 79.4 79.0 79.9 77.5 82.1 C 71.5 90.7 64.3 94.0 58.0 90.8 C 55.8 89.6 53.9 88.0 50.1 83.8 C 47.1 80.5 46.5 80.1 45.5 80.1 C 44.1 80.1 43.1 81.2 40.7 85.6 C 40.4 86.2 39.9 87.2 39.5 87.8 C 39.2 88.4 38.7 89.3 38.4 89.8 C 35.3 95.5 32.1 99.0 29.0 99.9 C 28.6 100.0 25.6 100.0 25.2 99.9'

export class Pdf {
  private pages: string[][] = []
  get pageCount() { return this.pages.length }
  addPage() { this.pages.push([]) }
  private put(op: string, page = this.pages.length - 1) { this.pages[page].push(op) }

  /** y is measured from the top of the page to the text's baseline. */
  text(s: string, x: number, y: number, o: { size?: number; face?: Face; color?: Rgb; align?: 'left' | 'right'; spacing?: number; page?: number } = {}) {
    const { size = 9.5, face = 'regular', color = INK, spacing = 0 } = o
    const left = o.align === 'right' ? x - widthOf(s, size, face, spacing) : x
    const hex = bytes(s).map((b) => b.toString(16).padStart(2, '0')).join('')
    this.put(`BT /${face === 'bold' ? 'B' : 'R'} ${num(size)} Tf ${color.map(num).join(' ')} rg ${num(spacing)} Tc ${num(left)} ${num(PAGE.h - y)} Td <${hex}> Tj ET`, o.page)
  }
  rule(x1: number, x2: number, y: number, color: Rgb = RULE, width = 0.75) {
    this.put(`${color.map(num).join(' ')} RG ${num(width)} w ${num(x1)} ${num(PAGE.h - y)} m ${num(x2)} ${num(PAGE.h - y)} l S`)
  }
  box(x: number, y: number, w: number, h: number, color: Rgb = INK) {
    this.put(`${color.map(num).join(' ')} rg ${num(x)} ${num(PAGE.h - y - h)} ${num(w)} ${num(h)} re f`)
  }
  mark(x: number, y: number, height: number) {
    const k = height / 100
    const ops = MARK.replace(/([MLC]) ([-\d. ]+)/g, (_, op: string, nums: string) => {
      const at = nums.trim().split(' ').map((n, i) => num(i % 2 ? PAGE.h - y - Number(n) * k : x + Number(n) * k))
      return `${at.join(' ')} ${{ M: 'm', L: 'l', C: 'c' }[op]}\n`
    })
    this.put(`${INK.map(num).join(' ')} rg ${ops} h f`)
  }
  qr(q: Qr, x: number, y: number, size: number) {
    const m = size / q.size
    const ops: string[] = []
    for (let r = 0; r < q.size; r++) {
      for (let c = 0; c < q.size; c++) {
        if (!isDark(q, r, c)) continue
        let run = 1
        while (c + run < q.size && isDark(q, r, c + run)) run++
        // Finer rounding than text needs, and a hair of overlap, so no white lines show between rows.
        ops.push(`${(x + c * m).toFixed(3)} ${(PAGE.h - y - (r + 1) * m).toFixed(3)} ${(run * m).toFixed(3)} ${(m + 0.02).toFixed(3)} re`)
        c += run
      }
    }
    this.put(`0 0 0 rg ${ops.join(' ')} f`)
  }
  /** A tilted rubber stamp, centred on x and y. */
  stamp(word: string, sub: string | null, x: number, y: number, color: Rgb) {
    const w = Math.max(widthOf(word, 30, 'bold', 2), sub ? widthOf(sub, 9, 'bold') : 0) + 34, h = sub ? 58 : 46
    const a = (9 * Math.PI) / 180
    const frame = (inset: number, r: number, width: number) => {
      const X = w / 2 - inset, Y = h / 2 - inset, k = r * 0.45
      const n = (...v: number[]) => v.map(num).join(' ')
      return `${num(width)} w ${n(-X + r, -Y)} m ${n(X - r, -Y)} l ${n(X - k, -Y, X, -Y + k, X, -Y + r)} c ${n(X, Y - r)} l ${n(X, Y - k, X - k, Y, X - r, Y)} c ${n(-X + r, Y)} l ${n(-X + k, Y, -X, Y - k, -X, Y - r)} c ${n(-X, -Y + r)} l ${n(-X, -Y + k, -X + k, -Y, -X + r, -Y)} c s`
    }
    const line = (t: string, size: number, at: number, spacing: number) =>
      `BT /B ${size} Tf ${num(spacing)} Tc ${num(-(widthOf(t, size, 'bold', spacing) - spacing) / 2)} ${num(at)} Td <${bytes(t).map((b) => b.toString(16).padStart(2, '0')).join('')}> Tj ET`
    const c = color.map(num).join(' ')
    this.put(`q ${Math.cos(a).toFixed(4)} ${Math.sin(a).toFixed(4)} ${(-Math.sin(a)).toFixed(4)} ${Math.cos(a).toFixed(4)} ${num(x)} ${num(PAGE.h - y)} cm ${c} RG ${c} rg ${frame(0, 9, 2.4)} ${frame(4, 6, 0.8)} ${line(word, 30, sub ? -4 : -10.5, 2)} ${sub ? line(sub, 9, -18, 0.3) : ''} Q`)
  }

  build(title: string): Uint8Array {
    const enc = new TextEncoder()
    const chunks: Uint8Array[] = []
    let at = 0
    const offsets: number[] = []
    const push = (b: Uint8Array | string) => { const x = typeof b === 'string' ? enc.encode(b) : b; chunks.push(x); at += x.length }
    const obj = (id: number, body: string, stream?: Uint8Array) => {
      offsets[id] = at
      push(`${id} 0 obj\n${body}\n`)
      if (stream) { push('stream\n'); push(stream); push('\nendstream\n') }
      push('endobj\n')
    }
    push('%PDF-1.7\n')
    push(new Uint8Array([37, 226, 227, 207, 211, 10]))
    // 1 catalog, 2 pages, 3 info, 4-6 regular font, 7-9 bold font, then a page and its content each
    const first = 10
    obj(1, '<< /Type /Catalog /Pages 2 0 R /Lang (en) /ViewerPreferences << /DisplayDocTitle true >> >>')
    obj(2, `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] >>`)
    obj(3, `<< /Title <${bytes(title).map((b) => b.toString(16).padStart(2, '0')).join('')}> /Producer (Kaotive Portal) >>`)
    ;[regular, bold].forEach((f, i) => {
      const id = 4 + i * 3
      const data = Uint8Array.from(atob(f.data), (ch) => ch.charCodeAt(0))
      obj(id, `<< /Type /Font /Subtype /TrueType /BaseFont /${f.name} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${f.widths.join(' ')}] /FontDescriptor ${id + 1} 0 R >>`)
      obj(id + 1, `<< /Type /FontDescriptor /FontName /${f.name} /Flags 32 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 900 /Descent -220 /CapHeight 700 /StemV ${i ? 130 : 80} /FontFile2 ${id + 2} 0 R >>`)
      obj(id + 2, `<< /Length ${data.length} /Length1 ${f.size} /Filter /FlateDecode >>`, data)
    })
    this.pages.forEach((ops, i) => {
      const id = first + i * 2
      const content = enc.encode(ops.join('\n'))
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /R 4 0 R /B 7 0 R >> >> /Contents ${id + 1} 0 R >>`)
      obj(id + 1, `<< /Length ${content.length} >>`, content)
    })
    const xref = at
    push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
    for (let i = 1; i < offsets.length; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
    push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
    const out = new Uint8Array(at)
    let p = 0
    for (const c of chunks) { out.set(c, p); p += c.length }
    return out
  }
}
