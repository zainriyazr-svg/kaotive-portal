import qrcode from 'qrcode-generator'

// The Maldives National QR (PayMV) follows the EMV payment QR format: two-digit tag, two-digit length, value, and a checksum at the end.
// The code is kept exactly as the bank made it. We only redraw it in black so it prints sharply.

export type Qr = { size: number; bits: string }

function tags(s: string): Map<string, string> | null {
  const out = new Map<string, string>()
  for (let i = 0; i < s.length;) {
    const len = s.slice(i + 2, i + 4)
    if (!/^\d\d$/.test(s.slice(i, i + 2)) || !/^\d\d$/.test(len)) return null
    const v = s.slice(i + 4, i + 4 + Number(len))
    if (v.length !== Number(len)) return null
    out.set(s.slice(i, i + 2), v)
    i += 4 + v.length
  }
  return out
}

/** CRC-16/CCITT-FALSE, which the payment QR standard uses. */
export function checksum(s: string): string {
  let crc = 0xffff
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

/** Checks a code really is a Maldivian payment QR, and says whose account it pays. */
export function readPayQr(text: string): { name: string } | null {
  if (text.length > 512 || !/^[\x20-\x7e]+$/.test(text)) return null
  const t = tags(text)
  if (!t || t.get('00') !== '01' || t.get('58') !== 'MV' || t.get('53') !== '462' || !text.includes('mv.favara')) return null
  if (text.slice(-8, -4) !== '6304' || checksum(text.slice(0, -4)) !== text.slice(-4).toUpperCase()) return null
  const name = t.get('59')?.trim()
  return name ? { name } : null
}

/** The squares of the code, row by row, as hex. Worked out once when it's saved, not each time a PDF is made. */
export function drawQr(text: string): Qr {
  const q = qrcode(0, 'L')
  q.addData(text, 'Byte')
  q.make()
  const size = q.getModuleCount()
  let bin = ''
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) bin += q.isDark(r, c) ? '1' : '0'
  bin = bin.padEnd(Math.ceil(bin.length / 4) * 4, '0')
  return { size, bits: bin.replace(/.{4}/g, (x) => parseInt(x, 2).toString(16)) }
}
export const isDark = (q: Qr, r: number, c: number) => {
  const i = r * q.size + c
  return ((parseInt(q.bits[i >> 2], 16) >> (3 - (i & 3))) & 1) === 1
}
