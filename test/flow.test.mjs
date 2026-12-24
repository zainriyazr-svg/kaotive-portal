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
  async upload(deliverable, category, name, bytes) {
    const start = await this.req('/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliverable, category, name, size: bytes.length }) })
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
  assert.ok(!client.some((m) => /INTERNALNOTE|HUSH|EVIDENCETEXT|EXEMPTREASON|internal review/.test(m)))
  assert.ok(!mails.some((m) => m.startsWith('to=b@')), 'the other client hears nothing')
})
