import type { Child } from 'hono/jsx'
import type { AppEnv, Deliverable, Stage, Task, User } from '../types'
import { canTickTask, isStudio } from '../access'
import { covers, getTask, listDeliverables } from '../data'
import { Avatar, Layout, Title } from '../layout'
import { Icon, type IconName } from '../icons'
import { Due, Edge, edgeTone, FinalsNote, HoldChip, isLate, Person, STAGE_LOOK, StagePill, StepCount, TypeTile, type Tone } from '../ui'
import { addDays, fmtDay, now, STAGES, today, TYPES } from '../util'
import { openTasks, TakeButton, TaskDue, TickButton } from './tasks'

/** A deliverable or a studio task, in the one shape these lists need. Steps stay inside their deliverable. */
type Item = {
  href: string
  title: string
  sub: string
  who: string | null          // name to show
  key: string | null          // u_... for a login, x:Name for someone without one
  client: string | null
  due_on: string | null
  stage: Stage
  hold: Deliverable['hold']
  settled?: boolean           // nothing left for the person looking at it
  cover?: string              // file id of the newest artwork
  d?: Deliverable
  t?: Task
  /** The open steps in it, soonest first. */
  steps?: Task[]
  /** One of them worth showing: given to the person looking, or due. */
  step?: Task
  /** The person looking only has a step in it. */
  helping?: boolean
}

const join = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(' · ')
const keyOf = (x: { assignee_id: string | null; external_name: string | null }) => x.assignee_id ?? (x.external_name ? `x:${x.external_name}` : null)

/** Freelancers aren't told which project their work belongs to. */
const fromDeliverable = (d: Deliverable, user: User, steps: Task[], cover?: string): Item => {
  const freelancer = user.role === 'freelancer'
  // Steps with no name on them belong to whoever has the task.
  const own = d.assignee_id === user.id ? undefined : steps.find((t) => t.assignee_id === user.id)
  return {
    steps, step: own ?? steps.find((t) => t.due_on && t.due_on <= today()), helping: !!own,
    settled: freelancer && d.stage === 'approved' && !own,
    href: `/d/${d.id}`, title: d.title, who: d.assignee_name ?? d.external_name, key: keyOf(d), client: d.client_name, due_on: d.due_on, stage: d.stage, hold: d.hold, cover, d,
    sub: join(d.client_name, freelancer ? TYPES[d.type] ?? 'Other' : d.project_name),
  }
}
const fromTask = (t: Task): Item => ({
  href: `/t/${t.id}`, title: t.title, who: t.assignee_name ?? t.external_name, key: keyOf(t), client: t.client_name, due_on: t.due_on, stage: 'todo', hold: t.hold, t,
  sub: 'Studio',
})

// ---------- What counts as what ----------
/** Open until the final files are sent. A freelancer's part ends at approval, because the studio sends the files. */
const open = (i: Item) => i.stage !== 'delivered' && !i.settled
/** Still being made, so the ball is with whoever has it. */
const making = (i: Item) => i.stage === 'todo' || i.stage === 'in_progress'
/** Approved, so the studio owes the client its final files. */
const owesFiles = (i: Item) => i.stage === 'approved' && !i.settled
const dated = (i: Item) => ({ due_on: i.due_on, stage: i.settled ? 'delivered' as const : i.stage, hold: i.hold, cancelled_at: null })
/** A step's own date counts too, so a late step shows its task as late. */
const stepDue = (i: Item, is: (due: string) => boolean) => open(i) && !!i.steps?.some((t) => t.due_on && is(t.due_on))
const late = (i: Item) => isLate(dated(i)) || stepDue(i, (due) => due < today())
const dueToday = (i: Item) => open(i) && (i.due_on === today() || stepDue(i, (due) => due === today()))
/** Has the task, or a step in it. */
const has = (i: Item, key: string) => i.key === key || !!i.steps?.some((t) => keyOf(t) === key)
const free = (i: Item) => making(i) && !i.key

type View = { id: string; label: string; match: (i: Item) => boolean; tile?: { tone: Tone; icon: IconName } }
const VIEWS: View[] = [
  { id: 'unassigned', label: 'Up for grabs', tile: { tone: 'grey', icon: 'take' }, match: free },
  // These four decide what happens today. Their tiles are in the colour, icon and words of the chip they count.
  { id: 'overdue', label: 'Overdue', tile: { tone: 'red', icon: 'late' }, match: late },
  { id: 'today', label: 'Due today', tile: { tone: 'orange', icon: 'calendar' }, match: dueToday },
  { id: 'review', label: 'Internal review', tile: STAGE_LOOK.internal_review, match: (i) => i.stage === 'internal_review' },
  { id: 'client', label: 'Client review', tile: STAGE_LOOK.client_review, match: (i) => i.stage === 'client_review' },
  { id: 'finals', label: 'Final files to send', match: owesFiles },
  { id: 'held', label: 'Blocked or on hold', match: (i) => open(i) && !!i.hold },
]

const byDue = (a: Item, b: Item) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999')
const COLUMNS = STAGES.filter((s) => s.id !== 'delivered')

// ---------- List ----------
type RowOptions = { user: User; back: string; hideWho?: boolean }

const Cover = (props: { i: Item }) => props.i.cover
  ? <span class="tile art"><img src={`/files/${props.i.cover}`} alt="" loading="lazy" /></span>
  : <TypeTile type={props.i.d!.type} />

/** Status by colour, so a long list can be scanned without reading the rows. */
const Mark = (props: { i: Item }) => <Edge tone={late(props.i) ? 'red' : edgeTone(dated(props.i))} />

/** Shown only when it matters: the step is yours, or it is due. */
const StepNote = (props: { i: Item; user: User; back: string }) => {
  const { i: { step, helping }, user, back } = props
  return !step ? null : (
    <div class="step-note small">
      {canTickTask(user, step) && <TickButton t={step} back={back} />}
      <span class="what"><span>{helping ? 'Your step: ' : 'Step: '}{step.title}</span>{step.due_on && <TaskDue t={step} />}</span>
    </div>
  )
}

const Row = (props: RowOptions & { i: Item }) => {
  const { i, user, back } = props
  const take = isStudio(user) && free(i)
  return (
    <li>
      <Mark i={i} />
      <div class={`wk ${props.hideWho ? 'mine' : ''}`}>
        <div class="lead">{i.d ? <Cover i={i} /> : canTickTask(user, i.t!) ? <TickButton t={i.t!} back={back} /> : <span class="tick still"><Icon name="check" size={16} /></span>}</div>
        <div class="main"><a class="title" href={i.href}>{i.title}</a><div class="small muted">{i.sub} {i.d && user.role !== 'freelancer' && <StepCount d={i.d} />}</div>{i.d && isStudio(user) && <FinalsNote d={i.d} />}
          <StepNote i={i} user={user} back={back} /></div>
        <div class="meta">
          {!props.hideWho && <span class="owner small soft"><Person name={i.who} /></span>}
          <span class="when"><Due d={dated(i)} /></span>
        </div>
        <div class="end">{take ? <TakeButton href={i.href} title={i.title} back={back} /> : <StagePill d={{ stage: i.stage, hold: i.hold, cancelled_at: null }} />}</div>
      </div>
    </li>
  )
}

const Group = (props: RowOptions & { title: string; tone?: Tone; icon: IconName; items: Item[]; hint?: string; max?: number; more?: string }) => props.items.length === 0 ? null : (
  <section>
    <h2 class={`stage-h t-${props.tone ?? 'grey'}`}><Icon name={props.icon} size={20} />{props.title}<span class="tally">{props.items.length}</span>{props.hint && <span class="hint small muted">{props.hint}</span>}</h2>
    <ul class="list">{props.items.slice(0, props.max).map((i) => <Row {...props} i={i} />)}</ul>
    {props.max && props.items.length > props.max && <a class="add see-all" href={props.more}>See all {props.items.length}</a>}
  </section>
)

/** One group per stage, in the order work moves. */
const Stages = (props: RowOptions & { items: Item[] }) => (
  <>{COLUMNS.map((s) => (
    <Group {...props} title={s.label} {...STAGE_LOOK[s.id]} items={props.items.filter((i) => i.stage === s.id)} />
  ))}</>
)

// ---------- Board: the same work, one column per stage ----------
const Card = (props: RowOptions & { i: Item }) => {
  const { i, user, back } = props
  return (
    <li class="bcard">
      <Mark i={i} />
      {i.cover && <span class="cover"><img src={`/files/${i.cover}`} alt="" loading="lazy" /></span>}
      {i.hold && <div><HoldChip hold={i.hold} /></div>}
      <div>
        <a class="title" href={i.href}>{i.title}</a>
        <p class="small muted">{i.sub}</p>
        {i.d && isStudio(user) && <FinalsNote d={i.d} />}
        <StepNote i={i} user={user} back={back} />
      </div>
      {i.d && i.d.tasks_total > 0 && (
        <div class="tasks small muted nums">
          <span class="bar" aria-hidden="true"><i style={`width:${Math.round((i.d.tasks_done / i.d.tasks_total) * 100)}%`}></i></span>
          {i.d.tasks_done} of {i.d.tasks_total} steps
        </div>
      )}
      <div class="foot">
        <Due d={dated(i)} />
        {isStudio(user) && free(i) ? <TakeButton href={i.href} title={i.title} back={back} /> : <Person name={i.who} compact />}
      </div>
    </li>
  )
}
const HINT: Partial<Record<Stage, string>> = {
  todo: 'Nothing waiting to start',
  in_progress: 'Nothing being made',
  internal_review: 'Nothing to check',
  client_review: 'Nothing with clients',
  approved: 'No final files to send',
}
/** Moving a card means doing its step (uploading, checking, approving), so cards open the work instead of dragging. */
const Board = (props: RowOptions & { items: Item[] }) => (
  <div class="columns" tabindex={0} role="region" aria-label="Tasks by stage">
    {COLUMNS.map((s) => {
      const cards = props.items.filter((i) => i.stage === s.id)
      return (
        <section class={`col t-${STAGE_LOOK[s.id].tone}`} aria-labelledby={`col-${s.id}`}>
          <h2 id={`col-${s.id}`}><Icon name={STAGE_LOOK[s.id].icon} size={18} />{s.label}<span class="tally">{cards.length}</span></h2>
          {cards.length > 0 ? <ul>{cards.map((i) => <Card {...props} i={i} />)}</ul> : <p class="col-empty small muted">{HINT[s.id]}</p>}
          {s.id === 'todo' && isStudio(props.user) && <a class="add" href="/d/new"><Icon name="plus" />New task</a>}
        </section>
      )
    })}
  </div>
)

// ---------- Side cards ----------
/** Everyone with something in it: whoever has the task, then whoever has a step. */
const holdersOf = (i: Item): [string, string][] =>
  [[i.key, i.who] as const, ...(i.steps ?? []).map((t) => [keyOf(t), t.assignee_name ?? t.external_name] as const)]
    .flatMap(([key, name]) => key ? [[key, name ?? 'Someone']] : [])

const WhoHasWhat = (props: { items: Item[]; people: { id: string; name: string }[]; user: User }) => {
  const names = new Map(props.people.map((p) => [p.id, p.name]))
  // Freelancers, and anyone who still holds work after losing access, appear only while they have some.
  for (const x of props.items.flatMap(holdersOf)) if (!names.has(x[0])) names.set(...x)
  const rows = [...names].map(([key, name]) => {
    const all = props.items.filter((i) => (i.key === key && (making(i) || (owesFiles(i) && props.people.some((p) => p.id === key)))) || (open(i) && i.key !== key && has(i, key)))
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
    <h2 class="t-yellow with-ic"><Icon name="send" size={20} />Waiting on clients</h2>
    <ul class="list plain">
      {[...props.items].sort((a, b) => (a.d!.sent_at ?? 0) - (b.d!.sent_at ?? 0)).map((i) => (
        <li><div class="person has-av"><Cover i={i} /><div><a class="title" href={i.href}>{i.title}</a><p class="small muted">{join(i.d!.client_name, i.d!.sent_at !== null && ago(i.d!.sent_at))}</p></div></div></li>
      ))}
    </ul>
  </section>
)

const dueOn = (i: Item, day: string) => day === today() ? dueToday(i) : open(i) && i.due_on === day
/** The next seven days. Each dot is one thing due, in the colour of its stage. */
const Week = (props: { items: Item[]; on?: string; link: (day: string | null) => string }) => (
  <nav class="week" aria-label="Due in the next 7 days">
    {[0, 1, 2, 3, 4, 5, 6].map((n) => {
      const day = addDays(today(), n)
      const due = props.items.filter((i) => dueOn(i, day))
      const at = new Date(`${day}T00:00:00Z`)
      const part = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
      const on = props.on === day
      return (
        <a href={props.link(on ? null : day)} class={n === 0 ? 'now' : ''} aria-current={on ? 'true' : undefined} aria-label={`${part({ weekday: 'long', day: 'numeric', month: 'long' })}: ${due.length} due`}>
          <span class="small">{n === 0 ? 'Today' : part({ weekday: 'short' })}</span>
          <b class="nums">{part({ day: 'numeric' })}</b>
          <span class="dots">{due.slice(0, 4).map((i) => <i class={`t-${i.hold ? (i.hold === 'blocked' ? 'red' : 'orange') : STAGE_LOOK[i.stage].tone}`}></i>)}</span>
        </a>
      )
    })}
  </nav>
)

// ---------- Page ----------
const SAVED: Record<string, string> = { task: 'Task saved.', removed: 'Task deleted.' }
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export async function studioHome(env: AppEnv['Bindings'], user: User, q: Record<string, string | undefined>) {
  const studio = isStudio(user)
  const freelancer = user.role === 'freelancer'
  const [ds, ts, people, ticked, art] = await Promise.all([
    listDeliverables(env, `d.cancelled_at IS NULL AND d.stage != 'delivered' ${freelancer
      ? 'AND (d.assignee_id = ?1 OR EXISTS (SELECT 1 FROM tasks t WHERE t.deliverable_id = d.id AND t.assignee_id = ?1 AND t.done_at IS NULL))' : ''}`, freelancer ? [user.id] : []),
    openTasks(env, user),
    env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND role IN ('owner','team') ORDER BY name").all<{ id: string; name: string }>().then((r) => r.results),
    q.ticked ? getTask(env, q.ticked) : null,
    covers(env, freelancer ? user.id : undefined),
  ])
  // Steps never get a row of their own. The task they belong to shows up for whoever has one.
  const inside = (id: string | null) => ts.filter((t) => t.deliverable_id === id)
  const all = [...ds.map((d) => fromDeliverable(d, user, inside(d.id), art.get(d.id))), ...inside(null).map(fromTask)].sort(byDue)
  const mine = all.filter((i) => i.key === user.id || i.helping)

  // Filters only make sense on the full list, so asking for one opens it. Reviewers have no work of their own.
  const holders = [...new Map([...people.map((p) => [p.id, p.name] as const), ...all.flatMap(holdersOf)])].sort((a, b) => a[1].localeCompare(b[1]))
  const clients = [...new Set(all.map((i) => i.client).filter((x) => x !== null))].sort()
  const view = freelancer ? undefined : VIEWS.find((v) => v.id === q.view)
  const who = freelancer ? undefined : holders.find(([k]) => k === q.who)
  const client = freelancer ? undefined : clients.find((x) => x === q.client)
  const day = /^\d{4}-\d{2}-\d{2}$/.test(q.day ?? '') ? q.day : undefined
  const everyone = !freelancer && (!studio || q.tab === 'all' || !!view || !!who || !!client)
  const board = !freelancer && q.as === 'board'

  type State = { tab?: string; view?: string; who?: string; client?: string; day?: string; as?: string }
  const here: State = { tab: everyone && studio ? 'all' : undefined, view: view?.id, who: who?.[0], client, day, as: board ? 'board' : undefined }
  const link = (over: State = {}, from: State = here) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...from, ...over })) if (v) p.set(k, v)
    return p.size ? `/?${p}` : '/'
  }
  const layout = { as: here.as }
  const row = { user, back: link() }
  const pool = everyone ? all : mine
  const inFilters = pool.filter((i) => (!view || view.match(i)) && (!who || has(i, who[0])) && (!client || i.client === client))
  const shown = day ? inFilters.filter((i) => dueOn(i, day)) : inFilters
  const filtered = !!(view || who || client || day)
  const focused = freelancer || !!(view || who || client) // one question asked, so only its answer on the page

  const todo = mine.filter((i) => making(i) || owesFiles(i) || i.helping)
  const grabs = all.filter(free)
  const lateN = todo.filter(late).length
  const todayN = todo.filter(dueToday).length
  const summary = [lateN && `${lateN} overdue`, todayN && `${todayN} due today`].filter(Boolean).join(' and ')
  const lead = !studio && !freelancer
    ? `${count(all.length, 'task', 'tasks')} open right now.`
    : summary ? `You have ${summary}.` : todo.length ? `You have ${count(todo.length, 'task', 'tasks')}, and nothing is late.` : 'Nothing is waiting on you.'

  const Empty = (p: { children: Child }) => <div class="empty"><Icon name="approved" size={28} />{p.children}</div>
  const Side = () => (
    <aside class="stack">
      <WhoHasWhat items={all} people={people} user={user} />
      <WaitingOnClients items={all.filter((i) => i.stage === 'client_review')} />
    </aside>
  )

  return (
    <Layout title="Tasks" user={user} at="/">
      <main id="main" class={board ? 'wide' : ''}>
        <div class="head">
          <p class="eyebrow">{new Date(`${today()}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p>
          <Title>Hi, {user.name.split(' ')[0]}</Title>
          <p class="lead">{lead}{studio && grabs.length > 0 && ` ${count(grabs.length, 'task is', 'tasks are')} up for grabs.`}</p>
        </div>
        {(q.error || SAVED[q.done ?? ''] || ticked?.done_at) && (
          <div class="stack" style="margin-bottom:28px">
            {q.error && <div class="error" role="alert">{q.error}</div>}
            {SAVED[q.done ?? ''] && <div class="notice" role="status">{SAVED[q.done!]}</div>}
            {ticked?.done_at && canTickTask(user, ticked) && (
              <div class="notice undo" role="status">
                <span>Done: {ticked.title}</span>
                <form method="post" action={`/t/${ticked.id}/reopen`}><input type="hidden" name="back" value={link()} /><button class="btn ghost small" type="submit"><Icon name="undo" size={16} />Undo</button></form>
              </div>
            )}
          </div>
        )}

        {!freelancer && all.length > 0 && (
          <>
            <nav class="stats" aria-label="Tasks that need attention">
              {VIEWS.filter((v) => v.tile).map((v) => {
                const n = all.filter(v.match).length
                const on = view?.id === v.id
                return (
                  <a class={`stat t-${v.tile!.tone} ${n ? 'on' : ''} ${v.id === 'unassigned' ? 'grabs' : ''}`} href={on ? link({ tab: 'all' }, layout) : link({ view: v.id }, layout)} aria-current={on ? 'true' : undefined}>
                    <span class="stat-h"><Icon name={v.tile!.icon} size={18} />{v.label}</span><b>{n}</b>
                  </a>
                )
              })}
            </nav>
            <div class="toolbar">
              {studio ? (
                <nav class="tabset" aria-label="Whose tasks">
                  <a href={link({}, layout)} aria-current={!everyone ? 'page' : undefined}>My tasks<span class="tally">{todo.length}</span></a>
                  <a href={link({ tab: 'all' }, layout)} aria-current={everyone ? 'page' : undefined}>All tasks<span class="tally">{all.length}</span></a>
                </nav>
              ) : <h2>All tasks<span class="tally">{all.length}</span></h2>}
              <nav class="switch" aria-label="Show as">
                <a href={link({ as: undefined })} aria-current={!board ? 'true' : undefined}><Icon name="work" />List</a>
                <a href={link({ as: 'board' })} aria-current={board ? 'true' : undefined}><Icon name="board" />Board</a>
              </nav>
            </div>
          </>
        )}

        {everyone && all.length > 0 && (
          <form class="filters" method="get" action="/" data-auto>
            {studio && <input type="hidden" name="tab" value="all" />}
            {board && <input type="hidden" name="as" value="board" />}
            {day && <input type="hidden" name="day" value={day} />}
            <select name="view" aria-label="Status"><option value="">Any status</option>{VIEWS.map((v) => <option value={v.id} selected={view?.id === v.id}>{v.label}</option>)}</select>
            <select name="client" aria-label="Client"><option value="">Every client</option>{clients.map((x) => <option value={x} selected={client === x}>{x}</option>)}</select>
            <select name="who" aria-label="Person"><option value="">Everyone</option>{holders.map(([k, name]) => <option value={k} selected={who?.[0] === k}>{name}</option>)}</select>
            <noscript><button class="btn ghost" type="submit">Show</button></noscript>
            {filtered && <a class="btn quiet" href={link({ tab: studio ? 'all' : undefined }, layout)}>Clear</a>}
          </form>
        )}

        {all.length === 0 && !freelancer ? (
          <Empty><p>No tasks yet.</p>{studio && <a class="btn" href="/d/new"><Icon name="plus" />New task</a>}</Empty>
        ) : board ? (
          <Board {...row} items={shown} />
        ) : (
          <div class={focused ? '' : 'split'}>
            <div class="stack wide">
              <Week items={inFilters} on={day} link={(d) => link({ day: d ?? undefined })} />
              {everyone || day ? (
                shown.length ? <Stages {...row} items={shown} hideWho={!everyone || !!who} /> : <Empty><p>{day ? `Nothing due on ${fmtDay(day)}.` : 'Nothing here right now.'}</p></Empty>
              ) : (
                <>
                  {/* First, so nobody misses it. Capped, so it never buries your own work. */}
                  {studio && <Group {...row} title="Up for grabs" icon="take" items={grabs} max={5} more={link({ view: 'unassigned' }, layout)} hideWho hint="Nobody has these yet" />}
                  {(freelancer ? mine : todo).length ? <Stages {...row} items={freelancer ? mine : todo} hideWho /> : <Empty><p>{freelancer ? 'Nothing assigned to you right now.' : grabs.length ? "You're clear. Take something above when you're ready." : "You're clear."}</p></Empty>}
                  {studio && (
                    <>
                      <Group {...row} title="Ready to check" {...STAGE_LOOK.internal_review} items={all.filter((i) => i.stage === 'internal_review' && !i.helping)} />
                      <Group {...row} title="Final files to send" {...STAGE_LOOK.approved} items={all.filter((i) => owesFiles(i) && !mine.includes(i))} />
                    </>
                  )}
                </>
              )}
            </div>
            {!focused && <Side />}
          </div>
        )}
      </main>
    </Layout>
  )
}
