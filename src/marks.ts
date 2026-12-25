import type { Comment, Env } from './types'
import { previewKind } from './storage'

// Comments pinned to a spot, a moment or a drawing on one file.

export type Mark = Pick<Comment, 'file_id' | 'at_ms' | 'x' | 'y' | 'drawing'>
const NONE: Mark = { file_id: null, at_ms: null, x: null, y: null, drawing: null }
const MAX_STROKES = 60
const MAX_NUMBERS = 8000

const whole = (v: unknown, max: number): number | null => {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : NaN
  return n <= max ? n : null
}

/** Checked and rewritten, never stored as sent: it ends up in other people's pages. */
function readDrawing(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null
  let raw: unknown
  try { raw = JSON.parse(v) } catch { return null }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_STROKES) return null
  let total = 0
  for (const s of raw) {
    if (!Array.isArray(s) || s.length < 4 || s.length % 2) return null
    if (!s.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000)) return null
    total += s.length
  }
  return total <= MAX_NUMBERS ? JSON.stringify(raw) : null
}

/** Reads a mark from a comment form. The file must be a review file of the same version, or the mark is refused (null). */
export async function readMark(env: Env, f: Record<string, unknown>, versionId: string | null): Promise<Mark | null> {
  if (!f.file_id) return NONE
  const file = await env.DB.prepare("SELECT id, mime FROM files WHERE id = ? AND version_id = ? AND category = 'review' AND status = 'ready'")
    .bind(String(f.file_id), versionId).first<{ id: string; mime: string }>()
  const kind = file && previewKind(file.mime)
  if (!file || !kind || kind === 'pdf') return null
  const timed = kind === 'video' || kind === 'audio'
  const seen = kind === 'video' || kind === 'image'
  const x = seen ? whole(f.x, 1000) : null
  const y = seen ? whole(f.y, 1000) : null
  return {
    file_id: file.id,
    at_ms: timed ? whole(f.at_ms, 86_400_000) ?? 0 : null,
    x: x !== null && y !== null ? x : null,
    y: x !== null && y !== null ? y : null,
    drawing: seen ? readDrawing(f.drawing) : null,
  }
}

/** Client comments are numbered 1, 2, 3 and internal ones A, B, C, so "number 3" means the same to everyone. */
export function markLabels(comments: Comment[]): Map<string, string> {
  const labels = new Map<string, string>()
  const count: Record<string, number> = {}
  for (const c of comments) {
    if (!c.file_id) continue
    const key = `${c.version_id} ${c.visibility}`
    const n = (count[key] = (count[key] ?? 0) + 1)
    const letter = String.fromCharCode(65 + ((n - 1) % 26))
    labels.set(c.id, c.visibility === 'client' ? String(n) : n > 26 ? `${letter}${Math.ceil(n / 26)}` : letter)
  }
  return labels
}

/** Where a pin sits: the chosen spot, or else where the drawing starts. */
export function pinSpot(c: Mark): { x: number; y: number } | null {
  if (c.x !== null && c.y !== null) return { x: c.x, y: c.y }
  if (!c.drawing) return null
  const [x, y] = (JSON.parse(c.drawing) as number[][])[0]
  return { x, y }
}

export const fmtAt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
