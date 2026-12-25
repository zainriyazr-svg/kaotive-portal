// Walks a fake client through the whole flow against a real local Worker, D1 and R2.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 8799
const BASE = `http://localhost:${PORT}`
const dir = mkdtempSync(join(tmpdir(), 'kaotive-'))
const wrangler = join('node_modules', '.bin', 'wrangler')
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }
let server
let log = ''

const sql = (q) => JSON.parse(execFileSync(wrangler, ['d1', 'execute', 'kaotive-portal', '--local', '--persist-to', dir, '--json', '--command', q], { env, stdio: ['ignore', 'pipe', 'ignore'] }))[0].results

before(async () => {
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'kaotive-portal', '--local', '--persist-to', dir], { env })
  sql(`INSERT INTO users (id,email,name,role) VALUES ('owner','owner@example.com','Olly Owner','owner'),('team','team@example.com','Tess Team','team'),
    ('rev','rev@example.com','Rae Reviewer','reviewer'),('free','free@example.com','Finn Free','freelancer'),('free2','free2@example.com','Other Free','freelancer');`)
  sql(`INSERT INTO clients (id,name,phone) VALUES ('ca','Reef Cafe','+960 7000000'),('cb','Rival Cafe',NULL);`)
  sql(`INSERT INTO users (id,email,name,role,client_id) VALUES ('ua','a@example.com','Aisha','client','ca'),('ua2','a2@example.com','Ahmed','client','ca'),('ub','b@example.com','Bilal','client','cb');`)
  server = spawn(wrangler, ['dev', '--port', PORT, '--persist-to', dir, '--var', 'PREVIEW_CODES:true', `PORTAL_URL:${BASE}`, `STUDIO_URL:${BASE}`], { env, detached: true })
  server.stdout.on('data', (b) => (log += b))
  server.stderr.on('data', (b) => (log += b))
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${BASE}/health`).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`server did not start\n${log}`)
})
after(() => {
  if (server) process.kill(-server.pid)
  rmSync(dir, { recursive: true, force: true })
})

// ---------- A tiny browser ----------
class Person {
  cookie = ''
  async req(path, opts = {}) {
    const r = await fetch(BASE + path, { redirect: 'manual', ...opts, headers: { Origin: BASE, Accept: 'text/html', Cookie: this.cookie, ...opts.headers } })
    const set = r.headers.get('set-cookie')
    if (set) this.cookie = set.split(';')[0]
    return r
  }
  async page(path, status = 200) {
    const r = await this.req(path)
    assert.equal(r.status, status, `GET ${path}`)
    return r.text()
  }
  async status(path) { return (await this.req(path)).status }
  /** Posts a form. Returns where it went: { status, done, error, path, text } */
  async post(path, form = {}) {
    const r = await this.req(path, { method: 'POST', body: new URLSearchParams(form) })
    const to = new URL(r.headers.get('location') ?? '/', BASE)
    return { status: r.status, path: to.pathname, done: to.searchParams.get('done'), error: to.searchParams.get('error'), text: await r.text(), q: to.searchParams }
  }
  async upload(to, category, name, bytes) {
    const start = await this.req('/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(typeof to === 'string' ? { deliverable: to } : to), category, name, size: bytes.length }) })
    const j = await start.json()
    if (!start.ok) return { status: start.status, error: j.error }
    for (let n = 1; (n - 1) * j.partSize < bytes.length; n++) {
      const part = bytes.subarray((n - 1) * j.partSize, n * j.partSize)
      const r = await this.req(`/files/${j.id}/parts/${n}`, { method: 'PUT', body: part, headers: { 'Content-Type': 'application/octet-stream' } })
      assert.equal(r.status, 200, 'part upload')
    }
    const end = await this.req(`/files/${j.id}/finish`, { method: 'POST' })
    return { status: end.status, id: j.id }
  }
}
async function login(email) {
  const p = new Person()
  const code = (await p.post('/login', { email })).q.get('demo')
  assert.match(code ?? '', /^\d{6}$/, `code for ${email}`)
  assert.equal((await p.post('/verify', { email, code })).path, '/')
  return p
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const stage = (id) => sql(`SELECT stage FROM deliverables WHERE id='${id}'`)[0].stage
const current = (id) => sql(`SELECT current_version_id AS v FROM deliverables WHERE id='${id}'`)[0].v

const P = {}
let project
async function make(title, extra = {}) {
  const r = await P.team.post('/d', { project_id: project, title, type: 'static', ...extra })
  assert.equal(r.status, 302, r.text.slice(0, 300))
  return r.path.split('/')[2]
}

test('people log in with a code', async () => {
  for (const [k, e] of Object.entries({ owner: 'owner', team: 'team', rev: 'rev', free: 'free', free2: 'free2', a: 'a', a2: 'a2', b: 'b' })) P[k] = await login(`${e}@example.com`)
  const r = await P.team.post('/p', { client_id: 'ca', name: 'January retainer', kind: 'retainer' })
  project = sql("SELECT id FROM projects")[0].id
  assert.equal(r.status, 302)
})

test('the main loop: draft, internal review, changes, new version, approval, delivery', async () => {
  const d = await make('Sunset menu', { assignee_id: 'free', brief: 'SECRETBRIEF' })
  const at = `/d/${d}`

  // Draft: the client learns nothing beyond "In progress"
  const f1 = await P.free.upload(d, 'review', 'sunset-v1.png', PNG)
  assert.equal(f1.status, 200)
  const w1 = await P.free.upload(d, 'working', 'source.psd', Buffer.from('psd'))
  let page = await P.a.page(at)
  for (const s of ['SECRETBRIEF', 'sunset-v1', 'source.psd', 'Finn']) assert.ok(!page.includes(s), `client must not see ${s}`)
  assert.equal(await P.a.status(`/files/${f1.id}`), 404)
  assert.equal(await P.a.status(`/files/${w1.id}`), 404)

  const v1 = current(d)
  assert.equal((await P.free.post(`${at}/submit`, { version_id: v1, caption: 'Golden hour', action: 'submit' })).done, 'submitted')
  assert.equal(stage(d), 'internal_review')
  assert.equal((await P.free.upload(d, 'review', 'late.png', PNG)).status, 409, 'submitted versions are locked')
  assert.equal((await P.free.post(`/files/${f1.id}/delete`)).status, 404, 'submitted files are locked')

  // Only owner or team may clear it. Decisions by clients don't count yet.
  for (const who of ['free', 'rev', 'a']) assert.equal((await P[who].post(`${at}/send`, { version_id: v1 })).status, 404, who)
  assert.ok((await P.a.post(`${at}/decide`, { version_id: v1, decision: 'approved' })).error)
  assert.equal((await P.rev.post(`${at}/comments`, { visibility: 'internal', version_id: v1, body: 'INTERNALNOTE' })).done, 'comment')
  assert.equal((await P.rev.post(`${at}/comments`, { visibility: 'client', version_id: v1, body: 'x' })).status, 404)
  assert.equal((await P.team.post(`${at}/send`, { version_id: v1 })).done, 'sent')

  // Client review
  page = await P.a.page(at)
  assert.ok(page.includes('Golden hour') && page.includes('Round 1'))
  for (const s of ['INTERNALNOTE', 'SECRETBRIEF', 'source.psd']) assert.ok(!page.includes(s))
  assert.equal(await P.a.status(`/files/${f1.id}`), 200)
  assert.equal(await P.a.status(`/files/${w1.id}`), 404)
  assert.match((await P.a.req(`/files/${f1.id}?download=1`)).headers.get('content-disposition'), /^inline/, 'no download before delivery')
  assert.ok((await P.a.post(`${at}/decide`, { version_id: v1, decision: 'changes', note: '' })).error, 'changes need a note')
  assert.equal((await P.a.post(`${at}/comments`, { visibility: 'internal', version_id: v1, body: 'Love it' })).done, 'comment')
  assert.equal(sql("SELECT visibility FROM comments WHERE body='Love it'")[0].visibility, 'client')
  assert.equal(stage(d), 'client_review', 'a comment is not a decision')
  assert.equal((await P.a.post(`${at}/decide`, { version_id: v1, decision: 'changes', note: 'Bigger price' })).done, 'changes')
  assert.ok((await P.a2.post(`${at}/decide`, { version_id: v1, decision: 'approved' })).error, 'second reviewer cannot answer twice')

  // Version 2 needs its own approval, and the old page can't approve it
  const f2 = await P.free.upload(d, 'review', 'sunset-v2.png', PNG)
  const v2 = current(d)
  assert.notEqual(v2, v1)
  assert.ok(!(await P.a.page(at)).includes('sunset-v2'), 'v2 is hidden while drafted')
  assert.equal(await P.a.status(`/files/${f2.id}`), 404)
  await P.free.post(`${at}/submit`, { version_id: v2, action: 'submit' })
  await P.team.post(`${at}/send`, { version_id: v2 })
  assert.ok((await P.a.post(`${at}/decide`, { version_id: v1, decision: 'approved' })).error, 'stale version')
  assert.equal(stage(d), 'client_review')
  assert.equal((await P.a.post(`${at}/decide`, { version_id: v2, decision: 'approved' })).done, 'approved')
  assert.deepEqual(sql(`SELECT decision, version_id, by_name FROM decisions WHERE deliverable_id='${d}' ORDER BY rowid`), [
    { decision: 'changes', version_id: v1, by_name: 'Aisha' }, { decision: 'approved', version_id: v2, by_name: 'Aisha' }])

  // Delivery: finals stay private until released
  assert.equal((await P.free.upload(d, 'final', 'x.png', PNG)).status, 403)
  const fin = await P.team.upload(d, 'final', 'sunset-final.png', PNG)
  assert.equal(await P.a.status(`/files/${fin.id}`), 404)
  assert.equal((await P.team.post(`${at}/deliver`, { version_id: v2 })).done, 'delivered')
  const dl = await P.a.req(`/files/${fin.id}?download=1`)
  assert.match(dl.headers.get('content-disposition'), /^attachment/)
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), PNG)
  assert.ok((await P.a.page('/')).includes('Delivered'))
})

test('one client can never reach another client, by page, file or form', async () => {
  const d = sql("SELECT id FROM deliverables")[0].id
  const f = sql("SELECT id FROM files WHERE released_at IS NOT NULL")[0].id
  for (const p of [`/d/${d}`, `/files/${f}`, `/p/${project}`, '/clients', '/clients/ca', '/team', '/d/new']) assert.equal(await P.b.status(p), 404, p)
  assert.equal((await P.b.post(`/d/${d}/decide`, { version_id: current(d), decision: 'approved' })).status, 404)
  assert.ok(!(await P.b.page('/')).includes('Sunset menu'))
  const out = await new Person().req(`/d/${d}`)
  assert.equal(out.headers.get('location'), `/login?next=${encodeURIComponent(`/d/${d}`)}`)
  assert.equal((await new Person().req(`/files/${f}`)).status, 302)
})

test('roles: freelancers see only their work, reviewers only comment, team page is owner only', async () => {
  const d = await make('Private job', { assignee_id: 'free' })
  assert.equal(await P.free2.status(`/d/${d}`), 404)
  assert.equal((await P.free2.upload(d, 'review', 'a.png', PNG)).status, 404)
  assert.ok(!(await P.free2.page('/')).includes('Private job'))
  for (const who of ['free', 'rev']) for (const p of ['/clients', '/clients/ca', '/team', '/d/new']) assert.equal(await P[who].status(p), 404, `${who} ${p}`)
  const w = await P.free.upload(d, 'working', 'notes.txt', Buffer.from('hi'))
  assert.equal(await P.rev.status(`/files/${w.id}`), 404)
  assert.equal((await P.rev.upload(d, 'review', 'a.png', PNG)).status, 404)
  assert.equal((await P.rev.post(`/d/${d}/submit`, { caption: 'x', action: 'submit' })).status, 404)
  assert.equal(await P.team.status('/team'), 404)
  assert.equal(await P.owner.status('/team'), 200)
})

test('approval outside the portal, and approval not required', async () => {
  const d = await make('Radio script')
  await P.team.post(`/d/${d}/submit`, { caption: 'Come by', action: 'submit' })
  const v = current(d)
  assert.ok((await P.team.post(`/d/${d}/external`, { version_id: v, by_name: 'Aisha', decided_on: '2026-01-02', evidence: '' })).error, 'evidence is required')
  assert.equal((await P.team.post(`/d/${d}/external`, { version_id: v, by_name: 'Aisha', channel: 'WhatsApp', decided_on: '2026-01-02', evidence: 'EVIDENCETEXT' })).done, 'recorded')
  assert.equal(stage(d), 'approved')
  assert.ok((await P.team.page(`/d/${d}`)).includes('EVIDENCETEXT'))
  assert.ok(!(await P.a.page(`/d/${d}`)).includes('EVIDENCETEXT'))
  assert.ok(!(await P.rev.page(`/d/${d}`)).includes('EVIDENCETEXT'))

  const e = await make('Quick fix')
  await P.team.post(`/d/${e}/submit`, { caption: 'x', action: 'submit' })
  assert.equal((await P.team.post(`/d/${e}/exempt`, { version_id: current(e), note: 'EXEMPTREASON' })).done, 'recorded')
  assert.ok(!(await P.a.page(`/d/${e}`)).includes('EXEMPTREASON'))
})

test('an approved task stays open until its final files are sent', async () => {
  const d = await make('LATEFINALS', { assignee_id: 'free', due_on: '2026-01-05' })
  await P.free.post(`/d/${d}/submit`, { caption: 'x', action: 'submit' })
  const v = current(d)
  await P.team.post(`/d/${d}/exempt`, { version_id: v, note: 'x' })
  assert.equal(stage(d), 'approved')
  const overdue = async () => (await P.team.page('/?view=overdue')).includes('LATEFINALS')
  assert.ok(await overdue(), 'approved but not sent still counts as overdue')
  const list = await P.team.page('/?view=finals')
  assert.ok(list.includes('LATEFINALS') && list.includes('Final files needed'))
  assert.ok((await P.team.page('/')).includes('LATEFINALS'), 'shown to the team even when a freelancer made it')
  // The freelancer's part is over, and only the studio is asked for the files
  const theirs = await P.free.page(`/d/${d}`)
  assert.ok(!/\d days? late/.test(theirs) && !theirs.includes('Mark as sent'))
  for (const who of ['free', 'rev', 'a']) assert.equal((await P[who].post(`/d/${d}/deliver`, { version_id: v, sent_on: 'WhatsApp' })).status, 404, who)

  const fin = await P.team.upload(d, 'final', 'late-final.png', PNG)
  assert.ok((await P.team.page('/?view=finals')).includes('Final files ready to send'))
  assert.equal(stage(d), 'approved', 'uploading alone does not finish it')

  sql(`UPDATE projects SET release_hold=1 WHERE id='${project}'`)
  assert.ok((await P.team.post(`/d/${d}/deliver`, { version_id: v, sent_on: 'WhatsApp' })).error, 'held')
  assert.ok(!(await P.rev.page('/')).includes('Release pending'))
  sql(`UPDATE projects SET release_hold=0 WHERE id='${project}'`)

  assert.equal((await P.team.post(`/d/${d}/deliver`, { version_id: v, sent_on: 'WhatsApp' })).done, 'elsewhere')
  assert.equal(stage(d), 'delivered')
  assert.ok(!(await overdue()))
  assert.equal(await P.a.status(`/files/${fin.id}`), 404, 'sent another way opens nothing in the portal')
  assert.ok(!(await P.a.page(`/d/${d}`)).includes('Files ready'))

  // It can't skip approval
  const e = await make('Not approved')
  await P.team.post(`/d/${e}/submit`, { caption: 'x', action: 'submit' })
  assert.ok((await P.team.post(`/d/${e}/deliver`, { version_id: current(e), sent_on: 'WhatsApp' })).error)
  assert.equal(stage(e), 'internal_review')
})

test('secure links: one version, one person, can be turned off, stop working when replaced', async () => {
  const d = await make('Poster')
  const f = await P.team.upload(d, 'review', 'poster.png', PNG)
  const v = current(d)
  await P.team.post(`/d/${d}/submit`, { version_id: v, action: 'submit' })
  await P.team.post(`/d/${d}/comments`, { visibility: 'internal', version_id: v, body: 'HUSH' })
  await P.team.post(`/d/${d}/send`, { version_id: v })
  const link = async (kind, recipient) => (await P.team.post(`/d/${d}/link`, { kind, recipient, days: '7' })).text.match(/\/r\/[\w-]+/)[0]
  const one = await link('review', 'Hassan'), two = await link('review', 'Mariyam')
  const guest = new Person()
  const page = await guest.page(one)
  assert.ok(page.includes('Poster') && !page.includes('HUSH'))
  assert.equal(await guest.status(`${one}/files/${f.id}`), 200)
  const other = sql("SELECT id FROM files WHERE name='sunset-final.png'")[0].id
  assert.equal(await guest.status(`${one}/files/${other}`), 404, 'only its own files')
  assert.equal(await guest.status('/r/not-a-token'), 404)

  sql(`UPDATE share_links SET revoked_at = 1 WHERE recipient='Mariyam'`)
  assert.equal(await guest.status(two), 404)
  assert.equal((await guest.post(`${two}/decide`, { decision: 'approved' })).status, 404)
  sql(`UPDATE share_links SET revoked_at = NULL, expires_at = 5 WHERE recipient='Mariyam'`)
  assert.equal(await guest.status(two), 404)

  assert.equal((await guest.post(`${one}/decide`, { decision: 'approved' })).done, 'approved')
  assert.equal(sql(`SELECT by_name FROM decisions WHERE deliverable_id='${d}'`)[0].by_name, 'Hassan')
  await P.team.post(`/d/${d}/new-version`)
  assert.equal(stage(d), 'in_progress', 'a new version needs a fresh approval')
  assert.ok((await guest.page(one)).includes('has been replaced'))
  assert.ok((await guest.post(`${one}/decide`, { decision: 'approved' })).error)
})

test('comments on a spot, a moment or a drawing', async () => {
  const d = await make('Marked reel', { assignee_id: 'free' })
  const at = `/d/${d}`
  const img = (await P.free.upload(d, 'review', 'post.png', PNG)).id
  const vid = (await P.free.upload(d, 'review', 'reel.mp4', Buffer.from('not really a video'))).id
  const v = current(d)
  await P.free.post(`${at}/submit`, { version_id: v, action: 'submit' })
  assert.equal((await P.rev.post(`${at}/comments`, { version_id: v, body: 'QUIETPIN', file_id: img, x: '10', y: '20' })).done, 'comment')
  await P.team.post(`${at}/send`, { version_id: v })
  const row = (body) => sql(`SELECT file_id, at_ms, x, y, drawing, visibility FROM comments WHERE body='${body}' AND deliverable_id='${d}'`)[0]

  assert.equal((await P.a.post(`${at}/comments`, { version_id: v, body: 'Bigger logo', file_id: img, x: '400', y: '250', at_ms: '9000' })).done, 'comment')
  assert.deepEqual(row('Bigger logo'), { file_id: img, at_ms: null, x: 400, y: 250, drawing: null, visibility: 'client' }, 'pictures have no time')
  await P.a.post(`${at}/comments`, { version_id: v, body: 'Cut here', file_id: vid, at_ms: '7400' })
  assert.equal(row('Cut here').at_ms, 7400)
  assert.equal((await P.a.post(`${at}/comments`, { version_id: v, body: '', file_id: vid, at_ms: '1000', drawing: '[[1,2,3,4],[5,6,5,6]]' })).done, 'comment', 'a drawing needs no words')
  assert.equal(row('').drawing, '[[1,2,3,4],[5,6,5,6]]')

  for (const [body, drawing] of [['bad1', '[["<script>",2,3,4]]'], ['bad2', '{"a":1}'], ['bad3', '[[1,2,3]]'], ['bad4', '[[1,2,3,5000]]']]) {
    await P.a.post(`${at}/comments`, { version_id: v, body, file_id: img, drawing, x: '5000', y: '1' })
    assert.deepEqual([row(body).drawing, row(body).x], [null, null], body)
  }
  const work = (await P.free.upload(d, 'working', 'source.png', PNG)).id
  const other = sql("SELECT id FROM files WHERE name='sunset-v2.png'")[0].id
  for (const f of [work, other, 'nope']) assert.ok((await P.a.post(`${at}/comments`, { version_id: v, body: 'x', file_id: f })).error, 'only files of this version')

  const seen = await P.a.page(at)
  assert.ok(seen.includes('Bigger logo') && seen.includes('At 0:07') && !seen.includes('QUIETPIN'))
  const ours = await P.team.page(at)
  assert.ok(ours.includes('QUIETPIN') && ours.includes('Bigger logo') && ours.includes('Client sees it'))
  assert.ok(!(await P.rev.page(at)).includes('Client sees it'), 'reviewers only write internally')

  // The marks say what to change, so no extra note is needed
  assert.equal((await P.a.post(`${at}/decide`, { version_id: v, decision: 'changes', note: '' })).done, 'changes')
  const mails = log.split('[email:log] ').filter((m) => m.startsWith('to=team@') && m.includes('New comment: Marked reel') && m.includes('Aisha'))
  assert.equal(mails.length, 1, 'many marks in a row send one email')
})

test('people with a secure link can mark up the work too', async () => {
  const d = await make('Link markup')
  const f = (await P.team.upload(d, 'review', 'flyer.png', PNG)).id
  const v = current(d)
  await P.team.post(`/d/${d}/submit`, { version_id: v, action: 'submit' })
  await P.rev.post(`/d/${d}/comments`, { version_id: v, body: 'HUSHPIN', file_id: f, x: '1', y: '1' })
  await P.team.post(`/d/${d}/send`, { version_id: v })
  const link = (await P.team.post(`/d/${d}/link`, { kind: 'review', recipient: 'Hassan', days: '7' })).text.match(/\/r\/[\w-]+/)[0]
  const guest = new Person()
  assert.equal((await guest.post(`${link}/comments`, { body: 'Move this', file_id: f, x: '500', y: '500', visibility: 'internal' })).done, 'comment')
  assert.deepEqual(sql("SELECT author_name, author_id, visibility, x FROM comments WHERE body='Move this'"), [{ author_name: 'Hassan', author_id: null, visibility: 'client', x: 500 }])
  const page = await guest.page(link)
  assert.ok(page.includes('Move this') && !page.includes('HUSHPIN'))
  await P.team.post(`/d/${d}/new-version`)
  assert.equal((await guest.post(`${link}/comments`, { body: 'late' })).status, 404, 'replaced links stop taking comments')
})

test('large files arrive in parts and come back intact, with seeking', async () => {
  const d = await make('Big reel')
  const big = Buffer.alloc(23 * 1024 * 1024, 7); big[15_000_000] = 9
  const f = await P.team.upload(d, 'working', 'reel.mp4', big)
  assert.equal(f.status, 200)
  assert.ok(Buffer.from(await (await P.team.req(`/files/${f.id}`)).arrayBuffer()).equals(big))
  const part = await P.team.req(`/files/${f.id}`, { headers: { Range: 'bytes=14999999-15000001' } })
  assert.equal(part.status, 206)
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [7, 9, 7])
})

test('tasks: assign, take, mark done, undo', async () => {
  const d = await make('Eid campaign', { assignee_id: 'team' })
  const add = async (form) => {
    const r = await P.owner.post('/t', { back: `/d/${d}#steps`, ...form })
    assert.equal(r.done, 'task', r.text.slice(0, 200))
    return sql(`SELECT id FROM tasks WHERE title='${form.title}'`)[0].id
  }
  const copy = await add({ deliverable_id: d, title: 'TASKCOPY', note: 'TASKNOTE', assignee_id: 'free2', due_on: '2026-01-05' })
  const open = await add({ deliverable_id: d, title: 'TASKOPEN' })
  const studio = await add({ title: 'STUDIOTASK', assignee_id: 'team' })
  const row = (id) => sql(`SELECT assignee_id, done_at IS NOT NULL AS done, done_by FROM tasks WHERE id='${id}'`)[0]
  assert.ok((await P.owner.post('/t', { title: ' ' })).error, 'a task needs a name')
  assert.equal((await P.owner.post('/t', { title: 'x', deliverable_id: 'nope' })).status, 404)

  // The dashboard
  let home = await P.team.page('/')
  for (const s of ['Eid campaign', '0 of 2 steps done', 'STUDIOTASK', 'Who has what', 'Up for grabs', 'Take it']) assert.ok(home.includes(s), s)
  assert.ok(!home.includes('TASKOPEN'), 'a step has no row of its own')
  assert.ok(home.includes('Nobody has these yet') && home.indexOf('Nobody has these yet') < home.indexOf('To do<span class="tally">'), 'unassigned work comes before my own list')
  assert.ok(home.includes('/?view=unassigned'), 'and has its own tile')
  assert.ok((await P.team.page('/?view=overdue')).includes('TASKCOPY'))
  assert.ok(!(await P.team.page('/?view=today')).includes('TASKCOPY'))
  assert.ok((await P.team.page('/?who=free2')).includes('TASKCOPY'))
  assert.ok((await P.team.page(`/d/${d}`)).includes('0 of 2 done'))

  // Only one person can take it
  assert.equal((await P.team.post(`/t/${open}/take`, { back: '/' })).error, null)
  assert.equal((await P.owner.post(`/t/${open}/take`, { back: '/' })).error, 'Someone already has this one.')
  assert.equal(row(open).assignee_id, 'team')
  const work = await make('Free work')
  const took = await P.team.post(`/d/${work}/take`, { back: '/?view=unassigned' })
  assert.equal(took.path, '/')
  assert.equal(sql(`SELECT assignee_id FROM deliverables WHERE id='${work}'`)[0].assignee_id, 'team')

  // Done, then undo
  const done = await P.team.post(`/t/${studio}/done`, { back: '/' })
  assert.equal(done.q.get('ticked'), studio)
  assert.ok((await P.team.page(`/?ticked=${studio}`)).includes('Undo'))
  assert.ok(!(await P.team.page('/')).includes('STUDIOTASK'))
  await P.team.post(`/t/${studio}/reopen`, { back: '/' })
  assert.deepEqual(row(studio), { assignee_id: 'team', done: 0, done_by: null })

  // Never sends anyone to another site
  for (const back of ['//evil.example', '/..//evil.example', '/.//evil.example', 'https://evil.example', '/\\evil.example']) {
    const r = await P.team.req(`/t/${studio}/reopen`, { method: 'POST', body: new URLSearchParams({ back }) })
    assert.match(r.headers.get('location'), /^\/(?!\/)/, back)
  }
})

test('steps: typed or pasted into the task, optional, and big ones become tasks', async () => {
  const d = await make('STEPHOME', { assignee_id: 'team' })
  const steps = () => sql(`SELECT id, title, assignee_id FROM tasks WHERE deliverable_id='${d}' ORDER BY rowid`)
  assert.ok((await P.team.page(`/d/${d}`)).includes('Add steps'))
  assert.ok(!(await P.rev.page(`/d/${d}`)).includes('id="steps"'), 'nothing extra without steps')
  await P.team.post('/t', { deliverable_id: d, title: '- Pick photos\r\n\r\n2. Write TASKWORDS\n3 sizes for stories' })
  assert.deepEqual(steps().map((s) => s.title), ['Pick photos', 'Write TASKWORDS', '3 sizes for stories'])
  const [photos, words, sizes] = steps()
  assert.equal((await P.team.req(`/t/${words.id}`)).headers.get('location'), `/d/${d}#steps`)

  // Given to someone, the task turns up for them. A late step makes its task late.
  assert.ok(!(await P.owner.page('/')).includes('Your step'))
  await P.team.post(`/t/${words.id}`, { title: 'Write TASKWORDS', assignee_id: 'owner', due_on: '2026-01-05' })
  const mine = await P.owner.page('/')
  assert.ok(mine.includes('STEPHOME') && mine.includes('Your step: '))
  assert.ok((await P.team.page('/?view=overdue')).includes('STEPHOME'))
  await P.owner.post(`/t/${words.id}/done`, { back: '/' })
  assert.ok(!(await P.owner.page('/')).includes('Your step'))
  assert.ok(!(await P.team.page('/?view=overdue')).includes('STEPHOME'))

  // One that grew becomes a task in the same project, once, and stays with whoever had it
  for (const who of ['rev', 'free2', 'a']) assert.equal((await P[who].post(`/t/${sizes.id}/split`)).status, 404, who)
  const r = await P.team.post(`/t/${sizes.id}/split`)
  assert.equal((await P.team.post(`/t/${sizes.id}/split`)).status, 404)
  assert.deepEqual(sql(`SELECT title, project_id, assignee_id FROM deliverables WHERE id='${r.path.split('/')[2]}'`), [{ title: '3 sizes for stories', project_id: project, assignee_id: 'team' }])
  await P.team.post(`/t/${photos.id}/delete`)
  assert.deepEqual(steps().map((s) => s.title), ['Write TASKWORDS'])
  for (const x of [d, r.path.split('/')[2]]) await P.team.post(`/d/${x}/cancel`, { reason: 'Stopped' })
})

test('tasks: who can see and do what', async () => {
  const id = (title) => sql(`SELECT id, deliverable_id AS d FROM tasks WHERE title='${title}'`)[0]
  const copy = id('TASKCOPY'), other = id('TASKOPEN'), studio = id('STUDIOTASK')
  const d = copy.d

  // Clients never see tasks
  assert.ok(!/TASK/.test(await P.a.page(`/d/${d}`)) && !/TASK/.test(await P.a.page('/')))
  for (const p of [`/t/${copy.id}`, '/t/new', '/d/new']) assert.equal(await P.a.status(p), 404, p)
  assert.equal((await P.a.post(`/t/${copy.id}/done`)).status, 404)
  assert.equal((await P.a.post('/t', { title: 'x' })).status, 404)

  // A freelancer with one task: opens the work and adds working files, nothing more
  const page = await P.free2.page(`/d/${d}`)
  assert.ok(page.includes('TASKCOPY') && !page.includes('TASKOPEN'))
  assert.ok((await P.free2.page('/')).includes('TASKCOPY'))
  assert.equal(await P.free2.status(`/t/${other.id}`), 404)
  assert.equal(await P.free2.status(`/t/${studio.id}`), 404)
  const w = await P.free2.upload(d, 'working', 'copy.txt', Buffer.from('words'))
  assert.equal(w.status, 200)
  assert.equal((await P.free2.upload(d, 'review', 'a.png', PNG)).status, 404)
  assert.equal((await P.free2.upload(d, 'final', 'a.png', PNG)).status, 404)
  assert.equal((await P.free2.post(`/d/${d}/submit`, { caption: 'x', action: 'submit' })).status, 404)
  for (const act of ['', '/take', '/delete']) assert.equal((await P.free2.post(`/t/${copy.id}${act}`, { title: 'x' })).status, 404, act)
  assert.equal((await P.free2.post(`/t/${other.id}/done`)).status, 404)
  assert.equal((await P.free2.post(`/t/${copy.id}/done`, { back: '/' })).status, 302)
  assert.equal(sql(`SELECT done_by FROM tasks WHERE id='${copy.id}'`)[0].done_by, 'free2')
  assert.equal(await P.free.status(`/d/${d}`), 404, 'no task, no access')

  // The reviewer reads tasks on client work, but not studio tasks, and changes nothing
  assert.ok((await P.rev.page(`/d/${d}`)).includes('TASKOPEN'))
  assert.equal(await P.rev.status(`/t/${studio.id}`), 404)
  assert.ok(!(await P.rev.page('/')).includes('STUDIOTASK'))
  for (const act of ['', '/take', '/done', '/delete']) assert.equal((await P.rev.post(`/t/${other.id}${act}`, { title: 'x' })).status, 404, act)
  assert.equal((await P.rev.post('/t', { title: 'x' })).status, 404)

  // Taking the task away takes the access away. Cancelling hides the tasks.
  await P.team.post(`/t/${copy.id}`, { title: 'TASKCOPY', assignee_id: 'team' })
  assert.equal(await P.free2.status(`/d/${d}`), 404)
  assert.equal(await P.free2.status(`/files/${w.id}`), 404)
  await P.team.post(`/d/${d}/cancel`, { reason: 'Stopped' })
  assert.ok(!(await P.team.page('/')).includes('TASKOPEN'))
  await P.team.post(`/t/${other.id}/delete`)
  assert.equal(id('TASKOPEN'), undefined)
})

test('tabs and board: my tasks, all tasks, filters, the same work as columns', async () => {
  const d = await make('BOARDCARD', { assignee_id: 'team' })
  const page = await P.team.page('/?tab=all&as=board')
  for (const s of ['BOARDCARD', 'To do', 'Internal review', 'Client review', 'Approved']) assert.ok(page.includes(s), s)
  assert.ok((await P.team.page('/')).includes('BOARDCARD'))
  assert.ok((await P.team.page('/?as=board')).includes('BOARDCARD'))
  assert.ok(!(await P.owner.page('/?as=board')).includes('BOARDCARD'), 'the board on My tasks holds only mine')
  assert.ok((await P.owner.page('/?tab=all')).includes('BOARDCARD'))
  assert.ok((await P.team.page('/?client=Reef+Cafe&as=board')).includes('BOARDCARD'))
  assert.ok(!(await P.team.page('/?who=owner')).includes('BOARDCARD'))
  assert.ok((await P.rev.page('/?as=board')).includes('BOARDCARD'))
  // Asking for everything never shows a freelancer or client more than their own
  for (const who of ['free', 'a', 'b']) {
    const own = await P[who].page('/?tab=all&as=board&who=team')
    assert.ok(!own.includes('class="columns"'), who)
    if (who !== 'a') assert.ok(!own.includes('BOARDCARD'), who)
  }
  await P.team.post(`/d/${d}/cancel`, { reason: 'Stopped' })
  assert.ok(!(await P.team.page('/?tab=all&as=board')).includes('BOARDCARD'))
})

test('new task form: client work or a studio task, with files', async () => {
  const form = await P.team.page('/d/new')
  for (const s of ['Description', 'Drop files here', 'Anyone can take it', 'Reef Cafe']) assert.ok(form.includes(s), s)
  assert.equal((await P.team.post('/d', { title: 'x' })).status, 404, 'it has to be for someone')
  assert.equal((await P.team.post('/d', { title: 'x', project_id: 'nope' })).status, 404)
  assert.ok((await P.team.post('/d', { title: ' ', project_id: 'studio' })).error)

  // As the page sends it when files are attached
  const send = async (f) => {
    const r = await P.team.req('/d', { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams(f) })
    return { status: r.status, ...(await r.json()) }
  }
  assert.equal((await send({ title: '', project_id: 'studio' })).status, 400)
  const work = await send({ title: 'WITHFILES', project_id: project, type: 'reel', brief: 'BRIEFTEXT', assignee_id: '', external_name: 'Left over' })
  assert.deepEqual(sql(`SELECT type, brief, assignee_id, external_name FROM deliverables WHERE id='${work.deliverable}'`)[0], { type: 'reel', brief: 'BRIEFTEXT', assignee_id: null, external_name: null })
  const ref = await P.team.upload(work.deliverable, 'working', 'reference.png', PNG)
  assert.ok((await P.team.page(work.url)).includes('reference.png'))
  assert.equal(await P.a.status(`/files/${ref.id}`), 404)
  assert.ok(!/reference\.png|BRIEFTEXT/.test(await P.a.page(work.url)))

  const job = await send({ title: 'STUDIOJOB', project_id: 'studio', brief: 'JOBTEXT', assignee_id: 'external', external_name: 'Ibrahim' })
  assert.deepEqual(sql(`SELECT deliverable_id, note, external_name FROM tasks WHERE id='${job.task}'`)[0], { deliverable_id: null, note: 'JOBTEXT', external_name: 'Ibrahim' })
  const f = await P.team.upload({ task: job.task }, 'final', 'receipt.png', PNG)
  assert.equal(f.status, 200)
  assert.equal(sql(`SELECT category FROM files WHERE id='${f.id}'`)[0].category, 'working')
  assert.ok((await P.owner.page(job.url)).includes('receipt.png'))
  assert.equal(await P.owner.status(`/files/${f.id}`), 200)
  for (const who of ['rev', 'free2', 'a', 'b']) {
    assert.equal(await P[who].status(`/files/${f.id}`), 404, who)
    assert.equal((await P[who].upload({ task: job.task }, 'working', 'x.png', PNG)).status, 404, who)
    assert.equal((await P[who].post(`/files/${f.id}/delete`)).status, 404, who)
    assert.equal((await P[who].post('/d', { title: 'x', project_id: 'studio' })).status, 404, who)
  }
  // The + button offers expenses to the owner only. Everyone else gets no hint of them.
  assert.ok((await P.owner.page('/')).includes('/finance/expenses/new'))
  for (const who of ['team', 'rev', 'free2', 'a']) assert.ok(!/expense/i.test(await P[who].page('/')), who)

  // Given to a freelancer, they can open its files and add their own, but not delete ours
  await P.team.post(`/t/${job.task}`, { title: 'STUDIOJOB', assignee_id: 'free2' })
  assert.equal(await P.free2.status(`/files/${f.id}`), 200)
  assert.equal((await P.free2.upload({ task: job.task }, 'working', 'done.png', PNG)).status, 200)
  assert.equal((await P.free2.post(`/files/${f.id}/delete`)).status, 404)
  await P.team.post(`/t/${job.task}/delete`)
  assert.equal(sql(`SELECT COUNT(*) AS n FROM files WHERE task_id='${job.task}'`)[0].n, 0)
  assert.equal(await P.team.status(`/files/${f.id}`), 404)
})

test('projects: complete when everything is delivered, open again when there is more', async () => {
  const p = (await P.team.post('/p', { client_id: 'ca', name: 'BRANDJOB', kind: 'project' })).path.split('/')[2]
  const status = (id = p) => sql(`SELECT status FROM projects WHERE id='${id}'`)[0].status
  const deliver = async (d) => {
    await P.team.post(`/d/${d}/submit`, { caption: 'x', action: 'submit' })
    const v = { version_id: current(d) }
    await P.team.post(`/d/${d}/exempt`, { ...v, note: 'EXEMPTREASON' })
    await P.team.upload(d, 'final', 'final.png', PNG)
    assert.equal((await P.team.post(`/d/${d}/deliver`, v)).done, 'delivered')
  }
  const one = await make('LOGOWORK', { project_id: p }), two = await make('CARDWORK', { project_id: p })
  await deliver(one)
  assert.equal(status(), 'active')
  assert.ok((await P.team.page('/p')).includes('1 of 2 tasks delivered'))
  assert.ok((await P.team.post(`/p/${p}/complete`)).error, 'not while work is open')
  await deliver(two)
  assert.equal(status(), 'completed')
  assert.ok(!(await P.team.page('/p')).includes('BRANDJOB') && (await P.team.page('/p?show=completed')).includes('BRANDJOB'))
  assert.ok(!(await P.team.page('/d/new')).includes('BRANDJOB') && (await P.team.page(`/d/new?project=${p}`)).includes('BRANDJOB'))

  // More work opens it, dropping that work completes it again, and so does a new version of something delivered
  const three = await make('EXTRAWORK', { project_id: p })
  assert.equal(status(), 'active')
  await P.team.post(`/d/${three}/cancel`, { reason: 'Not needed' })
  assert.equal(status(), 'completed')
  await P.team.post(`/d/${one}/new-version`, { version_id: current(one) })
  assert.equal(status(), 'active')

  // A retainer month waits for someone to say it is finished
  const r = (await P.team.post('/p', { client_id: 'ca', name: 'MONTHJOB', kind: 'retainer' })).path.split('/')[2]
  await deliver(await make('MONTHWORK', { project_id: r }))
  assert.equal(status(r), 'active')
  assert.ok((await P.team.page(`/p/${r}`)).includes('Is this month finished?'))
  await P.team.post(`/p/${r}/complete`)
  assert.equal(status(r), 'completed')

  assert.equal(await P.rev.status('/p'), 200)
  for (const who of ['free2', 'a', 'b']) for (const at of ['/p', `/p/${p}`, '/p/new']) assert.equal(await P[who].status(at), 404, `${who} ${at}`)
  for (const who of ['rev', 'free2', 'a']) for (const at of ['/p', `/p/${p}`, `/p/${p}/complete`]) assert.equal((await P[who].post(at, { client_id: 'ca', name: 'x' })).status, 404, `${who} ${at}`)
})

test('project templates: pick a kind and its tasks are there, and templates are easy to change', async () => {
  const form = await P.team.page('/p/new?client=ca')
  for (const s of ['Website', 'Framer setup', 'Social media month', 'Start empty']) assert.ok(form.includes(s), s)
  const start = async (pairs) => {
    const r = await P.team.req('/p', { method: 'POST', body: new URLSearchParams([['client_id', 'ca'], ...pairs]) })
    return r.headers.get('location')
  }
  const made = (at) => sql(`SELECT d.title, d.type, d.stage, d.assignee_id FROM deliverables d WHERE d.project_id='${at.split('/')[2]}' ORDER BY d.rowid`)
  // Only the ticked tasks of the picked template, in order, for the person chosen
  const site = await start([['name', 'SITEJOB'], ['template', 'pt_website'], ['tasks_pt_website', 'web|Framer setup'], ['tasks_pt_website', 'reel|Video | teaser'], ['tasks_pt_website', 'nonsense|Images'], ['tasks_pt_branding', 'branding|Logo'], ['assignee_id', 'team']])
  assert.deepEqual(made(site), [['Framer setup', 'web'], ['Video | teaser', 'reel'], ['Images', 'other']].map(([title, type]) => ({ title, type, stage: 'todo', assignee_id: 'team' })))
  const page = await P.team.page(site)
  assert.ok(page.includes('0 of 3 tasks delivered') && page.indexOf('Framer setup') < page.indexOf('Images'))
  const month = await start([['name', 'SOCIALJOB'], ['template', 'pt_social'], ['tasks_pt_social', 'reel|Reel']])
  assert.equal(sql(`SELECT kind FROM projects WHERE id='${month.split('/')[2]}'`)[0].kind, 'retainer')
  assert.deepEqual(made(await start([['name', 'EMPTYJOB'], ['template', ''], ['tasks_pt_website', 'web|Framer setup']])), [])
  assert.match(await start([['name', 'x'], ['template', 'gone']]), /error=/)

  // Editing: empty lines go, and projects already started stay as they are
  const save = (id, pairs) => P.team.req(`/p/templates/${id}`, { method: 'POST', body: new URLSearchParams(pairs) }).then((r) => r.headers.get('location'))
  const at = await save('new', [['name', 'Packaging'], ['kind', 'project'], ['title', 'Box'], ['type', 'print'], ['title', ''], ['type', 'static'], ['title', 'Label'], ['type', 'print']])
  const id = at.match(/templates\/([^?]+)/)[1]
  const tasks = () => JSON.parse(sql(`SELECT tasks FROM project_templates WHERE id='${id}'`)[0].tasks).map((t) => t.title)
  assert.deepEqual(tasks(), ['Box', 'Label'])
  await save(id, [['name', 'Packaging'], ['title', 'Box'], ['type', 'print']])
  assert.deepEqual(tasks(), ['Box'])
  assert.match(await save(id, [['name', 'Packaging'], ['title', ' '], ['type', 'print']]), /error=/)
  await save('pt_website', [['name', 'Website'], ['title', 'Changed'], ['type', 'web']])
  assert.equal(made(site).length, 3)
  await P.team.post(`/p/templates/${id}/delete`)
  assert.equal(await P.team.status(`/p/templates/${id}`), 404)
  for (const who of ['rev', 'free2', 'a']) {
    for (const p of ['/p/templates', '/p/templates/new', '/p/templates/pt_website']) assert.equal(await P[who].status(p), 404, `${who} ${p}`)
    assert.equal((await P[who].post('/p/templates/pt_website', { name: 'x', title: 'x' })).status, 404)
    assert.equal((await P[who].post('/p/templates/pt_website/delete')).status, 404)
  }
})

test('tasks can stand alone, or move into a project of the same client', async () => {
  const d = await make('ONEOFF', { project_id: 'client:ca' }), e = await make('ONEOFF2', { project_id: 'client:ca' })
  assert.equal((await P.team.post('/d', { title: 'x', project_id: 'client:nope' })).status, 404)
  const holders = sql("SELECT id, client_id FROM projects WHERE single = 1")
  assert.equal(holders.length, 1, 'one holder per client')
  assert.ok(!(await P.team.page('/p')).includes('Individual tasks'))
  assert.ok((await P.team.page('/clients/ca')).includes('Individual tasks'))
  assert.ok((await P.team.page(`/p/${holders[0].id}`)).includes('ONEOFF'))
  assert.ok((await P.a.page('/')).includes('ONEOFF') && !(await P.a.page('/')).includes('Individual tasks'))
  assert.equal(await P.b.status(`/d/${d}`), 404)

  const p = sql("SELECT id FROM projects WHERE name='BRANDJOB'")[0].id
  const other = (await P.team.post('/p', { client_id: 'cb', name: 'RIVALJOB' })).path.split('/')[2]
  const at = () => sql(`SELECT project_id FROM deliverables WHERE id='${d}'`)[0].project_id
  const form = { title: 'ONEOFF', type: 'static' }
  assert.equal((await P.team.post(`/d/${d}/details`, { ...form, project_id: other })).status, 404, 'never to another client')
  assert.equal((await P.team.post(`/d/${d}/details`, { ...form, project_id: p })).done, 'saved')
  assert.equal(at(), p)
  await P.team.post(`/d/${d}/details`, form)
  assert.equal(at(), p, 'saving other details leaves it where it is')

  // Held files stay held: the task can't be moved out from under the hold
  sql(`UPDATE projects SET release_hold = 1 WHERE id='${p}'`)
  assert.ok((await P.team.post(`/d/${d}/details`, { ...form, project_id: 'client:ca' })).error)
  assert.equal(at(), p)
  sql(`UPDATE projects SET release_hold = 0 WHERE id='${p}'`)
  await P.team.post(`/d/${d}/details`, { ...form, project_id: 'client:ca' })
  assert.equal(at(), holders[0].id)
  for (const x of [d, e]) await P.team.post(`/d/${x}/cancel`, { reason: 'Stopped' })
})

test('cancelled work and removed people lose access', async () => {
  const d = await make('Dropped', { assignee_id: 'free' })
  assert.equal(await P.a.status(`/d/${d}`), 200)
  await P.team.post(`/d/${d}/cancel`, { reason: 'Client changed plans' })
  assert.equal(await P.a.status(`/d/${d}`), 404)
  assert.equal(await P.free.status(`/d/${d}`), 404)
  await P.owner.post('/team/free/off')
  assert.equal((await P.free.req('/')).status, 302)
  await P.owner.post('/team/owner/off')
  assert.equal(await P.owner.status('/'), 200, 'the owner cannot be locked out')
})

test('forms from other sites are refused, and pages carry safe headers', async () => {
  const r = await P.team.req('/logout', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' })
  assert.equal(r.status, 403)
  const home = await P.team.req('/')
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal(home.headers.get('cache-control'), 'no-store')
  const next = await new Person().post('/login', { email: 'nobody@example.com', next: '//evil.example' })
  assert.equal(next.q.get('next'), '/')
})

test('emails go to the right people and never carry internal text to clients', () => {
  const mails = log.split('[email:log] ').slice(1)
  const client = mails.filter((m) => /^to=(a|a2|b)@example\.com/.test(m))
  assert.ok(client.some((m) => m.includes('Ready for your review: Sunset menu')))
  assert.ok(client.some((m) => m.includes('Delivered: Sunset menu')))
  assert.ok(mails.some((m) => m.startsWith('to=team@example.com') && m.includes('Changes requested: Sunset menu')))
  assert.ok(mails.some((m) => m.startsWith('to=free2@example.com') && m.includes('New task: TASKCOPY')))
  assert.ok(!client.some((m) => /INTERNALNOTE|QUIETPIN|HUSH|EVIDENCETEXT|EXEMPTREASON|internal review|TASK/.test(m)))
  assert.ok(!mails.some((m) => m.startsWith('to=b@')), 'the other client hears nothing')
})
