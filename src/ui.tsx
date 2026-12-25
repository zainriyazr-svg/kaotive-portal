import type { Child } from 'hono/jsx'
import type { Comment, Decision, Deliverable, FileRow, Stage, Version } from './types'
import { Icon, type IconName } from './icons'
import { Avatar } from './layout'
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
  const open = !cancelled_at && stage !== 'approved' && stage !== 'delivered'
  const t = today()
  const late = open && due_on < t
  const soon = open && !late && due_on <= addDays(t, 2)
  return (
    <span title={fmtDay(due_on)} class={`due small nums ${late ? 'late' : soon ? 'soon' : 'muted'}`}>
      <Icon name={late ? 'late' : 'calendar'} size={15} />{late ? lateBy(due_on, t) : due_on === t ? 'Today' : fmtDay(due_on)}
    </span>
  )
}

/** Files shown the way a client should see them. `href` decides which route serves them. */
export const Media = (props: { files: FileRow[]; href: (f: FileRow) => string }) => {
  const { files, href } = props
  if (files.length === 0) return null
  return (
    <div class={`media ${files.length > 1 ? 'many' : ''}`}>
      {files.map((f) => {
        const kind = previewKind(f.mime)
        const url = href(f)
        return (
          <figure class={kind === 'image' ? '' : 'wide'}>
            {kind === 'image' && <a href={url} target="_blank" rel="noopener"><img src={url} alt={f.name} loading="lazy" /></a>}
            {kind === 'video' && <video src={url} controls playsinline preload="metadata"></video>}
            {kind === 'audio' && <audio src={url} controls preload="metadata"></audio>}
            {kind === 'pdf' && <iframe src={url} title={f.name} loading="lazy"></iframe>}
            <figcaption>
              <span>{f.name}</span>
              {kind === 'image' || kind === 'video' ? <span class="nums">{fmtSize(f.size)}</span> : <a href={url} target="_blank" rel="noopener">Open</a>}
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}

export const VersionBody = (props: { v: Version; files: FileRow[]; href: (f: FileRow) => string }) => (
  <div class="stack">
    <Media files={props.files} href={props.href} />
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
export const Thread = (props: { comments: Comment[]; decisions?: Decision[]; label: (versionId: string | null) => string; empty: string; internal?: boolean }) => {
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
            <p class="body pre">{c.body}</p></div>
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
