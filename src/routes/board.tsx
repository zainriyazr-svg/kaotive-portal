import { Hono } from 'hono'
import type { AppEnv, Deliverable, Stage } from '../types'
import { requireInternal } from '../auth'
import { isStudio } from '../access'
import { listDeliverables } from '../data'
import { Icon } from '../icons'
import { Layout, Title } from '../layout'
import { Due, HoldChip, Person, STAGE_LOOK } from '../ui'
import { STAGES, TYPES } from '../util'

/** Every open deliverable, one column per stage. Moving a card means doing the step, so cards open the work instead of dragging. */
export const board = new Hono<AppEnv>()
board.use('*', requireInternal)

const Card = (props: { d: Deliverable }) => {
  const { d } = props
  return (
    <li class="bcard">
      {d.hold && <div><HoldChip hold={d.hold} /></div>}
      <div>
        <a class="title" href={`/d/${d.id}`}>{d.title}</a>
        <p class="small muted">{TYPES[d.type] ?? 'Other'} · {d.client_name}</p>
      </div>
      {d.tasks_total > 0 && (
        <div class="tasks small muted nums">
          <span class="bar" aria-hidden="true"><i style={`width:${Math.round((d.tasks_done / d.tasks_total) * 100)}%`}></i></span>
          {d.tasks_done} of {d.tasks_total} tasks
        </div>
      )}
      <div class="foot"><Due d={d} /><Person name={d.assignee_name ?? d.external_name} compact /></div>
    </li>
  )
}

const HINT: Partial<Record<Stage, string>> = {
  todo: 'Nothing waiting to start',
  in_progress: 'Nobody is making anything',
  internal_review: 'Nothing to check',
  client_review: 'Nothing with clients',
  approved: 'Nothing to deliver',
}

board.get('/', async (c) => {
  const user = c.get('user')!
  if (user.role === 'freelancer') return c.notFound()
  const studio = isStudio(user)
  const all = await listDeliverables(c.env, "d.cancelled_at IS NULL AND d.stage != 'delivered'")
  const clients = [...new Map(all.map((d) => [d.client_id, d.client_name]))].sort((a, b) => a[1].localeCompare(b[1]))
  const mine = studio && c.req.query('show') === 'mine'
  const client = clients.find(([id]) => id === c.req.query('client'))?.[0]
  const shown = all.filter((d) => (!mine || d.assignee_id === user.id) && (!client || d.client_id === client))
  return c.html(
    <Layout title="Board" user={user} at="/board">
      <main id="main" class="wide">
        <div class="head"><Title>Board</Title></div>
        <nav class="versions quick" aria-label="Filter">
          <a href="/board" aria-current={!mine && !client ? 'true' : undefined}>Everything</a>
          {studio && <a href="/board?show=mine" aria-current={mine ? 'true' : undefined}>Mine</a>}
          {clients.length > 1 && clients.map(([id, name]) => <a href={`/board?client=${id}`} aria-current={client === id ? 'true' : undefined}>{name}</a>)}
        </nav>
        <div class="columns" tabindex={0} role="region" aria-label="Work by stage">
          {STAGES.filter((s) => s.id !== 'delivered').map((s) => {
            const cards = shown.filter((d) => d.stage === s.id)
            return (
              <section class={`col t-${STAGE_LOOK[s.id].tone}`} aria-labelledby={`col-${s.id}`}>
                <h2 id={`col-${s.id}`}><Icon name={STAGE_LOOK[s.id].icon} size={20} />{s.label}<span class="tally">{cards.length}</span></h2>
                {cards.length > 0 ? <ul>{cards.map((d) => <Card d={d} />)}</ul> : <p class="col-empty small muted">{HINT[s.id]}</p>}
                {s.id === 'todo' && studio && <a class="add" href="/d/new"><Icon name="plus" />Add</a>}
              </section>
            )
          })}
        </div>
      </main>
    </Layout>,
  )
})
