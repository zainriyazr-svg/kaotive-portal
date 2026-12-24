import type { AppEnv, Deliverable, Stage, Task, User } from '../types'
import { canTickTask, isStudio } from '../access'
import { getTask, listDeliverables } from '../data'
import { Avatar, Layout, Title } from '../layout'
import { Icon, type IconName } from '../icons'
import { Due, HoldChip, Person, StagePill, TypeTile, type Tone } from '../ui'
import { addDays, fmtDay, now, today, TYPES } from '../util'
import { openTasks, TakeButton, TickButton } from './tasks'

/** A deliverable or a task, in the one shape the dashboard needs. */
type Item = {
  href: string
  title: string
  sub: string
  who: string | null          // name to show
  key: string | null          // u_... for a login, x:Name for someone without one
  due_on: string | null
  stage: Stage
  hold: Deliverable['hold']
  d?: Deliverable
  t?: Task
}

const join = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(' · ')
const keyOf = (x: { assignee_id: string | null; external_name: string | null }) => x.assignee_id ?? (x.external_name ? `x:${x.external_name}` : null)

const fromDeliverable = (d: Deliverable): Item => ({
  href: `/d/${d.id}`, title: d.title, who: d.assignee_name ?? d.external_name, key: keyOf(d), due_on: d.due_on, stage: d.stage, hold: d.hold, d,
  sub: join(TYPES[d.type] ?? 'Other', d.client_name, d.tasks_total > 0 && `${d.tasks_done} of ${d.tasks_total} tasks done`),
})
const fromTask = (t: Task): Item => ({
  href: `/t/${t.id}`, title: t.title, who: t.assignee_name ?? t.external_name, key: keyOf(t), due_on: t.due_on, stage: 'todo', hold: t.hold, t,
  sub: t.deliverable_id ? join('Task', t.deliverable_title, t.client_name) : 'Studio task',
})

// ---------- What counts as what ----------
const open = (i: Item) => i.stage !== 'approved' && i.stage !== 'delivered'
/** Still being made, so the ball is with whoever has it. */
const making = (i: Item) => i.stage === 'todo' || i.stage === 'in_progress'
const late = (i: Item) => open(i) && !!i.due_on && i.due_on < today()
const dueToday = (i: Item) => open(i) && i.due_on === today()
const dueSoon = (i: Item) => open(i) && !!i.due_on && i.due_on > today() && i.due_on <= addDays(today(), 7)

type View = { id: string; label: string; match: (i: Item, u: User) => boolean; tile?: { tone: Tone; icon: IconName } }
const VIEWS: View[] = [
  // The four that decide what happens today get a big tile. It only lights up when there is something in it.
  { id: 'overdue', label: 'Overdue', tile: { tone: 'red', icon: 'late' }, match: late },
  { id: 'today', label: 'Due today', tile: { tone: 'blue', icon: 'calendar' }, match: dueToday },
  { id: 'review', label: 'Internal review', tile: { tone: 'violet', icon: 'check_work' }, match: (i) => i.stage === 'internal_review' },
  { id: 'client', label: 'Waiting on client', tile: { tone: 'yellow', icon: 'send' }, match: (i) => i.stage === 'client_review' },
  { id: 'week', label: 'Next 7 days', match: dueSoon },
  { id: 'unassigned', label: 'Unassigned', match: (i) => open(i) && !i.key },
  { id: 'held', label: 'Blocked or on hold', match: (i) => open(i) && !!i.hold },
  { id: 'approved', label: 'Ready to deliver', match: (i) => i.stage === 'approved' },
  { id: 'mine', label: 'Mine', match: (i, u) => i.key === u.id },
  { id: 'all', label: 'All open work', match: () => true },
]

const byDue = (a: Item, b: Item) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999')

// ---------- Rows ----------
type RowOptions = { user: User; back: string; hideWho?: boolean; take?: boolean }

const Row = (props: RowOptions & { i: Item }) => {
  const { i, user, back } = props
  const take = isStudio(user) && !i.key && open(i) && <TakeButton href={i.href} title={i.title} back={back} />
  return (
    <li>
      <div class="wk">
        <div class="lead">{i.d ? <TypeTile type={i.d.type} /> : canTickTask(user, i.t!) ? <TickButton t={i.t!} back={back} /> : <span class="tick still"><Icon name="check" size={16} /></span>}</div>
        <div class="main"><a class="title" href={i.href}>{i.title}</a><div class="small muted">{i.sub}</div></div>
        <div class="meta">
          {!props.hideWho && !props.take && <span class="owner small soft"><Person name={i.who} /></span>}
          <span class="when"><Due d={{ due_on: i.due_on, stage: i.stage, cancelled_at: null }} /></span>
        </div>
        <div class="end">{take && (props.take || i.t) ? take : i.d ? <StagePill d={i.d} /> : i.hold && <HoldChip hold={i.hold} />}</div>
      </div>
    </li>
  )
}
const Rows = (props: RowOptions & { items: Item[] }) => <ul class="list">{props.items.map((i) => <Row {...props} i={i} />)}</ul>

/** One person's work, split by when it has to happen. */
const Mine = (props: RowOptions & { items: Item[] }) => {
  const live = props.items.filter((i) => !i.hold)
  const mine = live.filter(making)
  const groups: [string, Item[]][] = [
    ['Overdue', mine.filter(late)],
    ['Today', mine.filter(dueToday)],
    ['Next 7 days', mine.filter(dueSoon)],
    ['Later', mine.filter((i) => !late(i) && !dueToday(i) && !dueSoon(i))],
    ['Submitted', live.filter((i) => !making(i))],
    ['Blocked or on hold', props.items.filter((i) => i.hold)],
  ]
  return (
    <div class="groups">
      {groups.filter(([, items]) => items.length > 0).map(([label, items]) => (
        <div>
          <h3 class={`group-h ${label === 'Overdue' ? 'late' : ''}`}>{label}<span class="tally">{items.length}</span></h3>
          <Rows {...props} items={items} />
        </div>
      ))}
    </div>
  )
}

const Section = (props: { title: string; items: Item[] } & RowOptions) =>
  props.items.length === 0 ? null : (
    <section>
      <div class="section-head"><h2>{props.title}<span class="tally">{props.items.length}</span></h2></div>
      <Rows {...props} />
    </section>
  )

// ---------- Side cards ----------
const WhoHasWhat = (props: { items: Item[]; people: { id: string; name: string }[]; user: User }) => {
  const names = new Map(props.people.map((p) => [p.id, p.name]))
  // Freelancers, and anyone who still holds work after losing access, appear only while they have some.
  for (const i of props.items) if (i.key && !names.has(i.key)) names.set(i.key, i.who ?? 'Someone')
  const rows = [...names].map(([key, name]) => {
    const all = props.items.filter((i) => i.key === key && making(i))
    return { key, name, all, late: all.filter(late).length, next: all.filter((i) => !i.hold).sort(byDue)[0] }
  }).filter((r) => r.all.length > 0 || props.people.some((p) => p.id === r.key))
  return (
    <section class="card">
      <h2>Who has what</h2>
      <ul class="list plain">
        {rows.map((r) => (
          <li>
            <div class="person has-av">
              <Avatar name={r.name} />
              <div>
                <a class="title" href={`/?who=${encodeURIComponent(r.key)}`}>{r.name}{r.key === props.user.id ? ' (you)' : ''}</a>
                <p class="small muted">{r.next ? `Next: ${r.next.title}${r.next.due_on ? `, ${fmtDay(r.next.due_on)}` : ''}` : r.all.length ? 'Everything is on hold' : 'Nothing assigned'}</p>
              </div>
              <div class="load small nums"><span class="soft">{r.all.length} open</span>{r.late > 0 && <span class="late">{r.late} overdue</span>}</div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

const ago = (ts: number) => {
  const days = Math.floor((now() - ts) / 86400)
  return days < 1 ? 'Sent today' : days === 1 ? 'Sent yesterday' : `Sent ${days} days ago`
}
const WaitingOnClients = (props: { items: Item[] }) => props.items.length === 0 ? null : (
  <section class="card">
    <h2>Waiting on clients<span class="tally">{props.items.length}</span></h2>
    <ul class="list plain">
      {[...props.items].sort((a, b) => (a.d!.sent_at ?? 0) - (b.d!.sent_at ?? 0)).map((i) => (
        <li><div class="person"><a class="title" href={i.href}>{i.title}</a><p class="small muted">{join(i.d!.client_name, i.d!.sent_at !== null && ago(i.d!.sent_at))}</p></div></li>
      ))}
    </ul>
  </section>
)

// ---------- Page ----------
const SAVED: Record<string, string> = { task: 'Task saved.', removed: 'Task deleted.' }

export async function studioHome(env: AppEnv['Bindings'], user: User, q: Record<string, string | undefined>) {
  const studio = isStudio(user)
  const freelancer = user.role === 'freelancer'
  const [ds, ts, people, ticked] = await Promise.all([
    listDeliverables(env, `d.cancelled_at IS NULL AND d.stage != 'delivered' ${freelancer ? 'AND d.assignee_id = ?' : ''}`, freelancer ? [user.id] : []),
    openTasks(env, user),
    env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND role IN ('owner','team') ORDER BY name").all<{ id: string; name: string }>().then((r) => r.results),
    q.ticked ? getTask(env, q.ticked) : null,
  ])
  const all = [...ds.map(fromDeliverable), ...ts.map(fromTask)].sort(byDue)
  const whoName = !freelancer && q.who ? all.find((i) => i.key === q.who)?.who ?? people.find((p) => p.id === q.who)?.name : undefined
  // Reviewers have no work of their own, so they start on the full list.
  const everything = VIEWS.find((v) => v.id === 'all')
  const view = whoName ? undefined : VIEWS.find((v) => v.id === q.view) ?? (user.role === 'reviewer' ? everything : undefined)
  const back = whoName ? `/?who=${encodeURIComponent(q.who!)}` : view ? `/?view=${view.id}` : '/'
  const row = { user, back }
  const mine = all.filter((i) => i.key === user.id)

  const Flat = (p: { title: string; items: Item[] }) => (
    <>
      <div class="section-head">
        <h2>{p.title}<span class="tally">{p.items.length}</span></h2>
      </div>
      {p.items.length ? <Rows {...row} items={p.items} hideWho={!!whoName} /> : <div class="empty"><p>Nothing here right now.</p></div>}
    </>
  )

  return (
    <Layout title="Work" user={user} at="/">
      <main id="main">
        <div class="head">
          <p class="eyebrow">{new Date(`${today()}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p>
          <div class="head-row">
            <Title>{freelancer ? 'Your work' : 'Work'}</Title>
            {!freelancer && <a class="btn ghost" href="/board"><Icon name="board" />See the board</a>}
          </div>
        </div>
        {(q.error || SAVED[q.done ?? ''] || ticked?.done_at) && (
          <div class="stack" style="margin-bottom:28px">
            {q.error && <div class="error" role="alert">{q.error}</div>}
            {SAVED[q.done ?? ''] && <div class="notice" role="status">{SAVED[q.done!]}</div>}
            {ticked?.done_at && canTickTask(user, ticked) && (
              <div class="notice undo" role="status">
                <span>Done: {ticked.title}</span>
                <form method="post" action={`/t/${ticked.id}/reopen`}><input type="hidden" name="back" value={back} /><button class="btn ghost small" type="submit"><Icon name="undo" size={16} />Undo</button></form>
              </div>
            )}
          </div>
        )}

        {!freelancer && (
          <>
            <nav class="stats" aria-label="Work that needs attention">
              {VIEWS.filter((v) => v.tile).map((v) => {
                const count = all.filter((i) => v.match(i, user)).length
                return (
                  <a class={`stat t-${v.tile!.tone} ${count ? 'on' : ''}`} href={`/?view=${v.id}`} aria-current={view?.id === v.id ? 'true' : undefined}>
                    <Icon name={v.tile!.icon} size={22} /><b>{count}</b><span>{v.label}</span><Icon name="go" size={20} />
                  </a>
                )
              })}
            </nav>
            <nav class="versions quick" aria-label="More lists">
              <a href="/" aria-current={!whoName && (studio ? !view : view === everything) ? 'true' : undefined}>{studio ? 'Dashboard' : 'All open work'}</a>
              {VIEWS.filter((v) => !v.tile && (studio || (v.id !== 'mine' && v.id !== 'all'))).map((v) => (
                <a href={`/?view=${v.id}`} aria-current={view?.id === v.id ? 'true' : undefined}>{v.label}<span class="tally">{all.filter((i) => v.match(i, user)).length}</span></a>
              ))}
            </nav>
          </>
        )}

        {freelancer ? (
          mine.length ? <Mine {...row} items={mine} hideWho /> : <div class="empty"><p>Nothing assigned to you right now.</p></div>
        ) : whoName ? (
          <Flat title={whoName} items={all.filter((i) => i.key === q.who)} />
        ) : view ? (
          <Flat title={view.label} items={all.filter((i) => view.match(i, user))} />
        ) : all.length === 0 ? (
          <div class="empty">
            <p>No work yet. Add a client, then a project, then the first deliverable.</p>
            <a class="btn ghost" href="/clients">Go to clients</a>
          </div>
        ) : (
          <div class="split">
            <div class="stack wide">
              <section>
                <div class="section-head"><h2>Yours</h2></div>
                {mine.some(making) ? <Mine {...row} items={mine.filter(making)} hideWho /> : <div class="empty"><p>You're clear. Pick something up below when you're ready.</p></div>}
              </section>
              <Section {...row} title="Check and send" items={all.filter((i) => i.stage === 'internal_review' || i.stage === 'approved')} />
              <Section {...row} title="Nobody has these yet" take items={all.filter((i) => making(i) && !i.key)} />
            </div>
            <aside class="stack">
              <WhoHasWhat items={all} people={people} user={user} />
              <WaitingOnClients items={all.filter((i) => i.stage === 'client_review')} />
            </aside>
          </div>
        )}
      </main>
    </Layout>
  )
}
