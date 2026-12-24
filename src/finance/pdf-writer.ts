import { bold, regular, type PdfFont } from './fonts'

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
export const INK: Rgb = [0.06, 0.06, 0.06], GREY: Rgb = [0.4, 0.4, 0.4], RULE: Rgb = [0.86, 0.86, 0.86], RED: Rgb = [0.812, 0.125, 0.192], WASH: Rgb = [0.965, 0.96, 0.95]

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
  box(x: number, y: number, w: number, h: number, color: Rgb = WASH) {
    this.put(`${color.map(num).join(' ')} rg ${num(x)} ${num(PAGE.h - y - h)} ${num(w)} ${num(h)} re f`)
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
