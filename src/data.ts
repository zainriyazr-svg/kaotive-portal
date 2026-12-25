import type { Comment, Decision, Deliverable, Env, FileRow, Stage, Task, Version } from './types'
import { newId } from './crypto'
import { fmtAt, readMark } from './marks'
import { now, str } from './util'

const D_SELECT = `SELECT d.*, IIF(p.single, NULL, p.name) AS project_name, p.client_id, c.name AS client_name, c.phone AS client_phone,
    c.review_required, u.name AS assignee_name,
    (SELECT v.published_at FROM versions v WHERE v.id = d.current_version_id) AS sent_at,
    p.release_hold,
    (SELECT COUNT(*) FROM files f WHERE f.deliverable_id = d.id AND f.status = 'ready' AND f.category = 'final') AS finals,
    (SELECT COUNT(*) FROM files f WHERE f.deliverable_id = d.id AND f.released_at IS NOT NULL) AS released,
    (SELECT COUNT(*) FROM tasks t WHERE t.deliverable_id = d.id) AS tasks_total,
    (SELECT COUNT(*) FROM tasks t WHERE t.deliverable_id = d.id AND t.done_at IS NOT NULL) AS tasks_done,
    (SELECT group_concat(t.assignee_id) FROM tasks t WHERE t.deliverable_id = d.id) AS task_people
  FROM deliverables d
  JOIN projects p ON p.id = d.project_id
  JOIN clients c ON c.id = p.client_id
  LEFT JOIN users u ON u.id = d.assignee_id`

export const getDeliverable = (env: Env, id: string) =>
  env.DB.prepare(`${D_SELECT} WHERE d.id = ?`).bind(id).first<Deliverable>()

export const listDeliverables = (env: Env, where: string, binds: unknown[] = []) =>
  env.DB.prepare(`${D_SELECT} WHERE ${where} ORDER BY d.due_on IS NULL, d.due_on, d.created_at DESC, d.rowid`)
    .bind(...binds).all<Deliverable>().then((r) => r.results)

const T_SELECT = `SELECT t.*, u.name AS assignee_name, d.title AS deliverable_title, c.name AS client_name, d.hold, d.cancelled_at
  FROM tasks t
  LEFT JOIN users u ON u.id = t.assignee_id
  LEFT JOIN deliverables d ON d.id = t.deliverable_id
  LEFT JOIN projects p ON p.id = d.project_id
  LEFT JOIN clients c ON c.id = p.client_id`

export const getTask = (env: Env, id: string) => env.DB.prepare(`${T_SELECT} WHERE t.id = ?`).bind(id).first<Task>()

export const listTasks = (env: Env, where: string, binds: unknown[] = []) =>
  env.DB.prepare(`${T_SELECT} WHERE ${where} ORDER BY t.done_at IS NOT NULL, t.due_on IS NULL, t.due_on, t.created_at`)
    .bind(...binds).all<Task>().then((r) => r.results)

export const taskFiles = (env: Env, id: string) =>
  env.DB.prepare("SELECT * FROM files WHERE task_id = ? AND status = 'ready' ORDER BY created_at, name").bind(id).all<FileRow>().then((r) => r.results)

/** The newest artwork of each open deliverable, for the small previews in lists. Only pictures light enough for a phone. */
export async function covers(env: Env, assignee?: string): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.deliverable_id AS d FROM files f JOIN versions v ON v.id = f.version_id JOIN deliverables d ON d.id = f.deliverable_id
     WHERE d.cancelled_at IS NULL AND d.stage != 'delivered' AND f.status = 'ready' AND f.mime LIKE 'image/%' AND f.size < 3000000
       ${assignee ? 'AND d.assignee_id = ?' : ''}
     ORDER BY v.number DESC, f.created_at, f.name`,
  ).bind(...(assignee ? [assignee] : [])).all<{ id: string; d: string }>()
  const out = new Map<string, string>()
  for (const f of results) if (!out.has(f.d)) out.set(f.d, f.id)
  return out
}

export type Bundle = { versions: Version[]; files: FileRow[]; comments: Comment[]; decisions: Decision[] }

export async function loadBundle(env: Env, id: string): Promise<Bundle> {
  const [v, f, c, x] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM versions WHERE deliverable_id = ? ORDER BY number DESC').bind(id),
    env.DB.prepare("SELECT * FROM files WHERE deliverable_id = ? AND status = 'ready' ORDER BY created_at, name").bind(id),
    env.DB.prepare(`SELECT m.*, (m.visibility = 'client' AND (m.author_id IS NULL OR u.role = 'client')) AS by_client
      FROM comments m LEFT JOIN users u ON u.id = m.author_id WHERE m.deliverable_id = ? ORDER BY m.created_at, m.rowid`).bind(id),
    env.DB.prepare('SELECT * FROM decisions WHERE deliverable_id = ? ORDER BY created_at').bind(id),
  ])
  return {
    versions: v.results as Version[],
    files: f.results as FileRow[],
    comments: c.results as Comment[],
    decisions: x.results as Decision[],
  }
}

/** Only what a client may ever see. Internal notes, drafts and evidence are dropped here, before any page is built. */
export function clientBundle(b: Bundle): Bundle {
  const versions = b.versions.filter((v) => v.published_at)
  const shown = new Set(versions.map((v) => v.id))
  return {
    versions,
    files: b.files.filter((f) => f.released_at || (f.category === 'review' && shown.has(f.version_id!))),
    comments: b.comments.filter((c) => c.visibility === 'client'),
    decisions: b.decisions.filter((x) => shown.has(x.version_id) && x.decision !== 'exempt').map((x) => ({ ...x, evidence: null })),
  }
}

/** Clients count rounds they have seen, not internal versions. */
export function roundOf(versions: Version[], id: string): number {
  const seen = versions.filter((v) => v.published_at).sort((a, b) => a.number - b.number)
  return seen.findIndex((v) => v.id === id) + 1
}

/** Saves a comment, with its mark if it has one. Returns an error to show, or null. Shared with secure links. */
export async function addComment(
  env: Env, d: Deliverable, versionId: string | null, visibility: 'internal' | 'client', by: { id: string | null; name: string }, f: Record<string, unknown>,
): Promise<{ error: string } | { body: string; at: string; quiet: boolean }> {
  const body = str(f.body, 5000)
  const mark = await readMark(env, f, versionId)
  if (!mark) return { error: 'That file has changed. Reload the page and try again.' }
  if (!body && !mark.drawing) return { error: 'Write something first.' }
  // Someone marking up a design leaves many comments in a row. Only the first one sends an email.
  const recent = await env.DB.prepare('SELECT 1 FROM comments WHERE deliverable_id = ? AND visibility = ? AND author_id IS ? AND author_name = ? AND created_at > ? LIMIT 1')
    .bind(d.id, visibility, by.id, by.name, now() - 600).first()
  await env.DB.prepare(
    'INSERT INTO comments (id, deliverable_id, version_id, visibility, author_id, author_name, body, file_id, at_ms, x, y, drawing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(newId('m'), d.id, versionId, visibility, by.id, by.name, body ?? '', mark.file_id, mark.at_ms, mark.x, mark.y, mark.drawing).run()
  return { body: body ?? '', at: mark.at_ms === null ? '' : ` at ${fmtAt(mark.at_ms)}`, quiet: !!recent }
}

/** Has the client already said what to change, in comments on this version? Then a request for changes needs no extra note. */
export const clientHasCommented = (env: Env, versionId: string) =>
  env.DB.prepare(`SELECT 1 FROM comments m LEFT JOIN users u ON u.id = m.author_id
    WHERE m.version_id = ? AND m.visibility = 'client' AND (m.author_id IS NULL OR u.role = 'client') LIMIT 1`).bind(versionId).first().then((r) => !!r)

export const logEvent = (env: Env, deliverableId: string, actor: string, action: string) =>
  env.DB.prepare('INSERT INTO events (id, deliverable_id, actor, action) VALUES (?, ?, ?, ?)').bind(newId('e'), deliverableId, actor, action)

type DecisionInput = Pick<Decision, 'decision' | 'source' | 'by_name'> &
  Partial<Pick<Decision, 'note' | 'channel' | 'evidence' | 'decided_on' | 'recorded_by'>> & { by_user?: string | null }

/**
 * Moves a deliverable to another stage, all or nothing. It only happens if the deliverable is
 * still in one of the `from` stages and still on the version the person was looking at, so a
 * stale page or two people clicking at once can never approve the wrong thing.
 */
export async function move(
  env: Env,
  o: {
    id: string
    versionId: string
    from: Stage[]
    to: Stage
    actor: string
    action: string
    decision?: DecisionInput
    comment?: { visibility: 'internal' | 'client'; author_id: string | null; author_name: string; body: string }
    publishBy?: string
    submit?: boolean
    release?: { includeVersion: boolean }
  },
): Promise<boolean> {
  const guard = `EXISTS (SELECT 1 FROM deliverables WHERE id = ? AND current_version_id = ? AND cancelled_at IS NULL
    AND stage IN (${o.from.map(() => '?').join(',')}))`
  const g = [o.id, o.versionId, ...o.from]
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`INSERT INTO events (id, deliverable_id, actor, action) SELECT ?, ?, ?, ? WHERE ${guard}`)
      .bind(newId('e'), o.id, o.actor, o.action, ...g),
  ]
  if (o.decision) {
    const x = o.decision
    stmts.push(
      env.DB.prepare(
        `INSERT INTO decisions (id, deliverable_id, version_id, decision, source, by_user, by_name, note, channel, evidence, decided_on, recorded_by)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
      ).bind(newId('x'), o.id, o.versionId, x.decision, x.source, x.by_user ?? null, x.by_name, x.note ?? null, x.channel ?? null,
        x.evidence ?? null, x.decided_on ?? null, x.recorded_by ?? null, ...g),
    )
  }
  if (o.comment) {
    const m = o.comment
    stmts.push(
      env.DB.prepare(
        `INSERT INTO comments (id, deliverable_id, version_id, visibility, author_id, author_name, body) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
      ).bind(newId('m'), o.id, o.versionId, m.visibility, m.author_id, m.author_name, m.body, ...g),
    )
  }
  if (o.submit) stmts.push(env.DB.prepare(`UPDATE versions SET submitted_at = unixepoch() WHERE id = ? AND ${guard}`).bind(o.versionId, ...g))
  if (o.publishBy) {
    stmts.push(
      env.DB.prepare(`UPDATE versions SET published_at = COALESCE(published_at, unixepoch()), published_by = ? WHERE id = ? AND ${guard}`)
        .bind(o.publishBy, o.versionId, ...g),
    )
  }
  if (o.release) {
    stmts.push(
      env.DB.prepare(
        `UPDATE files SET released_at = unixepoch() WHERE deliverable_id = ? AND status = 'ready'
           AND (category = 'final' ${o.release.includeVersion ? 'OR version_id = ?' : ''}) AND ${guard}`,
      ).bind(o.id, ...(o.release.includeVersion ? [o.versionId] : []), ...g),
    )
  }
  // The stage itself changes last, so every statement above still sees the old stage.
  stmts.push(
    env.DB.prepare(
      `UPDATE deliverables SET stage = ?, updated_at = unixepoch(), delivered_at = ? WHERE id = ? AND ${guard}`,
    ).bind(o.to, o.to === 'delivered' ? now() : null, o.id, ...g),
  )
  const res = await env.DB.batch(stmts)
  return res[res.length - 1].meta.changes > 0
}

/** The open draft version, creating the next one if the last was already submitted. */
export async function openDraft(env: Env, d: Deliverable, userId: string, actor: string): Promise<string | null> {
  const find = () =>
    env.DB.prepare('SELECT id FROM versions WHERE deliverable_id = ? AND submitted_at IS NULL').bind(d.id).first<{ id: string }>()
  const open = await find()
  if (open) return open.id
  const id = newId('v')
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO versions (id, deliverable_id, number, caption, link_url, created_by)
         SELECT ?, ?, COALESCE(MAX(number), 0) + 1,
           (SELECT caption FROM versions WHERE id = ?), (SELECT link_url FROM versions WHERE id = ?), ?
         FROM versions WHERE deliverable_id = ?`,
      ).bind(id, d.id, d.current_version_id, d.current_version_id, userId, d.id),
      env.DB.prepare("UPDATE deliverables SET current_version_id = ?, stage = 'in_progress', delivered_at = NULL, updated_at = unixepoch() WHERE id = ?").bind(id, d.id),
      env.DB.prepare(
        `INSERT INTO events (id, deliverable_id, actor, action) SELECT ?, ?, ?, 'started version ' || number FROM versions WHERE id = ?`,
      ).bind(newId('e'), d.id, actor, id),
    ])
    return id
  } catch {
    return (await find())?.id ?? null // someone else opened it first
  }
}
