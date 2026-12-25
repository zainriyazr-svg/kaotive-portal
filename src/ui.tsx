import type { Child } from 'hono/jsx'
import type { Comment, Decision, Deliverable, FileRow, Stage, Version } from './types'
import { Icon, type IconName } from './icons'
import { Avatar } from './layout'
import { fmtAt, pinSpot } from './marks'
import { previewKind } from './storage'
import { addDays, fmtDay, fmtSize, fmtTime, STAGE_LABEL, STAGES, today } from './util'

export const HOLD_LABEL = { blocked: 'Blocked', on_hold: 'On hold' } as const

/**
 * Colour always means status, and each status has one colour and one icon everywhere:
 * blue is being made, violet is with us to check, yellow is with the client, green is done,
 * orange is paused or due soon, red is stuck or late. Everything else stays neutral.
 */
export type Tone = 'grey' | 'blue' | 'violet' | 'yellow' | 'green' | 'orange' | 'red'
export const STAGE_LOOK: Record<Stage, { tone: Tone; icon: IconName }> = {
  todo: { tone: 'grey', icon: 'todo' },
  in_progress: { tone: 'blue', icon: 'progress' },
  internal_review: { tone: 'violet', icon: 'check_work' },
  client_review: { tone: 'yellow', icon: 'send' },
  approved: { tone: 'green', icon: 'approved' },
  delivered: { tone: 'green', icon: 'delivered' },
}
export const TYPE_ICON: Record<string, IconName> = {
  static: 'image', carousel: 'layers', story: 'story', reel: 'film', motion: 'motion', branding: 'branding', web: 'web', photo: 'photo', print: 'print',
}
export const TypeTile = (props: { type: string }) => <span class="tile"><Icon name={TYPE_ICON[props.type] ?? 'file'} size={20} /></span>

export const Chip = (props: { tone?: Tone; icon?: IconName; children: Child }) => (
  <span class={`pill t-${props.tone ?? 'grey'}`}>{props.icon && <Icon name={props.icon} size={15} />}{props.children}</span>
)
export const HoldChip = (props: { hold: 'blocked' | 'on_hold' }) => (
  <Chip tone={props.hold === 'blocked' ? 'red' : 'orange'} icon={props.hold === 'blocked' ? 'blocked' : 'paused'}>{HOLD_LABEL[props.hold]}</Chip>
)

export const StagePill = (props: { d: Pick<Deliverable, 'stage' | 'hold' | 'cancelled_at'> }) => {
  const { d } = props
  if (d.cancelled_at) return <Chip icon="cancelled">Cancelled</Chip>
  if (d.hold) return <HoldChip hold={d.hold} />
  return <Chip {...STAGE_LOOK[d.stage]}>{STAGE_LABEL[d.stage]}</Chip>
}

/** Past its date and not finished. Approved work still needs its final files sent, so it counts too. */
export const isLate = (d: Pick<Deliverable, 'due_on' | 'stage' | 'cancelled_at'>) =>
  !!d.due_on && !d.cancelled_at && d.stage !== 'delivered' && d.due_on < today()

/** The one colour that sums a task up. Late wins, then a hold, then its stage. */
export const edgeTone = (d: Pick<Deliverable, 'due_on' | 'stage' | 'hold' | 'cancelled_at'>): Tone =>
  d.cancelled_at ? 'grey' : isLate(d) || d.hold === 'blocked' ? 'red' : d.hold ? 'orange' : STAGE_LOOK[d.stage].tone

/** What an approved task still needs. It's finished once the final files are sent. */
export const FinalsNote = (props: { d: Pick<Deliverable, 'stage' | 'cancelled_at' | 'finals' | 'release_hold'> }) => {
  const { d } = props
  if (d.stage !== 'approved' || d.cancelled_at) return null
  return <p class="finals-note small t-green"><Icon name={d.release_hold ? 'lock' : d.finals ? 'send' : 'upload'} size={15} />{d.release_hold ? 'Release pending' : d.finals ? 'Final files ready to send' : 'Final files needed'}</p>
}

/** How many steps are ticked off, for lists. Nothing when a task has none. */
export const StepCount = (props: { d: Pick<Deliverable, 'tasks_done' | 'tasks_total'> }) => props.d.tasks_total === 0 ? null : (
  <span class="count nums" title={`${props.d.tasks_done} of ${props.d.tasks_total} steps done`}><Icon name="check" size={13} /><span aria-hidden="true">{props.d.tasks_done}/{props.d.tasks_total}</span><span class="sr">{props.d.tasks_done} of {props.d.tasks_total} steps done</span></span>
)

/** The coloured left edge of a row or card, first inside its <li>. */
export const Edge = (props: { tone: Tone }) => <span class={`edge t-${props.tone}`}></span>

export const StageBar = (props: { stage: Stage }) => {
  const at = STAGES.findIndex((s) => s.id === props.stage)
  return (
    <ol class="stages" aria-label="Progress">
      {STAGES.map((s, i) => {
        const now = i === at
        const done = i < at || props.stage === 'delivered'
        return (
          <li class={`${now ? `now t-${STAGE_LOOK[s.id].tone}` : ''} ${done ? 'done' : ''}`} aria-current={now ? 'step' : undefined}>
            <Icon name={done && !now ? 'check' : STAGE_LOOK[s.id].icon} size={16} /><span>{s.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Who has it, as initials and a name. Compact keeps the name for screen readers and on hover. */
export const Person = (props: { name: string | null; compact?: boolean }) => (
  <span class="who" title={props.compact ? props.name ?? 'Unassigned' : undefined}>{props.name ? <Avatar name={props.name} /> : <span class="av nobody" aria-hidden="true"><Icon name="person" size={14} /></span>}<span class={props.compact ? 'sr' : ''}>{props.name ?? 'Unassigned'}</span></span>
)

const lateBy = (due: string, today: string) => {
  const days = Math.round((Date.parse(today) - Date.parse(due)) / 86400000)
  return `${days} day${days === 1 ? '' : 's'} late`
}
export const Due = (props: { d: Pick<Deliverable, 'due_on' | 'stage' | 'cancelled_at'> }) => {
  const { due_on, stage, cancelled_at } = props.d
  if (!due_on) return <span class="due muted small">No date</span>
  const open = !cancelled_at && stage !== 'delivered'
  const t = today()
  const late = isLate(props.d)
  const soon = open && !late && due_on <= addDays(t, 2)
  return (
    <span title={fmtDay(due_on)} class={`due small nums ${late ? 'late' : soon ? 'soon' : 'muted'}`}>
      <Icon name={late ? 'late' : 'calendar'} size={15} />{late ? lateBy(due_on, t) : due_on === t ? 'Today' : fmtDay(due_on)}
    </span>
  )
}

/** What a comment box on the work needs. `visibility` lists who can be written to; clients and secure links leave it out. */
export type Marking = { action: string; versionId: string; comments: Comment[]; labels: Map<string, string>; visibility?: ('internal' | 'client')[]; readOnly?: boolean }

/** The pins on one file. app.js places the timeline dots and opens a pin when it is tapped. */
const Pins = (props: { f: FileRow; marks: Marking }) => (
  <div class="pins" data-live={`pins-${props.f.id}`}>
    {props.marks.comments.filter((c) => c.file_id === props.f.id).map((c) => {
      const at = pinSpot(c)
      const label = props.marks.labels.get(c.id)
      return (
        <button type="button" class={`pin ${c.visibility} ${at ? '' : 'no-spot'}`} style={at ? `--x:${at.x / 10}%;--y:${at.y / 10}%` : undefined}
          data-mark={c.id} data-at={c.at_ms ?? undefined} data-drawing={c.drawing ?? undefined} data-by={c.author_name} data-text={c.body}
          aria-label={`Comment ${label} by ${c.author_name}${c.at_ms === null ? '' : ` at ${fmtAt(c.at_ms)}`}`}>{label}</button>
      )
    })}
  </div>
)

const Player = () => (
  <div class="player" hidden>
    <button type="button" class="icon-btn" data-play aria-label="Play"><Icon name="play" /><Icon name="pause" /></button>
    <div class="scrub"><div class="dots-line"></div><input type="range" min="0" max="1" step="any" value="0" aria-label="Move through the video" /></div>
    <span class="time nums small"><b>0:00</b> / <span>0:00</span></span>
    <button type="button" class="icon-btn" data-mute aria-label="Sound" aria-pressed="true"><Icon name="sound" /><Icon name="muted" /></button>
    <button type="button" class="icon-btn" data-full aria-label="Full screen"><Icon name="full" /></button>
  </div>
)

/** Files shown the way a client should see them. `href` decides which route serves them. */
export const Media = (props: { files: FileRow[]; href: (f: FileRow) => string; marks?: Marking }) => {
  const { files, href, marks } = props
  if (files.length === 0) return null
  return (
    <div class={`media ${files.length > 1 ? 'many' : ''}`}>
      {files.map((f) => {
        const kind = previewKind(f.mime)
        const url = href(f)
        const markable = marks && (kind === 'image' || kind === 'video')
        return (
          <figure class={kind === 'image' ? '' : 'wide'} data-file={markable ? f.id : undefined} data-kind={kind}>
            {(kind === 'image' || kind === 'video') && (
              <div class="frame">
                <div class="canvas">
                  {kind === 'image' ? <img src={url} alt={f.name} /> : <video src={`${url}#t=0.001`} controls playsinline preload="metadata"></video>}
                  <svg class="ink" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"></svg>
                  {markable && <Pins f={f} marks={marks} />}
                </div>
              </div>
            )}
            {kind === 'video' && <Player />}
            {kind === 'audio' && <audio src={url} controls preload="metadata"></audio>}
            {kind === 'pdf' && <iframe src={url} title={f.name} loading="lazy"></iframe>}
            {markable && !marks.readOnly && (
              <div class="mark-bar" hidden>
                <button type="button" class="btn ghost small" data-tool="spot"><Icon name="pin" size={16} />{kind === 'video' ? <>Comment at <b class="nums" data-now>0:00</b></> : 'Comment'}</button>
                <button type="button" class="btn ghost small" data-tool="draw"><Icon name="pencil" size={16} />Draw</button>
                {kind === 'image' && <span class="small muted">or tap the picture</span>}
              </div>
            )}
            <figcaption>
              <span>{f.name}</span>
              <span class="nums">{fmtSize(f.size)} · <a href={url} target="_blank" rel="noopener">Open</a></span>
            </figcaption>
          </figure>
        )
      })}
      {marks && !marks.readOnly && files.some((f) => ['image', 'video'].includes(previewKind(f.mime) ?? '')) && <Composer marks={marks} />}
    </div>
  )
}

/** One comment box, moved by app.js to whichever file is being marked. */
const Composer = (props: { marks: Marking }) => (
  <form class="composer" method="post" action={props.marks.action} hidden>
    <input type="hidden" name="version_id" value={props.marks.versionId} />
    {['file_id', 'at_ms', 'x', 'y', 'drawing'].map((n) => <input type="hidden" name={n} />)}
    <div class="row between">
      <div class="switch" role="group" aria-label="Mark with">
        <button type="button" data-tool="spot"><Icon name="pin" size={16} />Spot</button>
        <button type="button" data-tool="draw"><Icon name="pencil" size={16} />Draw</button>
      </div>
      <button type="button" class="btn quiet small" data-undo hidden><Icon name="undo" size={16} />Undo</button>
      <span class="small muted" data-hint></span>
    </div>
    <label class="sr" for="mark-body">Your comment</label>
    <textarea id="mark-body" name="body" maxlength={5000} placeholder="What should change here?"></textarea>
    {props.marks.visibility && (
      <fieldset class="picks"><legend class="sr">Who sees it</legend>
        {props.marks.visibility.map((x, i) => (
          <label class="pick"><input type="radio" name="visibility" value={x} checked={i === 0} /><Icon name={x === 'client' ? 'eye' : 'lock'} size={16} />{x === 'client' ? 'Client sees it' : 'Team only'}</label>
        ))}
      </fieldset>
    )}
    <p class="error" role="alert" hidden></p>
    <div class="row">
      <button class="btn" type="submit">Send comment</button>
      <button class="btn quiet" type="button" data-cancel>Cancel</button>
    </div>
  </form>
)

export const VersionBody = (props: { v: Version; files: FileRow[]; href: (f: FileRow) => string; marks?: Marking }) => (
  <div class="stack">
    <Media files={props.files} href={props.href} marks={props.marks} />
    {props.v.link_url && (
      <a class="btn ghost" style="align-self:flex-start" href={props.v.link_url} target="_blank" rel="noopener noreferrer">Open the live link</a>
    )}
    {props.v.caption && (
      <div class="caption"><p class="eyebrow" style="margin-bottom:6px">Caption</p><p class="pre">{props.v.caption}</p></div>
    )}
  </div>
)

const DECISION_LABEL = { approved: 'approved', changes: 'asked for changes to', exempt: 'marked approval not required for' } as const

const DECISION_LOOK: Record<Decision['decision'], { tone: Tone; icon: IconName }> = {
  approved: { tone: 'green', icon: 'check' }, changes: { tone: 'orange', icon: 'undo' }, exempt: { tone: 'grey', icon: 'check' },
}

/** Comments and decisions in one timeline. */
export const Thread = (props: { comments: Comment[]; decisions?: Decision[]; label: (versionId: string | null) => string; empty: string; internal?: boolean
  /** For comments on a spot: the pin's label, and where to go to see it. */
  labels?: Map<string, string>; markHref?: (c: Comment) => string }) => {
  const items = [
    ...props.comments.map((c) => ({ at: c.created_at, c, x: null })),
    ...(props.decisions ?? []).map((x) => ({ at: x.created_at, c: null, x })),
  ].sort((a, b) => a.at - b.at)
  if (items.length === 0) return <p class="muted small">{props.empty}</p>
  return (
    <ul class="thread">
      {items.map(({ c, x }) =>
        c ? (
          <li class="msg">
            <Avatar name={c.author_name} />
            <div><div class="by"><b>{c.author_name}</b><span class="muted">{props.label(c.version_id)} · {fmtTime(c.created_at)}</span></div>
            {c.file_id && props.markHref && (
              <a class="mark-link" href={props.markHref(c)} data-goto={c.id}>
                <span class={`pin ${c.visibility}`}>{props.labels?.get(c.id)}</span>{c.at_ms !== null ? `At ${fmtAt(c.at_ms)}` : c.drawing ? 'See the drawing' : 'See the spot'}
              </a>
            )}
            {c.body && <p class="body pre">{c.body}</p>}</div>
          </li>
        ) : (
          <li class={`msg decision t-${DECISION_LOOK[x!.decision].tone}`}>
            <span class="av tint" aria-hidden="true"><Icon name={DECISION_LOOK[x!.decision].icon} size={16} /></span>
            <div><div class="by">
              <span><b>{x!.by_name}</b> {DECISION_LABEL[x!.decision]} <b>{props.label(x!.version_id)}</b></span>
              <span class="muted">
                {x!.source === 'external'
                  ? `on ${x!.channel}${x!.decided_on ? `, ${fmtDay(x!.decided_on)}` : ''} · recorded by ${x!.recorded_by}`
                  : fmtTime(x!.created_at)}
              </span>
            </div>
            {x!.note && <p class="body pre">{x!.note}</p>}
            {props.internal && x!.evidence && <p class="small muted pre">Evidence: {x!.evidence}</p>}</div>
          </li>
        ),
      )}
    </ul>
  )
}
