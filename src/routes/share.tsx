import { Hono, type Context } from 'hono'
import type { AppEnv, Deliverable } from '../types'
import { sha256 } from '../crypto'
import { addComment, clientBundle, getDeliverable, loadBundle, roundOf, type Bundle } from '../data'
import { Layout, Title } from '../layout'
import { notify } from '../notify'
import { serveFile } from '../storage'
import { now } from '../util'
import { ReviewView } from './client'
import { decide } from './deliverable'

// Secure links for clients without a login. Each one opens a single deliverable, for one named person.
export const share = new Hono<AppEnv>()

type Link = { deliverable_id: string; version_id: string; kind: 'review' | 'download'; recipient: string }

async function load(c: Context<AppEnv>): Promise<{ link: Link; d: Deliverable; b: Bundle; round?: number; replaced: boolean } | null> {
  const link = await c.env.DB.prepare('SELECT * FROM share_links WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?')
    .bind(await sha256(c.req.param('token')!), now()).first<Link>()
  if (!link) return null
  const d = await getDeliverable(c.env, link.deliverable_id)
  if (!d || d.cancelled_at) return null
  const all = clientBundle(await loadBundle(c.env, d.id))
  // A review link only ever shows its own version. A download link only shows released files.
  const b: Bundle = link.kind === 'review'
    ? {
        versions: all.versions.filter((v) => v.id === link.version_id),
        files: all.files.filter((f) => f.version_id === link.version_id).map((f) => ({ ...f, released_at: null })),
        comments: all.comments.filter((m) => m.version_id === link.version_id),
        decisions: all.decisions.filter((x) => x.version_id === link.version_id),
      }
    : { versions: [], files: all.files.filter((f) => f.released_at), comments: [], decisions: [] }
  const review = link.kind === 'review'
  return { link, d, b, round: review ? roundOf(all.versions, link.version_id) : undefined, replaced: review && d.current_version_id !== link.version_id }
}

const Gone = () => (
  <Layout title="Link expired" brand="portal">
    <main id="main" class="auth"><div class="head"><Title>This link has ended</Title><p class="lead">It may have expired or been replaced. Message us on WhatsApp and we'll send you a new one.</p></div></main>
  </Layout>
)

share.get('/:token', async (c) => {
  const x = await load(c)
  if (!x) return c.html(<Gone />, 404)
  const path = `/r/${c.req.param('token')}`
  return c.html(
    <Layout title={x.d.title} brand="portal">
      <ReviewView d={x.d} b={x.b} at={undefined} path={path} href={(f) => `${path}/files/${f.id}`} canDecide={x.link.kind === 'review'} canComment={x.link.kind === 'review' && !x.replaced} linkRound={x.round} replaced={x.replaced}
        notice={{ error: c.req.query('error'), done: c.req.query('done') }} />
    </Layout>,
  )
})

share.post('/:token/decide', async (c) => {
  const x = await load(c)
  if (!x || x.link.kind !== 'review') return c.html(<Gone />, 404)
  const res = await decide(c, x.d, { name: x.link.recipient, userId: null, source: 'link' }, await c.req.parseBody(), x.link.version_id)
  return c.redirect(`/r/${c.req.param('token')}?${new URLSearchParams(res as Record<string, string>)}`)
})

share.post('/:token/comments', async (c) => {
  const x = await load(c)
  if (!x || x.link.kind !== 'review' || x.replaced) return c.html(<Gone />, 404)
  const { d, link } = x
  const res = await addComment(c.env, d, link.version_id, 'client', { id: null, name: link.recipient }, await c.req.parseBody())
  if (!('error' in res) && !res.quiet) {
    notify(c, d, ['studio', 'assignee'], {
      subject: `New comment: ${d.title}`, line: `${link.recipient} commented on "${d.title}"${res.at}. Open it to see everything they marked.`, quote: res.body, button: 'Read and reply',
    })
  }
  return c.redirect(`/r/${c.req.param('token')}?${new URLSearchParams('error' in res ? res : { done: 'comment' })}`)
})

share.get('/:token/files/:id', async (c) => {
  const x = await load(c)
  const f = x?.b.files.find((y) => y.id === c.req.param('id'))
  if (!f) return c.notFound()
  return serveFile(c.env, f, { range: c.req.header('range'), download: !!f.released_at && c.req.query('download') === '1' })
})
