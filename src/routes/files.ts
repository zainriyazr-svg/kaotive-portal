import { Hono } from 'hono'
import type { AppEnv, Deliverable, FileRow, Task, User, Version } from '../types'
import { requireUser } from '../auth'
import { canDeleteFile, canDeleteTaskFile, canHelp, canSeeFile, canSeeTaskFile, canTickTask, canWork, isStudio } from '../access'
import { getDeliverable, getTask, logEvent, openDraft } from '../data'
import { newId } from '../crypto'
import { finishUpload, MAX_FILE, mimeFor, PART_SIZE, putPart, removeFile, serveFile, startUpload } from '../storage'
import { pick } from '../util'

const CATEGORIES = ['review', 'working', 'final'] as const
// The preview site shows login codes on screen, so anyone could upload there. Keep it small.
const PREVIEW_MAX_FILE = 50 * 1024 ** 2
const PREVIEW_MAX_TOTAL = 1024 ** 3

export const files = new Hono<AppEnv>()
files.use('*', requireUser)

/** A file with what it belongs to: a deliverable, or a studio task. */
type Loaded = { f: FileRow; v: Version | null } & ({ d: Deliverable; t: null } | { d: null; t: Task })
async function load(env: AppEnv['Bindings'], id: string): Promise<Loaded | null> {
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first<FileRow>()
  if (!f) return null
  if (f.task_id) {
    const t = await getTask(env, f.task_id)
    return t && { f, d: null, t, v: null }
  }
  const d = await getDeliverable(env, f.deliverable_id!)
  if (!d) return null
  const v = f.version_id ? await env.DB.prepare('SELECT * FROM versions WHERE id = ?').bind(f.version_id).first<Version>() : null
  return { f, d, t: null, v }
}

files.get('/:id', async (c) => {
  const x = await load(c.env, c.req.param('id'))
  const u = c.get('user')!
  if (!x || !(x.t ? canSeeTaskFile(u, x.t, x.f) : canSeeFile(u, x.d, x.f, x.v))) return c.notFound()
  // Clients can look at review versions, but only download what has been released.
  const download = c.req.query('download') === '1' && (u.role !== 'client' || !!x.f.released_at)
  return serveFile(c.env, x.f, { range: c.req.header('range'), download })
})

// ---------- Upload: start, send parts, finish ----------
const mayUpload = (u: User, d: Deliverable, category: string) => (category === 'working' ? canHelp(u, d) : canWork(u, d))
const uploadable = (u: User, x: Loaded) =>
  (x.t ? canTickTask(u, x.t) : mayUpload(u, x.d, x.f.category)) && x.f.status === 'uploading' && x.f.uploaded_by === u.id

const LATE = 'This version was submitted while the file was uploading.'
async function discard(env: AppEnv['Bindings'], f: FileRow, abort = false) {
  await removeFile(env, f.storage_key, abort ? f.upload_id : null)
  await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(f.id).run()
}

files.post('/', async (c) => {
  const u = c.get('user')!
  if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'Bad request' }, 400)
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>)
  const t = b.task ? await getTask(c.env, String(b.task)) : null
  const d = b.task ? null : await getDeliverable(c.env, String(b.deliverable ?? ''))
  const category = t ? 'working' : pick(b.category, CATEGORIES, 'working')
  // A step's files belong with the work it is part of, so only studio tasks hold their own.
  const allowed = t ? !t.deliverable_id && canTickTask(u, t) : !!d && mayUpload(u, d, category)
  if (!allowed) return c.json({ error: 'Not found' }, 404)

  const name = String(b.name ?? '').replace(/[\x00-\x1f/\\]/g, '_').trim().slice(0, 200)
  const size = Number(b.size)
  const preview = c.env.PREVIEW_CODES === 'true'
  const max = preview ? PREVIEW_MAX_FILE : MAX_FILE
  if (!name || !Number.isSafeInteger(size) || size <= 0) return c.json({ error: 'That file is empty.' }, 400)
  if (size > max) return c.json({ error: `Files can be up to ${preview ? '50 MB on the preview site' : '2 GB'}.` }, 400)
  if (preview) {
    const t = await c.env.DB.prepare('SELECT COALESCE(SUM(size),0) AS n FROM files').first<{ n: number }>()
    if ((t?.n ?? 0) + size > PREVIEW_MAX_TOTAL) return c.json({ error: 'The preview site is full. Delete some files first.' }, 400)
  }

  let versionId: string | null = null
  if (d && category === 'review') {
    if (d.stage !== 'todo' && d.stage !== 'in_progress') return c.json({ error: 'This version is locked. Start a new version first.' }, 409)
    versionId = await openDraft(c.env, d, u.id, u.name)
    if (!versionId) return c.json({ error: 'Could not start a version. Try again.' }, 409)
  }
  if (category === 'final' && !isStudio(u)) return c.json({ error: 'Only the studio can add final files.' }, 403)

  const id = newId('f')
  const mime = mimeFor(name)
  const key = d ? `clients/${d.client_id}/${d.project_id}/${d.id}/${category}/${id}` : `studio/tasks/${t!.id}/${id}`
  const uploadId = await startUpload(c.env, key, mime)
  await c.env.DB.prepare(
    `INSERT INTO files (id, deliverable_id, task_id, version_id, category, name, mime, size, storage_key, upload_id, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, d?.id ?? null, t?.id ?? null, versionId, category, name, mime, size, key, uploadId, u.id).run()
  return c.json({ id, partSize: PART_SIZE })
})

files.put('/:id/parts/:n', async (c) => {
  const x = await load(c.env, c.req.param('id'))
  if (!x || !uploadable(c.get('user')!, x)) return c.json({ error: 'Not found' }, 404)
  const n = Number(c.req.param('n'))
  const count = Math.ceil(x.f.size / PART_SIZE)
  const expected = n === count ? x.f.size - PART_SIZE * (count - 1) : PART_SIZE
  if (!Number.isInteger(n) || n < 1 || n > count || Number(c.req.header('content-length')) !== expected || !c.req.raw.body) {
    return c.json({ error: 'Bad part' }, 400)
  }
  const etag = await putPart(c.env, x.f.storage_key, x.f.upload_id!, n, c.req.raw.body)
  await c.env.DB.prepare('INSERT INTO upload_parts (file_id, part, etag) VALUES (?, ?, ?) ON CONFLICT(file_id, part) DO UPDATE SET etag = excluded.etag')
    .bind(x.f.id, n, etag).run()
  return c.json({ ok: true })
})

files.post('/:id/finish', async (c) => {
  const u = c.get('user')!
  const x = await load(c.env, c.req.param('id'))
  if (!x || !uploadable(u, x)) return c.json({ error: 'Not found' }, 404)
  if (x.v?.submitted_at) {
    await discard(c.env, x.f, true)
    return c.json({ error: LATE }, 409)
  }
  const { results } = await c.env.DB.prepare('SELECT part, etag FROM upload_parts WHERE file_id = ? ORDER BY part').bind(x.f.id).all<{ part: number; etag: string }>()
  if (results.length !== Math.ceil(x.f.size / PART_SIZE)) return c.json({ error: 'Some of the file is missing. Try again.' }, 409)
  const size = await finishUpload(c.env, x.f.storage_key, x.f.upload_id!, results.map((r) => ({ partNumber: r.part, etag: r.etag })))
  if (size !== x.f.size) {
    await discard(c.env, x.f)
    return c.json({ error: 'The file did not arrive in one piece. Try again.' }, 409)
  }
  // Checked again here, in case the version was submitted in the last moment.
  const ready = await c.env.DB.prepare(
    `UPDATE files SET status = 'ready', upload_id = NULL WHERE id = ?
       AND (version_id IS NULL OR EXISTS (SELECT 1 FROM versions v WHERE v.id = version_id AND v.submitted_at IS NULL))`,
  ).bind(x.f.id).run()
  if (!ready.meta.changes) {
    await discard(c.env, x.f)
    return c.json({ error: LATE }, 409)
  }
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM upload_parts WHERE file_id = ?').bind(x.f.id),
    ...(x.d ? [logEvent(c.env, x.d.id, u.name, `uploaded ${x.f.name} (${x.f.category === 'review' ? `v${x.v!.number}` : x.f.category})`)] : []),
  ])
  return c.json({ ok: true })
})

files.post('/:id/delete', async (c) => {
  const u = c.get('user')!
  const x = await load(c.env, c.req.param('id'))
  if (!x || !(x.t ? canDeleteTaskFile(u, x.t, x.f) : canDeleteFile(u, x.d, x.f, x.v))) return c.notFound()
  await removeFile(c.env, x.f.storage_key, x.f.upload_id)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM files WHERE id = ?').bind(x.f.id),
    ...(x.d ? [logEvent(c.env, x.d.id, u.name, `deleted ${x.f.name}`)] : []),
  ])
  return c.redirect(x.t ? `/t/${x.t.id}` : `/d/${x.d.id}`)
})
